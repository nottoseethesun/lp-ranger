"use strict";

/**
 * @file src/bot/rpc-read-retry.js
 * @module rpc-read-retry
 *
 * The one retry loop for a read that an endpoint refused.
 *
 * It is a module of its own, apart from the failover state it drives in
 * `src/bot/send-transaction.js`, because two modules use it (that one,
 * for the managed read provider, and `src/bot/bounded-read.js`) and
 * because its dependencies arrive by injection, so the loop can be
 * exercised directly without booting the transaction layer or standing
 * up providers.
 *
 * **Injection is what lets one loop serve every caller.**
 * The loop never decides which endpoint to use; it asks `current()` and
 * reports failures to `failover()`. Every caller passes the process-wide
 * selection (`sendTx.getCurrentRPC` and `sendTx.failoverToNextRPC`), so
 * its retries follow whatever failover has chosen, and each attempt's
 * outcome goes to the same failure rate through `note`. The callers
 * differ in what they retry and for how long: the managed read provider
 * retries one provider method until some endpoint serves it, while a
 * read someone waits on retries a whole read within a bound. Each such
 * read is asked through `boundedRead` (src/bot/bounded-read.js), which
 * hands this loop the same wiring for all of them: pool state
 * (`getPoolState`), the re-open check's wallet balances, the balance
 * read after a swap and a pool's ticks. All get the same reporting, the
 * same recovery line and the same accounting.
 *
 * **The unit of retry is a function, not a provider method.** One pool
 * state is five reads that have to agree with each other, so retrying
 * them individually could pair a price from one endpoint with a pool
 * address from another. `run(provider)` therefore receives the endpoint
 * and does whatever it needs with it, and `label` is only what the logs
 * call that work.
 *
 * **Why the default is never to give up.** The alternative is dropping
 * the read. For a chunked log scan a dropped read is a block window
 * that is never read, which leaves the pool's rebalance chain short a
 * rebalance — and epoch count, Lifetime and Cumulative P&L and IL/G are
 * then all computed over an incomplete history and rendered as settled
 * fact. A stalled scan is visible in the log and recoverable by
 * waiting; a silently short one is neither. These outages almost always
 * heal. A caller for whom a bounded wait matters more than an eventual
 * answer sets `maxAttempts`, and an `onExhausted` when it has an error
 * of its own to raise. `boundedRead` does the first for every read
 * asked through it and passes on the second from a read that names one
 * — which is how pool state keeps reporting `pool-info-unavailable` to
 * the dashboard rather than hanging a Manage click for ever.
 *
 * **Why there is no backoff by default.** Every provider is built by
 * `bot-provider.buildProvider`, which funnels each call through the
 * global pacing queue (`src/bot/rpc-request-manager.js`), so attempts are
 * already spaced by `globalRPCRequestRateIntervalMS` and this loop
 * cannot spin. A delay here would be a second rate mechanism competing
 * with the one that owns the schedule — the very "hole through which the
 * rate escapes" that module warns against. `delayMs` exists for the
 * caller that wants a blip time to clear before asking the SAME
 * endpoint again, and applies only then: moving to a different endpoint
 * is not a reason to wait.
 *
 * **Why a success is logged, having said nothing on the way in.** Each
 * failed attempt writes a line, and a run of them that simply stops is
 * ambiguous: a read served by the next endpoint and a read abandoned
 * altogether both end in silence. Whoever reads the log is then left
 * deciding whether the bot is working. So a retry that eventually
 * succeeds closes its own run with one line, naming the endpoint that
 * served it and whether that endpoint is the one that had been failing.
 * It fires only when a failure was logged first — an attempt that
 * succeeds immediately has nothing to resolve, and announcing it would
 * bury the runs that matter.
 */

const { log } = require("../lib/log");

/**
 * Close out a run of logged retry failures with a single line.
 *
 * Reports how many attempts failed and which endpoint finally answered.
 * Naming both that endpoint and the last one to fail is what makes the
 * line worth printing: the two being different says another endpoint
 * served the read, while the two being equal says the one that had been
 * failing recovered on its own. Those are the two outcomes a reader
 * cannot otherwise tell apart, and they call for different follow-up.
 *
 * Both urls are optional because `urlOf` is injected and a caller
 * without an endpoint list resolves neither; the line then carries the
 * count alone, which still answers whether the read completed.
 *
 * @param {string} tag           Log prefix identifying the caller.
 * @param {string} label         What the retried work is called.
 * @param {number} failures      Attempts that failed before this one.
 * @param {?string} servedBy     Endpoint that answered, if known.
 * @param {?string} lastFailed   Endpoint that failed last, if known.
 */
function _logRecovery(tag, label, failures, servedBy, lastFailed) {
  /*- Truthiness rather than an explicit `!== null` on purpose: these
   *  are optional strings, and an empty one would print a bare `rpc=`
   *  or "` recovered`" with nothing named, which reads worse than
   *  saying nothing. The question here is "is there a url to print",
   *  not "is this value present". */
  let where = "";
  if (servedBy && lastFailed) {
    where =
      servedBy === lastFailed
        ? ` — ${servedBy} recovered, no failover`
        : ` — served by ${servedBy} (failed over from ${lastFailed})`;
  } else if (servedBy) {
    /*- Something served the read but the endpoint that failed cannot be
     *  named — `urlOf` answers null for a provider no longer in the
     *  list, which is the re-pointed-list window. Saying "no failover"
     *  here would assert the two are the same endpoint on no evidence,
     *  so say only what is known. */
    where = ` — served by ${servedBy} (previous endpoint unknown)`;
  }
  log.info(
    "[%s] read ok on %s after %d failed attempt(s)%s",
    tag,
    label,
    failures,
    where,
  );
}

/**
 * Log one attempt's failure, naming the endpoint and the budget left.
 *
 * The budget appears only when there is one: an ordinary read retries
 * for ever, and `#3/∞` would be noise. The endpoint appears only when
 * it resolves, which is every time but the window described on
 * `urlOf`.
 *
 * @param {string} tag         Log prefix identifying the caller.
 * @param {string} label       What the retried work is called.
 * @param {number} attempt     Which attempt just failed, from one.
 * @param {number} maxAttempts Budget, possibly `Infinity`.
 * @param {?string} url        Endpoint that failed, if known.
 * @param {Error} err          The failure.
 */
function _logAttemptFailure(tag, label, attempt, maxAttempts, url, err) {
  const budget = Number.isFinite(maxAttempts) ? `/${maxAttempts}` : "";
  const where = url ? ` rpc=${url}` : "";
  log.warn(
    "[%s] read retry #%d%s on %s failed:%s %s",
    tag,
    attempt,
    budget,
    label,
    where,
    err.message,
  );
}

/**
 * Report the failure in hand, if there is one.
 *
 * A caller that arrived having already failed names the provider it saw
 * fail, so it reports on its first attempt. One that has attempted
 * nothing yet must not: it would step selection for a read that then
 * succeeds, and it would step it unnamed, which skips the guard in
 * `failoverToNextRPC` that keeps concurrent callers from each advancing
 * the list once.
 *
 * The trade is that a first attempt can go to an endpoint the failure
 * rate already considers bad, where reporting first would have moved
 * off it. That is worth taking: the rate is a lagging measure and the
 * endpoint may well serve this read, whereas stepping on no failure of
 * one's own is wrong whatever the outcome.
 *
 * Whether selection moved is deliberately not passed back. `failover`
 * answers `false` for three different situations: the next attempt faces
 * the same endpoint in two of them (a chain with one endpoint, a failure
 * rate not yet crossed) and another in the third (a caller has already
 * moved selection off the named endpoint). It answers `true` when it
 * moves, and also when the list is spent, where selection stays put. So
 * the loop settles whether the endpoint changed by looking at the
 * provider it is handed instead.
 *
 * @param {(failed?: object) => boolean} failover  Reporting function.
 * @param {?object} failed  Provider whose failure is being reported.
 */
function _report(failover, failed) {
  if (failed === undefined || failed === null) return;
  failover(failed);
}

/**
 * Retry a failed read across endpoints until one serves it.
 *
 * @param {object} opts
 * @param {string} opts.label         What the logs call this work.
 * @param {(provider: object) => Promise<*>} opts.run  Perform the read
 *   against the given endpoint. Receives the provider so a composite
 *   read stays on one endpoint for all of its parts.
 * @param {Error} opts.err            The failure that triggered the retry.
 * @param {(e: unknown) => boolean} opts.isFailoverable  True when the
 *   error shape indicates the endpoint is at fault, not the request.
 * @param {(failed?: object) => boolean} opts.failover  Report that an
 *   endpoint failed. Its return value is not consulted; see `_report`.
 * @param {() => object} opts.current    The endpoint to use now.
 * @param {string} [opts.tag]         Log prefix. Defaults to `send-tx`.
 * @param {(provider: object, ok: boolean) => void} [opts.note]  Record
 *   one attempt's outcome against the endpoint that served it. During an
 *   outage these attempts are most of the traffic, so a rate judged
 *   without them would be judged on a single sample.
 * @param {(provider: object) => ?string} [opts.urlOf]  Resolve a
 *   provider to its endpoint url, for the log lines. May answer `null`
 *   for one attempt if the operator re-points the endpoint list while a
 *   retry is in flight, since the provider in hand is then no longer
 *   one of the list's: that attempt's outcome is dropped from the rate
 *   and its log line carries no endpoint. Both self-correct on the next
 *   attempt, which resolves `current()` afresh, so this is left to pass
 *   rather than guarded against.
 * @param {number} [opts.maxAttempts]  Attempts before giving up.
 *   Unbounded by default; see the file header.
 * @param {(attempts: number, lastErr: Error) => never} [opts.onExhausted]
 *   Raise the caller's own error once `maxAttempts` is spent. Defaults
 *   to rethrowing the last failure.
 * @param {number} [opts.delayMs]     Wait before asking the very
 *   provider that just refused. Skipped whenever `current()` hands back
 *   a different one, however selection came to change.
 * @param {object} [opts.failedProvider] The provider whose failure is
 *   `err`. Naming it keeps concurrent failures on one endpoint from
 *   advancing the list once each.
 * @returns {Promise<*>}  The first successful result.
 * @throws  `err` when it is not failover-eligible, any non-failoverable
 *   error raised by a later attempt, or whatever `onExhausted` raises.
 */
async function retryRead({
  label,
  run,
  err,
  isFailoverable,
  failover,
  current,
  tag = "send-tx",
  /*- Defaulted so a caller that has no decider to report to — a test
   *  driving the loop in isolation — does not crash on a missing
   *  function. */
  note = () => {},
  urlOf = () => null,
  maxAttempts = Infinity,
  onExhausted = (attempts, lastErr) => {
    throw lastErr;
  },
  delayMs = 0,
  failedProvider,
}) {
  if (!isFailoverable(err)) throw err;
  /*- Which endpoint the failure being reported came from.  It changes
   *  every iteration, because each attempt runs against whichever
   *  endpoint selection had moved to by then. */
  let failed = failedProvider;
  let lastErr = err;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    /*- Report, rather than command: this says an endpoint failed and
     *  lets selection decide.  Its answer is deliberately not used to
     *  choose whether to wait, because `false` conflates three
     *  situations — the chain has one endpoint, the failure rate has not
     *  crossed, or another caller already moved us off this endpoint —
     *  and the first two leave us asking the same endpoint again while
     *  the third does not.
     *
     *  Reported only when there IS a failure.  A caller that arrives
     *  having already failed names the provider it saw fail and so
     *  reports on its first attempt; one that has attempted nothing yet
     *  must not.  It would step selection for a read that then
     *  succeeds, and step it unnamed, which skips the guard in
     *  `failoverToNextRPC` that keeps ten concurrent callers from each
     *  advancing the list once. */
    _report(failover, failed);
    const next = current();
    /*- Wait only when about to ask the very provider that just refused,
     *  which is what gives a momentary blip time to clear.  Compared by
     *  identity rather than by url: a provider rebuilt for the same
     *  endpoint is a new connection, and a fresh connection is the one
     *  case where retrying at once is worth more than waiting. */
    if (attempt > 1 && delayMs > 0 && next === failed) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    try {
      const value = await run(next);
      note(next, true);
      /*- `attempt > 1` is the "a failure was logged" test, not a second
       *  flag tracking it: every catch below logs, so reaching attempt
       *  N means N-1 lines were printed.  Attempt 1 succeeding means
       *  this loop said nothing, and the pre-loop failure that sent us
       *  here is not ours to announce. */
      if (attempt > 1) {
        _logRecovery(tag, label, attempt - 1, urlOf(next), urlOf(failed));
      }
      return value;
    } catch (e) {
      if (!isFailoverable(e)) throw e;
      note(next, false);
      failed = next;
      lastErr = e;
      _logAttemptFailure(tag, label, attempt, maxAttempts, urlOf(next), e);
    }
  }
  return onExhausted(maxAttempts, lastErr);
}

module.exports = { retryRead };

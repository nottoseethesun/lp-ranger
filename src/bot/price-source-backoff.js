/**
 * @file src/bot/price-source-backoff.js
 * @module priceSourceBackoff
 * @description
 * One backoff for the price sources. GeckoTerminal's two callers use it,
 * its OHLCV fetch (src/bot/gecko-candles.js) and its pool lookup
 * (src/bot/gecko-pool-cache.js), whose rate limiter
 * (src/bot/gecko-rate-limit.js) waits out the penalty; so do DefiLlama's
 * past-moment requests (src/bot/defillama-prices.js), each api key a
 * service has refused, which rests while its penalty stands
 * (src/bot/price-key-rest.js), and DexTools itself after a request it
 * did not answer, which is not asked while its penalty stands
 * (src/bot/dextools-prices.js).
 *
 * A price source refuses with HTTP 429 when it has had enough. Two
 * things have to happen in response, and only one of them is a retry:
 *
 *   1. **This call waits and tries again.** A schedule of delays, which
 *      recovers a burst that has merely outrun the service's short-term
 *      counter.
 *   2. **Every OTHER call slows down too.** A per-call schedule cannot
 *      do this: it restarts at its first delay for each caller, so under
 *      a sustained refusal each one rediscovers the limit from scratch,
 *      and on a long rebuild many give up with no price. A figure that
 *      gave up is not a slow figure, it is a missing one — and an epoch
 *      whose price is unknown is withheld from the Per-Day table
 *      entirely.
 *
 * The second is why this module holds state. `streak` counts refusals
 * with no success between them, and the penalty doubles with it, so the
 * process as a whole backs off rather than each caller waiting the same
 * insufficient ten seconds. Any success clears the streak, so an
 * isolated 429 costs nothing.
 *
 * State is keyed by SOURCE. GeckoTerminal refusing says nothing about
 * Moralis, and making one source's bad minute slow another would throw
 * away the fallback that exists to cover it.
 *
 * The schedule of delays and the ceiling of the penalty are settings:
 * `backoff.retryDelaysMs` and `backoff.maxPenaltyMs` in
 * price-services.json, each read when a refusal is met.
 */

"use strict";

const { log } = require("../lib/log");
const { replyForLog } = require("../lib/http-error-reply");
const {
  priceServiceNumber,
  priceServiceNumbers,
} = require("../lib/price-service-settings");

/*-
 *  A retry schedule a test has put in place of the configured one, so it
 *  need not wait ten seconds; null, which is every path but a test,
 *  means the configured schedule. The same seam as the rpc endpoints'
 *  backoff has (`_setDelaysForTests`, ./bot-provider.js).
 */
let _delaysOverrideMs = null;

/**
 * The delays (ms) between retries of a single refused call:
 * `backoff.retryDelaysMs` in price-services.json, read when a refusal
 * is met. As shipped, ten seconds first, since three did not drain a
 * service's burst counter once across the run that produced these
 * numbers, and a minute last, which outlasts a free-tier window: about
 * 100 seconds per call at worst, paid only while the service is
 * genuinely refusing.
 *
 * @returns {number[]}
 */
function _delays() {
  return _delaysOverrideMs === null
    ? priceServiceNumbers("backoff.retryDelaysMs")
    : _delaysOverrideMs;
}

/**
 * The ceiling on the escalating cross-call penalty (ms):
 * `backoff.maxPenaltyMs` in price-services.json. As shipped, two
 * minutes: long enough to outlast a free-tier lockout, short enough that
 * a rebuild resumes on its own rather than needing a restart.
 *
 * @returns {number}
 */
function _maxPenaltyMs() {
  return priceServiceNumber("backoff.maxPenaltyMs");
}

/** Per-source `{ streak, penaltyUntilMs }`. @type {Map<string, object>} */
const _state = new Map();

/** The record for one source, created on first use. */
function _for(source) {
  let s = _state.get(source);
  if (!s) {
    s = { streak: 0, penaltyUntilMs: 0 };
    _state.set(source, s);
  }
  return s;
}

/**
 * How long this source must wait before its next request, in ms.
 *
 * Consulted by a source's own rate limiter so the penalty applies to
 * every call, not only to the one that was refused.
 *
 * @param {string} source  Price-source name, e.g. "gecko".
 * @returns {number} Milliseconds to wait; 0 when there is no penalty.
 */
function penaltyWaitMs(source) {
  const remaining = _for(source).penaltyUntilMs - Date.now();
  return remaining > 0 ? remaining : 0;
}

/**
 * The absolute instant this source's penalty expires, in epoch ms.
 *
 * Distinct from `penaltyWaitMs`, which answers "how long must I wait"
 * and so floors at zero once the deadline passes. A caller comparing two
 * readings needs the deadline itself: a floored reading of an expired
 * penalty is indistinguishable from no penalty ever having been set, and
 * a deadline recomputed from a fresh `Date.now()` moves between two
 * consecutive reads.
 *
 * @param {string} source  Price-source name.
 * @returns {number} Epoch ms; 0 when no penalty has been recorded.
 */
function _penaltyUntilMs(source) {
  return _for(source).penaltyUntilMs;
}

/**
 * Record a refusal, and lengthen the penalty every source call observes.
 *
 * @param {string} source  Price-source name.
 * @param {number} baseMs  The delay this call was about to wait anyway.
 */
function note429(source, baseMs) {
  const s = _for(source);
  s.streak += 1;
  /*- Double per consecutive refusal, from the delay the caller already
   *  intended. The caller's schedule answers "this request was
   *  unlucky"; the streak answers "the service is refusing us", which
   *  is a different question and needs a different number. */
  const escalated = Math.max(0, baseMs) * 2 ** (s.streak - 1);
  const until = Date.now() + Math.min(escalated, _maxPenaltyMs());
  if (until > s.penaltyUntilMs) s.penaltyUntilMs = until;
}

/**
 * Record a refusal that no retry follows, and start or lengthen the
 * source's penalty: the schedule's first delay, doubled for each refusal
 * in a row, up to the ceiling. For a source that is passed over while
 * its penalty stands, such as an api key its service refused
 * (./price-key-rest.js), where `retryOn429` would wait and ask again.
 *
 * @param {string} source  Price-source name.
 * @returns {number} How long the penalty now stands, in ms.
 */
function noteRefusal(source) {
  note429(source, _delays()[0]);
  return penaltyWaitMs(source);
}

/**
 * Record a success, clearing both the streak and the standing penalty.
 *
 * The penalty goes too, not just the streak. A success is the service
 * answering, which is the only direct evidence available that it has
 * stopped refusing — holding the remaining cool-down after that makes
 * every later call wait out a restriction that has already lifted. On a
 * capped two-minute penalty that is up to two minutes of a rebuild
 * spent waiting for nothing.
 *
 * Clearing the streak alone would also leave the penalty standing while
 * the streak restarts from one, so the next refusal computes a small
 * penalty, finds the old larger one still in place, and discards its
 * own — the escalation would then only ever ratchet upward.
 *
 * @param {string} source  Price-source name.
 */
function noteOk(source) {
  const s = _for(source);
  s.streak = 0;
  s.penaltyUntilMs = 0;
}

/**
 * Run a request, retrying it while the source answers 429.
 *
 * `fetchOnce` must resolve to an object carrying `status`; anything
 * other than 429 is returned to the caller untouched, including the
 * failures this module has no opinion about.
 *
 * @param {object} o
 * @param {string} o.source     Price-source name, e.g. "gecko".
 * @param {string} o.label      What is being fetched, for the log.
 * @param {() => Promise<{status: number, reply?: *}>} o.fetchOnce  One
 *   request; its `reply`, with an error status, is what the service
 *   answered, logged with each refusal.
 * @returns {Promise<{status: number}>} The final response.
 */
async function retryOn429({ source, label, fetchOnce }) {
  const delays = _delays();
  let res = await fetchOnce();
  for (let i = 0; res.status === 429 && i < delays.length; i++) {
    const delay = delays[i];
    note429(source, delay);
    log.warn(
      "[price-backoff] %s %s 429, its reply: %s — retry %d/%d in %ds",
      source,
      label,
      replyForLog(res.reply),
      i + 1,
      delays.length,
      Math.round(delay / 1000),
    );
    await new Promise((r) => setTimeout(r, delay));
    res = await fetchOnce();
  }
  if (res.status === 429)
    log.warn(
      "[price-backoff] %s %s still refusing after %d retries, its reply: %s — giving up",
      source,
      label,
      delays.length,
      replyForLog(res.reply),
    );
  else noteOk(source);
  return res;
}

/**
 * Put a retry schedule in place of the configured one (tests only).
 *
 * @param {number[]|null} delays  The schedule, or null for the
 *   configured one again.
 */
function _setDelays(delays) {
  _delaysOverrideMs = delays;
}

/** The current schedule (tests / diagnostics). */
function _getDelays() {
  return [..._delays()];
}

/** Reset all per-source state (tests only). */
function _resetForTest() {
  _state.clear();
}

module.exports = {
  retryOn429,
  penaltyWaitMs,
  note429,
  noteRefusal,
  noteOk,
  _penaltyUntilMs,
  _setDelays,
  _getDelays,
  _resetForTest,
};

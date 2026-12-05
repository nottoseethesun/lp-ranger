/**
 * @file src/bot/bot-loop.js
 * @module bot-loop
 * @description
 * One managed position's bot loop (`startBotLoop`).  Started for each
 * position by Manage (src/bot/position-lifecycle.js) and the start-up
 * (src/bot/auto-start.js), which the server reaches through the bot's
 * interface (src/bot/bot-interface.js), and by the headless bot
 * (`bot.js`) in its single-position mode.
 *
 * Exports:
 *   - `startBotLoop(opts)` — create provider/signer, detect position, start polling
 *   - `pollCycle(deps)` — single poll iteration
 *
 * The private-key resolver lives in `src/bot/bot-private-key.js`; callers
 * (bot.js, tests) import it directly from there.
 *
 * RPC providers are owned by `src/bot/send-transaction.js` — call
 * `sendTx.init` + `sendTx.ensureReachable` at boot and use
 * `sendTx.getManagedReadProvider()` for all read access.
 */

"use strict";
const { log } = require("../lib/log");
const { isThisPositionDrained } = require("./position-drained");
const ethers = require("ethers");
const config = require("../lib/config");
const { createThrottle } = require("./throttle");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");
const {
  createBotPollScheduler,
  nextCheckDelayMs,
} = require("./bot-loop-scheduler");
const { emojiId } = require("./logger");
const {
  overridePnlWithRealValues: _overridePnlWithRealValues,
} = require("./bot-pnl-updater");
const { initHodlBaseline } = require("./hodl-baseline");
const { appendToPoolCache } = require("./pool-scanner");
const { createResidualTracker } = require("./residual-tracker");
const sendTx = require("./send-transaction");
const { createFailoverSigner } = require("./nonce-manager-wrapper");
const { _scanAndReconstruct, _activePosSummary } = require("./bot-recorder");
const { notify: _notify } = require("../lib/telegram-notifications/telegram");
const { checkGasBalance } = require("./gas-monitor");
const { pollCycle, _humanizeError } = require("./bot-cycle");
const { _reloadFromConfig } = require("./bot-cycle-triggers");
const { applyCurrentNftFigures } = require("./bot-pnl-current-nft");
const { countDepositsOnRise } = require("./deposit-count");
const { wireBotStateGetConfig } = require("./bot-state-init");
const { isStopping, movesHeld } = require("./app-phase");
const { guaranteedDashboardHasPolledMs } = require("./dashboard-has-polled");
const {
  isAscanRunningOnThisPosition,
  claimScanStart,
  endScan,
} = require("./scan-state");
const {
  _detectPosition,
  _initPnlTracker,
  _tryInitPnlTracker,
} = require("./bot-loop-detect");

/**
 * Whether a poll result means the position's price genuinely returned to
 * range — the one thing `_handleRecovery` should act on, since that is
 * what it logs and what the "Position Recovered" modal claims.
 *
 * Extracted from the closure inside `startBotLoop` so the invariant can
 * be pinned against the real code rather than a mirror, the same reason
 * `createBotPollScheduler` was extracted (see
 * test/bot-loop-kick-poll.test.js).
 *
 * **Asserted positively, on purpose.**  Deciding by elimination — no
 * rebalance, no error, no gas deferral, therefore a recovery — only
 * holds if every "nothing happened" result names a reason, and several
 * do not: the throttle and the pool daily cap both return a bare
 * `{rebalanced: false}` while the position sits out of range and
 * blocked.  Each would qualify as a recovery, so the dashboard would
 * announce that a stuck position had come back and `_handleRecovery`
 * would discard the `rebalanceError` explaining why it was stuck.  A
 * clause per gate would also need extending every time a gate is
 * added.
 *
 * `inRange` is set by `_checkRangeAndThreshold` (src/bot/bot-cycle.js),
 * which runs before any gate, so no blocked result can carry it.  A
 * position that is out of range but within the OOR threshold reports
 * `withinThreshold` instead and correctly no longer counts: the price
 * has not returned to range.
 *
 * The two `botState` clauses stay — they guard against clearing flags
 * for a position that IS back in range but still needs holding.
 *
 * @param {object} result    Poll-cycle result.
 * @param {object} botState  Live per-position bot state.
 * @returns {boolean}
 */
function isRecoveryResult(result, botState) {
  return (
    result.inRange === true &&
    !botState.rebalanceFailedMidway &&
    /*- pollCycle's `_isAbortedDrained` short-circuit returns
     *  `{rebalanced: false}` with no `paused` flag on the result (the
     *  gate-based paused flag is only set when `_checkRebalanceGates`
     *  returns early — bypassed here).  Without this check, the
     *  recovery branch fires for a paused-and-aborted position on the
     *  very next poll, clearing the `rebalancePaused` flag — which then
     *  defeats `setTimeout`'s `if (!botState.rebalancePaused) return`
     *  guard, skipping the scheduled retire and leaving the position
     *  stuck "running" with no retire and no progress. */
    !botState.rebalancePaused
  );
}

/**
 * Decide whether the 30-minute timer should re-run the lifetime scan,
 * and say why.
 *
 * Both answers come from here rather than the decision being taken in
 * the timer and a description of it assembled separately.  When they
 * were separate the description covered only two of the conditions, so
 * a rescan driven by either of the others logged the other two as false
 * and read as though nothing had asked for it — which is exactly the
 * case an operator needs the line for.
 *
 * Extracted and exported because the timer it serves has no test
 * fixture (see docs/roadmap/clean-ups/
 * project_bot_loop_test_scaffolding.md), and this decision schedules
 * the single most expensive thing the bot does unattended.  Same
 * treatment as `_isStaleFire` in src/client/web/js/dashboard-idle.js.
 *
 * A zero deposit total is a reason on its own — the scan is how that
 * total gets filled in — but only when nothing else already applies, so
 * it never masks a more specific cause in the log.
 *
 * @param {object} botState  Live per-position bot state.
 * @returns {{needed: boolean, reason: string}}  `reason` names every
 *   condition that is true, space-separated.
 */
function _needsLifetimeRescan(botState) {
  const reasons = [];
  if (botState._needsFullRescan === true) reasons.push("needsFullRescan=true");
  /*-
   *  Re-scan Prices asked for the stored dollar figures to be rebuilt.
   *  It starts a scan itself, so this covers the case where that start
   *  never ran or threw: the request would otherwise sit unanswered,
   *  since a scan is the only thing that reads it.
   */
  if (botState._needsPriceRevalue === true)
    reasons.push("needsPriceRevalue=true");
  /*- A compound or rebalance fee credit had no established total to add
   *  to, so its coins are on chain and in no saved figure. Only a
   *  classification can count them, and nothing else here would schedule
   *  one once the other figures look settled. */
  if (botState._needsCompoundReclassify === true)
    reasons.push("needsCompoundReclassify=true");
  if (botState.lifetimeScanComplete === false)
    reasons.push("lifetimeScanComplete=false");
  /*- Epoch reconstruction built fewer epochs than the chain has closed
   *  positions.  Set by `reconstructEpochs`, which flags rather than
   *  schedules.  The conditions above both describe the LIFETIME scan,
   *  so without this one a short epoch history is retried only when
   *  that scan happens to fail too, and figures built from it
   *  understate until the next restart. */
  if (botState._epochHistoryIncomplete === true)
    reasons.push("epochHistoryIncomplete=true");
  /*- A Rebalance entry still waits for its Activity Log figures. They
   *  come from the position's LP Position Accounting Ledger, and a build
   *  of the wallet's ledgers waits while a managed position has no
   *  records yet, and writes nothing when a file changed while it read
   *  the chain: the pass that follows a rebalance can end with the ledger
   *  not built to its mint. Only a pass of this position finishes its
   *  entries, and none of the conditions above would start one once its
   *  own figures are settled. */
  if (
    Array.isArray(botState.rebalanceEvents) &&
    botState.rebalanceEvents.some((e) => e?.figuresDue === true)
  )
    reasons.push("rebalanceFiguresDue=true");
  if (!reasons.length && (botState.totalLifetimeDepositUsd || 0) <= 0)
    reasons.push("deposit-total=$0");
  return { needed: reasons.length > 0, reason: reasons.join(" ") };
}

/**
 * Count one auto-rescan for this position and return the new total.
 *
 * Counts rescans **launched**, not timer ticks: the caller has already
 * declined the ones it skipped, so a run of these numbers is a run of
 * real work.
 *
 * The number is what tells an operator whether a retry is converging.
 * A position that logs retry #2 and then goes quiet recovered; one that
 * reaches retry #30 with the same reason each time is looping, and
 * reading that off a log without a count means finding and tallying
 * every line by hand.
 *
 * Never reset, including after a scan succeeds, because a retry that
 * succeeds and is immediately re-requested is exactly the loop worth
 * seeing. Per position and in memory, so it starts again from one on
 * restart — stated in the log line itself so the number is not mistaken
 * for an all-time total.
 *
 * Separate from `_needsLifetimeRescan` so that stays a pure predicate
 * with no side effect to reason about, and so this can be tested
 * directly — the timer they both serve has no test fixture.
 *
 * @param {object} botState  Live per-position bot state.
 * @returns {number}  1 on the first rescan of this process.
 */
function _countRescan(botState) {
  const prior = Number.isFinite(botState._lifetimeRescanCount)
    ? botState._lifetimeRescanCount
    : 0;
  botState._lifetimeRescanCount = prior + 1;
  return botState._lifetimeRescanCount;
}

/**
 * Start the bot polling loop.  Creates provider, signer, detects position,
 * and begins periodic polling.
 *
 * @param {object} opts
 * @param {string}   opts.privateKey       Hex private key.
 * @param {boolean}  [opts.dryRun]         Dry-run mode (default: config.DRY_RUN).
 * @param {Function} opts.updateBotState   Callback to update shared bot state.
 * @param {object}   opts.botState         Shared bot state object for runtime params.
 * @param {object}   [opts.ethersLib]      Injected ethers (for testing).
 * @param {string}   [opts.positionId]     NFT token ID to manage (overrides config).
 * @param {Function} [opts.onRetire]       Called with (tokenId) when the bot loop
 *   auto-retires a drained position.  Caller flips diskConfig status to
 *   'stopped' and removes the entry from the position manager.  The bot
 *   loop has already stopped its own timer + set running=false by the
 *   time this fires.
 * @returns {Promise<{ halt: Function, stop: Function }>}  Handle: halt()
 *   halts the loop at once; stop() halts it, then waits out a poll under
 *   way.
 */
async function startBotLoop(opts) {
  const { privateKey, updateBotState, botState } = opts;
  const gc = wireBotStateGetConfig(botState, opts);
  /*-
   *  How long the dashboard is given to see a change before the loop
   *  retires the position or clears a one-shot signal.
   */
  const dashboardHasPolledMs = guaranteedDashboardHasPolledMs();
  const dryRun = opts.dryRun ?? config.DRY_RUN,
    ethersLib = opts.ethersLib || ethers;
  if (dryRun)
    log.info(
      "\n  ┌──────────────────────────────────────────────┐\n  │  DRY RUN MODE — no transactions will be sent │\n  └──────────────────────────────────────────────┘\n",
    );
  /*-
   *  The shared {provider, signer, address} wins when the caller passes
   *  one in. Production callers (Manage in position-lifecycle.js, the
   *  start-up in auto-start.js, and bot.js's single-position mode through
   *  the interface's `sharedSigner`) take the singleton from
   *  positionMgr.getSharedSigner, so every managed position signs through
   *  the SAME NonceManager. One NonceManager per position would keep its
   *  own counter for one wallet, and the counters drift apart into "nonce
   *  too low" rejections as soon as two positions send. Tests that don't
   *  need shared-signer semantics fall through to the inline branch below.
   */
  let provider, signer, address;
  if (opts.provider && opts.signer) {
    provider = opts.provider;
    signer = opts.signer;
    address = opts.address || (await signer.getAddress());
  } else {
    /*-
     *  Bring up the send-transaction module's providers from chain
     *  config, one per endpoint, before constructing the signer.
     *  FailoverNonceManager consults sendTx.getCurrentRPC() lazily on
     *  every call, so the inner ethers.NonceManager rebinds when the
     *  active endpoint changes. ensureReachable() tries the endpoints in
     *  order and, when a later one is the first to answer, moves there and
     *  starts a sticky window on it, so the read-side managed provider and
     *  the transaction side both follow the same endpoint. When the first
     *  endpoint answers, it changes nothing: a sticky window already
     *  engaged stays until it ends.
     */
    sendTx.init({ urls: config.RPC_URLS }, ethersLib);
    await sendTx.ensureReachable();
    provider = sendTx.getManagedReadProvider();
    /*- IMPORTANT: wrap the wallet in NonceManager so concurrent
     *  sendTransaction calls (e.g. Promise.all on two approve TXs) get
     *  sequential nonces from a local counter instead of racing the
     *  RPC.  Never bypass this — do not call getNonce() or
     *  getTransactionCount() to manually manage nonces. */
    const _baseWallet =
      dryRun && !privateKey
        ? ethersLib.Wallet.createRandom().connect(provider)
        : new ethersLib.Wallet(privateKey, provider);
    signer = createFailoverSigner(_baseWallet, { ethersLib });
    address = await signer.getAddress();
  }
  if (dryRun && !privateKey)
    log.info(`[bot] DRY RUN — using random address: ${address}`);
  log.info(`[bot] Wallet: ${address}`);
  /*- `provider` is the managed-read provider when we built the wallet
   *  ourselves above; for test paths it's whatever was injected.  Either
   *  way it handles its own failover, so this call site passes no
   *  per-attempt callbacks. */
  const position = await _detectPosition(
    provider,
    address,
    opts.positionId || config.POSITION_ID || undefined,
  );
  log.info(
    `[bot] Managing NFT #${position.tokenId} ${emojiId(position.tokenId)} (${position.token0}/${position.token1} fee=${position.fee})`,
  );

  const pnlTracker = await _tryInitPnlTracker(
    ethersLib,
    position,
    botState,
    updateBotState,
    address,
  );

  const residualTracker = createResidualTracker();
  if (botState.residuals) residualTracker.deserialize(botState.residuals);
  initHodlBaseline(
    provider,
    ethersLib,
    position,
    botState,
    updateBotState,
  ).catch((err) =>
    log.warn("[bot] HODL baseline background error:", err.message),
  );
  const throttle = createThrottle({
    minIntervalMs: config.MIN_REBALANCE_INTERVAL_MIN * 60_000,
    dailyMax: config.MAX_REBALANCES_PER_DAY,
  });
  const rebalanceEvents = [];
  updateBotState({
    running: true,
    dryRun,
    startedAt: new Date().toISOString(),
    throttleState: throttle.getState(),
    rebalanceEvents,
    walletAddress: address,
    activePosition: _activePosSummary(position),
  });

  let rebalanceCount = 0,
    firstFailureAt = null,
    midwayRetryCount = 0,
    polling = false,
    _stopped = false;
  // No scan waits for a move yet (src/bot/scan-state.js).
  botState._scanWaiting = false;
  // How long a rebalance deferred for gas waits: bot-config-defaults.json → gasDeferRetrySec.
  const GAS_DEFER_MS = readBotConfigDefaults().gasDeferRetrySec * 1000;
  /*- Poll scheduler + kickPoll wake-up.  Extracted to
   *  src/bot/bot-loop-scheduler.js so the ~15-line closure can be tested
   *  directly.  `setPolling` mirrors the outer `polling` above, and
   *  `stop` halts the scheduler whenever `_stopped` is set. */
  const _scheduler = createBotPollScheduler({
    defaultIntervalMs: config.CHECK_INTERVAL_SEC * 1000,
    setTimeoutFn: setTimeout,
    clearTimeoutFn: clearTimeout,
    poll: () => poll(),
  });
  function _scheduleNext(ms) {
    _scheduler.scheduleNext(ms);
  }
  botState._kickPoll = () => _scheduler.kickPoll();

  function _handleError(result) {
    if (!firstFailureAt) firstFailureAt = Date.now();
    const errMsg = _humanizeError(result.error);
    const isMidway = isThisPositionDrained(position);
    if (isMidway) midwayRetryCount++;
    const midwayExhausted =
      isMidway && midwayRetryCount >= config.MIDWAY_RETRY_LIMIT;
    log.error(
      "[bot] Rebalance failed: %s (%dm of failures%s)",
      errMsg,
      Math.round((Date.now() - firstFailureAt) / 60_000),
      isMidway
        ? `, mid-rebalance retry ${midwayRetryCount}/${config.MIDWAY_RETRY_LIMIT}`
        : "",
    );
    /*-
     *  A failed re-open: when the rebalance started with a drained NFT
     *  (the user clicked Manage on an auto-retired closed position, and
     *  bot-cycle.js's `_executeAndRecord` set `_rebalanceStartedDrained`),
     *  any failure puts the position back where it was — closed,
     *  auto-retired, not managed — rather than leave it in a 30-minute
     *  drain-timer limbo while the user wonders why nothing is happening.
     *  The retire runs on the timer below, through the usual retire path
     *  (onRetire → status=stopped → the bot loop stops → its state is
     *  deleted → the dashboard shows it closed and not managed). No
     *  midway failure is set: it would block the retire or stay on screen.
     */
    if (botState._rebalanceStartedDrained) {
      log.info(
        "[bot] Re-open attempt for #%s failed — retiring in %ds (dashboard-poll window for alert)",
        position.tokenId,
        Math.round(dashboardHasPolledMs / 1000),
      );
      /*- Set `rebalancePaused: true` so the dashboard's per-position
       *  alert modal fires (`dashboard-alerts.js` `_showErrModal`
       *  gates on `rebalancePaused`).  Without this the user never
       *  sees what failed. */
      updateBotState({
        rebalanceError: errMsg,
        rebalancePaused: true,
        rebalanceFailedMidway: false,
      });
      log.info(
        "[bot] _handleError: rebalancePaused=true set for #%s, scheduling retire in %dms",
        position.tokenId,
        dashboardHasPolledMs,
      );
      /*-
       *  Delay the actual retire by `dashboardHasPolledMs` so the
       *  dashboard (3 s poll) reliably catches the paused state and
       *  fires the alert modal across multiple polls. A retire at once
       *  would take the position off within one poll cycle of the
       *  failure, and the alert would be missed. It calls
       *  `_handleRetire` directly, so the retire fires exactly when the
       *  delay elapses, whatever the poll interval. It bails if the user
       *  took action during the wait (a Slippage change clears
       *  rebalancePaused; a Manage click sets forceRebalance).
       */
      setTimeout(() => {
        if (_stopped) {
          log.info(
            "[bot] Re-open retire timer: #%s already stopped — skip",
            position.tokenId,
          );
          return;
        }
        if (!botState.rebalancePaused) {
          log.info(
            "[bot] Re-open retire timer: #%s no longer paused (slippage cleared?) — skip",
            position.tokenId,
          );
          return;
        }
        if (botState.forceRebalance) {
          log.info(
            "[bot] Re-open retire timer: #%s forceRebalance set (user retried) — skip",
            position.tokenId,
          );
          return;
        }
        log.info(
          "[bot] Re-open retire delay elapsed (%dms) — auto-retiring #%s",
          dashboardHasPolledMs,
          position.tokenId,
        );
        _handleRetire(0).catch((err) =>
          log.warn("[bot] Re-open retire error: %s", err.message),
        );
      }, dashboardHasPolledMs);
      return;
    }
    const isSwapAbort = /swap aborted/i.test(errMsg);
    const paused = isSwapAbort || midwayExhausted;
    const displayErr = midwayExhausted
      ? `Mid-rebalance recovery failed after ${config.MIDWAY_RETRY_LIMIT} attempts: ` +
        errMsg
      : errMsg;
    updateBotState({
      rebalanceError: displayErr,
      rebalancePaused: paused,
      rebalanceFailedMidway: isMidway && !midwayExhausted,
    });
  }

  function _handleRecovery() {
    const oorMin = Math.round((Date.now() - firstFailureAt) / 60_000);
    log.info(
      `[bot] Price returned to range after ~${oorMin}m of failures — clearing`,
    );
    firstFailureAt = null;
    midwayRetryCount = 0;
    updateBotState({
      rebalanceError: null,
      rebalancePaused: false,
      rebalanceFailedMidway: false,
      oorRecoveredMin: oorMin,
    });
    setTimeout(
      () => updateBotState({ oorRecoveredMin: 0 }),
      dashboardHasPolledMs,
    );
  }

  function _checkGas() {
    /*- alertState is intentionally omitted — gas is a wallet-level
     *  concern, so gas-monitor maintains a shared alertState keyed by
     *  address.  All managed positions polling in parallel will see the
     *  same flags and only the first will fire a notification per
     *  tier-transition. */
    checkGasBalance({
      provider,
      address,
      position,
      getPositionCount: opts.getPositionCount || (() => 1),
    }).catch(() => {});
  }

  function _handleRebalanceSuccess(result) {
    rebalanceCount++;
    firstFailureAt = null;
    midwayRetryCount = 0;
    appendToPoolCache(position, address, result).catch(() => {});
    updateBotState({
      rebalanceError: null,
      rebalancePaused: false,
      rebalanceFailedMidway: false,
      activePosition: _activePosSummary(position),
      throttleState: throttle.getState(),
    });
    /*-
     *  One-shot signals stay in `/api/status` until the dashboard has
     *  polled at least once (`dashboardHasPolledMs`,
     *  src/bot/dashboard-has-polled.js), then
     *  clear. The dashboard dedupes residualWarning by its `at`
     *  timestamp, so showing it once then clearing server-side keeps a
     *  stale warning from re-triggering after the user has dismissed it.
     */
    if (botState.rangeRounded)
      setTimeout(
        () => updateBotState({ rangeRounded: null }),
        dashboardHasPolledMs,
      );
    if (botState.residualWarning)
      setTimeout(
        () => updateBotState({ residualWarning: null }),
        dashboardHasPolledMs,
      );
  }

  /* Dispatch pollCycle result to the appropriate branch handler. */
  function _processPollResult(result) {
    if (result.rebalanced) {
      _handleRebalanceSuccess(result);
    } else if (result.gasDeferred) {
      log.info(`[bot] Next retry in ${GAS_DEFER_MS / 60_000}m (gas deferral)`);
    } else if (result.error) {
      _handleError(result);
    } else if (result.pollError) {
      /*- Pool-state RPC hiccup — already logged by pollCycle.  Do NOT
       *  set firstFailureAt or touch recovery state: a transient RPC
       *  timeout is not a rebalance attempt, so treating it as one
       *  would fire a spurious "Position Recovered" modal on the next
       *  successful poll (most visible on full-range positions that
       *  can never actually go OOR). */
    } else if (firstFailureAt && isRecoveryResult(result, botState)) {
      _handleRecovery();
    }
  }

  /**
   * Stop the loop, fire the optional retirement callback (`onRetire`,
   * made by `createOnRetire` in src/bot/position-states.js), and mark the
   * bot state accordingly. Called from `poll` when pollCycle reports that
   * a drained position has exceeded the retirement window.  The NFT is
   * not burned — this is a pure software state flip; the user can
   * re-manage it from the dashboard at any time.
   * @param {number} drainedForMs  How long the position has held no
   *   liquidity.
   */
  async function _handleRetire(drainedForMs) {
    log.info(
      "[bot] Retiring drained position #%s (no tx in flight)",
      position.tokenId,
    );
    _stopped = true;
    _scheduler.stop();
    /*- `lastRetiredAt` is a numeric epoch (ms) consumed by the
     *  dashboard's Manage-button compute (`src/client/web/js/dashboard-manage-ui.js`)
     *  for its post-retire debounce window — the button stays disabled
     *  for ~7.5s after retire so the alert modal has time to render before
     *  the button re-enables.  Separate from the human-readable
     *  `retiredAt` ISO string because the dashboard's compute is pure
     *  Date.now() arithmetic and `new Date(iso).getTime()` adds parse
     *  cost on every poll/render.  Transient signal: NOT persisted to
     *  disk (drops to undefined on server restart, which is harmless —
     *  the dashboard simply skips the debounce branch). */
    updateBotState({
      running: false,
      retired: true,
      retiredAt: new Date().toISOString(),
      lastRetiredAt: Date.now(),
      drainedForMs: drainedForMs || null,
    });
    if (opts.onRetire) {
      try {
        await opts.onRetire(position.tokenId);
      } catch (err) {
        log.warn("[bot] onRetire callback error: %s", err.message);
      }
    }
  }

  /**
   * Start the scan that waited for a move, now that the poll which
   * decided it has ended (src/bot/scan-state.js). One that still may not
   * start, since a Rebalance Now waits for gas, say, waits on.
   */
  function _startWaitingScan() {
    if (botState._scanWaiting !== true) return;
    botState
      ._triggerScan?.()
      .catch((err) =>
        log.warn("[bot] Scan that waited for a move failed: %s", err.message),
      );
  }

  const poll = async () => {
    /*- Defensive halt check: if stop() ran while a previously scheduled
     *  poll was queued (or after a tail-call _scheduleNext lost the race
     *  against stop's clearTimeout), drop this invocation.  Without this,
     *  a position removed from the LP Browser could still fire one more
     *  poll — including the 60-min gas-defer retry. */
    if (_stopped) return;
    if (polling) return;
    polling = true;
    _scheduler.setPolling(true);
    _reloadFromConfig(gc, throttle);
    /* Set when a special action (rebalance/compound/nonce-cancel) completed
     * this cycle — triggers a fast follow-up poll so the dashboard KPIs
     * refresh immediately instead of waiting CHECK_INTERVAL_SEC. */
    let specialActionCompleted = false;
    // Set when this cycle's rebalance waited for gas, which sets the next wait.
    let gasDeferred = false;
    let retireRequest = null;
    try {
      const result = await pollCycle({
        signer,
        provider,
        address,
        position,
        throttle,
        dryRun,
        updateBotState,
        _rebalanceCount: rebalanceCount,
        _botState: botState,
        _pnlTracker: pnlTracker,
        _rebalanceEvents: rebalanceEvents,
        _residualTracker: residualTracker,
        _coinInOtherNfts: botState._coinInOtherNfts || null,
        _walletDepositStates: botState._walletDepositStates,
        _getConfig: gc,
        _poolKey: botState._poolKey || null,
        _recordPoolRebalance: botState._recordPoolRebalance || null,
        _canRebalancePool: botState._canRebalancePool || null,
        /*-
         *  The lock every position's loop is given, so only one position
         *  moves at a time: a rebalance or compound holds it from its
         *  first transaction until its last confirms.
         */
        _rebalanceLock: botState._rebalanceLock ?? null,
        _applyCurrentNftFigures: applyCurrentNftFigures,
        // The deposit count a poll makes when the wallet's coins rise.
        _countDepositsOnRise: countDepositsOnRise,
        /*-
         *  A stop or halt of this loop, a stop of the app, or a wallet
         *  import holding every move (src/bot/app-phase.js) during this
         *  poll keeps it from starting a move. The app's two count even
         *  before anything can stop this loop: its first poll runs before
         *  its start hands back the handle a stop needs.
         */
        _isStopped: () => _stopped || isStopping() || movesHeld(),
      });
      if (result.rebalanced || result.cancelled || result.compounded)
        specialActionCompleted = true;
      gasDeferred = result.gasDeferred === true;
      if (result.retired) retireRequest = result;
      _processPollResult(result);
    } catch (err) {
      if (!firstFailureAt) firstFailureAt = Date.now();
      log.error(
        `[bot] Poll error: ${err.message} (${Math.round((Date.now() - firstFailureAt) / 60_000)}m of failures)`,
      );
      _notify("otherError", {
        position: {
          tokenId: position.tokenId,
          fee: position.fee,
          token0: position.token0,
          token1: position.token1,
        },
        error: err.message,
      });
    } finally {
      polling = false;
      _scheduler.setPolling(false);
      _startWaitingScan();
    }
    if (retireRequest) {
      await _handleRetire(retireRequest.drainedForMs);
      return;
    }
    _checkGas();
    // Honor queued position switch (requested while rebalance was in progress)
    if (botState.pendingSwitch) {
      log.info("[bot] Honoring queued switch to #%s", botState.pendingSwitch);
      _stopped = true;
      _scheduler.stop();
      updateBotState({ running: false });
      return;
    }
    /*- If stop() ran while this poll was in flight, do not reschedule.
     *  Otherwise the tail _scheduleNext call below would overwrite the
     *  clearTimeout that stop() performed, and the loop would resurrect
     *  itself for one more cycle (most visibly: another 60-min gas-defer
     *  retry after the user clicked Remove). */
    if (_stopped) return;
    /*-
     *  After a completed special action, poll again in about two seconds,
     *  so the dashboard KPI numbers refresh promptly instead of waiting
     *  CHECK_INTERVAL_SEC; after a rebalance that waited for gas, wait
     *  gasDeferRetrySec; otherwise the poll interval.
     */
    _scheduleNext(
      nextCheckDelayMs({
        actionCompleted: specialActionCompleted,
        gasDeferred,
        checkIntervalMs: config.CHECK_INTERVAL_SEC * 1000,
        gasDeferMs: GAS_DEFER_MS,
        followUpMs: config.POLL_AFTER_ACTION_MS,
      }),
    );
  };

  await poll(); // First poll — gives the dashboard current position data
  log.info(`[bot] Polling every ${config.CHECK_INTERVAL_SEC}s`);

  /*-
   *  Lazy scan: expose _triggerScan for on-demand invocation. A scan asked
   *  for while a poll decides a move, or while a Rebalance Now or Compound
   *  Now waits to be made, waits (`_scanWaiting`), and the end of the poll
   *  that clears the move starts it (`_startWaitingScan`); a scan running
   *  then would read a chain the move is changing (src/bot/scan-state.js).
   */
  botState._triggerScan = async () => {
    if (!claimScanStart(botState)) return;
    /*-
     *  The pass is kept while it runs, so the held stop can wait for it to
     *  end (src/lib/stop-when-all-clear.js).
     */
    botState._scanDone = _scanPass();
    return botState._scanDone;
  };

  /** One scan pass, then a poll on what it found. */
  async function _scanPass() {
    try {
      _scheduler.cancel();
      await _scanAndReconstruct(
        provider,
        ethersLib,
        address,
        position,
        null,
        rebalanceEvents,
        updateBotState,
        throttle,
        pnlTracker,
        botState,
        pnlTracker?._epochKey,
      );
      await poll();
    } finally {
      endScan(botState);
    }
  }

  if (opts.eagerScan !== false) {
    await botState._triggerScan();
  } else {
    /*- Always fire a background event scan on startup so newly-started
     *  positions pick up on-chain rebalance events that aren't yet in
     *  the local cache (e.g. a rebalance that happened on a different
     *  machine). _scanHistory sets rebalanceScanComplete=false at start
     *  and _scanAndReconstruct flips it to true on completion, so the
     *  Sync badge shows "Syncing…" during the scan and "Synced" after. */
    botState._triggerScan();
    _scheduleNext();
  }
  /*-
   *  Lifetime-deposit recovery loop: every `config.LIFETIME_RESCAN_CHECK_MS`
   *  (app-runtime.json → poll.lifetimeRescanCheckMs), re-trigger the scan
   *  if recovery is needed.  Three independent conditions, ANY of which
   *  warrants a rescan:
   *
   *    1. `totalLifetimeDepositUsd <= 0` — the scan-total is missing
   *       entirely (e.g. because the startup scan failed silently while
   *       Moralis quota was exhausted, or no scan has ever succeeded).
   *
   *    2. `_needsFullRescan === true` — a rebalance fired and asked for
   *       the chain-wide figures to be re-derived, but `_triggerScan`
   *       (bot-cycle.js:160) ran into a silent failure in
   *       `_scanLifetimePoolData` and the flag is still set.  Without
   *       this gate condition the loop would early-return because the
   *       PRIOR scan's `totalLifetimeDepositUsd` is still positive: the
   *       rebalance path preserves in-memory totals rather than zeroing
   *       them, so `total > 0` alone cannot distinguish a completed
   *       scan from a failed one.
   *
   *    3. `lifetimeScanComplete === false` — covers the same window as
   *       (2) but from the dashboard-readiness flag's perspective.
   *       Belt-and-suspenders against any future failure path that
   *       lowers the readiness flag without setting `_needsFullRescan`.
   *
   *  The guard inside `_triggerScan` (`claimScanStart`) prevents overlap
   *  with any scan already in flight, and this timer stands aside while
   *  a scan runs (`isAscanRunningOnThisPosition`, src/bot/scan-state.js).
   *  See bot-recorder-lifetime.js for the `_lifetimeScanError` flag and
   *  bot-recorder.js for the `_needsFullRescan` setter this complements.
   */
  const lifetimeRescanTimer = setInterval(() => {
    if (_stopped) return;
    if (isAscanRunningOnThisPosition(botState)) return;
    const { needed, reason } = _needsLifetimeRescan(botState);
    if (!needed) return;
    const tokenIdStr = String(position.tokenId || "");
    const attempt = _countRescan(botState);
    log.info(
      "[bot] %s/%s NFT #%s %s: pool= %s — Auto-rescanning lifetime, retry #%d since startup (%s, lastError=%s)",
      position.token0Symbol || "Token0",
      position.token1Symbol || "Token1",
      tokenIdStr,
      emojiId(tokenIdStr),
      /*- Full address, never abbreviated, and followed by a space
       *  rather than punctuation so a double-click selects the address
       *  alone — same reason `hash= %s` is written that way throughout.
       *  Captured by the poll cycle from pool state it had already
       *  fetched, so it is unknown only before this position's first
       *  successful poll. */
      botState.poolAddress || "unresolved",
      attempt,
      reason,
      botState._lifetimeScanError || "none",
    );
    botState._triggerScan?.();
  }, config.LIFETIME_RESCAN_CHECK_MS);
  /*-
   *  Halt the loop, once: no further poll is scheduled, and a poll still
   *  under way starts no move, since a move asks `_stopped` right before
   *  it begins. It does not wait for that poll.
   */
  const halt = () => {
    if (_stopped) return;
    _stopped = true;
    _scheduler.stop();
    clearInterval(lifetimeRescanTimer);
    updateBotState({ running: false });
    log.info("[bot] Bot loop stopped");
  };
  return {
    /*-
     *  A Clear and a wallet import halt the loop without waiting: each is
     *  refused while a rebalance or compound is under way, so a poll
     *  still under way is only reading, and finishes on its own
     *  (src/bot/position-manager.js `haltAll`).
     */
    halt,
    stop() {
      /*-
       *  Halt the loop, then wait out a poll under way, every call, the
       *  first or a later one: a second stop, such as a second shutdown
       *  request, must not report the loop stopped while its poll could
       *  still be finishing a rebalance or compound.
       */
      halt();
      if (!polling) return Promise.resolve();
      return new Promise((resolve) => {
        const check = setInterval(() => {
          if (!polling) {
            clearInterval(check);
            resolve();
          }
        }, 50);
      });
    },
  };
}

module.exports = {
  pollCycle,
  isRecoveryResult,
  startBotLoop,
  _overridePnlWithRealValues,
  _initPnlTracker,
  _detectPosition,
  _tryInitPnlTracker,
  _needsLifetimeRescan, // exported for tests
  _countRescan, // exported for tests
};

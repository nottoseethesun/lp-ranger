/**
 * @file src/bot/bot-cycle.js
 * @module bot-cycle
 * @description
 * Poll cycle, execution and gates.  The bot's signing key is resolved in
 * src/bot/bot-private-key.js, not here.  Extracted from bot-loop.js.
 * (Config reload + the OOR trigger predicates live in
 * src/bot/bot-cycle-triggers.js.)
 */

"use strict";
const ethers = require("ethers");
const config = require("../lib/config");
const {
  gatesBeforeGuard,
  gatesFromGuard,
  snapForGuard,
} = require("./bot-cycle-gates");
const { countDeposits } = require("./deposit-count");
const { duringMoveInitiation } = require("./scan-state");
const { buildRebalanceOpts } = require("./bot-cycle-opts");
const { endIlGuardBlock } = require("./il-guard");
const {
  _isTimeoutExpired,
  _isBeyondThreshold,
} = require("./bot-cycle-triggers");
// key-store is retained for api-key-store.js; no longer used here directly.
const { emojiId, logCtx } = require("./logger");
const { log } = require("../lib/log");
const { isThisPositionDrained } = require("./position-drained");
const { getPoolState } = require("./rebalancer-pools");
const { executeRebalance, enrichResultUsd } = require("./rebalancer");
const { figuresAtCreation } = require("./rebalance-activity-figures");
const { applyEarlierDrain } = require("./earlier-drain");
const { getTokenSymbol } = require("../lib/token-symbol-cache");
const { notify } = require("../lib/telegram-notifications/telegram");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");
const {
  positionValueUsd: _positionValueUsd,
  fetchTokenPrices: _fetchTokenPrices,
  estimateGasCostUsd: _estimateGasCostUsd,
  actualGasCostUsd: _actualGasCostUsd,
  updatePnlAndStats: _updatePnlAndStats,
} = require("./bot-pnl-updater");
const {
  _closePnlEpoch,
  _recordResidual,
  _applyRebalanceResult,
  _activePosSummary,
} = require("./bot-recorder");
const { appendLog } = require("./rebalance-log");
const { PM_ABI } = require("./pm-abi");
const { spentGasOf, recordSpentGas } = require("./spent-gas");
const {
  checkCompound: _checkCompound,
  handleForceCompound: _handleForceCompound,
} = require("./bot-cycle-compound");
const {
  checkZeroLiquidity: _checkZeroLiquidity,
  checkRetireRequest: _checkRetireRequest,
  isAbortedDrained: _isAbortedDrained,
} = require("./bot-cycle-drain");
const {
  checkResidualCleanup: _checkResidualCleanup,
  classifyTrigger: _classifyTrigger,
  triggerReason: _triggerReason,
  updateCleanupState: _updateCleanupState,
  computeWalletResidualUsd: _computeWalletResidualUsd,
} = require("./bot-cycle-residual");
const { holdAfterPriceMove } = require("./price-moved-stop");
const {
  withFreshPricesAllowed,
  invalidatePriceCacheFor,
} = require("./price-fetcher");

/** Build a position descriptor for Telegram notifications. Carries the
 *  fields `buildHeader()` in `telegram-notifications/telegram.js` reads:
 *  `tokenId` (Position line), `fee` (Fee Tier line), and `token0`/`token1`
 *  (drive the symbol-pair lines via the cache fallback chain).  The
 *  pre-resolved `*Symbol` fields short-circuit that fallback when the
 *  cache hasn't been warmed yet (e.g. fresh otherError early in startup). */
function _notifyPos(position) {
  return {
    tokenId: position.tokenId,
    fee: position.fee,
    token0: position.token0,
    token1: position.token1,
    token0Symbol: getTokenSymbol(position.token0),
    token1Symbol: getTokenSymbol(position.token1),
  };
}

/*- Canonical 6-field log context for rebalance entry-point logs.  Used
 *  by both `_prepareRebalance` and `_handleRebalanceSuccess` so the
 *  field set is built in one place — see
 *  docs/claude/memory/feedback_logging.md. */
function _rebalanceCtx(deps, position) {
  return logCtx({
    chain: config.CHAIN_NAME,
    wallet: deps.address,
    factory: config.POSITION_MANAGER,
    tokenId: position.tokenId,
    symbol0: getTokenSymbol(position.token0),
    symbol1: getTokenSymbol(position.token1),
  });
}

/**
 * Log the rebalance's reason, acquire the lock, and prepare state for
 * rebalance.
 *
 * Returns null, with the lock let go, when the position's bot loop has
 * been stopped by then: no rebalance starts on a stopped loop. A stop
 * comes from Stop Managing or from the program shutting down. A signal to
 * the server exits within seconds and would cut a rebalance off after its
 * liquidity was removed; the stop route `npm run gentle-stop` asks for
 * waits for a move under way but starts none. Asked once the lock is held,
 * since the wait for another position's rebalance or compound can span
 * the stop.
 *
 * @param {object} deps  Poll-cycle deps; `_isStopped` reports the stop.
 * @returns {Promise<{release: Function|null, state: object,
 *   trigger: string}|null>}
 */
async function _prepareRebalance(deps) {
  const { position } = deps;
  const trigger = _classifyTrigger(deps._botState);
  log.info(
    "[rebalance] %s: %s — rebalancing…",
    _rebalanceCtx(deps, position),
    _triggerReason(trigger),
  );
  const lock = deps._rebalanceLock;
  const release = lock ? await lock.acquire() : null;
  if (lock)
    log.info(
      "[bot] Rebalance lock acquired for #%s (pending: %d)",
      position.tokenId,
      lock.pending(),
    );
  if (deps._isStopped?.() === true) {
    if (release) release();
    /*-
     *  Not started, so not under way: a Rebalance Now's mark comes off,
     *  or every Clear and wallet import would be refused until a restart
     *  (src/bot/under-way.js). The request itself stays, so a loop whose
     *  moves were only held, by an import that then failed, still makes
     *  it at its next check.
     */
    if (deps._botState) deps._botState.rebalanceInProgress = false;
    log.info(
      "[rebalance] %s: not started — the bot loop for this position has stopped, or a wallet import holds every move",
      _rebalanceCtx(deps, position),
    );
    return null;
  }
  const state = deps._botState || {};
  state.rebalanceInProgress = true;
  state.forceRebalance = false;
  return { release, state, trigger };
}

/** Handle all post-rebalance bookkeeping on success. */
async function _handleRebalanceSuccess(deps, result, state, throttle, pos) {
  // The new NFT starts with no Guard wait and no Guard alert.
  endIlGuardBlock(deps);
  _updateCleanupState(state, result.trigger, deps.updateBotState);
  throttle.recordRebalance();
  if (deps._recordPoolRebalance && deps._poolKey) {
    const pk = deps._poolKey(pos.token0, pos.token1, pos.fee);
    deps._recordPoolRebalance(pk);
    log.info(
      "[bot] Recorded pool rebalance: %s (daily=%d)",
      pk,
      throttle.getState().dailyCount,
    );
  } else {
    log.warn(
      "[bot] Pool rebalance NOT recorded: _recordPoolRebalance=%s _poolKey=%s",
      !!deps._recordPoolRebalance,
      !!deps._poolKey,
    );
  }
  /*-
   *  A rebalance that found the NFT already empty reports the wallet as
   *  what it collected. What the NFT gave back at its drain goes in
   *  first, so the dollar values and every record below are worked out
   *  from it (src/bot/earlier-drain.js).
   */
  const ctx = _rebalanceCtx(deps, pos);
  await applyEarlierDrain(result, { events: deps._rebalanceEvents, ctx });
  try {
    await enrichResultUsd(
      result,
      () => _fetchTokenPrices(pos.token0, pos.token1),
      pos.token0,
      pos.token1,
    );
  } catch (_) {
    /* prices unavailable */
  }
  // The Activity Log entry's Historical figure, before the log is written.
  const activityFigures = figuresAtCreation(result, deps._getConfig);
  Object.assign(result, activityFigures);
  _recordResidual(deps, result);
  /*- Enrich the residualWarning payload with the total tracked wallet
   *  residual USD (the same number the Lifetime panel shows) so the
   *  post-rebalance dialog can display it as the primary "Residual value"
   *  figure.  `imbalanceUsd` (the corrective-swap loop's last uncorrected
   *  swap amount) is kept on the payload as supporting technical detail. */
  if (result.residualWarning)
    result.residualWarning.walletResidualUsd = await _computeWalletResidualUsd(
      deps,
      result,
      pos.token0,
      pos.token1,
    );
  // Never throws: a failure is told to the operator (src/bot/rebalance-log.js).
  appendLog(result);
  log.info(
    "[rebalance] %s: Rebalance OK — new tokenId: #%s %s",
    ctx,
    String(result.newTokenId),
    emojiId(String(result.newTokenId)),
  );
  /*-
   *  `txHashes` lists the rebalance's transactions in the order they were
   *  sent, and the mint is the last of them.
   */
  notify("rebalanceSuccess", {
    position: _notifyPos(pos),
    message: `New NFT #${result.newTokenId}`,
    txHash: result.txHashes.at(-1),
  });
  await _closePnlEpoch(deps, result);
  _applyRebalanceResult(deps, result);
  if (deps._botState?._triggerScan) deps._botState._triggerScan();
}

/**
 * Make a rebalance and record it.
 *
 * Its first step counts the deposits the owner made since the last count
 * (src/bot/deposit-count.js), so the rebalance's records hold them as money
 * put in.
 *
 * @param {object} deps  Poll-cycle deps.
 * @param {object} ethersLib  ethers.
 * @returns {Promise<object>}  The poll's result.
 */
async function _executeAndRecord(deps, ethersLib) {
  const { signer, position, throttle } = deps;
  const prepared = await _prepareRebalance(deps);
  if (prepared === null) return { rebalanced: false, stopped: true };
  const { release, state, trigger } = prepared;
  try {
    await countDeposits(deps, "move");
    /*- Re-open detection: if the position is at zero liquidity when the
     *  rebalance starts, this attempt is a re-open of a previously
     *  retired position (user clicked Manage on a closed NFT, OR
     *  manual force-rebalance on a drained position).  Any rebalance
     *  failure should revert the position immediately to the
     *  closed/auto-retired state rather than leaving it in a 30-min
     *  drain-timer limbo (the user's directive: "put it back where it
     *  was when the Manage button was clicked in the first place").
     *  Flag is consumed in bot-loop.js's `_handleError`. */
    state._rebalanceStartedDrained = isThisPositionDrained(position);
    const result = await executeRebalance(
      signer,
      ethersLib,
      buildRebalanceOpts(deps, state),
    );
    // Stamp the trigger onto the result so downstream (logs, events,
    // Activity Log) can render the correct cause.
    result.trigger = trigger;
    // Price moved too fast — tokens are removed+swapped but not minted.
    // The position is held for the owner, with the advice on the
    // dashboard and by Telegram; the bot does not try again on its own.
    if (result.priceVolatile) {
      holdAfterPriceMove(state, deps.updateBotState, _notifyPos(position));
      /*-
       *  The liquidity removal and the swap before the stop confirmed
       *  and were paid for; the result carries their gas.
       */
      await recordSpentGas(spentGasOf(result), deps, _actualGasCostUsd);
      return { rebalanced: false, priceVolatile: true, trigger };
    }
    if (result.success) {
      await _handleRebalanceSuccess(deps, result, state, throttle, position);
    } else {
      log.error("[bot] Rebalance failed:", result.error);
      notify("rebalanceFail", {
        position: _notifyPos(position),
        error: result.error,
      });
      if (result.cancelled) {
        log.warn(
          "[bot] TX was auto-cancelled (nonce freed). Cancel TX: %s",
          result.cancelTxHash || "unknown",
        );
        notify("otherError", {
          position: _notifyPos(position),
          error: "TX auto-cancelled (stuck nonce freed)",
          txHash: result.cancelTxHash,
        });
        if (deps.updateBotState)
          deps.updateBotState({
            txCancelled: {
              message: result.error,
              cancelTxHash: result.cancelTxHash,
              at: new Date().toISOString(),
            },
          });
      }
      /*-
       *  Whether or not anything was cancelled, the failed rebalance may
       *  have paid gas: a cancel, or a failed swap's approvals, reverted
       *  swaps and cancels.
       */
      await recordSpentGas(spentGasOf(result), deps, _actualGasCostUsd);
    }
    /*- Clear the yellow "residual cleanup" banner on failure too; a failed
     *  cleanup should not leave the UI stuck in that state.  residualCleanupUsed
     *  is NOT set here — failures don't consume the cleanup opportunity. */
    if (!result.success && state.residualCleanupInProgress) {
      state.residualCleanupInProgress = false;
      if (deps.updateBotState)
        deps.updateBotState({ residualCleanupInProgress: false });
    }
    return {
      rebalanced: result.success,
      error: result.error,
      cancelled: result.cancelled,
      newTokenId: result.newTokenId,
      oldTokenId: result.oldTokenId,
      txHashes: result.txHashes,
      blockNumber: result.blockNumber,
      swapSources: result.swapSources,
      walletReadings: result.walletReadings,
      historical: result.historical,
      figuresDue: result.figuresDue,
      trigger,
    };
  } finally {
    /*-
     *  The rebalance is over, however it ended: a throw left it marked
     *  as under way, and every Clear and wallet import refused until a
     *  restart (src/bot/under-way.js).
     */
    state.rebalanceInProgress = false;
    if (release) {
      release();
      log.info("[bot] Rebalance lock released for #%s", position.tokenId);
    }
  }
}

/*-
 *  The share of the position's value, as a fraction, that a rebalance's
 *  estimated gas may reach before the rebalance waits for gas:
 *  bot-config-defaults.json → rebalanceGasDeferPct.
 */
const _GAS_DEFER_RATIO = readBotConfigDefaults().rebalanceGasDeferPct / 100;

/** Whether a rebalance's estimated gas is too large a share of the position's value. */
async function _isGasTooHigh(provider, position, poolState) {
  try {
    const gasCost = await _estimateGasCostUsd(provider);
    const prices = await _fetchTokenPrices(position.token0, position.token1);
    const posValue = _positionValueUsd(
      position,
      poolState,
      prices.price0,
      prices.price1,
    );
    if (posValue > 0 && gasCost > 0 && gasCost / posValue > _GAS_DEFER_RATIO) {
      log.warn(
        "[bot] Gas too high: $%s is %s%% of position ($%s) — deferring",
        gasCost.toFixed(4),
        ((gasCost / posValue) * 100).toFixed(2),
        posValue.toFixed(2),
      );
      return true;
    }
  } catch (_) {
    /* proceed if gas check fails */
  }
  return false;
}

/**
 * Whether the OOR Timeout alert goes out on this poll: once per
 * out-of-range spell, then at most once a UTC day while the spell
 * lasts. A spell outlives its timeout only while something holds the
 * rebalance (the daily cap, the throttle, the Impermanent Loss Guard,
 * a gas wait), and the timeout is checked on every poll, so the alert
 * would otherwise repeat on each one. `oorSince` is where the spell
 * began, so an alert sent before it belongs to an earlier spell. The
 * day is UTC, the day the daily cap counts.
 */
function _oorAlertDue(botSt, now) {
  const last = botSt._lastOorAlertAt;
  if (last === undefined || last === null || last < botSt.oorSince) return true;
  const utcDay = (t) => new Date(t).toISOString().slice(0, 10);
  return utcDay(now) !== utcDay(last);
}

/** Check range, threshold, and OOR timeout.  Returns early result or null. */
function _checkRangeAndThreshold(deps, poolState, emit) {
  const { position } = deps;
  const forced = !!deps._botState?.forceRebalance;
  const botSt = deps._botState || {};
  const inRange =
    poolState.tick >= position.tickLower && poolState.tick < position.tickUpper;
  if (inRange && !forced) {
    if (botSt.oorSince) {
      botSt.oorSince = null;
      emit({ oorSince: null });
    }
    return { rebalanced: false, inRange: true };
  }
  const gc = deps._getConfig;
  const beyondThreshold = forced || _isBeyondThreshold(poolState, position, gc);
  if (!beyondThreshold) {
    if (!botSt.oorSince) {
      botSt.oorSince = Date.now();
      emit({ oorSince: botSt.oorSince });
    }
    if (!_isTimeoutExpired(botSt, gc)) {
      emit({ withinThreshold: true });
      return { rebalanced: false, withinThreshold: true };
    }
    log.info("[bot] OOR timeout expired — triggering rebalance");
    const now = Date.now();
    if (_oorAlertDue(botSt, now)) {
      botSt._lastOorAlertAt = now;
      notify("oorTimeout", {
        position: _notifyPos(deps.position),
        message:
          "Position has been out of range beyond the configured timeout.",
      });
    }
  } else if (!forced && !botSt.oorSince) {
    botSt.oorSince = Date.now();
    emit({ oorSince: botSt.oorSince });
  }
  emit({ withinThreshold: false });
  return null;
}

/** Rewrite low-level RPC errors into user-readable messages. */
function _humanizeError(msg) {
  if (/insufficient funds|INSUFFICIENT_FUNDS/i.test(msg))
    return `Wallet has insufficient gas to send transactions. Send ${config.CHAIN.nativeCurrencySymbol} to the wallet and retry.`;
  return msg;
}

/**
 * Check throttle, daily cap, the Impermanent Loss Guard and dry run
 * before executing: the gates before the Guard, then the Guard's own
 * (src/bot/bot-cycle-gates.js). Returns early result or null.
 */
function _checkRebalanceGates(deps, poolState, forced, snap) {
  return (
    gatesBeforeGuard(deps, forced) ??
    gatesFromGuard(deps, poolState, forced, snap, _notifyPos)
  );
}

/**
 * Refresh position liquidity + ticks from chain.
 * Keeps the in-memory position object current after
 * rebalance mints a new NFT or external changes.
 */
async function _refreshPosition(position, ethersLib, provider) {
  try {
    const pm = new ethersLib.Contract(
      config.POSITION_MANAGER,
      PM_ABI,
      provider,
    );
    const d = await pm.positions(position.tokenId);
    position.liquidity = String(d.liquidity);
    if (d.tickLower !== undefined) position.tickLower = Number(d.tickLower);
    if (d.tickUpper !== undefined) position.tickUpper = Number(d.tickUpper);
  } catch (err) {
    log.warn(
      "[bot] _refreshPosition failed for #%s: %s",
      position.tokenId,
      err.message,
    );
  }
}

/*-
 * True when two liquidity readings differ.  `null`/`undefined` normalise
 * to `"0"` explicitly (not via the `x || 0` type-conversion trick, per the
 * "Type Checks" rule in CLAUDE-BEST-PRACTICES.md) so a first-poll snapshot
 * of an uninitialised position doesn't spuriously trigger the emit.  Used
 * to gate the pollCycle `activePosition` re-emit so a chain-observed drain
 * (or re-mint) propagates to the dashboard on the next `/api/status` poll
 * — see the fix for the "Open Positions badge stale on failed rebalance"
 * bug.
 */
function _liquidityChanged(prev, cur) {
  const p = prev !== undefined && prev !== null ? String(prev) : "0";
  const c = cur !== undefined && cur !== null ? String(cur) : "0";
  return p !== c;
}

/**
 * Check whether a compound should be triggered (manual or auto).
 * Runs after P&L update so unclaimed fees are fresh.
 * @param {object} deps  Bot deps (including _botState, _getConfig).
 * @param {object} poolState  Current pool state.
 * @param {object} ethersLib  ethers module.
 */
/**
 * Run the range-check → gate → gas-check → execute path after the
 * poll-cycle's pnl + cleanup-detection steps have finished.  Extracted
 * to keep `pollCycle` under the complexity cap.
 *
 * A position in range, or out of range inside the OOR threshold before
 * its timeout, is checked for an automatic compound; past the threshold
 * or the timeout, or with a Rebalance Now or a residual cleanup asked
 * for, it goes to the rebalance path.  Each move it decides
 * is decided inside `duringMoveInitiation`, so no scan of the position
 * starts until the decision and any move it allows are over
 * (src/bot/scan-state.js).
 */
async function _runRangeAndExec(
  deps,
  ethersLib,
  poolState,
  emit,
  compounded,
  snap,
) {
  const rangeCheck = _checkRangeAndThreshold(deps, poolState, emit);
  if (rangeCheck) {
    const autoCompounded = await duringMoveInitiation(deps._botState, () =>
      _checkCompound(deps, poolState, ethersLib, _refreshPosition),
    );
    if (compounded || autoCompounded) rangeCheck.compounded = true;
    return rangeCheck;
  }
  return duringMoveInitiation(deps._botState, () =>
    _decideRebalance(deps, ethersLib, poolState, compounded, snap),
  );
}

/**
 * The rebalance path: the gates, the Guard's figures, the gas check, then
 * the rebalance.
 */
async function _decideRebalance(deps, ethersLib, poolState, compounded, snap) {
  /*- Residual-cleanup rebalances use `forceRebalance` to pass the range
   *  check (so they can run when in range) but must still respect all
   *  throttle / pause / daily-cap / dry-run gates per user spec.  Treat
   *  a cleanup-in-progress rebalance as NOT user-forced for gate purposes. */
  const cleanup = !!deps._botState?.residualCleanupInProgress;
  const forced = !!deps._botState?.forceRebalance && !cleanup;
  if (config.VERBOSE)
    log.info(
      "[bot] pollCycle: OOR on #%s, forced=%s, cleanup=%s, tick=%d range=[%d,%d]",
      deps.position.tokenId,
      forced,
      cleanup,
      poolState.tick,
      deps.position.tickLower,
      deps.position.tickUpper,
    );
  let gate = gatesBeforeGuard(deps, forced);
  if (gate === null) {
    const guardSnap = await snapForGuard(
      deps,
      poolState,
      ethersLib,
      forced,
      snap,
    );
    gate = gatesFromGuard(deps, poolState, forced, guardSnap, _notifyPos);
  }
  if (gate) {
    if (compounded) gate.compounded = true;
    return gate;
  }
  /*- Idle-driven price-lookup pause: drop cached prices for this
   *  position's tokens and run the move under `withFreshPricesAllowed`
   *  so every downstream price fetch (the gas gate, swap-gates,
   *  rebalancer-execute, rebalancer-correct, bot-pnl-updater, dust)
   *  passes the pause flag, with the cache lifetime shortened to
   *  `moveCacheTtlMs`.  Counter is decremented
   *  in `finally` so a thrown error still restores the prior pause
   *  state.
   *
   *  The gas gate is INSIDE the scope because deciding whether a move
   *  is worth its gas is part of the move.  It compares gas cost
   *  against position value, both in USD, and defers only when both are
   *  above zero — so a paused read answers it with a cached price of
   *  any age, or with nothing at all on a process that has never
   *  fetched one, and in that case the comparison silently passes and
   *  an uneconomic rebalance proceeds.
   *
   *  It runs only after every other gate has passed, so the fetch costs
   *  one lookup per rebalance actually being attempted, not one per
   *  poll — which is the traffic the pause exists to stop. */
  invalidatePriceCacheFor([
    { token: deps.position.token0 },
    { token: deps.position.token1 },
  ]);
  const execResult = await withFreshPricesAllowed(async () => {
    if (await _isGasTooHigh(deps.provider, deps.position, poolState))
      return { rebalanced: false, gasDeferred: true };
    return _executeAndRecord(deps, ethersLib);
  });
  if (compounded) execResult.compounded = true;
  return execResult;
}

/** Single poll iteration: check range, threshold, throttle, then rebalance if needed. */
async function pollCycle(deps) {
  const { provider, position, throttle } = deps;
  const ethersLib = deps._ethersLib || ethers;
  const emit = deps.updateBotState || (() => {});
  throttle.tick();
  /*- Fresh throttle snapshot every poll.  Previously `throttleState`
   *  was emitted only at bot startup (BEFORE the first
   *  `_reloadFromConfig` applied the saved per-position
   *  minRebalanceIntervalMin), after a successful rebalance, and after
   *  a history scan — so a quiet position served a stale snapshot
   *  carrying the global default interval, and the dashboard's
   *  Doubling Trigger Window label read 4× the wrong value after a
   *  page refresh (user-reported).  bot-loop runs `_reloadFromConfig`
   *  immediately before pollCycle, so this snapshot reflects the saved
   *  config; emitting after `tick()` also surfaces doubling-expiry
   *  without waiting for the next rebalance. */
  emit({ throttleState: throttle.getState() });
  /*- Un-healable token data (flagged by the lifetime scan's heal step)
   *  preempts everything: fire the Telegram + signal retire before any
   *  pool-state / Moralis read for a position we are about to auto-stop. */
  const retireReq = _checkRetireRequest(deps);
  if (retireReq) return retireReq;
  /*-
   *  Aborted-and-drained short-circuit: skip all RPC/Moralis work for
   *  positions waiting on user-event-driven resolution (Slippage
   *  change / Manage re-click) OR the clock-driven retire
   *  (`config.DRAINED_RETIRE_MS`).
   *  Drain timer still advances via checkZeroLiquidity.
   */
  if (_isAbortedDrained(deps)) {
    return _checkZeroLiquidity(deps) || { rebalanced: false };
  }
  let poolState;
  try {
    poolState = await getPoolState(ethersLib, {
      factoryAddress: config.FACTORY,
      token0: position.token0,
      token1: position.token1,
      fee: position.fee,
    });
  } catch (err) {
    /*- pollError (not error) — a pool-state RPC failure is a polling
     *  hiccup, not a failed rebalance attempt.  Surfacing it as `error`
     *  would set firstFailureAt in bot-loop and later trigger a spurious
     *  "Position Recovered" modal on the next successful poll. */
    log.error("[bot] Pool state error:", err.message);
    return { rebalanced: false, pollError: err.message };
  }
  /*- Kept so log lines can name the pool by address without paying for
   *  it.  Resolving one costs a `factory.getPool` call, and the only
   *  pool identity otherwise reachable outside a poll is the
   *  token0/token1/fee triple — which does not match what a block
   *  explorer or the 9mm UI shows.  `getPoolState` has just returned it
   *  here, so this is a free copy rather than a second lookup.
   *
   *  Deliberately on botState and not on `position`: the position
   *  object is re-emitted to the dashboard via `_activePosSummary`, and
   *  a field added there becomes part of that payload's contract. */
  if (deps._botState !== undefined && deps._botState !== null)
    deps._botState.poolAddress = poolState.poolAddress;
  const prevLiquidity = position.liquidity;
  await _refreshPosition(position, ethersLib, provider);
  /*- On liquidity change (drain, external mint, rebalance-follow), re-emit
   *  activePosition so the dashboard's /api/status view refreshes.  Without
   *  this, the "Open Positions" badge and LP Position Browser stayed stale
   *  after a mid-rebalance drain until the user manually switched positions. */
  if (_liquidityChanged(prevLiquidity, position.liquidity)) {
    emit({ activePosition: _activePosSummary(position) });
  }
  const snap = await _updatePnlAndStats(deps, poolState, ethersLib);
  const zeroLiqResult = _checkZeroLiquidity(deps);
  if (zeroLiqResult) return zeroLiqResult;
  // A Compound Now is decided like every move (src/bot/scan-state.js).
  const compounded = await duringMoveInitiation(deps._botState, () =>
    _handleForceCompound(
      deps,
      poolState,
      ethersLib,
      position,
      provider,
      _refreshPosition,
    ),
  );
  /*- Residual-cleanup check runs AFTER the pnl update (so `snap` has
   *  fresh residual/currentValue numbers) but BEFORE the range check, so
   *  the cleanup can fire even when the position is in range. */
  _checkResidualCleanup(deps, snap);
  if (deps._botState?.forceRebalance)
    log.info("[bot] Force rebalance requested");
  return _runRangeAndExec(deps, ethersLib, poolState, emit, compounded, snap);
}

module.exports = {
  _executeAndRecord,
  _isGasTooHigh,
  _checkRangeAndThreshold,
  _checkZeroLiquidity,
  _humanizeError,
  _checkRebalanceGates,
  _liquidityChanged,
  _runRangeAndExec, // exported for tests
  pollCycle,
};

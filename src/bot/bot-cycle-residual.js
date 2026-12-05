/**
 * @file src/bot/bot-cycle-residual.js
 * @module bot-cycle-residual
 * @description
 * The Automatic Residual Cleanup: a rebalance, after the last one, that
 * sweeps as many of the wallet's coins of the pool as it can into the
 * position.
 *
 * A rebalance mints with every coin of the pool's two that is in the
 * wallet, whoever's it is, so the cleanup measures the wallet's whole
 * balance of the two coins: the position's own leftovers, a deposit still
 * waiting, coins that are no position's, and coins another managed
 * position holds in the wallet. The poll reads it once
 * (`deps._walletPoolCoinsUsd`, src/bot/bot-pnl-updater.js). It is no P&L
 * figure, so the position's LP Position Accounting Ledger is not read;
 * the ledgers record whose coins the cleanup's mint used, so every
 * position's figures stay right.
 *
 * After every successful normal (OOR) or manual rebalance the bot sets
 * `state.lastRebalanceAt` and clears `state.residualCleanupUsed`.  On
 * subsequent poll cycles, once `delayMs` has elapsed, this module checks
 * whether that balance is a meaningful share of the position and it
 * together — `wallet / (LP + wallet) × 100 > thresholdPct` — and if so
 * arms `forceRebalance` + `residualCleanupInProgress` so the normal
 * rebalance path executes with the cleanup label. Once the rebalance
 * holds the lock, the wallet is read again (`confirmResidualCleanup`), and
 * the rebalance is not sent when the share has fallen to the threshold
 * meanwhile.
 *
 * Back-to-back cleanups are prevented by `residualCleanupUsed`, which is
 * set when a cleanup succeeds and cleared only when the next normal or
 * manual rebalance succeeds.  A cleanup's own success does NOT refresh
 * `lastRebalanceAt`, so the flag stays true and no second cleanup can
 * arm against the same baseline.
 *
 * All standard rebalance gates (throttle, daily cap, doubling, paused
 * state, dry-run) still apply — this module only decides
 * *whether to ask for a rebalance*; it never bypasses downstream gates.
 */

"use strict";

const { log } = require("../lib/log");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");
const { readWalletPoolCoins, walletCoinsUsd } = require("./wallet-pool-coins");

/** Last-resort defaults exported for tests; the live values come from the
 *  `residualCleanup` group in bot-config-defaults.json. */
const _DEFAULT_DELAY_MS = 10 * 60_000;
const _DEFAULT_THRESHOLD_PCT = 5;

/*- Load the residualCleanup group at module init.  Per-key fallback to
 *  the shipped defaults is performed inside readBotConfigDefaults so a
 *  partially-edited JSON still yields a fully-populated TUNABLES object. */
const TUNABLES = readBotConfigDefaults().residualCleanup;

/**
 * Evaluate every state gate and return a classified reason.  Callers
 * log the reason only on transitions to avoid per-poll spam.
 * @returns {{allowed:boolean, reason:string, detail?:string}}
 */
function _evaluateArmingGates(state) {
  if (!state) return { allowed: false, reason: "no-state" };
  if (state.rebalanceInProgress)
    return { allowed: false, reason: "rebalance-in-progress" };
  if (state.residualCleanupUsed)
    return { allowed: false, reason: "cleanup-used-awaiting-normal-rebalance" };
  if (state.rebalancePaused)
    return { allowed: false, reason: "rebalance-paused" };
  if (state.forceRebalance)
    return { allowed: false, reason: "manual-rebalance-pending" };
  if (state.residualCleanupInProgress)
    return { allowed: false, reason: "cleanup-already-in-progress" };
  const lastAt = state.lastRebalanceAt;
  if (!lastAt) return { allowed: false, reason: "no-last-rebalance-timestamp" };
  const elapsed = Date.now() - lastAt;
  if (elapsed < TUNABLES.delayMs) {
    const minsRemaining = Math.ceil((TUNABLES.delayMs - elapsed) / 60_000);
    return {
      allowed: false,
      reason: "cooldown",
      detail: `${minsRemaining} min remaining`,
    };
  }
  return { allowed: true, reason: "ok" };
}

/*- WeakMap so each position's state object tracks its own last-logged
 *  gate reason independently.  Prevents cross-position log bleed and
 *  lets a restart start fresh without any persistence. */
const _lastLoggedReason = new WeakMap();

/** The share for a log line: two places, or "n/a" with none. */
function _shareText(sharePct) {
  return sharePct === null ? "n/a" : `${sharePct.toFixed(2)}%`;
}

/**
 * Log the current gate reason only when it changes from the last
 * logged value for this state object.  Keeps the poll loop quiet
 * during long cooldowns while still surfacing every transition.
 */
function _logGateTransition(state, decision, sharePct) {
  const share = _shareText(sharePct);
  const key = decision.reason + (decision.detail ? `:${decision.detail}` : "");
  if (_lastLoggedReason.get(state) === key) return;
  _lastLoggedReason.set(state, key);
  if (decision.allowed) {
    log.info(
      "[residual-cleanup] gates open; the wallet's coins of the pool are %s of the position and them together (threshold=%s%%)",
      share,
      TUNABLES.thresholdPct,
    );
  } else {
    log.info(
      "[residual-cleanup] not arming: %s%s (the wallet's coins of the pool: %s of the position and them together, threshold=%s%%)",
      decision.reason,
      decision.detail ? ` (${decision.detail})` : "",
      share,
      TUNABLES.thresholdPct,
    );
  }
}

/**
 * The wallet's coins of the pool as a share of the position and them
 * together. Null when the wallet's coins have no value known, or the
 * position has no value.
 *
 * @param {number} lpValue  The position's value, in dollars.
 * @param {number|null} walletUsd  The wallet's coins of the pool, in
 *   dollars.
 * @returns {number|null}  A percentage.
 */
function _walletShare(lpValue, walletUsd) {
  if (walletUsd === null || !(lpValue > 0)) return null;
  if (walletUsd <= 0) return 0;
  return (walletUsd / (lpValue + walletUsd)) * 100;
}

/** Mutate state + emit UI signal so downstream code picks up cleanup mode. */
function _armCleanup(deps, sharePct, walletUsd, lpValue) {
  const state = deps._botState;
  log.info(
    "[residual-cleanup] arming cleanup: the wallet holds $%s of the pool's coins (%s%% of $%s with the position), minutes since last rebalance=%d, threshold=%s%%",
    walletUsd.toFixed(2),
    sharePct.toFixed(2),
    (lpValue + walletUsd).toFixed(2),
    Math.round((Date.now() - state.lastRebalanceAt) / 60_000),
    TUNABLES.thresholdPct,
  );
  state.forceRebalance = true;
  state.residualCleanupInProgress = true;
  if (deps.updateBotState)
    deps.updateBotState({ residualCleanupInProgress: true });
}

/**
 * Decide whether this poll cycle should fire an automatic residual
 * cleanup.  When true is returned, the caller's bot state has already
 * been mutated to set `forceRebalance = true` and
 * `residualCleanupInProgress = true`; downstream gates (throttle,
 * pause, daily cap, dry-run) are still responsible for actually
 * executing or deferring.
 *
 * All of the following must hold for the function to arm:
 *   - `state.lastRebalanceAt` is set and at least `delayMs` old
 *   - No state flag blocks arming (see `_evaluateArmingGates`)
 *   - this poll valued the wallet's coins of the pool
 *     (`deps._walletPoolCoinsUsd`) and `snap.currentValue > 0`
 *   - `wallet / (LP + wallet) * 100 > thresholdPct`
 *   - `throttle.canRebalance().allowed` (non-consuming check)
 *
 * @param {object} deps      Poll-cycle deps (uses `_botState`, `throttle`,
 *   `_walletPoolCoinsUsd`).
 * @param {object|null} snap P&L snapshot from `updatePnlAndStats` (may be null).
 * @returns {boolean} true iff cleanup was armed.
 */
function checkResidualCleanup(deps, snap) {
  if (!snap) return false;
  const state = deps._botState;
  const gate = _evaluateArmingGates(state);
  const lpValue = Number(snap.currentValue) || 0;
  const walletUsd = deps._walletPoolCoinsUsd ?? null;
  const sharePct = _walletShare(lpValue, walletUsd);
  if (!gate.allowed) {
    _logGateTransition(state, gate, sharePct);
    return false;
  }
  if (sharePct === null) {
    const reason =
      walletUsd === null ? "wallet-coins-not-valued" : "no-position-value";
    _logGateTransition(state, { allowed: false, reason }, sharePct);
    return false;
  }
  if (sharePct <= TUNABLES.thresholdPct) {
    _logGateTransition(
      state,
      { allowed: false, reason: "below-threshold" },
      sharePct,
    );
    return false;
  }
  const can = deps.throttle?.canRebalance?.();
  if (can && !can.allowed) {
    _logGateTransition(
      state,
      { allowed: false, reason: "throttled", detail: can.reason },
      sharePct,
    );
    return false;
  }
  /*- Clear transition memory on success so the next blocking reason
   *  after this cleanup fires logs fresh (e.g. cleanup-used). */
  _lastLoggedReason.delete(state);
  _armCleanup(deps, sharePct, walletUsd, lpValue);
  return true;
}

/**
 * Whether an armed cleanup still has coins to sweep, read again once its
 * rebalance holds the lock: the wallet's coins of the pool, fresh, valued
 * at this poll's prices, against the position's value. Held back by a gate
 * meanwhile, or waiting for the lock while another position moved, the
 * wallet may hold fewer coins than when it armed. Never throws: a reading
 * that fails sends no rebalance.
 *
 * @param {object} deps  Poll-cycle deps (uses `signer`, `provider`,
 *   `position`, `_lastPrice0`, `_lastPrice1`).
 * @param {object} ethersLib  ethers, or a test's stand-in.
 * @param {{decimals0: number, decimals1: number}} poolState  This poll's
 *   pool state.
 * @param {object|null} snap  This poll's P&L snapshot: the position's
 *   value.
 * @returns {Promise<boolean>}  Whether to send the rebalance.
 */
async function confirmResidualCleanup(deps, ethersLib, poolState, snap) {
  const lpValue = Number(snap?.currentValue) || 0;
  let walletUsd;
  try {
    const wallet = await deps.signer.getAddress();
    const balances = await readWalletPoolCoins(
      ethersLib,
      deps.provider,
      wallet,
      deps.position,
    );
    walletUsd = walletCoinsUsd(
      balances,
      poolState,
      deps._lastPrice0,
      deps._lastPrice1,
    );
  } catch (err) {
    log.warn(
      "[residual-cleanup] the wallet could not be read again before the cleanup, so it is not sent: %s",
      err.message ?? err,
    );
    return false;
  }
  const sharePct = _walletShare(lpValue, walletUsd);
  const send = sharePct !== null && sharePct > TUNABLES.thresholdPct;
  log.info(
    "[residual-cleanup] the wallet read again holds %s of the pool's coins, %s of the position and them together (threshold=%s%%): %s",
    walletUsd === null ? "coins with no price" : `$${walletUsd.toFixed(2)}`,
    _shareText(sharePct),
    TUNABLES.thresholdPct,
    send ? "sending the cleanup" : "the cleanup is not sent",
  );
  return send;
}

/**
 * Take an armed cleanup down without a rebalance: the wallet read again
 * no longer holds coins enough to sweep. Not counted as used, so a later
 * rise can arm it again.
 *
 * @param {object} state  Bot state object.
 * @param {Function|null} emit  Optional updateBotState callback.
 */
function cancelResidualCleanup(state, emit) {
  if (!state.residualCleanupInProgress) return;
  state.residualCleanupInProgress = false;
  if (emit) emit({ residualCleanupInProgress: false });
}

/**
 * Classify the trigger behind the current rebalance based on the bot
 * state at rebalance-prepare time.
 *   residual-cleanup → automatic cleanup armed by `checkResidualCleanup`
 *   manual           → user clicked Rebalance Now (forceRebalance only)
 *   out-of-range     → default cause (OOR or OOR-timeout)
 *
 * @param {object|null} botState
 * @returns {"residual-cleanup"|"manual"|"out-of-range"}
 */
function classifyTrigger(botState) {
  if (botState?.residualCleanupInProgress) return "residual-cleanup";
  if (botState?.forceRebalance) return "manual";
  return "out-of-range";
}

/** Human-readable log reason for a classified trigger. */
function triggerReason(trigger) {
  if (trigger === "residual-cleanup")
    return "Residual cleanup rebalance (automatic)";
  if (trigger === "manual") return "Manual rebalance requested";
  return "Position out of range";
}

/**
 * Update residual-cleanup state after a successful rebalance.
 * Cleanup successes set `residualCleanupUsed` (prevents back-to-back
 * cleanup re-arming against the same baseline) but do NOT refresh
 * `lastRebalanceAt`.  Normal/manual successes clear the used flag and
 * stamp `lastRebalanceAt` so the next cleanup window starts.
 *
 * @param {object} state   Bot state object.
 * @param {string} trigger One of the values returned by `classifyTrigger`.
 * @param {Function|null} emit  Optional updateBotState callback.
 */
function updateCleanupState(state, trigger, emit) {
  if (trigger === "residual-cleanup") {
    state.residualCleanupUsed = true;
  } else {
    state.residualCleanupUsed = false;
    state.lastRebalanceAt = Date.now();
  }
  if (state.residualCleanupInProgress) {
    state.residualCleanupInProgress = false;
    if (emit) emit({ residualCleanupInProgress: false });
  }
}

module.exports = {
  checkResidualCleanup,
  confirmResidualCleanup,
  cancelResidualCleanup,
  classifyTrigger,
  triggerReason,
  updateCleanupState,
  TUNABLES,
  _DEFAULT_DELAY_MS,
  _DEFAULT_THRESHOLD_PCT,
};

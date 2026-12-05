/**
 * @file src/bot/rescan-prices.js
 * @description
 * Re-scan Prices (`POST /api/position/rescan-prices`), the bot's part —
 * the narrow counterpart to Reload Current Position. The server answers
 * with what it returns (src/server/bot-result.js).
 *
 * Why it exists:
 *   Every USD figure the app records is `amount x price`. The amounts
 *   come from chain and are reliable; the prices come from a cascade
 *   (`src/bot/price-source-cascade.js`) that accepts the first source
 *   returning any positive number, with no plausibility check. One bad
 *   response therefore lands in whichever stored dollar figure was being
 *   computed — the price of an addition another wallet paid for, the
 *   price of an amount in the position's LP Position Accounting Ledger,
 *   or the HODL baseline's entry value, the NFT's value at its mint,
 *   which the open period's P&L starts from — and neither the lifetime
 *   scan nor the ledgers' build prices again what is already priced, so
 *   the bad one is permanent. (Fees Compounded is kept as coins and priced at every
 *   poll, so a bad price there passes with the next good one.) Reload
 *   Current Position fixes it, but wipes every on-chain-derived figure
 *   and re-scans the pool's whole Transfer history, back
 *   `historyLookbackYears` (five years as shipped), which can take hours.
 *
 *   Re-scan Prices fixes only those prices. It asks the position's next
 *   lifetime scan to price again, at freshly fetched prices, the
 *   additions another wallet paid for and the HODL baseline's entry
 *   value, from token amounts it re-reads from the chain, and to count
 *   the compounded coins again. The rest of Total Lifetime Deposit is the
 *   position's LP Position Accounting Ledger: the pass's build prices each
 *   of its amounts of money put in or taken out again at its own block,
 *   past the price cache (`repriceKey`,
 *   src/bot/lp-position-accounting-ledger-prices.js).
 *
 *   It deletes nothing. Each figure is overwritten once its replacement
 *   exists, so a scan that fails, or a price source that answers with
 *   nothing, leaves the old figure in place.
 *
 *   Clearing a figure to make that guard rebuild it is the thing to
 *   avoid: while it is missing, a rebalance's fee credit lands in the
 *   gap (`_bumpRebalanceFees`), and the guard then reads that partial
 *   number as settled for every scan after it.
 *
 * What it deliberately does NOT touch:
 *   - The token amounts behind every figure. They come from chain and do
 *     not need re-deriving, which is the whole cost advantage over
 *     Reload.
 *   - The pool rebalance-history scan (the expensive part of Reload).
 *   - Epoch P&L history, unless `includeDailyPnl` is sent. A closed
 *     period keeps its dollars but not the token amounts behind them, so
 *     re-pricing one means reading its NFT's history again — which is
 *     why it is opt-in and why it costs minutes on a long chain. It
 *     still skips the pool's Transfer scan, which is what separates it
 *     from Reload.
 *
 * Cost: one batched read of the chain's three event histories
 * (`src/bot/nft-events-batch.js`), from each NFT's mint
 * (`prepareLifetimeRead`), plus one price lookup per deposit, and one per
 * block of the position's ledger that holds money put in or taken out.
 * On a long chain that takes minutes.
 */

"use strict";

const config = require("../lib/config");
const { log } = require("../lib/log");
const { logCtx } = require("./logger");
const { getPositionConfig } = require("../lib/bot-config-v2");
const { getTokenSymbol } = require("../lib/token-symbol-cache");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");
const {
  _validateKey,
  _resolveStateAndPosition,
  _checkInProgress,
} = require("./reload-position");

/**
 * Ask this position's next lifetime scan to re-value every stored dollar
 * figure at freshly fetched prices.
 *
 * Nothing is cleared. `_needsPriceRevalue` is read by `lifetimeScanPlan`
 * (`src/bot/bot-recorder-lifetime.js`), which runs each valuation step even
 * though the figures are saved, and only a scan that finishes clears it
 * — so a scan that fails is retried on the next pass. The request lives
 * in memory, so a server restart drops it; the saved figures are
 * untouched either way, and the user can ask again.
 *
 * `_needsFullRescan` is deliberately NOT set: it also re-derives token
 * amounts from the pool's history, which is the expensive part of
 * Reload and is not what a bad price calls for.
 *
 * `lifetimeScanComplete` goes false because the Lifetime panel and the
 * dialog both read it: it is how "Syncing…" appears and how the dialog
 * learns the re-scan has finished.
 *
 * @param {object} state  Per-position bot state.
 * @param {boolean} [includeEpochs]  Also rebuild the Per-Day P&L table
 *   at fresh prices. Off unless the operator ticked the box, because it
 *   re-reads every NFT in the chain.
 * @param {number} [windowDays]  Reach back only this many days when
 *   rebuilding that table; 0 means the whole chain. Ignored without
 *   `includeEpochs`, because nothing else Re-scan Prices does is
 *   date-scoped — the rest are chain-wide totals that need every NFT.
 */
function requestPriceRevalue(state, includeEpochs = false, windowDays = 0) {
  if (!state) return;
  state._needsPriceRevalue = true;
  state.lifetimeScanComplete = false;
  /*-
   *  Opt-in, because it is the expensive half. The stored figures this
   *  route normally rebuilds are a handful; the Per-Day table is one
   *  closed period per rebalance, and a period cannot be re-priced from
   *  what is stored — it keeps its dollars but not the token amounts
   *  behind them — so each NFT's history has to be read again.
   */
  if (includeEpochs !== true) return;
  state._needsEpochPriceRevalue = true;
  /*- Set alongside the request, never on its own: a window with no
   *  rebuild behind it would sit on the state unread until some later
   *  rebuild picked it up and silently scoped itself. */
  state._epochRevalueWindowDays =
    Number.isInteger(windowDays) && windowDays > 0 ? windowDays : 0;
}

/**
 * Create Re-scan Prices.
 *
 * @param {object} deps
 * @param {Function} deps.getAllPositionBotStates
 * @param {object} deps.positionMgr
 * @param {object} deps.walletManager
 * @param {object} deps.diskConfig  Shared in-memory config reference.
 * @returns {(body: object) => object}  Re-scans the prices of the
 *   position the request's `positionKey` names, and returns the result
 *   (src/server/bot-result.js).
 */
function createRescanPrices(deps) {
  const { getAllPositionBotStates, positionMgr, walletManager, diskConfig } =
    deps;

  return function rescanPrices(body) {
    const v = _validateKey(body);
    if (v.refusal) return v.refusal;

    const states = getAllPositionBotStates();
    const r = _resolveStateAndPosition(v.rawKey, states, positionMgr);
    if (r.refusal) return r.refusal;

    /*- Only a managed position has a running bot loop to pick the
     *  rescan up.  The dashboard already gates the button, but a
     *  direct POST must not silently no-op.
     *
     *  `status` lives on the DISK CONFIG, not the bot-state object —
     *  `build-status-positions.js` merges `{ ...state, ...posConfig }`,
     *  which is why the dashboard sees it. Reading `state.status` here
     *  yields undefined and rejects every managed position. */
    if (getPositionConfig(diskConfig, r.liveKey)?.status !== "running") {
      return {
        ok: false,
        reason: "refused",
        error: "not-managed",
        message:
          "Re-scan Prices only applies to a managed position. Click Manage first, then try again.",
      };
    }
    /*-
     *  Re-scan Prices' own words: the shared helper defaults to Reload's
     *  ("Reload Current Position", "up to four hours"), the wrong
     *  feature and the wrong duration here.
     */
    const guard = _checkInProgress(r.state, {
      action: "Re-scan Prices",
      scanExtra: "",
    });
    if (guard) return guard;

    const wallet = v.parsed.wallet || walletManager.getAddress() || "";
    const cx = logCtx({
      chain: config.CHAIN_NAME,
      wallet,
      factory: config.POSITION_MANAGER,
      tokenId: r.position.tokenId,
      symbol0: getTokenSymbol(r.position.token0),
      symbol1: getTokenSymbol(r.position.token1),
    });

    const includeEpochs = body?.includeDailyPnl === true;
    /*- The window is the operator's opt-in to a cheaper rebuild, but the
     *  NUMBER is ours: the request carries a flag, not a day count, so a
     *  hand-rolled POST cannot ask for a window the UI never offered.
     *  One literal, in the shipped defaults, read by both tiers. */
    const windowDays =
      includeEpochs && body?.limitToRecentDays === true
        ? readBotConfigDefaults().rescanPricesRecentWindowDays
        : 0;
    log.info(
      "[bot] [rescan-prices] %s: re-valuing every stored figure at fresh prices%s",
      cx,
      includeEpochs
        ? windowDays > 0
          ? `, Per-Day P&L table included (last ${windowDays} days only)`
          : ", Per-Day P&L table included"
        : "",
    );

    requestPriceRevalue(r.state, includeEpochs, windowDays);

    /*- Trigger the scan NOW, exactly as Reload does.  Clearing state
     *  alone is not enough: bot-loop.js only re-scans off a 30-minute
     *  timer (LIFETIME_RESCAN_CHECK_MS), so without this the button
     *  would report success and then appear to do nothing for up to
     *  half an hour.  `_triggerScan` starts the scan synchronously,
     *  engaging the in-flight guards, or, until every move of the
     *  position is cleared, sets `_scanWaiting` (src/bot/scan-state.js), and
     *  the promise is deliberately not awaited so the HTTP response does
     *  not block on the scan. */
    if (typeof r.state._triggerScan === "function") {
      r.state._triggerScan().catch((err) => {
        log.warn(
          "[bot] [rescan-prices] scan trigger failed: %s",
          err.message ?? err,
        );
      });
    }

    return { ok: true, message: "Price re-scan started", liveKey: r.liveKey };
  };
}

module.exports = {
  createRescanPrices,
  requestPriceRevalue,
};

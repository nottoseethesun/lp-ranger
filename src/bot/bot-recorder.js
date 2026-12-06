/**
 * @file src/bot/bot-recorder.js
 * @module bot-recorder
 * @description
 * Epoch closing, history scanning, rebalance recording, and HODL
 * baseline updates. The rebalance log's reads and writes are in
 * src/bot/rebalance-log.js.
 * Extracted from bot-loop.js.
 */

"use strict";

const { log } = require("../lib/log");
/*-
 *  Loading any bot module signals the bot subsystem is active —
 *  bot-banner prints on first require (cached, so exactly once per
 *  process). The bot's interface (bot-interface.js), the one bot module
 *  the server loads, pulls in bot-recorder unconditionally, through
 *  bot-loop.js, so this is where the bot announces itself in server mode.
 */
require("./bot-banner");

const config = require("../lib/config");
const rangeMath = require("./range-math");
const { getPoolState } = require("./rebalancer-pools");
const { scanPoolHistory } = require("./pool-scanner");
const { reconstructEpochs } = require("./epoch-reconstructor");
const { clearLpPositionCache } = require("./lp-position-cache");
const { buildUpdatePatch } = require("./bot-recorder-patch");
const { coinDecimals } = require("./coin-decimals");
const { updateHodlBaseline } = require("./bot-recorder-baseline");
const { initHodlBaseline } = require("./hodl-baseline");
const { duration } = require("../lib/help-figures");
const {
  hasCompoundedTotal,
  isRecordedCoinTotal,
} = require("../lib/bot-config-keys");
const {
  collectTokenIds: _collectTokenIds,
} = require("./bot-recorder-scan-helpers");
const {
  toFloat: _toFloat,
  fetchTokenPrices: _fetchTokenPrices,
  estimateGasCostUsd: _estimateGasCostUsd,
  actualGasCostUsd: _actualGasCostUsd,
} = require("./bot-pnl-updater");
const { _scanLifetimePoolData } = require("./bot-recorder-lifetime");
const { scanLogCtx } = require("./logger");
const { prepareSharedRead, epochEventsFrom } = require("./shared-chain-read");
const { activityFieldsOf } = require("./rebalance-activity-figures");
const { finishPassRebalanceFigures } = require("./bot-rebalance-figures");
const { publishDueResidualWarning } = require("./residual-warning");
const { buildWalletLedgers } = require("./lp-position-accounting-ledger-build");
const { ledgerPriceAt } = require("./lp-position-accounting-ledger-prices");
const { compositeKey } = require("../lib/bot-config-v2");
const { readLog } = require("./rebalance-log");

/**
 * After an epoch close, credit unclaimed fees that were re-deposited via
 * the rebalance flow (drain → swap → mint).  These were already in the
 * NFT and would otherwise be invisible to the compounded totals (only
 * standalone compounds bump those via bot-cycle-compound).  See the
 * Lifetime "Fees Compounded" info dialog for the user-facing
 * explanation.
 *
 * The coins are what is added, not their value: `_lastUnclaimedFee0` and
 * `_lastUnclaimedFee1` are in token units, and whoever displays the
 * total prices it at the moment it is shown.
 */
function _bumpRebalanceFees(deps) {
  const fee0 = deps._lastUnclaimedFee0 || 0;
  const fee1 = deps._lastUnclaimedFee1 || 0;
  if (fee0 <= 0 && fee1 <= 0) return;
  const gc = deps._getConfig;
  /*- Disk first, then the in-memory state, then nothing — and a saved
   *  zero is a real answer that must stop the search, not fall through
   *  to the next source. */
  const saved = (key) => (gc ? gc(key) : undefined);
  const prev0 = saved("compoundedAmount0") ?? deps._botState?.compoundedAmount0;
  const prev1 = saved("compoundedAmount1") ?? deps._botState?.compoundedAmount1;
  /*- Credit the chain's total only where there is one. With none saved,
   *  the chain has not been classified yet — see `hasCompoundedTotal` —
   *  and these fees would be passed off as the whole chain's, which the
   *  lifetime scan then believes and skips the classification. The fees
   *  are not lost: they went on chain with the rebalance, so the scan
   *  counts them when it runs. The pending amounts are still cleared
   *  below, because they HAVE been swept into the position and are no
   *  longer unclaimed, whoever ends up totalling them. */
  if (!hasCompoundedTotal(prev0, prev1)) {
    /*- Ask for the classification, for the reason `lifetimeScanPlan`
     *  gives: if these coins landed during a scan, that scan read the
     *  chain before they existed, and its write would settle a total
     *  without them. */
    if (deps._botState) deps._botState._needsCompoundReclassify = true;
    if (deps.updateBotState)
      deps.updateBotState({ _needsCompoundReclassify: true });
    log.info(
      "[bot] Rebalance compound: %s/%s fees re-deposited; lifetime total left for the chain scan to establish",
      fee0.toFixed(6),
      fee1.toFixed(6),
    );
  } else {
    /*- Each side on its own merit: either alone established the total, so
     *  the other may hold anything the config can express, and adding to
     *  a string would concatenate rather than sum. */
    const newAmount0 = (isRecordedCoinTotal(prev0) ? prev0 : 0) + fee0;
    const newAmount1 = (isRecordedCoinTotal(prev1) ? prev1 : 0) + fee1;
    if (deps.updateBotState)
      deps.updateBotState({
        compoundedAmount0: newAmount0,
        compoundedAmount1: newAmount1,
      });
    log.info(
      "[bot] Rebalance compound: %s/%s fees re-deposited (lifetime %s/%s)",
      fee0.toFixed(6),
      fee1.toFixed(6),
      newAmount0.toFixed(6),
      newAmount1.toFixed(6),
    );
  }
  deps._lastUnclaimedFeesUsd = 0;
  /*- The token amounts behind that figure are cleared with it. They are
   *  what `_freshFeesUsd` (src/bot/bot-cycle-compound.js) re-values when
   *  deciding whether to compound, so leaving them set would describe
   *  fees this rebalance has just swept into the position as still
   *  unclaimed. The poll refreshes all three before that decision is
   *  reached, so this keeps a pair consistent rather than repairing a
   *  reachable fault — but the pair has to move together, or the next
   *  reader of one gets an answer the other contradicts. */
  deps._lastUnclaimedFee0 = 0;
  deps._lastUnclaimedFee1 = 0;
}

/** Close the current P&L epoch after a rebalance and open a new one. */
async function _closePnlEpoch(deps, result) {
  const tracker = deps._pnlTracker;
  if (!tracker || tracker.epochCount() === 0) return;
  try {
    let price0 = result.token0UsdPrice,
      price1 = result.token1UsdPrice;
    if (price0 === undefined || price1 === undefined) {
      const p = await _fetchTokenPrices(
        deps.position.token0,
        deps.position.token1,
      );
      price0 = p.price0;
      price1 = p.price1;
    }
    const { d0: rd0, d1: rd1 } = coinDecimals(
      result,
      "the rebalance result",
      "the closing period's exit value",
    );
    const exitVal =
      result.exitValueUsd ||
      _toFloat(result.amount0Collected, rd0) * price0 +
        _toFloat(result.amount1Collected, rd1) * price1;
    const gasCost = result.totalGasCostWei
      ? await _actualGasCostUsd(result.totalGasCostWei)
      : await _estimateGasCostUsd(deps.provider);
    const gasNative = result.totalGasCostWei
      ? Number(BigInt(result.totalGasCostWei)) / 1e18
      : 0;
    tracker.closeEpoch({
      exitValue: exitVal,
      gasCost,
      gasNative,
      token0UsdPrice: price0,
      token1UsdPrice: price1,
    });
    if (deps.updateBotState)
      deps.updateBotState({ pnlEpochs: tracker.serialize() });
    _bumpRebalanceFees(deps);
    const entryVal =
      result.entryValueUsd ||
      _toFloat(result.amount0Minted, rd0) * price0 +
        _toFloat(result.amount1Minted, rd1) * price1;
    tracker.openEpoch({
      entryValue: entryVal || exitVal,
      entryPrice: result.currentPrice,
      lowerPrice: rangeMath.tickToPrice(result.newTickLower, rd0, rd1),
      upperPrice: rangeMath.tickToPrice(result.newTickUpper, rd0, rd1),
      token0UsdPrice: price0,
      token1UsdPrice: price1,
    });
  } catch (err) {
    log.warn("[bot] P&L epoch close error:", err.message);
  }
}

/**
 * Resolve pool address and scan on-chain rebalance history. The scan pass
 * (`_scanAndReconstruct`) awaits it.
 *
 * @returns {Promise<boolean>}  False when the scan failed. `events` then
 *   still holds what it held before the pass, which on a cold start is
 *   nothing.
 */
async function _scanHistory(
  provider,
  ethersLib,
  address,
  position,
  events,
  updateState,
  throttle,
  computeFromHistoricalPrices,
) {
  try {
    updateState({
      rebalanceScanComplete: false,
      lifetimeScanComplete: false,
      rebalanceScanProgress: 0,
    });
    const poolState = await getPoolState(ethersLib, {
      factoryAddress: config.FACTORY,
      token0: position.token0,
      token1: position.token1,
      fee: position.fee,
    });
    log.info(
      "[bot] Scanning rebalance history for %s (pool %s)",
      address,
      poolState.poolAddress,
    );
    updateState({ rebalanceScanProgress: 5 });
    const found = await scanPoolHistory(provider, ethersLib, {
      walletAddress: address,
      position,
      poolAddress: poolState.poolAddress || null,
      onPoolCreationProgress: (done, total) =>
        updateState({
          rebalanceScanProgress: 5 + Math.round((done / total) * 45),
        }),
      onProgress: (done, total) =>
        updateState({
          rebalanceScanProgress: 50 + Math.round((done / total) * 45),
        }),
      computeFromHistoricalPrices: computeFromHistoricalPrices || undefined,
    });
    updateState({ rebalanceScanProgress: 95 });
    /* Replace the in-memory events list with the (already deduped + merged)
     * scan result.  A plain push(...found) caused duplicate rows because
     * _triggerScan runs after every rebalance and the scan now includes the
     * event appendToPoolCache just wrote to the disk cache. */
    events.length = 0;
    events.push(...found);
    /*- The event scanner hangs `firstMintTimestamp`,
     *  `firstMintBlockNumber` and `firstMintTokenId` on the array as
     *  non-index properties, and `push(...found)` copies only the
     *  elements — so without this they are lost the moment the scan
     *  result is transplanted into the bot's own array.
     *
     *  `firstMintBlockNumber` is the mint of the oldest NFT the wallet
     *  holds in this pool, and the only lower bound that NFT can get:
     *  no rebalance event names its mint, so it otherwise falls back to
     *  the pool's creation block. On a pool older than the operator's
     *  first deposit that is the single most expensive scan of the run
     *  — see `chainScanFloor` in src/bot/nft-mint-blocks.js.
     *
     *  `firstMintTokenId` says which NFT that mint belongs to. Without
     *  it the block cannot be attributed, because the oldest arrival is
     *  not always the chain's oldest `oldTokenId`. */
    events.firstMintTimestamp = found.firstMintTimestamp;
    events.firstMintBlockNumber = found.firstMintBlockNumber;
    events.firstMintTokenId = found.firstMintTokenId;
    /*- The first link of the inferred chain and its mint block. Per-day
     *  P&L opens its first row from these; dropping them here sends that
     *  lookup to the chain instead. */
    events.chainFirstTokenId = found.chainFirstTokenId;
    events.chainFirstMintBlock = found.chainFirstMintBlock;
    events.chainFirstMintTimestamp = found.chainFirstMintTimestamp;
    log.info("[bot] Found %d historical rebalance events", found.length);
    if (throttle && found.length > 0) {
      const cutoff = Math.floor(
        (throttle.getState().dailyResetAt - 86_400_000) / 1000,
      );
      const recent = found.filter((e) => e.timestamp >= cutoff).length;
      if (recent > 0) throttle.rehydrate(recent);
    }
    const _d = (ts) =>
      ts ? new Date(ts * 1000).toISOString().slice(0, 10) : undefined;
    const mintEv = found.find(
      (e) => String(e.newTokenId) === String(position.tokenId),
    );
    const mintTs = mintEv?.timestamp
      ? new Date(mintEv.timestamp * 1000).toISOString()
      : undefined;
    const mintDate = mintTs ? mintTs.slice(0, 10) : undefined,
      poolFirstMintDate = _d(found.firstMintTimestamp);
    if (mintDate)
      log.info("[bot] Position #%s minted on %s", position.tokenId, mintDate);
    if (poolFirstMintDate)
      log.info("[bot] Pool first LP minted on %s", poolFirstMintDate);
    const stPatch = {
      rebalanceEvents: [...events],
      rebalanceScanProgress: 100,
    };
    if (mintDate) {
      stPatch.positionMintDate = mintDate;
      stPatch.positionMintTimestamp = mintTs;
    }
    if (poolFirstMintDate) stPatch.poolFirstMintDate = poolFirstMintDate;
    if (throttle) stPatch.throttleState = throttle.getState();
    updateState(stPatch);
    return true;
  } catch (err) {
    /*- The operator reaches this line from the Manual's FAQ, sent here
     *  by a Sync badge that has stayed on "Syncing…". So it carries what
     *  every other scan line carries — which position, and its pair —
     *  plus the error's class, and what the failure costs: the lifetime
     *  figures are skipped rather than built from a history this read
     *  did not finish. Keep the words "Event scan error", which is what
     *  the FAQ tells them to search for. */
    const ctx = scanLogCtx(position);
    log.warn(
      "[bot] %s/%s NFT #%s %s: Event scan error (%s): %s — lifetime figures skipped; the Sync badge stays on Syncing and the scan retries in %s",
      ctx.t0Sym,
      ctx.t1Sym,
      ctx.tokenIdStr,
      ctx.tokenEmoji,
      err.name || "Error",
      err.message,
      duration(config.LIFETIME_RESCAN_CHECK_MS / 1000),
    );
    updateState({ rebalanceScanComplete: true });
    return false;
  }
}

/**
 * The Lifetime scan's first step: bring the wallet's LP Position
 * Accounting Ledgers up to the chain's head, the one read of the wallet's
 * coin moves, for every position saved as managed on the wallet
 * (src/bot/lp-position-accounting-ledger-build.js). This position's pool
 * comes from this pass, for when it has no ledger yet: the poll's record
 * of its address, else its Lifetime results. The build never stops the
 * pass.
 *
 * @param {object} provider  The pass's provider.
 * @param {object} ethersLib  The pass's ethers.
 * @param {string} address  The wallet.
 * @param {object} position  The position: its NFT, pair and fee.
 * @param {object|null} botState  The position's bot state; null for none.
 * @returns {(() => Promise<boolean>)|null}  Builds the ledgers, and
 *   answers whether they are up to date; null without a bot state.
 */
function _ledgersStep(provider, ethersLib, address, position, botState) {
  if (botState === null || botState === undefined) return null;
  return async () => {
    const ownKey = compositeKey(
      config.CHAIN_NAME,
      address,
      config.POSITION_MANAGER,
      position.tokenId,
    );
    const r = await buildWalletLedgers({
      /*- Asked by the build once it holds the wallet's lock, with the
       *  files: a rebalance that moves a position's key while this pass
       *  waits for the lock would otherwise leave the list naming the
       *  old key, whose ledger is gone. */
      managed: () =>
        typeof botState._managedKeys === "function"
          ? botState._managedKeys(address)
          : [],
      own: {
        key: ownKey,
        token0: position.token0,
        token1: position.token1,
        fee: position.fee,
        poolAddress:
          botState.poolAddress ?? botState.lifetimeHodlAmounts?.poolAddress,
      },
      wallet: address,
      provider,
      ethersLib,
      priceAt: ledgerPriceAt(provider),
      /*- Re-scan Prices and Reload Current Position ask for the dollar
       *  figures at fresh prices: this position's ledger is priced again
       *  in full, past the price cache. */
      repriceKey: botState._needsPriceRevalue === true ? ownKey : null,
    });
    return r.built === true || r.upToDate === true;
  };
}

/**
 * Whether a scan pass reads the position's HODL baseline from the chain:
 * when the pass is asked for every figure at a fresh price and finds no
 * baseline, as after Reload Current Position, which clears it
 * (src/bot/reload-position.js). A position's start is the only other read
 * of it (`initHodlBaseline`, src/bot/bot-loop.js), so without this one the
 * Current panel's APR, its dates and the position's age show dashes, its
 * IL/G is blank, and the Impermanent Loss Guard has nothing to measure
 * against until the next start. Once the pass succeeds the request is
 * cleared, so the baseline is read once, not on every pass.
 *
 * @param {object} botState  The position's bot state.
 * @returns {boolean}
 */
function _readsBaseline(botState) {
  if (botState === null || botState === undefined) return false;
  const none =
    botState.hodlBaseline === null || botState.hodlBaseline === undefined;
  return botState._needsPriceRevalue === true && none;
}

/** Scan history and reconstruct P&L epochs under the pool lock. */
async function _scanAndReconstruct(
  provider,
  ethersLib,
  address,
  position,
  _cache,
  events,
  updateState,
  throttle,
  pnlTracker,
  botState,
  epochKey,
) {
  /*-
   *  One chain read for the pass. Epoch reconstruction and the lifetime
   *  scan both need the chain's history. When the lifetime scan is going
   *  to need the whole chain's NFT events, the read is prepared here,
   *  once the event scan has found the chain, and reconstruction takes
   *  its events from it. See src/bot/bot-recorder-lifetime-read.js.
   */
  let sharedRead = null;
  const chainFound = await _scanHistory(
    provider,
    ethersLib,
    address,
    position,
    events,
    updateState,
    throttle,
    async (scannedEvents) => {
      const evts = scannedEvents || events;
      if (!evts.length) return;
      sharedRead = prepareSharedRead(position, botState, evts, epochKey);
      log.info("[bot] Reconstructing epochs (%d events)\u2026", evts.length);
      const fb = await _fetchTokenPrices(
        position.token0,
        position.token1,
      ).catch(() => ({ price0: 0, price1: 0 }));
      const readChainEvents = epochEventsFrom(sharedRead);
      await reconstructEpochs({
        pnlTracker,
        rebalanceEvents: evts,
        botState,
        updateBotState: updateState,
        fallbackPrices: fb,
        readChainEvents,
      }).catch((e) => log.warn("[pnl] Epoch reconstruction error:", e.message));
    },
  );
  /*- Read before the Lifetime scan, whose last step prices it afresh, as
   *  the Reload asks for every figure (`revalueHodlBaseline`). */
  if (_readsBaseline(botState))
    await initHodlBaseline(
      provider,
      ethersLib,
      position,
      botState,
      updateState,
    );
  await _scanLifetimePoolData(
    position,
    botState,
    updateState,
    events,
    address,
    pnlTracker,
    epochKey,
    sharedRead,
    chainFound,
    _ledgersStep(provider, ethersLib, address, position, botState),
  );
  await finishPassRebalanceFigures({
    events,
    position,
    address,
    epochKey,
    botState,
    updateState,
    readLog,
  });
  publishDueResidualWarning({ botState, updateState, address, position });
  log.info("[bot] Scan + epoch reconstruction complete");
  updateState({
    rebalanceScanComplete: true,
    rebalanceScanProgress: 100,
  });
}

function _activePosSummary(p) {
  return {
    tokenId: String(p.tokenId),
    token0: p.token0,
    token1: p.token1,
    fee: p.fee,
    tickLower: p.tickLower,
    tickUpper: p.tickUpper,
    liquidity: String(p.liquidity || 0),
    /*- Symbols are included so the dashboard can keep its posStore
     *  entry's `token0Symbol` / `token1Symbol` in sync after a
     *  rebalance-follow migration.  Without these, the entry's
     *  addresses/fee can drift to a new pool while the stale Maximus-
     *  era symbols persist forever in localStorage, producing the
     *  "tokenId correct, pool name wrong" mixed-state render bug. */
    token0Symbol: p.token0Symbol,
    token1Symbol: p.token1Symbol,
  };
}

function _notifyRebalance(deps, throttle, position, events) {
  /*-
   *  `lastRebalanceAt` is a ms-since-epoch number, as
   *  `updateCleanupState` (src/bot/bot-cycle-residual.js) writes it and as
   *  its readers compare it against `Date.now()`: an ISO string here
   *  would make the residual-cleanup cooldown's arithmetic NaN.
   */
  deps.updateBotState({
    rebalanceCount: (deps._rebalanceCount || 0) + 1,
    lastRebalanceAt: Date.now(),
    throttleState: throttle.getState(),
    rebalanceEvents: events ? [...events] : undefined,
    activePosition: _activePosSummary(position),
    activePositionId: String(position.tokenId),
  });
}

/** Append a rebalance event to the in-memory event list. */
function _pushRebalanceEvent(events, result) {
  if (!events) return;
  const ts = Math.floor(Date.now() / 1000);
  events.push({
    index: events.length + 1,
    timestamp: ts,
    dateStr: new Date(ts * 1000).toISOString(),
    oldTokenId: String(result.oldTokenId || "?"),
    newTokenId: String(result.newTokenId || "?"),
    txHash:
      (result.txHashes && result.txHashes[result.txHashes.length - 1]) || "",
    // The mint's block, where every read of the new NFT's history starts.
    blockNumber: result.blockNumber,
    swapSources: result.swapSources || "(no swap)",
    /*- Trigger is set in bot-cycle._executeAndRecord before rebalance
     *  runs; falls back to "out-of-range" for safety. Chain-scanned
     *  events have no trigger field, and consumers treat that as
     *  unknown. */
    trigger: result.trigger || "out-of-range",
    ...activityFieldsOf(result),
  });
  log.info(
    "[route-trace] event pushed ss=%s trigger=%s",
    result.swapSources,
    result.trigger,
  );
}

/** Update in-memory position + events after a successful rebalance. */
function _applyRebalanceResult(deps, result) {
  const { position } = deps;
  if (result.newTokenId && result.newTokenId !== 0n)
    position.tokenId = String(result.newTokenId);
  position.tickLower = result.newTickLower;
  position.tickUpper = result.newTickUpper;
  if (result.liquidity !== undefined)
    position.liquidity = String(result.liquidity);
  _pushRebalanceEvent(deps._rebalanceEvents, result);
  const mintNow = new Date().toISOString();
  if (deps._botState) {
    deps._botState.oorSince = null;
    /*- Flag the next lifetime scan to re-derive the chain-wide figures.
     *  There is a new NFT in the rebalance chain, and the mint took the
     *  wallet's whole balance of both tokens — so anything that arrived
     *  in the wallet since the previous mint is now a deposit in the
     *  position, and only that scan counts it.
     *
     *  Do NOT clear in-memory or on-disk lifetime totals here — if the
     *  subsequent scan fails (Moralis quota, RPC hiccup, etc.) the bot
     *  would be stuck with null forever and the dashboard's Lifetime
     *  panel would silently fall back to a wrong value.  Old data with
     *  `_needsFullRescan=true` is strictly better than null until the
     *  new scan succeeds and overwrites it.
     */
    deps._botState._needsFullRescan = true;
    /*- A rebalance just extended the chain, so the prior lifetime
     *  scan no longer reflects current chain state.  Flip the
     *  readiness flag back to false until the queued re-scan finishes;
     *  the Syncing badge + blur kick in until then. */
    deps._botState.lifetimeScanComplete = false;
    deps.updateBotState?.({ lifetimeScanComplete: false });
    const ctx = scanLogCtx(position);
    log.info(
      "[bot] %s/%s NFT #%s %s: Rebalance complete, queuing lifetime re-scan",
      ctx.t0Sym,
      ctx.t1Sym,
      ctx.tokenIdStr,
      ctx.tokenEmoji,
    );
    updateHodlBaseline(deps._botState, result, mintNow);
  }
  log.info(
    "[bot] Post-rebalance: position.tokenId=%s",
    String(position.tokenId),
  );
  if (deps._botState?.walletAddress)
    clearLpPositionCache(deps._botState.walletAddress, {
      blockchain: config.CHAIN_NAME,
      contract: config.POSITION_MANAGER,
    });
  if (!deps.updateBotState) return;
  const events = deps._rebalanceEvents;
  _notifyRebalance(deps, deps.throttle || deps._throttle, position, events);
  deps.updateBotState(buildUpdatePatch(deps, result, mintNow));
}

module.exports = {
  _closePnlEpoch,
  _scanHistory,
  _scanAndReconstruct,
  _activePosSummary,
  _notifyRebalance,
  _applyRebalanceResult,
  _collectTokenIds,
  _pushRebalanceEvent,
  _bumpRebalanceFees, // exported for tests
};

/**
 * @file src/bot/bot-recorder-lifetime.js
 * @module bot-recorder-lifetime
 * @description
 * Lifetime pool scan: classify compounds + accumulate HODL across all
 * NFTs in the rebalance chain.  Extracted from bot-recorder.js for
 * line-count compliance.
 *
 * Each figure is computed once and then read from disk.  Three requests
 * override that, all carried on the bot state and all cleared only by
 * a scan that finishes — and only when that scan carried them in, so one
 * raised mid-scan survives to the next pass:
 *
 *   - `_needsFullRescan` — set after a rebalance, and by Reload.
 *   - `_needsPriceRevalue` — set by Re-scan Prices.  Every dollar figure
 *     is rebuilt at freshly fetched prices: the compound totals, the
 *     lifetime deposit, and the HODL baseline's entry value.  Each one
 *     is overwritten only once its new value exists, so a failed scan or
 *     a silent price source leaves the saved figure intact.
 *   - `_needsCompoundReclassify` — set by a compound or a rebalance fee
 *     credit that found no established total to add to.  Those coins are
 *     on chain and in no saved figure until a classification counts
 *     them, and nothing else schedules one once the other figures look
 *     settled.
 */

"use strict";

const { log } = require("../lib/log");
const config = require("../lib/config");
const _epochCache = require("./epoch-cache");
const { fetchTokenPrices: _fetchTokenPrices } = require("./bot-pnl-updater");
const { applyPriceOverrides } = require("./price-overrides");
const { classifyCompounds } = require("./compounder");
const {
  compoundHistoryFrom,
  compoundPricesFor,
} = require("./compound-activity-figures");
const { computeLifetimeHodl } = require("./lifetime-hodl");
const {
  computeAndCacheHodl,
  computeDepositUsd,
  revalueHodlBaseline,
} = require("./bot-hodl-scan");
const { withFreshPricesAllowed } = require("./price-fetcher-gate");
const { mintBlocksByTokenId } = require("./nft-mint-blocks");
const { isPlainObject } = require("../lib/plain-object");
const { scanLogCtx } = require("./logger");
const { writeErrorLog, getErrorLogPath } = require("../lib/error-log");
const {
  resolvePoolCreationBlockForPosition,
} = require("./pool-creation-block");
const {
  prepareChainRead,
  chainReadFor,
} = require("./bot-recorder-lifetime-read");
const {
  _ensureTokenDecimals,
  _handleHealResult,
  _readDecimalsOverride,
} = require("./bot-recorder-decimals-heal");
const { actualGasCostUsd: _actualGasCostUsd } = require("./bot-pnl-updater");
const { isTokenDecimals } = require("./pool-state-validate");
const { hasCompoundedTotal } = require("../lib/bot-config-keys");
const { compoundedCoinsByNft, namesNoFeesOn } = require("./compounded-coins");
const { ledgerReadsFor } = require("./lp-position-accounting-ledger-reads");

/**
 * Add the chain's historical compound gas to the P&L tracker.
 *
 * This is every compound the position ever made, summed — months of
 * charges, recovered from chain. It goes in through `setImportedGas`
 * rather than `addGas` for two reasons, and both matter:
 *
 * - **It is not today's cost.** `addGas` credits the open period, which
 *   the Per-Day table renders as one day's gas. A whole position's
 *   compounding history shown as a single day's charge is wrong by the
 *   width of the position's life.
 * - **It is offered repeatedly.** The lifetime scan runs on every
 *   restart and every Re-scan Prices, and hands over the same total each
 *   time. `setImportedGas` writes it rather than adding, so the same
 *   total offered again changes nothing.
 *
 * Persisted immediately, because nothing else writes the tracker out
 * after this point — the same reason `recordSpentGas` persists.
 *
 * @param {bigint} totalGasWei  Chain-wide compound gas, in wei.
 * @param {object} pnlTracker   Tracker holding the open period.
 * @param {Function} [emit]     `updateBotState`, to persist the result.
 */
async function _applyCompoundGas(totalGasWei, pnlTracker, emit) {
  if (!totalGasWei || totalGasWei === 0n) return;
  if (!pnlTracker || pnlTracker.epochCount() === 0) return;
  const gasUsd = await _actualGasCostUsd(totalGasWei);
  const gasNative = Number(totalGasWei) / 1e18;
  if (gasUsd <= 0) return;
  if (!pnlTracker.setImportedGas(gasUsd, gasNative)) return;
  if (typeof emit === "function") emit({ pnlEpochs: pnlTracker.serialize() });
}

/*-
 *  Run `step` with the price gate lifted when this scan is a re-value.
 *
 *  Both things the gate does would defeat the action: the idle pause
 *  makes a price read answer with nothing, and the cache answers with
 *  the number the user asked to have replaced. Outside a re-value the
 *  step runs exactly as before.
 */
function _withFreshPrices(revalue, step) {
  return revalue === true ? withFreshPricesAllowed(step) : step();
}

/*-
 *  Current prices for this scan's valuations, with the operator's price
 *  overrides applied as the poll applies them to the panels' figures
 *  (`applyPriceOverrides`, src/bot/price-overrides.js). Every caller treats
 *  zero as "no value", so a failed read leaves the saved figures alone.
 */
async function _readCurrentPrices(position, revalue, getConfig) {
  const read = () => _fetchTokenPrices(position.token0, position.token1);
  const fetched = await _withFreshPrices(revalue, read).catch(() => ({
    price0: 0,
    price1: 0,
  }));
  return applyPriceOverrides(fetched, getConfig);
}

/*-
 *  The block this NFT was minted in, taken from the read this scan
 *  already made: an NFT's first IncreaseLiquidity is its mint. Prices
 *  the mint at its own block instead of costing a lookup.
 */
function _mintBlockOf(allNftEvents, tokenId) {
  const events = allNftEvents.get(String(tokenId ?? ""));
  return events?.ilEvents?.[0]?.blockNumber;
}

/*-
 *  Refuse to classify against decimals that are not a real ERC-20
 *  answer.
 *
 *  Every figure below turns raw token units into coins by dividing by
 *  `10 ** decimals`, so a wrong exponent is a wrong money figure by
 *  orders of magnitude, written to disk and priced on screen with
 *  nothing about it that looks unusual. A default in place of the real
 *  value buys nothing here: it cannot be right except by luck, and it
 *  hides the one condition worth knowing about.
 *
 *  `_ensureTokenDecimals` runs earlier in the scan and aborts on a
 *  defect it cannot heal, so reaching this with an invalid value means
 *  that guarantee broke. Throwing puts it in `logs/error.log` through
 *  `_recordScanFailure` and leaves the Sync badge on "Syncing…", which
 *  is the same treatment every other unhealable scan defect gets.
 *
 *  The predicate is the one `getPoolState` validates against, so this
 *  and the heal step cannot disagree about what "valid" means.
 */
function _requireValidDecimals(opts) {
  if (isTokenDecimals(opts.decimals0) && isTokenDecimals(opts.decimals1))
    return;
  throw new Error(
    `${opts.token0Symbol || "token0"}/${opts.token1Symbol || "token1"}: ` +
      `cannot classify compounds — token decimals are invalid ` +
      `(decimals0=${opts.decimals0} decimals1=${opts.decimals1}); every ` +
      `compounded amount would be mis-scaled, so nothing is saved`,
  );
}

/**
 * Whether this pass must leave the compounded total absent.
 *
 * Coins that arrived after this pass read the chain are not in the figure
 * it is about to write. Writing it anyway would settle a total that is
 * short by those coins — and a written total is what stops every later
 * scan re-classifying, so "short" would become "final".
 *
 * Leaving it absent is self-correcting and needs nothing remembered:
 * absence is the signal that the chain is unclassified, it is absent on
 * disk as well as in memory, and the next scan therefore does the walk
 * whatever happened to the process in between. The pass throws away one
 * derived figure; every other figure it computed still lands.
 *
 * @param {() => boolean} isStale  Reports coins arriving mid-pass.
 * @param {object} opts            Scan opts, for the log line's symbols.
 * @returns {boolean}
 */
function _keepTotalAbsent(isStale, opts) {
  if (isStale() !== true) return false;
  log.info(
    "[bot] %s/%s: compounded coins arrived after this scan read the chain — leaving the lifetime total for the next scan rather than saving a short one",
    opts.token0Symbol || "Token0",
    opts.token1Symbol || "Token1",
  );
  return true;
}

/** Classify compounds across all NFTs and persist results. */
async function _classifyAllCompounds(
  ids,
  allNftEvents,
  opts,
  updateState,
  pnlTracker,
  isStale = () => false,
) {
  _requireValidDecimals(opts);
  const allCompounds = [];
  let totalUsd = 0;
  let totalAmount0 = 0,
    totalAmount1 = 0;
  let totalCompoundGasWei = 0n;
  /*-
   *  Per-NFT total gas wei (mint + standalone compounds), keyed by tokenId.
   *  Drives the Managed Current-panel "Gas" row so it matches the Unmanaged
   *  on-chain scan for the same NFT.  Lifetime panel is untouched —
   *  `_applyCompoundGas` still feeds the tracker for the lifetime sum.
   */
  /*- Seeded from what is already saved, not started empty. Both patch
   *  sites below assign this map WHOLE, so an NFT left out of it loses
   *  whatever figure an earlier scan had read correctly — and an NFT is
   *  left out whenever one of its receipts will not load. Carrying the
   *  prior entries forward makes "unknown this time" leave the saved
   *  figure alone, which is the same rule the compound path follows when
   *  it updates this map. */
  const nftGasWeiByTokenId = { ...(opts.savedNftGasWeiByTokenId || {}) };
  for (const tid of ids) {
    const r = await classifyCompounds(allNftEvents.get(tid), {
      ...opts,
      tokenId: tid,
    });
    for (const c of r.compounds) allCompounds.push({ ...c, tokenId: tid });
    totalUsd += r.totalCompoundedUsd;
    /*- The coins are what gets saved; the dollars above are for this
     *  scan's own log lines and for deciding there is anything to save. */
    totalAmount0 += r.feeAmount0 || 0;
    totalAmount1 += r.feeAmount1 || 0;
    totalCompoundGasWei += BigInt(r.totalGasWei || "0");
    /*- Only a total the whole set answered for. Null means a receipt did
     *  not come back, leaving this NFT's gas unknown rather than smaller,
     *  and the map is read by presence — so writing a short figure now
     *  would have it accepted as fact from here on. Omitting the key
     *  leaves the next scan free to answer properly. */
    if (r.totalNftGasWei !== null && r.totalNftGasWei !== undefined)
      nftGasWeiByTokenId[String(tid)] = String(r.totalNftGasWei);
    else
      log.warn(
        "[bot] gas for NFT #%s left unknown — a receipt in its set was" +
          " unreadable; not recording a short total",
        String(tid),
      );
  }
  /*-
   *  Per-event USD — the event's own deposit value priced at current
   *  rates — comes attached by `classifyCompounds`, which prices it from
   *  the same `opts` this scan handed it. Computing it again here would
   *  be a second copy of that formula, free to drift from the one the
   *  unmanaged view sums.
   */
  const standaloneUsd = allCompounds.reduce((s, c) => s + (c.usdValue || 0), 0);
  const rebalanceUsd = Math.max(0, totalUsd - standaloneUsd);
  log.info(
    "[bot] Lifetime compound scan: %d NFTs across rebalance chain",
    ids.size,
  );
  log.info(
    "[bot]   standalone (auto/manual): %d events totaling $%s",
    allCompounds.length,
    standaloneUsd.toFixed(2),
  );
  log.info(
    "[bot]   rebalance-driven re-deposits: $%s",
    rebalanceUsd.toFixed(2),
  );
  log.info("[bot]   combined lifetime compounded: $%s", totalUsd.toFixed(2));
  /*-
   *  The list every branch below writes: each compound the chain shows,
   *  with its Activity Log figures, keeping what the bot recorded live.
   *  Each entry's `usdValue` is the event's own deposit value at current
   *  prices, not a share of the lifetime total: that total also carries
   *  rebalance-time fees, which belong to no compound event in this list.
   *  Block timestamps and hashes come from _fetchCompoundGas in
   *  src/bot/compounder.js, and either can be null when its fetch failed.
   */
  const history = await compoundHistoryFrom(allCompounds, allNftEvents, opts);
  /*-
   *  Persist the compounded coins whenever the chain shows any, even
   *  with no standalone compound events — a position that only ever
   *  rebalanced still has fees that were re-deposited by the rebalance
   *  flow. The amounts decide, not their dollar value: a live price of
   *  zero would otherwise read as "nothing to save".
   */
  if (totalAmount0 > 0 || totalAmount1 > 0) {
    /*- The coins each NFT compounded, which the Current panel prices
     *  where it shows them; writing them here spares
     *  `bot-pnl-current-nft.js` a scan of that NFT. The decimals are valid
     *  (`_requireValidDecimals`), so no exponent needs a fallback. */
    const nftCompoundedAmountsByTokenId = compoundedCoinsByNft(
      history,
      opts.decimals0,
      opts.decimals1,
    );
    const patch = {
      compoundHistory: history,
      nftGasWeiByTokenId,
      nftCompoundedAmountsByTokenId,
    };
    if (_keepTotalAbsent(isStale, opts)) {
      /*- The per-NFT figures still go in: they are keyed per NFT, and the
       *  compound deleted its own entry for `applyCurrentNftFigures` to
       *  refill, so nothing here overwrites it. */
    } else {
      patch.compoundedAmount0 = totalAmount0;
      patch.compoundedAmount1 = totalAmount1;
    }
    updateState(patch);
    await _applyCompoundGas(totalCompoundGasWei, pnlTracker, updateState);
  } else {
    /*-
     *  No standalone compounds, but the per-NFT mint-gas figures we just
     *  scanned still drive the Current-panel "Gas" row.  Persist them
     *  even when totalUsd is zero so a never-compounded NFT still shows
     *  the matching Unmanaged gas figure.
     *
     *  The zero total is recorded too, and that is the point: "this
     *  chain compounded nothing" is a result, and writing it is what
     *  stops every later scan walking the whole chain to reach it again.
     *  It is also what lets the next compound add — `hasCompoundedTotal`
     *  reads presence, so without this the position would keep declining
     *  its own compounds until some other trigger classified it.
     *
     *  The list is written too. Reload Current Position leaves the saved
     *  list in place for the rebuild, so the list written here replaces
     *  it, keeping what the bot recorded live.
     */
    const patch = { compoundHistory: history };
    if (!_keepTotalAbsent(isStale, opts)) {
      patch.compoundedAmount0 = 0;
      patch.compoundedAmount1 = 0;
    }
    if (Object.keys(nftGasWeiByTokenId).length > 0)
      patch.nftGasWeiByTokenId = nftGasWeiByTokenId;
    updateState(patch);
  }
}

/**
 * Resolve which lifetime figures are already saved. The lifetime HODL
 * amounts are in the pool's epoch cache. The compound and deposit totals
 * are the position's records (app-data/position-records.json), read
 * through its slot as `botState._getConfig` gives it.
 * Extracted to keep `_scanLifetimePoolData` under the cyclomatic-complexity
 * cap.
 *
 * The lifetime scan keeps a saved total rather than recompute it:
 *
 *   1. **Compounded coins** (`hasCompoundData`).  Only
 *      `compoundedAmount0`/`compoundedAmount1` count.  This scan is the
 *      only thing that ESTABLISHES them — compounds and rebalances add
 *      to a total it has already written, and the unmanaged details path
 *      shows no Lifetime panel and so classifies nothing across the
 *      chain.
 *
 *      Requiring them is what makes the gate mean what it says.  The
 *      coins are the only thing Fees Compounded can be priced from, so
 *      a slot holding none has nothing to show and must re-classify,
 *      whatever else it holds.  `compoundHistory` in particular is not
 *      enough: it records the standalone compounds only, and a slot can
 *      carry it while carrying no coins — accept it here and that
 *      position reports zero compounded for as long as it runs.
 *
 *      Once this scan has established the total, no rescan is needed to
 *      keep it current, because both ways fees get recycled add to it as
 *      they happen:
 *
 *        - standalone compounds (auto / "Compound Now") add their amount
 *          in `bot-cycle-compound.js` on success;
 *        - fees collected during a rebalance and re-deposited into the
 *          new NFT are added by `_bumpRebalanceFees` in `bot-recorder.js`,
 *          called from `_closePnlEpoch`.
 *
 *      **Established** is the operative word, and both writers check it
 *      with `hasCompoundedTotal` before adding.  Neither may create the
 *      total.  A writer that created one would hand this guard its own
 *      single amount as proof the whole chain had been classified: the
 *      classification would then never run, and Fees Compounded would
 *      report one compound's coins for an entire rebalance chain for as
 *      long as the position ran.
 *
 *      That is also why this guard has no `|| fullRescan` escape while
 *      the deposit guard below does — the asymmetry is deliberate, not
 *      an oversight.  `_needsFullRescan` is set after every rebalance,
 *      but by then `_bumpRebalanceFees` has already credited that
 *      rebalance's fees onto an established total, so re-classifying the
 *      whole chain would only recompute a number that is already right.
 *
 *      Re-scan Prices is the one caller that does ask for a
 *      re-classification (`_needsPriceRevalue`).  The amounts are right;
 *      what that action replaces is the historical prices the *other*
 *      lifetime figures were valued at.
 *
 *   2. **Lifetime deposit** (`hasDepositData`).  A positive
 *      `totalLifetimeDepositUsd` means an earlier scan already valued
 *      each deposit recorded in the lifetime HODL amounts.  It is
 *      recomputed only by a full rescan, by a recount of deposits that
 *      stop short of the current NFT's mint (`depositsBehind`), and by
 *      Re-scan Prices (`_needsPriceRevalue`).
 */
function _resolveDiskState(botState, epochKey) {
  const cachedHodl = epochKey
    ? _epochCache.getCachedLifetimeHodl(epochKey)
    : null;
  const get = botState._getConfig;
  /*- The coins, and only the coins. A saved dollar figure is true only
   *  at the price that computed it, so it is not what "already known"
   *  means; a config written before the coins existed has none, and
   *  re-classifies once from chain to get them.
   *
   *  `compoundHistory` does NOT count, though every bot scan writes it
   *  alongside the coins. It records the standalone compounds only, so
   *  a config carrying history but no coins has never had its coins
   *  classified — exactly the case that must re-classify. Accepting it here
   *  would leave those positions with no coins to price and report
   *  every one of them as zero compounded. */
  const savedAmount0 = get ? get("compoundedAmount0") : undefined;
  const savedAmount1 = get ? get("compoundedAmount1") : undefined;
  const diskDeposit = get ? get("totalLifetimeDepositUsd") : undefined;
  const hasCompoundData = hasCompoundedTotal(savedAmount0, savedAmount1);
  const hasDepositData = (diskDeposit || 0) > 0;
  return { cachedHodl, hasCompoundData, hasDepositData };
}

/**
 * Persist scan-success state on the bot and through the update channel.
 *
 * @param {object} botState   Per-position bot state.
 * @param {Function} updateState  State-update channel.
 * @param {object} ctx        Logging context from `scanLogCtx`.
 * @param {object} [served]   The requests this scan set out to answer,
 *   from `lifetimeScanPlan`. Only those are cleared: a rebalance or a
 *   Re-scan Prices that lands mid-scan is asking about a chain this scan
 *   never saw, so its request has to outlive the scan and be answered by
 *   the next one. Omitted, nothing is cleared.
 */
function _recordScanSuccess(botState, updateState, ctx, served = {}) {
  /*- Readiness gate (per the lifetimeScanComplete invariant): only
   *  flip the flag to true when the scan produced a positive total.
   *  A successful scan that yields totalLifetimeDepositUsd <= 0
   *  (price-fetch failures masked as success, etc.) is not a useful
   *  completion — leave the flag false so the Syncing badge stays
   *  engaged and the 30-min auto-rescan keeps retrying. */
  const total = botState?.totalLifetimeDepositUsd || 0;
  const ready = total > 0;
  if (botState) {
    /*- Released on success: the buffer exists to carry one scan across
     *  a failure, not to answer the next one. The chain head advances
     *  between scans, so holding it would hand a later run reads that
     *  stop short of the head. */
    botState._lifetimeResumeBuffer = null;
    botState._lifetimeScanError = null;
    botState._lifetimeScanErrorAt = null;
    botState._catastrophicScanError = null;
    botState.lifetimeScanComplete = ready;
    const patch = {
      _lifetimeScanError: null,
      _lifetimeScanErrorAt: null,
      _catastrophicScanError: null,
      lifetimeScanComplete: ready,
    };
    /*- Each request is answered only if this scan carried it in. One that
     *  arrived while the scan was running describes a chain the scan did
     *  not read — clearing it would drop the work silently, and both the
     *  30-minute retry and the next poll's trigger look at these flags. */
    if (served.fullRescan === true) {
      botState._needsFullRescan = false;
      patch._needsFullRescan = false;
    }
    if (served.revalue === true) {
      botState._needsPriceRevalue = false;
      patch._needsPriceRevalue = false;
    }
    if (served.reclassify === true) {
      botState._needsCompoundReclassify = false;
      patch._needsCompoundReclassify = false;
    }
    updateState(patch);
  }
  log.info(
    "[bot] %s/%s NFT #%s %s: Lifetime scan complete (ready=%s, total=$%s)",
    ctx.t0Sym,
    ctx.t1Sym,
    ctx.tokenIdStr,
    ctx.tokenEmoji,
    ready,
    total.toFixed(2),
  );
}

/**
 * Whether every figure the lifetime scan computes is already saved.
 *
 * One read of the chain's events feeds three figures, each saved on its
 * own:
 *
 *   - lifetime HODL amounts  → `cachedHodl`
 *   - Fees Compounded        → `hasCompoundData`
 *   - Lifetime Deposit       → `hasDepositData`
 *
 * When all three are saved, the scan has nothing to compute and skips its
 * read (`lifetimeScanPlan`). When any one is missing, the scan reads every
 * NFT from its mint (`prepareLifetimeRead`) and computes the missing
 * figures from scratch.
 *
 * @param {object} state
 * @param {object|null} state.cachedHodl       Cached lifetime-HODL, if any.
 * @param {boolean} state.hasCompoundData      Disk holds a compound total.
 * @param {boolean} state.hasDepositData       Disk holds a deposit total.
 * @returns {boolean}  True when every figure is already saved.
 */
function lifetimeFiguresSaved({ cachedHodl, hasCompoundData, hasDepositData }) {
  return (
    cachedHodl !== undefined &&
    cachedHodl !== null &&
    hasCompoundData === true &&
    hasDepositData === true
  );
}

/**
 * The position's per-NFT resume buffer, created on first use.
 *
 * Same purpose as the buffer in `epoch-reconstructor.js`, for the
 * lifetime scan. The lifetime read succeeds or fails as a whole, but a
 * later step of the scan can still throw. The buffer keeps the retired
 * NFTs' histories, so the retry does not read them again. See
 * `fetchAllNftEvents` for why reuse is gated on the scan floor and on
 * the NFT being retired, and `_recordScanSuccess` for the release.
 *
 * Extracted from `_scanLifetimePoolData` so the lazy-create branch does
 * not push that function past the complexity cap.
 *
 * @param {object} [botState]  Live per-position bot state.  Without one
 *   there is nowhere to carry reads to, so a throwaway Map is returned
 *   and the scan simply does not resume — the caller stays working.
 * @param {boolean} [fullRescan]  True when a rebalance forced this scan.
 * @returns {Map<string, {from: number, ev: object}>}
 */
function _lifetimeResumeBuffer(botState, fullRescan) {
  /*-
   *  Tolerates a missing state object: with nowhere to carry reads, the
   *  caller gets a throwaway buffer and simply reads everything.
   */
  if (botState === undefined || botState === null) return new Map();
  /*-
   *  A full rescan means a rebalance fired, so any NFT in the chain may
   *  have emitted since the buffered read — the one it just retired
   *  certainly did. Start from nothing rather than trust a floor
   *  comparison to notice: both sides floor each NFT at the same block.
   */
  if (fullRescan === true) botState._lifetimeResumeBuffer = null;
  if (!(botState._lifetimeResumeBuffer instanceof Map))
    botState._lifetimeResumeBuffer = new Map();
  return botState._lifetimeResumeBuffer;
}

/**
 * What this position's lifetime scan will do, decided from state alone.
 *
 * The one place the decision is made. `_scanLifetimePoolData` returns early
 * on it, and `_scanAndReconstruct` (`src/bot/bot-recorder.js`) asks it before
 * epoch reconstruction, to learn whether the lifetime scan will read the
 * chain this pass — in which case reconstruction takes its events from that
 * read instead of making its own.
 *
 * Reconstruction needs each closed NFT's whole history, and
 * `prepareLifetimeRead` supplies it: every read starts from the pool's
 * creation block, lifted to the chain's first mint.
 * `test/bot-recorder-lifetime-share.test.js` pins that for every state.
 *
 * @param {object} botState  Live per-position bot state.
 * @param {object|null} epochKey  Epoch-cache key for the pool.
 * @param {object} [position]  Live position: the NFT whose mint the
 *   counted deposits must reach.
 * @param {Array} [rebalanceEvents]  The chain, which records that mint.
 * @returns {{needed: boolean, fullRescan: boolean, revalue: boolean,
 *   depositsBehind: boolean, recountDeposits: boolean,
 *   rebuildCompounds: boolean, cachedHodl: object|null,
 *   hasCompoundData: boolean, hasDepositData: boolean}}
 */
function lifetimeScanPlan(botState, epochKey, position, rebalanceEvents) {
  const fullRescan = botState?._needsFullRescan === true;
  const revalue = botState?._needsPriceRevalue === true;
  const reclassify = botState?._needsCompoundReclassify === true;
  /*- The open NFT holds a compound whose entry names no fees put back,
   *  as one made outside LP Ranger does: a rebuild of
   *  the compound list works them out from the chain and keeps them on
   *  the entry (src/bot/compound-fees-on-chain.js), so this asks once. */
  const feesUnnamed = namesNoFeesOn(
    botState?.compoundHistory,
    position?.tokenId,
  );
  const disk = _resolveDiskState(botState, epochKey);
  const depositsBehind = _depositsBehind(
    disk.cachedHodl,
    position,
    rebalanceEvents,
  );
  /*-
   *  A rebalance sets `_needsFullRescan`. The scan then reads the chain
   *  even when every figure is saved, and recomputes the deposit total.
   *  The request lives in memory, so a stop before that scan finishes
   *  drops it; the counted deposits then stop short of the current NFT's
   *  mint (`depositsBehind`), and the next start recounts them the same
   *  way. That one is read from what is saved, so a scan that answers it
   *  clears no request: a rebalance landing meanwhile keeps its own.
   *
   *  Re-scan Prices sets `_needsPriceRevalue`. Every dollar figure is
   *  then rebuilt at freshly fetched prices and written over the saved
   *  one. The figures stay on disk throughout: a scan that fails, or a
   *  price source that answers with nothing, leaves the old value in
   *  place rather than a gap another writer can fill.
   *
   *  The two are separate requests because they answer different
   *  questions. A rebalance says the chain changed, so amounts have to
   *  be re-derived; the prices behind the saved figures are fine.
   *  Re-scan Prices says a price was wrong, so the amounts stand and
   *  every figure built on them is re-priced. Folding either into the
   *  other would make every rebalance pay for price work, or make a bad
   *  price cost a walk of the chain.
   *
   *  A compound or a rebalance fee credit sets `_needsCompoundReclassify`
   *  when it had no established total to add to, so its coins went
   *  unrecorded. Usually the classification it is waiting for reads a
   *  chain that already contains them and the request costs nothing. It
   *  earns its keep when the request arrives DURING a scan: that scan
   *  read the chain before those coins existed, so clearing the request
   *  would strand them in a total that looks settled. `_recordScanSuccess`
   *  clears only the requests a scan carried in, so this one survives to
   *  the next pass.
   */
  const recountDeposits = fullRescan || depositsBehind;
  const needed =
    recountDeposits || revalue || reclassify || !lifetimeFiguresSaved(disk);
  /*- Whether this pass writes the compound list again: no compounded
   *  total is saved, Re-scan Prices or a compound asked for it, or the
   *  open NFT holds a compound whose fees are not named yet. */
  const rebuildCompounds =
    !disk.hasCompoundData || revalue || reclassify || feesUnnamed;
  return {
    ...disk,
    fullRescan,
    revalue,
    reclassify,
    depositsBehind,
    recountDeposits,
    rebuildCompounds,
    needed: needed || feesUnnamed,
  };
}

/*-
 *  Whether the pool's counted deposits stop short of the current NFT's
 *  mint. A rebalance mints with the wallet's whole balance, and only the
 *  Lifetime scan counts what that mint took in from outside the
 *  position. The count marks the newest mint its deposits cover
 *  (`lastBlock`), so a mint above that mark was never counted. The
 *  chain's first NFT was minted by no rebalance, so it has no mint here
 *  to cover, and with no count saved at all the scan counts anyway.
 */
function _depositsBehind(cachedHodl, position, rebalanceEvents) {
  if (!isPlainObject(cachedHodl)) return false;
  const tokenId = String(position?.tokenId ?? "");
  const mint = mintBlocksByTokenId(rebalanceEvents).get(tokenId);
  if (mint === undefined) return false;
  const covered = cachedHodl.lastBlock;
  return !(typeof covered === "number" && covered >= mint);
}

/**
 * This position's lifetime chain read, prepared but not started.
 *
 * It always starts from the pool's creation block, lifted to the chain's
 * first mint, and reads each NFT from its own mint (`prepareChainRead`).
 * Its consumers compute from scratch, so they need each NFT's whole
 * history.
 *
 * Whether the resume buffer can be trusted is decided when the read runs,
 * so a full rescan flagged after preparation still discards the buffer.
 * So is whether the read uses it at all: the plan is asked again as the
 * read starts, since the position's state can have changed since the
 * read was prepared (src/bot/shared-chain-read.js). The buffer carries one
 * lifetime scan across a failure, and a scan's success releases it. A
 * read that starts while the plan finds no lifetime figures to work out
 * has no scan to carry, and can run after that release. It uses no
 * buffer, since one refilled then would stay held into a later scan, with
 * reads that stop short of the head.
 *
 * @param {object} position  Live position.
 * @param {object} botState  Live per-position bot state.
 * @param {Array} rebalanceEvents  The chain to read.
 * @param {object|null} epochKey  Epoch-cache key for the pool.
 * @returns {object}  See `prepareChainRead`.
 */
function prepareLifetimeRead(position, botState, rebalanceEvents, epochKey) {
  const planNow = () =>
    lifetimeScanPlan(botState, epochKey, position, rebalanceEvents);
  return prepareChainRead({
    position,
    rebalanceEvents,
    start: async () => {
      const { fullRescan, needed } = planNow();
      const fromBlock = await resolvePoolCreationBlockForPosition({
        factoryAddress: config.FACTORY,
        position,
      });
      const resumeBuffer = needed
        ? _lifetimeResumeBuffer(botState, fullRescan)
        : null;
      return { fromBlock, resumeBuffer };
    },
  });
}

/*- Persist scan-failure state so the 30-min auto-rescan can see the gap.
 *  Also keeps `lifetimeScanComplete` at false so the Syncing badge stays
 *  engaged until a future scan succeeds.
 *
 *  Catastrophic-failure record.  A lifetime scan that aborts here
 *  leaves the position's totals frozen at whatever the partial scan
 *  reached — a plausible-looking number, with no indication it is
 *  short — so the abort has to announce itself.  Every entry to this
 *  function:
 *    (a) appends a stacktrace record to logs/error.log via
 *        writeErrorLog(), so a fresh install two weeks later can still
 *        show the operator exactly what went wrong; and
 *    (b) stamps `_catastrophicScanError` on the bot state so the
 *        dashboard can paint a red alert directing the user to
 *        Settings -> Reload Current Position.
 *  Reserved for THIS surface — do not add writeErrorLog() calls to
 *  routine catches. */
function _recordScanFailure(botState, updateState, err, ctx) {
  const errAt = Date.now();
  /*- Defensive `.message` read: the catch upstream is a bare
   *  `catch (err)` (no type filter), so `err` could technically be a
   *  primitive or a plain object without `.message`.  Fall back to
   *  `String(err)` before the value ships to the dashboard as
   *  user-facing text — an "undefined" render is worse than the raw
   *  string form of whatever was thrown. */
  const errMsg =
    err && typeof err.message === "string" && err.message
      ? err.message
      : String(err || "unknown error");
  const contextLine =
    "[bot-recorder-lifetime] Lifetime pool scan failed: " +
    (ctx.t0Sym || "?") +
    "/" +
    (ctx.t1Sym || "?") +
    " NFT #" +
    (ctx.tokenIdStr || "?");
  writeErrorLog(err, contextLine);
  if (botState) {
    botState._lifetimeScanError = errMsg;
    botState._lifetimeScanErrorAt = errAt;
    /*- Defensive: if a prior scan flipped the flag to true and a
     *  subsequent re-scan (post-rebalance) just failed, push it back
     *  to false so the Syncing badge re-engages.  No-op if already
     *  false from the initial state. */
    botState.lifetimeScanComplete = false;
    botState._catastrophicScanError = {
      message: errMsg,
      at: errAt,
      tokenId: ctx.tokenIdStr || null,
      logPath: getErrorLogPath(),
    };
    updateState({
      _lifetimeScanError: errMsg,
      _lifetimeScanErrorAt: errAt,
      lifetimeScanComplete: false,
      _catastrophicScanError: botState._catastrophicScanError,
    });
  }
  log.warn(
    "[bot] %s/%s NFT #%s %s: Lifetime pool scan failed: %s",
    ctx.t0Sym,
    ctx.t1Sym,
    ctx.tokenIdStr,
    ctx.tokenEmoji,
    errMsg,
  );
  log.warn("[bot] Catastrophic scan failure recorded to %s", getErrorLogPath());
}

/**
 * Settle the Lifetime results a scan leaves in memory when it did not
 * recount the deposits. Results the bot already holds are kept: a deposit
 * count that ran during this scan saved newer ones than the copy the scan
 * read from the epoch cache when it started. Only when memory holds none
 * does that copy go in.
 *
 * @param {object} botState  Live per-position bot state.
 * @param {object} cachedHodl  The saved results the scan read at its start.
 */
function _keepHeldResults(botState, cachedHodl) {
  if (!isPlainObject(botState.lifetimeHodlAmounts))
    botState.lifetimeHodlAmounts = cachedHodl;
}

/**
 * Unified lifetime pool scan: read the chain's NFT events once, then run
 * compound classification, lifetime HODL accumulation and the deposit
 * total over them.
 *
 * @param {object} position  Live position.
 * @param {object} botState  Live per-position bot state.
 * @param {Function} updateState  State update callback.
 * @param {Array} rebalanceEvents  The chain.
 * @param {string} walletAddress
 * @param {object|null} pnlTracker
 * @param {object|null} epochKey  Epoch-cache key for the pool.
 * @param {object|null} [preparedRead]  The chain read this pass prepared
 *   for epoch reconstruction to share (`prepareLifetimeRead`). Used while
 *   it still describes the chain this scan sees; otherwise the scan
 *   prepares its own.
 * @param {boolean} [chainFound=true]  False when this pass's event scan
 *   failed, so `rebalanceEvents` may fall short of the chain. The pass is
 *   then not complete, whether or not the lifetime figures are saved:
 *   the position is not marked synced, and the 30-minute rescan retries.
 * @param {(() => Promise<boolean>)|null} [buildLedgers]  The scan's first
 *   step, every pass whose rebalance history was read: brings the
 *   wallet's LP Position Accounting Ledgers up to the chain's head, the
 *   one read of the wallet's coin moves, and answers whether they are up
 *   to date (src/bot/lp-position-accounting-ledger-build.js). The scan
 *   takes its deposits, the payer of an addition and a compound's swaps
 *   from them, so while they are not up to date it works out no figure:
 *   the Sync badge stays on Syncing, and the next scan tries again.
 *   Figures already saved are kept as they are. Without it, as in a test
 *   of the scan alone, no build runs.
 * @returns {Promise<void>}
 */
async function _scanLifetimePoolData(
  position,
  botState,
  updateState,
  rebalanceEvents,
  walletAddress,
  pnlTracker,
  epochKey,
  preparedRead,
  chainFound = true,
  buildLedgers,
) {
  const ctx = scanLogCtx(position);
  const plan = lifetimeScanPlan(botState, epochKey, position, rebalanceEvents);
  const {
    fullRescan,
    revalue,
    reclassify,
    depositsBehind,
    recountDeposits,
    rebuildCompounds,
    cachedHodl,
    hasDepositData,
  } = plan;
  if (chainFound !== true) {
    /*-
     *  The rebalance history was not read, so this pass did not
     *  complete, whatever the saved figures say: readiness stays as the
     *  pass start lowered it, the Sync badge on "Syncing…", and the
     *  30-minute rescan retries the whole pass. Nor are figures computed:
     *  the chain is whatever the bot held before this pass, which on a
     *  cold start is nothing, so they would cover the live NFT alone, and
     *  they would be saved as settled, which later passes keep.
     */
    log.warn(
      "[bot] %s/%s NFT #%s %s: The rebalance history could not be read, so the Sync badge stays on Syncing until the next scan reads it",
      ctx.t0Sym,
      ctx.t1Sym,
      ctx.tokenIdStr,
      ctx.tokenEmoji,
    );
    return;
  }
  const ledgersReady =
    typeof buildLedgers === "function" ? await buildLedgers() : true;
  if (!plan.needed) {
    /*-
     *  Nothing to compute, but readiness must still be recorded. Every
     *  pass starts by lowering `lifetimeScanComplete`, and only this
     *  function raises it. Skipping it here would leave a restart with
     *  every figure saved on "Syncing…" for good: the Lifetime panel
     *  blank, and the rescan timer re-reading the chain at every check.
     */
    log.info(
      "[bot] %s/%s NFT #%s %s: Lifetime figures are already saved; no chain read needed",
      ctx.t0Sym,
      ctx.t1Sym,
      ctx.tokenIdStr,
      ctx.tokenEmoji,
    );
    _recordScanSuccess(botState, updateState, ctx, plan);
    return;
  }
  if (!ledgersReady) {
    log.info(
      "[bot] %s: The Lifetime figures wait for the wallet's LP Position Accounting Ledgers, which this pass did not bring up to date; the next scan works them out",
      `${ctx.t0Sym}/${ctx.t1Sym} NFT #${ctx.tokenIdStr} ${ctx.tokenEmoji}`,
    );
    return;
  }
  log.info(
    "[bot] %s/%s NFT #%s %s: Starting lifetime scan (fullRescan=%s depositsBehind=%s priceRevalue=%s reclassify=%s)",
    ctx.t0Sym,
    ctx.t1Sym,
    ctx.tokenIdStr,
    ctx.tokenEmoji,
    fullRescan,
    depositsBehind,
    revalue,
    reclassify,
  );
  try {
    /*- Heal step: ensure valid on-chain token decimals (honoring any manual
     *  override / force from config) before any valuation. `_handleHealResult`
     *  stamps `_retireReason` + writes error.log on an unhealable defect,
     *  logs+skips on a transient error, and self-clears error.log on a
     *  successful resolve; it returns true when the scan must abort. */
    const heal = await _ensureTokenDecimals(
      position,
      fullRescan,
      _readDecimalsOverride(botState),
    );
    if (_handleHealResult(heal, botState, position, ctx)) return;
    /*-
     *  The pass's shared read when epoch reconstruction already made it
     *  for this same chain, so the chain is read once; otherwise this
     *  scan's own.
     */
    const chainRead = chainReadFor(
      preparedRead,
      position,
      rebalanceEvents,
      () => prepareLifetimeRead(position, botState, rebalanceEvents, epochKey),
      ctx,
    );
    const allNftEvents = await chainRead.read();
    const prices = await _readCurrentPrices(
      position,
      revalue,
      botState._getConfig,
    );
    const opts = {
      decimals0: position.decimals0,
      decimals1: position.decimals1,
      price0: prices.price0,
      price1: prices.price1,
      /*- Read by `computeDepositUsd`: a re-value reads past the cached
       *  historical price rather than re-reading the figure it is
       *  replacing. */
      refreshPrices: revalue,
      token0Symbol: position.token0Symbol || "Token0",
      token1Symbol: position.token1Symbol || "Token1",
      wallet: walletAddress,
      /*- NFT factory for the full-context log format (see
       *  docs/claude/memory/feedback_logging.md).  Without this,
       *  _logCompoundSummary would render the factory slot empty. */
      positionManagerAddress: config.POSITION_MANAGER,
      /*- What is already known about each NFT's gas. The scan rebuilds
       *  that map and writes it whole, so an NFT whose receipts will not
       *  load this time has to inherit its earlier figure rather than
       *  drop out of the map and lose it. */
      savedNftGasWeiByTokenId: botState.nftGasWeiByTokenId,
      /*-
       *  For the Activity Log figures of a rebuilt compound list: the
       *  list as saved when it is written, so a compound recorded during
       *  this scan is still in it; when the chain read began; and the
       *  prices at its deposit's block for a compound found only on the
       *  chain.
       */
      savedCompoundHistory: () => botState.compoundHistory,
      readStartedAt: chainRead.startedAt,
      compoundPrices: compoundPricesFor(
        position,
        botState,
        cachedHodl,
        revalue,
      ),
      /*-
       *  What the scan takes from the wallet's ledgers, which its first
       *  step built: the deposits, who paid for an addition, and a
       *  compound's swaps (`depositsIn`, `walletPaid`, `walletSwaps`).
       */
      ...ledgerReadsFor(position, walletAddress),
    };
    const ids = chainRead.ids;
    if (rebuildCompounds)
      await _classifyAllCompounds(
        ids,
        allNftEvents,
        opts,
        updateState,
        pnlTracker,
        /*- A request standing now that this pass did not carry in was
         *  raised after the chain read, so those coins are missing from
         *  what is about to be written. One carried in is different: it
         *  was raised before the read, so the read contains them and
         *  `_recordScanSuccess` answers it. */
        () => botState._needsCompoundReclassify === true && reclassify !== true,
      );
    /*-
     *  A rebalance mints with the wallet's whole balance of both pool
     *  tokens (`src/bot/rebalancer.js`, steps 5 and 7), so anything that
     *  arrived in the wallet since the previous mint goes into the new
     *  NFT. That is a deposit, and only this step counts one: it scans
     *  the wallet's transfers between the two mints. Skip it after a
     *  rebalance and the swept-in money stays out of the lifetime HODL
     *  and out of Total Lifetime Deposit until a Reload, so the Lifetime
     *  panel reads it as a gain rather than as money put in.
     *
     *  The cost is one window, not the chain: `computeAndCacheHodl` hands
     *  the saved windows back to the computation, which scans only mints
     *  above the last one it already covered. A count that stops short of
     *  the current NFT's mint is recounted the same way, so a start after
     *  a stop that cut the rebalance's scan off counts what it missed.
     */
    if (!cachedHodl || recountDeposits) {
      const hodl = await computeAndCacheHodl(
        computeLifetimeHodl,
        allNftEvents,
        rebalanceEvents,
        position,
        opts,
        walletAddress,
        epochKey,
      );
      botState.lifetimeHodlAmounts = hodl;
      updateState({ lifetimeHodlAmounts: hodl });
    } else {
      _keepHeldResults(botState, cachedHodl);
    }
    /*-
     *  A saved deposit total is kept unless a rebalance forced this scan
     *  (see `_resolveDiskState` JSDoc, item 2), the deposits were just
     *  recounted for a mint they had not reached, or Re-scan Prices asked
     *  for the historical prices behind it to be fetched again.
     */
    if (!hasDepositData || recountDeposits || revalue) {
      const priceDeposits = () =>
        computeDepositUsd(botState, updateState, position, opts, epochKey);
      await _withFreshPrices(revalue, priceDeposits);
    }
    if (revalue) {
      const mintBlock = _mintBlockOf(allNftEvents, position.tokenId);
      const priceMint = () =>
        revalueHodlBaseline(
          botState,
          updateState,
          position,
          mintBlock,
          epochKey,
        );
      await withFreshPricesAllowed(priceMint);
    }
    _recordScanSuccess(botState, updateState, ctx, plan);
  } catch (err) {
    _recordScanFailure(botState, updateState, err, ctx);
  }
}

module.exports = {
  lifetimeFiguresSaved,
  lifetimeScanPlan,
  prepareLifetimeRead,
  _applyCompoundGas,
  _classifyAllCompounds,
  _scanLifetimePoolData,
  _recordScanFailure, // exported for tests
  _recordScanSuccess, // exported for tests
  _mintBlockOf, // exported for tests
  _lifetimeResumeBuffer, // exported for tests
  _resolveDiskState, // exported for tests
};

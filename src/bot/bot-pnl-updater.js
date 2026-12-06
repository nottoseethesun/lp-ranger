/**
 * @file src/bot/bot-pnl-updater.js
 * @module bot-pnl-updater
 * @description
 * P&L snapshot computation and position stats for the bot poll cycle.
 * Extracted from bot-loop.js to stay within the 500-line limit.
 *
 * All functions receive their dependencies as parameters — no module-level state.
 */

"use strict";

const { log } = require("../lib/log");
const { ensureLiveEpoch } = require("./live-epoch-entry");
const config = require("../lib/config");
const rangeMath = require("./range-math");
const { fetchTokenPriceUsd } = require("./price-fetcher");
const { fetchHistoricalTokenPriceUsd } = require("./historical-token-price");
const { applyPriceOverrides } = require("./price-overrides");
const { coinsToUsd, nftCoinsToUsd } = require("../lib/coin-value");
const { hasCompoundedTotal } = require("../lib/bot-config-keys");
const { _computeIL } = require("./bot-pnl-il");
const {
  ledgerPollFigures,
} = require("./lp-position-accounting-ledger-figures");
const { readWalletPoolCoins, walletCoinsUsd } = require("./wallet-pool-coins");
const { PM_ABI } = require("./pm-abi");
const { logCtx } = require("./logger");
const { isAscanRunningOnThisPosition } = require("./scan-state");
const {
  maybeNotifyBalanced,
} = require("./telegram-notifications/balanced-notifier");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");

/*-
 *  The shipped default, read once at load.  `readBotConfigDefaults()`
 *  merges the JSON from disk on every call and this resolves once per
 *  position per poll cycle, so reading it per call would put file I/O
 *  on the poll path.  Reading once is also the semantics the setting's
 *  group documents: override it in the user-configurable file and
 *  restart. The reader does not throw. The shipped file it starts from
 *  holds this setting, held to its range by
 *  `test/shipped-config-values.test.js`, and startup refuses an
 *  override outside that range.
 */
const _SHIPPED_BALANCED_MULTIPLIER =
  readBotConfigDefaults().pricePauseExceptionPollWindowMultiple;

/**
 * Resolve the balanced-notifier fetch-window multiplier.  Order of
 * precedence: explicit override in the merged cfg → the shipped
 * default read at load.
 */
function _resolveBalancedMultiplier(deps) {
  const gc = deps._getConfig;
  const explicit = gc && gc("pricePauseExceptionPollWindowMultiple");
  if (typeof explicit === "number" && explicit >= 1) return explicit;
  return _SHIPPED_BALANCED_MULTIPLIER;
}

const _ERC20_BAL_ABI = ["function balanceOf(address) view returns (uint256)"];
const _MAX_UINT128 = 2n ** 128n - 1n;

/** Convert a BigInt token amount to a float given its decimals. */
function toFloat(amount, decimals) {
  return Number(amount) / Math.pow(10, decimals);
}

/** Calculate the USD value of a V3 position from on-chain amounts. */
function positionValueUsd(p, ps, pr0, pr1) {
  const a = rangeMath.positionAmounts(
    p.liquidity || 0,
    ps.tick,
    p.tickLower,
    p.tickUpper,
    ps.decimals0,
    ps.decimals1,
  );
  const value = a.amount0 * pr0 + a.amount1 * pr1;
  /*-
   *  NaN here means a caller handed this something that is not a number,
   *  and it must not be allowed to leave: this figure is Current Value,
   *  and Net P&L, Profit and IL/G are all built on it, so a NaN spreads
   *  to every money reading at once and compares false against every
   *  threshold it meets on the way — including the Impermanent Loss
   *  Guard's.
   *
   *  Nothing upstream produces it. `fetchTokenPriceUsd` answers a number
   *  and falls back to zero on every failure path, so a missing price
   *  arrives as zero and values the position at zero. NaN can only come
   *  from a caller passing the wrong thing, which is a defect in this
   *  app rather than a condition in the world.
   *
   *  So it throws rather than substituting a default. A default cannot be
   *  right here except by luck — zero would report a funded position as
   *  worthless — and it would hide the one thing worth knowing.
   */
  if (!Number.isFinite(value))
    throw new Error(
      `positionValueUsd: non-finite result (${value}) from amounts ` +
        `${a.amount0}/${a.amount1} at prices ${pr0}/${pr1} — a caller ` +
        `passed something that is not a number`,
    );
  return value;
}

/**
 * The open period's NFT mint gas, in native coins, or 0.
 *
 * Every other charge the position ever paid reaches the snapshot's gas
 * another way: a closed period carries its NFT's whole gas, read from
 * chain and priced at that period's close day; the open one collects its
 * compounds as they happen (`addGas`, src/bot/bot-cycle-compound.js); and
 * a failed move's charges, a cancel among them, are kept in the
 * position's records (`failedMoveGas`, src/bot/spent-gas.js) and added
 * by `snapshot` to the period each was paid in. The one charge none of
 * these holds is the mint of
 * the NFT open right now — it was spent before that period began, and
 * only reaches a period when the period closes and is rebuilt from
 * chain. Without this the Lifetime Gas line omits it, while the Current
 * panel shows it, and a position that has never rebalanced reports no
 * gas at all.
 *
 * Read from the baseline's `mintGasWei`, which is that mint transaction
 * alone. Deliberately NOT `nftGasWeiByTokenId`, which is the mint PLUS
 * that NFT's compound gas — the open period already counts those
 * compounds, so using it would double them.
 *
 * Derived here rather than stored on the period. A stored copy would be
 * offered again on every poll and need a mark to stop it accumulating,
 * and that mark then freezes a figure the operator may need re-priced.
 *
 * @param {object} deps  Bot deps; `_botState.hodlBaseline` holds the mint.
 * @param {object} snap  Snapshot being completed; its live period decides
 *   whether a mint is outstanding at all.
 * @returns {number} Native coins, or 0 when there is no open period or no
 *   mint recorded.
 */
function _openNftMintGasNative(deps, snap) {
  if (snap?.liveEpoch === undefined || snap?.liveEpoch === null) return 0;
  const wei = deps?._botState?.hodlBaseline?.mintGasWei;
  if (typeof wei !== "string" || wei === "" || wei === "0") return 0;
  let native;
  try {
    native = Number(BigInt(wei)) / 1e18;
  } catch {
    return 0;
  }
  return Number.isFinite(native) && native > 0 ? native : 0;
}

/** Fetch USD prices for both tokens in a position. */
async function fetchTokenPrices(token0, token1) {
  const [price0, price1] = await Promise.all([
    fetchTokenPriceUsd(token0),
    fetchTokenPriceUsd(token1),
  ]);
  return { price0, price1 };
}

/** Read uncollected fees via static collect(MAX_UINT128) call. */
async function readUnclaimedFees(provider, ethersLib, tokenId, signer) {
  if (signer) {
    try {
      const pm = new ethersLib.Contract(
        config.POSITION_MANAGER,
        PM_ABI,
        signer,
      );
      const r = await pm.collect.staticCall({
        tokenId,
        recipient: await signer.getAddress(),
        amount0Max: _MAX_UINT128,
        amount1Max: _MAX_UINT128,
      });
      return { tokensOwed0: r.amount0, tokensOwed1: r.amount1 };
    } catch (e) {
      log.warn(
        "[bot] collect.staticCall failed for #%s: %s",
        String(tokenId),
        e.message,
      );
    }
  }
  try {
    const d = await new ethersLib.Contract(
      config.POSITION_MANAGER,
      PM_ABI,
      provider,
    ).positions(tokenId);
    return { tokensOwed0: d.tokensOwed0, tokensOwed1: d.tokensOwed1 };
  } catch {
    return { tokensOwed0: 0n, tokensOwed1: 0n };
  }
}

/** Compute per-token pool share percentages. */
async function addPoolShare(
  posStats,
  amounts,
  position,
  poolState,
  ethersLib,
  provider,
) {
  try {
    const [pool0, pool1] = await Promise.all([
      new ethersLib.Contract(
        position.token0,
        _ERC20_BAL_ABI,
        provider,
      ).balanceOf(poolState.poolAddress),
      new ethersLib.Contract(
        position.token1,
        _ERC20_BAL_ABI,
        provider,
      ).balanceOf(poolState.poolAddress),
    ]);
    const p0f = toFloat(pool0, poolState.decimals0),
      p1f = toFloat(pool1, poolState.decimals1);
    posStats.poolShare0Pct =
      p0f > 0 ? Math.min(100, (amounts.amount0 / p0f) * 100) : 0;
    posStats.poolShare1Pct =
      p1f > 0 ? Math.min(100, (amounts.amount1 / p1f) * 100) : 0;
  } catch {
    /* non-critical */
  }
}

/**
 * The position's figures from its LP Position Accounting Ledger at this
 * poll: its Wallet Residual, the coins put into it less those taken out,
 * Total Lifetime Deposit and Fees Left Over
 * (src/bot/lp-position-accounting-ledger-figures.js). The wallet's
 * balances of the two coins are read here, and the ledger is read only
 * while they are what its build saw at its last block. A ledger that is
 * not current, or balances that cannot be read, give no figures, and the
 * poll marks a scan pass as waiting (`_scanWaiting`), whose Lifetime scan
 * builds the ledgers: the bot loop starts it when the poll ends, after
 * the poll has decided its move (src/bot/scan-state.js). It asks for
 * none while a pass runs, which is the same work, nor after a pass that
 * ended without the Lifetime figures ready (`lifetimeScanComplete`
 * false), as while the ledgers wait for a position not yet started: a
 * pass after every poll could not help, and the 30-minute retry asks
 * instead (`lifetimeRescanTimer`, src/bot/bot-loop.js).
 *
 * The same balances, valued at the poll's prices, are kept for the rest
 * of the poll (`deps._walletPoolCoinsUsd`): the wallet's whole balance of
 * the pool's two coins, whoever's they are, which the Automatic Residual
 * Cleanup measures (`checkResidualCleanup`, src/bot/bot-cycle-residual.js).
 * So the poll reads the wallet once.
 *
 * @returns {Promise<object>}  `ledgerPollFigures`' answer.
 */
async function ledgerFigures(
  deps,
  ethersLib,
  provider,
  position,
  poolState,
  price0,
  price1,
) {
  let figures = { current: false };
  let wallet;
  deps._walletPoolCoinsUsd = null;
  try {
    wallet = await deps.signer.getAddress();
    const balancesNow = await readWalletPoolCoins(
      ethersLib,
      provider,
      wallet,
      position,
    );
    deps._walletPoolCoinsUsd = walletCoinsUsd(
      balancesNow,
      poolState,
      price0,
      price1,
    );
    figures = ledgerPollFigures({
      wallet,
      position,
      decimals0: poolState.decimals0,
      decimals1: poolState.decimals1,
      price0,
      price1,
      balancesNow,
      botState: deps._botState,
    });
  } catch (err) {
    log.warn(
      "[bot] %s: the position's LP Position Accounting Ledger could not be read at this check, so its Lifetime figures show none: %s",
      _ctx(position, wallet),
      err.message,
    );
  }
  const state = deps._botState;
  if (figures.current || typeof state?._triggerScan !== "function")
    return figures;
  if (
    isAscanRunningOnThisPosition(state) ||
    state.lifetimeScanComplete === false
  )
    return figures;
  /*-
   *  The pass waits for the end of this check, which decides a move
   *  first (`_scanWaiting`, `_startWaitingScan` in src/bot/bot-loop.js):
   *  started now, it would hold back this check's rebalance or compound
   *  (`checkStateGates`, src/bot/bot-cycle-gates.js).
   */
  state._scanWaiting = true;
  log.info(
    "[bot] %s: the position's LP Position Accounting Ledger is behind the chain or the wallet, or the wallet could not be read, so its Wallet Residual and Lifetime figures show none, and a scan pass to build it starts when this check ends",
    _ctx(position, wallet),
  );
  return figures;
}

/** The position, named in full for a log line (src/bot/logger.js). */
function _ctx(position, wallet) {
  return logCtx({
    chain: config.CHAIN_NAME,
    wallet,
    factory: config.POSITION_MANAGER,
    tokenId: position?.tokenId,
    token0Symbol: position?.token0Symbol,
    token1Symbol: position?.token1Symbol,
  });
}

/** Pick the larger of two candidate amounts. */
function _maxAmount(a, b) {
  return a > b ? a : b;
}

const {
  totalLifetimeDeposit: _totalLifetimeDeposit,
} = require("./bot-deposit");

/**
 * Write the Wallet Residual and Fees Left Over onto the snapshot: their
 * dollars, and the residual's coins, from the position's ledger, or null
 * for each while it is not known, which the dashboard shows as no figure.
 */
function _applyResiduals(snap, ledger) {
  const r = ledger?.current === true ? ledger.residual : null;
  snap.residualValueUsd = r?.usd ?? null;
  snap.residualUsd0 = r?.usd0 ?? null;
  snap.residualUsd1 = r?.usd1 ?? null;
  snap.residualAmount0 = r?.amount0 ?? null;
  snap.residualAmount1 = r?.amount1 ?? null;
  /*- The fees this NFT's compounds left in the wallet, less what of them
   *  left the position since: from the same read, so none while the
   *  ledger is behind, unless the compounds left no fees at all. */
  snap.currentFeesLeftUsd = ledger?.feesLeftUsd ?? null;
}

/** Override P&L snapshot with real on-chain values and HODL-based IL. */
async function overridePnlWithRealValues(
  snap,
  deps,
  position,
  poolState,
  price0,
  price1,
  feesUsd,
  ledger,
) {
  const realValue = positionValueUsd(position, poolState, price0, price1);
  _applyResiduals(snap, ledger);
  snap.currentValue = realValue;
  /*- The lifetime-fee model: expose `currentFeesUsd` (live unclaimed)
   *  and `totalCompoundedUsd` (historical Σ(Collect)−Σ(DL) scan) as
   *  the two fee fields. A per-epoch sum would miss the fees folded
   *  into rebalances. Consumers add the two fields for the lifetime
   *  fee-earnings figure. */
  snap.currentFeesUsd = feesUsd;
  const entryVal = snap.liveEpoch
    ? snap.liveEpoch.entryValue
    : snap.initialDeposit;
  /*-
   *  Priced here, never stored. The saved figure is the coins the
   *  position compounded (`compoundedAmount0` / `compoundedAmount1`),
   *  established by the lifetime scan's chain-wide classification and
   *  added to by every compound and rebalance thereafter — absent until
   *  that scan runs, which prices to zero rather than to a partial
   *  figure. Valuing them at this poll's prices is what keeps the
   *  Lifetime panel true as the pair moves; a dollar total saved at
   *  yesterday's price drifts further every day the position runs.
   */
  const saved0 = deps._botState?.compoundedAmount0;
  const saved1 = deps._botState?.compoundedAmount1;
  const compounded = coinsToUsd(
    { amount0: saved0, amount1: saved1 },
    price0,
    price1,
  );
  /*- Null, not zero, while the chain has yet to be classified. The two
   *  are different facts — "nothing compounded" against "not known yet" —
   *  and the Lifetime panel draws them differently: a figure for the
   *  first, an em-dash for the second. Every arithmetic consumer
   *  coalesces to zero, so only the display changes. */
  snap.totalCompoundedUsd = hasCompoundedTotal(saved0, saved1)
    ? compounded
    : null;
  /*-
   *  snap.currentCompoundedUsd and snap.currentGasUsd are populated by
   *  the bot-loop-injected `applyCurrentNftFigures` hook (see deps wiring
   *  in bot-loop.js, implementation in bot-pnl-current-nft.js).  Kept out
   *  of bot-pnl-updater so the heavy compounder/ethers require chain only
   *  loads when the actual bot cycle runs, not when test mocks
   *  (bot-hodl-scan) require this module with a partial ethers stub.
   *  Default to 0 so consumers reading the snapshot before the hook runs
   *  see a stable shape rather than `undefined`. snap.currentFeesLeftUsd
   *  is the ledger's, written above (`_applyResiduals`).
   */
  snap.currentCompoundedUsd = 0;
  /*-
   *  The Lifetime panel's Gas line is the whole position's gas coins
   *  priced now, the way every other lifetime figure is priced now, and
   *  `_openNftMintGasNative` supplies the one part of "the whole
   *  position" the periods do not carry.
   *
   *  The Per-Day table is deliberately NOT re-priced here. Each of its
   *  rows is a closed accounting period, and a closed period keeps the
   *  dollars it closed at — its fees and price movement already do.
   *  Gas re-priced on every poll would be the one column in that table
   *  whose history moved with the native token, and it would carry
   *  Profit and Net P&L with it, since both subtract gas.
   *
   *  The two therefore answer different questions and will not agree
   *  once the native token has moved: the Lifetime line says what this
   *  position's gas is worth today, the column says what each period's
   *  gas cost at the time. Documented for the operator in the table's
   *  own help dialog.
   */
  /*- Added, not `+=`d onto whatever is there. A snapshot arriving
   *  without `totalGasNative` would make `+=` produce NaN, and NaN in a
   *  gas figure is not one wrong reading: `totalGas` feeds the Lifetime
   *  line, Net P&L and Profit, and compares false against every
   *  threshold it meets. `snapshot()` always supplies the field, so this
   *  guards the exported function against a caller that does not. */
  const mintNative = _openNftMintGasNative(deps, snap);
  if (mintNative > 0)
    snap.totalGasNative = (snap.totalGasNative ?? 0) + mintNative;
  if (snap.totalGasNative > 0) {
    try {
      const nativePrice = await fetchTokenPriceUsd(
        config.CHAIN.nativeWrappedToken,
      );
      snap.totalGas = snap.totalGasNative * nativePrice;
    } catch {
      /* keep historical USD sums as fallback */
    }
  }
  // currentValue is LP-only; residuals tracked separately
  snap.priceChangePnl = snap.currentValue - entryVal;
  /*- cumulativePnl / netReturn (lifetime totals): fold fee earnings as
   *  compounded + currentFees (additive — both are real earnings,
   *  compounded is already swept back into liquidity).  No subtraction
   *  term for compounded: it's part of the fee figure, not a discount. */
  const feeEarnings = compounded + feesUsd;
  snap.cumulativePnl = snap.priceChangePnl + feeEarnings - snap.totalGas;
  snap.netReturn = feeEarnings - snap.totalGas + snap.priceChangePnl;
  const decimals = {
    decimals0: poolState.decimals0,
    decimals1: poolState.decimals1,
  };
  _computeIL(
    snap,
    deps,
    realValue,
    price0,
    price1,
    position?.tokenId,
    decimals,
    ledger,
  );
  /*- The money put into the position less what was taken out, each at
   *  its own block, from the same read of the ledger; none while the
   *  ledger is not current or an entry has no price yet. */
  snap.totalLifetimeDeposit =
    ledger?.current === true ? ledger.depositUsd : null;
  snap.depositUsedFallback = ledger?.usedFallback === true;
}

/**
 * Estimate a rebalance's gas cost in USD before it starts: the chain's
 * `estimatedRebalanceGasUnits` in chains.json, at the network's current
 * gas price and the native token's current price.
 */
async function estimateGasCostUsd(provider) {
  try {
    const f = await provider.getFeeData();
    const units = BigInt(config.CHAIN.estimatedRebalanceGasUnits);
    const c = (f.gasPrice ?? 0n) * units;
    const p = await fetchTokenPriceUsd(config.CHAIN.nativeWrappedToken);
    return (Number(c) / 1e18) * p;
  } catch {
    return 0;
  }
}

/**
 * Compute actual gas cost in USD from total PLS spent (in wei), at the
 * native token's current price: right for gas being spent now, which is
 * every live rebalance, compound and cancel.
 *
 * @param {bigint|number} gasCostWei  Native token spent, in wei.
 * @returns {Promise<number>} USD cost, or 0 when no price could be had.
 */
async function actualGasCostUsd(gasCostWei) {
  try {
    const p = await fetchTokenPriceUsd(config.CHAIN.nativeWrappedToken);
    return (Number(gasCostWei) / 1e18) * p;
  } catch {
    return 0;
  }
}

/**
 * The gas a closed period spent, in USD at the native token's price on
 * the day it was spent, so a charge from months ago is valued at what it
 * cost rather than at today's market.
 *
 * Null when that day's price cannot be read. The Per-Day table then
 * shows a dash for the period's gas, and for the Profit and Net P&L that
 * subtract it, rather than a figure at today's price.
 *
 * @param {bigint|number} gasCostWei  Native token spent, in wei.
 * @param {object} when               When the gas was spent.
 * @param {number} when.timestamp     Unix seconds of the charge.
 * @param {number} [when.blockNumber] Block of the charge, for Moralis.
 * @param {boolean} [when.refresh]    Read past the price cache and
 *   replace what it holds, rather than trusting a cached day.
 * @returns {Promise<number|null>} USD cost, or null when the day's price
 *   could not be read.
 */
async function pastGasCostUsd(gasCostWei, when) {
  let price = 0;
  try {
    price = await fetchHistoricalTokenPriceUsd(
      config.CHAIN.nativeWrappedToken,
      {
        timestamp: when.timestamp,
        blockNumber: when.blockNumber,
        refresh: when.refresh === true,
      },
    );
  } catch (err) {
    log.warn(
      "[bot] gas: native price for ts=%s: %s",
      when.timestamp,
      err.message,
    );
  }
  if (price > 0) return (Number(gasCostWei) / 1e18) * price;
  log.warn(
    "[bot] gas: no native price for ts=%s — its Per-Day gas shows a dash",
    when.timestamp,
  );
  return null;
}

/** Fetch token prices, applying per-position overrides when fetcher returns 0. */
async function _fetchWithOverrides(position, deps) {
  const fetched = await fetchTokenPrices(position.token0, position.token1);
  return applyPriceOverrides(fetched, deps._getConfig);
}

/** Fetch P&L snapshot and publish position stats to the dashboard. */
async function updatePnlAndStats(deps, poolState, ethersLib) {
  const { provider, position, updateBotState } = deps;
  const lp = rangeMath.tickToPrice(
    position.tickLower,
    poolState.decimals0,
    poolState.decimals1,
  );
  const up = rangeMath.tickToPrice(
    position.tickUpper,
    poolState.decimals0,
    poolState.decimals1,
  );
  const ratio = rangeMath.compositionRatio(poolState.price, lp, up);
  const pnlTracker = deps._pnlTracker;
  let pnlSnapshot = null;
  if (pnlTracker) {
    try {
      const { price0, price1 } = await _fetchWithOverrides(position, deps);
      ensureLiveEpoch(pnlTracker, deps._botState, {
        currentValue: positionValueUsd(position, poolState, price0, price1),
        entryPrice: poolState.price,
        lowerPrice: lp,
        upperPrice: up,
        price0,
        price1,
      });
      const fees = await readUnclaimedFees(
        provider,
        ethersLib,
        position.tokenId,
        deps.signer,
      );
      const fee0 = toFloat(fees.tokensOwed0, poolState.decimals0);
      const fee1 = toFloat(fees.tokensOwed1, poolState.decimals1);
      const feesUsd = fee0 * price0 + fee1 * price1;
      if (config.VERBOSE)
        log.info(
          "[bot] fees: owed0=%s owed1=%s dec0=%d dec1=%d p0=%s p1=%s usd=%s",
          String(fees.tokensOwed0),
          String(fees.tokensOwed1),
          poolState.decimals0,
          poolState.decimals1,
          price0,
          price1,
          feesUsd.toFixed(6),
        );
      deps._lastUnclaimedFeesUsd = feesUsd;
      /*- The token amounts behind that figure, kept alongside it so the
       *  compound decision can re-value the same fees at fresh prices
       *  without re-reading the position from chain. The USD above is
       *  computed with whatever prices this poll had, which the idle
       *  pause can answer from cache of any age — fine for display,
       *  not for deciding whether to spend gas. */
      deps._lastUnclaimedFee0 = fee0;
      deps._lastUnclaimedFee1 = fee1;
      deps._lastPrice0 = price0;
      deps._lastPrice1 = price1;
      const ledger = await ledgerFigures(
        deps,
        ethersLib,
        provider,
        position,
        poolState,
        price0,
        price1,
      );
      const nftCompoundedUsd = nftCoinsToUsd(
        deps._botState?.nftCompoundedAmountsByTokenId,
        position.tokenId,
        price0,
        price1,
      );
      pnlTracker.updateLiveEpoch({
        currentPrice: poolState.price,
        feesAccrued: feesUsd,
        /*- The coins this NFT compounded, priced at this poll — filled by
         *  applyCurrentNftFigures (bot-pnl-current-nft.js).  Absent on the
         *  first poll after a rebalance mints a new tokenId, which reads
         *  as 0 until that scan lands — the same figure the Current panel
         *  shows. */
        compoundedAccrued: nftCompoundedUsd,
      });
      pnlSnapshot = pnlTracker.snapshot(
        poolState.price,
        deps._botState?.failedMoveGas ?? [],
      );
      await overridePnlWithRealValues(
        pnlSnapshot,
        deps,
        position,
        poolState,
        price0,
        price1,
        feesUsd,
        ledger,
      );
      /*-
       *  Per-NFT Current panel figures (currentGasUsd, override of
       *  currentCompoundedUsd from cache).  Injected via deps so the
       *  compounder/ethers require chain only loads when bot-cycle wires
       *  it up — keeps bot-hodl-scan tests' partial ethers stub working.
       */
      if (deps._applyCurrentNftFigures) {
        try {
          await deps._applyCurrentNftFigures(
            pnlSnapshot,
            deps,
            position,
            poolState,
          );
        } catch (err) {
          log.warn(
            "[bot] applyCurrentNftFigures hook error: %s",
            err.message || err,
          );
        }
      }
    } catch (err) {
      log.warn("[bot] P&L update error:", err.message);
    }
  }
  if (updateBotState) {
    const amounts = rangeMath.positionAmounts(
      position.liquidity,
      poolState.tick,
      position.tickLower,
      position.tickUpper,
      poolState.decimals0,
      poolState.decimals1,
    );
    const posStats = {
      compositionRatio: ratio,
      balance0: amounts.amount0.toFixed(6),
      balance1: amounts.amount1.toFixed(6),
    };
    await addPoolShare(
      posStats,
      amounts,
      position,
      poolState,
      ethersLib,
      provider,
    );
    updateBotState({
      poolState: {
        price: poolState.price,
        tick: poolState.tick,
        decimals0: poolState.decimals0,
        decimals1: poolState.decimals1,
        poolAddress: poolState.poolAddress,
        tickSpacing: poolState.tickSpacing,
      },
      positionStats: posStats,
      ...(pnlSnapshot ? { pnlSnapshot } : {}),
    });
  }
  /*- Balanced-band Telegram notifier (opt-in via the "Position Balanced"
   *  Telegram event).  No-op when the toggle is off, so no price-source
   *  load.  When on, the notifier throttles its own fresh-price probe
   *  via `pricePauseExceptionPollWindowMultiple` (default 10 → every
   *  10× the bot poll interval).  Errors are swallowed so a notifier
   *  bug can never break the poll cycle. */
  if (deps._botState) {
    try {
      await maybeNotifyBalanced({
        position,
        poolState,
        botState: deps._botState,
        snap: pnlSnapshot,
        checkIntervalSec: config.CHECK_INTERVAL_SEC,
        multiplier: _resolveBalancedMultiplier(deps),
      });
    } catch (err) {
      log.warn("[balanced-notifier] hook error: %s", err.message || err);
    }
  }
  return pnlSnapshot;
}

module.exports = {
  toFloat,
  positionValueUsd,
  fetchTokenPrices,
  readUnclaimedFees,
  addPoolShare,
  ledgerFigures,
  overridePnlWithRealValues,
  estimateGasCostUsd,
  actualGasCostUsd,
  pastGasCostUsd,
  updatePnlAndStats,
  _maxAmount,
  _totalLifetimeDeposit,
};

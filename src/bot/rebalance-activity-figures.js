"use strict";

/**
 * @file src/bot/rebalance-activity-figures.js
 * @module rebalance-activity-figures
 * @description
 * The figures a Rebalance entry in the Activity Log keeps on its event
 * record: the pool's two coins before the rebalance's swaps and after
 * them (`beforeRebalance`, `afterRebalance`), and the impermanent loss or
 * gain those swaps left, as a percent of the position, at the moment the
 * rebalance happened (`historical`). The dashboard shows that stored
 * percent as Historical, and works out Current from the same coins at
 * today's prices (`rebalanceIlPct`, src/lib/coin-value.js).
 *
 * **What the coins are.** A rebalance mints with the wallet's whole
 * balance of the pool's two coins, so it reads that balance three times
 * as it goes: before the drain, after it, and just before the mint
 * (`walletReadings`, src/bot/rebalancer-execute.js). The balance after the
 * drain is everything the rebalance had to work with, and the balance
 * before the mint is the same coins once the swaps are done. A deposit
 * the owner made since the last rebalance sits in both, though it was
 * never part of the position, so it is set aside: `beforeRebalance` is
 * the after-drain balance less the deposit, and `afterRebalance` is the
 * before-mint balance less the deposit's share of it. The swaps can trade
 * the deposit's coins along with the rest, and the two cannot be told
 * apart afterwards; taking the deposit out as its share of the value,
 * rather than as the coins it arrived as, never leaves a negative coin,
 * and leaves the deposit carrying its share of the swaps' cost. The
 * percent at the rebalance's own prices therefore does not depend on the
 * deposit at all, which is why the bot can store it the moment the
 * rebalance succeeds (`historicalAtCreation`).
 *
 * **Where the deposit comes from.** The Lifetime accounting already
 * counts deposits: for each mint, the coins that came into the wallet
 * from outside since the mint before it, kept in the epoch cache as
 * `lifetimeHodlAmounts.deposits` (src/bot/lifetime-hodl.js). A rebalance's
 * are the deposits entered after the old NFT's mint and up to the new
 * NFT's, each at its own block and naming its transaction: the deposit
 * count's, recorded as they arrived (src/bot/deposit-count.js), and the
 * Lifetime scan's, for whatever arrived after the count's last read. A
 * deposit of a coin another managed position also holds counts for the
 * rebalance only as far as it was still waiting in the wallet at the
 * mint, whichever position listed it: one may have gone into the other
 * position's NFT first (src/bot/deposit-attribution.js). A
 * list an earlier version saved holds the scan's part instead as one
 * entry at the mint's block, tagged `fresh`, or untagged from before
 * entries carried a kind. They
 * are capped, coin by coin, at what the wallet held before the drain,
 * because a deposit a compound has since swept into the position is no
 * longer in the wallet; it came out with the old NFT's coins and belongs
 * to the rebalance. The accounting counts a mint's deposits in the scan
 * that follows the rebalance, so the four coin figures are finished then.
 *
 * **A rebalance that found its NFT already empty.** An earlier attempt
 * drained the NFT and stopped before its mint, or the owner closed the
 * position, and the rebalance that later goes through drains nothing.
 * The wallet it read as it began already holds whatever the earlier
 * attempt's swaps made of the coins, so figures from that reading alone
 * leave those swaps out. As soon as it has minted, the rebalance searches
 * back for the drain and reads the wallet around it
 * (src/bot/earlier-drain.js): its readings then hold `beforeDrain` and
 * `afterDrain` as of that drain, the wallet as it began as `atStart`, and
 * the drain's block as `drainBlock`. The drain's readings are used only
 * when the coins the rebalance began with are the coins that drain left,
 * swapped or not (`settledReadings`): no deposit arrived after the
 * drain, no other running position that holds one of the two coins
 * rebalanced or compounded after it, and the wallet as it began holds
 * what the drain left, or less of one coin and more of the other.
 * Otherwise `atStart` serves as both drain readings, and the figures
 * cover that rebalance's own swaps alone, as they do when no drain was
 * found. Deposits are final only after the scan that follows, so the
 * pass settles this and stores the Historical figure then; until it
 * does, the figure is unknown (`historicalAtCreation`).
 *
 * **Finishing an entry.** A Rebalance event waiting for its figures
 * carries `figuresDue: true`: one the bot made, from the moment it
 * succeeds, and one the event scanner read fresh from the chain, after a
 * Reload or on a position's first scan (src/bot/event-scanner.js). After the
 * Lifetime scan, `finishRebalanceFigures` works each one out:
 *
 * - its wallet readings come from the event itself, else from this
 *   install's rebalance log, else from the chain, read as of the blocks
 *   around the drain and the mint. The drain is found among the NFT
 *   events the pass has already read, by the shared rule
 *   (`drainBefore`, src/bot/nft-move-rules.js);
 * - its prices come from the rebalance log, with the operator's price
 *   overrides applied as when the figure was first stored, else from
 *   the historical-price lookup at the new NFT's mint block, which the
 *   epoch rebuild has usually already cached;
 * - its deposit comes from the Lifetime accounting, as above.
 *
 * An event stays due while the deposits do not yet cover its mint, or
 * while it needs the chain and the pass read no NFT events. A price that
 * does not come back, a wallet reading that fails, or a drain that
 * cannot be found finishes the entry with those figures null, which the
 * dashboard shows as dashes, rather than asking again on every pass.
 * Reload Current Position reads every event again, so each is due once
 * more, and a Historical figure stored as a dash, on the event or in the
 * rebalance log, counts as missing: its prices are asked for again, and
 * a lookup that again answers nothing leaves the dash.
 */

const {
  coinsToUsd,
  coinsFromUnits,
  rebalanceIlPct,
  shareOfValuePct,
  isPositiveNumber,
  isCoinPair,
} = require("../lib/coin-value");
const { drainBefore, sameHex } = require("./nft-move-rules");
const { applyPriceOverrides, pricesOrZero } = require("./price-overrides");
const { isPlainObject } = require("../lib/plain-object");
const {
  isCountedEntry,
  countedCoinsAfter,
  nftMintBlock,
} = require("./counted-deposits");
const { mintBlocksByTokenId } = require("./nft-mint-blocks");

/**
 * Whether a rebalance's figures may run from a drain an earlier attempt
 * made: whether its readings hold the wallet as it began (`atStart`,
 * which only a rebalance that found its NFT already empty keeps) and the
 * block of the drain that was found for it (`drainBlock`,
 * src/bot/earlier-drain.js). The scan pass settles it (`settledReadings`).
 *
 * @param {object|null|undefined} readings  A rebalance's wallet readings.
 * @returns {boolean}
 */
function mayRunFromDrain(readings) {
  return (
    isPlainObject(readings) &&
    isCoinPair(readings.atStart) &&
    Number.isInteger(readings.drainBlock)
  );
}

/**
 * The impermanent loss or gain a rebalance's swaps left, from the
 * wallet's balance after the drain to its balance before the mint, at
 * one set of prices.
 *
 * @param {object|null|undefined} readings  The rebalance's readings.
 * @param {{price0: number, price1: number}|null} prices
 * @returns {{impermanentLossGainPct: number|null}}
 */
function _swapsFigure(readings, prices) {
  return {
    impermanentLossGainPct: rebalanceIlPct(
      readings?.afterDrain,
      readings?.beforeMint,
      prices?.price0,
      prices?.price1,
    ),
  };
}

/**
 * The Historical figure a rebalance stores the moment it succeeds: the
 * impermanent loss or gain its swaps left, from the wallet's balance
 * after the drain to its balance before the mint, at the rebalance's own
 * prices. The deposit set aside later does not change it (see the file
 * header), so it is final from the start.
 *
 * A rebalance whose figures may run from an earlier drain stores none:
 * which readings its figures use is settled by the scan pass that
 * follows, and that pass stores the figure.
 *
 * @param {object|null|undefined} walletReadings  From the rebalance.
 * @param {{price0: number, price1: number}} prices  The rebalance's
 *   prices, the operator's overrides applied.
 * @returns {{impermanentLossGainPct: number|null}}
 */
function historicalAtCreation(walletReadings, prices) {
  if (mayRunFromDrain(walletReadings)) return { impermanentLossGainPct: null };
  return _swapsFigure(walletReadings, prices);
}

/**
 * The fields a successful rebalance carries into its records the moment
 * it succeeds: its Historical figure, priced as the panels price the
 * position (the prices fetched right after the mint, with the operator's
 * overrides applied), and the marker that leaves its four coin figures
 * for the scan that follows to finish. Never throws, since the caller
 * writes the rebalance log next.
 *
 * @param {object} result  The rebalance result, with `walletReadings`
 *   and the `token0UsdPrice`/`token1UsdPrice` it was enriched with.
 * @param {Function} [getConfig]  The position's settings, for the
 *   price overrides.
 * @returns {{historical: {impermanentLossGainPct: number|null},
 *   figuresDue: true}}
 */
function figuresAtCreation(result, getConfig) {
  const fetched = {
    price0: result?.token0UsdPrice,
    price1: result?.token1UsdPrice,
  };
  const prices = applyPriceOverrides(pricesOrZero(fetched), getConfig);
  return {
    historical: historicalAtCreation(result?.walletReadings, prices),
    figuresDue: true,
  };
}

/**
 * The Activity Log fields a rebalance result hands on to its event
 * record: its wallet readings, its Historical figure, and the marker
 * that its coin figures are still to be finished. The bot's own event
 * list and the pool's event cache both build their record of a new
 * rebalance with these, so the two agree. Empty for a result that
 * carries none.
 *
 * @param {object} result  A rebalance result, as `figuresAtCreation`
 *   left it.
 * @returns {object}  The fields to spread into the event record.
 */
function activityFieldsOf(result) {
  if (result?.figuresDue !== true) return {};
  return {
    walletReadings: result.walletReadings ?? null,
    historical: result.historical ?? null,
    figuresDue: true,
  };
}

/**
 * The deposit the Lifetime accounting counted for a mint, in whole coins,
 * or null when that accounting has not reached the mint yet: the entries
 * naming their transaction after the old NFT's mint, up to this one, the
 * deposit count's and the Lifetime scan's alike, and, in a list an
 * earlier version saved, the entry it summed at this mint's block.
 *
 * @param {object|null|undefined} lifetimeHodl  The epoch cache's
 *   `lifetimeHodlAmounts`: `deposits` (each `{raw0, raw1, block, kind}`,
 *   with `txHash` for a deposit entered on its own, and for an addition
 *   another wallet paid for, which never reached the wallet and is left
 *   out here) and `lastBlock`, the latest mint its deposits cover.
 * @param {number} mintBlock  The rebalance's mint block.
 * @param {number} decimals0  Token0's decimals.
 * @param {number} decimals1  Token1's decimals.
 * @param {number} [priorMintBlock]  The old NFT's mint block. The
 *   entries before it were swept into an earlier mint.
 * @param {{amount0: number, amount1: number}|null} [taken]  The deposits
 *   this rebalance took, as the running positions' deposits and moves
 *   show them (`depositTakenAt`, src/bot/deposit-attribution-inputs.js),
 *   in place of the entries this position lists between the two mints: a
 *   deposit of a coin another position holds may have gone into that
 *   position's NFT first, or been listed only by it.
 * @returns {{amount0: number, amount1: number}|null}  Zero coins when the
 *   mint took in no deposit.
 */
function cachedDepositFor(
  lifetimeHodl,
  mintBlock,
  decimals0,
  decimals1,
  priorMintBlock = 0,
  taken = null,
) {
  if (!isPlainObject(lifetimeHodl)) return null;
  const covered = lifetimeHodl.lastBlock;
  if (typeof covered !== "number" || covered < mintBlock) return null;
  const all = Array.isArray(lifetimeHodl.deposits) ? lifetimeHodl.deposits : [];
  const atMint = all.filter(
    (d) => isPlainObject(d) && !isCountedEntry(d) && d.block === mintBlock,
  );
  /*-
   *  Only a list an earlier version saved holds such an entry. One
   *  counted before entries carried a kind has none; the first one
   *  counted for a block is the mint's own, since the deposits added to
   *  an NFT later are counted after it.
   */
  const fresh =
    atMint.find((d) => d.kind === "fresh") ??
    atMint.find((d) => d.kind === undefined);
  const zero = { amount0: 0, amount1: 0 };
  const lump =
    fresh === undefined
      ? zero
      : (coinsFromUnits(fresh.raw0, fresh.raw1, decimals0, decimals1) ?? zero);
  const counted = isCoinPair(taken)
    ? taken
    : countedCoinsAfter(
        lifetimeHodl,
        null,
        priorMintBlock,
        decimals0,
        decimals1,
        mintBlock,
      );
  return {
    amount0: lump.amount0 + counted.amount0,
    amount1: lump.amount1 + counted.amount1,
  };
}

/**
 * The figures this install's rebalance log holds, by new NFT, for one
 * chain, position manager and wallet. Entries for another scope, entries
 * the test suite wrote (another wallet), and anything that is not an
 * entry are skipped, so a damaged log costs only its damaged entries.
 *
 * Each also says what started the rebalance (`trigger`), which a rebuild
 * of the event list from the chain cannot know: the finished record takes
 * it back, so its Activity Log entry names it again.
 *
 * @param {Array} entries  The log, as `readLog` returns it.
 * @param {{chain: string, contract: string, wallet: string}} scope
 * @returns {Map<string, {walletReadings: object|null,
 *   historical: object|null, prices: {price0: number, price1: number},
 *   trigger: string|null}>}
 */
function loggedRebalanceFigures(entries, scope) {
  const out = new Map();
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    if (!isPlainObject(e) || e.chain !== scope.chain) continue;
    if (
      !sameHex(e.contract, scope.contract) ||
      !sameHex(e.wallet, scope.wallet)
    )
      continue;
    if (e.newTokenId === undefined || e.newTokenId === null) continue;
    out.set(String(e.newTokenId), {
      walletReadings: isPlainObject(e.walletReadings) ? e.walletReadings : null,
      historical: isPlainObject(e.historical) ? e.historical : null,
      prices: { price0: e.token0UsdPrice, price1: e.token1UsdPrice },
      trigger: typeof e.trigger === "string" ? e.trigger : null,
    });
  }
  return out;
}

/**
 * The four coin figures, from the wallet readings, the deposit and the
 * rebalance's prices.
 *
 * @param {object} readings  `beforeDrain`, `afterDrain`, `beforeMint`.
 * @param {{amount0: number, amount1: number}} deposit  The Lifetime
 *   accounting's deposit at this mint.
 * @param {{price0: number, price1: number}|null} prices
 * @returns {{beforeRebalance: object, afterRebalance: object}|null}  Null
 *   when a reading is missing, or when a deposit must be set aside and
 *   the prices to value its share are missing.
 */
function fourNumbers(readings, deposit, prices) {
  const { beforeDrain, afterDrain, beforeMint } = readings ?? {};
  const read = [beforeDrain, afterDrain, beforeMint];
  if (!read.every(isCoinPair)) return null;
  const set0 = Math.min(deposit.amount0, beforeDrain.amount0);
  const set1 = Math.min(deposit.amount1, beforeDrain.amount1);
  const before = {
    amount0: Math.max(0, afterDrain.amount0 - set0),
    amount1: Math.max(0, afterDrain.amount1 - set1),
  };
  if (set0 <= 0 && set1 <= 0)
    return { beforeRebalance: before, afterRebalance: { ...beforeMint } };
  /*-
   *  The rebalance's share of everything after the drain, by value: the
   *  rest is the deposit's, and so is the same share of each coin after
   *  the swaps.
   */
  const whole = coinsToUsd(afterDrain, prices?.price0, prices?.price1);
  const sharePct = shareOfValuePct(
    before,
    prices?.price0,
    prices?.price1,
    whole,
  );
  if (sharePct === null) return null;
  const share = sharePct / 100;
  return {
    beforeRebalance: before,
    afterRebalance: {
      amount0: beforeMint.amount0 * share,
      amount1: beforeMint.amount1 * share,
    },
  };
}

/**
 * The wallet readings of a rebalance rebuilt from the chain: the
 * wallet's balance at the end of the block before its drain, at the end
 * of the drain's block, and at the end of the block before its mint.
 * LP Ranger waits for each transaction of a rebalance to be mined before
 * sending the next, so those blocks fall between its steps.
 *
 * @returns {Promise<{due: boolean, readings?: object|null}>}  `due` when
 *   the pass read no NFT events to find the drain in.
 */
async function _chainReadings(ev, ctx) {
  const nftEvents = await ctx.readNftEvents();
  const old = nftEvents?.get(String(ev.oldTokenId));
  if (old === undefined || old === null) return { due: true };
  const drain = drainBefore(old.dlEvents, ev.blockNumber);
  if (drain === null) return { due: false, readings: null };
  try {
    const [beforeDrain, afterDrain, beforeMint] = await Promise.all([
      ctx.readBalances(drain.blockNumber - 1),
      ctx.readBalances(drain.blockNumber),
      ctx.readBalances(ev.blockNumber - 1),
    ]);
    return { due: false, readings: { beforeDrain, afterDrain, beforeMint } };
  } catch (err) {
    ctx.onReadFailure?.(ev, err);
    return { due: false, readings: null };
  }
}

/**
 * The rebalance's prices: the ones its log entry recorded, with the
 * operator's overrides applied as when its Historical figure was first
 * stored, else the historical price at its mint block.
 */
async function _pricesFor(ev, logged, ctx) {
  if (logged !== undefined) {
    const used = applyPriceOverrides(
      pricesOrZero(logged.prices),
      ctx.getConfig,
    );
    if (isPositiveNumber(used.price0) && isPositiveNumber(used.price1))
      return used;
  }
  return ctx.historicalPrices(ev);
}

/**
 * An event record with finished figures put in and its due marker taken
 * away. The bot's own event list and the pool's event cache each keep a
 * record of every rebalance, so both take a finished entry's figures
 * through this.
 *
 * @param {object} entry  The record to finish.
 * @param {object} figures  `walletReadings`, `beforeRebalance`,
 *   `afterRebalance` and `historical`, each null when unknown; and
 *   `trigger`, what started the rebalance, put in when it is known.
 * @returns {object}  A new record; `entry` is left as it was.
 */
function withFinishedFigures(entry, figures) {
  const merged = {
    ...entry,
    walletReadings: figures.walletReadings ?? null,
    beforeRebalance: figures.beforeRebalance ?? null,
    afterRebalance: figures.afterRebalance ?? null,
    historical: figures.historical ?? null,
  };
  if (typeof figures.trigger === "string") merged.trigger = figures.trigger;
  delete merged.figuresDue;
  return merged;
}

/**
 * Whether a deposit has to be set aside from these readings: whether any
 * of it was still in the wallet before the drain.
 */
function _setsAside(readings, deposit) {
  const bd = readings?.beforeDrain;
  if (!isCoinPair(bd)) return false;
  return (
    Math.min(deposit.amount0, bd.amount0) > 0 ||
    Math.min(deposit.amount1, bd.amount1) > 0
  );
}

/**
 * What started a rebalance: as its own record says, else as this
 * install's log does, for an event a rebuild read from the chain.
 * @returns {string|null|undefined}
 */
function _triggerOf(ev, logged) {
  return ev.trigger ?? logged?.trigger;
}

/**
 * The old NFT's mint block: the chain's record of it, else the latest
 * mint the chain records before this rebalance's, else none. The
 * deposit count records a deposit after the mint of the NFT held when
 * it counts, so a later block bounds the rebalance's deposits.
 */
function _priorMintOf(ev, chainEvents) {
  const named = nftMintBlock(ev.oldTokenId, chainEvents);
  if (named !== null) return named;
  let latest = 0;
  for (const block of mintBlocksByTokenId(chainEvents).values())
    if (block < ev.blockNumber && block > latest) latest = block;
  return latest;
}

/**
 * The deposits a rebalance took, as the caller's view of the running
 * positions shows them, or null when it has none (`cachedDepositFor`).
 */
function _depositTaken(ctx, ev) {
  return typeof ctx.depositTakenAt === "function"
    ? ctx.depositTakenAt(ev.blockNumber)
    : null;
}

/**
 * A stored Historical figure, or null when what is stored is a dash: a
 * price was missing when it was worked out, so it is worked out again.
 */
function _withFigure(historical) {
  return Number.isFinite(historical?.impermanentLossGainPct)
    ? historical
    : null;
}

/**
 * Whether the wallet's two coins changed, between an earlier drain and
 * the rebalance that later found the NFT empty, only the way swaps
 * change them: not at all, or less of one coin and more of the other.
 *
 * Both coins lower, both higher, or one alone moved, is something else:
 * coins sent out or in. The drain then does not describe what the
 * rebalance began with. The shape alone cannot tell a swap from another
 * position's move of a coin both hold, which can also leave less of one
 * coin and more of the other; `settledReadings` asks that of the
 * positions' own records.
 *
 * @param {{amount0: number, amount1: number}} afterDrain  The wallet at
 *   the end of the drain's block.
 * @param {{amount0: number, amount1: number}} atStart  The wallet as the
 *   rebalance began.
 * @returns {boolean}
 */
function _onlySwapsBetween(afterDrain, atStart) {
  const moved0 = atStart.amount0 - afterDrain.amount0;
  const moved1 = atStart.amount1 - afterDrain.amount1;
  if (moved0 === 0 && moved1 === 0) return true;
  return (moved0 < 0 && moved1 > 0) || (moved0 > 0 && moved1 < 0);
}

/**
 * The readings a rebalance that found its NFT already empty is finished
 * from: the wallet around the earlier drain, or the wallet as the
 * rebalance began.
 *
 * Its readings hold both (`mayRunFromDrain`). The drain's two stand only
 * when the coins the rebalance began with are the coins that drain left,
 * swapped or not:
 *
 * - no deposit arrived after the drain. One that did is in the wallet
 *   before the mint and was never in the wallet around the drain, where
 *   the deposit set aside is capped, so it would read as a gain;
 * - no other running position that holds one of the two coins rebalanced
 *   or compounded after the drain. A rebalance mints with the wallet's
 *   whole balance of its two coins, so it takes what this position's
 *   drain left of a coin both hold, and the drain would then be
 *   measured against coins that went into another position;
 * - the wallet as the rebalance began holds what the drain left, or less
 *   of one coin and more of the other (`_onlySwapsBetween`). This is what
 *   keeps a position closed long ago, whose coins have since left the
 *   wallet, from being measured against that old drain.
 *
 * Otherwise the wallet as the rebalance began serves as both drain
 * readings, so the figures cover that rebalance's own swaps alone, and
 * the drain's block is dropped from the readings.
 *
 * @param {object} readings  `beforeDrain`, `afterDrain`, `atStart`,
 *   `beforeMint` and `drainBlock`.
 * @param {{amount0: number, amount1: number}} depositsSince  The deposits
 *   counted after the drain's block and up to the mint.
 * @param {boolean} anotherMoved  Whether another running position that
 *   holds one of the two coins rebalanced or compounded after the
 *   drain's block and up to the mint.
 * @returns {{readings: object, why: string|null}}  The readings to finish
 *   from, and why they are not the drain's, or null when they are.
 */
function settledReadings(readings, depositsSince, anotherMoved) {
  let why = null;
  if (depositsSince.amount0 > 0 || depositsSince.amount1 > 0)
    why = "a deposit arrived after the drain";
  else if (anotherMoved === true)
    why =
      "another position that holds one of the two coins rebalanced or compounded after the drain";
  else if (
    !isCoinPair(readings.afterDrain) ||
    !isCoinPair(readings.beforeDrain) ||
    !_onlySwapsBetween(readings.afterDrain, readings.atStart)
  )
    why = "more than swaps moved the wallet's two coins after the drain";
  if (why === null) return { readings, why };
  return {
    readings: {
      beforeDrain: readings.atStart,
      afterDrain: readings.atStart,
      atStart: readings.atStart,
      beforeMint: readings.beforeMint,
    },
    why,
  };
}

/**
 * Settle the readings of an event whose rebalance found its NFT already
 * empty, and tell the pass which were kept.
 * @returns {object}  The readings to finish the event from.
 */
function _settle(readings, ev, ctx) {
  const depositsSince = countedCoinsAfter(
    ctx.lifetimeHodl,
    null,
    readings.drainBlock,
    ctx.decimals0,
    ctx.decimals1,
    ev.blockNumber,
  );
  const anotherMoved =
    ctx.anotherPositionMoved?.(readings.drainBlock, ev.blockNumber) === true;
  const settled = settledReadings(readings, depositsSince, anotherMoved);
  ctx.onDrainSettled?.(ev, readings.drainBlock, settled.why);
  return settled.readings;
}

/**
 * Work out one due event's figures, or answer null to leave it due.
 * Prices are asked for only when they are needed: to value a deposit's
 * share, or for an entry with no stored Historical figure.
 * @returns {Promise<object|null>}  The finished event record.
 */
async function _finishOne(ev, ctx) {
  const deposit = cachedDepositFor(
    ctx.lifetimeHodl,
    ev.blockNumber,
    ctx.decimals0,
    ctx.decimals1,
    _priorMintOf(ev, ctx.chainEvents),
    _depositTaken(ctx, ev),
  );
  if (deposit === null) return null;
  const logged = ctx.logged.get(String(ev.newTokenId));
  let readings = ev.walletReadings ?? logged?.walletReadings ?? null;
  if (readings === null) {
    const read = await _chainReadings(ev, ctx);
    if (read.due) return null;
    readings = read.readings;
  } else if (mayRunFromDrain(readings)) {
    readings = _settle(readings, ev, ctx);
  }
  const stored =
    _withFigure(ev.historical) ?? _withFigure(logged?.historical) ?? null;
  const needPrices = stored === null || _setsAside(readings, deposit);
  const prices = needPrices ? await _pricesFor(ev, logged, ctx) : null;
  const four =
    readings === null ? null : fourNumbers(readings, deposit, prices);
  const historical = stored ?? _swapsFigure(readings, prices);
  return withFinishedFigures(ev, {
    walletReadings: readings,
    beforeRebalance: four === null ? null : four.beforeRebalance,
    afterRebalance: four === null ? null : four.afterRebalance,
    historical,
    trigger: _triggerOf(ev, logged),
  });
}

/**
 * Finish the Rebalance events still waiting for their figures.
 *
 * @param {object[]} events  The position's rebalance events.
 * @param {object} ctx
 * @param {number} ctx.decimals0  Token0's decimals.
 * @param {number} ctx.decimals1  Token1's decimals.
 * @param {object|null} ctx.lifetimeHodl  The epoch cache's
 *   `lifetimeHodlAmounts` for the pool.
 * @param {object[]} [ctx.chainEvents]  The whole chain's rebalance
 *   events, which name each old NFT's mint.
 * @param {Map} ctx.logged  From `loggedRebalanceFigures`.
 * @param {() => Promise<Map|null>} ctx.readNftEvents  The pass's NFT
 *   events by tokenId, or null when the pass read none.
 * @param {(block: number) => Promise<{amount0: number, amount1: number}>}
 *   ctx.readBalances  The wallet's two coins at the end of a block.
 * @param {(ev: object) => Promise<{price0: number, price1: number}>}
 *   ctx.historicalPrices  The two coins' prices at an event's mint.
 * @param {Function} [ctx.getConfig]  The position's settings, for the
 *   price overrides.
 * @param {(block: number) => ({amount0: number, amount1: number}|null)}
 *   [ctx.depositTakenAt]  The deposits the rebalance minting at a block
 *   took, where the running positions' deposits show them
 *   (`cachedDepositFor`).
 * @param {Function} [ctx.onReadFailure]  Told of each failed reading.
 * @param {Function} [ctx.onFinishFailure]  Told of each event a failure
 *   left due, such as a price lookup that threw.
 * @param {(afterBlock: number, throughBlock: number) => boolean}
 *   [ctx.anotherPositionMoved]  Whether another running position that
 *   holds one of the two coins rebalanced or compounded in those blocks
 *   (`anotherHolderMovedIn`, src/bot/deposit-attribution-inputs.js).
 * @param {(ev: object, drainBlock: number, why: string|null) => void}
 *   [ctx.onDrainSettled]  Told, for each event whose rebalance found its
 *   NFT already empty and whose drain was found, which readings it is
 *   finished from: `why` is null when they are the drain's, else why
 *   they are not (`settledReadings`).
 * @returns {Promise<Map<string, object>>}  Finished records by
 *   transaction hash; an event left out stays due.
 */
async function finishRebalanceFigures(events, ctx) {
  const finished = new Map();
  for (const ev of Array.isArray(events) ? events : []) {
    if (!isPlainObject(ev) || ev.figuresDue !== true) continue;
    /*-
     *  Each event on its own, so one whose working out throws stays due
     *  for the next pass without holding back the others.
     */
    try {
      const done = await _finishOne(ev, ctx);
      if (done !== null) finished.set(ev.txHash, done);
    } catch (err) {
      ctx.onFinishFailure?.(ev, err);
    }
  }
  return finished;
}

/**
 * Whether a scan pass may need the chain's NFT events for these Rebalance
 * events' figures: whether one is waiting for its figures with no wallet
 * readings of its own. Its readings may be in the rebalance log; if not,
 * its drain is found in the old NFT's events, and the wallet is read
 * around it (`_chainReadings`). A pass whose Lifetime figures are all
 * saved reads no NFT events, so without this answer an event left waiting
 * by a stop during an earlier pass would wait until a rebalance, Re-scan
 * Prices or Reload Current Position made a pass read them.
 *
 * @param {object[]} events  The position's rebalance events.
 * @returns {boolean}
 */
function figuresNeedNftEvents(events) {
  if (!Array.isArray(events)) return false;
  return events.some(
    (e) =>
      isPlainObject(e) &&
      e.figuresDue === true &&
      !isPlainObject(e.walletReadings),
  );
}

module.exports = {
  mayRunFromDrain,
  settledReadings,
  historicalAtCreation,
  figuresAtCreation,
  activityFieldsOf,
  withFinishedFigures,
  cachedDepositFor,
  loggedRebalanceFigures,
  fourNumbers,
  finishRebalanceFigures,
  figuresNeedNftEvents,
};

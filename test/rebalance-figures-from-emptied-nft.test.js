"use strict";

/**
 * @file test/rebalance-figures-from-emptied-nft.test.js
 * @description The Activity Log figures of a rebalance that found its NFT
 *   already empty (src/bot/rebalance-activity-figures.js).
 *
 *   An earlier attempt drained the NFT, swapped, and stopped before its
 *   mint. The rebalance that later goes through reads the wallet as it
 *   begins, which already holds what those swaps made of the coins. Its
 *   readings also carry the wallet around the earlier drain, found on the
 *   chain (src/bot/earlier-drain.js), and the scan pass uses those only
 *   when the coins it began with are the coins that drain left, swapped
 *   or not.
 *
 *   The case is made up, in the shape of one that happened. The position
 *   was out of range and held token0 only. The wallet held 500 and
 *   600,000 before the drain and 300,500 and 680,000 after it. The first
 *   attempt swapped 120,500 of token0 for 289,320,000 of token1 and
 *   stopped. The rebalance that minted began with 180,000 and
 *   290,000,000, swapped 22,000 more, and held 158,000 and 344,000,000
 *   before its mint. At $0.002 and $0.0000008:
 *
 *   - after the drain, $601.544; as the rebalance began, $592.00; before
 *     the mint, $591.20;
 *   - from the drain the swaps cost $10.344, which is -1.7497% of the
 *     position after; from the wallet as the rebalance began, $0.80,
 *     which is -0.1353%.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  mayRunFromDrain,
  settledReadings,
  historicalAtCreation,
  finishRebalanceFigures,
} = require("../src/bot/rebalance-activity-figures");

const BEFORE_DRAIN = Object.freeze({ amount0: 500, amount1: 600000 });
const AFTER_DRAIN = Object.freeze({ amount0: 300500, amount1: 680000 });
const AT_START = Object.freeze({ amount0: 180000, amount1: 290000000 });
const BEFORE_MINT = Object.freeze({ amount0: 158000, amount1: 344000000 });
const PRICES = Object.freeze({ price0: 0.002, price1: 0.0000008 });

const OLD_MINT = 5000;
const DRAIN = 9000;
const MINT = 9400;

const FROM_DRAIN_PCT = ((591.2 - 601.544) / 591.2) * 100;
const FROM_START_PCT = ((591.2 - 592) / 591.2) * 100;
const NO_DEPOSIT = Object.freeze({ amount0: 0, amount1: 0 });
const close = (a, b) => Math.abs(a - b) < 1e-9;

/** The readings such a rebalance records once its drain is found. */
const readings = (over = {}) => ({
  beforeDrain: BEFORE_DRAIN,
  afterDrain: AFTER_DRAIN,
  atStart: AT_START,
  beforeMint: BEFORE_MINT,
  drainBlock: DRAIN,
  ...over,
});

/** The readings it records when no drain was found: the wallet, twice. */
const NOT_FOUND = Object.freeze({
  beforeDrain: AT_START,
  afterDrain: AT_START,
  atStart: AT_START,
  beforeMint: BEFORE_MINT,
});

describe("readings that may run from an earlier drain", () => {
  it("are those holding the wallet as the rebalance began and the drain's block", () => {
    assert.equal(mayRunFromDrain(readings()), true);
    assert.equal(mayRunFromDrain(NOT_FOUND), false);
    // A rebalance that drained its NFT itself keeps neither.
    assert.equal(
      mayRunFromDrain({
        beforeDrain: BEFORE_DRAIN,
        afterDrain: AFTER_DRAIN,
        beforeMint: BEFORE_MINT,
      }),
      false,
    );
    assert.equal(mayRunFromDrain(null), false);
  });

  it("store no Historical figure at once: the scan pass settles them first", () => {
    const h = historicalAtCreation(readings(), PRICES);
    assert.deepEqual(h, { impermanentLossGainPct: null });
  });

  it("store it at once when no drain was found, from the wallet as it began", () => {
    const h = historicalAtCreation(NOT_FOUND, PRICES);
    assert.ok(close(h.impermanentLossGainPct, FROM_START_PCT), String(h));
  });
});

describe("settling which readings the figures run from", () => {
  /** The readings the rebalance's own swaps alone give. */
  const OWN_SWAPS = Object.freeze({
    beforeDrain: AT_START,
    afterDrain: AT_START,
    atStart: AT_START,
    beforeMint: BEFORE_MINT,
  });

  it("keeps the drain's when one coin was given for the other since, either way", () => {
    const swaps = {
      "token0 for token1": AT_START,
      // The attempt sold token1 instead: more of token0, less of token1.
      "token1 for token0": { amount0: 300900, amount1: 500000 },
    };
    for (const [how, atStart] of Object.entries(swaps)) {
      const given = readings({ atStart });
      const { readings: kept, why } = settledReadings(given, NO_DEPOSIT, false);
      assert.equal(why, null, how);
      assert.equal(kept, given, how);
    }
  });

  it("keeps the drain's when nothing has moved since", () => {
    const given = readings({ atStart: AFTER_DRAIN });
    const { readings: kept, why } = settledReadings(given, NO_DEPOSIT, false);
    assert.equal(why, null);
    assert.equal(kept, given);
  });

  it("uses the wallet as the rebalance began when a deposit arrived after the drain", () => {
    for (const deposit of [
      { amount0: 1, amount1: 0 },
      { amount0: 0, amount1: 1 },
    ]) {
      const settled = settledReadings(readings(), deposit, false);
      assert.deepEqual(settled.readings, OWN_SWAPS);
      assert.match(settled.why, /a deposit arrived after the drain/);
    }
  });

  it("uses it when another position that holds one of the coins moved after the drain", () => {
    /*-
     *  The two coins moved as a swap moves them, and no deposit arrived:
     *  the shape cannot tell that another position's rebalance took what
     *  this one's drain left of a coin both hold.
     */
    const settled = settledReadings(readings(), NO_DEPOSIT, true);
    assert.deepEqual(settled.readings, OWN_SWAPS);
    assert.match(
      settled.why,
      /another position that holds one of the two coins rebalanced or compounded/,
    );
  });

  it("uses it when the two coins moved in a way swaps do not move them", () => {
    const moved = {
      "both lower": { amount0: 1000, amount1: 500 },
      "both higher": { amount0: 400000, amount1: 900000 },
      "token0 alone lower": { amount0: 1000, amount1: 680000 },
      "token0 alone higher": { amount0: 400000, amount1: 680000 },
      "token1 alone lower": { amount0: 300500, amount1: 500 },
      "token1 alone higher": { amount0: 300500, amount1: 900000 },
    };
    for (const [how, atStart] of Object.entries(moved)) {
      const settled = settledReadings(readings({ atStart }), NO_DEPOSIT, false);
      assert.match(settled.why, /more than swaps/, how);
      assert.deepEqual(
        settled.readings,
        {
          beforeDrain: atStart,
          afterDrain: atStart,
          atStart,
          beforeMint: BEFORE_MINT,
        },
        how,
      );
    }
  });

  it("uses it when a drain reading is not a pair of coins, as a damaged log entry's", () => {
    for (const over of [
      { afterDrain: null },
      { beforeDrain: { amount0: 5 } },
    ]) {
      const settled = settledReadings(readings(over), NO_DEPOSIT, false);
      assert.match(settled.why, /more than swaps/);
      assert.deepEqual(settled.readings, OWN_SWAPS);
    }
  });
});

describe("the scan pass, for a rebalance that found its NFT empty", () => {
  const EV = Object.freeze({
    txHash: "0xmint",
    oldTokenId: "100001",
    newTokenId: "100002",
    blockNumber: MINT,
    timestamp: 1700000000,
    figuresDue: true,
  });
  /** A deposit the count recorded, of token0. */
  const counted = (raw0, block, tx) => ({
    raw0: String(raw0),
    raw1: "0",
    block,
    kind: "fresh",
    txHash: tx,
  });
  /** A context where the deposits cover the mint, with what it was told. */
  const ctx = (over = {}) => {
    const told = { settled: [], balances: [], prices: 0, spans: [] };
    return {
      told,
      decimals0: 0,
      decimals1: 0,
      lifetimeHodl: { deposits: [], lastBlock: MINT },
      chainEvents: [
        { oldTokenId: "100000", newTokenId: "100001", blockNumber: OLD_MINT },
        EV,
      ],
      logged: new Map(),
      readNftEvents: async () => null,
      readBalances: async (block) => {
        told.balances.push(block);
        return BEFORE_MINT;
      },
      historicalPrices: async () => {
        told.prices++;
        return PRICES;
      },
      anotherPositionMoved: (afterBlock, throughBlock) => {
        told.spans.push([afterBlock, throughBlock]);
        return false;
      },
      onDrainSettled: (ev, drainBlock, why) =>
        told.settled.push({ tx: ev.txHash, drainBlock, why }),
      ...over,
    };
  };
  /** The bot's own record of such a rebalance, as it stands before the pass. */
  const live = (over = {}) => ({
    ...EV,
    walletReadings: readings(over),
    historical: { impermanentLossGainPct: null },
  });
  const finish = async (ev, c) =>
    (await finishRebalanceFigures([ev], c)).get("0xmint");

  it("runs the figures from the drain, so the earlier attempt's swaps count", async () => {
    const c = ctx();
    const done = await finish(live(), c);
    assert.deepEqual(done.beforeRebalance, AFTER_DRAIN);
    assert.deepEqual(done.afterRebalance, BEFORE_MINT);
    assert.ok(
      close(done.historical.impermanentLossGainPct, FROM_DRAIN_PCT),
      JSON.stringify(done.historical),
    );
    assert.equal(done.walletReadings.drainBlock, DRAIN);
    assert.equal(done.figuresDue, undefined);
    assert.deepEqual(c.told.settled, [
      { tx: "0xmint", drainBlock: DRAIN, why: null },
    ]);
    // The other positions were asked about the drain's block to the mint's.
    assert.deepEqual(c.told.spans, [[DRAIN, MINT]]);
    // The readings came with the record: nothing was read from the chain.
    assert.deepEqual(c.told.balances, []);
  });

  it("finishes the coins, and leaves the Historical figure a dash, when no price comes back", async () => {
    const c = ctx({ historicalPrices: async () => null });
    const done = await finish(live(), c);
    assert.deepEqual(done.beforeRebalance, AFTER_DRAIN);
    assert.deepEqual(done.afterRebalance, BEFORE_MINT);
    assert.deepEqual(done.historical, { impermanentLossGainPct: null });
    assert.equal(done.figuresDue, undefined);
  });

  it("sets aside a deposit that was waiting in the wallet before the drain", async () => {
    // 300 of token0 arrived at block 8000 and was in the 500 held then.
    const c = ctx({
      lifetimeHodl: {
        deposits: [counted(300, 8000, "0xearly")],
        lastBlock: MINT,
      },
    });
    const done = await finish(live(), c);
    assert.equal(c.told.settled[0].why, null);
    assert.deepEqual(done.beforeRebalance, {
      amount0: 300200,
      amount1: 680000,
    });
    assert.ok(
      close(done.historical.impermanentLossGainPct, FROM_DRAIN_PCT),
      "the percent at the rebalance's prices does not depend on the deposit",
    );
  });

  it("covers the rebalance's own swaps alone when a deposit arrived after the drain", async () => {
    /*-
     *  1,000 of token0 arrived at block 9200, while the NFT sat empty. So
     *  the wallet held 181,000 as the rebalance began and 159,000 before
     *  its mint: $594.00 and $593.20.
     */
    const atStart = { amount0: 181000, amount1: 290000000 };
    const beforeMint = { amount0: 159000, amount1: 344000000 };
    const c = ctx({
      lifetimeHodl: {
        deposits: [counted(1000, 9200, "0xlate")],
        lastBlock: MINT,
      },
    });
    const done = await finish(live({ atStart, beforeMint }), c);
    assert.match(c.told.settled[0].why, /a deposit arrived after the drain/);
    // The deposit is set aside from the wallet as the rebalance began.
    assert.deepEqual(done.beforeRebalance, {
      amount0: 180000,
      amount1: 290000000,
    });
    const ownSwapsPct = ((593.2 - 594) / 593.2) * 100;
    assert.ok(
      close(done.historical.impermanentLossGainPct, ownSwapsPct),
      JSON.stringify(done.historical),
    );
    assert.equal("drainBlock" in done.walletReadings, false);
    assert.deepEqual(done.walletReadings.afterDrain, atStart);
  });

  it("runs from the drain all the same when a deposit arrived after the mint", async () => {
    // 1,000 of token0 at block 9500, after the mint at 9400: not this one's.
    const c = ctx({
      lifetimeHodl: {
        deposits: [counted(1000, 9500, "0xafter")],
        lastBlock: 9600,
      },
    });
    const done = await finish(live(), c);
    assert.equal(c.told.settled[0].why, null);
    assert.deepEqual(done.beforeRebalance, AFTER_DRAIN);
    assert.equal(done.walletReadings.drainBlock, DRAIN);
  });

  it("covers its own swaps alone when another position that holds one of the coins moved after the drain", async () => {
    /*-
     *  Another position rebalanced while this NFT sat empty and minted
     *  with the wallet's whole balance of the coin both hold. Nothing in
     *  this position's two coins tells that from a swap.
     */
    const c = ctx({ anotherPositionMoved: () => true });
    const done = await finish(live(), c);
    assert.match(c.told.settled[0].why, /another position/);
    assert.deepEqual(done.beforeRebalance, AT_START);
    assert.deepEqual(done.afterRebalance, BEFORE_MINT);
    assert.ok(
      close(done.historical.impermanentLossGainPct, FROM_START_PCT),
      JSON.stringify(done.historical),
    );
    assert.equal("drainBlock" in done.walletReadings, false);
  });

  it("covers its own swaps alone when the coins left the wallet after the drain", async () => {
    /*-
     *  The owner took the drained coins out and later began again with
     *  1,000 and 500: both lower than the drain left.
     */
    const atStart = { amount0: 1000, amount1: 500 };
    const beforeMint = { amount0: 600, amount1: 900 };
    const c = ctx();
    const done = await finish(live({ atStart, beforeMint }), c);
    assert.match(c.told.settled[0].why, /more than swaps/);
    assert.deepEqual(done.beforeRebalance, atStart);
    assert.deepEqual(done.afterRebalance, beforeMint);
  });

  it("finishes a record whose drain was not found as any other, and settles nothing", async () => {
    const c = ctx();
    const ev = {
      ...EV,
      walletReadings: NOT_FOUND,
      historical: { impermanentLossGainPct: -0.25 },
    };
    const done = await finish(ev, c);
    assert.deepEqual(done.beforeRebalance, AT_START);
    assert.deepEqual(done.historical, { impermanentLossGainPct: -0.25 });
    assert.deepEqual(c.told.settled, []);
    assert.equal(c.told.prices, 0);
  });

  it("settles it again from this install's log when the event is rebuilt from the chain", async () => {
    // Reload Current Position reads the event afresh: it carries no readings.
    const logged = new Map([
      [
        "100002",
        {
          walletReadings: readings(),
          historical: { impermanentLossGainPct: null },
          prices: PRICES,
          trigger: "manual",
        },
      ],
    ]);
    const c = ctx({ logged });
    const done = await finish({ ...EV }, c);
    assert.deepEqual(done.beforeRebalance, AFTER_DRAIN);
    assert.ok(close(done.historical.impermanentLossGainPct, FROM_DRAIN_PCT));
    assert.equal(done.trigger, "manual");
    assert.deepEqual(c.told.balances, []);
    assert.deepEqual(c.told.settled, [
      { tx: "0xmint", drainBlock: DRAIN, why: null },
    ]);

    /*-
     *  The same rules decide it as when the record was made: with another
     *  position's move in between, the log's readings give this
     *  rebalance's own swaps alone, not the drain's.
     */
    const moved = ctx({ logged, anotherPositionMoved: () => true });
    const own = await finish({ ...EV }, moved);
    assert.match(moved.told.settled[0].why, /another position/);
    assert.deepEqual(own.beforeRebalance, AT_START);
    assert.ok(close(own.historical.impermanentLossGainPct, FROM_START_PCT));
  });
});

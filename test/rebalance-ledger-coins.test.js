"use strict";

/**
 * @file test/rebalance-ledger-coins.test.js
 * @description The coins a Rebalance entry's Activity Log figures
 *   compare, read from the position's LP Position Accounting Ledger
 *   (`rebalanceCoinsFromLedger`, src/bot/rebalance-ledger-coins.js): the
 *   position's own coins around the rebalance's swaps, and every coin its
 *   own transactions put into one NFT (`coinsIntoNft`).
 *
 *   The ledgers here are the ones the rules make of a run of
 *   transactions (test/helpers/lp-position-accounting-ledger-rules.js),
 *   so what a rebalance's figures read is what the build writes. Position
 *   A is WPLS/HEX and position B is WPLS/PLSX, in one wallet. One unit of
 *   a coin is one dollar, so the amounts are the dollars of the two
 *   examples the user was shown. Each example's loss is checked in
 *   dollars with the formula the dashboard uses (`crystallizedIl`,
 *   src/lib/coin-value.js), the old NFT taken as giving back just what
 *   went into it, so the figure is the swaps' effect alone.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  rebalanceCoinsFromLedger,
  coinsIntoNft,
} = require("../src/bot/rebalance-ledger-coins");
const { crystallizedIl } = require("../src/lib/coin-value");
const {
  WPLS,
  HEX,
  PLSX,
  A,
  B,
  hashAt,
  at,
  removal,
  mint,
  swap,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");

/** A's rebalance, to NFT 102: its two coins, one unit a whole coin. */
const REBALANCE = {
  newTokenId: "102",
  token0: WPLS,
  token1: HEX,
  decimals0: 0,
  decimals1: 0,
};

/** A's ledger after a run of transactions, and its rebalance's coins. */
function coinsOf(transactions, more = {}) {
  const { entries } = run({ positions: [A, B], transactions, ...more });
  return rebalanceCoinsFromLedger(entries[A.key], REBALANCE);
}

/** A pair of whole coins: WPLS, then HEX. */
const pair = (amount0, amount1) => ({ amount0, amount1 });

/**
 * The swaps' effect in dollars at one dollar a coin, as the dashboard
 * works it out: the old NFT gave back just the coins before, which went
 * into it, so its shift is nothing.
 */
const swapsUsdOf = (c) =>
  crystallizedIl(
    { coinsIn: c.beforeRebalance, coinsOut: c.beforeRebalance, ...c },
    1,
    1,
  ).usd;

/** A's liquidity removed: 1,000 of WPLS. */
const REMOVED = removal(100, "101", [[WPLS, 1000]]);
/** A's first try: 500 of WPLS for 490 of HEX, and then it stops. */
const FIRST_TRY = swap(101, [WPLS, 500], [HEX, 490]);

describe("a rebalance's coins, from its position's ledger", () => {
  it("counts each try's swaps when another position rebalanced in between: a loss of 15", () => {
    /*-
     *  B's mint uses the wallet's whole WPLS, A's 500 included. A's second
     *  try turns 245 of HEX into 240 of WPLS, and mints.
     */
    const c = coinsOf([
      REMOVED,
      FIRST_TRY,
      removal(105, "201", [
        [WPLS, 300],
        [PLSX, 300],
      ]),
      mint(107, "202", [
        [WPLS, 800],
        [PLSX, 300],
      ]),
      swap(200, [HEX, 245], [WPLS, 240]),
      mint(201, "102", [
        [WPLS, 240],
        [HEX, 245],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(1000, 0),
      afterRebalance: pair(240, 245),
      // The 500 of WPLS that went to B, between A's two tries.
      leftBetweenTries: pair(500, 0),
    });
    // The other 500 became 485: a loss of 15.
    assert.equal(swapsUsdOf(c), -15);
  });

  it("leaves out another position's coins its mint used: a loss of 13", () => {
    /*-
     *  B's rebalance has stopped too, with 300 of WPLS in the wallet. A's
     *  second try sells 155 of its own WPLS, and its mint then uses the
     *  wallet's whole WPLS, B's 300 included.
     */
    const c = coinsOf([
      REMOVED,
      FIRST_TRY,
      removal(105, "201", [
        [WPLS, 300],
        [PLSX, 300],
      ]),
      swap(200, [WPLS, 155], [HEX, 152]),
      mint(201, "102", [
        [WPLS, 645],
        [HEX, 642],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(1000, 0),
      afterRebalance: pair(345, 642),
      leftBetweenTries: null,
    });
    // A's own 1,000 became 987.
    assert.equal(swapsUsdOf(c), -13);
  });

  it("answers the same coins before and after for a rebalance with no swap", () => {
    const c = coinsOf([
      removal(100, "101", [
        [WPLS, 600],
        [HEX, 400],
      ]),
      mint(201, "102", [
        [WPLS, 600],
        [HEX, 400],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(600, 400),
      afterRebalance: pair(600, 400),
      leftBetweenTries: null,
    });
    assert.equal(swapsUsdOf(c), 0);
  });

  it("gives a deposit a swap used its own share of the swap, and counts it as no gain", () => {
    /*-
     *  The swap sells 1,100 of WPLS: A's own 1,000 and 100 of a deposit.
     *  Of the 1,078 of HEX it buys, A's own share is 1,000 parts in
     *  1,100: 980.
     */
    const c = coinsOf([
      REMOVED,
      at(150, { kind: "deposit", coin: WPLS, amount: 100n, usd: 100 }),
      swap(200, [WPLS, 1100], [HEX, 1078]),
      mint(201, "102", [[HEX, 1078]]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(1000, 0),
      afterRebalance: pair(0, 980),
      leftBetweenTries: null,
    });
  });

  it("adds to the coins before those that came out of the position again between two tries", () => {
    // 7 of WPLS and 10 of HEX, collected between the two tries.
    const c = coinsOf([
      REMOVED,
      FIRST_TRY,
      removal(150, "101", [
        [WPLS, 7],
        [HEX, 10],
      ]),
      swap(200, [HEX, 250], [WPLS, 245]),
      mint(201, "102", [
        [WPLS, 752],
        [HEX, 250],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(1007, 10),
      afterRebalance: pair(752, 250),
      leftBetweenTries: null,
    });
  });

  it("counts as left the coin a try bought and another position then used", () => {
    /*-
     *  A sells HEX for WPLS, the coin B shares, and stops. B's mint uses
     *  the 490 of WPLS that A's swap bought.
     */
    const c = coinsOf([
      removal(100, "101", [[HEX, 1000]]),
      swap(101, [HEX, 500], [WPLS, 490]),
      removal(105, "201", [
        [WPLS, 300],
        [PLSX, 300],
      ]),
      mint(107, "202", [
        [WPLS, 790],
        [PLSX, 300],
      ]),
      swap(200, [HEX, 250], [WPLS, 245]),
      mint(201, "102", [
        [WPLS, 245],
        [HEX, 250],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(0, 1000),
      afterRebalance: pair(245, 250),
      leftBetweenTries: pair(490, 0),
    });
    // Of A's 1,000, 490 left; the other 510 became 495.
    assert.equal(swapsUsdOf(c), -15);
  });

  it("takes coins that left before the first swap off the coins before, and ignores those that left after the last", () => {
    const tookBefore = coinsOf([
      REMOVED,
      removal(105, "201", [[PLSX, 300]]),
      mint(107, "202", [
        [WPLS, 400],
        [PLSX, 300],
      ]),
      swap(200, [WPLS, 300], [HEX, 294]),
      mint(201, "102", [
        [WPLS, 300],
        [HEX, 294],
      ]),
    ]);
    assert.deepEqual(tookBefore, {
      beforeRebalance: pair(600, 0),
      afterRebalance: pair(300, 294),
      leftBetweenTries: null,
    });

    const tookAfter = coinsOf([
      REMOVED,
      FIRST_TRY,
      removal(105, "201", [[PLSX, 300]]),
      mint(107, "202", [
        [WPLS, 400],
        [PLSX, 300],
      ]),
      mint(201, "102", [
        [WPLS, 100],
        [HEX, 490],
      ]),
    ]);
    assert.deepEqual(tookAfter, {
      beforeRebalance: pair(1000, 0),
      afterRebalance: pair(500, 490),
      leftBetweenTries: null,
    });
  });

  it("takes coins that leave out of the position's own and a deposit's in proportion", () => {
    /*-
     *  The first swap sells A's 1,000 of WPLS and 500 of a deposit, for
     *  1,470 of HEX: 980 A's own, 490 the deposit's. Then 147 of HEX
     *  leave by hand, 98 of them A's own. The second swap sells 441 of
     *  A's HEX for 432 of WPLS.
     */
    const c = coinsOf([
      REMOVED,
      at(150, { kind: "deposit", coin: WPLS, amount: 500n, usd: 500 }),
      swap(160, [WPLS, 1500], [HEX, 1470]),
      at(170, { kind: "left", coin: HEX, amount: 147n }),
      swap(200, [HEX, 441], [WPLS, 432]),
      mint(201, "102", [
        [WPLS, 432],
        [HEX, 882],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(1000, 0),
      afterRebalance: pair(432, 441),
      leftBetweenTries: pair(0, 98),
    });
  });

  it("starts where coins last went into the NFT, so an earlier compound's swap is no part of it", () => {
    const c = coinsOf([
      // A compound: fees collected, half swapped, all put back.
      removal(50, "101", [[WPLS, 10]]),
      swap(51, [WPLS, 5], [HEX, 4]),
      mint(52, "101", [
        [WPLS, 5],
        [HEX, 4],
      ]),
      REMOVED,
      swap(200, [WPLS, 500], [HEX, 490]),
      mint(201, "102", [
        [WPLS, 500],
        [HEX, 490],
      ]),
    ]);
    assert.deepEqual(c, {
      beforeRebalance: pair(1000, 0),
      afterRebalance: pair(500, 490),
      leftBetweenTries: null,
    });
  });

  it("counts what the position's ledger already held in the wallet as its own", () => {
    // A compound left 20 of WPLS in the wallet: A's own, and in its ledger.
    const c = coinsOf([
      removal(50, "101", [[WPLS, 30]]),
      mint(52, "101", [[WPLS, 10]]),
      REMOVED,
      swap(200, [WPLS, 510], [HEX, 500]),
      mint(201, "102", [
        [WPLS, 510],
        [HEX, 500],
      ]),
    ]);
    assert.deepEqual(c.beforeRebalance, pair(1020, 0));
    assert.deepEqual(c.afterRebalance, pair(510, 500));
  });
});

describe("a rebalance's coins: what it is asked", () => {
  /** A's ledger for the plain rebalance: removal, one swap, mint. */
  const ledger = () =>
    run({
      positions: [A, B],
      transactions: [
        REMOVED,
        swap(200, [WPLS, 500], [HEX, 490]),
        mint(201, "102", [
          [WPLS, 500],
          [HEX, 490],
        ]),
      ],
    }).entries[A.key];

  it("is null when the ledger holds no mint of the NFT", () => {
    assert.equal(
      rebalanceCoinsFromLedger(ledger(), { ...REBALANCE, newTokenId: "999" }),
      null,
    );
    assert.equal(rebalanceCoinsFromLedger([], REBALANCE), null);
  });

  it("names each coin by the position's own order, in any letter case", () => {
    const c = rebalanceCoinsFromLedger(ledger(), {
      ...REBALANCE,
      token0: HEX.toLowerCase(),
      token1: WPLS.toUpperCase().replace("0X", "0x"),
    });
    assert.deepEqual(c.beforeRebalance, pair(0, 1000));
    assert.deepEqual(c.afterRebalance, pair(490, 500));
  });

  it("answers whole coins, each by its own decimals", () => {
    const c = rebalanceCoinsFromLedger(ledger(), {
      ...REBALANCE,
      decimals0: 3,
      decimals1: 1,
    });
    assert.deepEqual(c.beforeRebalance, pair(1, 0));
    assert.deepEqual(c.afterRebalance, pair(0.5, 49));
  });

  it("takes the NFT's id as a number or as digits", () => {
    assert.deepEqual(
      rebalanceCoinsFromLedger(ledger(), { ...REBALANCE, newTokenId: 102 }),
      rebalanceCoinsFromLedger(ledger(), REBALANCE),
    );
  });

  it("refuses a ledger no build makes: an entry in a third coin, a swap's purchase with no sale", () => {
    const entry = (kind, coin, more = {}) => ({
      kind,
      block: 150,
      txHash: hashAt(150),
      coin,
      amount: "5",
      ...more,
    });
    const withIn = (extra) => {
      const entries = ledger();
      entries.splice(1, 0, extra);
      return entries;
    };
    assert.throws(
      () =>
        rebalanceCoinsFromLedger(
          withIn(entry("foundInWallet", PLSX)),
          REBALANCE,
        ),
      /neither of the position's two coins/,
    );
    assert.throws(
      () =>
        rebalanceCoinsFromLedger(withIn(entry("swappedFor", HEX)), REBALANCE),
      /a swap's purchase with no sale before it/,
    );
  });
});

describe("the coins the position's own transactions put into one NFT", () => {
  /*-
   *  NFT 101 is minted with 600 of WPLS and 400 of HEX; a compound adds
   *  6 and 4; the rebalance removes it and mints 102. B's NFT 201 gets
   *  coins of WPLS too, which are no part of 101's.
   */
  const ledger = () =>
    run({
      positions: [A, B],
      transactions: [
        mint(50, "101", [
          [WPLS, 600],
          [HEX, 400],
        ]),
        mint(60, "201", [
          [WPLS, 300],
          [PLSX, 300],
        ]),
        mint(80, "101", [
          [WPLS, 6],
          [HEX, 4],
        ]),
        removal(100, "101", [
          [WPLS, 590],
          [HEX, 420],
        ]),
        mint(201, "102", [
          [WPLS, 590],
          [HEX, 420],
        ]),
      ],
    }).entries[A.key];

  it("are its mint and each addition after it, in each coin's smallest unit", () => {
    assert.deepEqual(coinsIntoNft(ledger(), "101", REBALANCE), [606n, 404n]);
  });

  it("are none of another NFT's, and nothing for an NFT the ledger never put coins into", () => {
    assert.deepEqual(coinsIntoNft(ledger(), "102", REBALANCE), [590n, 420n]);
    assert.deepEqual(coinsIntoNft(ledger(), "999", REBALANCE), [0n, 0n]);
  });

  it("take the NFT's id as a number or as digits", () => {
    assert.deepEqual(
      coinsIntoNft(ledger(), 101, REBALANCE),
      coinsIntoNft(ledger(), "101", REBALANCE),
    );
  });
});

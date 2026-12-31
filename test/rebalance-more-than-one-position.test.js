"use strict";

/**
 * @file test/rebalance-more-than-one-position.test.js
 * @description A Rebalance entry from a pool that held more than one of
 *   the wallet's positions at once gets no Activity Log figure: its
 *   record is finished with the mark `moreThanOnePositionInPool`, which
 *   the dashboard shows as "(> 1 position per pool)"
 *   (`nftsOpenedBesideAnother`, src/bot/rebalance-ledger-coins.js, and
 *   `finishRebalanceFigures`, src/bot/rebalance-activity-figures.js).
 *
 *   The ledgers here are the ones the rules make of a run of
 *   transactions (test/helpers/lp-position-accounting-ledger-rules.js).
 *   Position C is WPLS/HEX, one unit a whole coin and a dollar. Its
 *   owner opened NFT 101, and then NFTs 102, 103 and 104 by hand, each
 *   while the one before still held its coins, the last with a single
 *   HEX. Later all four were emptied, 900 of WPLS swapped for 895 of
 *   HEX, and NFT 105 minted. From there it went as LP Ranger has it: NFT
 *   105 was emptied, 100 of WPLS swapped for 99 of HEX, and NFT 106
 *   minted.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  nftsOpenedBesideAnother,
} = require("../src/bot/rebalance-ledger-coins");
const {
  withFinishedFigures,
  finishRebalanceFigures,
} = require("../src/bot/rebalance-activity-figures");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  WPLS,
  HEX,
  POOL,
  keyOf,
  nfts,
  removal,
  mint,
  swap,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");

/** Position C: its six NFTs, each with the block it was minted in. */
const C = {
  key: keyOf(106),
  coins: [WPLS, HEX],
  nfts: nfts(
    ["101", 1],
    ["102", 60],
    ["103", 70],
    ["104", 80],
    ["105", 301],
    ["106", 402],
  ),
};

/** The four NFTs opened one beside the other, the last with one HEX. */
const OPENED_BESIDE = [
  mint(50, "101", [[WPLS, 1000]]),
  mint(60, "102", [[WPLS, 800]]),
  mint(70, "103", [[HEX, 600]]),
  mint(80, "104", [[HEX, 1]]),
];

/** All four emptied, a swap, and NFT 105 minted with all of it. */
const EMPTIED_INTO_105 = [
  removal(100, "101", [[WPLS, 1000]]),
  removal(101, "102", [[WPLS, 800]]),
  removal(102, "103", [[HEX, 600]]),
  removal(103, "104", [[HEX, 1]]),
  swap(300, [WPLS, 900], [HEX, 895]),
  mint(301, "105", [
    [WPLS, 900],
    [HEX, 1496],
  ]),
];

/** NFT 105 rebalanced to NFT 106: emptied first, as LP Ranger has it. */
const REBALANCED_TO_106 = [
  removal(400, "105", [
    [WPLS, 900],
    [HEX, 1496],
  ]),
  swap(401, [WPLS, 100], [HEX, 99]),
  mint(402, "106", [
    [WPLS, 800],
    [HEX, 1595],
  ]),
];

const HISTORY = [...OPENED_BESIDE, ...EMPTIED_INTO_105, ...REBALANCED_TO_106];

/** C's ledger entries after a run of transactions. */
const entriesOf = (transactions) =>
  run({ positions: [C], transactions }).entries[C.key];

/** C's ledger after a run of transactions, built to a block. */
const ledgerOf = (transactions, lastBlock = 402) => ({
  schemaVersion: LEDGER_SCHEMA_VERSION,
  lastBlock,
  pool: POOL,
  entries: entriesOf(transactions),
});

/** The event of one rebalance, waiting for its figures. */
const event = (oldTokenId, newTokenId, blockNumber) => ({
  txHash: "0xmint" + newTokenId,
  oldTokenId,
  newTokenId,
  blockNumber,
  timestamp: 1_700_000_000 + blockNumber,
  figuresDue: true,
});

/** C's five Rebalance events, as the scanner pairs its mints. */
const events = () => [
  event("101", "102", 60),
  event("102", "103", 70),
  event("103", "104", 80),
  event("104", "105", 301),
  event("105", "106", 402),
];

/** What each closed NFT's period keeps of the coins it gave back. */
const DRAINED = new Map([
  ["101", { raw0: "1000", raw1: "0" }],
  ["102", { raw0: "800", raw1: "0" }],
  ["103", { raw0: "0", raw1: "600" }],
  ["104", { raw0: "0", raw1: "1" }],
  ["105", { raw0: "900", raw1: "1496" }],
]);

/** What `finishRebalanceFigures` reads, with `over` laid on. */
const context = (over = {}) => ({
  token0: WPLS,
  token1: HEX,
  decimals0: 0,
  decimals1: 0,
  ledger: ledgerOf(HISTORY),
  logged: new Map(),
  drainedOf: (tokenId) => DRAINED.get(String(tokenId)),
  paidElsewhereInto: () => [],
  historicalPrices: async () => ({ price0: 1, price1: 1 }),
  ...over,
});

/** A Historical figure that is not known. */
const UNKNOWN = { impermanentLossGainPct: null, impermanentLossGainUsd: null };

describe("nftsOpenedBesideAnother", () => {
  it("names each NFT opened with nothing out of the position since the coins before, with the NFT those went into", () => {
    assert.deepEqual(
      [...nftsOpenedBesideAnother(entriesOf(HISTORY))],
      [
        ["102", "101"],
        ["103", "102"],
        ["104", "103"],
      ],
    );
  });

  it("names none where each NFT was emptied before the next was opened", () => {
    const sequential = entriesOf([
      mint(50, "101", [[WPLS, 1000]]),
      removal(100, "101", [[WPLS, 1000]]),
      swap(200, [WPLS, 500], [HEX, 495]),
      mint(301, "105", [
        [WPLS, 500],
        [HEX, 495],
      ]),
    ]);
    assert.equal(nftsOpenedBesideAnother(sequential).size, 0);
  });

  it("takes coins put back into the same NFT, as a compound does, for no opening", () => {
    const compounded = entriesOf([
      mint(50, "101", [[WPLS, 1000]]),
      removal(55, "101", [[WPLS, 5]]),
      mint(56, "101", [[WPLS, 5]]),
      removal(100, "101", [[WPLS, 1000]]),
      mint(301, "105", [[WPLS, 1000]]),
    ]);
    assert.equal(nftsOpenedBesideAnother(compounded).size, 0);
  });

  it("names an NFT opened after a compound of the one before, with nothing out since", () => {
    const beside = entriesOf([
      mint(50, "101", [[WPLS, 1000]]),
      removal(55, "101", [[WPLS, 5]]),
      mint(56, "101", [[WPLS, 5]]),
      mint(60, "102", [[HEX, 10]]),
    ]);
    assert.deepEqual([...nftsOpenedBesideAnother(beside)], [["102", "101"]]);
  });

  it("names no NFT opened after coins came out of the position, whatever came out", () => {
    // Fees collected by hand, NFT 101's liquidity still in it.
    const afterFees = entriesOf([
      mint(50, "101", [[WPLS, 1000]]),
      removal(55, "101", [[WPLS, 5]]),
      mint(60, "102", [[HEX, 10]]),
    ]);
    assert.equal(nftsOpenedBesideAnother(afterFees).size, 0);
  });

  it("names no NFT whose coins are the first the ledger holds, as the position's first NFT", () => {
    const first = entriesOf([mint(50, "101", [[WPLS, 1000]])]);
    assert.equal(nftsOpenedBesideAnother(first).size, 0);
  });
});

describe("a Rebalance entry from a pool that held more than one position", () => {
  it("is finished with the mark and no figure when its old NFT or its new NFT was opened beside another", async () => {
    const finished = await finishRebalanceFigures(events(), context());
    const marked = ["0xmint102", "0xmint103", "0xmint104", "0xmint105"];
    for (const txHash of marked) {
      const done = finished.get(txHash);
      assert.equal(done.moreThanOnePositionInPool, true, txHash);
      assert.deepEqual(done.historical, UNKNOWN, txHash);
      assert.equal(done.oldNftCoinsIn, null, txHash);
      assert.equal(done.oldNftCoinsOut, null, txHash);
      assert.equal(done.beforeRebalance, null, txHash);
      assert.equal(done.afterRebalance, null, txHash);
      assert.equal("figuresDue" in done, false, txHash);
    }
  });

  it("gives the first rebalance after them its figure again: a loss of 1 on 2,396", async () => {
    const finished = await finishRebalanceFigures(events(), context());
    const done = finished.get("0xmint106");
    assert.equal("moreThanOnePositionInPool" in done, false);
    assert.deepEqual(done.oldNftCoinsIn, { amount0: 900, amount1: 1496 });
    assert.deepEqual(done.oldNftCoinsOut, { amount0: 900, amount1: 1496 });
    assert.ok(Math.abs(done.historical.impermanentLossGainUsd - -1) < 1e-9);
    assert.ok(
      Math.abs(done.historical.impermanentLossGainPct - (-1 / 2396) * 100) <
        1e-9,
    );
  });

  it("says which NFT was opened while which still held its coins", async () => {
    const told = [];
    await finishRebalanceFigures(
      events(),
      context({
        onMoreThanOnePosition: (ev, beside) =>
          told.push([ev.oldTokenId, ev.newTokenId, beside]),
      }),
    );
    assert.deepEqual(told, [
      // Its new NFT, 102, was opened beside its old one.
      ["101", "102", { opened: "102", stillOpen: "101" }],
      ["102", "103", { opened: "102", stillOpen: "101" }],
      ["103", "104", { opened: "103", stillOpen: "102" }],
      // Its old NFT, 104, was opened beside the NFT before it.
      ["104", "105", { opened: "104", stillOpen: "103" }],
    ]);
  });

  it("asks for no price, no closed period and no addition another wallet paid for", async () => {
    const asked = [];
    const refuse = (what) => () => {
      asked.push(what);
      throw new Error(what + " was asked for");
    };
    const failures = [];
    const finished = await finishRebalanceFigures(
      events().slice(0, 4),
      context({
        drainedOf: refuse("a closed period"),
        paidElsewhereInto: refuse("an addition"),
        historicalPrices: refuse("a price"),
        onFinishFailure: (ev, err) => failures.push(err.message),
      }),
    );
    assert.deepEqual(asked, []);
    assert.deepEqual(failures, []);
    assert.equal(finished.size, 4);
  });

  it("stays due while the ledger is not built to its mint, as any entry does", async () => {
    const finished = await finishRebalanceFigures(
      events(),
      context({ ledger: ledgerOf(HISTORY, 80) }),
    );
    assert.deepEqual(
      [...finished.keys()],
      ["0xmint102", "0xmint103", "0xmint104"],
    );
  });
});

describe("the walk of the ledger for the NFTs opened beside another", () => {
  /** A ledger that counts each time its entries are read. */
  function countingLedger(lastBlock = 402) {
    const whole = ledgerOf(HISTORY, lastBlock);
    const counted = {
      schemaVersion: whole.schemaVersion,
      lastBlock: whole.lastBlock,
      pool: whole.pool,
      reads: 0,
    };
    Object.defineProperty(counted, "entries", {
      enumerable: true,
      get() {
        counted.reads += 1;
        return whole.entries;
      },
    });
    return counted;
  }

  it("is made once for all the entries a pass finishes", async () => {
    const ledger = countingLedger();
    const finished = await finishRebalanceFigures(
      events().slice(0, 4),
      context({ ledger }),
    );
    assert.equal(finished.size, 4);
    assert.equal(ledger.reads, 1);
  });

  it("is not made on a pass with no entry waiting, nor for one the ledger is not built to", async () => {
    const none = countingLedger();
    const settled = events().map((ev) => ({ ...ev, figuresDue: undefined }));
    await finishRebalanceFigures(settled, context({ ledger: none }));
    assert.equal(none.reads, 0);

    const behind = countingLedger(59);
    const finished = await finishRebalanceFigures(
      events(),
      context({ ledger: behind }),
    );
    assert.equal(finished.size, 0);
    assert.equal(behind.reads, 0);
  });
});

describe("withFinishedFigures and the mark", () => {
  const due = event("104", "105", 301);

  it("hands the mark on from a finished record, as the event cache's write does", () => {
    const done = withFinishedFigures(due, { moreThanOnePositionInPool: true });
    const cached = withFinishedFigures({ ...due }, done);
    assert.equal(cached.moreThanOnePositionInPool, true);
    assert.equal("figuresDue" in cached, false);
  });

  it("drops the mark from a record finished again without it", () => {
    const marked = withFinishedFigures(due, {
      moreThanOnePositionInPool: true,
    });
    const again = withFinishedFigures(
      { ...marked, figuresDue: true },
      {
        historical: { impermanentLossGainPct: -1, impermanentLossGainUsd: -2 },
      },
    );
    assert.equal("moreThanOnePositionInPool" in again, false);
    assert.equal(again.historical.impermanentLossGainUsd, -2);
  });
});

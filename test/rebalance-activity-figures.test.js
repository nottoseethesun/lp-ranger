/**
 * @file test/rebalance-activity-figures.test.js
 * @description The figures a Rebalance entry in the Activity Log keeps on
 * its event record, finished from the position's LP Position Accounting
 * Ledger once the ledger is built to the rebalance's mint
 * (src/bot/rebalance-activity-figures.js).
 *
 * The fixture rebalance is position A's, to NFT 102, as the ledgers'
 * rules write it (test/helpers/lp-position-accounting-ledger-rules.js):
 * its liquidity gave back 1,000 of WPLS, its swap sold 500 of them for
 * 495 of HEX, and it minted at block 201. One unit is one whole coin.
 * At $1 each the swap cost $5 of the $995 left: -0.5025%.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");
const { _setSinkForTests } = require("../src/lib/log");
const {
  activityFieldsOf,
  withFinishedFigures,
  loggedRebalanceFigures,
  finishRebalanceFigures,
} = require("../src/bot/rebalance-activity-figures");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  WPLS,
  HEX,
  PLSX,
  POOL,
  A,
  B,
  removal,
  mint,
  swap,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");

const PRICES = { price0: 1, price1: 1 };
const IL_PCT = ((995 - 1000) / 995) * 100;
const MINT = 201;
const close = (a, b) => Math.abs(a - b) < 1e-9;

/** A's ledger after a run of transactions, built to a block. */
const ledgerOf = (transactions, lastBlock = MINT) => ({
  schemaVersion: LEDGER_SCHEMA_VERSION,
  lastBlock,
  pool: POOL,
  entries: run({ positions: [A, B], transactions }).entries[A.key],
});

/** The fixture rebalance's transactions. */
const REBALANCE = [
  removal(100, "101", [[WPLS, 1000]]),
  swap(200, [WPLS, 500], [HEX, 495]),
  mint(MINT, "102", [
    [WPLS, 500],
    [HEX, 495],
  ]),
];

/** The event of the fixture rebalance, waiting for its figures. */
const event = (over = {}) => ({
  txHash: "0xmint",
  oldTokenId: "101",
  newTokenId: "102",
  blockNumber: MINT,
  timestamp: 1_700_000_000,
  figuresDue: true,
  ...over,
});

/** What `finishRebalanceFigures` reads, with `over` laid on. */
const context = (over = {}) => ({
  token0: WPLS,
  token1: HEX,
  decimals0: 0,
  decimals1: 0,
  ledger: ledgerOf(REBALANCE),
  logged: new Map(),
  historicalPrices: async () => PRICES,
  ...over,
});

describe("activityFieldsOf", () => {
  it("hands on the mark that the figures are still to be finished, and nothing else", () => {
    assert.deepEqual(
      activityFieldsOf({
        figuresDue: true,
        walletReadings: { beforeDrain: { amount0: 1, amount1: 2 } },
        historical: { impermanentLossGainPct: -1 },
      }),
      { figuresDue: true },
    );
  });

  it("hands on nothing from a result that is not marked", () => {
    assert.deepEqual(activityFieldsOf({ newTokenId: "8" }), {});
    assert.deepEqual(activityFieldsOf(undefined), {});
  });
});

describe("withFinishedFigures", () => {
  const FIGURES = {
    beforeRebalance: { amount0: 1000, amount1: 0 },
    afterRebalance: { amount0: 500, amount1: 495 },
    leftBetweenTries: { amount0: 20, amount1: 0 },
    historical: { impermanentLossGainPct: -0.5 },
  };

  it("puts the figures in, takes the marker away, and leaves the entry alone", () => {
    const entry = event({ trigger: "out-of-range" });
    const done = withFinishedFigures(entry, FIGURES);
    assert.deepEqual(done, {
      txHash: "0xmint",
      oldTokenId: "101",
      newTokenId: "102",
      blockNumber: MINT,
      timestamp: 1_700_000_000,
      trigger: "out-of-range",
      ...FIGURES,
    });
    assert.equal(entry.figuresDue, true);
    assert.equal("beforeRebalance" in entry, false);
  });

  it("puts null for each figure that is not known, Historical's percent included", () => {
    /*-
     *  An unknown Historical is still an object, with its percent null:
     *  the object tells the dashboard the record is finished, and shows
     *  dashes, not "Figures: Not Recorded".
     */
    const done = withFinishedFigures(event(), {});
    assert.equal(done.beforeRebalance, null);
    assert.equal(done.afterRebalance, null);
    assert.equal(done.leftBetweenTries, null);
    assert.deepEqual(done.historical, { impermanentLossGainPct: null });
    assert.equal("figuresDue" in done, false);
  });

  it("puts in what started the rebalance when it is known, else keeps the entry's", () => {
    const named = withFinishedFigures(event(), { trigger: "manual" });
    assert.equal(named.trigger, "manual");
    const kept = withFinishedFigures(event({ trigger: "out-of-range" }), {
      trigger: null,
    });
    assert.equal(kept.trigger, "out-of-range");
  });
});

describe("loggedRebalanceFigures", () => {
  const scope = {
    chain: "pulsechain",
    contract: "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2",
    wallet: "0x1111111111111111111111111111111111111111",
  };
  const entry = (over = {}) => ({
    chain: "pulsechain",
    contract: scope.contract.toLowerCase(),
    wallet: scope.wallet,
    newTokenId: "7",
    walletReadings: { beforeDrain: { amount0: 1, amount1: 2 } },
    token0UsdPrice: 2,
    token1UsdPrice: 3,
    trigger: "residual-cleanup",
    ...over,
  });

  it("keys this scope's entries by new NFT, whatever the address case: the prices and what started it", () => {
    const got = loggedRebalanceFigures([entry()], scope);
    assert.deepEqual(got.get("7"), {
      prices: { price0: 2, price1: 3 },
      trigger: "residual-cleanup",
    });
  });

  it("skips another scope's entries, the test suite's, and anything damaged", () => {
    const entries = [
      null,
      3,
      {},
      entry({ wallet: "0xSIGNER0000000000000000000000000000000001" }),
      entry({ chain: "pulsechain-testnet" }),
      entry({ contract: "0x2222222222222222222222222222222222222222" }),
      entry({ newTokenId: undefined }),
      entry({ newTokenId: 5, trigger: 4 }),
    ];
    const got = loggedRebalanceFigures(entries, scope);
    assert.deepEqual([...got.keys()], ["5"]);
    assert.equal(got.get("5").trigger, null);
    assert.equal(loggedRebalanceFigures(undefined, scope).size, 0);
  });
});

describe("finishRebalanceFigures", () => {
  it("finishes an event from the position's ledger, at the prices of its mint", async () => {
    const asked = [];
    const finished = await finishRebalanceFigures(
      [event()],
      context({
        historicalPrices: async (ev) => {
          asked.push(ev.blockNumber);
          return PRICES;
        },
      }),
    );
    const done = finished.get("0xmint");
    assert.deepEqual(done.beforeRebalance, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.afterRebalance, { amount0: 500, amount1: 495 });
    assert.equal(done.leftBetweenTries, null);
    assert.ok(close(done.historical.impermanentLossGainPct, IL_PCT));
    assert.equal("figuresDue" in done, false);
    assert.deepEqual(asked, [MINT]);
  });

  it("takes the prices and what started it from this install's log, and looks no price up", async () => {
    const logged = new Map([
      ["102", { prices: { price0: 2, price1: 3 }, trigger: "manual" }],
    ]);
    const finished = await finishRebalanceFigures(
      [event()],
      context({
        logged,
        historicalPrices: async () => {
          throw new Error("no lookup is due for a rebalance in the log");
        },
      }),
    );
    const done = finished.get("0xmint");
    // $2 and $3: 1,000 of WPLS was $2,000; 500 and 495 are $2,485.
    assert.ok(
      close(
        done.historical.impermanentLossGainPct,
        ((2485 - 2000) / 2485) * 100,
      ),
    );
    assert.equal(done.trigger, "manual");
  });

  it("applies the operator's price overrides to the log's prices, as the panels do", async () => {
    const restore = _setSinkForTests({ log: () => {} });
    let finished;
    try {
      finished = await finishRebalanceFigures(
        [event()],
        context({
          // The log recorded no price for the first coin.
          logged: new Map([
            ["102", { prices: { price0: 0, price1: 1 }, trigger: null }],
          ]),
          getConfig: (key) => (key === "priceOverride0" ? 1 : undefined),
          historicalPrices: async () => {
            throw new Error("the override stands in, so no lookup is due");
          },
        }),
      );
    } finally {
      restore();
    }
    const done = finished.get("0xmint");
    assert.ok(close(done.historical.impermanentLossGainPct, IL_PCT));
  });

  it("looks the prices up at the mint when the log's are not above zero", async () => {
    const finished = await finishRebalanceFigures(
      [event()],
      context({
        logged: new Map([
          ["102", { prices: { price0: undefined, price1: 1 }, trigger: null }],
        ]),
      }),
    );
    assert.ok(
      close(finished.get("0xmint").historical.impermanentLossGainPct, IL_PCT),
    );
  });

  it("keeps the event's own word on what started it over the log's", async () => {
    const finished = await finishRebalanceFigures(
      [event({ trigger: "out-of-range" })],
      context({
        logged: new Map([["102", { prices: PRICES, trigger: "manual" }]]),
      }),
    );
    assert.equal(finished.get("0xmint").trigger, "out-of-range");
  });

  it("stores the coins and a dash for Historical when the prices do not come back", async () => {
    for (const none of [null, { price0: 0, price1: 1 }]) {
      const finished = await finishRebalanceFigures(
        [event()],
        context({ historicalPrices: async () => none }),
      );
      const done = finished.get("0xmint");
      assert.deepEqual(done.afterRebalance, { amount0: 500, amount1: 495 });
      assert.deepEqual(done.historical, { impermanentLossGainPct: null });
      assert.equal("figuresDue" in done, false);
    }
  });

  it("leaves an event due while the position has no ledger, or its ledger is not built to the mint", async () => {
    // Waiting is no failure: nothing is reported as one.
    const failed = [];
    const onFinishFailure = (ev, err) => failed.push(err.message);
    const none = await finishRebalanceFigures(
      [event()],
      context({ ledger: null, onFinishFailure }),
    );
    assert.equal(none.size, 0);
    const behind = await finishRebalanceFigures(
      [event()],
      context({
        ledger: ledgerOf(REBALANCE.slice(0, 2), MINT - 1),
        onFinishFailure,
      }),
    );
    assert.equal(behind.size, 0);
    assert.deepEqual(failed, []);
    // Built to the mint's own block, it is finished.
    const reached = await finishRebalanceFigures([event()], context());
    assert.equal(reached.size, 1);
  });

  it("finishes with every figure unknown, and says so, when a ledger built past the mint holds no mint of the NFT", async () => {
    const told = [];
    const finished = await finishRebalanceFigures(
      [event({ newTokenId: "999", trigger: "manual" })],
      context({ onNoMint: (ev) => told.push(ev.newTokenId) }),
    );
    const done = finished.get("0xmint");
    assert.equal(done.beforeRebalance, null);
    assert.equal(done.afterRebalance, null);
    assert.equal(done.leftBetweenTries, null);
    assert.deepEqual(done.historical, { impermanentLossGainPct: null });
    assert.equal(done.trigger, "manual");
    assert.equal("figuresDue" in done, false);
    assert.deepEqual(told, ["999"]);
  });

  it("counts every try's swaps, and stores the coins that left between two of them", async () => {
    /*-
     *  A's first try sold 500 of WPLS for 490 of HEX and stopped. B's
     *  mint then used A's other 500 of WPLS. A's second try sold 245 of
     *  HEX for 240 of WPLS, and minted.
     */
    const ledger = ledgerOf([
      removal(100, "101", [[WPLS, 1000]]),
      swap(101, [WPLS, 500], [HEX, 490]),
      removal(105, "201", [
        [WPLS, 300],
        [PLSX, 300],
      ]),
      mint(107, "202", [
        [WPLS, 800],
        [PLSX, 300],
      ]),
      swap(200, [HEX, 245], [WPLS, 240]),
      mint(MINT, "102", [
        [WPLS, 240],
        [HEX, 245],
      ]),
    ]);
    const finished = await finishRebalanceFigures(
      [event()],
      context({ ledger }),
    );
    const done = finished.get("0xmint");
    assert.deepEqual(done.beforeRebalance, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.leftBetweenTries, { amount0: 500, amount1: 0 });
    assert.deepEqual(done.afterRebalance, { amount0: 240, amount1: 245 });
    // The 500 that stayed became 485.
    assert.ok(close(done.historical.impermanentLossGainPct, (-15 / 485) * 100));
  });

  it("leaves an event due when working it out throws, and finishes the rest", async () => {
    const failed = [];
    const finished = await finishRebalanceFigures(
      [event({ txHash: "0xbad", timestamp: 1 }), event()],
      context({
        historicalPrices: async (ev) => {
          if (ev.timestamp === 1) throw new Error("price service down");
          return PRICES;
        },
        onFinishFailure: (ev, err) => failed.push(format(ev.txHash, err)),
      }),
    );
    assert.deepEqual([...finished.keys()], ["0xmint"]);
    assert.equal(failed.length, 1);
    assert.match(failed[0], /0xbad .*price service down/);
  });

  it("passes over events that are not due, and anything that is no event", async () => {
    const finished = await finishRebalanceFigures(
      [null, 3, event({ figuresDue: undefined }), event({ figuresDue: false })],
      context(),
    );
    assert.equal(finished.size, 0);
    assert.equal((await finishRebalanceFigures(undefined, context())).size, 0);
  });
});

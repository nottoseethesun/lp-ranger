"use strict";

/**
 * @file test/bot-rebalance-figures.test.js
 * @description The end of a scan pass (`finishPassRebalanceFigures`,
 *   src/bot/bot-rebalance-figures.js): the Rebalance events still waiting
 *   for their Activity Log figures are finished from the position's LP
 *   Position Accounting Ledger, and written back to the pool's event
 *   cache, the bot's own list of events and the next status answer.
 *
 *   The ledger is a real file, in the ledgers' folder of the test
 *   process's own scan-cache folder. The epoch cache, the event cache and
 *   the price lookup are stood in for; the figures are worked out by the
 *   real code (src/bot/rebalance-activity-figures.js). The fixture
 *   rebalance is the one test/rebalance-activity-figures.test.js
 *   describes: position A's, to NFT 102 at block 201, whose swap sold 500
 *   of its 1,000 of WPLS for 495 of HEX. Its two coins have their real
 *   decimals, 18 and 8, and the ledger holds each amount in its coin's
 *   smallest unit, so figures worked out with the decimals swapped, at
 *   either step that hands them on, are far off.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const { format } = require("node:util");

/*-
 *  Refused outside the test runner, before the app loads: the step here
 *  takes no folder, so its ledgers are in the folder the scan-cache
 *  folder holds, which under `node --test` is this process's own and
 *  otherwise the install's.
 */
if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run test/bot-rebalance-figures.test.js with node --test: it would write the operator's LP Position Accounting Ledgers",
  );

const config = require("../src/lib/config");
const { _setSinkForTests } = require("../src/lib/log");
const { compositeKey } = require("../src/lib/bot-config-v2");
const {
  ledgerPath,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  WPLS,
  HEX,
  POOL,
  A,
  B,
  removal,
  mint,
  swap,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");

const WALLET = "0x1111111111111111111111111111111111111111";
const MINT = 201;
/*- NFT 101 was minted with 1,000 of WPLS and gave back the same: the
 *  swap's $5, -0.5% of the $1,000 minted. */
const IL_PCT = -0.5;
const IL_USD = -5;

/** What the stand-ins were asked, and what they answer. */
const calls = { hodlKeys: [], epochKeys: [], cacheWrites: [], prices: [] };
let lifetimeHodl = null;
let epochs = null;
let cacheWriteError = null;
let priceError = null;

const _origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "./epoch-cache")
    return {
      getCachedLifetimeHodl: (key) => {
        calls.hodlKeys.push(key);
        return lifetimeHodl;
      },
      getCachedEpochs: (key) => {
        calls.epochKeys.push(key);
        return epochs;
      },
    };
  if (id === "./pool-scanner")
    return {
      updateCachedEvents: async (_position, wallet, finished) => {
        if (cacheWriteError !== null) throw cacheWriteError;
        calls.cacheWrites.push({ wallet, finished });
      },
    };
  if (id === "./price-fetcher")
    return {
      fetchHistoricalPriceGecko: async (...args) => {
        calls.prices.push(args);
        if (priceError !== null) throw priceError;
        return { price0: 1, price1: 1 };
      },
    };
  if (id === "./logger")
    return {
      ..._origRequire.apply(this, arguments),
      scanLogCtx: () => ({
        t0Sym: "WPLS",
        t1Sym: "HEX",
        tokenIdStr: "102",
        tokenEmoji: "",
      }),
    };
  return _origRequire.apply(this, arguments);
};
delete require.cache[require.resolve("../src/bot/bot-rebalance-figures")];
const {
  finishPassRebalanceFigures,
} = require("../src/bot/bot-rebalance-figures");
Module.prototype.require = _origRequire;

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) =>
  compositeKey(config.CHAIN_NAME, WALLET, config.POSITION_MANAGER, tokenId);

const POSITION = Object.freeze({
  tokenId: "102",
  token0: WPLS,
  token1: HEX,
  decimals0: 18,
  decimals1: 8,
});

/** One whole coin of each, in its smallest unit. */
const WHOLE_WPLS = 10n ** 18n;
const WHOLE_HEX = 10n ** 8n;

/**
 * The pool's closed periods in the epoch cache: NFT 101's, which gave
 * back the 1,000 of WPLS it was minted with.
 */
const periods = () => ({
  closedEpochs: [
    {
      tokenId: "101",
      drained: { raw0: String(1000n * WHOLE_WPLS), raw1: "0" },
    },
  ],
  liveEpoch: null,
});

/** A's ledger for the fixture rebalance, built to a block. */
const ledger = (lastBlock = MINT) => ({
  schemaVersion: LEDGER_SCHEMA_VERSION,
  lastBlock,
  pool: POOL,
  entries: run({
    positions: [A, B],
    transactions: [
      mint(50, "101", [[WPLS, 1000n * WHOLE_WPLS]]),
      removal(100, "101", [[WPLS, 1000n * WHOLE_WPLS]]),
      swap(200, [WPLS, 500n * WHOLE_WPLS], [HEX, 495n * WHOLE_HEX]),
      mint(MINT, "102", [
        [WPLS, 500n * WHOLE_WPLS],
        [HEX, 495n * WHOLE_HEX],
      ]),
    ],
  }).entries[A.key],
});

/** This install's log entry for the fixture rebalance, at given prices. */
const loggedAt = (token0UsdPrice, token1UsdPrice) => ({
  chain: config.CHAIN_NAME,
  contract: config.POSITION_MANAGER,
  wallet: WALLET,
  newTokenId: "102",
  token0UsdPrice,
  token1UsdPrice,
  trigger: "manual",
});

/** A rebalance event waiting for its figures, as the scanner marks one. */
const due = (over = {}) => ({
  txHash: "0xmint",
  oldTokenId: "101",
  newTokenId: "102",
  blockNumber: MINT,
  timestamp: 1_700_000_000,
  figuresDue: true,
  ...over,
});

/** The pass's options, with what it publishes recorded. */
function passOpts(events, over = {}) {
  const published = [];
  return {
    published,
    events,
    position: POSITION,
    address: WALLET,
    epochKey: { pool: "the pool's epoch key" },
    botState: { _getConfig: () => undefined, poolAddress: "0xFROMPOLL" },
    updateState: (patch) => published.push(patch),
    readLog: () => [],
    ...over,
  };
}

describe("finishPassRebalanceFigures", () => {
  let logged;
  let restoreLog;

  beforeEach(() => {
    calls.hodlKeys.length = 0;
    calls.epochKeys.length = 0;
    calls.cacheWrites.length = 0;
    calls.prices.length = 0;
    lifetimeHodl = { poolAddress: "0xFROMCACHE" };
    epochs = periods();
    cacheWriteError = null;
    priceError = null;
    for (const id of ["101", "102"])
      fs.rmSync(ledgerPath(keyOf(id)), { force: true });
    logged = [];
    const keep = (...line) => logged.push(format(...line));
    restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });

  afterEach(() => restoreLog());

  it("does nothing when no event waits for its figures", async () => {
    writeLedger(keyOf("102"), ledger());
    const o = passOpts([due({ figuresDue: undefined })]);
    await finishPassRebalanceFigures(o);
    assert.deepEqual(calls.cacheWrites, []);
    assert.deepEqual(o.published, []);
    assert.deepEqual(logged, []);
  });

  it("finishes a waiting rebalance from the position's ledger, everywhere it is kept", async () => {
    writeLedger(keyOf("102"), ledger());
    const events = [due()];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);

    const done = events[0];
    assert.deepEqual(done.oldNftCoinsIn, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.oldNftCoinsOut, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.beforeRebalance, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.afterRebalance, { amount0: 500, amount1: 495 });
    assert.equal(done.leftBetweenTries, null);
    assert.ok(Math.abs(done.historical.impermanentLossGainPct - IL_PCT) < 1e-9);
    assert.ok(Math.abs(done.historical.impermanentLossGainUsd - IL_USD) < 1e-9);
    assert.equal("figuresDue" in done, false);
    // The old NFT's period, from the pool's epoch cache.
    assert.deepEqual(calls.epochKeys, [{ pool: "the pool's epoch key" }]);
    // The pool's event cache, by the event's transaction.
    assert.equal(calls.cacheWrites.length, 1);
    assert.equal(calls.cacheWrites[0].wallet, WALLET);
    assert.deepEqual(calls.cacheWrites[0].finished.get("0xmint"), done);
    // The next status answer.
    assert.deepEqual(o.published, [{ rebalanceEvents: [done] }]);
    assert.ok(
      logged.some(
        (l) =>
          l.includes("WPLS/HEX NFT #101 → #102") &&
          l.includes("Activity Log figures finished") &&
          l.includes('old NFT\'s coins in {"amount0":1000,"amount1":0}') &&
          l.includes("left between tries none") &&
          l.includes("Historical -0.5000% ($-5.00)"),
      ),
      logged.join("\n"),
    );
  });

  it("prices at the mint in the pool the epoch cache names, else the pool the poll read", async () => {
    writeLedger(keyOf("102"), ledger());
    await finishPassRebalanceFigures(passOpts([due()]));
    assert.deepEqual(calls.hodlKeys, [{ pool: "the pool's epoch key" }]);
    assert.equal(calls.prices[0][0], "0xFROMCACHE");
    assert.equal(calls.prices[0][1], 1_700_000_000);
    assert.deepEqual(calls.prices[0][2], {
      token0Address: WPLS,
      token1Address: HEX,
      blockNumber: MINT,
    });

    lifetimeHodl = null;
    await finishPassRebalanceFigures(passOpts([due()]));
    assert.equal(calls.prices[1][0], "0xFROMPOLL");
    /*-
     *  With no epoch key, the cache is not asked at all, so the old NFT
     *  has no period to give its coins out, and the event waits for one.
     */
    const waiting = [due()];
    await finishPassRebalanceFigures(passOpts(waiting, { epochKey: null }));
    assert.equal(calls.hodlKeys.length, 2);
    assert.equal(calls.epochKeys.length, 2);
    assert.equal(calls.prices.length, 2);
    assert.equal(waiting[0].figuresDue, true);
  });

  it("leaves the events due, and says why, while the epoch cache holds no closed period for their old NFT", async () => {
    writeLedger(keyOf("102"), ledger());
    epochs = { closedEpochs: [], liveEpoch: null };
    const events = [due()];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);
    assert.equal(events[0].figuresDue, true);
    assert.deepEqual(calls.cacheWrites, []);
    assert.deepEqual(o.published, []);
    assert.ok(
      logged.some((l) =>
        l.includes(
          "1 Rebalance entry still waits for Activity Log figures: the epoch cache holds no closed period for its old NFT yet. The next scan pass tries again.",
        ),
      ),
      logged.join("\n"),
    );
    // Once the epoch rebuild has built it, the event is finished.
    epochs = periods();
    await finishPassRebalanceFigures(o);
    assert.equal("figuresDue" in events[0], false);
  });

  it("takes the coins another wallet paid into the old NFT from the Lifetime results, the mint of an NFT sent here among them, and none paid into another NFT", async () => {
    // NFT 101 was minted in another wallet: its mint is in no ledger.
    writeLedger(keyOf("102"), {
      ...ledger(),
      entries: run({
        positions: [A, B],
        transactions: [
          removal(100, "101", [[WPLS, 1000n * WHOLE_WPLS]]),
          swap(200, [WPLS, 500n * WHOLE_WPLS], [HEX, 495n * WHOLE_HEX]),
          mint(MINT, "102", [
            [WPLS, 500n * WHOLE_WPLS],
            [HEX, 495n * WHOLE_HEX],
          ]),
        ],
      }).entries[A.key],
    });
    const raw = (n) => String(n * WHOLE_WPLS);
    lifetimeHodl = {
      poolAddress: "0xFROMCACHE",
      deposits: [
        { tokenId: "101", raw0: raw(1000n), raw1: "0", mint: true },
        { tokenId: "88", raw0: raw(7n), raw1: "0" },
      ],
    };
    const events = [due()];
    await finishPassRebalanceFigures(passOpts(events));
    assert.deepEqual(events[0].oldNftCoinsIn, { amount0: 1000, amount1: 0 });
    assert.ok(
      Math.abs(events[0].historical.impermanentLossGainUsd - IL_USD) < 1e-9,
    );
  });

  it("finishes with unknown figures, and says why, when the old NFT's period does not hold the coins its liquidity gave back", async () => {
    writeLedger(keyOf("102"), ledger());
    epochs = { closedEpochs: [{ tokenId: "101" }], liveEpoch: null };
    const events = [due()];
    await finishPassRebalanceFigures(passOpts(events));
    assert.deepEqual(events[0].historical, {
      impermanentLossGainPct: null,
      impermanentLossGainUsd: null,
    });
    assert.equal("figuresDue" in events[0], false);
    assert.ok(
      logged.some(
        (l) =>
          l.includes("WPLS/HEX NFT #101 → #102") &&
          l.includes(
            "the epoch cache's period for NFT #101 does not hold the coins its liquidity gave back, so the rebalance's Activity Log figures stay unknown; Reload Current Position works them out",
          ),
      ),
      logged.join("\n"),
    );
  });

  it("takes the prices and what started it from this install's rebalance log", async () => {
    writeLedger(keyOf("102"), ledger());
    const events = [due()];
    await finishPassRebalanceFigures(
      passOpts(events, { readLog: () => [loggedAt(2, 3)] }),
    );
    assert.deepEqual(calls.prices, []);
    assert.equal(events[0].trigger, "manual");
    // $2 and $3: the $2,000 minted became $2,485.
    assert.ok(
      Math.abs(events[0].historical.impermanentLossGainPct - 24.25) < 1e-9,
    );
    assert.ok(
      Math.abs(events[0].historical.impermanentLossGainUsd - 485) < 1e-9,
    );
  });

  it("takes the operator's own price where the log's is zero, as the panels do", async () => {
    /*-
     *  The log recorded no price for WPLS, as when no service had one,
     *  and the operator saved one with Edit Prices. Without the
     *  operator's settings handed on, the figure would be priced from a
     *  lookup at the mint instead, unlike the Current and Lifetime panels.
     */
    writeLedger(keyOf("102"), ledger());
    const events = [due()];
    await finishPassRebalanceFigures(
      passOpts(events, {
        readLog: () => [loggedAt(0, 3)],
        botState: {
          _getConfig: (k) => (k === "priceOverride0" ? 2 : undefined),
          poolAddress: "0xFROMPOLL",
        },
      }),
    );
    assert.deepEqual(calls.prices, []);
    assert.ok(
      Math.abs(events[0].historical.impermanentLossGainPct - 24.25) < 1e-9,
    );
  });

  it("reads the ledger named for the NFT the position has now", async () => {
    writeLedger(keyOf("102"), ledger());
    // The pass was handed the position as it was before the rebalance.
    const events = [due()];
    await finishPassRebalanceFigures(
      passOpts(events, {
        position: { ...POSITION, tokenId: "101" },
        botState: {
          activePosition: { tokenId: "102" },
          poolAddress: "0xFROMPOLL",
        },
      }),
    );
    assert.equal("figuresDue" in events[0], false);
    // With no bot state, the position the pass was handed names it.
    const again = [due()];
    await finishPassRebalanceFigures(passOpts(again, { botState: undefined }));
    assert.equal("figuresDue" in again[0], false);
  });

  it("leaves the events due, and says how many wait, while the ledger is not built to their mint", async () => {
    // No ledger yet: the wallet's ledgers wait for another position's scan.
    const events = [due(), due({ txHash: "0xlater", blockNumber: MINT + 50 })];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);
    assert.equal(events[0].figuresDue, true);
    assert.deepEqual(calls.cacheWrites, []);
    assert.deepEqual(o.published, []);
    assert.ok(
      logged.some((l) =>
        l.includes(
          "2 Rebalance entries still wait for Activity Log figures: the position's LP Position Accounting Ledger is not built to their mint yet",
        ),
      ),
      logged.join("\n"),
    );

    // Built to the first one's mint, and not to the second's.
    logged.length = 0;
    writeLedger(keyOf("102"), ledger());
    await finishPassRebalanceFigures(o);
    assert.equal("figuresDue" in events[0], false);
    assert.equal(events[1].figuresDue, true);
    assert.ok(
      logged.some((l) =>
        l.includes(
          "1 Rebalance entry still waits for Activity Log figures: the position's LP Position Accounting Ledger is not built to its mint yet",
        ),
      ),
      logged.join("\n"),
    );
  });

  it("leaves the events due while the position's ledger is marked to be built again, and finishes them once it is built", async () => {
    // Built past the mint, but marked, as Reload Current Position leaves it.
    writeLedger(keyOf("102"), { ...ledger(), rebuildRequested: true });
    const events = [due()];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);
    assert.equal(events[0].figuresDue, true);
    assert.deepEqual(calls.cacheWrites, []);

    // Built again, unmarked.
    writeLedger(keyOf("102"), ledger());
    await finishPassRebalanceFigures(o);
    assert.equal("figuresDue" in events[0], false);
  });

  it("finishes with unknown figures, and says why, when a ledger built past the mint holds no mint of the NFT", async () => {
    writeLedger(keyOf("102"), ledger());
    const events = [due({ oldTokenId: "102", newTokenId: "999" })];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);
    assert.equal(events[0].beforeRebalance, null);
    assert.deepEqual(events[0].historical, {
      impermanentLossGainPct: null,
      impermanentLossGainUsd: null,
    });
    assert.equal("figuresDue" in events[0], false);
    assert.equal(o.published.length, 1);
    assert.ok(
      logged.some(
        (l) =>
          l.includes("WPLS/HEX NFT #102 → #999") &&
          l.includes(
            "the position's LP Position Accounting Ledger is built past this rebalance and holds no mint of NFT #999, so its Activity Log figures stay unknown",
          ),
      ),
      logged.join("\n"),
    );
  });

  it("leaves one event due when working it out fails, says why, and finishes the others", async () => {
    writeLedger(keyOf("102"), ledger());
    priceError = new Error("price service down");
    /*-
     *  The first needs a price, which does not come back. The second,
     *  whose NFT the ledger holds no mint of, needs none, and is finished
     *  with its figures unknown.
     */
    const events = [
      due(),
      due({ txHash: "0xother", oldTokenId: "102", newTokenId: "999" }),
    ];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);
    assert.equal(events[0].figuresDue, true);
    assert.equal("figuresDue" in events[1], false);
    assert.equal(calls.cacheWrites.length, 1);
    assert.deepEqual([...calls.cacheWrites[0].finished.keys()], ["0xother"]);
    assert.deepEqual(o.published, [
      { rebalanceEvents: [events[0], events[1]] },
    ]);
    assert.ok(
      logged.some(
        (l) =>
          l.includes("NFT #101 → #102") &&
          l.includes(
            "Activity Log figures not finished this pass, left for the next: price service down",
          ),
      ),
      logged.join("\n"),
    );
    // No line says the ledger is behind: it is not.
    assert.ok(!logged.some((l) => l.includes("still wait")));
  });

  it("leaves the events due, and does not throw, when writing them fails", async () => {
    writeLedger(keyOf("102"), ledger());
    cacheWriteError = new Error("disk full");
    const events = [due()];
    const o = passOpts(events);
    await finishPassRebalanceFigures(o);
    assert.equal(events[0].figuresDue, true);
    assert.deepEqual(o.published, []);
    assert.ok(
      logged.some((l) =>
        l.includes(
          "WPLS/HEX: Activity Log figures not finished this pass, left for the next: disk full",
        ),
      ),
      logged.join("\n"),
    );
  });
});

"use strict";

/**
 * @file test/bot-rebalance-figures-more-than-one.test.js
 * @description The end of a scan pass (`finishPassRebalanceFigures`,
 *   src/bot/bot-rebalance-figures.js) for a Rebalance entry from a pool
 *   that held more than one of the wallet's positions at once: its
 *   record is finished with the mark `moreThanOnePositionInPool` and no
 *   figure, everywhere it is kept, no price is asked for it, and the log
 *   names the NFT that was opened and the one that still held its coins.
 *
 *   Set up as test/bot-rebalance-figures.test.js is: the ledger is a
 *   real file, in the ledgers' folder of the test process's own
 *   scan-cache folder, and the epoch cache, the event cache and the
 *   price lookup are stood in for. Position A's owner opened NFT 102 by
 *   hand, with 5 of HEX, while NFT 101 still held its 1,000 of WPLS:
 *   nothing came out of the position between the two mints.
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
    "Run test/bot-rebalance-figures-more-than-one.test.js with node --test: it would write the operator's LP Position Accounting Ledgers",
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
  mint,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");

const WALLET = "0x1111111111111111111111111111111111111111";
const MINT = 201;

/** One whole coin of each, in its smallest unit. */
const WHOLE_WPLS = 10n ** 18n;
const WHOLE_HEX = 10n ** 8n;

/** What the stand-ins were asked. */
const calls = { cacheWrites: [], prices: [] };

/*-
 *  TEST-ONLY global swap: the step under test requires the epoch cache,
 *  the event cache, the price lookup and the logger by name and takes no
 *  stand-ins for them, so they are served from here while it loads. Put
 *  back pristine in the `finally` below, once it has loaded.
 *
 *  The epoch cache holds NFT 101's closed period, with the 1,000 of WPLS
 *  it gave back when it was emptied later. So nothing but the mark keeps
 *  a figure from being worked out, and a price from being asked.
 */
const _origRequire = Module.prototype.require;
let finishPassRebalanceFigures;
Module.prototype.require = function (id) {
  if (id === "./epoch-cache")
    return {
      getCachedLifetimeHodl: () => ({ poolAddress: "0xFROMCACHE" }),
      getCachedEpochs: () => ({
        closedEpochs: [
          {
            tokenId: "101",
            drained: { raw0: String(1000n * WHOLE_WPLS), raw1: "0" },
          },
        ],
        liveEpoch: null,
      }),
    };
  if (id === "./pool-scanner")
    return {
      updateCachedEvents: async (_position, wallet, finished) => {
        calls.cacheWrites.push({ wallet, finished });
      },
    };
  if (id === "./price-fetcher")
    return {
      fetchHistoricalPriceGecko: async (...args) => {
        calls.prices.push(args);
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
try {
  delete require.cache[require.resolve("../src/bot/bot-rebalance-figures")];
  ({
    finishPassRebalanceFigures,
  } = require("../src/bot/bot-rebalance-figures"));
} finally {
  Module.prototype.require = _origRequire;
}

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

/** A's ledger: NFT 102 opened while NFT 101 still held its coins. */
const ledger = () => ({
  schemaVersion: LEDGER_SCHEMA_VERSION,
  lastBlock: MINT,
  pool: POOL,
  entries: run({
    positions: [A, B],
    transactions: [
      mint(50, "101", [[WPLS, 1000n * WHOLE_WPLS]]),
      mint(MINT, "102", [[HEX, 5n * WHOLE_HEX]]),
    ],
  }).entries[A.key],
});

/** The rebalance event, waiting for its figures. */
const due = () => ({
  txHash: "0xmint",
  oldTokenId: "101",
  newTokenId: "102",
  blockNumber: MINT,
  timestamp: 1_700_000_000,
  figuresDue: true,
});

describe("finishPassRebalanceFigures, for a pool that held more than one position", () => {
  let logged;
  let restoreLog;

  beforeEach(() => {
    calls.cacheWrites.length = 0;
    calls.prices.length = 0;
    for (const id of ["101", "102"])
      fs.rmSync(ledgerPath(keyOf(id)), { force: true });
    writeLedger(keyOf("102"), ledger());
    logged = [];
    const keep = (...line) => logged.push(format(...line));
    restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });

  afterEach(() => restoreLog());

  /** Run the pass over the one waiting event. */
  async function pass() {
    const events = [due()];
    const published = [];
    await finishPassRebalanceFigures({
      events,
      position: POSITION,
      address: WALLET,
      epochKey: { pool: "the pool's epoch key" },
      botState: { _getConfig: () => undefined, poolAddress: "0xFROMPOLL" },
      updateState: (patch) => published.push(patch),
      readLog: () => [],
    });
    return { done: events[0], published };
  }

  it("finishes the entry with its mark and no figure, everywhere it is kept", async () => {
    const { done, published } = await pass();
    assert.equal(done.moreThanOnePositionInPool, true);
    assert.deepEqual(done.historical, {
      impermanentLossGainPct: null,
      impermanentLossGainUsd: null,
    });
    assert.equal(done.oldNftCoinsIn, null);
    assert.equal(done.oldNftCoinsOut, null);
    assert.equal("figuresDue" in done, false);
    // The pool's event cache, by the event's transaction.
    assert.equal(calls.cacheWrites.length, 1);
    assert.deepEqual(calls.cacheWrites[0].finished.get("0xmint"), done);
    // The next status answer.
    assert.deepEqual(published, [{ rebalanceEvents: [done] }]);
  });

  it("asks no price for it", async () => {
    await pass();
    assert.deepEqual(calls.prices, []);
  });

  it("says in the log which NFT was opened while which still held its coins, in one line", async () => {
    await pass();
    const lines = logged.filter((l) => l.includes("NFT #101 → #102"));
    assert.equal(lines.length, 1, logged.join("\n"));
    assert.ok(lines[0].includes("WPLS/HEX NFT #101 → #102"), lines[0]);
    assert.ok(lines[0].includes("no Activity Log figure"), lines[0]);
    assert.ok(
      lines[0].includes(
        "NFT #102 was opened while NFT #101 still held its coins",
      ),
      lines[0],
    );
    assert.ok(
      lines[0].includes('The entry reads "(> 1 position per pool)".'),
      lines[0],
    );
    assert.ok(!lines[0].includes("Activity Log figures finished"), lines[0]);
  });
});

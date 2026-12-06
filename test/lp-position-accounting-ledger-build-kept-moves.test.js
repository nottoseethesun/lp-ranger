"use strict";

/**
 * @file test/lp-position-accounting-ledger-build-kept-moves.test.js
 * @description A build of a wallet's LP Position Accounting Ledgers from
 *   the first mint, over the wallet's moves kept in the scan cache
 *   (`buildWalletLedgers`, src/bot/lp-position-accounting-ledger-build.js;
 *   src/bot/wallet-moves-cache.js).
 *
 *   Reload Current Position marks its position's ledger to be built again,
 *   and a newly managed position has no ledger: either makes the next
 *   build start from the first mint. That build reads from the chain only
 *   the blocks the kept moves do not hold, none once they hold the first
 *   mint, and re-runs the rules over what is kept. Its ledgers are the
 *   ones one read of the chain gives, and each entry that comes out the
 *   same as before keeps its price, so no figure loses its dollars while
 *   the price services are asked for what is new.
 *
 *   The wallet, its two positions, their chain and their records are
 *   shared with the build's other tests (test/helpers/ledger-build-fixtures.js).
 *   Every folder is the test's own (`makeTestTempFolder`); the records
 *   and the kept moves are in the test process's own scan-cache folder.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { handleFileProblemsWith } = require("../src/lib/file-problem");
const {
  readLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  ENTRY_KINDS,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const { walletMovesCachePath } = require("../src/bot/wallet-moves-cache");
const {
  WALLET,
  keyOf,
  positionA,
  positionB,
  forgetRecords,
  buildWith,
  chainToTheStops,
} = require("./helpers/ledger-build-fixtures");

describe("a build from the first mint over the wallet's kept moves", () => {
  let dir;
  let told;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-build-kept");
    told = [];
    handleFileProblemsWith((words) => told.push(words));
    const quiet = () => {};
    restoreLog = _setSinkForTests({ log: quiet, warn: quiet, error: quiet });
  });

  afterEach(() => {
    handleFileProblemsWith(null);
    restoreLog();
    forgetRecords();
  });

  /** Build the ledgers of the managed positions given, in a folder. */
  const build = (chain, positions, folder = dir) =>
    buildWith(chain, positions, { dir: folder });

  /** Every ledger's entries, by its key. */
  const entriesIn = (folder, keys) =>
    Object.fromEntries(keys.map((k) => [k, readLedger(k, folder).entries]));

  /** Forget the wallet's kept moves, so the next build reads the chain. */
  const forgetMoves = () =>
    fs.rmSync(walletMovesCachePath(config.CHAIN_NAME, WALLET), {
      force: true,
    });

  const KEYS = [keyOf("101"), keyOf("201")];

  it("reads none of the chain's past blocks after Reload Current Position marks a ledger, and gives the same ledgers", async () => {
    const chain = chainToTheStops();
    const first = await build(chain, [positionA(false), positionB()]);
    assert.equal(first.full, true);
    const ledgers = entriesIn(dir, KEYS);
    // Reload Current Position's mark on A's ledger.
    writeLedger(
      keyOf("101"),
      { ...readLedger(keyOf("101"), dir), rebuildRequested: true },
      dir,
    );
    const reads = chain.requests.getLogs;
    const asked = chain.requests.getTransaction;

    const again = await build(chain, [positionA(false), positionB()]);

    assert.equal(again.built, true, again.why);
    assert.equal(again.full, true);
    assert.equal(chain.requests.getLogs, reads, "no block read again");
    assert.equal(chain.requests.getTransaction, asked, "no sender asked again");
    assert.deepEqual(entriesIn(dir, KEYS), ledgers);
    assert.equal(readLedger(keyOf("101"), dir).rebuildRequested, undefined);
    assert.deepEqual(told, []);
  });

  it("reads only the blocks before the kept start for a newly managed position older than the rest, and gives the ledgers one read of the chain gives", async () => {
    const chain = chainToTheStops();
    // B alone first: its first mint, block 70, starts the kept moves.
    await build(chain, [positionB()]);
    const reads = chain.requests.getLogs;

    // A, first minted at block 60, is now managed too.
    const r = await build(chain, [positionA(false), positionB()]);

    assert.equal(r.built, true, r.why);
    assert.equal(r.full, true);
    assert.equal(r.fromBlock, 60);
    assert.equal(
      chain.requests.getLogs - reads,
      3,
      "only blocks 60 to 69: one stretch, three ways",
    );
    const kept = entriesIn(dir, KEYS);

    forgetMoves();
    const fresh = makeTestTempFolder("ledger-build-kept-fresh");
    await build(chain, [positionA(false), positionB()], fresh);
    assert.deepEqual(kept, entriesIn(fresh, KEYS));
    assert.deepEqual(told, []);
  });

  it("keeps the price of each entry that comes out the same, and asks for none of them again", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    // The price pass's work: a dollar figure on each priced entry.
    let n = 0;
    const priced = {};
    for (const key of KEYS) {
      const ledger = readLedger(key, dir);
      const entries = ledger.entries.map((e) =>
        "usd" in e || !_isPriced(e) ? e : { ...e, usd: (n += 1) },
      );
      priced[key] = entries;
      writeLedger(key, { ...ledger, entries }, dir);
    }
    assert.ok(n > 0, "the chain holds money put in");
    writeLedger(
      keyOf("201"),
      { ...readLedger(keyOf("201"), dir), rebuildRequested: true },
      dir,
    );

    const again = await build(chain, [positionA(false), positionB()]);

    assert.equal(again.full, true);
    assert.deepEqual(entriesIn(dir, KEYS), priced);
  });
});

/** Whether an entry is money put in or taken out, which has a price. */
function _isPriced(e) {
  return ENTRY_KINDS[e.kind].priced === true;
}

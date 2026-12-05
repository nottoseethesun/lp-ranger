"use strict";

/**
 * @file test/lp-position-accounting-ledger-build-reads.test.js
 * @description What a build of a wallet's LP Position Accounting Ledgers
 *   reads from the chain where a plain chain would not show it
 *   (`buildWalletLedgers`, src/bot/lp-position-accounting-ledger-build.js):
 *   the chain's head moving on while it reads; the wallet's coins in no
 *   ledger, which it works out from the wallet's balance; deposits that
 *   wait of two coins, landing out of turn; and a transfer of nothing.
 *
 *   Each of these, got wrong, either moves coins between the wrong
 *   ledgers, which only Reload Current Position puts right, or writes a
 *   file its check refuses, a file failure that stops LP Ranger at every
 *   scan pass. So each case reads the files back, and no case may see a
 *   file failure told.
 *
 *   The wallet, its two positions, their chain and their records are
 *   shared with the build's other tests (test/helpers/ledger-build-fixtures.js).
 *   Every folder is the test's own (`makeTestTempFolder`), and the records
 *   are in the test process's own scan-cache folder.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { handleFileProblemsWith } = require("../src/lib/file-problem");
const {
  readLedger,
  ledgerProblems,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  readWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");
const {
  WALLET,
  OWNER,
  WPLS,
  PLSX,
  keyOf,
  positionA,
  positionB,
  forgetRecords,
  buildWith,
  chainToTheStops,
  runAgain,
  brief,
} = require("./helpers/ledger-build-fixtures");

describe("what a build of a wallet's ledgers reads", () => {
  let dir;
  let told;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-build-reads");
    told = [];
    handleFileProblemsWith((words) => told.push(words));
    const logged = [];
    // A log call hands its words and what fills them in apart.
    const keep = (...line) => logged.push(format(...line));
    restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });

  afterEach(() => {
    handleFileProblemsWith(null);
    restoreLog();
    forgetRecords();
  });

  /** Build the ledgers of the managed positions given. */
  const build = (chain, positions, o = {}) =>
    buildWith(chain, positions, { dir, ...o });

  /** A ledger's entries at a block, as the tests read one. */
  const entriesAt = (key, block) =>
    readLedger(key, dir)
      .entries.filter((e) => e.block === block)
      .map(brief);

  it("reads the wallet's balance at the block it builds to, for the wallet, through its provider, though the head moves on", async () => {
    /*-
     *  The wallet holds 200 of WPLS beyond what its positions' first
     *  mints used: coins in no ledger. A's mint at block 201 needs 300 of
     *  WPLS beyond its own, and takes those 200 first, then 100 of B's.
     *  The build works the 200 out from the wallet's balance at the block
     *  it builds to, which it reads after its window's logs. A deposit of
     *  50 lands at block 202 while it reads them: read at the head, the
     *  balance would count it among the coins in no ledger, and A would
     *  take 50 fewer of B's. Read for any other holder, the 200 would be
     *  lost, and A would take all 300 of B's.
     */
    const chain = chainToTheStops();
    chain.holds(WPLS, 200);
    runAgain(chain);
    let late = null;
    const movingHead = {
      ...chain.provider,
      async getLogs(filter) {
        const logs = await chain.provider.getLogs(filter);
        if (late === null)
          late = chain.tx(202, OWNER, [[WPLS, "in", 50, OWNER]]);
        return logs;
      },
    };

    const r = await build(chain, [positionA(true), positionB()], {
      provider: movingHead,
    });

    assert.equal(r.built, true, r.why);
    assert.equal(r.toBlock, 201);
    assert.deepEqual(entriesAt(keyOf("102"), 201), [
      ["fromAnotherPosition", 201, "WPLS", 100],
      ["foundInWallet", 201, "WPLS", 200],
      ["intoPosition", 201, "WPLS", 645],
      ["intoPosition", 201, "HEX", 642],
    ]);
    assert.deepEqual(entriesAt(keyOf("201"), 201), [
      ["toAnotherPosition", 201, "WPLS", 100],
    ]);

    // The next build reads on, and adds the late deposit once.
    const next = await build(chain, [positionA(true), positionB()]);
    assert.equal(next.fromBlock, 202);
    assert.equal(next.toBlock, 202);
    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [{ coin: WPLS, amount: "50", txHash: late, block: 202 }],
    );
    assert.deepEqual(told, []);
  });

  it("writes the wallet's deposits that wait oldest first, when two coins' deposits land out of turn", async () => {
    /*-
     *  The rules answer the deposits that wait coin by coin: here WPLS's
     *  two, then PLSX's one, which landed between them. The wallet's file
     *  must hold them in block order, or its check refuses the write.
     */
    const chain = chainToTheStops();
    const first = chain.tx(150, OWNER, [[WPLS, "in", 60, OWNER]]);
    const between = chain.tx(160, OWNER, [[PLSX, "in", 40, OWNER]]);
    const last = chain.tx(170, OWNER, [[WPLS, "in", 25, OWNER]]);

    const r = await build(chain, [positionA(false), positionB()]);

    assert.equal(r.built, true, r.why);
    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [
        { coin: WPLS, amount: "60", txHash: first, block: 150 },
        { coin: PLSX, amount: "40", txHash: between, block: 160 },
        { coin: WPLS, amount: "25", txHash: last, block: 170 },
      ],
    );
    assert.deepEqual(ledgerProblems(dir), []);
    assert.deepEqual(told, []);
  });

  it("keeps no deposit for a transfer of nothing, in or out, as address-poisoning spam sends", async () => {
    /*-
     *  Anyone can send the wallet a transfer of 0 of a coin, or move 0 of
     *  the wallet's own, which spam does to put a look-alike address in
     *  its history. Kept as a deposit that waits, the one in would be
     *  written as an amount of "0", which the file's check refuses.
     */
    const chain = chainToTheStops();
    chain.tx(150, OWNER, [[WPLS, "in", 0, OWNER]]);
    chain.tx(151, OWNER, [[WPLS, "out", 0, OWNER]]);

    const r = await build(chain, [positionA(false), positionB()]);

    assert.equal(r.built, true, r.why);
    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [],
    );
    for (const key of [keyOf("101"), keyOf("201")])
      for (const block of [150, 151])
        assert.deepEqual(entriesAt(key, block), [], `${key} at ${block}`);
    assert.deepEqual(ledgerProblems(dir), []);
    assert.deepEqual(told, []);
  });
});

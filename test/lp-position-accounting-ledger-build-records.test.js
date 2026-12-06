"use strict";

/**
 * @file test/lp-position-accounting-ledger-build-records.test.js
 * @description A build of a wallet's LP Position Accounting Ledgers knows
 *   each managed position from what is recorded of it, never from another
 *   position's bot state (`buildWalletLedgers`,
 *   src/bot/lp-position-accounting-ledger-build.js; the thirty-third
 *   audit's bugs 1 and 3):
 *
 *   - a position saved as managed whose bot loop has not started is
 *     covered all the same, from its ledger and its records;
 *   - the NFT a transaction went into comes from the position's records
 *     by the transaction: a compound's record, a rebalance's record, and,
 *     for another position's rebalance read before its record is written,
 *     one read of the NFTs that block minted to the wallet;
 *   - a position whose history holds no first mint is waited for, and
 *     named;
 *   - whichever position's pass builds them, the ledgers are the same;
 *   - a position that leaves the managed list has its ledger marked, and
 *     once managed again its ledger is built anew from the blockchain,
 *     both tries of its rebalance in it (bug 2).
 *
 *   The wallet, its two positions, their chain and their records are
 *   shared with the build's other tests (test/helpers/ledger-build-fixtures.js).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { writePositionRecords } = require("../src/lib/util/position-records");
const {
  readLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  renameLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  WALLET,
  POOL_A,
  POOL_B,
  ROUTER,
  WPLS,
  HEX,
  PLSX,
  keyOf,
  positionA,
  positionB,
  writeRecords,
  forgetRecords,
  buildWith,
  chainToTheStops,
  runAgain,
  brief,
} = require("./helpers/ledger-build-fixtures");

/** The faked chain's provider, counting its reads of the position manager's logs. */
function countingManagerReads(chain) {
  const reads = [];
  const provider = {
    ...chain.provider,
    async getLogs(filter) {
      if (filter.address === config.POSITION_MANAGER)
        reads.push(filter.fromBlock);
      return chain.provider.getLogs(filter);
    },
  };
  return { provider, reads };
}

/** A ledger's entries from a block on, as the tests read them, each with its NFT. */
const from = (ledger, block) =>
  ledger.entries
    .filter((e) => e.block >= block)
    .map((e) => [...brief(e), e.tokenId]);

describe("the positions a wallet's ledgers know, from their records", () => {
  let dir;
  let recordsDir;
  let logged;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-build-records");
    recordsDir = makeTestTempFolder("ledger-build-records-own");
    logged = [];
    // A log call hands its words and what fills them in apart.
    const keep = (...line) => logged.push(format(...line));
    restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });

  afterEach(() => {
    restoreLog();
    forgetRecords();
  });

  it("covers a managed position whose bot loop has not started: its compound goes into its own ledger, under the NFT its compound record names, with no read of the block's mints", async () => {
    const chain = chainToTheStops();
    const a = positionA(false);
    const b = positionB();
    await buildWith(chain, [a, b], { dir, recordsDir });
    // B's compound, which no scan pass of B has read since.
    chain.tx(300, WALLET, [
      [WPLS, "in", 7, POOL_B],
      [PLSX, "in", 3, POOL_B],
    ]);
    const deposit = chain.tx(301, WALLET, [
      [WPLS, "out", 7, POOL_B],
      [PLSX, "out", 3, POOL_B],
    ]);
    writePositionRecords(
      {
        [keyOf("201")]: {
          compoundHistory: [{ txHash: deposit, tokenId: "201" }],
        },
      },
      recordsDir,
    );
    /*-
     *  LP Ranger has just started: A's loop is up and its pass builds,
     *  B's has not started, and B's pool's history stands where its last
     *  scan left it.
     */
    await writeRecords(chain, [a]);
    await writeRecords(chain, [b], { scannedTo: 105 });
    const { provider, reads } = countingManagerReads(chain);

    const r = await buildWith(chain, [a, b], {
      dir,
      recordsDir,
      provider,
      unrecorded: [a, b],
    });

    assert.equal(r.built, true, r.why);
    assert.equal(r.fromBlock, 106);
    assert.deepEqual(from(readLedger(keyOf("201"), dir), 300), [
      ["fromPosition", 300, "WPLS", 7, "201"],
      ["fromPosition", 300, "PLSX", 3, "201"],
      ["intoPosition", 301, "WPLS", 7, "201"],
      ["intoPosition", 301, "PLSX", 3, "201"],
    ]);
    assert.deepEqual(reads, [], "no read of the NFTs a block minted");
  });

  it("names the NFT another position's rebalance minted, before its record is written, from one read of that block's mints", async () => {
    const chain = chainToTheStops();
    const a = positionA(false);
    const b = positionB();
    await buildWith(chain, [a, b], { dir, recordsDir });
    // B's rebalance mints NFT 202 with the coins its removal at 105 freed.
    const mint = chain.tx(302, WALLET, [
      [WPLS, "out", 300, POOL_B],
      [PLSX, "out", 300, POOL_B],
    ]);
    chain.mintNft(mint, 302, "202", config.POSITION_MANAGER);
    // A's pass builds before B's record of the rebalance is written.
    await writeRecords(chain, [a]);
    await writeRecords(chain, [b], { scannedTo: 105 });
    const { provider, reads } = countingManagerReads(chain);

    const r = await buildWith(chain, [a, b], {
      dir,
      recordsDir,
      provider,
      unrecorded: [a, b],
    });

    assert.equal(r.built, true, r.why);
    assert.deepEqual(from(readLedger(keyOf("201"), dir), 302), [
      ["intoPosition", 302, "WPLS", 300, "202"],
      ["intoPosition", 302, "PLSX", 300, "202"],
    ]);
    assert.deepEqual(reads, [302], "one read, of the mint's block");

    // With the rebalance recorded and B at its new key, no such read.
    const recorded = {
      ...positionB(),
      tokenId: "202",
      rebalances: [["201", "202", 302]],
    };
    const again = countingManagerReads(chain);
    const fresh = makeTestTempFolder("ledger-build-records-fresh");
    const whole = await buildWith(chain, [a, recorded], {
      dir: fresh,
      recordsDir,
      provider: again.provider,
    });
    assert.equal(whole.full, true, whole.why);
    assert.deepEqual(from(readLedger(keyOf("202"), fresh), 302), [
      ["intoPosition", 302, "WPLS", 300, "202"],
      ["intoPosition", 302, "PLSX", 300, "202"],
    ]);
    assert.deepEqual(
      again.reads.filter((b2) => b2 === 302),
      [],
    );
  });

  it("waits while a managed position's history holds no first mint, and says that Reload Current Position reads it again", async () => {
    const chain = chainToTheStops();
    const b = { ...positionB(), firstMint: undefined };

    const r = await buildWith(chain, [positionA(false), b], {
      dir,
      recordsDir,
    });

    assert.deepEqual(r, {
      built: false,
      unknown: [{ key: keyOf("201"), why: "its history holds no first mint" }],
    });
    assert.ok(
      logged.some(
        (l) =>
          l.includes("wait for NFT #201") &&
          l.includes("Reload Current Position reads its history again"),
      ),
      logged.join("\n"),
    );
  });

  it("builds on a first start, when no position has saved a Lifetime figure: each other position is known from its pool's history alone", async () => {
    /*-
     *  As after `npm run clear-blockchain-scan-cache`: each position's
     *  first scan pass has read its pool's history, which keeps the pool's
     *  address, and none has saved a Lifetime figure, since a Lifetime
     *  scan works them out only once the ledgers are built. The build of
     *  either position's pass knows the other and builds.
     */
    const chain = chainToTheStops();
    for (const own of [positionA(false), positionB()]) {
      const r = await buildWith(chain, [positionA(false), positionB()], {
        dir: makeTestTempFolder("ledger-build-records-first-start"),
        recordsDir,
        own,
      });
      assert.equal(r.built, true, JSON.stringify(r));
    }
    assert.equal(
      logged.some((l) => l.includes("wait for NFT")),
      false,
      logged.join("\n"),
    );
  });

  it("writes the same ledgers whichever managed position's pass builds them", async () => {
    const stepped = chainToTheStops();
    await buildWith(stepped, [positionA(false), positionB()], {
      dir,
      recordsDir,
      own: positionB(),
    });
    runAgain(stepped);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    await buildWith(stepped, [positionA(true), positionB()], {
      dir,
      recordsDir,
    });

    const whole = chainToTheStops();
    runAgain(whole);
    const other = makeTestTempFolder("ledger-build-records-whole");
    await buildWith(whole, [positionA(true), positionB()], {
      dir: other,
      recordsDir,
      own: positionB(),
    });

    for (const key of [keyOf("102"), keyOf("201")])
      assert.deepEqual(readLedger(key, dir), readLedger(key, other), key);
  });

  it("marks the ledger of a position that leaves the managed list, and builds it anew once it is managed again, both tries of its rebalance in it", async () => {
    /*-
     *  A's rebalance stops after its first swap (the shared chain, at
     *  block 101), and A leaves the managed list. Its rebalance's second
     *  swap is made while it is not managed, and B's pass builds: the
     *  swap can only be entered as coins that left by hand.
     */
    const swapAgain = (chain) =>
      chain.tx(200, WALLET, [
        [WPLS, "out", 155, ROUTER],
        [HEX, "in", 152, ROUTER],
      ]);
    const mintAgain = (chain) =>
      chain.tx(201, WALLET, [
        [WPLS, "out", 645, POOL_A],
        [HEX, "out", 642, POOL_A],
      ]);
    const chain = chainToTheStops();
    await buildWith(chain, [positionA(false), positionB()], {
      dir,
      recordsDir,
    });
    swapAgain(chain);
    await buildWith(chain, [positionB()], { dir, recordsDir });
    const whileOut = readLedger(keyOf("101"), dir);
    assert.equal(whileOut.rebuildRequested, true);
    assert.deepEqual(brief(whileOut.entries.at(-1)), [
      "goneFromWallet",
      200,
      "WPLS",
      155,
    ]);

    // A is managed again, and its rebalance mints NFT 102.
    mintAgain(chain);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    const r = await buildWith(chain, [positionA(true), positionB()], {
      dir,
      recordsDir,
    });

    assert.equal(r.full, true, r.why);
    const fresh = chainToTheStops();
    swapAgain(fresh);
    mintAgain(fresh);
    const other = makeTestTempFolder("ledger-build-records-again");
    await buildWith(fresh, [positionA(true), positionB()], {
      dir: other,
      recordsDir,
    });
    const rebuilt = readLedger(keyOf("102"), dir);
    assert.deepEqual(rebuilt, readLedger(keyOf("102"), other));
    assert.deepEqual(
      rebuilt.entries.filter((e) => e.kind === "swappedAway").map(brief),
      [
        ["swappedAway", 101, "WPLS", 500],
        ["swappedAway", 200, "WPLS", 155],
      ],
    );
    assert.equal(rebuilt.rebuildRequested, undefined);
  });
});

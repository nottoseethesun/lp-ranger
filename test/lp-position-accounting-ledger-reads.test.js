"use strict";

/**
 * @file test/lp-position-accounting-ledger-reads.test.js
 * @description What the Lifetime scan takes from the wallet's LP Position
 *   Accounting Ledgers in place of reading the chain
 *   (src/bot/lp-position-accounting-ledger-reads.js): the deposits of the
 *   position's two coins between two blocks, who paid for an addition of
 *   liquidity, and the wallet's swaps of the two coins between two blocks.
 *   Each answers only from files built to the block asked about.
 *
 *   The files are real, written to a folder of this test's own; the last
 *   case builds them from a faked chain with the real build
 *   (test/helpers/ledger-build-fixtures.js).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { handleFileProblemsWith } = require("../src/lib/file-problem");
const { _setSinkForTests } = require("../src/lib/log");
const { compositeKey } = require("../src/lib/bot-config-v2");
const fixtures = require("./helpers/ledger-build-fixtures");
const {
  emptyLedger,
  writeLedger,
  markLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  waitingDeposits,
  writeWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");
const {
  ledgerReadsFor,
} = require("../src/bot/lp-position-accounting-ledger-reads");

const WALLET = "0x1111111111111111111111111111111111111111";
const T0 = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const T1 = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const OTHER = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";
const POOL = "0x3333333333333333333333333333333333333333";
const POSITION = { tokenId: "100", token0: T0, token1: T1 };
/** A transaction's hash, from one hex digit. */
const hash = (d) => "0x" + d.repeat(64);
const TX = {
  mint: hash("1"),
  collect: hash("2"),
  swap: hash("3"),
  other: hash("4"),
  deposit: hash("5"),
  added: hash("6"),
  foreign: hash("7"),
};

/** One entry of the position's ledger. */
function entry(kind, block, txHash, coin, amount, more = {}) {
  return { kind, block, txHash, coin, amount: String(amount), ...more };
}

/*-
 *  The position's ledger, built to block 500: NFT #100 minted at block 10,
 *  its fees collected at 200, part of one swapped for the other at 250
 *  (and some of token0 for a third coin at 260), the compound's deposit
 *  at 300, and an addition the wallet paid for in token0 alone at 400.
 */
const LEDGER = {
  ...emptyLedger(500, { address: POOL, token0: T0, token1: T1, fee: 3000 }),
  entries: [
    entry("foundInWallet", 10, TX.mint, T0, 1000),
    entry("foundInWallet", 10, TX.mint, T1, 2000),
    entry("intoPosition", 10, TX.mint, T0, 1000, { tokenId: "100" }),
    entry("intoPosition", 10, TX.mint, T1, 2000, { tokenId: "100" }),
    entry("fromPosition", 200, TX.collect, T0, 50, { tokenId: "100" }),
    entry("fromPosition", 200, TX.collect, T1, 60, { tokenId: "100" }),
    entry("swappedAway", 250, TX.swap, T0, 20),
    entry("swappedFor", 250, TX.swap, T1, 30),
    entry("swappedAway", 260, TX.other, T0, 10),
    entry("swappedFor", 260, TX.other, OTHER, 7),
    entry("intoPosition", 300, TX.deposit, T0, 20, { tokenId: "100" }),
    entry("intoPosition", 300, TX.deposit, T1, 90, { tokenId: "100" }),
    entry("foundInWallet", 400, TX.added, T0, 5),
    entry("intoPosition", 400, TX.added, T0, 5, { tokenId: "100" }),
  ],
};

describe("what the Lifetime scan takes from the wallet's ledgers", () => {
  let dir;
  let told;
  let reads;
  const key = () =>
    compositeKey(config.CHAIN_NAME, WALLET, config.POSITION_MANAGER, "100");

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-reads");
    told = [];
    handleFileProblemsWith((words) => told.push(words));
    reads = ledgerReadsFor(POSITION, WALLET, dir);
  });

  afterEach(() => {
    handleFileProblemsWith(null);
    assert.deepEqual(told, [], "no file problem told");
  });

  describe("the deposits between two blocks", () => {
    beforeEach(() => {
      writeWaitingDeposits(
        config.CHAIN_NAME,
        WALLET,
        waitingDeposits(
          500,
          [],
          [
            { coin: T0, amount: "5", txHash: hash("a"), block: 100 },
            { coin: OTHER, amount: "9", txHash: hash("b"), block: 150 },
            { coin: T1, amount: "7", txHash: hash("c"), block: 200 },
            { coin: T0, amount: "2", txHash: hash("c"), block: 200 },
            { coin: T0, amount: "4", txHash: hash("d"), block: 290 },
          ],
        ),
        dir,
      );
    });

    it("are those of the pool's two coins after the first block, through the second, one for each transaction", () => {
      assert.deepEqual(reads.depositsIn(100, 250), [
        { txHash: hash("c"), block: 200, raw0: 2n, raw1: 7n },
      ]);
      assert.deepEqual(
        reads.depositsIn(0, 500).map((d) => d.block),
        [100, 200, 290],
      );
    });

    it("stop the scan when the ledgers are built short of the second block", () => {
      assert.throws(
        () => reads.depositsIn(100, 501),
        /built to block 500, short of block 501/,
      );
    });

    it("stop the scan while the wallet's ledgers are not built yet", () => {
      const elsewhere = ledgerReadsFor(
        POSITION,
        WALLET,
        makeTestTempFolder("ledger-reads-none"),
      );
      assert.throws(() => elsewhere.depositsIn(0, 10), /not built yet/);
    });
  });

  describe("who paid for an addition of liquidity", () => {
    beforeEach(() => {
      writeLedger(key(), LEDGER, dir);
    });

    it("is the wallet when the ledger holds its coins going into the pool in that transaction, one coin or both", () => {
      assert.equal(reads.walletPaid(TX.deposit, 300), true);
      assert.equal(reads.walletPaid(TX.added, 400), true);
      // The transaction named in any case.
      assert.equal(
        reads.walletPaid(TX.deposit.toUpperCase().replace("0X", "0x"), 300),
        true,
      );
    });

    it("is another wallet when the ledger holds none of the wallet's coins going in then", () => {
      assert.equal(reads.walletPaid(TX.foreign, 450), false);
      // Coins that came out of the pool, or were swapped, are not the wallet paying.
      assert.equal(reads.walletPaid(TX.collect, 200), false);
      assert.equal(reads.walletPaid(TX.swap, 250), false);
    });

    it("stops the scan when the ledger is built short of the addition", () => {
      assert.throws(
        () => reads.walletPaid(TX.foreign, 501),
        /built to block 500, short of block 501, so who paid for the addition of liquidity/,
      );
    });

    it("stops the scan when the ledger is marked to be built again, or not built yet", () => {
      markLedger(key(), dir);
      assert.throws(
        () => reads.walletPaid(TX.deposit, 300),
        /marked to be built again/,
      );
      const elsewhere = ledgerReadsFor(
        POSITION,
        WALLET,
        makeTestTempFolder("ledger-reads-no-ledger"),
      );
      assert.throws(
        () => elsewhere.walletPaid(TX.deposit, 300),
        /not built yet/,
      );
    });
  });

  describe("the wallet's swaps between two blocks", () => {
    beforeEach(() => {
      writeLedger(key(), LEDGER, dir);
    });

    it("are each transaction that sold one of the pool's coins for the other, but those named", () => {
      const range = {
        fromBlock: 200,
        toBlock: 300,
        skip: [TX.collect, TX.deposit],
      };
      // The swap for a third coin is none of the pool's.
      assert.deepEqual(reads.walletSwaps(range), [
        { sold: 0, sent: 20n, received: 30n },
      ]);
      assert.deepEqual(reads.walletSwaps({ ...range, skip: [TX.swap] }), []);
      assert.deepEqual(
        reads.walletSwaps({ fromBlock: 251, toBlock: 300, skip: [] }),
        [],
      );
    });

    it("are null when the ledger is built short of the second block, marked, or not built yet", () => {
      assert.equal(
        reads.walletSwaps({ fromBlock: 200, toBlock: 501, skip: [] }),
        null,
      );
      markLedger(key(), dir);
      assert.equal(
        reads.walletSwaps({ fromBlock: 200, toBlock: 300, skip: [] }),
        null,
      );
      const elsewhere = ledgerReadsFor(
        POSITION,
        WALLET,
        makeTestTempFolder("ledger-reads-no-swaps"),
      );
      assert.equal(
        elsewhere.walletSwaps({ fromBlock: 200, toBlock: 300, skip: [] }),
        null,
      );
    });
  });
});

describe("from the chain, through the build, to the Lifetime scan", () => {
  let restoreLog;

  beforeEach(() => {
    restoreLog = _setSinkForTests({
      log: () => {},
      warn: () => {},
      error: () => {},
    });
  });

  afterEach(() => {
    restoreLog();
    fixtures.forgetRecords();
  });

  it("gives position A the owner's deposit its mint took in, its mint as paid by the wallet, and its two swaps", async () => {
    const { OWNER, WALLET: W, WPLS, HEX, ROUTER, POOL_A } = fixtures;
    const dir = makeTestTempFolder("ledger-reads-built");
    const chain = fixtures.chainToTheStops();
    const deposit = chain.tx(150, OWNER, [[WPLS, "in", 60, OWNER]]);
    chain.tx(200, W, [
      [WPLS, "out", 155, ROUTER],
      [HEX, "in", 152, ROUTER],
    ]);
    const mint = chain.tx(201, W, [
      [WPLS, "out", 705, POOL_A],
      [HEX, "out", 642, POOL_A],
    ]);
    const built = await fixtures.buildWith(
      chain,
      [fixtures.positionA(true), fixtures.positionB()],
      { dir },
    );
    assert.equal(built.built, true);

    const reads = ledgerReadsFor(
      { tokenId: "102", token0: WPLS, token1: HEX },
      W,
      dir,
    );
    // A's mint at 201 took in what arrived after its first mint at 60.
    assert.deepEqual(reads.depositsIn(60, 201), [
      { txHash: deposit, block: 150, raw0: 60n, raw1: 0n },
    ]);
    assert.equal(reads.walletPaid(mint, 201), true);
    assert.equal(reads.walletPaid(deposit, 150), false);
    assert.deepEqual(
      reads.walletSwaps({ fromBlock: 100, toBlock: 201, skip: [mint] }),
      [
        { sold: 0, sent: 500n, received: 490n },
        { sold: 0, sent: 155n, received: 152n },
      ],
    );
  });
});

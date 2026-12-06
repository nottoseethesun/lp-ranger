"use strict";

/**
 * @file test/lp-position-accounting-ledger-build.test.js
 * @description A wallet's LP Position Accounting Ledgers, built from the
 *   blockchain as the first step of a scan pass's Lifetime scan
 *   (`buildWalletLedgers`, src/bot/lp-position-accounting-ledger-build.js).
 *
 *   The build reads the wallet's transactions since the ledgers' last
 *   block, tells what each was, and writes each managed position's
 *   entries. These cases follow that through to the files, on a faked
 *   chain (test/helpers/ledger-chain.js): two positions that share a coin
 *   are built together, a second pass reads on and adds only what is new,
 *   a ledger rebuilt from the first mint holds the same entries, the build
 *   waits for a managed position whose history has not been read, a file
 *   that changes during a build makes it write nothing, and a read that
 *   fails leaves every file as it was.
 *
 *   The wallet, its two positions, their chain and their records are
 *   shared with the build's other tests (test/helpers/ledger-build-fixtures.js).
 *
 *   Every folder is the test's own (`makeTestTempFolder`), and the records
 *   are in the test process's own scan-cache folder.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { format } = require("node:util");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const {
  ledgerFileName,
} = require("../src/lib/lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  readLedger,
  deleteLedger,
  ledgerProblems,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  writeLedger,
  renameLedger,
  markLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  waitingFileName,
  readWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");
const {
  buildWalletLedgers,
} = require("../src/bot/lp-position-accounting-ledger-build");
const {
  WALLET,
  OWNER,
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
  holds,
  brief,
} = require("./helpers/ledger-build-fixtures");

describe("a wallet's ledgers, built as the first step of a scan pass's Lifetime scan", () => {
  let dir;
  let logged;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-build");
    logged = [];
    // A log call hands its words and what fills them in apart.
    const keep = (...line) => logged.push(format(...line));
    restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });

  afterEach(() => {
    restoreLog();
    forgetRecords();
  });

  /** Build the ledgers of the managed positions given. */
  const build = (chain, positions, o = {}) =>
    buildWith(chain, positions, { dir, ...o });

  /** Every file in the ledgers' folder, with what it holds. */
  const filesNow = () =>
    fs
      .readdirSync(dir)
      .sort()
      .map((name) => [name, fs.readFileSync(`${dir}/${name}`, "utf8")]);

  it("builds two positions that share a coin together, from each one's first mint, to the chain's head", async () => {
    const chain = chainToTheStops();
    runAgain(chain);

    const r = await build(chain, [positionA(true), positionB()]);

    assert.deepEqual(r, {
      built: true,
      full: true,
      fromBlock: 60,
      toBlock: 201,
      transactions: 7,
      added: 17,
    });
    const a = readLedger(keyOf("102"), dir);
    const b = readLedger(keyOf("201"), dir);
    assert.equal(a.lastBlock, 201);
    assert.equal(b.lastBlock, 201);
    assert.deepEqual(a.pool, {
      address: POOL_A,
      token0: WPLS,
      token1: HEX,
      fee: 10000,
    });
    assert.deepEqual(a.entries.map(brief), [
      ["foundInWallet", 60, "WPLS", 1000],
      ["intoPosition", 60, "WPLS", 1000],
      ["fromPosition", 100, "WPLS", 1000],
      ["swappedAway", 101, "WPLS", 500],
      ["swappedFor", 101, "HEX", 490],
      ["swappedAway", 200, "WPLS", 155],
      ["swappedFor", 200, "HEX", 152],
      // B's 300 of WPLS, taken at A's mint and not before.
      ["fromAnotherPosition", 201, "WPLS", 300],
      ["intoPosition", 201, "WPLS", 645],
      ["intoPosition", 201, "HEX", 642],
    ]);
    assert.deepEqual(b.entries.map(brief), [
      ["foundInWallet", 70, "WPLS", 300],
      ["intoPosition", 70, "WPLS", 300],
      ["foundInWallet", 70, "PLSX", 300],
      ["intoPosition", 70, "PLSX", 300],
      ["fromPosition", 105, "WPLS", 300],
      ["fromPosition", 105, "PLSX", 300],
      ["toAnotherPosition", 201, "WPLS", 300],
    ]);
    // Each names the other by the NFT it held then.
    assert.equal(a.entries[7].position, keyOf("201"));
    assert.equal(b.entries[6].position, keyOf("102"));
    // Each removal and mint names its NFT: the mint's from its record.
    assert.deepEqual(
      a.entries.filter((e) => e.tokenId !== undefined).map((e) => e.tokenId),
      ["101", "101", "102", "102"],
    );
    assert.deepEqual(holds(a), {});
    assert.deepEqual(holds(b), { PLSX: 300n });
    // The wallet's balances at the last block: B's PLSX, and nothing else.
    assert.deepEqual(readWaitingDeposits(config.CHAIN_NAME, WALLET, dir), {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      lastBlock: 201,
      balances: { [WPLS]: "0", [HEX]: "0", [PLSX]: "300" },
      deposits: [],
    });
    // What the build wrote is what startup accepts.
    assert.deepEqual(ledgerProblems(dir), []);
    assert.ok(
      logged.some((l) =>
        l.includes("are built to block 201, from the first mint, block 60"),
      ),
      logged.join("\n"),
    );
  });

  it("reads on from the last block at the next pass, and adds only what is new", async () => {
    const chain = chainToTheStops();
    const first = await build(chain, [positionA(false), positionB()]);
    assert.equal(first.full, true);
    assert.equal(first.toBlock, 105);
    const before = readLedger(keyOf("101"), dir).entries;
    assert.deepEqual(holds(readLedger(keyOf("101"), dir)), {
      WPLS: 500n,
      HEX: 490n,
    });

    runAgain(chain);
    // The rebalance moved A to its new NFT's key, and its ledger with it.
    renameLedger(keyOf("101"), keyOf("102"), dir);
    const readsBefore = chain.requests.getLogs;
    const second = await build(chain, [positionA(true), positionB()]);

    assert.deepEqual(second, {
      built: true,
      full: false,
      fromBlock: 106,
      toBlock: 201,
      transactions: 2,
      added: 6,
    });
    const a = readLedger(keyOf("102"), dir);
    assert.deepEqual(a.entries.slice(0, before.length), before);
    assert.deepEqual(a.entries.slice(before.length).map(brief), [
      ["swappedAway", 200, "WPLS", 155],
      ["swappedFor", 200, "HEX", 152],
      ["fromAnotherPosition", 201, "WPLS", 300],
      ["intoPosition", 201, "WPLS", 645],
      ["intoPosition", 201, "HEX", 642],
    ]);
    assert.equal(readLedger(keyOf("201"), dir).lastBlock, 201);
    // Every coin's transfers in, every coin's out, and the wraps and
    // unwraps: three queries for the one window, whatever the number of
    // coins. The mint's NFT is named by its record, with no read of it.
    assert.equal(chain.requests.getLogs - readsBefore, 3);
    assert.ok(
      logged.some((l) => l.includes("are built to block 201, from block 106")),
    );
  });

  it("holds the same entries built in two passes as built in one from the first mint", async () => {
    const stepped = chainToTheStops();
    await build(stepped, [positionA(false), positionB()]);
    runAgain(stepped);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    await build(stepped, [positionA(true), positionB()]);
    const inTwo = [keyOf("102"), keyOf("201")].map((k) => readLedger(k, dir));

    // A's ledger gone: the next pass builds all from the first mint.
    deleteLedger(keyOf("102"), dir);
    const rebuilt = await build(stepped, [positionA(true), positionB()]);

    assert.equal(rebuilt.full, true);
    assert.equal(rebuilt.fromBlock, 60);
    assert.deepEqual(
      [keyOf("102"), keyOf("201")].map((k) => readLedger(k, dir)),
      inTwo,
    );
  });

  it("builds from the first mint when a managed position's ledger is marked to be built again, and writes it unmarked", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    const whole = [keyOf("101"), keyOf("201")].map((k) => readLedger(k, dir));
    chain.tx(150, OWNER, [[WPLS, "in", 1, OWNER]]);
    markLedger(keyOf("101"), dir);

    const r = await build(chain, [positionA(false), positionB()]);

    assert.equal(r.full, true, r.why);
    assert.equal(r.fromBlock, 60);
    for (const [i, key] of [keyOf("101"), keyOf("201")].entries()) {
      const rebuilt = readLedger(key, dir);
      assert.equal(rebuilt.rebuildRequested, undefined, key);
      assert.deepEqual(rebuilt.entries, whole[i].entries, key);
    }
  });

  it("does nothing when no block has passed since the last build", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    const readsBefore = chain.requests.getLogs;
    const again = await build(chain, [positionA(false), positionB()]);
    assert.deepEqual(again, { built: false, upToDate: true });
    assert.equal(chain.requests.getLogs, readsBefore);
  });

  it("waits while a managed position's history has not been read, names it, and builds none", async () => {
    const chain = chainToTheStops();
    // B is newly managed: no scan pass has read its pool's history yet.
    const b = positionB();

    const r = await build(chain, [positionA(false), b], { unrecorded: [b] });

    assert.deepEqual(r, {
      built: false,
      unknown: [
        { key: keyOf("201"), why: "its history has not been read yet" },
      ],
    });
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(chain.requests.getLogs, 0);
    assert.ok(
      logged.some(
        (l) =>
          l.includes("wait for NFT #201") &&
          l.includes(
            "its history has not been read yet; its first scan pass reads it",
          ),
      ),
      logged.join("\n"),
    );
  });

  it("keeps a deposit that waits in the wallet's file, and enters it for the position whose mint uses it", async () => {
    const chain = chainToTheStops();
    const deposit = chain.tx(150, OWNER, [[WPLS, "in", 60, OWNER]]);

    const first = await build(chain, [positionA(false), positionB()]);

    // From A's first mint, as its pool's history records it.
    assert.equal(first.fromBlock, 60);
    // With no dollar value: the deposit count prices each deposit.
    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [{ coin: WPLS, amount: "60", txHash: deposit, block: 150 }],
    );
    assert.equal(chain.requests.getTransaction, 1, "one sender was read");

    // A's mint then takes the wallet's whole WPLS: the deposit, then B's.
    chain.tx(200, WALLET, [
      [WPLS, "out", 155, ROUTER],
      [HEX, "in", 152, ROUTER],
    ]);
    chain.tx(201, WALLET, [
      [WPLS, "out", 705, POOL_A],
      [HEX, "out", 642, POOL_A],
    ]);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    await build(chain, [positionA(true), positionB()]);

    const used = readLedger(keyOf("102"), dir).entries.find(
      (e) => e.kind === "fromDeposit",
    );
    assert.deepEqual(used, {
      kind: "fromDeposit",
      block: 201,
      txHash: used.txHash,
      coin: WPLS,
      amount: "60",
      depositTxHash: deposit,
      depositBlock: 150,
    });
    const file = readWaitingDeposits(config.CHAIN_NAME, WALLET, dir);
    // Used, it waits no longer.
    assert.deepEqual(file.deposits, []);
    // The deposit's 60 first, then all 300 of B's: none counted twice.
    assert.deepEqual(brief(readLedger(keyOf("201"), dir).entries.at(-1)), [
      "toAnotherPosition",
      201,
      "WPLS",
      300,
    ]);
  });

  it("builds from the first mint again when a ledger is missing or the files' last blocks differ", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    const whole = [keyOf("101"), keyOf("201")].map((k) => readLedger(k, dir));

    // One ledger built to another block than the rest.
    writeLedger(keyOf("201"), { ...whole[1], lastBlock: 106 }, dir);
    const uneven = await build(chain, [positionA(false), positionB()]);
    assert.equal(uneven.full, true);
    assert.deepEqual(
      [keyOf("101"), keyOf("201")].map((k) => readLedger(k, dir)),
      whole,
    );

    // The wallet's file of deposits that wait gone.
    fs.unlinkSync(`${dir}/${waitingFileName(config.CHAIN_NAME, WALLET)}`);
    const noWaiting = await build(chain, [positionA(false), positionB()]);
    assert.equal(noWaiting.full, true);
    assert.deepEqual(ledgerProblems(dir), []);
  });

  it("keeps the ledger of a position no longer managed through a pass that reads on, and drops it when it builds from the first mint", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    runAgain(chain);
    renameLedger(keyOf("101"), keyOf("102"), dir);

    // B is no longer managed: A's mint still takes B's WPLS out of B's ledger.
    await build(chain, [positionA(true)]);
    const b = readLedger(keyOf("201"), dir);
    assert.deepEqual(brief(b.entries.at(-1)), [
      "toAnotherPosition",
      201,
      "WPLS",
      300,
    ]);
    assert.equal(b.lastBlock, 201);
    // Marked: its own moves would be entered as coins moved by hand.
    assert.equal(b.rebuildRequested, true);
    assert.equal(readLedger(keyOf("102"), dir).rebuildRequested, undefined);

    // A's ledger gone: the build from the first mint drops B's too.
    deleteLedger(keyOf("102"), dir);
    const rebuilt = await build(chain, [positionA(true)]);
    assert.equal(rebuilt.full, true);
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      ledgerFileName(keyOf("102")),
      waitingFileName(config.CHAIN_NAME, WALLET),
    ]);
  });

  it("writes nothing when a rebalance renames a ledger while the build reads the chain, and the next pass builds", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    const ledgerOfA = readLedger(keyOf("101"), dir);
    runAgain(chain);
    // A's rebalance gives it its new key while the build reads the chain.
    const provider = {
      ...chain.provider,
      async getBlockNumber() {
        renameLedger(keyOf("101"), keyOf("102"), dir);
        return chain.provider.getBlockNumber();
      },
    };

    const r = await build(chain, [positionA(false), positionB()], { provider });

    assert.deepEqual(r, { built: false, changed: true });
    // A's ledger is as it was, under the name the rebalance gave it.
    assert.deepEqual(readLedger(keyOf("102"), dir), ledgerOfA);
    assert.equal(readLedger(keyOf("101"), dir), null);
    assert.equal(readLedger(keyOf("201"), dir).lastBlock, 105);
    assert.ok(
      logged.some((l) =>
        l.includes(
          "a ledger changed while the LP Position Accounting Ledgers were being built, so nothing was written",
        ),
      ),
      logged.join("\n"),
    );

    // The next pass reads on from where the files stand.
    const next = await build(chain, [positionA(true), positionB()]);
    assert.equal(next.built, true, next.why);
    assert.equal(next.full, false);
    assert.equal(next.fromBlock, 106);
  });

  it("leaves every file as it was, and says why, when a read of the chain fails", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    const before = filesNow();
    runAgain(chain);
    chain.failNextRead("query refused");

    const r = await build(chain, [positionA(false), positionB()]);

    assert.equal(r.built, false);
    assert.match(r.why, /query refused/);
    assert.deepEqual(filesNow(), before);
    assert.ok(
      logged.some(
        (l) =>
          l.includes("were not built, and stand as they were") &&
          l.includes("query refused"),
      ),
      logged.join("\n"),
    );
  });

  it("takes the coins in no ledger before another position's, in one pass as in two", async () => {
    /*-
     *  The wallet holds 50 of WPLS that no mint has used. A's mint takes
     *  100 beyond A's own: those 50, then 50 of B's. The build is told
     *  of the 50 by nothing but the wallet's balance.
     */
    const made = () => {
      const chain = chainToTheStops();
      chain.holds(WPLS, 50);
      return chain;
    };
    const mintWith100More = (chain) => {
      chain.tx(200, WALLET, [
        [WPLS, "out", 155, ROUTER],
        [HEX, "in", 152, ROUTER],
      ]);
      chain.tx(201, WALLET, [
        [WPLS, "out", 445, POOL_A],
        [HEX, "out", 642, POOL_A],
      ]);
    };
    const expected = [
      ["fromAnotherPosition", 201, "WPLS", 50],
      ["foundInWallet", 201, "WPLS", 50],
      ["intoPosition", 201, "WPLS", 445],
      ["intoPosition", 201, "HEX", 642],
    ];

    const stepped = made();
    await build(stepped, [positionA(false), positionB()]);
    mintWith100More(stepped);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    await build(stepped, [positionA(true), positionB()]);
    const inTwo = readLedger(keyOf("102"), dir);
    assert.deepEqual(inTwo.entries.slice(-4).map(brief), expected);
    assert.deepEqual(holds(readLedger(keyOf("201"), dir)), {
      WPLS: 250n,
      PLSX: 300n,
    });

    const whole = made();
    mintWith100More(whole);
    const other = makeTestTempFolder("ledger-build-whole");
    await buildWith(whole, [positionA(true), positionB()], { dir: other });
    assert.deepEqual(readLedger(keyOf("102"), other), inTwo);
  });

  it("counts a wrap of the native coin as a deposit that waits", async () => {
    const chain = chainToTheStops();
    const wrap = chain.tx(150, WALLET, [[WPLS, "wrap", 700]]);

    await build(chain, [positionA(false), positionB()]);

    const file = readWaitingDeposits(config.CHAIN_NAME, WALLET, dir);
    assert.deepEqual(file.deposits, [
      { coin: WPLS, amount: "700", txHash: wrap, block: 150 },
    ]);
    // The wallet sent the wrap itself, and no sender was read for it.
    assert.equal(chain.requests.getTransaction, 0);
  });

  it("is not built while the sender of a transaction that may be a deposit does not come back", async () => {
    const chain = chainToTheStops();
    chain.tx(150, OWNER, [[WPLS, "in", 60, OWNER]]);
    const provider = { ...chain.provider, getTransaction: async () => null };

    const r = await build(chain, [positionA(false), positionB()], { provider });

    assert.equal(r.built, false);
    assert.match(r.why, /no sender came back for transaction 0x0+6/);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it("builds one at a time for a wallet: a second build waits for the first", async () => {
    const chain = chainToTheStops();
    const [first, second] = await Promise.all([
      build(chain, [positionA(false), positionB()]),
      build(chain, [positionA(false), positionB()]),
    ]);
    assert.equal(first.built, true);
    // The second ran after the first had written, and found nothing new.
    assert.deepEqual(second, { built: false, upToDate: true });
  });

  it("asks for the managed positions once it holds the wallet's lock, so a rebalance's rename while it waits leaves it reading on under the new key", async () => {
    const chain = chainToTheStops();
    await build(chain, [positionA(false), positionB()]);
    runAgain(chain);
    let entered;
    let letGo;
    const inside = new Promise((r) => (entered = r));
    const released = new Promise((r) => (letGo = r));
    // A pass whose build holds the wallet's lock, its read of the head held.
    const holding = build(chain, [positionA(false), positionB()], {
      provider: {
        ...chain.provider,
        async getBlockNumber() {
          entered();
          await released;
          return chain.provider.getBlockNumber();
        },
      },
    });
    await inside;
    // B's pass then waits for the lock, its build asking the saved list.
    await writeRecords(chain, [positionA(true), positionB()], { dir });
    let saved = [keyOf("101"), keyOf("201")];
    const waiting = buildWalletLedgers({
      managed: () => saved,
      own: {
        key: keyOf("201"),
        token0: WPLS,
        token1: PLSX,
        fee: 2500,
        poolAddress: POOL_B,
      },
      wallet: WALLET,
      provider: chain.provider,
      ethersLib: chain.ethersLib,
      dir,
      recordsDir: dir,
    });
    // A's rebalance meanwhile: its key and its ledger move in one step.
    saved = [keyOf("102"), keyOf("201")];
    renameLedger(keyOf("101"), keyOf("102"), dir);
    letGo();

    const [first, second] = await Promise.all([holding, waiting]);

    assert.deepEqual(first, { built: false, changed: true });
    assert.equal(second.built, true, second.why);
    assert.equal(
      second.full,
      false,
      "it reads on, with no build from the first mint",
    );
    assert.equal(second.fromBlock, 106);
    assert.notEqual(readLedger(keyOf("102"), dir), null, "A's ledger kept");
    assert.equal(readLedger(keyOf("101"), dir), null, "none under the old key");
  });
});

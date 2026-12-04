"use strict";

/**
 * @file test/lp-position-accounting-ledger-build.test.js
 * @description A wallet's LP Position Accounting Ledgers, built from the
 *   blockchain at the end of a scan pass (`buildWalletLedgers`,
 *   src/bot/lp-position-accounting-ledger-build.js).
 *
 *   The build reads the wallet's transactions since the ledgers' last
 *   block, tells what each was, and writes each position's entries. These
 *   cases follow that through to the files, on a faked chain
 *   (test/helpers/ledger-chain.js): two positions that share a coin are
 *   built together, a second pass reads on and adds only what is new, a
 *   ledger rebuilt from the first mint holds the same entries, the build
 *   waits for a position whose scan is not done, and a read that fails
 *   leaves every file as it was.
 *
 *   Position A is WPLS/HEX and position B is WPLS/PLSX, in one wallet.
 *   The scenario is the one the user was shown: A's rebalance stops after
 *   its swap, B's stops after its removal, and A's is then run again and
 *   mints with the wallet's whole WPLS, B's included.
 *
 *   Every folder is the test's own (`makeTestTempFolder`).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { format } = require("node:util");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { compositeKey } = require("../src/lib/bot-config-v2");
const {
  ledgerFileName,
  waitingFileName,
} = require("../src/lib/lp-position-accounting-ledger-names");
const {
  coinsCameIn,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  readLedger,
  readWaitingDeposits,
  writeLedger,
  renameLedger,
  deleteLedger,
  ledgerProblems,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  buildWalletLedgers,
} = require("../src/bot/lp-position-accounting-ledger-build");
const { fakeChain } = require("./helpers/ledger-chain");

const WALLET = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const POOL_A = "0x3333333333333333333333333333333333333333";
const POOL_B = "0x4444444444444444444444444444444444444444";
const ROUTER = "0x6666666666666666666666666666666666666666";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const PLSX = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";

/** Each coin's name, for what a ledger holds. */
const NAMES = new Map([
  [WPLS, "WPLS"],
  [HEX, "HEX"],
  [PLSX, "PLSX"],
]);

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) =>
  compositeKey(config.CHAIN_NAME, WALLET, config.POSITION_MANAGER, tokenId);

/**
 * A running position's bot state, as a finished scan pass leaves it: its
 * NFT and coins, its pool's address and its first mint in its Lifetime
 * results, and its rebalance events.
 */
function state({ tokenId, coins, pool, firstMint, rebalances = [] }) {
  return {
    walletAddress: WALLET,
    lifetimeScanComplete: true,
    activePosition: { tokenId, token0: coins[0], token1: coins[1] },
    lifetimeHodlAmounts: {
      poolAddress: pool,
      deposits: [{ raw0: "1", raw1: "0", block: firstMint, kind: "fresh" }],
    },
    rebalanceEvents: rebalances.map(([oldTokenId, newTokenId, block]) => ({
      oldTokenId,
      newTokenId,
      blockNumber: block,
    })),
  };
}

/** Position A's state while its NFT is still 101, and once it is 102. */
const stateA = (rebalanced) =>
  state({
    tokenId: rebalanced ? "102" : "101",
    coins: [WPLS, HEX],
    pool: POOL_A,
    firstMint: 60,
    rebalances: rebalanced ? [["101", "102", 201]] : [],
  });
/** Position B's state: its NFT is 201 throughout. */
const stateB = () =>
  state({ tokenId: "201", coins: [WPLS, PLSX], pool: POOL_B, firstMint: 70 });

/**
 * The chain up to both rebalances' stops: the wallet funded with 1,300
 * of WPLS and 300 of PLSX, each position's first mint, A's removal and
 * swap, and B's removal.
 */
function chainToTheStops() {
  const chain = fakeChain(WALLET);
  chain.holds(WPLS, 1300);
  chain.holds(PLSX, 300);
  chain.tx(60, WALLET, [[WPLS, "out", 1000, POOL_A]]);
  chain.tx(70, WALLET, [
    [WPLS, "out", 300, POOL_B],
    [PLSX, "out", 300, POOL_B],
  ]);
  chain.tx(100, WALLET, [[WPLS, "in", 1000, POOL_A]]);
  chain.tx(101, WALLET, [
    [WPLS, "out", 500, ROUTER],
    [HEX, "in", 490, ROUTER],
  ]);
  chain.tx(105, WALLET, [
    [WPLS, "in", 300, POOL_B],
    [PLSX, "in", 300, POOL_B],
  ]);
  return chain;
}

/** A's rebalance run again: its swap, and its mint of NFT 102. */
function runAgain(chain) {
  chain.tx(200, WALLET, [
    [WPLS, "out", 155, ROUTER],
    [HEX, "in", 152, ROUTER],
  ]);
  chain.tx(201, WALLET, [
    [WPLS, "out", 645, POOL_A],
    [HEX, "out", 642, POOL_A],
  ]);
}

/** What a ledger holds of each coin: `{WPLS: 500n}`. */
function holds(ledger) {
  const held = {};
  for (const e of ledger.entries) {
    const name = NAMES.get(e.coin);
    const amount = BigInt(e.amount);
    held[name] = (held[name] ?? 0n) + (coinsCameIn(e) ? amount : -amount);
  }
  for (const name of Object.keys(held))
    if (held[name] === 0n) delete held[name];
  return held;
}

/** An entry as the tests read one. */
const brief = (e) => [e.kind, e.block, NAMES.get(e.coin), Number(e.amount)];

describe("a wallet's ledgers, built at the end of a scan pass", () => {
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

  afterEach(() => restoreLog());

  /** Build the ledgers of the positions whose states are given. */
  const build = (chain, states) =>
    buildWalletLedgers({
      states,
      wallet: WALLET,
      provider: chain.provider,
      ethersLib: chain.ethersLib,
      dir,
    });

  it("builds two positions that share a coin together, from each one's first mint, to the chain's head", async () => {
    const chain = chainToTheStops();
    runAgain(chain);

    const r = await build(chain, [stateA(true), stateB()]);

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
    // Each names the other by the NFT it had at that block.
    assert.equal(a.entries[7].position, keyOf("201"));
    assert.equal(b.entries[6].position, keyOf("102"));
    // Each removal and mint names the NFT its position had then.
    assert.deepEqual(
      a.entries.filter((e) => e.tokenId !== undefined).map((e) => e.tokenId),
      ["101", "101", "102", "102"],
    );
    assert.deepEqual(holds(a), {});
    assert.deepEqual(holds(b), { PLSX: 300n });
    assert.deepEqual(readWaitingDeposits(config.CHAIN_NAME, WALLET, dir), {
      schemaVersion: 1,
      lastBlock: 201,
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
    const first = await build(chain, [stateA(false), stateB()]);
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
    const second = await build(chain, [stateA(true), stateB()]);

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
    // Three coins, in and out, and the wraps and unwraps: one window each.
    assert.equal(chain.requests.getLogs - readsBefore, 8);
    assert.ok(
      logged.some((l) => l.includes("are built to block 201, from block 106")),
    );
  });

  it("holds the same entries built in two passes as built in one from the first mint", async () => {
    const stepped = chainToTheStops();
    await build(stepped, [stateA(false), stateB()]);
    runAgain(stepped);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    await build(stepped, [stateA(true), stateB()]);
    const inTwo = [keyOf("102"), keyOf("201")].map((k) => readLedger(k, dir));

    // Reload Current Position deletes A's ledger: the next pass builds all.
    deleteLedger(keyOf("102"), dir);
    const rebuilt = await build(stepped, [stateA(true), stateB()]);

    assert.equal(rebuilt.full, true);
    assert.equal(rebuilt.fromBlock, 60);
    assert.deepEqual(
      [keyOf("102"), keyOf("201")].map((k) => readLedger(k, dir)),
      inTwo,
    );
  });

  it("does nothing when no block has passed since the last build", async () => {
    const chain = chainToTheStops();
    await build(chain, [stateA(false), stateB()]);
    const readsBefore = chain.requests.getLogs;
    const again = await build(chain, [stateA(false), stateB()]);
    assert.deepEqual(again, { built: false, upToDate: true });
    assert.equal(chain.requests.getLogs, readsBefore);
  });

  it("waits while a running position's scan has not finished, and builds none", async () => {
    const chain = chainToTheStops();
    /*-
     *  As LP Ranger starts: B's Lifetime results are back from its
     *  records, and no scan pass of this run has read its rebalances.
     */
    const notScanned = { ...stateB(), lifetimeScanComplete: false };

    const r = await build(chain, [stateA(false), notScanned]);

    assert.deepEqual(r, { built: false, waitingFor: 1 });
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(chain.requests.getLogs, 0);
    assert.ok(
      logged.some((l) =>
        l.includes("wait for the scan of 1 more running position(s)"),
      ),
    );
  });

  it("keeps a deposit that waits in the wallet's file, and enters it for the position whose mint uses it", async () => {
    const chain = chainToTheStops();
    const deposit = chain.tx(150, OWNER, [[WPLS, "in", 60, OWNER]]);
    // Its dollar value, as the deposit count priced it in A's list.
    const a = stateA(false);
    a.lifetimeHodlAmounts.deposits.push({
      raw0: "60",
      raw1: "0",
      block: 150,
      kind: "fresh",
      txHash: deposit,
      usd: 48,
    });

    const first = await build(chain, [a, stateB()]);

    // From A's first mint, the earliest block its deposit list holds.
    assert.equal(first.fromBlock, 60);
    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [{ coin: WPLS, amount: "60", txHash: deposit, block: 150, usd: 48 }],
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
    const rebalanced = stateA(true);
    rebalanced.lifetimeHodlAmounts = a.lifetimeHodlAmounts;
    await build(chain, [rebalanced, stateB()]);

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
      usd: 48,
    });
    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [],
    );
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
    await build(chain, [stateA(false), stateB()]);
    const whole = [keyOf("101"), keyOf("201")].map((k) => readLedger(k, dir));

    // One ledger built to another block than the rest.
    writeLedger(keyOf("201"), { ...whole[1], lastBlock: 106 }, dir);
    const uneven = await build(chain, [stateA(false), stateB()]);
    assert.equal(uneven.full, true);
    assert.deepEqual(
      [keyOf("101"), keyOf("201")].map((k) => readLedger(k, dir)),
      whole,
    );

    // The wallet's file of deposits that wait gone.
    fs.unlinkSync(`${dir}/${waitingFileName(config.CHAIN_NAME, WALLET)}`);
    const noWaiting = await build(chain, [stateA(false), stateB()]);
    assert.equal(noWaiting.full, true);
    assert.deepEqual(ledgerProblems(dir), []);
  });

  it("keeps the ledger of a position that no longer runs through a pass that reads on, and drops it when it builds from the first mint", async () => {
    const chain = chainToTheStops();
    await build(chain, [stateA(false), stateB()]);
    runAgain(chain);
    renameLedger(keyOf("101"), keyOf("102"), dir);

    // B no longer runs: A's mint still takes B's WPLS out of B's ledger.
    await build(chain, [stateA(true)]);
    const b = readLedger(keyOf("201"), dir);
    assert.deepEqual(brief(b.entries.at(-1)), [
      "toAnotherPosition",
      201,
      "WPLS",
      300,
    ]);
    assert.equal(b.lastBlock, 201);

    // A's ledger deleted: the build from the first mint drops B's too.
    deleteLedger(keyOf("102"), dir);
    const rebuilt = await build(chain, [stateA(true)]);
    assert.equal(rebuilt.full, true);
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      ledgerFileName(keyOf("102")),
      waitingFileName(config.CHAIN_NAME, WALLET),
    ]);
  });

  it("writes a position's ledger under the key it has when the build ends, though a rebalance moved it meanwhile", async () => {
    const chain = chainToTheStops();
    runAgain(chain);
    const a = stateA(false);
    // The position's key moves while the build reads the chain.
    const provider = {
      ...chain.provider,
      async getBlockNumber() {
        a.activePosition.tokenId = "102";
        return chain.provider.getBlockNumber();
      },
    };

    await buildWalletLedgers({
      states: [a, stateB()],
      wallet: WALLET,
      provider,
      ethersLib: chain.ethersLib,
      dir,
    });

    assert.deepEqual(fs.readdirSync(dir).sort(), [
      ledgerFileName(keyOf("102")),
      ledgerFileName(keyOf("201")),
      waitingFileName(config.CHAIN_NAME, WALLET),
    ]);
  });

  it("leaves every file as it was, and says why, when a read of the chain fails", async () => {
    const chain = chainToTheStops();
    await build(chain, [stateA(false), stateB()]);
    const before = fs
      .readdirSync(dir)
      .map((name) => [name, fs.readFileSync(`${dir}/${name}`, "utf8")]);
    runAgain(chain);
    chain.failNextRead("query refused");

    const r = await build(chain, [stateA(false), stateB()]);

    assert.equal(r.built, false);
    assert.match(r.why, /query refused/);
    assert.deepEqual(
      fs
        .readdirSync(dir)
        .map((name) => [name, fs.readFileSync(`${dir}/${name}`, "utf8")]),
      before,
    );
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
    await build(stepped, [stateA(false), stateB()]);
    mintWith100More(stepped);
    renameLedger(keyOf("101"), keyOf("102"), dir);
    await build(stepped, [stateA(true), stateB()]);
    const inTwo = readLedger(keyOf("102"), dir);
    assert.deepEqual(inTwo.entries.slice(-4).map(brief), expected);
    assert.deepEqual(holds(readLedger(keyOf("201"), dir)), {
      WPLS: 250n,
      PLSX: 300n,
    });

    const whole = made();
    mintWith100More(whole);
    const other = makeTestTempFolder("ledger-build-whole");
    await buildWalletLedgers({
      states: [stateA(true), stateB()],
      wallet: WALLET,
      provider: whole.provider,
      ethersLib: whole.ethersLib,
      dir: other,
    });
    assert.deepEqual(readLedger(keyOf("102"), other), inTwo);
  });

  it("counts a wrap of the native coin as a deposit that waits", async () => {
    const chain = chainToTheStops();
    const wrap = chain.tx(150, WALLET, [[WPLS, "wrap", 700]]);

    await build(chain, [stateA(false), stateB()]);

    assert.deepEqual(
      readWaitingDeposits(config.CHAIN_NAME, WALLET, dir).deposits,
      [{ coin: WPLS, amount: "700", txHash: wrap, block: 150 }],
    );
    // The wallet sent the wrap itself, and no sender was read for it.
    assert.equal(chain.requests.getTransaction, 0);
  });

  it("is not built while the sender of a transaction that may be a deposit does not come back", async () => {
    const chain = chainToTheStops();
    chain.tx(150, OWNER, [[WPLS, "in", 60, OWNER]]);
    const provider = { ...chain.provider, getTransaction: async () => null };

    const r = await buildWalletLedgers({
      states: [stateA(false), stateB()],
      wallet: WALLET,
      provider,
      ethersLib: chain.ethersLib,
      dir,
    });

    assert.equal(r.built, false);
    assert.match(r.why, /no sender came back for transaction 0x0+6/);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it("builds one at a time for a wallet: a second build waits for the first", async () => {
    const chain = chainToTheStops();
    const [first, second] = await Promise.all([
      build(chain, [stateA(false), stateB()]),
      build(chain, [stateA(false), stateB()]),
    ]);
    assert.equal(first.built, true);
    // The second ran after the first had written, and found nothing new.
    assert.deepEqual(second, { built: false, upToDate: true });
  });
});

"use strict";

/**
 * @file test/wallet-moves-cache.test.js
 * @description The wallet's moves, read from the chain once and kept in
 *   the scan cache (`openWalletMoves`, src/bot/wallet-moves-cache.js):
 *   what the LP Position Accounting Ledgers are built from.
 *
 *   A block read once is never read again: an opening reads only the
 *   blocks past the kept end or before the kept start, so a build from the
 *   first mint, as Reload Current Position and a newly managed position
 *   make, reads nothing it has read before. A long read is kept as it
 *   goes, a run of stretches at a time, so a read that fails keeps the
 *   runs before it and the next opening goes on from there. Who sent a
 *   transaction is asked once and kept, and so is what the position
 *   manager paid in the wrapped native coin in a mint that may have paid
 *   that side in the native coin. A coin's moves come out as one read of
 *   the chain gives them.
 *
 *   The chain is a faked one (test/helpers/ledger-chain.js), read through
 *   the real chunked reader; the file is the test's own.
 */

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { openWalletMoves } = require("../src/bot/wallet-moves-cache");
const { walletMovesInWindow } = require("../src/bot/wallet-transfers");
const { fakeChain } = require("./helpers/ledger-chain");

const WALLET = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const POOL = "0x3333333333333333333333333333333333333333";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";

let file;

beforeEach(() => {
  file = path.join(makeTestTempFolder("wallet-moves"), "moves.json");
});

/** Open the chain's kept moves for a range of blocks. */
function open(chain, fromBlock, toBlock, over = {}) {
  return openWalletMoves({
    provider: chain.provider,
    ethersLib: chain.ethersLib,
    chain: "pulsechain",
    wallet: WALLET,
    fromBlock,
    toBlock,
    wrappedNativeAddress: WPLS,
    positionManager: MANAGER,
    file,
    ...over,
  });
}

/** A transaction's moves as the tests read them. */
const brief = (txs) =>
  txs.map((t) => [t.block, t.moves.map((m) => [m.coin, m.dir, m.amount])]);

/** The blocks the file covers. */
const covered = () => {
  const kept = JSON.parse(fs.readFileSync(file, "utf8"));
  return [kept.fromBlock, kept.toBlock];
};

describe("the wallet's kept moves", () => {
  it("are read once: a second opening of the same blocks reads none of them", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, OWNER, [[HEX, "in", 5, OWNER]]);
    chain.tx(120, WALLET, [[WPLS, "wrap", 7]]);

    const first = await open(chain, 100, 300);
    assert.equal(chain.requests.getLogs, 3, "transfers in, out, and wraps");
    assert.deepEqual(covered(), [100, 300]);

    const again = await open(chain, 100, 300);
    assert.equal(chain.requests.getLogs, 3, "nothing read again");
    assert.deepEqual(
      brief(again.movesOf([WPLS, HEX])),
      brief(first.movesOf([WPLS, HEX])),
    );
    assert.deepEqual(brief(first.movesOf([WPLS, HEX])), [
      [110, [[HEX, "in", 5n]]],
      [120, [[WPLS, "in", 7n]]],
    ]);
  });

  it("read only the blocks past the kept end, when asked for more", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, OWNER, [[HEX, "in", 5, OWNER]]);
    // Stretches of 50 blocks, so the count of reads shows which were read.
    const fifty = { chunkSize: 50 };
    await open(chain, 100, 300, fifty);
    chain.tx(350, OWNER, [[HEX, "in", 2, OWNER]]);
    const reads = chain.requests.getLogs;

    const moves = await open(chain, 100, 400, fifty);

    assert.equal(
      chain.requests.getLogs - reads,
      6,
      "two stretches, 301 to 400, three ways; all of 100 to 400 would be 21",
    );
    assert.deepEqual(covered(), [100, 400]);
    assert.deepEqual(brief(moves.movesOf([HEX])), [
      [110, [[HEX, "in", 5n]]],
      [350, [[HEX, "in", 2n]]],
    ]);
  });

  it("read only the blocks before the kept start, when a build reaches further back", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(150, OWNER, [[HEX, "in", 5, OWNER]]);
    chain.tx(250, OWNER, [[HEX, "in", 2, OWNER]]);
    const fifty = { chunkSize: 50 };
    await open(chain, 200, 300, fifty);
    const reads = chain.requests.getLogs;

    const moves = await open(chain, 100, 300, fifty);

    assert.equal(
      chain.requests.getLogs - reads,
      6,
      "two stretches, 100 to 199, three ways; all of 100 to 300 would be 15",
    );
    assert.deepEqual(covered(), [100, 300]);
    assert.deepEqual(brief(moves.movesOf([HEX])), [
      [150, [[HEX, "in", 5n]]],
      [250, [[HEX, "in", 2n]]],
    ]);
  });

  it("keep the runs read before a read that fails, and the next opening goes on from there", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(105, OWNER, [[HEX, "in", 1, OWNER]]);
    chain.tx(185, OWNER, [[HEX, "in", 2, OWNER]]);
    // Runs of 20 blocks: two stretches of 10, each read three ways.
    const small = { chunkSize: 10, segmentStretches: 2 };
    let calls = 0;
    const failing = {
      ...chain.provider,
      async getLogs(filter) {
        calls += 1;
        /*- From the third run's first query on, as an endpoint whose
         *  certificate has expired refuses every one: so the run's other
         *  queries, still going when the read fails, reach no chain. */
        if (calls >= 13) throw new Error("certificate has expired");
        return chain.provider.getLogs(filter);
      },
    };

    await assert.rejects(
      open(chain, 100, 199, { ...small, provider: failing }),
      /certificate has expired/,
    );
    assert.deepEqual(covered(), [100, 139], "the first two runs are kept");

    const reads = chain.requests.getLogs;
    const moves = await open(chain, 100, 199, small);
    assert.equal(
      chain.requests.getLogs - reads,
      18,
      "only 140 to 199: three runs of two stretches, three ways",
    );
    assert.deepEqual(brief(moves.movesOf([HEX])), [
      [105, [[HEX, "in", 1n]]],
      [185, [[HEX, "in", 2n]]],
    ]);
  });

  it("ask who sent a transaction once, and keep it", async () => {
    const chain = fakeChain(WALLET);
    const hash = chain.tx(110, OWNER, [[HEX, "in", 5, OWNER]]);

    const first = await open(chain, 100, 300);
    assert.equal((await first.sendersOf([hash])).get(hash), OWNER);
    assert.equal(chain.requests.getTransaction, 1);

    const again = await open(chain, 100, 300);
    assert.equal((await again.sendersOf([hash])).get(hash), OWNER);
    assert.equal(chain.requests.getTransaction, 1, "asked once");
  });

  it("read what the position manager paid in a mint once, and keep it, a mint that paid none included", async () => {
    const chain = fakeChain(WALLET);
    const paid = chain.tx(110, WALLET, [[HEX, "out", 400, POOL]]);
    chain.paidByManager(paid, 110, WPLS, MANAGER, POOL, 500);
    const none = chain.tx(120, WALLET, [[HEX, "out", 300, POOL]]);
    const needed = [
      { txHash: paid, block: 110 },
      { txHash: none, block: 120 },
    ];
    const first = await open(chain, 100, 300);
    const reads = chain.requests.getLogs;

    const got = await first.nativePaidOf(needed);

    assert.deepEqual(got.get(paid), new Map([[POOL.toLowerCase(), 500n]]));
    assert.deepEqual(got.get(none), new Map());
    assert.equal(chain.requests.getLogs - reads, 2, "one read for each block");
    const again = await open(chain, 100, 300);
    assert.deepEqual(await again.nativePaidOf(needed), got);
    assert.equal(chain.requests.getLogs - reads, 2, "read once");
    const kept = JSON.parse(fs.readFileSync(file, "utf8")).nativePaid;
    assert.deepEqual(kept, {
      [paid]: { [POOL.toLowerCase()]: "500" },
      [none]: {},
    });
  });

  it("keep a file that holds no record of the position manager's payments, its moves read from it", async () => {
    const chain = fakeChain(WALLET);
    const paid = chain.tx(110, WALLET, [[HEX, "out", 400, POOL]]);
    chain.paidByManager(paid, 110, WPLS, MANAGER, POOL, 500);
    await open(chain, 100, 300);
    const older = JSON.parse(fs.readFileSync(file, "utf8"));
    delete older.nativePaid;
    fs.writeFileSync(file, JSON.stringify(older));
    const reads = chain.requests.getLogs;

    const moves = await open(chain, 100, 300);

    assert.equal(chain.requests.getLogs, reads, "no move read again");
    assert.deepEqual(brief(moves.movesOf([HEX])), [
      [110, [[HEX, "out", 400n]]],
    ]);
    const got = await moves.nativePaidOf([{ txHash: paid, block: 110 }]);
    assert.deepEqual(got.get(paid), new Map([[POOL.toLowerCase(), 500n]]));
  });

  it("are not taken from a file another chain or wallet kept", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, OWNER, [[HEX, "in", 5, OWNER]]);
    fs.writeFileSync(
      file,
      JSON.stringify({
        key: "pulsechain-0x9999999999999999999999999999999999999999",
        fromBlock: 100,
        toBlock: 300,
        transfers: [],
        nfts: [],
        wraps: [],
        senders: {},
      }),
    );

    const moves = await open(chain, 100, 300);

    assert.equal(chain.requests.getLogs, 3, "read from the chain");
    assert.deepEqual(brief(moves.movesOf([HEX])), [[110, [[HEX, "in", 5n]]]]);
  });

  it("give a coin's moves as one read of the chain gives them", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, OWNER, [[HEX, "in", 5, OWNER]]);
    chain.tx(120, WALLET, [
      [WPLS, "out", 3, OWNER],
      [HEX, "out", 1, OWNER],
    ]);
    chain.tx(130, WALLET, [[WPLS, "wrap", 7]]);
    chain.tx(140, WALLET, [[WPLS, "unwrap", 2]]);

    const kept = (await open(chain, 100, 300)).movesOf([WPLS, HEX]);
    const read = await walletMovesInWindow({
      provider: chain.provider,
      ethersLib: chain.ethersLib,
      coins: [WPLS, HEX],
      wallet: WALLET,
      fromBlock: 100,
      toBlock: 300,
      wrappedNativeAddress: WPLS,
    });

    assert.deepEqual(kept, read);
  });
});

"use strict";

/**
 * @file test/wallet-transfers.test.js
 * @description Every move of a set of coins into and out of a wallet in a
 *   range of blocks, grouped by transaction, in chain order
 *   (`walletMovesInWindow`, src/bot/wallet-transfers.js), and the read
 *   behind it of every coin and NFT the wallet moved (`readWalletLogs`).
 *
 *   The LP Position Accounting Ledgers are built from these moves: which
 *   position's coins a transaction moved is told from the coins, their
 *   direction, and the address they came from or went to. So each move
 *   has to name all three, each transaction has to hold all of its moves
 *   and no other's, and the transactions have to come in the order the
 *   blockchain made them. A wrap and an unwrap of the native coin move
 *   the wrapped coin with events of their own, and count once. The read
 *   asks for the wallet alone, of no contract, so it answers every coin
 *   and every NFT in three queries; it keeps an NFT's moves apart, and
 *   leaves out a log that holds no amount, as a token sent unasked can
 *   emit, rather than fail.
 *
 *   The chain is a faked one (test/helpers/ledger-chain.js), read through
 *   the real chunked reader.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { id, zeroPadValue } = require("ethers");

const {
  walletMovesInWindow,
  readWalletLogs,
} = require("../src/bot/wallet-transfers");
const { fakeChain, ZERO } = require("./helpers/ledger-chain");

const WALLET = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const POOL = "0x3333333333333333333333333333333333333333";
const ROUTER = "0x4444444444444444444444444444444444444444";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const OTHER_COIN = "0x5555555555555555555555555555555555555555";

/** Read the chain's blocks 100 to 300 for WPLS and HEX. */
function read(chain, over = {}) {
  return walletMovesInWindow({
    provider: chain.provider,
    ethersLib: chain.ethersLib,
    coins: [WPLS, HEX],
    wallet: WALLET,
    fromBlock: 100,
    toBlock: 300,
    wrappedNativeAddress: WPLS,
    ...over,
  });
}

/** A move as the tests read one: coin, direction, amount, other address. */
const brief = (m) => [m.coin, m.dir, m.amount, m.other];

describe("the wallet's moves of a set of coins in a window", () => {
  it("are one entry for each transaction, holding every move of it, each with its coin, direction, amount and other address", async () => {
    const chain = fakeChain(WALLET);
    const removal = chain.tx(110, WALLET, [
      [WPLS, "in", 1000, POOL],
      [HEX, "in", 400, POOL],
    ]);
    const swap = chain.tx(120, WALLET, [
      [WPLS, "out", 500, ROUTER],
      [HEX, "in", 490, POOL],
    ]);
    const deposit = chain.tx(130, OWNER, [[WPLS, "in", 60, OWNER]]);

    const txs = await read(chain);

    assert.deepEqual(
      txs.map((t) => [t.txHash, t.block, t.moves.map(brief)]),
      [
        [
          removal,
          110,
          [
            [WPLS, "in", 1000n, POOL],
            [HEX, "in", 400n, POOL],
          ],
        ],
        [
          swap,
          120,
          [
            [WPLS, "out", 500n, ROUTER],
            [HEX, "in", 490n, POOL],
          ],
        ],
        [deposit, 130, [[WPLS, "in", 60n, OWNER]]],
      ],
    );
    assert.ok(txs.every((t) => t.moves.every((m) => m.wrap === false)));
  });

  it("hold no transaction outside the window, and no move of another coin", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(99, OWNER, [[WPLS, "in", 1, OWNER]]);
    const first = chain.tx(100, OWNER, [[WPLS, "in", 2, OWNER]]);
    const last = chain.tx(300, WALLET, [
      [HEX, "out", 3, OWNER],
      [OTHER_COIN, "in", 9, OWNER],
    ]);
    chain.tx(301, OWNER, [[WPLS, "in", 4, OWNER]]);

    const txs = await read(chain);

    assert.deepEqual(
      txs.map((t) => [t.txHash, t.moves.map(brief)]),
      [
        [first, [[WPLS, "in", 2n, OWNER]]],
        [last, [[HEX, "out", 3n, OWNER]]],
      ],
    );
  });

  it("come in the order the blockchain made them: by block, then by their place in it", async () => {
    const chain = fakeChain(WALLET);
    // Added out of order, as the reads of two coins come back.
    const third = chain.tx(200, WALLET, [[HEX, "out", 1, OWNER]], {
      txIndex: 7,
    });
    const first = chain.tx(150, OWNER, [[HEX, "in", 1, OWNER]], { txIndex: 9 });
    const second = chain.tx(200, OWNER, [[WPLS, "in", 1, OWNER]], {
      txIndex: 2,
    });

    const txs = await read(chain);

    assert.deepEqual(
      txs.map((t) => [t.txHash, t.block, t.txIndex]),
      [
        [first, 150, 9],
        [second, 200, 2],
        [third, 200, 7],
      ],
    );
  });

  it("hold a transaction's moves in the order of their logs, whichever coin's read brought them", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(150, WALLET, [
      [HEX, "out", 5, POOL],
      [WPLS, "out", 6, POOL],
      [HEX, "in", 1, POOL],
    ]);
    const [tx] = await read(chain);
    assert.deepEqual(tx.moves.map(brief), [
      [HEX, "out", 5n, POOL],
      [WPLS, "out", 6n, POOL],
      [HEX, "in", 1n, POOL],
    ]);
    assert.deepEqual(
      tx.moves.map((m) => m.logIndex),
      [0, 1, 2],
    );
  });

  it("are none when the window is empty or holds no move", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(150, OWNER, [[WPLS, "in", 1, OWNER]]);
    assert.deepEqual(await read(chain, { fromBlock: 151 }), []);
    assert.deepEqual(await read(chain, { fromBlock: 301, toBlock: 300 }), []);
  });
});

describe("a wrap and an unwrap of the native coin", () => {
  it("bring the wrapped coin in and take it out, each with no other address", async () => {
    const chain = fakeChain(WALLET);
    const wrap = chain.tx(110, WALLET, [[WPLS, "wrap", 700]]);
    const unwrap = chain.tx(120, WALLET, [[WPLS, "unwrap", 200]]);

    const txs = await read(chain);

    assert.deepEqual(
      txs.map((t) => [t.txHash, t.moves.map((m) => [...brief(m), m.wrap])]),
      [
        [wrap, [[WPLS, "in", 700n, null, true]]],
        [unwrap, [[WPLS, "out", 200n, null, true]]],
      ],
    );
  });

  it("count once where the wrapped coin also emits a transfer from or to the zero address", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, WALLET, [
      [WPLS, "in", 700, ZERO],
      [WPLS, "wrap", 700],
    ]);
    chain.tx(120, WALLET, [
      [WPLS, "out", 200, ZERO],
      [WPLS, "unwrap", 200],
      // A transfer to another address in the same transaction still counts.
      [WPLS, "out", 50, OWNER],
    ]);

    const txs = await read(chain);

    assert.deepEqual(
      txs.map((t) => t.moves.map((m) => [...brief(m), m.wrap])),
      [
        [[WPLS, "in", 700n, null, true]],
        [
          [WPLS, "out", 200n, null, true],
          [WPLS, "out", 50n, OWNER, false],
        ],
      ],
    );
  });

  it("count as one move of their sum where one transaction wraps more than once", async () => {
    const chain = fakeChain(WALLET);
    const both = chain.tx(110, WALLET, [
      [WPLS, "wrap", 300],
      [WPLS, "wrap", 400],
    ]);

    const txs = await read(chain);

    assert.deepEqual(
      txs.map((t) => [t.txHash, t.moves.map((m) => [...brief(m), m.wrap])]),
      [[both, [[WPLS, "in", 700n, null, true]]]],
    );
  });

  it("count for none of the coins when the wrapped native coin is none of them", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, WALLET, [[WPLS, "wrap", 700]]);
    chain.tx(120, OWNER, [[HEX, "in", 5, OWNER]]);

    const txs = await read(chain, { coins: [HEX] });

    assert.deepEqual(
      txs.map((t) => t.moves.map(brief)),
      [[[HEX, "in", 5n, OWNER]]],
    );
  });

  it("are read in one query with the unwraps, beside one query for every coin's transfers in and one for every coin's out", async () => {
    const chain = fakeChain(WALLET);
    await read(chain);
    // Every coin's transfers in, every coin's out, and the wraps with the
    // unwraps: three queries for the window, whatever the number of coins.
    assert.equal(chain.requests.getLogs, 3);
    const one = fakeChain(WALLET);
    await read(one, { coins: [HEX] });
    assert.equal(one.requests.getLogs, 3, "one coin costs the same three");
  });
});

describe("the read of every coin and NFT the wallet moved", () => {
  const PM = "0x6666666666666666666666666666666666666666";

  it("keeps every coin's moves, asked for or not, and an NFT's apart with its contract and its id", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, OWNER, [[OTHER_COIN, "in", 9, OWNER]]);
    chain.tx(120, OWNER, [[HEX, "in", 5, OWNER]]);
    chain.mintNft("0x" + "7a".repeat(32), 130, 4242, PM);

    const read = await readWalletLogs({
      provider: chain.provider,
      ethersLib: chain.ethersLib,
      wallet: WALLET,
      fromBlock: 100,
      toBlock: 300,
    });

    assert.deepEqual(
      read.transfers.map((t) => [t.coin, t.dir, t.amount, t.other]),
      [
        [OTHER_COIN.toLowerCase(), "in", 9n, OWNER.toLowerCase()],
        [HEX.toLowerCase(), "in", 5n, OWNER.toLowerCase()],
      ],
    );
    assert.deepEqual(
      read.nfts.map((n) => [n.contract, n.dir, n.other, n.tokenId, n.block]),
      [[PM.toLowerCase(), "in", ZERO, "4242", 130]],
    );
    // Two queries for every contract's transfers; none given a wrapped coin.
    assert.equal(chain.requests.getLogs, 2);
  });

  it("leaves out a transfer whose data holds no amount, and reads on", async () => {
    const transfer = id("Transfer(address,address,uint256)");
    const log = (data, block) => ({
      address: OTHER_COIN,
      topics: [transfer, zeroPadValue(OWNER, 32), zeroPadValue(WALLET, 32)],
      data,
      blockNumber: block,
      transactionHash: "0x" + String(block).padStart(64, "0"),
      transactionIndex: 0,
      index: 0,
    });
    const provider = {
      getBlockNumber: async () => 300,
      async getLogs(filter) {
        return filter.topics[2] === null
          ? []
          : [log("0x", 110), log("0x07", 120)];
      },
    };

    const read = await readWalletLogs({
      provider,
      ethersLib: { id, zeroPadValue },
      wallet: WALLET,
      fromBlock: 100,
      toBlock: 300,
    });

    assert.deepEqual(
      read.transfers.map((t) => [t.block, t.amount]),
      [[120, 7n]],
    );
  });
});

describe("a read that fails", () => {
  it("fails the whole answer, so no move is taken for missing", async () => {
    const chain = fakeChain(WALLET);
    chain.tx(110, OWNER, [[WPLS, "in", 1, OWNER]]);
    chain.failNextRead("query refused");
    await assert.rejects(read(chain), /query refused/);
  });
});

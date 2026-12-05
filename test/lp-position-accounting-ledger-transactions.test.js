"use strict";

/**
 * @file test/lp-position-accounting-ledger-transactions.test.js
 * @description What each of the wallet's transactions was, as the LP
 *   Position Accounting Ledgers' rules take it, told from the coins it
 *   moved (src/bot/lp-position-accounting-ledger-transactions.js).
 *
 *   A transaction names no position and says nothing of its purpose, so
 *   the ledgers depend on its shape being read right: a swap is not a
 *   removal though the pool pays the wallet in both, a deposit is not a
 *   coin the owner moved by hand, and a removal belongs to the position
 *   whose pool paid it. A transaction read as the wrong kind puts coins
 *   in the wrong ledger, or counts money put in that never was.
 *
 *   Position A is WPLS/HEX and position B is WPLS/PLSX, each with a pool
 *   of its own, in one wallet. The NFT a removal or a mint names comes
 *   from what the scans recorded of the position, by the transaction, and
 *   from the one read of a block's mints where nothing is recorded yet.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  ledgerTransactions,
  sendersNeeded,
  nftReadsNeeded,
} = require("../src/bot/lp-position-accounting-ledger-transactions");

// With letters in both cases: an address is the same in any case.
const WALLET = "0x1111111111111111111111111111111111aBcDeF";
const OWNER = "0x2222222222222222222222222222222222222222";
// With letters in both cases: a move names an address in lower case.
const POOL_A = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const POOL_B = "0x4444444444444444444444444444444444444444";
const OTHER_POOL = "0x5555555555555555555555555555555555555555";
const ROUTER = "0x6666666666666666666666666666666666666666";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const PLSX = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";

/** A transaction's hash, made from its block. */
const hashAt = (block) => "0x" + String(block).padStart(64, "0");

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) => `pulsechain-${WALLET}-${MANAGER}-${tokenId}`;

/**
 * Position A, WPLS/HEX: it holds NFT 101, and its pool's history records
 * its rebalance's mint of 102 at block 201, by that transaction. The scan
 * has read its pool's history to block 1000.
 */
const A = {
  key: keyOf(102),
  coins: [WPLS, HEX],
  pool: POOL_A,
  nft: "101",
  mints: new Map([[hashAt(201), "102"]]),
  scannedTo: 1000,
};
/** Position B, WPLS/PLSX: NFT 201, with nothing minted since. */
const B = {
  key: keyOf(201),
  coins: [WPLS, PLSX],
  pool: POOL_B,
  nft: "201",
  mints: new Map(),
  scannedTo: 1000,
};

/**
 * A transaction at a block with its moves, each
 * `[coin, "in" | "out", amount, the other address]`, or
 * `[coin, "wrap" | "unwrap", amount]`.
 */
function tx(block, moves) {
  return {
    txHash: hashAt(block),
    block,
    txIndex: 0,
    moves: moves.map(([coin, dir, amount, other], logIndex) => ({
      coin,
      dir: dir === "wrap" ? "in" : dir === "unwrap" ? "out" : dir,
      amount: BigInt(amount),
      other: other === undefined ? null : other.toLowerCase(),
      wrap: dir === "wrap" || dir === "unwrap",
      logIndex,
    })),
  };
}

/** Tell the transactions, each sent by `sender` unless `senders` says. */
function told(txs, { sender = WALLET, senders, ...over } = {}) {
  const o = {
    txs,
    positions: [A, B],
    positionManager: MANAGER,
    wallet: WALLET,
    ...over,
  };
  return ledgerTransactions({
    ...o,
    senders: senders ?? new Map(sendersNeeded(o).map((hash) => [hash, sender])),
  });
}

/** A transaction as told, without its block and hash. */
function kindOf(t) {
  const { block, txHash, ...rest } = t;
  assert.equal(txHash, hashAt(block), "it names its transaction");
  return rest;
}

describe("coins out of a position and into one", () => {
  it("are a removal when they come in from the position's pool, with the NFT it had then", () => {
    const [removal] = told([
      tx(110, [
        [WPLS, "in", 1000, POOL_A],
        [HEX, "in", 400, POOL_A],
        // Two transfers of one coin, as a removal and a collect make.
        [WPLS, "in", 7, POOL_A],
      ]),
    ]);
    assert.deepEqual(kindOf(removal), {
      kind: "fromPosition",
      position: A.key,
      tokenId: "101",
      coins: [
        { coin: WPLS, amount: 1007n },
        { coin: HEX, amount: 400n },
      ],
    });
    assert.equal(removal.block, 110);
  });

  it("are a mint or a compound's deposit when they go out to the position's pool", () => {
    const [deposit, mint] = told([
      tx(150, [[HEX, "out", 10, POOL_A]]),
      tx(201, [
        [WPLS, "out", 645, POOL_A],
        [HEX, "out", 642, POOL_A],
      ]),
    ]);
    // No record names block 150's, and the scan read that block: no mint.
    assert.deepEqual(kindOf(deposit), {
      kind: "intoPosition",
      position: A.key,
      tokenId: "101",
      coins: [{ coin: HEX, amount: 10n }],
    });
    // The record of the rebalance names the NFT its mint made.
    assert.deepEqual(kindOf(mint), {
      kind: "intoPosition",
      position: A.key,
      tokenId: "102",
      coins: [
        { coin: WPLS, amount: 645n },
        { coin: HEX, amount: 642n },
      ],
    });
  });

  it("are each position's own when one transaction moves two positions' coins", () => {
    const kinds = told([
      tx(110, [
        [WPLS, "in", 300, POOL_B],
        [PLSX, "in", 300, POOL_B],
        [WPLS, "out", 300, POOL_A],
        [HEX, "out", 50, POOL_A],
      ]),
    ]).map(kindOf);
    assert.deepEqual(kinds, [
      {
        kind: "fromPosition",
        position: B.key,
        tokenId: "201",
        coins: [
          { coin: WPLS, amount: 300n },
          { coin: PLSX, amount: 300n },
        ],
      },
      {
        kind: "intoPosition",
        position: A.key,
        tokenId: "101",
        coins: [
          { coin: WPLS, amount: 300n },
          { coin: HEX, amount: 50n },
        ],
      },
    ]);
  });

  it("are the position's when the position manager pays out and one position alone holds every coin it sent", () => {
    const [both, one] = told([
      tx(110, [
        [WPLS, "in", 5, MANAGER],
        [HEX, "in", 6, MANAGER],
      ]),
      // WPLS alone: positions A and B both hold it.
      tx(120, [[WPLS, "in", 5, MANAGER]]),
    ]);
    assert.deepEqual(kindOf(both), {
      kind: "fromPosition",
      position: A.key,
      tokenId: "101",
      coins: [
        { coin: WPLS, amount: 5n },
        { coin: HEX, amount: 6n },
      ],
    });
    assert.deepEqual(kindOf(one), { kind: "arrived", coin: WPLS, amount: 5n });
  });

  it("are no position's when the position names no pool, or the pool is no managed position's", () => {
    const old = { key: keyOf(99), coins: [WPLS, HEX] };
    const kinds = told(
      [
        tx(110, [
          [WPLS, "in", 5, OTHER_POOL],
          [HEX, "in", 6, OTHER_POOL],
        ]),
        tx(120, [[WPLS, "out", 9, OTHER_POOL]]),
        // The position manager pays the two coins that position holds.
        tx(130, [
          [WPLS, "in", 2, MANAGER],
          [HEX, "in", 3, MANAGER],
        ]),
      ],
      { positions: [old, B] },
    ).map(kindOf);
    assert.deepEqual(kinds, [
      { kind: "arrived", coin: WPLS, amount: 5n },
      { kind: "arrived", coin: HEX, amount: 6n },
      { kind: "left", coin: WPLS, amount: 9n },
      { kind: "arrived", coin: WPLS, amount: 2n },
      { kind: "arrived", coin: HEX, amount: 3n },
    ]);
  });
});

describe("the NFT a removal or a mint names", () => {
  const into = (block) =>
    tx(block, [
      [WPLS, "out", 645, POOL_A],
      [HEX, "out", 642, POOL_A],
    ]);
  const outOf = (block) => tx(block, [[WPLS, "in", 9, POOL_A]]);

  it("is the one the last mint went into, for a removal after it", () => {
    const [, removal] = told([into(201), outOf(300)]);
    assert.equal(removal.tokenId, "102");
    assert.equal(removal.position, A.key);
  });

  it("is read from the block's mints only for coins into the pool, with no record, in a block the pool's scan has not read", () => {
    const txs = [into(201), into(900), into(1100), outOf(1200)];
    const o = {
      txs,
      positions: [A, B],
      positionManager: MANAGER,
      wallet: WALLET,
    };
    // Block 201's mint has its record, and the scan read block 900.
    assert.deepEqual(nftReadsNeeded(o), [
      { txHash: hashAt(1100), block: 1100 },
    ]);

    // Another position's rebalance, told before its record was written.
    const minted = told(txs, { minted: new Map([[hashAt(1100), "103"]]) });
    assert.deepEqual(
      minted.map((t) => t.tokenId),
      ["102", "102", "103", "103"],
    );
    // A block that minted nothing: a deposit into the NFT it holds.
    const none = told(txs, { minted: new Map([[hashAt(1100), null]]) });
    assert.deepEqual(
      none.map((t) => t.tokenId),
      ["102", "102", "102", "102"],
    );
  });

  it("is not told while the mints of such a block were not read", () => {
    assert.throws(
      () => told([into(1100)]),
      /the NFTs minted in transaction 0x0+1100 were not read/,
    );
  });
});

describe("a swap", () => {
  it("is one coin out and another in, whoever is paid and whoever pays", () => {
    const kinds = told([
      // Through a router, the position's own pool paying the wallet.
      tx(120, [
        [WPLS, "out", 500, ROUTER],
        [HEX, "in", 490, POOL_A],
      ]),
      // Through the position's own pool both ways.
      tx(130, [
        [HEX, "out", 245, POOL_A],
        [WPLS, "in", 240, POOL_A],
      ]),
    ]).map(kindOf);
    assert.deepEqual(kinds, [
      {
        kind: "swap",
        sold: { coin: WPLS, amount: 500n },
        bought: { coin: HEX, amount: 490n },
      },
      {
        kind: "swap",
        sold: { coin: HEX, amount: 245n },
        bought: { coin: WPLS, amount: 240n },
      },
    ]);
  });

  it("counts what each coin moved in all, so a part sent back does not hide it", () => {
    const [swap] = told([
      tx(120, [
        [WPLS, "out", 500, ROUTER],
        [WPLS, "in", 20, ROUTER],
        [HEX, "in", 300, ROUTER],
        [HEX, "in", 170, POOL_A],
      ]),
    ]);
    assert.deepEqual(kindOf(swap), {
      kind: "swap",
      sold: { coin: WPLS, amount: 480n },
      bought: { coin: HEX, amount: 470n },
    });
  });

  it("is not read into a transaction that moves a third coin, or only one way", () => {
    const kinds = told([
      tx(120, [
        [WPLS, "out", 500, ROUTER],
        [HEX, "in", 490, ROUTER],
        [PLSX, "in", 3, ROUTER],
      ]),
    ]).map(kindOf);
    assert.deepEqual(kinds, [
      { kind: "arrived", coin: HEX, amount: 490n },
      { kind: "arrived", coin: PLSX, amount: 3n },
      { kind: "left", coin: WPLS, amount: 500n },
    ]);

    // Two coins that both come in, or both go out, are no swap either.
    const oneWay = told([
      tx(121, [
        [WPLS, "in", 500, ROUTER],
        [HEX, "in", 490, ROUTER],
      ]),
      tx(122, [
        [WPLS, "out", 500, ROUTER],
        [HEX, "out", 490, ROUTER],
      ]),
    ]).map(kindOf);
    assert.deepEqual(oneWay, [
      { kind: "arrived", coin: WPLS, amount: 500n },
      { kind: "arrived", coin: HEX, amount: 490n },
      { kind: "left", coin: WPLS, amount: 500n },
      { kind: "left", coin: HEX, amount: 490n },
    ]);
  });
});

describe("coins that come in from elsewhere", () => {
  const depositTx = tx(130, [[WPLS, "in", 60, OWNER]]);

  it("are a deposit when one coin comes in, nothing goes out, and someone else sent the transaction", () => {
    const [deposit] = told([depositTx], { sender: OWNER });
    // With no dollar value: the deposit count prices each deposit.
    assert.deepEqual(kindOf(deposit), {
      kind: "deposit",
      coin: WPLS,
      amount: 60n,
      usd: null,
    });
  });

  it("arrived by hand when the wallet sent the transaction itself", () => {
    const [arrived] = told([depositTx], { sender: WALLET });
    assert.deepEqual(kindOf(arrived), {
      kind: "arrived",
      coin: WPLS,
      amount: 60n,
    });
    // The wallet's address in another case is still the wallet's.
    assert.equal(
      told([depositTx], { sender: WALLET.toUpperCase().replace("0X", "0x") })[0]
        .kind,
      "arrived",
    );
  });

  it("arrived by hand when two coins come in, whoever sent it: a deposit brings one", () => {
    const o = {
      txs: [
        tx(130, [
          [WPLS, "in", 60, OWNER],
          [HEX, "in", 5, OWNER],
        ]),
      ],
      positions: [A, B],
      positionManager: MANAGER,
      wallet: WALLET,
    };
    assert.deepEqual(sendersNeeded(o), []);
    assert.deepEqual(
      ledgerTransactions({ ...o, senders: new Map() }).map(kindOf),
      [
        { kind: "arrived", coin: WPLS, amount: 60n },
        { kind: "arrived", coin: HEX, amount: 5n },
      ],
    );
  });

  it("need their sender read only where it decides: one coin in, nothing out, no swap and no position's coins", () => {
    const txs = [
      tx(110, [[WPLS, "in", 1000, POOL_A]]), // a removal
      tx(120, [
        [WPLS, "out", 500, ROUTER],
        [HEX, "in", 490, ROUTER],
      ]), // a swap
      depositTx, // the one
      tx(140, [[WPLS, "wrap", 700]]), // a wrap
      tx(150, [[WPLS, "out", 5, OWNER]]), // coins that left
      tx(160, [
        [WPLS, "in", 1, OWNER],
        [WPLS, "in", 2, OWNER],
      ]), // one coin, in two transfers
      tx(170, [
        [WPLS, "in", 5, POOL_A],
        [HEX, "in", 6, OWNER],
      ]), // one coin from elsewhere, beside a position's own
    ];
    assert.deepEqual(
      sendersNeeded({
        txs,
        positions: [A, B],
        positionManager: MANAGER,
        wallet: WALLET,
      }),
      [hashAt(130), hashAt(160)],
    );
  });

  it("are not told while the sender that decides was not read", () => {
    assert.throws(
      () => told([depositTx], { senders: new Map() }),
      /the sender of transaction 0x0+130 was not read/,
    );
  });
});

describe("a wrap and an unwrap of the native coin", () => {
  it("are a deposit of the wrapped coin, though the wallet sent it, and coins that left", () => {
    const kinds = told([
      tx(140, [[WPLS, "wrap", 700]]),
      tx(150, [[WPLS, "unwrap", 200]]),
    ]).map(kindOf);
    assert.deepEqual(kinds, [
      { kind: "deposit", coin: WPLS, amount: 700n, usd: null },
      { kind: "left", coin: WPLS, amount: 200n },
    ]);
  });

  it("stand beside the transaction's swap: the wrap before it, the unwrap after", () => {
    const kinds = told([
      tx(140, [
        [WPLS, "wrap", 700],
        [WPLS, "out", 700, ROUTER],
        [HEX, "in", 690, ROUTER],
      ]),
      tx(150, [
        [HEX, "out", 100, ROUTER],
        [WPLS, "in", 98, ROUTER],
        [WPLS, "unwrap", 98],
      ]),
    ]).map(kindOf);
    assert.deepEqual(kinds, [
      { kind: "deposit", coin: WPLS, amount: 700n, usd: null },
      {
        kind: "swap",
        sold: { coin: WPLS, amount: 700n },
        bought: { coin: HEX, amount: 690n },
      },
      {
        kind: "swap",
        sold: { coin: HEX, amount: 100n },
        bought: { coin: WPLS, amount: 98n },
      },
      { kind: "left", coin: WPLS, amount: 98n },
    ]);
  });
});

describe("coins that go out elsewhere", () => {
  it("left by hand", () => {
    const [left] = told([tx(150, [[HEX, "out", 5, OWNER]])]);
    assert.deepEqual(kindOf(left), { kind: "left", coin: HEX, amount: 5n });
  });
});

describe("the transactions as told", () => {
  it("come in the order given, each with its block and its hash", () => {
    const kinds = told([
      tx(110, [[WPLS, "in", 1000, POOL_A]]),
      tx(120, [
        [WPLS, "out", 500, ROUTER],
        [HEX, "in", 490, ROUTER],
      ]),
      tx(201, [[HEX, "out", 490, POOL_A]]),
    ]);
    assert.deepEqual(
      kinds.map((t) => [t.kind, t.block, t.txHash]),
      [
        ["fromPosition", 110, hashAt(110)],
        ["swap", 120, hashAt(120)],
        ["intoPosition", 201, hashAt(201)],
      ],
    );
  });

  it("are none for no transaction, and for one that moved nothing", () => {
    assert.deepEqual(told([]), []);
    assert.deepEqual(told([tx(110, [])]), []);
  });
});

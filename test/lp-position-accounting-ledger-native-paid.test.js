"use strict";

/**
 * @file test/lp-position-accounting-ledger-native-paid.test.js
 * @description A mint made by hand that pays its pool's wrapped native
 *   coin in the native coin itself, as the 9mm web app does: the
 *   transaction carries PLS, and the position manager wraps it and pays
 *   the pool, so no move of the wallet's records that side. The LP
 *   Position Accounting Ledgers read what the position manager paid the
 *   pool (`nativePaidIn`, src/bot/wallet-transfers.js, kept by
 *   src/bot/wallet-moves-cache.js), tell it as part of the mint
 *   (src/bot/lp-position-accounting-ledger-transactions.js) and enter it as
 *   money the mint's own transaction put in
 *   (src/bot/lp-position-accounting-ledger-rules.js).
 *
 *   Without it, that side would be in no ledger: a Rebalance entry from the
 *   NFT would read a gain of about the side's whole value, and the
 *   position's Total Lifetime Deposit would be short of it.
 *
 *   Position A is WPLS/HEX; position C is HEX/PLSX, a pool with no wrapped
 *   native coin.
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { coinsFromUnits, crystallizedIl } = require("../src/lib/coin-value");
const {
  readLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  ledgerTransactions,
  sendersNeeded,
  nativePaidNeeded,
} = require("../src/bot/lp-position-accounting-ledger-transactions");
const {
  ledgerEntriesFor,
} = require("../src/bot/lp-position-accounting-ledger-rules");
const { coinsIntoNft } = require("../src/bot/rebalance-ledger-coins");
const {
  ledgerMoneyFlows,
} = require("../src/bot/lp-position-accounting-ledger-sums");
const { fakeChain } = require("./helpers/ledger-chain");
const fixtures = require("./helpers/ledger-build-fixtures");

const WALLET = "0x1111111111111111111111111111111111aBcDeF";
const OWNER = "0x2222222222222222222222222222222222222222";
const POOL_A = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const POOL_C = "0x5555555555555555555555555555555555555555";
const ROUTER = "0x6666666666666666666666666666666666666666";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const PLSX = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";

/** A transaction's hash, made from its block. */
const hashAt = (block) => "0x" + String(block).padStart(64, "0");

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) => `pulsechain-${WALLET}-${MANAGER}-${tokenId}`;

/** Position A, WPLS/HEX: NFT 101, its rebalance's mint of 102 at block 201. */
const A = {
  key: keyOf(102),
  coins: [WPLS, HEX],
  pool: POOL_A,
  nft: "101",
  mints: new Map([[hashAt(201), "102"]]),
  scannedTo: 1000,
};
/** Position C, HEX/PLSX: no wrapped native coin in its pool. */
const C = {
  key: keyOf(301),
  coins: [HEX, PLSX],
  pool: POOL_C,
  nft: "301",
  mints: new Map(),
  scannedTo: 1000,
};

/**
 * A transaction at a block with its moves, each
 * `[coin, "in" | "out", amount, the other address]`.
 */
function tx(block, moves) {
  return {
    txHash: hashAt(block),
    block,
    txIndex: 0,
    moves: moves.map(([coin, dir, amount, other], logIndex) => ({
      coin,
      dir,
      amount: BigInt(amount),
      other: other.toLowerCase(),
      wrap: false,
      logIndex,
    })),
  };
}

/** The options the transactions are told with, on PulseChain. */
const told = (txs, over = {}) => ({
  txs,
  positions: [A, C],
  positionManager: MANAGER,
  wallet: WALLET,
  wrappedNative: WPLS,
  ...over,
});

/** What the position manager paid position A's pool in a transaction. */
const paidToA = (block, amount) =>
  new Map([[hashAt(block), new Map([[POOL_A.toLowerCase(), amount]])]]);

/** A transaction as told, without its block and hash. */
function kindOf(t) {
  const { block, txHash, ...rest } = t;
  assert.equal(txHash, hashAt(block), "it names its transaction");
  return rest;
}

/** The HEX-only mint of NFT 101 the tests start from. */
const HEX_ONLY_MINT = () => tx(60, [[HEX, "out", 400, POOL_A]]);

describe("a mint that may have paid its pool's wrapped native coin in the native coin", () => {
  it("is named for a read when it sends a pool of the wrapped native coin none of it, and only then", () => {
    const txs = [
      HEX_ONLY_MINT(),
      tx(61, [
        [WPLS, "out", 500, POOL_A],
        [HEX, "out", 400, POOL_A],
      ]),
      tx(62, [[PLSX, "out", 300, POOL_C]]),
      tx(63, [
        [WPLS, "out", 155, ROUTER],
        [HEX, "in", 152, ROUTER],
      ]),
      tx(64, [[HEX, "in", 400, POOL_A]]),
    ];
    assert.deepEqual(nativePaidNeeded(told(txs)), [
      { txHash: hashAt(60), block: 60 },
    ]);
  });

  it("is named for none on a chain with no wrapped native coin", () => {
    const txs = [HEX_ONLY_MINT()];
    assert.deepEqual(nativePaidNeeded(told(txs, { wrappedNative: "" })), []);
    assert.deepEqual(
      nativePaidNeeded(told(txs, { wrappedNative: undefined })),
      [],
    );
  });

  it("puts what the position manager paid the pool into the mint, named as paid in the native coin", () => {
    const [mint] = ledgerTransactions({
      ...told([HEX_ONLY_MINT()]),
      nativePaid: paidToA(60, 500n),
    });
    assert.deepEqual(kindOf(mint), {
      kind: "intoPosition",
      position: A.key,
      tokenId: "101",
      coins: [
        { coin: HEX, amount: 400n },
        { coin: WPLS, amount: 500n },
      ],
      native: [{ coin: WPLS, amount: 500n }],
    });
  });

  it("is the wallet's coins alone when the position manager paid the pool nothing, or paid another address", () => {
    const tell = (paid) =>
      ledgerTransactions({
        ...told([HEX_ONLY_MINT()]),
        nativePaid: new Map([[hashAt(60), paid]]),
      })[0];
    const plain = {
      kind: "intoPosition",
      position: A.key,
      tokenId: "101",
      coins: [{ coin: HEX, amount: 400n }],
    };
    assert.deepEqual(kindOf(tell(new Map())), plain);
    assert.deepEqual(
      kindOf(tell(new Map([[ROUTER.toLowerCase(), 500n]]))),
      plain,
    );
  });

  it("is not told while what it paid in the native coin was not read", () => {
    assert.throws(
      () =>
        ledgerTransactions({
          ...told([HEX_ONLY_MINT()]),
          nativePaid: new Map(),
        }),
      /paid its pool in the native coin was not read/,
    );
  });
});

describe("the part of a mint paid in the native coin, in the position's ledger", () => {
  const POSITION = { key: A.key, coins: [WPLS, HEX], nft: "101" };
  const MINT = hashAt(60);
  /** A mint of NFT 101 at block 60, its `native` part named. */
  const mint = (coins, native) => ({
    kind: "intoPosition",
    block: 60,
    txHash: MINT,
    position: A.key,
    tokenId: "101",
    coins,
    native,
  });

  it("is money the mint's own transaction put in, and goes into the NFT with the rest", () => {
    const r = ledgerEntriesFor({
      positions: [POSITION],
      waiting: {
        deposits: [{ coin: HEX, amount: "400", txHash: hashAt(50), block: 50 }],
      },
      transactions: [
        mint(
          [
            { coin: HEX, amount: "400" },
            { coin: WPLS, amount: "500" },
          ],
          [{ coin: WPLS, amount: "500" }],
        ),
      ],
    });
    const at = { block: 60, txHash: MINT };
    assert.deepEqual(r.entries[A.key], [
      {
        kind: "fromDeposit",
        ...at,
        coin: WPLS,
        amount: "500",
        depositTxHash: MINT,
        depositBlock: 60,
      },
      {
        kind: "fromDeposit",
        ...at,
        coin: HEX,
        amount: "400",
        depositTxHash: hashAt(50),
        depositBlock: 50,
      },
      { kind: "intoPosition", ...at, coin: HEX, amount: "400", tokenId: "101" },
      {
        kind: "intoPosition",
        ...at,
        coin: WPLS,
        amount: "500",
        tokenId: "101",
      },
    ]);
  });

  it("takes nothing from a deposit that waits, and leaves the wrapped coin the ledger held in it", () => {
    const r = ledgerEntriesFor({
      positions: [POSITION],
      entries: {
        [A.key]: [
          {
            kind: "fromPosition",
            block: 40,
            txHash: hashAt(40),
            coin: WPLS,
            amount: "200",
            tokenId: "100",
          },
        ],
      },
      waiting: {
        deposits: [
          { coin: WPLS, amount: "300", txHash: hashAt(50), block: 50 },
        ],
      },
      transactions: [
        mint([{ coin: WPLS, amount: "500" }], [{ coin: WPLS, amount: "500" }]),
      ],
    });
    assert.deepEqual(
      r.entries[A.key].map((e) => [e.kind, e.amount, e.depositTxHash]),
      [
        ["fromDeposit", "500", MINT],
        ["intoPosition", "500", undefined],
      ],
    );
    assert.deepEqual(
      r.waiting.deposits.map((d) => [d.txHash, d.amount]),
      [[hashAt(50), 300n]],
      "the deposit still waits",
    );
  });
});

describe("a rebalance from an NFT minted with the native coin", () => {
  it("reads the impermanent loss it crystallized, and the money put in holds the side paid in the native coin", () => {
    // NFT 101: 1,000 HEX from a deposit and 800 WPLS paid in PLS; removed
    // for 790 WPLS and 1,010 HEX, which mint NFT 102.
    const txs = [
      tx(55, [[HEX, "in", 1000, OWNER]]),
      tx(60, [[HEX, "out", 1000, POOL_A]]),
      tx(100, [
        [WPLS, "in", 790, POOL_A],
        [HEX, "in", 1010, POOL_A],
      ]),
      tx(201, [
        [WPLS, "out", 790, POOL_A],
        [HEX, "out", 1010, POOL_A],
      ]),
    ];
    const o = told(txs);
    const transactions = ledgerTransactions({
      ...o,
      senders: new Map(sendersNeeded(o).map((hash) => [hash, OWNER])),
      nativePaid: paidToA(60, 800n),
    });
    const { entries } = ledgerEntriesFor({
      positions: [{ key: A.key, coins: [WPLS, HEX], nft: "101" }],
      transactions,
    });
    const own = entries[A.key];
    const pool = { token0: WPLS, token1: HEX };

    const into = coinsIntoNft(own, "101", pool);
    assert.deepEqual(into, [800n, 1000n], "both sides went into NFT 101");
    assert.deepEqual(ledgerMoneyFlows(own, pool).putIn, {
      raw0: 800n,
      raw1: 1000n,
    });
    // The figure, at one price for both coins and with no swap: what came
    // out against what went in.
    const out = coinsFromUnits(790n, 1010n, 0, 0);
    const il = crystallizedIl(
      {
        coinsIn: coinsFromUnits(into[0], into[1], 0, 0),
        coinsOut: out,
        beforeRebalance: out,
        afterRebalance: out,
      },
      1,
      1,
    );
    assert.deepEqual(il, { usd: 0, pct: 0 });
  });
});

describe("a build of the ledgers over a mint paid partly in the native coin", () => {
  afterEach(() => fixtures.forgetRecords());

  it("enters the side the position manager paid as money put in, from one read of the chain, kept", async () => {
    const dir = makeTestTempFolder("ledger-native-paid");
    const chain = fakeChain(fixtures.WALLET);
    chain.holds(fixtures.HEX, 400);
    const mintTx = chain.tx(60, fixtures.WALLET, [
      [fixtures.HEX, "out", 400, fixtures.POOL_A],
    ]);
    chain.paidByManager(
      mintTx,
      60,
      fixtures.WPLS,
      config.POSITION_MANAGER,
      fixtures.POOL_A,
      500,
    );
    const positions = [fixtures.positionA(false)];

    const r = await fixtures.buildWith(chain, positions, { dir });

    assert.equal(r.built, true, r.why);
    const entries = readLedger(fixtures.keyOf("101"), dir).entries;
    const wpls = entries.filter((e) => e.coin === fixtures.WPLS);
    assert.deepEqual(
      wpls.map((e) => [e.kind, e.amount, e.depositTxHash, e.tokenId]),
      [
        ["fromDeposit", "500", mintTx, undefined],
        ["intoPosition", "500", undefined, "101"],
      ],
    );
    const reads = chain.requests.getLogs;
    // Reload Current Position's mark: the next build starts from the mint.
    const marked = readLedger(fixtures.keyOf("101"), dir);
    writeLedger(
      fixtures.keyOf("101"),
      { ...marked, rebuildRequested: true },
      dir,
    );
    const again = await fixtures.buildWith(chain, positions, { dir });
    assert.equal(again.full, true);
    assert.equal(
      chain.requests.getLogs,
      reads,
      "the payment is not read again",
    );
    assert.deepEqual(readLedger(fixtures.keyOf("101"), dir).entries, entries);
  });
});

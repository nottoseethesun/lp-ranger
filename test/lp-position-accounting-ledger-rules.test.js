"use strict";

/**
 * @file test/lp-position-accounting-ledger-rules.test.js
 * @description Which LP Position Accounting Ledger gets which coins
 *   (src/bot/lp-position-accounting-ledger-rules.js): the scenarios the
 *   user was shown when they approved the design.
 *
 *   A wallet's positions can share a coin, and a rebalance or a compound
 *   of one uses the wallet's whole balance of its pool's two coins. Each
 *   position keeps a ledger of its own coins in the wallet, and the rules
 *   say whose coins each transaction moved. Here: another position
 *   rebalances in between, another position's rebalance has stopped
 *   half-way too, a compound that takes more than its fees, and a deposit
 *   that waits. The swaps, the coins in no ledger and a position no
 *   longer managed are in
 *   test/lp-position-accounting-ledger-rules-by-hand.test.js.
 *
 *   Position A is WPLS/HEX and position B is WPLS/PLSX, in one wallet.
 *   One unit of a coin is one dollar throughout, so the amounts read as
 *   the dollars of the user's examples. Every ledger the rules make is
 *   also held to what a ledger file must hold (`run`,
 *   test/helpers/lp-position-accounting-ledger-rules.js).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  WPLS,
  HEX,
  PLSX,
  DAI,
  keyOf,
  nfts,
  A,
  B,
  hashAt,
  at,
  removal,
  mint,
  swap,
  heldBefore,
  depositAt,
  holds,
  brief,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");

describe("another position rebalances in between", () => {
  /*-
   *  10:00 A's liquidity is removed: $1,000 of WPLS.
   *  10:01 A swaps $500 of WPLS for $490 of HEX, then stops.
   *  10:05 B rebalances; its mint uses the wallet's whole WPLS, A's $500
   *        included.
   *  11:00 Rebalance Now on A: a swap that costs $5, then its mint.
   */
  const txs = [
    removal(100, "101", [[WPLS, 1000]]),
    swap(101, [WPLS, 500], [HEX, 490]),
    removal(105, "201", [
      [WPLS, 200],
      [PLSX, 300],
    ]),
    swap(106, [PLSX, 100], [WPLS, 95]),
    mint(107, "202", [
      [WPLS, 795],
      [PLSX, 200],
    ]),
    swap(200, [HEX, 245], [WPLS, 240]),
    mint(201, "102", [
      [WPLS, 240],
      [HEX, 245],
    ]),
  ];
  const upTo = (n) => run({ positions: [A, B], transactions: txs.slice(0, n) });

  it("holds A's coins in A's ledger through its removal and its swap", () => {
    assert.deepEqual(holds(upTo(1).entries[A.key]), { WPLS: 1000n });
    assert.deepEqual(holds(upTo(2).entries[A.key]), { WPLS: 500n, HEX: 490n });
  });

  it("moves A's $500 of WPLS to B at B's mint, out of one ledger and into the other", () => {
    const { entries } = upTo(5);
    assert.deepEqual(holds(entries[A.key]), { HEX: 490n });
    assert.deepEqual(holds(entries[B.key]), {});
    assert.deepEqual(brief(entries[A.key].at(-1)), [
      "toAnotherPosition",
      107,
      WPLS,
      500,
      { position: B.key, usd: 500 },
    ]);
    assert.deepEqual(entries[B.key].map(brief), [
      ["fromPosition", 105, WPLS, 200, { tokenId: "201" }],
      ["fromPosition", 105, PLSX, 300, { tokenId: "201" }],
      ["swappedAway", 106, PLSX, 100, {}],
      ["swappedFor", 106, WPLS, 95, {}],
      // A is named by the NFT it had at that block, 101.
      [
        "fromAnotherPosition",
        107,
        WPLS,
        500,
        { position: keyOf(101), usd: 500 },
      ],
      ["intoPosition", 107, WPLS, 795, { tokenId: "202" }],
      ["intoPosition", 107, PLSX, 200, { tokenId: "202" }],
    ]);
  });

  it("leaves A's ledger empty after its own swap and mint, with every entry its own", () => {
    const { entries, waiting } = upTo(7);
    assert.deepEqual(entries[A.key].map(brief), [
      ["fromPosition", 100, WPLS, 1000, { tokenId: "101" }],
      ["swappedAway", 101, WPLS, 500, {}],
      ["swappedFor", 101, HEX, 490, {}],
      ["toAnotherPosition", 107, WPLS, 500, { position: B.key, usd: 500 }],
      ["swappedAway", 200, HEX, 245, {}],
      ["swappedFor", 200, WPLS, 240, {}],
      ["intoPosition", 201, WPLS, 240, { tokenId: "102" }],
      ["intoPosition", 201, HEX, 245, { tokenId: "102" }],
    ]);
    assert.deepEqual(holds(entries[A.key]), {});
    assert.deepEqual(waiting, { deposits: [], loose: [] });
  });
});

describe("another position's rebalance has stopped half-way too", () => {
  /*-
   *  10:01 A has swapped and stopped: it holds $500 of WPLS, $490 of HEX.
   *  10:05 B's liquidity is removed; its swap is refused; B stops.
   *  11:00 Rebalance Now on A. Its swap sells $155 of its own WPLS, at a
   *        cost of $3. Its mint uses the wallet's whole WPLS.
   */
  const txs = [
    removal(100, "101", [[WPLS, 1000]]),
    swap(101, [WPLS, 500], [HEX, 490]),
    removal(105, "201", [
      [WPLS, 300],
      [PLSX, 300],
    ]),
    swap(200, [WPLS, 155], [HEX, 152]),
    mint(201, "102", [
      [WPLS, 645],
      [HEX, 642],
    ]),
  ];

  /** Position B here: it stopped before its mint, so its NFT is still 201. */
  const B = {
    key: keyOf(201),
    coins: [WPLS, PLSX],
    nfts: nfts(["201", 1]),
  };

  it("sells A's own WPLS at A's swap, and takes B's only at A's mint", () => {
    const afterSwap = run({ positions: [A, B], transactions: txs.slice(0, 4) });
    assert.deepEqual(holds(afterSwap.entries[A.key]), {
      WPLS: 345n,
      HEX: 642n,
    });
    assert.deepEqual(holds(afterSwap.entries[B.key]), {
      WPLS: 300n,
      PLSX: 300n,
    });

    const { entries } = run({ positions: [A, B], transactions: txs });
    assert.deepEqual(entries[A.key].slice(-5).map(brief), [
      ["swappedAway", 200, WPLS, 155, {}],
      ["swappedFor", 200, HEX, 152, {}],
      ["fromAnotherPosition", 201, WPLS, 300, { position: B.key, usd: 300 }],
      ["intoPosition", 201, WPLS, 645, { tokenId: "102" }],
      ["intoPosition", 201, HEX, 642, { tokenId: "102" }],
    ]);
    assert.deepEqual(brief(entries[B.key].at(-1)), [
      "toAnotherPosition",
      201,
      WPLS,
      300,
      { position: A.key, usd: 300 },
    ]);
    assert.deepEqual(holds(entries[A.key]), {});
    assert.deepEqual(holds(entries[B.key]), { PLSX: 300n });
  });
});

describe("a compound that takes more than its fees", () => {
  /** Position A here: its NFT is 102 throughout. */
  const A = { key: keyOf(102), coins: [WPLS, HEX], nfts: nfts(["102", 1]) };
  /** Position C, WPLS/DAI, which holds the most WPLS. */
  const C = { key: keyOf(301), coins: [WPLS, DAI], nfts: nfts(["301", 1]) };
  const before = {
    [A.key]: [heldBefore("102", 15)],
    [B.key]: [heldBefore("201", 30)],
    [C.key]: [heldBefore("301", 100)],
  };
  const waiting = {
    deposits: [
      { coin: WPLS, amount: 20n, txHash: hashAt(40), block: 40, usd: 20 },
    ],
    loose: [{ coin: WPLS, amount: 5n }],
  };
  /** A's compound: its fees collected, then its deposit. */
  const compound = (deposited) => [
    removal(100, "102", [
      [WPLS, 10],
      [HEX, 10],
    ]),
    mint(101, "102", [
      [WPLS, deposited],
      [HEX, 10],
    ]),
  ];

  it("takes from one owner at a time: its own ledger, the deposit, the coins in no ledger, then the largest holder", () => {
    const { entries, waiting: after } = run({
      positions: [A, B, C],
      entries: before,
      waiting,
      transactions: compound(60),
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["fromPosition", 100, WPLS, 10, { tokenId: "102" }],
      ["fromPosition", 100, HEX, 10, { tokenId: "102" }],
      // Its own 25 first; then the deposit, the largest holder, the rest.
      ["fromDeposit", 101, WPLS, 20, { ...depositAt(40), usd: 20 }],
      ["fromAnotherPosition", 101, WPLS, 10, { position: C.key, usd: 10 }],
      ["foundInWallet", 101, WPLS, 5, {}],
      ["intoPosition", 101, WPLS, 60, { tokenId: "102" }],
      ["intoPosition", 101, HEX, 10, { tokenId: "102" }],
    ]);
    assert.deepEqual(entries[C.key].map(brief), [
      ["toAnotherPosition", 101, WPLS, 10, { position: A.key, usd: 10 }],
    ]);
    // B's ledger is not touched: the fewest ledgers change.
    assert.deepEqual(entries[B.key], []);
    assert.deepEqual(after, { deposits: [], loose: [] });
  });

  it("goes on to the next holder only when the largest cannot cover the rest", () => {
    const { entries } = run({
      positions: [A, B, C],
      entries: before,
      waiting,
      transactions: compound(175),
    });
    assert.deepEqual(
      entries[A.key].filter((e) => e.kind === "fromAnotherPosition").map(brief),
      [
        ["fromAnotherPosition", 101, WPLS, 100, { position: C.key, usd: 100 }],
        // B is named by the NFT it had at that block, 201.
        [
          "fromAnotherPosition",
          101,
          WPLS,
          25,
          { position: keyOf(201), usd: 25 },
        ],
      ],
    );
    assert.deepEqual(holds([...before[B.key], ...entries[B.key]]), {
      WPLS: 5n,
    });
    assert.deepEqual(holds([...before[C.key], ...entries[C.key]]), {});
  });

  it("uses nothing but its own coins when they cover its deposit", () => {
    const { entries, waiting: after } = run({
      positions: [A, B, C],
      entries: before,
      waiting,
      transactions: compound(25),
    });
    assert.deepEqual(
      entries[A.key].map((e) => e.kind),
      ["fromPosition", "fromPosition", "intoPosition", "intoPosition"],
    );
    assert.deepEqual(entries[B.key], []);
    assert.deepEqual(entries[C.key], []);
    assert.equal(after.deposits.length, 1, "the deposit still waits");
    assert.deepEqual(after.loose, [{ coin: WPLS, amount: 5n }]);
  });

  it("enters as found in the wallet what no owner accounts for", () => {
    const { entries } = run({
      positions: [A],
      transactions: [removal(100, "102", [[WPLS, 10]]), ...compound(40)],
    });
    assert.deepEqual(
      entries[A.key].filter((e) => e.kind === "foundInWallet").map(brief),
      [["foundInWallet", 101, WPLS, 20, {}]],
    );
  });
});

describe("a deposit that waits", () => {
  const deposit = (block, amount, usd) =>
    at(block, { kind: "deposit", coin: WPLS, amount: BigInt(amount), usd });

  it("is in no ledger while it waits, through a compound that needs none of it", () => {
    const { entries, waiting } = run({
      positions: [A, B],
      transactions: [
        deposit(50, 100, 80),
        removal(60, "102", [[WPLS, 10]]),
        mint(61, "102", [[WPLS, 10]]),
      ],
    });
    assert.ok(entries[A.key].every((e) => e.kind !== "fromDeposit"));
    assert.deepEqual(entries[B.key], []);
    assert.deepEqual(waiting.deposits, [
      { coin: WPLS, amount: 100n, txHash: hashAt(50), block: 50, usd: 80 },
    ]);
  });

  it("of nothing, as spam that sends a wallet a transfer of 0 makes, is kept nowhere", () => {
    /*-
     *  A transfer of nothing to the wallet is told as a deposit of 0.
     *  Kept as one that waits, it would be written as an amount of "0",
     *  which the file's check refuses, and LP Ranger would stop on it at
     *  every scan pass.
     */
    const { entries, waiting } = run({
      positions: [A],
      transactions: [deposit(50, 0, null)],
    });
    assert.deepEqual(entries[A.key], []);
    assert.deepEqual(waiting.deposits, []);
  });

  it("is money put in for the position whose mint uses it, at its own dollar value", () => {
    const { entries, waiting } = run({
      positions: [A, B],
      transactions: [
        deposit(50, 100, 80),
        removal(105, "201", [[WPLS, 200]]),
        mint(107, "202", [[WPLS, 300]]),
      ],
    });
    assert.deepEqual(entries[B.key].map(brief), [
      ["fromPosition", 105, WPLS, 200, { tokenId: "201" }],
      // The entry names the deposit: its transaction and its block.
      ["fromDeposit", 107, WPLS, 100, { ...depositAt(50), usd: 80 }],
      ["intoPosition", 107, WPLS, 300, { tokenId: "202" }],
    ]);
    assert.deepEqual(waiting.deposits, []);
  });

  it("is money put in for the position whose swap sells it, as for one whose mint uses it", () => {
    const { entries, waiting } = run({
      positions: [A, B],
      transactions: [
        deposit(50, 100, 80),
        // A's ledger holds no WPLS: the swap sells 40 of the deposit.
        swap(60, [WPLS, 40], [HEX, 39]),
      ],
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["fromDeposit", 60, WPLS, 40, { ...depositAt(50), usd: 32 }],
      ["swappedAway", 60, WPLS, 40, {}],
      ["swappedFor", 60, HEX, 39, {}],
    ]);
    assert.deepEqual(waiting.deposits, [
      { coin: WPLS, amount: 60n, txHash: hashAt(50), block: 50, usd: 48 },
    ]);
  });

  it("is used oldest first, a part at a time, each part with its share of the dollar value", () => {
    const { entries, waiting } = run({
      positions: [A, B],
      transactions: [
        deposit(50, 100, 80),
        deposit(55, 40, 60),
        mint(61, "102", [[WPLS, 25]]),
        mint(107, "202", [[WPLS, 95]]),
      ],
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["fromDeposit", 61, WPLS, 25, { ...depositAt(50), usd: 20 }],
      ["intoPosition", 61, WPLS, 25, { tokenId: "102" }],
    ]);
    assert.deepEqual(entries[B.key].map(brief), [
      // What was left of the first deposit, with all its remaining value.
      ["fromDeposit", 107, WPLS, 75, { ...depositAt(50), usd: 60 }],
      ["fromDeposit", 107, WPLS, 20, { ...depositAt(55), usd: 30 }],
      ["intoPosition", 107, WPLS, 95, { tokenId: "202" }],
    ]);
    assert.deepEqual(waiting.deposits, [
      { coin: WPLS, amount: 20n, txHash: hashAt(55), block: 55, usd: 30 },
    ]);
  });

  it("holds no dollar value while the deposit has no price", () => {
    const { entries } = run({
      positions: [A],
      transactions: [deposit(50, 100, null), mint(61, "102", [[WPLS, 100]])],
    });
    assert.deepEqual(brief(entries[A.key][0]), [
      "fromDeposit",
      61,
      WPLS,
      100,
      depositAt(50),
    ]);
  });
});

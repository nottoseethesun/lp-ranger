"use strict";

/**
 * @file test/lp-position-accounting-ledger-rules-by-hand.test.js
 * @description Which LP Position Accounting Ledger gets which coins
 *   (src/bot/lp-position-accounting-ledger-rules.js), where a
 *   transaction names no position or is the owner's own: a swap told
 *   from its neighbours, a position that is no longer managed, the coins
 *   in no ledger, and the rules' answer however the transactions are
 *   handed to them. The scenarios the user was shown are in
 *   test/lp-position-accounting-ledger-rules.test.js.
 *
 *   Position A is WPLS/HEX and position B is WPLS/PLSX, in one wallet.
 *   One unit of a coin is one dollar throughout. Every ledger the rules
 *   make is also held to what a ledger file must hold (`run`,
 *   test/helpers/lp-position-accounting-ledger-rules.js).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  ledgerEntriesFor,
} = require("../src/bot/lp-position-accounting-ledger-rules");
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
  holds,
  brief,
  run,
} = require("./helpers/lp-position-accounting-ledger-rules");

describe("a swap told from its neighbours", () => {
  /** A second WPLS/HEX position, in the pool of another fee. */
  const A2 = {
    key: keyOf(402),
    coins: [WPLS, HEX],
    nfts: nfts(["401", 1], ["402", 107]),
  };
  /** Whose ledger holds the swap made at a block. */
  const swapAt = (entries, block) =>
    [A, A2].filter((p) =>
      entries[p.key].some((e) => e.kind === "swappedAway" && e.block === block),
    );

  it("goes with the mint that follows it, and with the removal before it when a removal comes first", () => {
    const { entries } = run({
      positions: [A, A2],
      transactions: [
        removal(100, "101", [[WPLS, 1000]]),
        swap(101, [WPLS, 500], [HEX, 490]), // A's, which then stops
        removal(105, "401", [[WPLS, 400]]),
        swap(106, [WPLS, 200], [HEX, 196]), // A2's
        mint(107, "402", [
          [WPLS, 200],
          [HEX, 196],
        ]),
        swap(200, [HEX, 100], [WPLS, 98]), // A's again
        mint(201, "102", [
          [WPLS, 598],
          [HEX, 390],
        ]),
      ],
    });
    assert.deepEqual(swapAt(entries, 101), [A]);
    assert.deepEqual(swapAt(entries, 106), [A2]);
    assert.deepEqual(swapAt(entries, 200), [A]);
    // Neither position took the other's coins.
    for (const p of [A, A2])
      assert.ok(
        entries[p.key].every((e) => !e.kind.endsWith("AnotherPosition")),
      );
  });

  it("goes with the position whose removal has no mint after it, when no mint follows", () => {
    const { entries } = run({
      positions: [A, A2],
      transactions: [
        removal(100, "101", [[WPLS, 1000]]),
        swap(101, [WPLS, 500], [HEX, 490]),
        removal(105, "401", [[WPLS, 400]]),
        swap(106, [WPLS, 200], [HEX, 196]),
        mint(107, "402", [
          [WPLS, 200],
          [HEX, 196],
        ]),
        swap(200, [HEX, 100], [WPLS, 98]), // A tries again, and stops
      ],
    });
    assert.deepEqual(swapAt(entries, 200), [A]);
  });

  it("goes with the later removal when both positions' removals wait for a mint", () => {
    const { entries } = run({
      positions: [A, A2],
      transactions: [
        removal(100, "101", [[WPLS, 1000]]),
        removal(105, "401", [[WPLS, 400]]),
        swap(106, [WPLS, 200], [HEX, 196]),
      ],
    });
    assert.deepEqual(swapAt(entries, 106), [A2]);
  });

  it("goes with the mint that follows it, though the other position's removal came later", () => {
    const { entries } = run({
      positions: [A, A2],
      transactions: [
        removal(100, "101", [[WPLS, 1000]]),
        removal(105, "401", [[WPLS, 400]]),
        swap(106, [WPLS, 500], [HEX, 490]), // A's: its mint is next
        mint(107, "102", [
          [WPLS, 500],
          [HEX, 490],
        ]),
      ],
    });
    assert.deepEqual(swapAt(entries, 106), [A]);
  });

  it("goes with the position whose key sorts first, when no transaction names either", () => {
    for (const positions of [
      [A, A2],
      [A2, A],
    ]) {
      const { entries } = run({
        positions,
        transactions: [swap(106, [WPLS, 500], [HEX, 490])],
      });
      assert.deepEqual(swapAt(entries, 106), [A]);
    }
  });

  it("is told by the removal already in a ledger, when the swap comes in a later run", () => {
    const first = run({
      positions: [A, A2],
      transactions: [
        removal(100, "101", [[WPLS, 1000]]),
        removal(105, "401", [[WPLS, 400]]),
        mint(107, "402", [[WPLS, 400]]),
      ],
    });
    const { entries } = run({
      positions: [A, A2],
      entries: first.entries,
      transactions: [swap(200, [WPLS, 100], [HEX, 98])],
    });
    assert.deepEqual(swapAt(entries, 200), [A]);
  });

  it("is the owner's own when no managed position's pool holds both coins", () => {
    const { entries, waiting } = run({
      positions: [A, B],
      entries: { [A.key]: [heldBefore("101", 300, HEX)] },
      // HEX is A's coin and PLSX is B's: no position holds the two.
      transactions: [swap(100, [HEX, 100], [PLSX, 90])],
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["goneFromWallet", 100, HEX, 100, {}],
    ]);
    assert.deepEqual(entries[B.key], []);
    assert.deepEqual(waiting.loose, [{ coin: PLSX, amount: 90n }]);
  });
});

describe("a position that is no longer managed", () => {
  /** A WPLS/HEX position the operator no longer manages. */
  const OLD = {
    key: keyOf(501),
    coins: [WPLS, HEX],
    nfts: [],
    managed: false,
  };
  const before = { [OLD.key]: [heldBefore("501", 100)] };

  it("makes no swap of its own, and its coins leave it as another position uses them", () => {
    const { entries } = run({
      positions: [B, OLD],
      entries: before,
      transactions: [
        // WPLS for HEX: the pair of the position no longer managed.
        swap(100, [WPLS, 40], [HEX, 39]),
        mint(107, "202", [[WPLS, 50]]),
      ],
    });
    assert.deepEqual(entries[OLD.key].map(brief), [
      ["goneFromWallet", 100, WPLS, 40, {}],
      ["toAnotherPosition", 107, WPLS, 50, { position: B.key, usd: 50 }],
    ]);
    assert.deepEqual(
      entries[B.key].map((e) => e.kind),
      ["fromAnotherPosition", "intoPosition"],
    );
  });

  it("counts coins out of its NFT as coins that arrived by hand", () => {
    const { entries, waiting } = run({
      positions: [B, OLD],
      entries: before,
      transactions: [removal(100, "501", [[HEX, 70]])],
    });
    assert.deepEqual(entries[OLD.key], []);
    assert.deepEqual(waiting.loose, [{ coin: HEX, amount: 70n }]);
  });
});

describe("coins in no ledger", () => {
  it("go into a position's ledger as its first mint uses them, and only what it uses", () => {
    const { entries, waiting } = run({
      positions: [A],
      waiting: {
        loose: [
          { coin: WPLS, amount: 1000n },
          { coin: HEX, amount: 800n },
          { coin: PLSX, amount: 7n },
        ],
      },
      transactions: [
        mint(100, "101", [
          [WPLS, 900],
          [HEX, 800],
        ]),
      ],
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["foundInWallet", 100, WPLS, 900, {}],
      ["intoPosition", 100, WPLS, 900, { tokenId: "101" }],
      ["foundInWallet", 100, HEX, 800, {}],
      ["intoPosition", 100, HEX, 800, { tokenId: "101" }],
    ]);
    assert.deepEqual(holds(entries[A.key]), {});
    // What the mint did not use stays in no ledger.
    assert.deepEqual(waiting.loose, [
      { coin: WPLS, amount: 100n },
      { coin: PLSX, amount: 7n },
    ]);
  });

  it("fund two positions that share a coin, each at its first mint, and neither takes the other's", () => {
    // The wallet holds 1,300 of WPLS for both, and 300 of PLSX for B.
    const { entries, waiting } = run({
      positions: [A, B],
      waiting: {
        loose: [
          { coin: WPLS, amount: 1300n },
          { coin: PLSX, amount: 300n },
        ],
      },
      transactions: [
        mint(60, "101", [[WPLS, 1000]]),
        mint(70, "201", [
          [WPLS, 300],
          [PLSX, 300],
        ]),
      ],
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["foundInWallet", 60, WPLS, 1000, {}],
      ["intoPosition", 60, WPLS, 1000, { tokenId: "101" }],
    ]);
    assert.deepEqual(entries[B.key].map(brief), [
      ["foundInWallet", 70, WPLS, 300, {}],
      ["intoPosition", 70, WPLS, 300, { tokenId: "201" }],
      ["foundInWallet", 70, PLSX, 300, {}],
      ["intoPosition", 70, PLSX, 300, { tokenId: "201" }],
    ]);
    assert.deepEqual(waiting.loose, []);
  });

  it("stay in no ledger at a later mint that does not need them", () => {
    const arrived = at(150, { kind: "arrived", coin: WPLS, amount: 30n });
    const { entries, waiting } = run({
      positions: [A],
      transactions: [
        mint(100, "101", [[WPLS, 900]]),
        removal(140, "101", [[WPLS, 900]]),
        arrived,
        mint(160, "102", [[WPLS, 900]]),
      ],
    });
    assert.deepEqual(
      entries[A.key].map((e) => e.kind),
      ["foundInWallet", "intoPosition", "fromPosition", "intoPosition"],
    );
    assert.deepEqual(waiting.loose, [{ coin: WPLS, amount: 30n }]);
  });

  it("leave first when coins leave by hand, then the largest holder's, then the next, then a deposit", () => {
    const o = {
      positions: [A, B],
      entries: {
        [A.key]: [heldBefore("101", 50)],
        [B.key]: [heldBefore("201", 80)],
      },
      waiting: {
        deposits: [
          { coin: WPLS, amount: 100n, txHash: hashAt(40), block: 40, usd: 50 },
        ],
        loose: [{ coin: WPLS, amount: 20n }],
      },
    };
    const leaves = (amount) =>
      run({
        ...o,
        transactions: [at(100, { kind: "left", coin: WPLS, amount })],
      });

    // 15 of the 20 in no ledger: no ledger changes.
    const few = leaves(15n);
    assert.deepEqual(few.entries, { [A.key]: [], [B.key]: [] });
    assert.deepEqual(few.waiting.loose, [{ coin: WPLS, amount: 5n }]);
    assert.equal(few.waiting.deposits[0].amount, 100n);

    // 20 in no ledger, then 80 of B's, the largest holder, then 10 of A's.
    const more = leaves(110n);
    assert.deepEqual(more.entries[B.key].map(brief), [
      ["goneFromWallet", 100, WPLS, 80, {}],
    ]);
    assert.deepEqual(more.entries[A.key].map(brief), [
      ["goneFromWallet", 100, WPLS, 10, {}],
    ]);
    assert.equal(more.waiting.deposits[0].amount, 100n);

    // Everything else, then 25 of the deposit, with that part of its value.
    const most = leaves(175n);
    assert.deepEqual(holds([...o.entries[A.key], ...most.entries[A.key]]), {});
    assert.deepEqual(holds([...o.entries[B.key], ...most.entries[B.key]]), {});
    assert.deepEqual(most.waiting, {
      deposits: [
        { coin: WPLS, amount: 75n, txHash: hashAt(40), block: 40, usd: 37.5 },
      ],
      loose: [],
    });
  });

  it("are where coins into an NFT of no managed position come from", () => {
    const { entries, waiting } = run({
      positions: [A],
      waiting: { loose: [{ coin: WPLS, amount: 20n }] },
      transactions: [mint(100, "999", [[WPLS, 15]])],
    });
    assert.deepEqual(entries[A.key], []);
    assert.deepEqual(waiting.loose, [{ coin: WPLS, amount: 5n }]);
  });
});

describe("the rules, however the transactions are handed to them", () => {
  const txs = [
    at(50, { kind: "deposit", coin: WPLS, amount: 60n, usd: 60 }),
    removal(100, "101", [[WPLS, 1000]]),
    swap(101, [WPLS, 500], [HEX, 490]),
    removal(105, "201", [
      [WPLS, 300],
      [PLSX, 300],
    ]),
    swap(200, [WPLS, 155], [HEX, 152]),
    mint(201, "102", [
      [WPLS, 705],
      [HEX, 642],
    ]),
  ];

  it("make the same entries in two runs as in one, each run reading on from the last", () => {
    const whole = run({ positions: [A, B], transactions: txs });
    for (let n = 0; n <= txs.length; n++) {
      const first = run({ positions: [A, B], transactions: txs.slice(0, n) });
      const second = run({
        positions: [A, B],
        entries: first.entries,
        waiting: first.waiting,
        transactions: txs.slice(n),
      });
      for (const p of [A, B])
        assert.deepEqual(
          [...first.entries[p.key], ...second.entries[p.key]],
          whole.entries[p.key],
          `split after ${n} transactions`,
        );
      assert.deepEqual(second.waiting, whole.waiting);
    }
  });

  it("make the same entries in whatever order the positions are given", () => {
    const one = run({ positions: [A, B], transactions: txs });
    const other = run({ positions: [B, A], transactions: txs });
    assert.deepEqual(other.entries[A.key], one.entries[A.key]);
    assert.deepEqual(other.entries[B.key], one.entries[B.key]);
  });

  it("take from the position whose key sorts first, of two that hold the same, in whatever order they are given", () => {
    /** Position C, WPLS/DAI, whose mint needs 40 of WPLS it does not hold. */
    const C = { key: keyOf(301), coins: [WPLS, DAI], nfts: nfts(["301", 1]) };
    const entries = {
      [A.key]: [heldBefore("101", 60)],
      [B.key]: [heldBefore("201", 60)],
    };
    for (const positions of [
      [A, B, C],
      [C, B, A],
    ]) {
      const result = run({
        positions,
        entries,
        transactions: [mint(100, "301", [[WPLS, 40]])],
      });
      assert.deepEqual(result.entries[A.key].map(brief), [
        ["toAnotherPosition", 100, WPLS, 40, { position: C.key, usd: 40 }],
      ]);
      assert.deepEqual(result.entries[B.key], []);
    }
  });

  it("name the other position by the NFT it had at that block, so a ledger built again later holds the same entries", () => {
    const { entries } = run({ positions: [A, B], transactions: txs });
    // At block 201 A mints NFT 102, and B has had NFT 202 since block 107.
    const taken = entries[A.key].find((e) => e.kind === "fromAnotherPosition");
    const given = entries[B.key].find((e) => e.kind === "toAnotherPosition");
    assert.equal(taken.position, keyOf(202));
    assert.equal(given.position, keyOf(102));
    // The same entries when each position has minted again since.
    const later = run({
      positions: [
        { ...A, key: keyOf(103), nfts: [...A.nfts, ...nfts(["103", 900])] },
        { ...B, key: keyOf(203), nfts: [...B.nfts, ...nfts(["203", 950])] },
      ],
      transactions: txs,
    });
    assert.deepEqual(later.entries[keyOf(103)], entries[A.key]);
    assert.deepEqual(later.entries[keyOf(203)], entries[B.key]);
    // A position that names no NFT is named by its key as given.
    const bare = run({
      positions: [A, { key: B.key, coins: B.coins, managed: false }],
      entries: { [B.key]: [heldBefore("201", 300)] },
      transactions: [mint(201, "102", [[WPLS, 300]])],
    });
    assert.equal(bare.entries[A.key][0].position, B.key);
  });

  it("leave a coin's dollar value out where no price is known", () => {
    const { entries } = ledgerEntriesFor({
      positions: [A, B],
      transactions: txs,
      usdOf: () => null,
    });
    const moved = entries[A.key].find((e) => e.kind === "fromAnotherPosition");
    assert.equal(moved.amount, "300");
    assert.equal(Object.hasOwn(moved, "usd"), false);
    // With no price function at all, the same.
    const bare = ledgerEntriesFor({ positions: [A, B], transactions: txs });
    assert.deepEqual(bare.entries, entries);
  });

  it("refuse a transaction of a kind they do not know", () => {
    assert.throws(
      () =>
        ledgerEntriesFor({
          positions: [A],
          transactions: [at(100, { kind: "constructor" })],
        }),
      /know no transaction of the kind "constructor"/,
    );
  });

  it("make no entry for an amount of nothing", () => {
    const { entries } = run({
      positions: [A],
      transactions: [
        removal(100, "101", [
          [WPLS, 1000],
          [HEX, 0],
        ]),
        swap(101, [WPLS, 0], [HEX, 0]),
      ],
    });
    assert.deepEqual(entries[A.key].map(brief), [
      ["fromPosition", 100, WPLS, 1000, { tokenId: "101" }],
    ]);
  });
});

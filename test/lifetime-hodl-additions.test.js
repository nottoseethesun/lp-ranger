"use strict";

/**
 * @file test/lifetime-hodl-additions.test.js
 * @description How the Lifetime scan's tally judges an addition of
 *   liquidity to an NFT, its mint included (`computeLifetimeHodl`,
 *   src/bot/lifetime-hodl.js): by who paid for it, which the position's
 *   LP Position Accounting Ledger says (`walletPaid`,
 *   src/bot/lp-position-accounting-ledger-reads.js, whose own tests read
 *   a real ledger).
 *
 *   An addition the wallet paid for took coins the ledger counts already:
 *   a deposit a position used, or the position's own coins, a
 *   rebalance's leftovers or fees. Entering it here would count those
 *   coins twice.
 *
 *   An addition another wallet paid for brought coins no ledger counts,
 *   since they never passed the wallet, so all of it is money put in, as
 *   an entry of its own at its own block. So is the mint of an NFT
 *   another wallet minted and sent here; a mint the wallet made is the
 *   ledger's.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { computeLifetimeHodl } = require("../src/bot/lifetime-hodl");
const {
  ilEvent,
  colEvent,
  dlEvent,
} = require("./helpers/lifetime-hodl-fixtures");

const WALLET = "0xWallet";
const OTHER = "0xOtherWallet";

/** The position: the NFT it holds. */
const POSITION = { tokenId: "100" };

/**
 * The addition's entry, as the tally records one another wallet paid for,
 * naming the NFT it went into, so the Current panel's deposit can add its
 * own (src/bot/current-lp-deposit.js).
 */
const ADDITION_ENTRY = {
  raw0: "11000000000",
  raw1: "11000000000",
  block: 500,
  kind: "external",
  txHash: "0x1f4",
  tokenId: "100",
};

/**
 * NFT #100: minted with 1,000 + 2,000 at block 10, its fees of 10 + 10
 * collected at block 400, and 110 + 110 added at block 500 (transaction
 * `0x1f4`), far more than the fees.
 *
 * @param {object[]} [extra]  Later additions.
 * @returns {Map<string, object>}
 */
function sweptNft(extra = []) {
  const events = new Map();
  events.set("100", {
    ilEvents: [
      ilEvent(1000_00000000, 2000_00000000, 10),
      ilEvent(110_00000000, 110_00000000, 500),
      ...extra,
    ],
    collectEvents: [colEvent(10_00000000, 10_00000000, 400)],
    dlEvents: [],
  });
  return events;
}

/**
 * The tally over `events`, asking who paid for each addition of a
 * stand-in for the position's ledger, which knows the payers named and
 * stops the scan for any other, as a ledger short of the block does.
 *
 * @param {Map<string, object>} events
 * @param {object} [o]
 * @param {object} [o.payers]  Who paid, by transaction.
 * @param {object[]} [o.compoundHistory]  The position's compound list.
 * @param {object} [o.cachedHodl]  The saved results.
 * @returns {Promise<{result: object, asked: string[]}>}
 */
async function tally(events, o = {}) {
  const asked = [];
  /*- The NFT's mint at block 10 (transaction `0xa`) is the wallet's,
   *  unless a case names another payer for it. */
  const payers = { "0xa": WALLET, ...o.payers };
  const walletPaid = (txHash, block) => {
    asked.push(txHash);
    const payer = payers[txHash];
    if (payer === undefined)
      throw new Error(
        `the position's LP Position Accounting Ledger is built to block 400, short of block ${block}`,
      );
    return payer === WALLET;
  };
  const result = await computeLifetimeHodl(events, {
    rebalanceEvents: [],
    position: POSITION,
    walletPaid,
    compoundHistory: o.compoundHistory,
    cachedHodl: o.cachedHodl,
  });
  return { result, asked };
}

describe("the Lifetime tally — an addition the wallet paid for", () => {
  it("enters it as no money put in, however far it passes the NFT's fees", async () => {
    const { result } = await tally(sweptNft(), {
      payers: { "0x1f4": WALLET },
    });
    assert.deepStrictEqual(result.deposits, []);
  });

  it("asks the ledger nothing for a compound LP Ranger recorded as it made it", async () => {
    /*- LP Ranger compounds from the wallet, so the answer is known; the
     *  stand-in knows no payer, so a question would stop the scan. */
    const { result, asked } = await tally(sweptNft(), {
      compoundHistory: [{ txHash: "0x1F4", trigger: "auto" }],
    });
    assert.deepStrictEqual(result.deposits, []);
    assert.deepStrictEqual(
      asked,
      ["0xa"],
      "only the NFT's mint is asked about",
    );
  });

  it("judges a compound the list holds without LP Ranger's mark by the position's ledger", async () => {
    /*- A compound list rebuilt after Reload Current Position holds no
     *  mark, so only what the chain recorded can say the wallet paid. */
    const { result, asked } = await tally(sweptNft(), {
      compoundHistory: [{ txHash: "0x1f4", trigger: "historical" }],
      payers: { "0x1f4": WALLET },
    });
    assert.deepStrictEqual(result.deposits, []);
    assert.deepStrictEqual(asked, ["0xa", "0x1f4"]);
  });

  it("leaves an addition soon after a drain to the rebalance, unasked", async () => {
    const events = new Map();
    events.set("100", {
      ilEvents: [
        ilEvent(1000_00000000, 2000_00000000, 10),
        ilEvent(900_00000000, 1900_00000000, 1005),
      ],
      collectEvents: [colEvent(1000_00000000, 2000_00000000, 1000)],
      dlEvents: [dlEvent(1000, 1000, 1000_00000000, 2000_00000000)],
    });
    const { result, asked } = await tally(events);
    assert.deepStrictEqual(result.deposits, []);
    assert.deepStrictEqual(
      asked,
      ["0xa"],
      "only the NFT's mint is asked about",
    );
  });
});

describe("the Lifetime tally — an addition another wallet paid for", () => {
  it("enters all of it as money put in, as an entry of its own at its own block", async () => {
    const { result } = await tally(sweptNft(), {
      payers: { "0x1f4": OTHER },
    });
    assert.deepStrictEqual(result.deposits, [ADDITION_ENTRY]);
  });

  it("enters the mint of an NFT another wallet minted and sent here, all of it, at its own block, saying it is the mint", async () => {
    /*-
     *  None of the mint's coins passed this wallet, so no ledger of its
     *  counts them: without this entry the position has no money put in,
     *  and its Lifetime figures could never be worked out.
     */
    const { result, asked } = await tally(sweptNft(), {
      payers: { "0xa": OTHER, "0x1f4": WALLET },
    });
    assert.deepStrictEqual(result.deposits, [
      {
        raw0: "100000000000",
        raw1: "200000000000",
        block: 10,
        kind: "external",
        txHash: "0xa",
        tokenId: "100",
        mint: true,
      },
    ]);
    assert.deepStrictEqual(asked, ["0xa", "0x1f4"]);
  });

  it("enters both the mint another wallet made and its later addition, the later one not marked as the mint", async () => {
    const { result } = await tally(sweptNft(), {
      payers: { "0xa": OTHER, "0x1f4": OTHER },
    });
    assert.deepStrictEqual(result.deposits, [
      {
        raw0: "100000000000",
        raw1: "200000000000",
        block: 10,
        kind: "external",
        txHash: "0xa",
        tokenId: "100",
        mint: true,
      },
      ADDITION_ENTRY,
    ]);
  });

  it("enters it even when it fits within the NFT's fees", async () => {
    const events = sweptNft();
    events.get("100").ilEvents[1] = ilEvent(5_00000000, 5_00000000, 500);
    const { result } = await tally(events, {
      payers: { "0x1f4": OTHER },
    });
    assert.deepStrictEqual(result.deposits, [
      { ...ADDITION_ENTRY, raw0: "500000000", raw1: "500000000" },
    ]);
  });
});

describe("the Lifetime tally — additions it saved before", () => {
  it("works them out again from the ledger, keeping each one's price", async () => {
    const { result } = await tally(sweptNft(), {
      payers: { "0x1f4": OTHER },
      cachedHodl: {
        deposits: [
          { ...ADDITION_ENTRY, txHash: "0x1F4", usd: 12.5, fallback: false },
          /*- One that names no transaction is not carried over. */
          { raw0: "500", raw1: "500", block: 10, kind: "external" },
        ],
      },
    });
    assert.deepStrictEqual(result.deposits, [
      { ...ADDITION_ENTRY, usd: 12.5, fallback: false },
    ]);
  });

  it("names the NFT on an entry saved without one, keeping its price", async () => {
    const { tokenId: _none, ...unnamed } = ADDITION_ENTRY;
    const { result } = await tally(sweptNft(), {
      payers: { "0x1f4": OTHER },
      cachedHodl: { deposits: [{ ...unnamed, usd: 12.5, fallback: false }] },
    });
    assert.deepStrictEqual(result.deposits, [
      { ...ADDITION_ENTRY, usd: 12.5, fallback: false },
    ]);
  });

  it("drops one the wallet paid for after all", async () => {
    const { result } = await tally(sweptNft(), {
      payers: { "0x1f4": WALLET },
      cachedHodl: { deposits: [{ ...ADDITION_ENTRY, usd: 12.5 }] },
    });
    assert.deepStrictEqual(result.deposits, []);
  });
});

describe("the Lifetime tally — an addition it cannot judge", () => {
  it("stops the scan when the ledger cannot say who paid", async () => {
    await assert.rejects(tally(sweptNft()), /short of block 500/);
  });

  it("stops the scan when the addition names no transaction", async () => {
    const events = sweptNft();
    delete events.get("100").ilEvents[1].txHash;
    await assert.rejects(tally(events), /names no transaction/);
  });

  it("stops the scan when it was given no ledger to ask", async () => {
    await assert.rejects(
      computeLifetimeHodl(sweptNft(), {
        rebalanceEvents: [],
        position: POSITION,
      }),
      /needs the position's LP Position Accounting Ledger/,
    );
  });
});

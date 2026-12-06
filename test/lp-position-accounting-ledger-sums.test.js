"use strict";

/**
 * @file test/lp-position-accounting-ledger-sums.test.js
 * @description What a position's LP Position Accounting Ledger adds up to
 *   (src/bot/lp-position-accounting-ledger-sums.js): what it holds in the
 *   wallet, its Wallet Residual; the money put into it and taken out of
 *   it, coin by coin and in dollars; and whether the ledger is current, so
 *   a poll shows its figures or no figure.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  coinSide,
  ledgerHoldings,
  ledgerMoneyFlows,
  isLedgerCurrent,
} = require("../src/bot/lp-position-accounting-ledger-sums");

const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const DAI = "0xefD766cCb38EaF1dfd701853BFCe31359239F305";
const POOL = { token0: WPLS, token1: HEX };
const TX = "0x" + "ab".repeat(32);

/** An entry of a kind, in a coin, of an amount, with its dollar value. */
const entry = (kind, coin, amount, usd) => ({
  kind,
  block: 100,
  txHash: TX,
  coin,
  amount: String(amount),
  ...(usd === undefined ? {} : { usd }),
});

/*-
 *  A position's ledger: its first mint from coins already in the wallet
 *  and a deposit; fees collected; a swap; coins another position took;
 *  coins taken out by hand; coins it took from another.
 */
const ENTRIES = [
  entry("foundInWallet", WPLS, 600, 60),
  entry("fromDeposit", HEX, 400, 40),
  entry("intoPosition", WPLS, 600),
  entry("intoPosition", HEX, 400),
  entry("fromPosition", WPLS, 50),
  entry("fromPosition", HEX, 30),
  entry("swappedAway", HEX, 30),
  entry("swappedFor", WPLS, 29),
  entry("toAnotherPosition", WPLS, 20, 2),
  entry("goneFromWallet", WPLS, 9, 1),
  entry("fromAnotherPosition", HEX, 70, 7),
];

describe("what a position holds in the wallet", () => {
  it("is the sum of its entries, coin by coin", () => {
    // WPLS: 600 - 600 + 50 + 29 - 20 - 9; HEX: 400 - 400 + 30 - 30 + 70.
    assert.deepEqual(ledgerHoldings(ENTRIES, POOL), { raw0: 50n, raw1: 70n });
  });

  it("is nothing for no entries", () => {
    assert.deepEqual(ledgerHoldings([], POOL), { raw0: 0n, raw1: 0n });
  });

  it("refuses an entry in neither of the pool's coins", () => {
    assert.throws(
      () => ledgerHoldings([entry("fromPosition", DAI, 1)], POOL),
      /neither of the position's two coins/,
    );
    assert.equal(
      coinSide(entry("fromPosition", HEX.toLowerCase(), 1), POOL),
      1,
    );
  });
});

describe("the money put into a position and taken out of it", () => {
  it("counts deposits, coins found in the wallet and coins from another position in, and the rest of its kinds out", () => {
    assert.deepEqual(ledgerMoneyFlows(ENTRIES, POOL), {
      putIn: { raw0: 600n, raw1: 470n },
      takenOut: { raw0: 29n, raw1: 0n },
      usdPutIn: 107,
      usdTakenOut: 3,
    });
  });

  it("counts no fee collected, no swap and no mint", () => {
    const inside = ENTRIES.filter((e) =>
      ["intoPosition", "fromPosition", "swappedAway", "swappedFor"].includes(
        e.kind,
      ),
    );
    assert.deepEqual(ledgerMoneyFlows(inside, POOL), {
      putIn: { raw0: 0n, raw1: 0n },
      takenOut: { raw0: 0n, raw1: 0n },
      usdPutIn: 0,
      usdTakenOut: 0,
    });
  });

  it("gives no dollar total while one of its entries has no price yet", () => {
    const flows = ledgerMoneyFlows(
      [
        entry("fromDeposit", WPLS, 10, 1),
        entry("foundInWallet", WPLS, 5),
        entry("goneFromWallet", HEX, 3, 0.5),
      ],
      POOL,
    );
    assert.equal(flows.usdPutIn, null);
    assert.equal(flows.usdTakenOut, 0.5);
    assert.deepEqual(flows.putIn, { raw0: 15n, raw1: 0n });
  });
});

describe("whether a position's ledger is current", () => {
  const LEDGER = { lastBlock: 500 };
  const saved = (wpls, hex, lastBlock = 500) => ({
    lastBlock,
    balances: new Map([
      [WPLS.toLowerCase(), wpls],
      [HEX.toLowerCase(), hex],
    ]),
  });
  const current = (over) =>
    isLedgerCurrent({
      ledger: LEDGER,
      saved: saved(50n, 70n),
      lastMoveBlock: 480,
      balancesNow: { raw0: 50n, raw1: 70n },
      pool: POOL,
      ...over,
    });

  it("is, when built past its last move and the wallet's balances are as they were then", () => {
    assert.equal(current({}), true);
    assert.equal(current({ lastMoveBlock: null }), true);
  });

  it("is not, once anything has moved the coins since: a move, a deposit, a transfer by hand", () => {
    assert.equal(current({ balancesNow: { raw0: 51n, raw1: 70n } }), false);
    assert.equal(current({ balancesNow: { raw0: 50n, raw1: 0n } }), false);
  });

  it("is not, built short of the position's own last move", () => {
    assert.equal(current({ lastMoveBlock: 501 }), false);
  });

  it("is not while it is marked to be built again, or the balances were saved at another block, or none were", () => {
    assert.equal(
      current({ ledger: { lastBlock: 500, rebuildRequested: true } }),
      false,
    );
    assert.equal(current({ saved: saved(50n, 70n, 499) }), false);
    assert.equal(current({ saved: null }), false);
  });
});

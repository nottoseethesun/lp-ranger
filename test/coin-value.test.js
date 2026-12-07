/**
 * @file test/coin-value.test.js
 * @description The one place coins become dollars.
 *
 *   Every current total in the app is the saved coins multiplied by the
 *   current price, and this is where that multiplication happens — so a
 *   fault here is wrong money on every panel at once, in a direction
 *   nothing downstream can detect.
 *
 *   The fixtures are deliberately asymmetric: the two tokens have
 *   different amounts AND different prices, so a function that confuses
 *   token0 with token1, or drops one side, cannot produce the right
 *   answer by coincidence.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  coinsToUsd,
  nftCoinsToUsd,
  coinsFromUnits,
  crystallizedIl,
  shareOfValuePct,
} = require("../src/lib/coin-value");

/*- 4 of token0 at $3 is 12; 5 of token1 at $7 is 35; total 47. Every
 *  number distinct, so no swap or omission lands on 47 by accident. */
const COINS = { amount0: 4, amount1: 5 };
const P0 = 3;
const P1 = 7;
const TOTAL = 47;

describe("coinsToUsd", () => {
  it("values both sides at their own price", () => {
    assert.equal(coinsToUsd(COINS, P0, P1), TOTAL);
  });

  it("does not confuse the two tokens", () => {
    /*- Swapping the prices must change the answer; with equal prices or
     *  equal amounts it could not. */
    assert.notEqual(coinsToUsd(COINS, P1, P0), TOTAL);
  });

  it("counts a side that is present but zero", () => {
    assert.equal(coinsToUsd({ amount0: 4, amount1: 0 }, P0, P1), 12);
  });

  it("treats a missing pair or side as nothing", () => {
    for (const a of [null, undefined, {}, { amount0: undefined }])
      assert.equal(coinsToUsd(a, P0, P1), 0, JSON.stringify(a));
    assert.equal(coinsToUsd({ amount1: 5 }, P0, P1), 35);
  });

  it("answers zero, not NaN, when a price is missing", () => {
    for (const p of [0, null, undefined]) {
      const v = coinsToUsd(COINS, p, p);
      assert.ok(!Number.isNaN(v), "price " + String(p) + " gave NaN");
      assert.equal(v, 0);
    }
  });

  it("scales with the price", () => {
    assert.equal(coinsToUsd(COINS, P0 * 2, P1 * 2), TOTAL * 2);
  });

  it("carries a negative amount through rather than clamping", () => {
    /*- A negative coin count means an upstream figure is wrong. Showing
     *  it is how that gets noticed; clamping would hide it. */
    assert.equal(coinsToUsd({ amount0: -4, amount1: 0 }, P0, P1), -12);
  });

  it("stays finite on amounts and prices at realistic extremes", () => {
    const v = coinsToUsd({ amount0: 1e18, amount1: 1e18 }, 1e-9, 1e-9);
    assert.ok(Number.isFinite(v), "got " + v);
  });
});

describe("nftCoinsToUsd", () => {
  const MAP = { 300: COINS, 400: { amount0: 1, amount1: 1 } };

  it("values the named NFT, not another", () => {
    assert.equal(nftCoinsToUsd(MAP, "300", P0, P1), TOTAL);
    assert.equal(nftCoinsToUsd(MAP, "400", P0, P1), P0 + P1);
  });

  it("resolves a string, a number and a BigInt tokenId alike", () => {
    /*- `position.tokenId` arrives as all three across the callers: a
     *  string from config, a number from the position store, a BigInt
     *  from a chain read. A lookup that skipped the conversion would
     *  answer zero for two of them — a figure silently absent, not an
     *  error. */
    for (const id of ["300", 300, 300n])
      assert.equal(
        nftCoinsToUsd(MAP, id, P0, P1),
        TOTAL,
        "tokenId as " + typeof id,
      );
  });

  it("answers zero for an NFT the map does not name", () => {
    assert.equal(nftCoinsToUsd(MAP, "999", P0, P1), 0);
  });

  it("answers zero for a missing map", () => {
    for (const m of [null, undefined, {}])
      assert.equal(nftCoinsToUsd(m, "300", P0, P1), 0);
  });

  it("does not read through to Object.prototype", () => {
    /*- tokenIds come from chain events, so this is not reachable — but
     *  a lookup that answered something for `__proto__` would be
     *  answering about the wrong object entirely. */
    assert.equal(nftCoinsToUsd(MAP, "__proto__", P0, P1), 0);
    assert.equal(nftCoinsToUsd(MAP, "constructor", P0, P1), 0);
  });
});

describe("coinsFromUnits", () => {
  it("divides each side by its own decimals", () => {
    /*-
     *  18 decimals on one side and 6 on the other, so a function that
     *  used one scale for both, or swapped them, cannot land on 1.5 and
     *  2.25 by accident.
     */
    const want = { amount0: 1.5, amount1: 2.25 };
    assert.deepEqual(coinsFromUnits(15n * 10n ** 17n, 2250000n, 18, 6), want);
    assert.deepEqual(
      coinsFromUnits("1500000000000000000", "2250000", 18, 6),
      want,
    );
    assert.deepEqual(coinsFromUnits(1500, 2250000, 3, 6), want);
  });

  it("answers zero coins for zero units", () => {
    assert.deepEqual(coinsFromUnits(0n, "0", 18, 6), {
      amount0: 0,
      amount1: 0,
    });
  });

  it("answers null for an amount that is not a whole amount of at least zero", () => {
    for (const bad of [-1n, "-1", "1.5", "abc", "", 1.5, -1, null, undefined]) {
      assert.equal(coinsFromUnits(bad, 1n, 18, 18), null, String(bad));
      assert.equal(coinsFromUnits(1n, bad, 18, 18), null, String(bad));
    }
  });

  it("answers null for decimals no token can have", () => {
    for (const bad of [-1, 1.5, 256, "18", null, undefined, NaN]) {
      assert.equal(coinsFromUnits(1n, 1n, bad, 18), null, String(bad));
      assert.equal(coinsFromUnits(1n, 1n, 18, bad), null, String(bad));
    }
  });
});

describe("crystallizedIl", () => {
  /*-
   *  The old NFT was minted with 100 of each coin. While it was open the
   *  price moved and it shifted to 80 of token0 and 125 of token1, which
   *  its removal gave back. The swaps turned those into 101 and 99 for
   *  the new NFT. Against the old mint, the position holds one more of
   *  token0 and one less of token1: at $2 and $3, a loss of $1 on the
   *  $500 the old NFT was minted with, -0.2%.
   */
  const MINTED = { amount0: 100, amount1: 100 };
  const SHIFTED = { amount0: 80, amount1: 125 };
  const NEW_MINT = { amount0: 101, amount1: 99 };
  const EXAMPLE = Object.freeze({
    coinsIn: MINTED,
    coinsOut: SHIFTED,
    beforeRebalance: SHIFTED,
    afterRebalance: NEW_MINT,
    leftBetweenTries: null,
  });

  /** Whether a figure is these dollars and this percent. */
  function assertFigure(figure, usd, pct) {
    assert.notEqual(figure, null);
    assert.ok(Math.abs(figure.usd - usd) < 1e-9, `usd ${figure.usd}`);
    assert.ok(Math.abs(figure.pct - pct) < 1e-9, `pct ${figure.pct}`);
  }

  it("compares the coins the new NFT is minted with against those the old one was, in dollars and as a percent of the old mint", () => {
    assertFigure(crystallizedIl(EXAMPLE, 2, 3), -1, -0.2);
  });

  it("values every part at the prices it is given: today's for Current", () => {
    // One more of token0 at $2, one less of token1 at $6, on $800.
    assertFigure(crystallizedIl(EXAMPLE, 2, 6), -4, -0.5);
  });

  it("counts the old NFT's fees as no gain, though the new mint holds them", () => {
    /*-
     *  The removal also collected 3 of token0 in fees, which went through
     *  the swaps into the new NFT: 104 and 99. They are in no
     *  DecreaseLiquidity, so the old NFT's coins out are as before.
     */
    const withFees = {
      ...EXAMPLE,
      beforeRebalance: { amount0: 83, amount1: 125 },
      afterRebalance: { amount0: 104, amount1: 99 },
    };
    assertFigure(crystallizedIl(withFees, 2, 3), -1, -0.2);
  });

  it("counts as no loss or gain the position's coins in the wallet that no swap touched", () => {
    const withCoinsAside = {
      ...EXAMPLE,
      beforeRebalance: { amount0: 80, amount1: 130 },
      afterRebalance: { amount0: 101, amount1: 104 },
    };
    assertFigure(crystallizedIl(withCoinsAside, 2, 3), -1, -0.2);
  });

  it("counts a compound's deposit as put into the old NFT, so fees reinvested are no gain", () => {
    /*-
     *  A compound added 2 of each coin, so 102 of each went in. The NFT
     *  shifted as before, every amount 1.02 times as large.
     */
    const compounded = {
      coinsIn: { amount0: 102, amount1: 102 },
      coinsOut: { amount0: 81.6, amount1: 127.5 },
      beforeRebalance: { amount0: 81.6, amount1: 127.5 },
      afterRebalance: { amount0: 103.02, amount1: 100.98 },
      leftBetweenTries: null,
    };
    assertFigure(crystallizedIl(compounded, 2, 3), -1.02, -0.2);
  });

  it("is zero for an NFT that never shifted, and a rebalance with no swap", () => {
    const still = {
      coinsIn: MINTED,
      coinsOut: MINTED,
      beforeRebalance: MINTED,
      afterRebalance: MINTED,
      leftBetweenTries: null,
    };
    assertFigure(crystallizedIl(still, 2, 3), 0, 0);
  });

  /*-
   *  Two tries, the NFT unshifted: it gave back the 10 of token0 it was
   *  minted with. The first try sold 5 of token0 for 1.9 of token1. Then
   *  4 of token0 left, to another position. The second sold 0.9 of
   *  token1 for 2.2 of token0. What the swaps began with is $20 less the
   *  $8 that left, $12; what they ended with is 3.2 of token0 and 1 of
   *  token1, $11.40: a loss of $0.60, -3% of the $20 minted.
   */
  const TWO_TRIES = Object.freeze({
    coinsIn: { amount0: 10, amount1: 0 },
    coinsOut: { amount0: 10, amount1: 0 },
    beforeRebalance: { amount0: 10, amount1: 0 },
    afterRebalance: { amount0: 3.2, amount1: 1 },
    leftBetweenTries: { amount0: 4, amount1: 0 },
  });

  it("puts back the coins that left between two tries, at the same prices", () => {
    assertFigure(crystallizedIl(TWO_TRIES, 2, 5), -0.6, -3);
    // Token0 at $3: before $30 less $12, after $9.60 + $5, on $30.
    assertFigure(crystallizedIl(TWO_TRIES, 3, 5), -3.4, (-3.4 / 30) * 100);
  });

  it("reads coins that left, null or not there, as none", () => {
    const { leftBetweenTries: _none, ...noField } = EXAMPLE;
    assert.deepEqual(
      crystallizedIl(noField, 2, 3),
      crystallizedIl(EXAMPLE, 2, 3),
    );
  });

  it("does not confuse the two tokens", () => {
    assert.notDeepEqual(
      crystallizedIl(EXAMPLE, 3, 2),
      crystallizedIl(EXAMPLE, 2, 3),
    );
  });

  it("answers null when either price is missing or not above zero", () => {
    for (const bad of [0, -1, NaN, Infinity, null, undefined, "2"]) {
      assert.equal(crystallizedIl(EXAMPLE, bad, 3), null, String(bad));
      assert.equal(crystallizedIl(EXAMPLE, 2, bad), null, String(bad));
    }
  });

  it("answers null for a malformed pair of coins, any of the five", () => {
    const bads = [
      null,
      undefined,
      {},
      { amount0: 1 },
      { amount0: -1, amount1: 1 },
      { amount0: NaN, amount1: 1 },
      { amount0: "1", amount1: 1 },
    ];
    const required = [
      "coinsIn",
      "coinsOut",
      "beforeRebalance",
      "afterRebalance",
    ];
    for (const field of required)
      for (const bad of bads)
        assert.equal(
          crystallizedIl({ ...EXAMPLE, [field]: bad }, 2, 3),
          null,
          `${field} ${JSON.stringify(bad)}`,
        );
    for (const bad of [{}, { amount0: -1, amount1: 0 }, "4", 4])
      assert.equal(
        crystallizedIl({ ...EXAMPLE, leftBetweenTries: bad }, 2, 3),
        null,
        JSON.stringify(bad),
      );
    for (const bad of [null, undefined, "coins", 4])
      assert.equal(crystallizedIl(bad, 2, 3), null, String(bad));
  });

  it("answers null when what went into the old NFT is worth nothing", () => {
    const empty = { amount0: 0, amount1: 0 };
    assert.equal(crystallizedIl({ ...EXAMPLE, coinsIn: empty }, 2, 3), null);
  });
});

describe("shareOfValuePct", () => {
  it("is the coins' value as a percent of the total", () => {
    // The $47 pair against a $470 position is 10%.
    assert.equal(shareOfValuePct(COINS, P0, P1, TOTAL * 10), 10);
  });

  it("answers null when a price is missing or not above zero", () => {
    for (const bad of [0, -1, NaN, null, undefined]) {
      assert.equal(shareOfValuePct(COINS, bad, P1, 470), null, String(bad));
      assert.equal(shareOfValuePct(COINS, P0, bad, 470), null, String(bad));
    }
  });

  it("answers null for malformed coins", () => {
    for (const bad of [null, undefined, {}, { amount0: -1, amount1: 1 }])
      assert.equal(
        shareOfValuePct(bad, P0, P1, 470),
        null,
        JSON.stringify(bad),
      );
  });

  it("answers null when the total is not a number above zero", () => {
    for (const bad of [0, -470, NaN, Infinity, null, undefined, "470"])
      assert.equal(shareOfValuePct(COINS, P0, P1, bad), null, String(bad));
  });
});

describe("the module stays importable from the browser bundle", () => {
  it("imports nothing", () => {
    /*-
     *  The dashboard bundle imports this file to work out each Activity
     *  Log entry's Current figure, so a single `require` of anything
     *  Node-only would break the build — and the failure would show as a
     *  broken dashboard, not a failing test.
     */
    const src = fs.readFileSync(
      path.join(__dirname, "..", "src", "lib", "coin-value.js"),
      "utf8",
    );
    assert.deepEqual(src.match(/\brequire\s*\(/g) || [], []);
    assert.deepEqual(src.match(/^\s*import\s/gm) || [], []);
  });
});

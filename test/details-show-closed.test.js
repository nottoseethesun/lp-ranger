"use strict";

/**
 * @file test/details-show-closed.test.js
 * @description Whether a position's quick details show it closed
 *   (`detailsShowClosed`, src/lib/details-show-closed.js): both coin
 *   amounts and its value zero. The page asks for no second phase for such
 *   a position (src/client/web/js/dashboard-unmanaged.js), and the bot ends
 *   its read of a stopped one there (test/position-views-read-sync.test.js).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { detailsShowClosed } = require("../src/lib/details-show-closed");

describe("a position's quick details showing it closed", () => {
  it("is both coin amounts and the value zero", () => {
    assert.equal(
      detailsShowClosed({
        ok: true,
        amounts: { amount0: 0, amount1: 0 },
        value: 0,
      }),
      true,
    );
  });

  it("is not a position holding either coin, or with any value", () => {
    for (const details of [
      { amounts: { amount0: 5, amount1: 0 }, value: 0 },
      { amounts: { amount0: 0, amount1: 3 }, value: 0 },
      { amounts: { amount0: 0, amount1: 0 }, value: 1.5 },
    ])
      assert.equal(detailsShowClosed(details), false, JSON.stringify(details));
  });

  it("is not an answer with no amounts, as a refused request's, nor no answer", () => {
    assert.equal(detailsShowClosed({ ok: false, error: "refused" }), false);
    assert.equal(detailsShowClosed(null), false);
    assert.equal(detailsShowClosed(undefined), false);
  });
});

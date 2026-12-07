"use strict";

/**
 * @file test/dashboard-activity-figures-format.test.js
 * @description How the figures under each Rebalance and Compound entry in
 *   the Activity Log are written (src/client/web/js/dashboard-activity-figures.js):
 *   a percent (`fmtPct`), a dollar amount (`fmtUsd`), and a figure, the two
 *   together as "-7.5%/-$71.20" (`fmtFigure`). The entries that show them
 *   are tested in test/dashboard-activity-figures.test.js.
 */

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

let figs;

before(async () => {
  figs = await import("../src/client/web/js/dashboard-activity-figures.js");
});

describe("fmtPct", () => {
  it("shows a Rebalance's figure to one decimal place, a minus sign for a loss and a plus sign for a gain", () => {
    assert.equal(figs.fmtPct(-3.44, 1, true), "-3.4%");
    assert.equal(figs.fmtPct(6.93, 1, true), "+6.9%");
    assert.equal(figs.fmtPct(-0.1916, 1, true), "-0.2%");
    assert.equal(figs.fmtPct(12.5, 1, true), "+12.5%");
  });

  it("never puts a sign on a figure that rounds to zero, which is neither a loss nor a gain", () => {
    for (const v of [0, -0, 0.04, -0.04])
      assert.equal(figs.fmtPct(v, 1, true), "0.0%", String(v));
  });

  it("puts no plus sign on a gain unless asked, as a Compound's always is one", () => {
    assert.equal(figs.fmtPct(3.6, 0), "4%");
    assert.equal(figs.fmtPct(-3.4, 0), "-3%");
    assert.equal(figs.fmtPct(0, 0), "0%");
  });

  it("shows as many decimal places as asked", () => {
    assert.equal(figs.fmtPct(0.0583, 3), "0.058%");
    assert.equal(figs.fmtPct(0.95571, 3), "0.956%");
    assert.equal(figs.fmtPct(12.5, 3), "12.500%");
  });

  it("never puts a minus sign on a figure that rounds to zero", () => {
    assert.equal(figs.fmtPct(-0.4, 0), "0%");
    assert.equal(figs.fmtPct(-0, 0), "0%");
    assert.equal(figs.fmtPct(-0.0004, 3), "0.000%");
  });

  it("shows a dash for a figure that is not known", () => {
    for (const v of [null, undefined, Number.NaN, Infinity, "3"]) {
      assert.equal(figs.fmtPct(v, 0), "—");
      assert.equal(figs.fmtPct(v, 3), "—");
    }
  });
});

describe("fmtUsd", () => {
  it("shows dollars to two decimal places with the thousands separated, a plain $ for room", () => {
    assert.equal(figs.fmtUsd(3.814), "$3.81");
    assert.equal(figs.fmtUsd(1234567.891), "$1,234,567.89");
  });

  it("puts a minus sign before the $ for a loss, and a plus sign for a gain when asked", () => {
    assert.equal(figs.fmtUsd(-71.2, true), "-$71.20");
    assert.equal(figs.fmtUsd(1.9, true), "+$1.90");
    assert.equal(figs.fmtUsd(1.9), "$1.90");
    assert.equal(figs.fmtUsd(-71.2), "-$71.20");
  });

  it("never puts a sign on an amount that rounds to zero", () => {
    for (const v of [0, -0, 0.004, -0.004])
      assert.equal(figs.fmtUsd(v, true), "$0.00", String(v));
  });

  it("shows a dash for an amount that is not known", () => {
    for (const v of [null, undefined, Number.NaN, Infinity, "3"])
      assert.equal(figs.fmtUsd(v, true), "—");
  });
});

describe("fmtFigure", () => {
  it("shows the percent and the dollars, each with the sign of a loss or a gain when asked", () => {
    assert.equal(
      figs.fmtFigure({ pct: -7.53, usd: -71.2 }, 1, true),
      "-7.5%/-$71.20",
    );
    assert.equal(
      figs.fmtFigure({ pct: 0.21, usd: 1.9 }, 1, true),
      "+0.2%/+$1.90",
    );
    assert.equal(figs.fmtFigure({ pct: 0.486, usd: 3.81 }, 1), "0.5%/$3.81");
  });

  it("shows a dash unless both parts are known, so no figure shows half of itself", () => {
    for (const figure of [
      null,
      undefined,
      { pct: -0.2, usd: undefined },
      { pct: null, usd: 3 },
      { pct: Number.NaN, usd: 3 },
    ])
      assert.equal(figs.fmtFigure(figure, 1, true), "—");
  });
});

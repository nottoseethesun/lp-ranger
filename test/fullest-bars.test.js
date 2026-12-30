"use strict";

/**
 * @file test/fullest-bars.test.js
 * @description Which bars of a chart are drawn when it has more than can
 *   be shown (`fullestBars`, src/lib/fullest-bars.js): neighboring bars in
 *   groups of one size, each group drawn as its fullest bar, no group
 *   across a break its caller names. The bot groups a pool's ticks by it
 *   and the dashboard groups the answer again for its width, so the module
 *   must stay loadable by both.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { fullestBars } = require("../src/lib/fullest-bars");

/** Worths that rise and fall, the same on every run. */
function worths(count) {
  let seed = 12345;
  return Array.from({ length: count }, () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % 1000;
  });
}

/** Group `worth`'s bars, at most `most` groups, none across `breaks`. */
const group = (worth, most, breaks) =>
  fullestBars({
    count: worth.length,
    most,
    worthAt: (bar) => worth[bar],
    breaks,
  });

/** Assert the groups cover every bar once, in order. */
function assertCovers(groups, count) {
  assert.equal(groups[0].from, 0);
  assert.equal(groups[groups.length - 1].to, count);
  for (let i = 0; i + 1 < groups.length; i++)
    assert.equal(groups[i].to, groups[i + 1].from);
}

describe("the bars drawn when a chart has more than can be shown", () => {
  it("are all of them when there are no more than can be shown", () => {
    assert.deepEqual(group([5, 9, 2], 3), [
      { from: 0, to: 1, fullest: 0 },
      { from: 1, to: 2, fullest: 1 },
      { from: 2, to: 3, fullest: 2 },
    ]);
  });

  it("are none for a chart with no bars", () => {
    assert.deepEqual(group([], 10), []);
  });

  it("are at most as many as can be shown, standing for every bar once", () => {
    const worth = worths(1000);
    for (const most of [1, 7, 64, 333, 999]) {
      const groups = group(worth, most);
      assert.ok(groups.length <= most, `${groups.length} groups for ${most}`);
      assertCovers(groups, 1000);
    }
  });

  it("are each the fullest bar of its group, the first of several as full", () => {
    assert.deepEqual(group([1, 8, 8, 3, 0, 0, 7], 3), [
      { from: 0, to: 3, fullest: 1 },
      { from: 3, to: 6, fullest: 3 },
      { from: 6, to: 7, fullest: 6 },
    ]);
    const worth = worths(1000);
    for (const g of group(worth, 64)) {
      const most = Math.max(...worth.slice(g.from, g.to));
      assert.equal(worth[g.fullest], most);
      assert.equal(worth.indexOf(most, g.from), g.fullest);
    }
  });

  it("include the fullest bar of the whole chart", () => {
    const worth = worths(1000);
    const tallest = worth.indexOf(Math.max(...worth));
    for (const most of [1, 7, 64, 333]) {
      const shown = group(worth, most).map((g) => g.fullest);
      assert.ok(shown.includes(tallest), `at most ${most} bars`);
    }
  });

  it("come from groups of one size, the smallest that fits", () => {
    const groups = group(worths(10), 4);
    assert.deepEqual(
      groups.map((g) => g.to - g.from),
      [3, 3, 3, 1],
    );
  });

  it("never stand for bars on both sides of a break", () => {
    const worth = worths(1000);
    for (const most of [3, 7, 64, 333]) {
      const groups = group(worth, most, [417, 130]);
      assert.ok(groups.length <= most, `${groups.length} groups for ${most}`);
      assertCovers(groups, 1000);
      for (const at of [130, 417])
        assert.ok(
          groups.some((g) => g.from === at),
          `a group starts at ${at}`,
        );
    }
  });

  it("take a larger group size when the breaks would make too many groups", () => {
    // Groups of 4 would be 1 + 3; groups of 5 are 1 + 2.
    const groups = group(worths(10), 3, [1]);
    assert.deepEqual(
      groups.map((g) => [g.from, g.to]),
      [
        [0, 1],
        [1, 6],
        [6, 10],
      ],
    );
  });

  it("pass over a break that is not inside the chart", () => {
    const worth = worths(10);
    assert.deepEqual(group(worth, 4, [-3, 0, 10, 25]), group(worth, 4));
  });

  it("are one for each stretch between breaks when fewer cannot be shown", () => {
    const groups = group(worths(10), 2, [3, 6]);
    assert.deepEqual(
      groups.map((g) => [g.from, g.to]),
      [
        [0, 3],
        [3, 6],
        [6, 10],
      ],
    );
  });
});

describe("src/lib/fullest-bars.js", () => {
  it("loads nothing, so the dashboard's bundle can load it as the bot does", () => {
    const src = fs.readFileSync(
      path.join(__dirname, "..", "src", "lib", "fullest-bars.js"),
      "utf8",
    );
    assert.deepEqual(src.match(/\brequire\s*\(/g) ?? [], []);
    assert.deepEqual(src.match(/^\s*import\s/gm) ?? [], []);
  });
});

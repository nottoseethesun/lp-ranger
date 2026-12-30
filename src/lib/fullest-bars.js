"use strict";
/**
 * @file src/lib/fullest-bars.js
 * @module fullest-bars
 * @description
 * Which bars of a bar chart are drawn when it has more bars than can be
 * shown.
 *
 * The chart of a pool under Position Stats has a bar for each tick, and a
 * pool can have more ticks than one answer should carry, or than a screen
 * has pixels across. Neighboring bars are then put in groups of one size,
 * and each group is drawn as its fullest bar. The tallest bar of the
 * whole chart is then still drawn, at its own height, which adding up or
 * averaging a group's bars would not keep.
 *
 * A group never crosses one of the `breaks` its caller names. The chart
 * names the position's start and stop, so each bar drawn lies wholly
 * inside the position or wholly outside it.
 *
 * The bot groups a pool's ticks by this rule before it answers
 * (src/bot/pool-bars.js), and the dashboard groups that answer's bars by
 * it again for the width it has to draw in
 * (src/client/web/js/dashboard-pool-chart-draw.js). One rule for the two,
 * so a bar stands for its ticks the same way wherever it was grouped.
 *
 * Dependency-free, so the dashboard's bundle can load it as the bot does:
 * add no `require` to this file.
 */

/**
 * The stretches of bars no group may cross, from each break to the next.
 *
 * @param {number} count     How many bars there are.
 * @param {number[]} breaks  The bars a group must start at, in any order;
 *   one outside the chart is passed over.
 * @returns {{from: number, to: number}[]}  Each stretch, `to` one past
 *   its last bar.
 */
function _stretches(count, breaks) {
  const edges = [0];
  for (const at of [...breaks].sort((a, b) => a - b)) {
    if (at > edges[edges.length - 1] && at < count) edges.push(at);
  }
  edges.push(count);
  const stretches = [];
  for (let i = 0; i + 1 < edges.length; i++)
    stretches.push({ from: edges[i], to: edges[i + 1] });
  return stretches;
}

/**
 * The smallest group size that leaves no more than `most` groups. A
 * stretch always makes one group at least, so a `most` below the number
 * of stretches cannot be met, and each stretch is then one group.
 *
 * @param {{from: number, to: number}[]} stretches  From `_stretches`.
 * @param {number} count  How many bars there are.
 * @param {number} most   The most groups to make.
 * @returns {number}
 */
function _groupSize(stretches, count, most) {
  const groupsAt = (size) =>
    stretches.reduce((n, s) => n + Math.ceil((s.to - s.from) / size), 0);
  let size = Math.max(1, Math.ceil(count / most));
  while (groupsAt(size) > most && size < count) size++;
  return size;
}

/**
 * Put a chart's bars in groups, and find the fullest bar of each.
 *
 * With no more bars than `most`, each bar is a group of its own.
 *
 * @param {object} o
 * @param {number} o.count  How many bars there are, numbered from 0.
 * @param {number} o.most   The most groups to make, one at least.
 * @param {(bar: number) => number} o.worthAt  What a bar holds, the
 *   figure its height is drawn from.
 * @param {number[]} [o.breaks]  Bars at which a group must start.
 * @returns {{from: number, to: number, fullest: number}[]}  Each group in
 *   order: its first bar, one past its last, and its fullest, the first
 *   of them when several hold the same.
 */
function fullestBars({ count, most, worthAt, breaks = [] }) {
  const stretches = _stretches(count, breaks);
  const size = _groupSize(stretches, count, most);
  const groups = [];
  for (const stretch of stretches) {
    for (let from = stretch.from; from < stretch.to; from += size) {
      const to = Math.min(from + size, stretch.to);
      let fullest = from;
      let holds = worthAt(from);
      for (let bar = from + 1; bar < to; bar++) {
        const worth = worthAt(bar);
        if (worth > holds) {
          holds = worth;
          fullest = bar;
        }
      }
      groups.push({ from, to, fullest });
    }
  }
  return groups;
}

module.exports = { fullestBars };

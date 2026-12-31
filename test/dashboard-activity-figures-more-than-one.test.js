"use strict";

/**
 * @file test/dashboard-activity-figures-more-than-one.test.js
 * @description What a Rebalance entry of the Activity Log shows when the
 *   server marked its record as from a pool that held more than one of
 *   the wallet's positions at once (`moreThanOnePositionInPool`,
 *   src/bot/rebalance-activity-figures.js): "(> 1 position per pool)"
 *   under the label, in place of its line of figures, with no figure
 *   worked out for it (src/client/web/js/dashboard-activity-figures.js).
 *
 *   Drawn by `act()` into the page's own entry template, so the words
 *   are the page's. The marked record is the one the bot's own code
 *   makes (`withFinishedFigures`). The unmarked record is the rebalance
 *   test/dashboard-activity-figures.test.js describes: a loss of $10 on
 *   $1,100 at $1 a coin, "-0.9%/-$10.00".
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");
const {
  withFinishedFigures,
} = require("../src/bot/rebalance-activity-figures");

let figs;
let act;

before(async () => {
  figs = await import("../src/client/web/js/dashboard-activity-figures.js");
  ({ act } = await import("../src/client/web/js/dashboard-helpers.js"));
  await learnUiSettings();
});

beforeEach(() => {
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    document.importNode(page.getElementById("actList"), true),
    document.importNode(page.getElementById("tplActItem"), true),
  );
  figs.clearActivityEntries();
});

const REBALANCE_TX = "0x" + "ab".repeat(32);
const COMPOUND_TX = "0x" + "cd".repeat(32);
const KEY = "pulsechain-0x1-0x2-7";
const LABEL = "Impermanent Loss (-)/Gain (+):";
const MORE_THAN_ONE = "(> 1 position per pool)";

/** The rebalance's event, waiting for its figures. */
const DUE = Object.freeze({
  txHash: REBALANCE_TX,
  oldTokenId: "6",
  newTokenId: "7",
  figuresDue: true,
});

/** Its record as the bot finishes it for more than one position. */
const MARKED = withFinishedFigures(DUE, { moreThanOnePositionInPool: true });

/** Its record as the bot finishes it with its figures. */
const FINISHED = withFinishedFigures(DUE, {
  oldNftCoinsIn: { amount0: 1050, amount1: 50 },
  oldNftCoinsOut: { amount0: 1000, amount1: 100 },
  beforeRebalance: { amount0: 1000, amount1: 100 },
  afterRebalance: { amount0: 900, amount1: 190 },
  historical: {
    impermanentLossGainPct: (-10 / 1100) * 100,
    impermanentLossGainUsd: -10,
  },
});

/** A position's state as a status answer carries it, at $1 a coin. */
const state = (over = {}) => ({
  pnlSnapshot: { ilInputs: { price0: 1, price1: 1 }, currentValue: 400 },
  ...over,
});

/** Draw the Rebalance entry as the log does. */
function drawRebalance(record) {
  act(
    "R",
    "fee",
    "Rebalance",
    "NFT #6 → #7",
    new Date("2026-10-21T11:17:00Z"),
    record.txHash,
    figs.rebalanceFigures(record, state()),
  );
}

/** A status answer that carries the rebalance's record. */
const answerWith = (record) => ({
  [KEY]: state({ rebalanceEvents: [record] }),
});

/** The log's one entry. */
function entry() {
  const entries = document.getElementById("actList").children;
  assert.equal(entries.length, 1, "one entry in the log");
  return entries[0];
}

/** What the figures section of the log's one entry reads, line by line. */
function shown() {
  const fin = entry().querySelector('[data-tpl="fin"]');
  assert.equal(fin.hidden, false);
  return [...fin.children].map((line) => line.textContent);
}

describe("a Rebalance entry from a pool that held more than one position", () => {
  it("reads (> 1 position per pool) under the label, in place of its line of figures", () => {
    drawRebalance(MARKED);
    assert.deepEqual(shown(), [LABEL, MORE_THAN_ONE]);
  });

  it("has no figure worked out, whatever coins its record holds", () => {
    const withCoins = { ...FINISHED, moreThanOnePositionInPool: true };
    assert.deepEqual(figs.figuresView("rebalance", withCoins, state()), {
      notRecorded: false,
      moreThanOnePosition: true,
    });
  });

  it("takes the place of the dashes once the server finishes with the mark a record that was still due", () => {
    drawRebalance(DUE);
    assert.deepEqual(shown(), [LABEL, "Current: — · Historical: —"]);
    figs.refreshActivityCurrent(answerWith(MARKED));
    assert.deepEqual(shown(), [LABEL, MORE_THAN_ONE]);
  });

  it("stays as it is on each later status answer", () => {
    drawRebalance(MARKED);
    figs.refreshActivityCurrent(answerWith(MARKED));
    figs.refreshActivityCurrent(answerWith(MARKED));
    assert.deepEqual(shown(), [LABEL, MORE_THAN_ONE]);
  });

  it("gives way to the line of figures when its record comes back without the mark, as after every event is read again", () => {
    drawRebalance(MARKED);
    figs.refreshActivityCurrent(answerWith(DUE));
    assert.deepEqual(shown(), [LABEL, "Current: — · Historical: —"]);
    figs.refreshActivityCurrent(answerWith(FINISHED));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: -0.9%/-$10.00 · Historical: -0.9%/-$10.00",
    ]);
  });
});

describe("the line (> 1 position per pool) in every other entry", () => {
  /** Whether the log's one entry holds that line. */
  const holdsLine = () =>
    entry().querySelector('[data-tpl="finMoreThanOne"]') !== null;

  it("is left out of a Rebalance entry with figures, and of one with none recorded", () => {
    drawRebalance(FINISHED);
    assert.equal(holdsLine(), false);
    document.getElementById("actList").replaceChildren();
    figs.clearActivityEntries();
    drawRebalance({ txHash: REBALANCE_TX });
    assert.deepEqual(shown(), [LABEL, "Figures: Not Recorded"]);
  });

  it("is left out of a Compound entry", () => {
    act(
      "C",
      "fee",
      "Compound",
      "NFT #7 — $usd 4.33 reinvested (Auto)",
      new Date("2026-10-21T10:51:00Z"),
      COMPOUND_TX,
      figs.compoundFigures(
        {
          txHash: COMPOUND_TX,
          tokenId: "7",
          feesCollected: { amount0: 10, amount1: 20 },
          price0: 1,
          price1: 1,
          historical: { percentGainForPosition: 12.5 },
        },
        state(),
      ),
    );
    assert.equal(holdsLine(), false);
    assert.equal(shown().length, 2);
  });
});

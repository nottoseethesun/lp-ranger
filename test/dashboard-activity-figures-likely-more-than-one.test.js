"use strict";

/**
 * @file test/dashboard-activity-figures-likely-more-than-one.test.js
 * @description What a Rebalance entry of the Activity Log shows when one
 *   of its two percents is a loss of more than 10,000%, a percent below
 *   -10,000% (`LIKELY_MORE_THAN_ONE_LOSS_PCT`,
 *   src/client/web/js/dashboard-activity-figures.js): "(likely > 1
 *   position per pool)" under the label, in place of its line of
 *   figures. A gain keeps its figures, whatever its size.
 *
 *   The dashboard decides it from the two percents it is about to show:
 *   the Historical one as the record stores it, and the Current one as
 *   it works it out at today's prices. So the cases here change the
 *   record or the prices of a status answer, and read the entry. Each
 *   entry is drawn by `act()` into the page's own entry template, so the
 *   words are the page's. Each record is finished by the bot's own code
 *   (`withFinishedFigures`), its Historical figure worked out by the
 *   shared formula (`crystallizedIl`) at $1 a coin:
 *
 *   - DUST: the old NFT took in an eighth of a coin, and the rebalance's
 *     swap lost $16 on 4,096 coins that were never in that NFT, which
 *     is -12,800% of what went into it. DUST_GAIN gained $16 instead,
 *     +12,800%.
 *   - TURNED: the old NFT took in one coin and gave it back, and the
 *     rebalance's swap turned 100 of the second coin, never in that NFT,
 *     into 95 of the first. That is a loss of 500% of what went into the
 *     NFT at $1 a coin, and one of 1,990,500% once the second coin is
 *     worth $200.
 *   - CROSSED: 1,000 of the first coin went in and 950 of the second
 *     came out. That is a loss of 5% at $1 a coin, and a gain of
 *     18,900% once the second coin is worth $200.
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");
const {
  withFinishedFigures,
} = require("../src/bot/rebalance-activity-figures");
const { crystallizedIl } = require("../src/lib/coin-value");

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
const LIKELY = "(likely > 1 position per pool)";

/** The rebalance's event, waiting for its figures. */
const DUE = Object.freeze({
  txHash: REBALANCE_TX,
  oldTokenId: "6",
  newTokenId: "7",
  figuresDue: true,
});

/**
 * The rebalance's record as the bot finishes it from these coins, its
 * Historical figure at $1 a coin.
 */
function finished(coins) {
  const il = crystallizedIl(
    {
      coinsIn: coins.oldNftCoinsIn,
      coinsOut: coins.oldNftCoinsOut,
      beforeRebalance: coins.beforeRebalance,
      afterRebalance: coins.afterRebalance,
      leftBetweenTries: null,
    },
    1,
    1,
  );
  return withFinishedFigures(DUE, {
    ...coins,
    historical: {
      impermanentLossGainPct: il.pct,
      impermanentLossGainUsd: il.usd,
    },
  });
}

/** The old NFT's eighth of a coin, in and out. */
const EIGHTH = Object.freeze({ amount0: 0.125, amount1: 0 });

const DUST = finished({
  oldNftCoinsIn: EIGHTH,
  oldNftCoinsOut: EIGHTH,
  beforeRebalance: { amount0: 4096, amount1: 0 },
  afterRebalance: { amount0: 2048, amount1: 2032 },
});

const DUST_GAIN = finished({
  oldNftCoinsIn: EIGHTH,
  oldNftCoinsOut: EIGHTH,
  beforeRebalance: { amount0: 4096, amount1: 0 },
  afterRebalance: { amount0: 2048, amount1: 2064 },
});

/** The old NFT's one coin, in and out. */
const ONE = Object.freeze({ amount0: 1, amount1: 0 });

const TURNED = finished({
  oldNftCoinsIn: ONE,
  oldNftCoinsOut: ONE,
  beforeRebalance: { amount0: 0, amount1: 100 },
  afterRebalance: { amount0: 95, amount1: 0 },
});

/** TURNED's line of figures at $1 a coin. */
const TURNED_FIGURES = "Current: -500.0%/-$5.00 · Historical: -500.0%/-$5.00";

const CROSSED = finished({
  oldNftCoinsIn: { amount0: 1000, amount1: 0 },
  oldNftCoinsOut: { amount0: 0, amount1: 950 },
  beforeRebalance: { amount0: 0, amount1: 950 },
  afterRebalance: { amount0: 0, amount1: 950 },
});

/** CROSSED's line of figures at $1 a coin. */
const CROSSED_FIGURES = "Current: -5.0%/-$50.00 · Historical: -5.0%/-$50.00";

/**
 * A record that stores this Historical figure and no coins, so its
 * Current figure is never known.
 */
const storing = (pct, usd) =>
  withFinishedFigures(DUE, {
    historical: { impermanentLossGainPct: pct, impermanentLossGainUsd: usd },
  });

/** A position's state as a status answer carries it, at these prices. */
const stateAt = (price0, price1) => ({
  pnlSnapshot: { ilInputs: { price0, price1 }, currentValue: 400 },
});

/** A position's state while its prices are missing. */
const NO_PRICES = Object.freeze({ pnlSnapshot: { currentValue: 400 } });

/** Draw the Rebalance entry as the log does. */
function drawRebalance(record, st = stateAt(1, 1)) {
  act(
    "R",
    "fee",
    "Rebalance",
    "NFT #6 → #7",
    new Date("2026-10-21T11:17:00Z"),
    record.txHash,
    figs.rebalanceFigures(record, st),
  );
}

/** A status answer that carries the rebalance's record. */
const answerWith = (record, st = stateAt(1, 1)) => ({
  [KEY]: { ...st, rebalanceEvents: [record] },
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

describe("a Rebalance entry with a loss of more than 10,000%", () => {
  it("reads (likely > 1 position per pool) under the label, in place of its line of figures", () => {
    assert.equal(DUST.historical.impermanentLossGainPct, -12800);
    drawRebalance(DUST);
    assert.deepEqual(shown(), [LABEL, LIKELY]);
  });

  it("keeps its figures at -10,000% exactly", () => {
    drawRebalance(storing(-10000, -100));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: — · Historical: -10000.0%/-$100.00",
    ]);
  });

  it("reads it a tenth of a percent below that, and its figures again at -10,000%", () => {
    drawRebalance(storing(-10000.1, -100));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
    figs.refreshActivityCurrent(answerWith(storing(-10000, -100)));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: — · Historical: -10000.0%/-$100.00",
    ]);
  });

  it("reads it when only its Current percent is such a loss, and its figures again once today's prices bring that percent back", () => {
    drawRebalance(TURNED, stateAt(1, 200));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
    figs.refreshActivityCurrent(answerWith(TURNED, stateAt(1, 1)));
    assert.deepEqual(shown(), [LABEL, TURNED_FIGURES]);
    figs.refreshActivityCurrent(answerWith(TURNED, stateAt(1, 200)));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
  });

  it("keeps reading it while today's prices are missing, when its Historical percent is such a loss", () => {
    drawRebalance(DUST);
    figs.refreshActivityCurrent(answerWith(DUST, NO_PRICES));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
  });

  it("shows its Historical figure, and a dash for Current, while today's prices are missing, when only its Current percent was such a loss", () => {
    drawRebalance(TURNED, stateAt(1, 200));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
    figs.refreshActivityCurrent(answerWith(TURNED, NO_PRICES));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: — · Historical: -500.0%/-$5.00",
    ]);
    figs.refreshActivityCurrent(answerWith(TURNED, stateAt(1, 200)));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
  });

  it("takes the place of the dashes once the server finishes a record that was still due", () => {
    drawRebalance(DUE);
    assert.deepEqual(shown(), [LABEL, "Current: — · Historical: —"]);
    figs.refreshActivityCurrent(answerWith(DUST));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
  });

  it("still has both figures in what the entry is drawn from, with the reason no figure shows", () => {
    assert.deepEqual(figs.figuresView("rebalance", DUST, stateAt(1, 1)), {
      notRecorded: false,
      historical: { pct: -12800, usd: -16 },
      current: { pct: -12800, usd: -16 },
      likelyMoreThanOnePosition: true,
    });
    const within = figs.figuresView("rebalance", CROSSED, stateAt(1, 1));
    assert.equal(Object.hasOwn(within, "likelyMoreThanOnePosition"), false);
  });
});

describe("a Rebalance entry with a gain of more than 10,000%", () => {
  it("keeps its figures when both its percents are such a gain", () => {
    assert.equal(DUST_GAIN.historical.impermanentLossGainPct, 12800);
    drawRebalance(DUST_GAIN);
    assert.deepEqual(shown(), [
      LABEL,
      "Current: +12800.0%/+$16.00 · Historical: +12800.0%/+$16.00",
    ]);
  });

  it("keeps its figures when today's prices make its Current percent such a gain", () => {
    drawRebalance(CROSSED, stateAt(1, 200));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: +18900.0%/+$189,000.00 · Historical: -5.0%/-$50.00",
    ]);
  });

  it("keeps its figures a tenth of a percent past 10,000%, and far past it", () => {
    drawRebalance(storing(10000.1, 100));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: — · Historical: +10000.1%/+$100.00",
    ]);
    figs.refreshActivityCurrent(answerWith(storing(2500000.5, 100)));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: — · Historical: +2500000.5%/+$100.00",
    ]);
  });

  it("goes from the text to its figures when a loss beyond the limit turns into a gain of the same size", () => {
    drawRebalance(storing(-10000.1, -100));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
    figs.refreshActivityCurrent(answerWith(storing(10000.1, 100)));
    assert.deepEqual(shown(), [
      LABEL,
      "Current: — · Historical: +10000.1%/+$100.00",
    ]);
  });

  it("has no reason to hide its figures in what the entry is drawn from", () => {
    const view = figs.figuresView("rebalance", DUST_GAIN, stateAt(1, 1));
    assert.deepEqual(view, {
      notRecorded: false,
      historical: { pct: 12800, usd: 16 },
      current: { pct: 12800, usd: 16 },
    });
  });
});

describe("an entry the server marked as from a pool that held more than one position", () => {
  /** The rebalance's record as the bot finishes it with that mark. */
  const MARKED = withFinishedFigures(DUE, { moreThanOnePositionInPool: true });

  it("reads (> 1 position per pool), whatever percent its record holds", () => {
    drawRebalance({ ...DUST, moreThanOnePositionInPool: true });
    assert.deepEqual(shown(), [LABEL, MORE_THAN_ONE]);
  });

  it("goes from one text to the other, and to its figures, as its record changes", () => {
    drawRebalance(MARKED);
    assert.deepEqual(shown(), [LABEL, MORE_THAN_ONE]);
    figs.refreshActivityCurrent(answerWith(DUST));
    assert.deepEqual(shown(), [LABEL, LIKELY]);
    figs.refreshActivityCurrent(answerWith(MARKED));
    assert.deepEqual(shown(), [LABEL, MORE_THAN_ONE]);
    figs.refreshActivityCurrent(answerWith(DUST));
    figs.refreshActivityCurrent(answerWith(CROSSED));
    assert.deepEqual(shown(), [LABEL, CROSSED_FIGURES]);
  });
});

describe("the line (likely > 1 position per pool) in every other entry", () => {
  /** Whether the log's one entry holds that line. */
  const holdsLine = () =>
    entry().querySelector('[data-tpl="finLikelyMoreThanOne"]') !== null;

  it("is left out of a Rebalance entry with figures, and of one with none recorded", () => {
    drawRebalance(CROSSED);
    assert.equal(holdsLine(), false);
    assert.deepEqual(shown(), [LABEL, CROSSED_FIGURES]);
    document.getElementById("actList").replaceChildren();
    figs.clearActivityEntries();
    drawRebalance({ txHash: REBALANCE_TX });
    assert.deepEqual(shown(), [LABEL, "Figures: Not Recorded"]);
  });

  it("is left out of a Compound entry, which shows its figures whatever their percent", () => {
    act(
      "C",
      "fee",
      "Compound",
      "NFT #7 — $usd 30.00 reinvested (Auto)",
      new Date("2026-10-21T10:51:00Z"),
      COMPOUND_TX,
      figs.compoundFigures(
        {
          txHash: COMPOUND_TX,
          tokenId: "7",
          feesCollected: { amount0: 10, amount1: 20 },
          price0: 1,
          price1: 1,
          historical: { percentGainForPosition: 20000 },
        },
        {
          pnlSnapshot: {
            ilInputs: { price0: 1, price1: 1 },
            currentValue: 0.2,
          },
        },
      ),
    );
    assert.equal(holdsLine(), false);
    assert.deepEqual(shown(), [
      "Gain/Loss for Position:",
      "Current: 15000.0%/$30.00 · Historical: 20000.0%/$30.00",
    ]);
  });
});

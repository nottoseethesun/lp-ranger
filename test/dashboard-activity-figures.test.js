"use strict";

/**
 * @file test/dashboard-activity-figures.test.js
 * @description The figures under the date of each Rebalance and Compound
 *   entry in the Activity Log (src/client/web/js/dashboard-activity-figures.js), as
 *   `act()` draws them into the page's own entry template: the label, the
 *   Current and Historical figures, each a percent and dollars, and
 *   "Figures: Not Recorded" for an entry whose record holds none. Also
 *   the one record of the entries the log shows, which keeps an entry
 *   from being drawn twice, lets each status answer bring Current up to
 *   date, and takes a position's entries off so they can be drawn again
 *   from the records a scan left. When the page does that last is pinned
 *   in test/dashboard-activity-figures-scan-end.test.js, and how each
 *   figure is written in test/dashboard-activity-figures-format.test.js.
 *
 *   The fixture rebalance's old NFT was minted with 1,050 of token0 and
 *   50 of token1, and shifted while open: it gave back 1,000 and 100. The
 *   swap sold 100 of token0 for 90 of token1, so the new NFT was minted
 *   with 900 and 190. At $1 each that is $1,090 against the $1,100 the old
 *   NFT was minted with, a loss of $10 or 0.91%, shown as
 *   "-0.9%/-$10.00". At $1 and $2 it is $1,280 against $1,150, a gain of
 *   $130 or 11.3%, shown as "+11.3%/+$130.00". The fixture compound
 *   collected 10 of token0 and 20 of token1, 12.5% of the position at the
 *   time, when both coins were $1: "12.5%/$30.00". At $2 and $1 against a
 *   position worth $400 today they are "10.0%/$40.00".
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
  // A short log, so a test can see the oldest entry trimmed.
  await learnUiSettings({ activityLogMaxEntries: 2 });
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
const LOSS_USD = -10;
const LOSS_PCT = (LOSS_USD / 1100) * 100;
/** The fixture rebalance's figure at $1 and $2: $130 on $1,150. */
const GAIN_USD = 130;
const GAIN_PCT = (GAIN_USD / 1150) * 100;

/** Whether a figure is these dollars and this percent. */
function assertFigure(figure, usd, pct) {
  assert.notEqual(figure, null);
  assert.ok(Math.abs(figure.usd - usd) < 1e-9, `usd ${figure.usd}`);
  assert.ok(Math.abs(figure.pct - pct) < 1e-9, `pct ${figure.pct}`);
}

/** A rebalance's event record, with its figures finished. */
const rebalanceRecord = (over = {}) => ({
  txHash: REBALANCE_TX,
  oldTokenId: "6",
  newTokenId: "7",
  oldNftCoinsIn: { amount0: 1050, amount1: 50 },
  oldNftCoinsOut: { amount0: 1000, amount1: 100 },
  beforeRebalance: { amount0: 1000, amount1: 100 },
  afterRebalance: { amount0: 900, amount1: 190 },
  historical: {
    impermanentLossGainPct: LOSS_PCT,
    impermanentLossGainUsd: LOSS_USD,
  },
  ...over,
});

/** A compound's record, with its figures and the prices of its moment. */
const compoundRecord = (over = {}) => ({
  txHash: COMPOUND_TX,
  tokenId: "7",
  feesCollected: { amount0: 10, amount1: 20 },
  price0: 1,
  price1: 1,
  historical: { percentGainForPosition: 12.5 },
  ...over,
});

/** A position's state as a status answer carries it. */
const stateAt = (price0, price1, over = {}) => ({
  pnlSnapshot: { ilInputs: { price0, price1 }, currentValue: 400 },
  ...over,
});

/** Draw a Rebalance entry as the log does. */
function drawRebalance(record, state, when = "2026-10-21T11:17:00Z") {
  act(
    "R",
    "fee",
    "Rebalance",
    "NFT #6 → #7",
    new Date(when),
    record.txHash,
    figs.rebalanceFigures(record, state),
  );
}

/** Draw a Compound entry as the log does. */
function drawCompound(record, state) {
  act(
    "C",
    "fee",
    "Compound",
    "NFT #7 — $usd 4.33 reinvested (Auto)",
    new Date("2026-10-21T10:51:00Z"),
    record.txHash,
    figs.compoundFigures(record, state),
  );
}

/** What the figures section of the log's one entry reads, line by line. */
function shown() {
  const entries = document.getElementById("actList").children;
  assert.equal(entries.length, 1, "one entry in the log");
  const fin = entries[0].querySelector('[data-tpl="fin"]');
  if (fin === null) return null;
  assert.equal(fin.hidden, false);
  return [...fin.children].map((line) => line.textContent);
}

describe("figuresView", () => {
  it("works out a rebalance's Current from its coins at today's prices", () => {
    const view = figs.figuresView(
      "rebalance",
      rebalanceRecord(),
      stateAt(1, 2),
    );
    assert.equal(view.notRecorded, false);
    assert.deepEqual(view.historical, { pct: LOSS_PCT, usd: LOSS_USD });
    assertFigure(view.current, GAIN_USD, GAIN_PCT);
  });

  it("puts back a rebalance's coins that left between two of its tries", () => {
    /*-
     *  Of the 1,000 of token0 the swaps began with, 400 left to another
     *  position between two tries, so the new NFT got 500 and 190. Those
     *  400 were not traded away: at $1 and $2 the figure is the same
     *  $130 gain as with none leaving, not a loss of $270.
     */
    const view = figs.figuresView(
      "rebalance",
      rebalanceRecord({
        afterRebalance: { amount0: 500, amount1: 190 },
        leftBetweenTries: { amount0: 400, amount1: 0 },
      }),
      stateAt(1, 2),
    );
    assertFigure(view.current, GAIN_USD, GAIN_PCT);
    // A record with none, null or not there, counts none.
    const none = figs.figuresView(
      "rebalance",
      rebalanceRecord({ leftBetweenTries: null }),
      stateAt(1, 2),
    );
    assertFigure(none.current, GAIN_USD, GAIN_PCT);
  });

  it("leaves Current unknown for a record that does not hold the old NFT's coins, as one finished before records held them", () => {
    const {
      oldNftCoinsIn: _in,
      oldNftCoinsOut: _out,
      ...older
    } = rebalanceRecord();
    const view = figs.figuresView("rebalance", older, stateAt(1, 2));
    assert.equal(view.current, null);
  });

  it("leaves both figures unknown for a rebalance whose figures are still due", () => {
    const due = { txHash: REBALANCE_TX, figuresDue: true };
    assert.deepEqual(figs.figuresView("rebalance", due, stateAt(1, 1)), {
      notRecorded: false,
      historical: null,
      current: null,
    });
  });

  it("works out a compound's Current against the position's value today, and its Historical dollars at the prices of its moment", () => {
    const view = figs.figuresView("compound", compoundRecord(), stateAt(2, 1));
    assert.deepEqual(view, {
      notRecorded: false,
      historical: { pct: 12.5, usd: 30 },
      current: { pct: 10, usd: 40 },
    });
  });

  it("takes a compound's Historical dollars as its record stores them, before any prices the record holds", () => {
    /*-
     *  A rebuild stores the fees' dollars at the compound's prices, and
     *  keeps no prices of its moment; an older record the bot wrote as
     *  the compound happened holds those prices instead.
     */
    const rebuilt = compoundRecord({
      price0: undefined,
      price1: undefined,
      historical: { percentGainForPosition: 12.5, feesUsd: 33 },
    });
    assert.deepEqual(
      figs.figuresView("compound", rebuilt, stateAt(2, 1)).historical,
      { pct: 12.5, usd: 33 },
    );
    const both = compoundRecord({
      historical: { percentGainForPosition: 12.5, feesUsd: 33 },
    });
    assert.equal(
      figs.figuresView("compound", both, stateAt(2, 1)).historical.usd,
      33,
    );
  });

  it("leaves a compound's Historical dollars unknown when its record stores none and holds no prices of its moment", () => {
    for (const prices of [
      { price0: null, price1: null },
      { price0: 1, price1: 0 },
    ]) {
      const view = figs.figuresView(
        "compound",
        compoundRecord(prices),
        stateAt(2, 1),
      );
      assert.deepEqual(view.historical, { pct: 12.5, usd: null });
    }
  });

  it("is not recorded for a record that holds no figures", () => {
    const bare = { txHash: REBALANCE_TX, newTokenId: "7" };
    assert.deepEqual(figs.figuresView("rebalance", bare, stateAt(1, 1)), {
      notRecorded: true,
    });
    assert.deepEqual(figs.figuresView("compound", bare, stateAt(1, 1)), {
      notRecorded: true,
    });
  });

  it("leaves Current unknown without the position's prices", () => {
    for (const state of [undefined, {}, { pnlSnapshot: {} }]) {
      assert.equal(
        figs.figuresView("rebalance", rebalanceRecord(), state).current,
        null,
      );
      assert.equal(
        figs.figuresView("compound", compoundRecord(), state).current,
        null,
      );
    }
  });
});

describe("an entry's figures in the Activity Log", () => {
  it("show under a Rebalance entry's date", () => {
    drawRebalance(rebalanceRecord(), stateAt(1, 1));
    assert.deepEqual(shown(), [
      "Impermanent Loss (-)/Gain (+):",
      "Current: -0.9%/-$10.00 · Historical: -0.9%/-$10.00",
    ]);
    const side = document.getElementsByClassName("9mm-pos-mgr-act-side")[0];
    assert.deepEqual(
      [...side.children].map((el) => el.dataset.tpl),
      ["when", "fin"],
      "the date, then the figures, in one column",
    );
  });

  it("show a Rebalance's gain with its plus sign and its loss with its minus sign, on both parts", () => {
    // At $1 and $2 the new mint is worth $1,280 against $1,150: +$130.
    drawRebalance(rebalanceRecord(), stateAt(1, 2));
    assert.deepEqual(shown(), [
      "Impermanent Loss (-)/Gain (+):",
      "Current: +11.3%/+$130.00 · Historical: -0.9%/-$10.00",
    ]);
  });

  it("show under a Compound entry's date, below the label Gain/Loss for Position", () => {
    drawCompound(compoundRecord(), stateAt(2, 1));
    assert.deepEqual(shown(), [
      "Gain/Loss for Position:",
      "Current: 10.0%/$40.00 · Historical: 12.5%/$30.00",
    ]);
  });

  it("show a Compound's percent to one decimal place, its dollars saying how much a share under 0.1% is", () => {
    // $40 of fees against a position worth $68,610 today: 0.0583%.
    drawCompound(
      compoundRecord({ historical: { percentGainForPosition: 0.0583 } }),
      {
        pnlSnapshot: {
          ilInputs: { price0: 2, price1: 1 },
          currentValue: 68610,
        },
      },
    );
    assert.deepEqual(shown(), [
      "Gain/Loss for Position:",
      "Current: 0.1%/$40.00 · Historical: 0.1%/$30.00",
    ]);
  });

  it("read Figures: Not Recorded for an entry whose record holds none", () => {
    drawRebalance({ txHash: REBALANCE_TX }, stateAt(1, 1));
    assert.deepEqual(shown(), [
      "Impermanent Loss (-)/Gain (+):",
      "Figures: Not Recorded",
    ]);
    document.getElementById("actList").replaceChildren();
    drawCompound({ txHash: COMPOUND_TX }, stateAt(1, 1));
    assert.deepEqual(shown(), [
      "Gain/Loss for Position:",
      "Figures: Not Recorded",
    ]);
  });

  it("show a dash for a figure a record holds only half of, as one finished before records held its dollars and the old NFT's coins", () => {
    const older = {
      txHash: REBALANCE_TX,
      newTokenId: "7",
      beforeRebalance: { amount0: 1000, amount1: 100 },
      afterRebalance: { amount0: 900, amount1: 190 },
      leftBetweenTries: null,
      historical: { impermanentLossGainPct: -0.9 },
    };
    drawRebalance(older, stateAt(1, 1));
    assert.deepEqual(shown(), [
      "Impermanent Loss (-)/Gain (+):",
      "Current: — · Historical: —",
    ]);
  });

  it("show a dash for each figure not yet known", () => {
    drawRebalance({ txHash: REBALANCE_TX, figuresDue: true }, undefined);
    assert.deepEqual(shown(), [
      "Impermanent Loss (-)/Gain (+):",
      "Current: — · Historical: —",
    ]);
  });

  it("show a dash for each figure of a Rebalance the bot finished without them, not Figures: Not Recorded", () => {
    /*-
     *  The record as the bot stores it when the position's ledger is
     *  built past the rebalance and holds no mint of its NFT: finished,
     *  with no figure known (src/bot/rebalance-activity-figures.js). The
     *  position's prices are there, so only the record keeps Current
     *  unknown.
     */
    const finished = withFinishedFigures(
      { txHash: REBALANCE_TX, newTokenId: "7", figuresDue: true },
      {},
    );
    drawRebalance(finished, stateAt(1, 1));
    assert.deepEqual(shown(), [
      "Impermanent Loss (-)/Gain (+):",
      "Current: — · Historical: —",
    ]);
  });

  it("are left out of every other kind of entry", () => {
    act("i", "start", "Bot started", "Watching NFT #7");
    assert.equal(shown(), null);
  });
});

describe("drawing an entry once", () => {
  it("draws a rebalance the live check and the history pass both reach once", () => {
    drawRebalance(rebalanceRecord(), stateAt(1, 1));
    drawRebalance(rebalanceRecord(), stateAt(1, 1));
    assert.equal(document.getElementById("actList").children.length, 1);
  });

  it("knows the entry whatever the case of its hash", () => {
    drawCompound(compoundRecord(), stateAt(2, 1));
    drawCompound(
      compoundRecord({ txHash: COMPOUND_TX.toUpperCase() }),
      stateAt(2, 1),
    );
    assert.equal(document.getElementById("actList").children.length, 1);
  });

  it("forgets an entry the log trims, and every entry when it is cleared", () => {
    const tx = (n) => "0x" + String(n).repeat(64);
    drawRebalance(
      rebalanceRecord({ txHash: tx(1) }),
      stateAt(1, 1),
      "2026-10-19T00:00:00Z",
    );
    drawRebalance(
      rebalanceRecord({ txHash: tx(2) }),
      stateAt(1, 1),
      "2026-10-20T00:00:00Z",
    );
    drawRebalance(
      rebalanceRecord({ txHash: tx(3) }),
      stateAt(1, 1),
      "2026-10-21T00:00:00Z",
    );
    const drawn = (n) =>
      figs.isActivityEntryDrawn(
        figs.rebalanceFigures(rebalanceRecord({ txHash: tx(n) }), {}),
      );
    assert.equal(document.getElementById("actList").children.length, 2);
    assert.deepEqual([drawn(1), drawn(2), drawn(3)], [false, true, true]);
    figs.clearActivityEntries();
    assert.deepEqual([drawn(2), drawn(3)], [false, false]);
  });
});

describe("refreshActivityCurrent", () => {
  const KEY = "pulsechain-0x1-0x2-7";

  /** The figures line of the log's one entry. */
  const figuresLine = () => shown()[1];

  it("brings Current up to date with today's prices, leaving Historical", () => {
    drawRebalance(rebalanceRecord(), stateAt(1, 1));
    figs.refreshActivityCurrent({
      [KEY]: stateAt(1, 2, { rebalanceEvents: [rebalanceRecord()] }),
    });
    assert.equal(
      figuresLine(),
      "Current: +11.3%/+$130.00 · Historical: -0.9%/-$10.00",
    );
  });

  it("keeps the last Current while the position's prices are missing", () => {
    drawRebalance(rebalanceRecord(), stateAt(1, 2));
    figs.refreshActivityCurrent({
      [KEY]: { rebalanceEvents: [rebalanceRecord()] },
    });
    assert.equal(
      figuresLine(),
      "Current: +11.3%/+$130.00 · Historical: -0.9%/-$10.00",
    );
  });

  it("fills in an entry drawn while its figures were due", () => {
    const due = {
      txHash: REBALANCE_TX,
      figuresDue: true,
      historical: {
        impermanentLossGainPct: LOSS_PCT,
        impermanentLossGainUsd: LOSS_USD,
      },
    };
    drawRebalance(due, stateAt(1, 1));
    assert.equal(figuresLine(), "Current: — · Historical: -0.9%/-$10.00");
    // The rebalance moved the position to a new key; its record is there.
    figs.refreshActivityCurrent({
      [KEY]: stateAt(1, 1, { rebalanceEvents: [] }),
      "pulsechain-0x1-0x2-8": stateAt(1, 1, {
        rebalanceEvents: [rebalanceRecord()],
      }),
    });
    assert.equal(
      figuresLine(),
      "Current: -0.9%/-$10.00 · Historical: -0.9%/-$10.00",
    );
  });

  it("fills in both figures of a new rebalance once the scan that follows has finished it", () => {
    /*-
     *  A rebalance stores no figure as it is made: its coins come from
     *  the position's ledger, which holds its swaps only once the scan
     *  that follows has read them.
     */
    const due = { txHash: REBALANCE_TX, figuresDue: true };
    drawRebalance(due, stateAt(1, 1));
    assert.equal(figuresLine(), "Current: — · Historical: —");
    figs.refreshActivityCurrent({
      [KEY]: stateAt(1, 1, { rebalanceEvents: [rebalanceRecord()] }),
    });
    assert.equal(
      figuresLine(),
      "Current: -0.9%/-$10.00 · Historical: -0.9%/-$10.00",
    );
  });

  it("updates a compound's Current from its record", () => {
    drawCompound(compoundRecord(), stateAt(2, 1));
    figs.refreshActivityCurrent({
      [KEY]: {
        pnlSnapshot: { ilInputs: { price0: 2, price1: 1 }, currentValue: 800 },
        compoundHistory: [compoundRecord()],
      },
    });
    assert.equal(
      figuresLine(),
      "Current: 5.0%/$40.00 · Historical: 12.5%/$30.00",
    );
  });

  it("leaves an entry with no figures recorded and an entry no answer carries as they are", () => {
    drawRebalance({ txHash: REBALANCE_TX }, stateAt(1, 1));
    figs.refreshActivityCurrent({
      [KEY]: stateAt(1, 2, { rebalanceEvents: [rebalanceRecord()] }),
    });
    assert.equal(figuresLine(), "Figures: Not Recorded");
    document.getElementById("actList").replaceChildren();
    figs.clearActivityEntries();
    drawCompound(compoundRecord(), stateAt(2, 1));
    figs.refreshActivityCurrent({ [KEY]: stateAt(9, 9) });
    assert.equal(
      figuresLine(),
      "Current: 10.0%/$40.00 · Historical: 12.5%/$30.00",
    );
  });

  it("reads past an answer it cannot use", () => {
    drawCompound(compoundRecord(), stateAt(2, 1));
    for (const states of [undefined, null, [], { [KEY]: null }, { [KEY]: 3 }])
      figs.refreshActivityCurrent(states);
    assert.equal(
      figuresLine(),
      "Current: 10.0%/$40.00 · Historical: 12.5%/$30.00",
    );
  });
});

describe("removePositionActivityEntries", () => {
  /** The entries in the log, by title. */
  const titles = () =>
    [...document.getElementById("actList").children].map(
      (el) => el.querySelector('[data-tpl="title"]').textContent,
    );

  it("takes one position's entries off, and leaves another's", () => {
    drawCompound(compoundRecord(), stateAt(2, 1, { poolKey: "pool-a" }));
    drawRebalance(rebalanceRecord(), stateAt(1, 1, { poolKey: "pool-b" }));
    figs.removePositionActivityEntries("pool-a");
    assert.deepEqual(titles(), ["Rebalance"]);
    // Off the log, so the history pass can draw it again.
    assert.equal(
      figs.isActivityEntryDrawn(figs.compoundFigures(compoundRecord(), {})),
      false,
    );
    drawCompound(compoundRecord(), stateAt(2, 1, { poolKey: "pool-a" }));
    assert.deepEqual(titles().sort(), ["Compound", "Rebalance"]);
  });

  it("leaves every other kind of entry", () => {
    drawCompound(compoundRecord(), stateAt(2, 1, { poolKey: "pool-a" }));
    act("i", "start", "Setting Saved", "Max Rebalances / Day: 5");
    figs.removePositionActivityEntries("pool-a");
    assert.deepEqual(titles(), ["Setting Saved"]);
  });

  it("takes off an entry with no transaction too", () => {
    /*-
     *  Nothing can tell two such entries apart, so the log never refuses
     *  one as drawn already; left behind, each redraw would add a copy.
     */
    drawCompound(
      compoundRecord({ txHash: undefined }),
      stateAt(2, 1, { poolKey: "pool-a" }),
    );
    figs.removePositionActivityEntries("pool-a");
    assert.deepEqual(titles(), []);
  });

  it("takes nothing off without a pool key", () => {
    drawCompound(compoundRecord(), stateAt(2, 1, { poolKey: "pool-a" }));
    drawRebalance(rebalanceRecord(), stateAt(1, 1));
    for (const poolKey of [undefined, null, ""])
      figs.removePositionActivityEntries(poolKey);
    assert.deepEqual(titles().sort(), ["Compound", "Rebalance"]);
  });
});

describe("canDrawPositionEntries", () => {
  it("waits for a managed position's second data load, its pool key", () => {
    assert.equal(figs.canDrawPositionEntries({ status: "running" }), false);
    for (const poolKey of [undefined, null, "", 7])
      assert.equal(
        figs.canDrawPositionEntries({ status: "running", poolKey }),
        false,
        `pool key ${String(poolKey)}`,
      );
    assert.equal(
      figs.canDrawPositionEntries({ status: "running", poolKey: "pool-a" }),
      true,
    );
  });

  it("does not wait for a position the bot does not manage", () => {
    assert.equal(figs.canDrawPositionEntries({ status: "stopped" }), true);
    assert.equal(figs.canDrawPositionEntries({}), true);
  });

  it("draws nothing for a state it cannot read", () => {
    for (const state of [undefined, null, [], "running"])
      assert.equal(figs.canDrawPositionEntries(state), false);
  });
});

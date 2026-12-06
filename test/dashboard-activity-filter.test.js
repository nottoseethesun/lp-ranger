"use strict";

/**
 * @file test/dashboard-activity-filter.test.js
 * @description The Activity Log's "Current Pair Only" box
 *   (src/client/web/js/dashboard-activity-filter.js), in the log's title
 *   row just left of the circle-i. Ticked, the log shows only the
 *   Rebalance and Compound entries of the pair on screen, its two coins
 *   and fee tier, across its chain of positions: so the losses its
 *   rebalances took and the gains its compounds made read together.
 *   Another pair's entries hide, and so does every entry about no pair.
 *   Unticked, every entry shows. The box stays as it was left across a
 *   reload, and while it is ticked the log's cap trims another pair's
 *   entries first, so the pair's history stays.
 *
 *   Driven through `act()` (src/client/web/js/dashboard-helpers.js), the
 *   history pass (src/client/web/js/dashboard-populate-history.js) and the
 *   box's own change event, on the page's markup from
 *   src/client/web/index.html. The pool on screen is given to the filter as
 *   the entry point gives it. That a status answer after a switch to
 *   another pool shows that pool's entries is pinned in
 *   test/dashboard-activity-filter-switch.test.js.
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");

const POOL_A = "pulsechain-pm-wallet-0xa1-0xa2-2500";
const POOL_B = "pulsechain-pm-wallet-0xb1-0xb2-10000";

/** The browser's key for whether the box is ticked. */
const STORED = "9mm_activity_pair_only";

/** The most entries the log keeps: the cap's cases draw one more. */
const CAP = 4;

let figs, filter, history, act;

/** The pool on screen, which the test moves. */
let inView = POOL_A;

before(async () => {
  figs = await import("../src/client/web/js/dashboard-activity-figures.js");
  filter = await import("../src/client/web/js/dashboard-activity-filter.js");
  history = await import("../src/client/web/js/dashboard-populate-history.js");
  ({ act } = await import("../src/client/web/js/dashboard-helpers.js"));
  await learnUiSettings({ activityLogMaxEntries: CAP });
  filter.injectActivityPoolInView(() => inView);
});

/** A fresh page: the Activity Log card, with the box, and its template. */
function freshPage() {
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    document.importNode(page.getElementById("actList").closest(".card"), true),
    document.importNode(page.getElementById("tplActItem"), true),
  );
  figs.clearActivityEntries();
  filter.bindActivityPairFilter();
}

beforeEach(() => {
  inView = POOL_A;
  localStorage.removeItem(STORED);
  freshPage();
  filter.restoreActivityPairFilter();
  history.resetPopulateHistoryFlags();
});

/** Tick or untick the box, as a click does. */
function setBox(on) {
  const box = document.getElementById("actPairOnly");
  box.checked = on;
  box.dispatchEvent(new window.Event("change"));
}

/** A position's state as a status answer carries it, filed under a pool. */
const stateOf = (poolKey) => ({ status: "running", poolKey });

/** Draw a Rebalance entry of a pool, at a minute of the day. */
function rebalance(poolKey, minute) {
  const tx = "0x" + String(minute).padStart(2, "0").repeat(32);
  act(
    "R",
    "fee",
    "Rebalance",
    "rebalance at " + minute,
    new Date(Date.UTC(2026, 11, 6, 0, minute)),
    tx,
    figs.rebalanceFigures({ txHash: tx }, stateOf(poolKey)),
  );
}

/** Draw a Compound entry of a pool, at a minute of the day. */
function compound(poolKey, minute) {
  const tx =
    "0x" +
    String(minute + 50)
      .padStart(2, "0")
      .repeat(32);
  act(
    "C",
    "fee",
    "Compound",
    "compound at " + minute,
    new Date(Date.UTC(2026, 11, 6, 0, minute)),
    tx,
    figs.compoundFigures({ txHash: tx }, stateOf(poolKey)),
  );
}

/** Draw an entry about no pair, at a minute of the day. */
function notice(minute) {
  act(
    "N",
    "start",
    "Dashboard Ready",
    "notice at " + minute,
    new Date(Date.UTC(2026, 11, 6, 0, minute)),
  );
}

/** Each entry of the log, newest first: its line, and whether it shows. */
function entries() {
  return [...document.querySelectorAll("#actList .ai")].map((el) => ({
    line: el.querySelector('[data-tpl="main"]').firstChild.textContent,
    shown: !el.hidden,
  }));
}

/** The lines of the entries that show, newest first. */
const shownLines = () =>
  entries()
    .filter((e) => e.shown)
    .map((e) => e.line);

describe("the box's place on the page", () => {
  it("sits in the Activity Log's title row just left of the circle-i, unticked", () => {
    const page = indexHtmlDocument();
    const title = page
      .getElementById("actList")
      .closest(".card")
      .querySelector(".card-title");
    const box = page.getElementById("actPairOnly");
    const label = box.closest("label");
    assert.ok(title.contains(box), "in the title row");
    assert.equal(box.type, "checkbox");
    assert.equal(box.checked, false, "unticked as shipped");
    assert.equal(label.textContent.trim(), "Current Pair Only");
    assert.equal(
      label.nextElementSibling,
      title.querySelector('[data-param-help="activityLog"]'),
      "the circle-i comes right after it",
    );
    assert.equal(
      label.parentElement,
      title.lastElementChild,
      "the box and the circle-i make one item at the row's right end",
    );
  });

  it("hides an entry it hides: an entry's own display gives way to the hidden attribute", () => {
    const css = fs.readFileSync(
      path.join(__dirname, "..", "src", "client", "web", "css", "style.css"),
      "utf8",
    );
    assert.match(css, /\.ai\[hidden\]\s*\{\s*display\s*:\s*none\s*;?\s*\}/);
  });
});

describe("the box unticked", () => {
  it("shows every entry, whatever its pair", () => {
    rebalance(POOL_A, 1);
    compound(POOL_B, 2);
    notice(3);
    assert.deepEqual(
      entries().map((e) => e.shown),
      [true, true, true],
    );
  });
});

describe("the box ticked", () => {
  it("shows only the Rebalance and Compound entries of the pair on screen", () => {
    rebalance(POOL_A, 1);
    compound(POOL_B, 2);
    notice(3);
    compound(POOL_A, 4);
    setBox(true);
    assert.deepEqual(shownLines(), ["compound at 4", "rebalance at 1"]);
  });

  it("draws a new entry hidden, unless it is one of the pair on screen", () => {
    setBox(true);
    notice(1);
    compound(POOL_B, 2);
    rebalance(POOL_A, 3);
    assert.deepEqual(entries(), [
      { line: "rebalance at 3", shown: true },
      { line: "compound at 2", shown: false },
      { line: "notice at 1", shown: false },
    ]);
  });

  it("shows another pool's entries once the position on screen is in that pool", () => {
    rebalance(POOL_A, 1);
    compound(POOL_B, 2);
    setBox(true);
    inView = POOL_B;
    filter.applyActivityPairFilter();
    assert.deepEqual(shownLines(), ["compound at 2"]);
  });

  it("shows nothing while the pool on screen is not known", () => {
    rebalance(POOL_A, 1);
    setBox(true);
    inView = null;
    filter.applyActivityPairFilter();
    assert.deepEqual(shownLines(), []);
  });

  it("shows every entry again once unticked", () => {
    rebalance(POOL_A, 1);
    compound(POOL_B, 2);
    notice(3);
    setBox(true);
    setBox(false);
    assert.deepEqual(
      entries().map((e) => e.shown),
      [true, true, true],
    );
  });
});

describe("the box across a reload", () => {
  it("is ticked again, and hides as before, when it was left ticked", () => {
    setBox(true);
    assert.equal(localStorage.getItem(STORED), "1");
    freshPage();
    assert.equal(
      document.getElementById("actPairOnly").checked,
      false,
      "the page as served",
    );
    filter.restoreActivityPairFilter();
    assert.equal(document.getElementById("actPairOnly").checked, true);
    compound(POOL_B, 1);
    rebalance(POOL_A, 2);
    assert.deepEqual(shownLines(), ["rebalance at 2"]);
  });

  it("is unticked again, and hides nothing, when it was left unticked", () => {
    setBox(true);
    setBox(false);
    assert.equal(localStorage.getItem(STORED), "0");
    freshPage();
    filter.restoreActivityPairFilter();
    assert.equal(document.getElementById("actPairOnly").checked, false);
    compound(POOL_B, 1);
    assert.deepEqual(shownLines(), ["compound at 1"]);
  });
});

describe("the log's cap", () => {
  it("trims the oldest entry while the box is unticked, whatever its pair", () => {
    rebalance(POOL_A, 1);
    compound(POOL_B, 2);
    notice(3);
    compound(POOL_A, 4);
    notice(5);
    assert.deepEqual(
      entries().map((e) => e.line),
      ["notice at 5", "compound at 4", "notice at 3", "compound at 2"],
    );
  });

  it("trims another pair's oldest entry first while the box is ticked, so the pair keeps its history", () => {
    setBox(true);
    rebalance(POOL_A, 1);
    compound(POOL_B, 2);
    notice(3);
    compound(POOL_A, 4);
    notice(5);
    assert.deepEqual(
      entries().map((e) => e.line),
      ["notice at 5", "compound at 4", "notice at 3", "rebalance at 1"],
    );
    notice(6);
    assert.deepEqual(
      entries().map((e) => e.line),
      ["notice at 6", "notice at 5", "compound at 4", "rebalance at 1"],
    );
  });

  it("trims the pair's own oldest entry when no other is left", () => {
    setBox(true);
    rebalance(POOL_A, 1);
    rebalance(POOL_A, 2);
    rebalance(POOL_A, 3);
    compound(POOL_A, 4);
    rebalance(POOL_A, 5);
    assert.deepEqual(
      entries().map((e) => e.line),
      ["rebalance at 5", "compound at 4", "rebalance at 3", "rebalance at 2"],
    );
  });
});

describe("the history pass", () => {
  it("files an entry whose status names no pool key, as an unmanaged position's, under the pool on screen", () => {
    setBox(true);
    history.populateRebalanceHistoryOnce({
      status: "stopped",
      rebalanceEvents: [
        {
          txHash: "0x" + "ee".repeat(32),
          oldTokenId: "6",
          newTokenId: "7",
          timestamp: 1796515200,
        },
      ],
    });
    assert.deepEqual(shownLines(), ["NFT #6 → #7"]);
    assert.equal(figs.activityEntriesOfPool(POOL_A).size, 1);
  });

  it("files an entry under the pool key its status names", () => {
    setBox(true);
    history.populateRebalanceHistoryOnce({
      status: "stopped",
      poolKey: POOL_B,
      rebalanceEvents: [
        {
          txHash: "0x" + "ef".repeat(32),
          oldTokenId: "8",
          newTokenId: "9",
          timestamp: 1796515200,
        },
      ],
    });
    assert.deepEqual(shownLines(), [], "another pool's, so hidden");
    assert.equal(figs.activityEntriesOfPool(POOL_B).size, 1);
  });
});

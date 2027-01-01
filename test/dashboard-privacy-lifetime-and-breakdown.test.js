"use strict";

/**
 * @file test/dashboard-privacy-lifetime-and-breakdown.test.js
 * @description Privacy Mode's dollar blur on two parts of the dashboard:
 *   the Lifetime panel's four breakdown figures (Fees Compounded, Gas,
 *   Price Change and Wallet Residual), and every dollar figure of the two
 *   Net P&L Breakdown dialogs, Current and Lifetime.
 *
 *   With Privacy Mode on, a dollar amount above the threshold is blurred
 *   wherever the dashboard shows it. A figure the blur passes over is
 *   readable in the very picture the operator turned the blur on for.
 *   Three things hold these figures to that. Each is marked as a dollar
 *   amount in the page (`data-privacy="usd"`, src/client/web/index.html).
 *   The blur reads a loss the way the Lifetime panel writes it, with the
 *   minus sign U+2212 after the currency text. And a dialog asks for the
 *   blur as it opens: its figures are drawn once, and the blur comes by
 *   itself only at the end of a status poll.
 *
 *   The page's own markup and templates are used, the dashboard's own
 *   modules write the figures, and what is asked of each figure is what
 *   the operator sees of it: blurred, or readable.
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { loadShippedDefaults } = require("../src/lib/load-merged-defaults");
const { learnActiveChain } = require("./helpers/active-chain");
const { indexHtmlDocument } = require("./helpers/index-html");

const SHIPPED = loadShippedDefaults(
  "ui-defaults_non-layout_for-server-up-scenario.json",
);

/** The threshold a first visit gets: an amount above it is blurred. */
const THRESHOLD = SHIPPED.privacyUsdAmountThreshold;

/** An amount above the threshold, and one under it. */
const ABOVE = THRESHOLD + 1.5;
const UNDER = THRESHOLD - 1;

const BLUR = "9mm-pos-mgr-privacy-blur";

/** What of the page each test starts with. */
const PAGE_PARTS = [
  "privacySwitch",
  "privacyIcon",
  "kpiNetBreakdown",
  "tplPnlBreakdownModal",
  "tplPnlBreakdownTable",
  "tplPnlBreakdownTableLt",
  "tplPnlBreakdownExplanation",
  "tplPnlBreakdownExplanationLt",
  "tplPnlBreakdownDaysNote",
];

/** A dollar amount as the dashboard writes one, its sign left out. */
const AMOUNT = /\$usd\s[-\u2212]?([\d,]+\.\d\d)/;

let events;
let rows;
let kpi;
let dialogs;

before(async () => {
  /*-
   *  TEST-ONLY global swap: the dashboard asks the server through the
   *  browser's fetch and takes no stand-in for it. This answers for the
   *  server for the whole file, so it stays in place: the file runs in a
   *  process of its own, which no other file shares.
   */
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({}),
  });
  // As at startup: the dashboard knows its chain before it keys a position.
  await learnActiveChain();
  const ui = await import("../src/client/web/js/dashboard-ui-settings.js");
  events = await import("../src/client/web/js/dashboard-events-manage.js");
  rows = await import("../src/client/web/js/dashboard-data-kpi-breakdown.js");
  kpi = await import("../src/client/web/js/dashboard-data-kpi.js");
  dialogs = await import("../src/client/web/js/dashboard-param-help.js");
  // Privacy Mode on for a first visit, at the shipped threshold.
  await ui.loadUiSettings({
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ ...SHIPPED, privacyModeEnabled: true }),
    }),
    onUnanswered: () => {},
    onAnswered: () => {},
    askEveryMs: 1,
    warnFn: () => {},
  });
});

beforeEach(() => {
  localStorage.clear();
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...PAGE_PARTS.map((id) =>
      document.importNode(page.getElementById(id), true),
    ),
  );
});

/**
 * Every dollar amount an element shows, each with whether the operator
 * can read it: an amount is blurred when the text that holds it is inside
 * a blurred element.
 * @param {Element} root
 * @returns {{text: string, amount: number, blurred: boolean}[]}
 */
function dollarFigures(root) {
  const walker = document.createTreeWalker(root, window.NodeFilter.SHOW_TEXT);
  const found = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const match = AMOUNT.exec(node.textContent);
    if (match === null) continue;
    found.push({
      text: node.textContent.trim(),
      amount: Number(match[1].replace(/,/g, "")),
      blurred: node.parentElement.closest(`[class~="${BLUR}"]`) !== null,
    });
  }
  return found;
}

/** The operator turns Privacy Mode off with its switch. */
function turnPrivacyModeOff() {
  document.getElementById("privacySwitch").checked = false;
  events._togglePrivacy();
}

describe("Privacy Mode and the Lifetime panel's four breakdown figures", () => {
  const figure = (id) => document.getElementById(id);
  const blurred = (id) => figure(id).classList.contains(BLUR);

  /** The four, in the order `draw` takes their amounts. */
  const DRAWN = [
    "ltBdPriceChange",
    "ltBdGas",
    "ltBdResidual",
    "ltBdCompounded",
  ];

  /** Draw the four as a status poll does, then blur as its end does. */
  function draw(priceChange, gas, residual, compounded) {
    rows.updateNetBreakdown(priceChange, gas, residual, compounded);
    events.reapplyPrivacyBlur();
  }

  /** Each of the four is blurred. */
  function allBlurred() {
    for (const id of rows.LT_BD_IDS)
      assert.ok(blurred(id), `${id}: ${figure(id).textContent}`);
  }

  /** Each of the four is readable. */
  function allReadable() {
    for (const id of rows.LT_BD_IDS)
      assert.equal(blurred(id), false, `${id}: ${figure(id).textContent}`);
  }

  it("blurs each of the four above the threshold", () => {
    assert.deepEqual([...DRAWN].sort(), [...rows.LT_BD_IDS].sort());
    draw(ABOVE, ABOVE, ABOVE, ABOVE);
    allBlurred();
  });

  it("blurs a loss above the threshold, which the panel writes with the minus sign", () => {
    draw(-ABOVE, ABOVE, -ABOVE, -ABOVE);
    assert.equal(
      figure("ltBdPriceChange").textContent,
      `$usd \u2212${ABOVE.toFixed(2)}`,
    );
    allBlurred();
  });

  it("blurs the one figure above the threshold and leaves the others, at the threshold and under it, readable", () => {
    DRAWN.forEach((above, place) => {
      const amounts = [-THRESHOLD, THRESHOLD, UNDER, -UNDER];
      amounts[place] = ABOVE;
      draw(...amounts);
      for (const id of DRAWN)
        assert.equal(
          blurred(id),
          id === above,
          `${id}: ${figure(id).textContent}`,
        );
    });
  });

  it("leaves a figure that is not known, drawn as a dash, as it is, beside a blurred one", () => {
    draw(null, null, null, ABOVE);
    assert.ok(blurred("ltBdCompounded"));
    for (const id of ["ltBdPriceChange", "ltBdGas", "ltBdResidual"]) {
      assert.equal(figure(id).textContent, "\u2014");
      assert.equal(blurred(id), false, id);
    }
  });

  it("takes the blur off a figure that falls to the threshold or under it", () => {
    draw(ABOVE, ABOVE, ABOVE, ABOVE);
    allBlurred();
    draw(UNDER, THRESHOLD, -UNDER, THRESHOLD);
    allReadable();
  });

  it("shows the four again once Privacy Mode is turned off, and after the next status poll too", () => {
    draw(-ABOVE, ABOVE, ABOVE, ABOVE);
    allBlurred();
    turnPrivacyModeOff();
    allReadable();
    draw(-ABOVE, ABOVE, ABOVE, ABOVE);
    allReadable();
  });
});

describe("Privacy Mode and the Net P&L Breakdown dialogs", () => {
  /** The dialog on screen. */
  const dialog = () =>
    document.querySelector('[class~="9mm-pos-mgr-modal-help"]');

  /**
   * The Lifetime dialog's figures, each one a different amount from
   * `least` up, the Price Change and the total a loss.
   */
  function lifetimeFigures(least) {
    Object.assign(kpi.getLtBreakdown(), {
      currentFees: least,
      compounded: least + 0.1,
      gas: least + 0.2,
      priceChange: -(least + 0.3),
      residual: least + 0.4,
      total: -(least + 0.5),
      currentValue: least + 0.6,
      deposit: least + 0.7,
    });
  }

  /** The Current dialog's, the same way. */
  function currentFigures(least) {
    Object.assign(kpi.getCurBreakdown(), {
      fees: least,
      compounded: least + 0.1,
      feesLeft: least + 0.2,
      gas: least + 0.3,
      priceChange: -(least + 0.4),
      residual: least + 0.5,
      total: -(least + 0.6),
      currentValue: least + 0.7,
      deposit: least + 0.8,
    });
  }

  /** The dialog's own words: its headings, its paragraphs, a row's name. */
  const words = () => [
    ...dialog().querySelectorAll("h3, h4, p, td:first-child"),
  ];

  /** The Lifetime dialog, opened with every figure above the threshold. */
  function openLifetime() {
    lifetimeFigures(ABOVE);
    dialogs.showNetPnlBreakdown();
    return dollarFigures(dialog());
  }

  /** The Current dialog, the same way. */
  function openCurrent() {
    currentFigures(ABOVE);
    dialogs.showCurPnlBreakdown();
    return dollarFigures(dialog());
  }

  /** Each figure is blurred when it is above the threshold, and only then. */
  function blurredAboveTheThresholdAlone(figures) {
    for (const each of figures)
      assert.equal(each.blurred, each.amount > THRESHOLD, each.text);
    assert.ok(
      figures.some((each) => each.blurred),
      "one is blurred",
    );
    assert.ok(
      figures.some((each) => !each.blurred),
      "one is readable",
    );
  }

  it("blurs every dollar figure of the Lifetime dialog above the threshold, as the dialog opens", () => {
    const figures = openLifetime();
    assert.equal(figures.length, 10, "six in the table, four in the words");
    for (const each of figures) assert.ok(each.blurred, each.text);
  });

  it("blurs every dollar figure of the Current dialog above the threshold, as the dialog opens", () => {
    const figures = openCurrent();
    assert.equal(figures.length, 9, "six in the table, three in the words");
    for (const each of figures) assert.ok(each.blurred, each.text);
  });

  it("blurs the Lifetime dialog's figures above the threshold alone: one at the threshold or under it stays readable", () => {
    lifetimeFigures(ABOVE);
    Object.assign(kpi.getLtBreakdown(), {
      currentFees: THRESHOLD,
      gas: UNDER,
      residual: -UNDER,
      deposit: THRESHOLD,
    });
    dialogs.showNetPnlBreakdown();
    blurredAboveTheThresholdAlone(dollarFigures(dialog()));
  });

  it("blurs the Current dialog's figures above the threshold alone: one at the threshold or under it stays readable", () => {
    currentFigures(ABOVE);
    Object.assign(kpi.getCurBreakdown(), {
      fees: THRESHOLD,
      feesLeft: UNDER,
      priceChange: -UNDER,
      deposit: THRESHOLD,
    });
    dialogs.showCurPnlBreakdown();
    blurredAboveTheThresholdAlone(dollarFigures(dialog()));
  });

  it("blurs the figures alone: both dialogs' words stay readable", () => {
    for (const open of [openLifetime, openCurrent]) {
      for (const each of open()) assert.ok(each.blurred, each.text);
      assert.ok(words().length > 6, "the dialog has its words");
      for (const part of words())
        assert.equal(
          part.closest(`[class~="${BLUR}"]`),
          null,
          part.textContent.slice(0, 40),
        );
    }
  });

  it("shows an open dialog's figures once Privacy Mode is turned off, and those of a dialog opened after", () => {
    for (const each of openLifetime()) assert.ok(each.blurred, each.text);
    turnPrivacyModeOff();
    for (const each of dollarFigures(dialog()))
      assert.equal(each.blurred, false, each.text);
    const opened = [...openCurrent(), ...openLifetime()];
    assert.equal(opened.length, 19);
    for (const each of opened) assert.equal(each.blurred, false, each.text);
  });
});

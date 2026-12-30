"use strict";

/**
 * @file test/dashboard-range-hint.test.js
 * @description The hover texts on the bar of a position's price range, at
 *   a click or a tap (src/client/web/js/dashboard-range-hint.js). A touch
 *   screen has no hover, so each of the five parts of the bar that carry
 *   a hover text is a button, and a click on one shows that text on a
 *   small card: the current price's figure, the two ends' figures and the
 *   two rebalance triggers.
 *
 *   The card closes at a second click on the same part, at its own close
 *   button, at Escape and at a click anywhere else, and moves at a click
 *   on another part. It shows the part's own hover text, follows that
 *   text as dashboard-data-range.js writes it anew, and closes when its
 *   part is taken off the bar, as the ends and the triggers of a
 *   full-range position are.
 *
 *   Runs the real modules under jsdom, on the page's markup from
 *   src/client/web/index.html. Where the card goes is the stylesheet's
 *   (test/css-range-bar-layout.test.js).
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");

const JS_DIR = path.join(__dirname, "..", "src", "client", "web", "js");
const PARTS = ["pmlabel", "rlL", "rlR", "rangeLnL", "rangeLnR"];
/*-
 *  A position as the store holds it, of two coins no token list names,
 *  which the bar then shows by the dashboard's own names for them.
 */
const POSITION = {
  token0: "0x" + "a1".repeat(20),
  token1: "0x" + "a2".repeat(20),
  token0Symbol: "AAA",
  token1Symbol: "BBB",
};

const el = (id) => document.getElementById(id);
const click = (target) =>
  target.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
const press = (key) =>
  document.dispatchEvent(
    new window.KeyboardEvent("keydown", { key, bubbles: true }),
  );
/** What the card shows, and about which part; null while it is closed. */
const shown = () =>
  el("rangeHint").hidden
    ? null
    : {
        about: el("rangeHint").dataset.about,
        text: el("rangeHintText").textContent,
      };

let helpers, hint, range;

before(async () => {
  document.body.innerHTML = indexHtmlDocument().body.innerHTML;
  await learnUiSettings();
  helpers = await import("../src/client/web/js/dashboard-helpers.js");
  hint = await import("../src/client/web/js/dashboard-range-hint.js");
  range = await import("../src/client/web/js/dashboard-data-range.js");
  hint.bindRangeHint();
});

beforeEach(() => {
  hint.closeRangeHint();
  for (const id of PARTS) {
    el(id).title = `the text of ${id}`;
    el(id).style.display = "";
  }
});

describe("the parts of the range bar that carry a hover text", () => {
  it("are the five the module lists", () => {
    assert.deepEqual([...hint.RANGE_HINT_PARTS], PARTS);
  });

  it("answer a click from the dashboard's start", () => {
    /*-
     *  dashboard-init.js is the page's entry point, and loading it runs
     *  the whole page, so it is read rather than run: it has the five
     *  parts answer once, among the page's other controls, and not
     *  inside a function that might never be called.
     */
    const src = fs.readFileSync(path.join(JS_DIR, "dashboard-init.js"), "utf8");
    assert.ok(
      src.includes(
        'import { bindRangeHint } from "./dashboard-range-hint.js";',
      ),
    );
    assert.deepEqual(src.match(/^bindRangeHint\(\);$/gm), ["bindRangeHint();"]);
    assert.equal(src.split("bindRangeHint(").length, 2, "and only there");
  });

  it("are buttons, which the keyboard reaches and Enter or the space bar presses", () => {
    for (const id of PARTS) {
      assert.equal(el(id).tagName, "BUTTON", id);
      assert.equal(el(id).getAttribute("type"), "button", id);
    }
  });

  it("have a name where they have no text of their own: the two triggers", () => {
    assert.equal(
      el("rangeLnL").getAttribute("aria-label"),
      "Rebalance trigger below the range",
    );
    assert.equal(
      el("rangeLnR").getAttribute("aria-label"),
      "Rebalance trigger above the range",
    );
  });
});

describe("the card for a hover text", () => {
  it("is part of the range bar, closed until a click, and read out as it changes", () => {
    const page = indexHtmlDocument();
    const card = page.getElementById("rangeHint");
    assert.ok(page.querySelector(".range-visual").contains(card));
    assert.ok(card.hasAttribute("hidden"));
    const said = page.getElementById("rangeHintText").parentElement;
    assert.equal(said.getAttribute("role"), "status");
    assert.equal(said.getAttribute("aria-live"), "polite");
  });

  it("has the close button of a small pop-over, with a name", () => {
    const close = el("rangeHintClose");
    assert.equal(close.tagName, "BUTTON");
    assert.ok(close.classList.contains("9mm-pos-mgr-popover-close"));
    assert.equal(close.getAttribute("aria-label"), "Close");
  });

  it("shows a part's hover text at a click on the part, and says which part it is about", () => {
    for (const id of PARTS) {
      click(el(id));
      assert.deepEqual(shown(), { about: id, text: `the text of ${id}` });
    }
  });

  it("takes a click on something inside a part as a click on the part", () => {
    click(el("pmPrice"));
    assert.deepEqual(shown(), {
      about: "pmlabel",
      text: "the text of pmlabel",
    });
    click(el("pmUnit"));
    assert.equal(shown(), null);
  });

  it("closes at a second click on the same part", () => {
    click(el("rlL"));
    click(el("rlL"));
    assert.equal(shown(), null);
  });

  it("moves to another part at a click on that one", () => {
    click(el("rlL"));
    click(el("rangeLnR"));
    assert.deepEqual(shown(), {
      about: "rangeLnR",
      text: "the text of rangeLnR",
    });
  });

  it("closes at its close button, and leaves the keyboard with the part it was about", () => {
    click(el("rlR"));
    el("rangeHintClose").focus();
    click(el("rangeHintClose"));
    assert.equal(shown(), null);
    assert.equal(document.activeElement, el("rlR"));
  });

  it("closes at Escape, and leaves the keyboard with the part it was about", () => {
    click(el("rangeLnL"));
    press("Enter");
    assert.notEqual(shown(), null);
    press("Escape");
    assert.equal(shown(), null);
    assert.equal(document.activeElement, el("rangeLnL"));
  });

  it("does nothing at an Escape with no card open, as when another dialog on the page is closed by it", () => {
    /*-
     *  A handler that fails is not thrown to the one who pressed the key:
     *  the page reports it on the window, so that is where to look.
     */
    const failures = [];
    const onFailure = (event) => {
      failures.push(event.message);
      event.preventDefault();
    };
    el("rlR").focus();
    window.addEventListener("error", onFailure);
    press("Escape");
    window.removeEventListener("error", onFailure);
    assert.deepEqual(failures, []);
    assert.equal(shown(), null);
    assert.equal(document.activeElement, el("rlR"));
  });

  it("closes at a click anywhere else, and stays at a click on itself", () => {
    click(el("rlL"));
    click(el("rangeHintText"));
    assert.notEqual(shown(), null);
    click(el("rangeActive"));
    assert.equal(shown(), null);
    click(el("rlL"));
    click(document.body);
    assert.equal(shown(), null);
  });

  it("shows nothing for a part with no hover text, as before any position is on the bar", () => {
    el("rlL").title = "";
    click(el("rlL"));
    assert.equal(shown(), null);
    click(el("rlR"));
    click(el("rlL"));
    assert.equal(shown(), null);
  });
});

describe("an open card", () => {
  it("follows its part's hover text as that is written anew, and no other part's", () => {
    click(el("rlL"));
    el("rlL").title = "written anew";
    el("rlR").title = "another part's";
    hint.rangeHintTextChanged("rlR");
    assert.deepEqual(shown(), { about: "rlL", text: "the text of rlL" });
    hint.rangeHintTextChanged("rlL");
    assert.deepEqual(shown(), { about: "rlL", text: "written anew" });
  });

  it("stays closed when a text is written anew", () => {
    hint.rangeHintTextChanged("rlL");
    assert.equal(shown(), null);
  });

  it("closes when its part is taken off the bar, and stays when others are", () => {
    click(el("pmlabel"));
    hint.rangeHintPartsHidden(["rlL", "rlR", "rangeLnL", "rangeLnR"]);
    assert.notEqual(shown(), null);
    click(el("rangeLnL"));
    hint.rangeHintPartsHidden(["rlL", "rlR", "rangeLnL", "rangeLnR"]);
    assert.equal(shown(), null);
    hint.rangeHintPartsHidden(["rlL"]);
    assert.equal(shown(), null);
  });

  it("follows a price as the dashboard writes it on the bar", () => {
    click(el("rlL"));
    range.showRangePrice("rlL", 0.5627214, POSITION);
    assert.deepEqual(shown(), { about: "rlL", text: "0.5627214 BBB / AAA" });
    range.showRangePrice("rlR", 0.8436719, POSITION);
    assert.deepEqual(shown(), { about: "rlL", text: "0.5627214 BBB / AAA" });
  });

  it("follows a rebalance trigger as the dashboard draws the bar again", () => {
    Object.assign(helpers.botConfig, {
      lower: 0.5,
      upper: 0.8,
      price: 0.6,
      oorThreshold: 5,
    });
    click(el("rangeLnR"));
    range.positionRangeVisual();
    assert.equal(shown().about, "rangeLnR");
    assert.equal(shown().text, el("rangeLnR").title);
    assert.match(shown().text, /^Rebalance trigger: 0\.815000 /);
  });

  it("closes for a full-range position when it is about an end or a trigger, which that bar has none of", () => {
    Object.assign(helpers.botConfig, {
      lower: 1e-40,
      upper: 1e40,
      price: 0.6,
      oorThreshold: 5,
    });
    for (const id of ["rlL", "rlR", "rangeLnL", "rangeLnR"]) {
      el(id).style.display = "";
      click(el(id));
      range.positionRangeVisual();
      assert.equal(shown(), null, id);
    }
  });

  it("stays for a full-range position when it is about the current price, with the price as it now is", () => {
    Object.assign(helpers.botConfig, {
      lower: 1e-40,
      upper: 1e40,
      price: 0.6,
      oorThreshold: 5,
    });
    click(el("pmlabel"));
    range.positionRangeVisual();
    assert.equal(shown().about, "pmlabel");
    assert.equal(shown().text, el("pmlabel").title);
    assert.match(shown().text, /^0\.6 /);
  });
});

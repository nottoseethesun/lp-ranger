"use strict";

/**
 * @file util/test/dev-gallery-screenshots-page.test.js
 * @description What the gallery tool does in the dashboard's page
 *   (util/dev/gallery-screenshots/page.js).
 *
 *   Each case runs a page function from its own text, as Chrome does, in
 *   a stand-in for the page (./_gallery-stand-in-page.js).
 *
 *   The last cases read the dashboard's own sources, and fail when the
 *   dashboard no longer holds a name the tool reads.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  DASHBOARD,
  PRIVACY_CHOICES,
  PRIVACY_THRESHOLD_KEY,
  saveChoices,
  acceptDisclosure,
  listsPositions,
  whatIsMissing,
  scrollToElement,
  scrollToEnd,
  boxOf,
  middleOf,
  isShown,
} = require("../dev/gallery-screenshots/page");
const {
  TOKEN_ID,
  element,
  pageOf,
  runInPage,
  wholeDashboard,
} = require("./_gallery-stand-in-page");

/** The web client's folder. */
const WEB = path.join(__dirname, "..", "..", "src", "client", "web");

/** An animation as the page lists one. */
function animation(playState, endTime) {
  return { playState, effect: { getComputedTiming: () => ({ endTime }) } };
}

describe("gallery tool: a page function's text", () => {
  it("is called with the page first and then its arguments", () => {
    const answer = runInPage(
      { mark: "the page" },
      (page, count, names) => [page.mark, count, names.first],
      7,
      { first: "a" },
    );
    assert.deepEqual(answer, ["the page", 7, "a"]);
  });

  it("carries an argument's quotes and line breaks unchanged", () => {
    const words = 'say "it"\nthen \\ stop';
    assert.equal(
      runInPage({}, (_page, text) => text, words),
      words,
    );
  });
});

describe("gallery tool: the browser's saved choices", () => {
  it("are saved in the copy's own document", () => {
    const page = pageOf({ origin: "http://127.0.0.1:5565" });
    runInPage(page, saveChoices, "http://127.0.0.1:5565", PRIVACY_CHOICES);
    assert.deepEqual(page.saved, { ...PRIVACY_CHOICES });
  });

  it("are not saved in a document of another origin", () => {
    const page = pageOf({ origin: "null" });
    runInPage(page, saveChoices, "http://127.0.0.1:5565", PRIVACY_CHOICES);
    assert.deepEqual(page.saved, {});
  });
});

describe("gallery tool: the Disclosure", () => {
  /** A page whose Disclosure is in a given state. */
  function withDisclosure({ hidden, words }) {
    const accept = element();
    const page = pageOf({
      byId: {
        [DASHBOARD.disclosureOverlay]: element({
          classes: hidden ? [DASHBOARD.hiddenClass] : [],
        }),
        [DASHBOARD.disclosureWords]: element({ text: words }),
        [DASHBOARD.disclosureAccept]: accept,
      },
    });
    return { page, accept };
  }

  it("is not there to accept while the page has not come", () => {
    assert.equal(runInPage(pageOf(), acceptDisclosure, DASHBOARD), false);
  });

  it("does not count as accepted while hidden and still empty", () => {
    const { page, accept } = withDisclosure({ hidden: true, words: " \n " });
    assert.equal(runInPage(page, acceptDisclosure, DASHBOARD), false);
    assert.equal(accept.clicks, 0);
  });

  it("is accepted with one click once it shows", () => {
    const { page, accept } = withDisclosure({ hidden: false, words: "Read" });
    assert.equal(runInPage(page, acceptDisclosure, DASHBOARD), false);
    assert.equal(accept.clicks, 1);
  });

  it("counts as accepted once hidden with its words", () => {
    const { page, accept } = withDisclosure({ hidden: true, words: "Read" });
    assert.equal(runInPage(page, acceptDisclosure, DASHBOARD), true);
    assert.equal(accept.clicks, 0);
  });
});

describe("gallery tool: the dashboard's list of positions", () => {
  /** Whether a header reading these words counts as a list. */
  function lists(words) {
    const byId = { [DASHBOARD.openPositionsLabel]: element({ text: words }) };
    return runInPage(pageOf({ byId }), listsPositions, DASHBOARD);
  }

  it("is there once the header counts a position", () => {
    assert.equal(lists(" 1 Open Position "), true);
    assert.equal(lists("11 Open Positions"), true);
  });

  it("is not there while the header counts none", () => {
    assert.equal(lists("0 Open Positions"), false);
    assert.equal(lists("Positions"), false);
    assert.equal(runInPage(pageOf(), listsPositions, DASHBOARD), false);
  });
});

describe("gallery tool: what a page lacks before its picture", () => {
  /** What a page of these parts lacks. */
  function missing(parts) {
    return runInPage(pageOf(parts), whatIsMissing, DASHBOARD, TOKEN_ID);
  }

  it("is nothing once the position is whole and private", () => {
    assert.equal(missing({ byId: wholeDashboard() }), "");
  });

  it("is the position while another is on screen", () => {
    const byId = wholeDashboard({
      [DASHBOARD.nftId]: element({ text: "99999" }),
    });
    assert.equal(missing({ byId }), "the position");
  });

  it("is the position's figures while the page marks them stale", () => {
    const parts = {
      byId: wholeDashboard(),
      bodyAttributes: [DASHBOARD.staleAttribute],
    };
    assert.equal(missing(parts), "the position's figures");
  });

  it("is the Synced badge while it reads otherwise", () => {
    const byId = wholeDashboard({
      [DASHBOARD.syncBadge]: element({ text: "Syncing" }),
    });
    assert.equal(missing({ byId }), "the Synced badge");
  });

  it("is the chart while neither coin's bars are drawn", () => {
    const byId = wholeDashboard({
      [DASHBOARD.chartBars[0]]: element({ attributes: { d: "" } }),
    });
    assert.equal(missing({ byId }), "the chart of the position in its pool");
  });

  it("takes one coin's bars as the chart drawn", () => {
    const byId = wholeDashboard({
      [DASHBOARD.chartBars[0]]: element(),
      [DASHBOARD.chartBars[1]]: element({ attributes: { d: "M1,1H2V3" } }),
    });
    assert.equal(missing({ byId }), "");
  });

  it("is Privacy Mode's blur while the wallet address is readable", () => {
    const byId = wholeDashboard({ [DASHBOARD.walletAddress]: element() });
    assert.equal(
      missing({ byId }),
      "Privacy Mode's blur on the wallet address",
    );
  });

  it("is the fonts while they load", () => {
    const parts = { byId: wholeDashboard(), fonts: "loading" };
    assert.equal(missing(parts), "the fonts");
  });

  it("is an image while one has not come", () => {
    const images = [{ complete: true }, { complete: false }];
    assert.equal(missing({ byId: wholeDashboard(), images }), "an image");
  });

  it("is the end of a transition while one runs", () => {
    const animations = [animation("running", 300)];
    assert.equal(
      missing({ byId: wholeDashboard(), animations }),
      "the end of a transition",
    );
  });

  it("does not wait for an animation that never ends, or one that has", () => {
    const animations = [
      animation("running", Infinity),
      animation("finished", 300),
    ];
    assert.equal(missing({ byId: wholeDashboard(), animations }), "");
  });
});

describe("gallery tool: scrolling to an element", () => {
  it("puts its top a gap below the window's top", () => {
    const page = pageOf({
      bySelector: { "#row": [element({ box: [0, 300, 500, 100] })] },
      scrollY: 1000,
    });
    assert.equal(runInPage(page, scrollToElement, "#row", 20), true);
    assert.deepEqual(page.scrolledTo, [0, 1280]);
  });

  it("never scrolls above the page's top", () => {
    const page = pageOf({
      bySelector: { "#row": [element({ box: [0, 5, 500, 100] })] },
    });
    runInPage(page, scrollToElement, "#row", 20);
    assert.deepEqual(page.scrolledTo, [0, 0]);
  });

  it("says when the element is not in the page", () => {
    const page = pageOf();
    assert.equal(runInPage(page, scrollToElement, "#row", 20), false);
    assert.equal(page.scrolledTo, null);
  });
});

describe("gallery tool: scrolling an element to its end", () => {
  it("takes one that holds more than it shows to its end, at once", () => {
    const box = element({ box: [100, 50, 400, 300], holds: 900 });
    const page = pageOf({ bySelector: { "#box": [box] } });
    assert.equal(runInPage(page, scrollToEnd, "#box"), true);
    assert.deepEqual(box.scrolledTo, { top: 900, behavior: "instant" });
  });

  it("says when the element shows all it holds, and scrolls nothing", () => {
    const box = element({ box: [100, 50, 400, 300] });
    const page = pageOf({ bySelector: { "#box": [box] } });
    assert.equal(runInPage(page, scrollToEnd, "#box"), false);
    assert.equal(box.scrolledTo, null);
  });

  it("says when the element is not in the page", () => {
    assert.equal(runInPage(pageOf(), scrollToEnd, "#box"), false);
  });
});

describe("gallery tool: a part of the page", () => {
  it("is its box with the margin, in the page's coordinates", () => {
    const page = pageOf({
      bySelector: { "#part": [element({ box: [100, 50, 400, 300] })] },
      scrollY: 2000,
    });
    assert.deepEqual(runInPage(page, boxOf, "#part", 4), {
      x: 96,
      y: 2046,
      width: 408,
      height: 308,
      inWindow: true,
    });
  });

  it("keeps its margin inside the window", () => {
    const page = pageOf({
      bySelector: { "#part": [element({ box: [2, 1, 998, 799] })] },
    });
    assert.deepEqual(runInPage(page, boxOf, "#part", 4), {
      x: 0,
      y: 0,
      width: 1000,
      height: 800,
      inWindow: true,
    });
  });

  it("is marked when the window does not show all of it", () => {
    const page = pageOf({
      bySelector: { "#part": [element({ box: [100, 700, 400, 300] })] },
    });
    assert.equal(runInPage(page, boxOf, "#part", 4).inWindow, false);
  });

  it("is none when the element is absent or has no size", () => {
    const page = pageOf({
      bySelector: { "#flat": [element({ box: [100, 50, 400, 0] })] },
    });
    assert.equal(runInPage(page, boxOf, "#part", 4), null);
    assert.equal(runInPage(page, boxOf, "#flat", 4), null);
  });
});

describe("gallery tool: where an element is clicked", () => {
  it("is its middle, in the window's coordinates", () => {
    const page = pageOf({
      bySelector: { "#bar": [element({ box: [100, 50, 400, 300] })] },
      scrollY: 2000,
    });
    assert.deepEqual(runInPage(page, middleOf, "#bar"), { x: 300, y: 200 });
  });

  it("is none when the middle is outside the window", () => {
    const page = pageOf({
      bySelector: { "#bar": [element({ box: [100, 790, 400, 300] })] },
    });
    assert.equal(runInPage(page, middleOf, "#bar"), null);
  });

  it("is none when the element is absent or has no size", () => {
    const page = pageOf({
      bySelector: { "#flat": [element({ box: [100, 50, 0, 0] })] },
    });
    assert.equal(runInPage(page, middleOf, "#bar"), null);
    assert.equal(runInPage(page, middleOf, "#flat"), null);
  });
});

describe("gallery tool: whether an element is shown", () => {
  it("is so when one with a size is in the page", () => {
    const page = pageOf({ bySelector: { "#pop": [element()] } });
    assert.equal(runInPage(page, isShown, "#pop", null), true);
    assert.equal(runInPage(page, isShown, "#other", null), false);
  });

  it("is not so for one with no size", () => {
    const page = pageOf({
      bySelector: { "#pop": [element({ box: [0, 0, 0, 0] })] },
    });
    assert.equal(runInPage(page, isShown, "#pop", null), false);
  });

  it("asks for the words when words are given, in any one of several", () => {
    const page = pageOf({
      bySelector: {
        ".entry": [
          element({ text: "Wallet Loaded" }),
          element({ text: "Setting Saved, as asked" }),
        ],
      },
    });
    assert.equal(runInPage(page, isShown, ".entry", "Setting Saved"), true);
    assert.equal(runInPage(page, isShown, ".entry", "Rebalance"), false);
  });

  it("does not take words in an element with no size", () => {
    const page = pageOf({
      bySelector: {
        ".entry": [element({ text: "Setting Saved", box: [0, 0, 0, 0] })],
      },
    });
    assert.equal(runInPage(page, isShown, ".entry", "Setting Saved"), false);
  });
});

describe("gallery tool: the dashboard's names it reads", () => {
  const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const scriptsDir = path.join(WEB, "js");
  const scripts = fs
    .readdirSync(scriptsDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(scriptsDir, name), "utf8"))
    .join("\n");

  it("are ids the dashboard's page holds", () => {
    const ids = [
      DASHBOARD.disclosureOverlay,
      DASHBOARD.disclosureWords,
      DASHBOARD.disclosureAccept,
      DASHBOARD.openPositionsLabel,
      DASHBOARD.syncBadge,
      DASHBOARD.nftId,
      DASHBOARD.walletAddress,
      ...DASHBOARD.chartBars,
    ];
    const absent = ids.filter((id) => !html.includes(`id="${id}"`));
    assert.deepEqual(absent, []);
  });

  it("include the class the Disclosure is hidden by, as the page ships", () => {
    const at = html.indexOf(`id="${DASHBOARD.disclosureOverlay}"`);
    const tag = html.slice(html.lastIndexOf("<", at), html.indexOf(">", at));
    const classes = /class="([^"]*)"/.exec(tag);
    assert.notEqual(classes, null);
    assert.ok(classes[1].split(" ").includes(DASHBOARD.hiddenClass));
    assert.ok(scripts.includes(`classList.add("${DASHBOARD.hiddenClass}")`));
  });

  it("include the stale mark, the badge's word and the blur class", () => {
    assert.ok(scripts.includes(`"${DASHBOARD.staleAttribute}"`));
    assert.ok(scripts.includes(`"${DASHBOARD.syncedWord}"`));
    assert.ok(scripts.includes(`"${DASHBOARD.blurClass}"`));
  });

  it("include every saved choice of Privacy Mode", () => {
    const keys = [...Object.keys(PRIVACY_CHOICES), PRIVACY_THRESHOLD_KEY];
    const absent = keys.filter((key) => !scripts.includes(`"${key}"`));
    assert.deepEqual(absent, []);
  });
});

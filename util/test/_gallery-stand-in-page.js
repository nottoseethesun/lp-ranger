"use strict";

/**
 * @file util/test/_gallery-stand-in-page.js
 * @description
 * A stand-in for the dashboard's page, for the tests of the gallery tool
 * (util/dev/gallery-screenshots/).
 *
 * Chrome is handed a page function's own text and nothing else of its
 * file (util/dev/gallery-screenshots/page.js `inPage`). `runInPage` runs
 * that same text in a context of its own whose global object is the
 * stand-in, so a function that reached for anything outside itself would
 * fail in a test as it would in Chrome.
 *
 * Not a `*.test.js` file, so `node --test` never runs it directly; it is
 * required by the suites that need it.
 */

const vm = require("node:vm");
const { DASHBOARD, inPage } = require("../dev/gallery-screenshots/page");

/** The NFT id of the position the stand-in dashboard shows. */
const TOKEN_ID = "12345";

/**
 * A stand-in for an element.
 *
 * @param {object} [of]
 * @param {string} [of.text]      Its words.
 * @param {string[]} [of.classes] Its classes.
 * @param {number[]} [of.box]     Left, top, width, height, in the window.
 * @param {object} [of.attributes]
 * @param {number} [of.holds]     How tall what it holds is, when that is
 *   more than its box shows.
 * @returns {object} With `clicks`, the count of clicks it took, and
 *   `scrolledTo`, where it was last scrolled to.
 */
function element({
  text = "",
  classes = [],
  box,
  attributes = {},
  holds,
} = {}) {
  const [left, top, width, height] = box ?? [0, 0, 10, 10];
  const made = {
    textContent: text,
    clicks: 0,
    scrolledTo: null,
    clientHeight: height,
    scrollHeight: holds ?? height,
    scrollTo: (to) => {
      made.scrolledTo = { ...to };
    },
    classList: { contains: (name) => classes.includes(name) },
    getAttribute: (name) => attributes[name] ?? null,
    getBoundingClientRect: () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    }),
    click: () => {
      made.clicks += 1;
    },
  };
  return made;
}

/**
 * A stand-in for the page. `byId` and `bySelector` are read at each
 * lookup, so a test that changes them changes what the page holds.
 *
 * @param {object} [of]
 * @param {object} [of.byId]        Elements by id.
 * @param {object} [of.bySelector]  Lists of elements by selector.
 * @param {string} [of.origin]      The document's origin.
 * @param {string[]} [of.bodyAttributes]
 * @param {string} [of.fonts]       The fonts' status.
 * @param {object[]} [of.images]
 * @param {object[]} [of.animations]
 * @param {number} [of.scrollY]
 * @returns {object} With `saved`, what was saved, and `scrolledTo`.
 */
function pageOf({
  byId = {},
  bySelector = {},
  origin = "http://127.0.0.1:5565",
  bodyAttributes = [],
  fonts = "loaded",
  images = [],
  animations = [],
  scrollY = 0,
} = {}) {
  const page = {
    saved: {},
    scrolledTo: null,
    innerWidth: 1000,
    innerHeight: 800,
    scrollX: 0,
    scrollY,
    location: { origin },
    localStorage: {
      setItem: (key, value) => {
        page.saved[key] = value;
      },
    },
    scrollTo: (x, y) => {
      page.scrolledTo = [x, y];
    },
    document: {
      getElementById: (id) => byId[id] ?? null,
      querySelector: (selector) => (bySelector[selector] ?? [])[0] ?? null,
      querySelectorAll: (selector) => bySelector[selector] ?? [],
      body: { hasAttribute: (name) => bodyAttributes.includes(name) },
      fonts: { status: fonts },
      images,
      getAnimations: () => animations,
    },
  };
  return page;
}

/**
 * Run a text in the stand-in as Chrome runs one in a page, and give what
 * it gave, as JSON carries it.
 *
 * @param {object} page  The stand-in.
 * @param {string} text  An expression.
 * @returns {any}
 */
function evaluateInPage(page, text) {
  const answer = vm.runInNewContext(`JSON.stringify(${text})`, page);
  return answer === undefined ? undefined : JSON.parse(answer);
}

/**
 * Run a page function as Chrome does: from its text, with the stand-in
 * as the page.
 *
 * @param {object} page  The stand-in.
 * @param {Function} pageFunction
 * @param {...any} args
 * @returns {any} What the function gave, as JSON carries it.
 */
function runInPage(page, pageFunction, ...args) {
  return evaluateInPage(page, inPage(pageFunction, ...args));
}

/**
 * The elements of a dashboard that shows a position whole: figures
 * fresh, synced, its chart drawn, and the wallet address blurred.
 *
 * @param {object} [changed]  Elements in place of those.
 * @param {string} [tokenId]  The NFT id it shows.
 * @returns {object} Elements by id.
 */
function wholeDashboard(changed = {}, tokenId = TOKEN_ID) {
  return {
    [DASHBOARD.nftId]: element({ text: ` ${tokenId} ` }),
    [DASHBOARD.syncBadge]: element({ text: DASHBOARD.syncedWord }),
    [DASHBOARD.chartBars[0]]: element({ attributes: { d: "M0,0H4V9" } }),
    [DASHBOARD.chartBars[1]]: element(),
    [DASHBOARD.walletAddress]: element({ classes: [DASHBOARD.blurClass] }),
    ...changed,
  };
}

module.exports = {
  TOKEN_ID,
  element,
  evaluateInPage,
  pageOf,
  runInPage,
  wholeDashboard,
};

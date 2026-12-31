"use strict";

/**
 * @file util/dev/gallery-screenshots/page.js
 * @description
 * What the gallery tool does in the dashboard's page.
 *
 * Each function below named in `module.exports` after `inPage` runs in
 * the page, not in Node: `inPage` turns one into the text Chrome is
 * handed, with its arguments. Chrome gets the function's own text and
 * nothing else of this file, so each uses only what it is given: the
 * page (`globalThis` there), the dashboard's names (`DASHBOARD`) and its
 * own arguments. A test calls them with a stand-in for the page.
 *
 * The tool reads the dashboard's own signs rather than timing it: the
 * mark the page carries while a position's figures have not arrived,
 * the Synced badge, the chart's drawn bars, and Privacy Mode's blur on
 * the wallet address. A picture is taken only when all of them say the
 * position on screen is complete and private.
 */

/**
 * The dashboard's names the tool reads: ids, a class, an attribute and
 * the badge's word. `util/test/dev-gallery-screenshots-page.test.js`
 * fails when the dashboard no longer holds one.
 */
const DASHBOARD = Object.freeze({
  disclosureOverlay: "disclaimerOverlay",
  disclosureWords: "disclaimerBody",
  disclosureAccept: "disclaimerAccept",
  hiddenClass: "hidden",
  openPositionsLabel: "headerPosLabel",
  staleAttribute: "data-position-data-stale",
  syncBadge: "syncBadge",
  syncedWord: "Synced",
  nftId: "wsToken",
  walletAddress: "wsAddr",
  blurClass: "9mm-pos-mgr-privacy-blur",
  chartBars: Object.freeze(["poolChartPool0", "poolChartPool1"]),
});

/** The browser's saved choices that switch Privacy Mode on, as the switch saves them. */
const PRIVACY_CHOICES = Object.freeze({
  "9mm_privacy_mode": "1",
  "9mm_privacy_blur_wallet": "1",
  "9mm_privacy_blur_usd": "1",
});

/** Where the browser saves Privacy Mode's dollar threshold. */
const PRIVACY_THRESHOLD_KEY = "9mm_privacy_usd_threshold";

/**
 * The text Chrome runs for one of this file's page functions.
 *
 * @param {Function} pageFunction  It takes the page first.
 * @param {...any} args            What it takes after, as JSON carries it.
 * @returns {string} An expression.
 */
function inPage(pageFunction, ...args) {
  const given = args.map((arg) => `, ${JSON.stringify(arg)}`).join("");
  return `(${pageFunction.toString()})(globalThis${given})`;
}

/**
 * Save the browser's choices for the copy's dashboard, before the page's
 * own scripts read them. Chrome runs this in every document the tab
 * opens, so it does nothing in one that is not the copy's.
 *
 * @param {object} page     The page.
 * @param {string} origin   The copy's origin: its scheme, host and port.
 * @param {object} choices  Each key with its value.
 */
function saveChoices(page, origin, choices) {
  if (page.location.origin !== origin) return;
  for (const [key, value] of Object.entries(choices))
    page.localStorage.setItem(key, value);
}

/**
 * Accept the Disclosure once the dashboard has shown it.
 *
 * The page comes with the Disclosure hidden and empty; the dashboard's
 * script fills in its words and shows it, and starts nothing until it is
 * accepted. So a hidden Disclosure counts as accepted only once it holds
 * its words.
 *
 * @param {object} page   The page.
 * @param {object} names  `DASHBOARD`.
 * @returns {boolean} Whether the Disclosure was shown and is accepted.
 */
function acceptDisclosure(page, names) {
  const overlay = page.document.getElementById(names.disclosureOverlay);
  const words = page.document.getElementById(names.disclosureWords);
  if (overlay === null || words === null) return false;
  if (words.textContent.trim() === "") return false;
  if (overlay.classList.contains(names.hiddenClass)) return true;
  page.document.getElementById(names.disclosureAccept).click();
  return false;
}

/**
 * Whether the dashboard lists the wallet's open positions: its header
 * counts at least one.
 *
 * @param {object} page   The page.
 * @param {object} names  `DASHBOARD`.
 * @returns {boolean}
 */
function listsPositions(page, names) {
  const label = page.document.getElementById(names.openPositionsLabel);
  if (label === null) return false;
  return /^[1-9][0-9]* Open Position/.test(label.textContent.trim());
}

/**
 * What the page still lacks before a picture of a position may be taken.
 *
 * @param {object} page     The page.
 * @param {object} names    `DASHBOARD`.
 * @param {string} tokenId  The position's NFT id.
 * @returns {string} What is missing, or "" when nothing is.
 */
function whatIsMissing(page, names, tokenId) {
  const { document } = page;
  const textOf = (id) => document.getElementById(id).textContent.trim();
  if (textOf(names.nftId) !== tokenId) return "the position";
  if (document.body.hasAttribute(names.staleAttribute))
    return "the position's figures";
  if (textOf(names.syncBadge) !== names.syncedWord) return "the Synced badge";
  const drawn = names.chartBars.some((id) => {
    const bars = document.getElementById(id).getAttribute("d");
    return bars !== null && bars !== "";
  });
  if (!drawn) return "the chart of the position in its pool";
  const address = document.getElementById(names.walletAddress);
  if (!address.classList.contains(names.blurClass))
    return "Privacy Mode's blur on the wallet address";
  if (document.fonts.status !== "loaded") return "the fonts";
  if ([...document.images].some((image) => !image.complete)) return "an image";
  const moving = document
    .getAnimations()
    .some(
      (animation) =>
        animation.playState === "running" &&
        animation.effect.getComputedTiming().endTime !== Infinity,
    );
  return moving ? "the end of a transition" : "";
}

/**
 * Scroll the page so an element's top sits a gap below the window's top.
 *
 * @param {object} page      The page.
 * @param {string} selector  The element.
 * @param {number} gap       The gap, in pixels.
 * @returns {boolean} Whether the element was found.
 */
function scrollToElement(page, selector, gap) {
  const element = page.document.querySelector(selector);
  if (element === null) return false;
  const top = element.getBoundingClientRect().top + page.scrollY - gap;
  page.scrollTo(0, Math.max(0, top));
  return true;
}

/**
 * Scroll an element to the end of what it holds, at once, as for the
 * foot of a dialog that is longer than its box.
 *
 * @param {object} page      The page.
 * @param {string} selector  The element that scrolls.
 * @returns {boolean} Whether there is such an element, holding more
 *   than it shows.
 */
function scrollToEnd(page, selector) {
  const element = page.document.querySelector(selector);
  if (element === null) return false;
  if (element.scrollHeight <= element.clientHeight) return false;
  element.scrollTo({ top: element.scrollHeight, behavior: "instant" });
  return true;
}

/**
 * An element's box with a margin around it, in the page's coordinates,
 * and whether the window shows all of it.
 *
 * @param {object} page      The page.
 * @param {string} selector  The element.
 * @param {number} margin    The margin, in pixels.
 * @returns {{x: number, y: number, width: number, height: number,
 *   inWindow: boolean}|null} Null when the element is not shown.
 */
function boxOf(page, selector, margin) {
  const element = page.document.querySelector(selector);
  if (element === null) return null;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  const left = Math.max(0, box.left - margin);
  const top = Math.max(0, box.top - margin);
  const right = Math.min(page.innerWidth, box.right + margin);
  const bottom = Math.min(page.innerHeight, box.bottom + margin);
  return {
    x: Math.round(left + page.scrollX),
    y: Math.round(top + page.scrollY),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
    inWindow:
      box.left >= 0 &&
      box.top >= 0 &&
      box.right <= page.innerWidth &&
      box.bottom <= page.innerHeight,
  };
}

/**
 * The middle of an element, in the window's coordinates, for a click
 * there.
 *
 * @param {object} page      The page.
 * @param {string} selector  The element.
 * @returns {{x: number, y: number}|null} Null when the element is not
 *   shown, or its middle is outside the window.
 */
function middleOf(page, selector) {
  const element = page.document.querySelector(selector);
  if (element === null) return null;
  const box = element.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const inWindow =
    x >= 0 && y >= 0 && x < page.innerWidth && y < page.innerHeight;
  if (!inWindow || (box.width === 0 && box.height === 0)) return null;
  return { x, y };
}

/**
 * Whether an element is shown: in the page, with a box of some size,
 * and, when words are given, holding them.
 *
 * @param {object} page      The page.
 * @param {string} selector  The element; several may match, and one of
 *   them shown is enough.
 * @param {string|null} text  Words the element must hold, or null for
 *   any.
 * @returns {boolean}
 */
function isShown(page, selector, text) {
  for (const element of page.document.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect();
    const hasSize = box.width > 0 && box.height > 0;
    const hasWords = text === null || element.textContent.includes(text);
    if (hasSize && hasWords) return true;
  }
  return false;
}

module.exports = {
  DASHBOARD,
  PRIVACY_CHOICES,
  PRIVACY_THRESHOLD_KEY,
  inPage,
  saveChoices,
  acceptDisclosure,
  listsPositions,
  whatIsMissing,
  scrollToElement,
  scrollToEnd,
  boxOf,
  middleOf,
  isShown,
};

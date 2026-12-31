"use strict";

/**
 * @file util/test/_gallery-stand-in-chrome.js
 * @description
 * A stand-in for a headless Chrome, for the test of the gallery tool's
 * `shoot` (util/dev/gallery-screenshots/shoot.js).
 *
 * `standInChrome` answers the calls of Chrome's DevTools protocol that
 * the tool makes, over a stand-in for a WebSocket. Each tab shows what
 * the test gives for the address the tab goes to, and an expression the
 * tool runs in a tab is run in that stand-in page from its own text, as
 * Chrome runs it (./_gallery-stand-in-page.js). What the tool did is
 * kept: each tab with its size, the addresses it went to, its clicks,
 * its pictures and whether it was closed. A picture's bytes say which
 * address and which part of the page it is of, so a test can tell the
 * written files apart.
 *
 * `dashboardPage` is the dashboard as the tool meets it at one address:
 * the Disclosure hidden and empty at first, shown after the page's
 * script has run, and the dashboard started only once it is accepted.
 *
 * Not a `*.test.js` file, so `node --test` never runs it directly; it is
 * required by the suites that need it.
 */

const { DASHBOARD } = require("../dev/gallery-screenshots/page");
const {
  element,
  evaluateInPage,
  pageOf,
  wholeDashboard,
} = require("./_gallery-stand-in-page");

/** How tall the stand-in dashboard's body is, in pixels. */
const BODY_HEIGHT = 3000;

/**
 * The dashboard at one address of the copy.
 *
 * @param {object} of
 * @param {string} of.origin   The copy's origin.
 * @param {string|null} of.tokenId  The NFT id of the position the
 *   address is of, or null at the root.
 * @param {number} [of.openPositions]  How many positions the header
 *   counts once the dashboard has started.
 * @returns {{page: object, byId: object, bySelector: object,
 *   afterEvaluate: Function, accepted: () => boolean}} The page, what it
 *   holds, for a test to add to, and what Chrome calls after each
 *   expression it ran there.
 */
function dashboardPage({ origin, tokenId, openPositions = 2 }) {
  const overlayClasses = [DASHBOARD.hiddenClass];
  const words = element({ text: "" });
  const accept = element();
  const header = element({ text: "Positions" });
  const byId = {
    [DASHBOARD.disclosureOverlay]: element({ classes: overlayClasses }),
    [DASHBOARD.disclosureWords]: words,
    [DASHBOARD.disclosureAccept]: accept,
    [DASHBOARD.openPositionsLabel]: header,
  };
  const bySelector = { body: [element({ box: [0, 0, 1000, BODY_HEIGHT] })] };
  let scriptRan = false;
  accept.click = () => {
    accept.clicks += 1;
    overlayClasses.push(DASHBOARD.hiddenClass);
    header.textContent = `${openPositions} Open Positions`;
    if (tokenId !== null) Object.assign(byId, wholeDashboard({}, tokenId));
  };
  return {
    page: pageOf({ byId, bySelector, origin }),
    byId,
    bySelector,
    accepted: () => accept.clicks > 0,
    afterEvaluate: () => {
      if (scriptRan) return;
      scriptRan = true;
      words.textContent = "The Disclosure's words";
      overlayClasses.length = 0;
    },
  };
}

/**
 * A new tab, as the stand-in keeps one.
 *
 * @param {number} number  Its number, from 1.
 * @returns {object}
 */
function _tab(number) {
  return {
    targetId: `tab-${number}`,
    sessionId: `session-${number}`,
    width: null,
    height: null,
    beforeLoad: null,
    went: [],
    shown: null,
    mouse: [],
    clicks: [],
    pictures: [],
    closed: false,
  };
}

/**
 * What the stand-in answers each method with, given the call's
 * parameters and the tab the call is to.
 *
 * @param {object} chrome  The stand-in.
 * @param {(url: string, tab: object) => object} pageAt  What a tab shows
 *   at an address: `page`, and optionally `afterEvaluate` and `onClick`.
 * @returns {object} The handlers, by method.
 */
function _handlers(chrome, pageAt) {
  return {
    "Target.createTarget": () => {
      const tab = _tab(chrome.tabs.length + 1);
      chrome.tabs.push(tab);
      return { targetId: tab.targetId };
    },
    "Target.attachToTarget": ({ targetId }) => ({
      sessionId: chrome.tabs.find((tab) => tab.targetId === targetId).sessionId,
    }),
    "Target.closeTarget": ({ targetId }) => {
      chrome.tabs.find((tab) => tab.targetId === targetId).closed = true;
      return {};
    },
    "Page.enable": () => ({}),
    "Runtime.enable": () => ({}),
    "Emulation.setDeviceMetricsOverride": ({ width, height }, tab) => {
      Object.assign(tab, { width, height });
      return {};
    },
    "Page.addScriptToEvaluateOnNewDocument": ({ source }, tab) => {
      tab.beforeLoad = source;
      return {};
    },
    "Page.navigate": ({ url }, tab) => {
      tab.went.push(url);
      tab.shown = pageAt(url, tab);
      if (tab.beforeLoad !== null)
        evaluateInPage(tab.shown.page, tab.beforeLoad);
      return {};
    },
    "Runtime.evaluate": ({ expression }, tab) => {
      let value;
      try {
        value = evaluateInPage(tab.shown.page, expression);
      } catch (error) {
        const exception = { description: String(error) };
        return { exceptionDetails: { text: "Uncaught", exception } };
      }
      if (tab.shown.afterEvaluate !== undefined) tab.shown.afterEvaluate();
      return { result: { value } };
    },
    "Input.dispatchMouseEvent": ({ type, x, y }, tab) => {
      tab.mouse.push(type);
      if (type !== "mouseReleased") return {};
      tab.clicks.push([x, y]);
      if (tab.shown.onClick !== undefined) tab.shown.onClick(x, y);
      return {};
    },
    "Page.captureScreenshot": ({ clip }, tab) => {
      const picture = { of: tab.went.at(-1), clip: clip ?? null };
      tab.pictures.push(picture);
      return { data: Buffer.from(JSON.stringify(picture)).toString("base64") };
    },
  };
}

/**
 * A stand-in for a headless Chrome.
 *
 * @param {(url: string, tab: object) => object} pageAt  What a tab shows
 *   at an address.
 * @returns {object} With `WebSocket`, the class the tool connects with,
 *   `address`, where it connected, `tabs`, `calls`, the methods called
 *   in order, and `closed`.
 */
function standInChrome(pageAt) {
  const chrome = { tabs: [], calls: [], address: null, closed: false };
  const handlers = _handlers(chrome, pageAt);
  const answerTo = ({ id, method, params, sessionId }) => {
    const handler = handlers[method];
    if (handler === undefined)
      return { id, error: { message: `The stand-in has no ${method}.` } };
    const tab = chrome.tabs.find((one) => one.sessionId === sessionId);
    return { id, result: handler(params, tab) };
  };
  chrome.WebSocket = class {
    /** @param {string} address  Chrome's DevTools address. */
    constructor(address) {
      chrome.address = address;
      this._listeners = new Map();
      setImmediate(() => this._emit("open", {}));
    }

    /** Keep a listener, as a WebSocket does. */
    addEventListener(type, listener) {
      const kept = this._listeners.get(type) ?? [];
      this._listeners.set(type, [...kept, listener]);
    }

    /** Call each listener of one kind. */
    _emit(type, event) {
      for (const listener of this._listeners.get(type) ?? []) listener(event);
    }

    /** Take one call, and answer it at the event loop's next turn. */
    send(text) {
      const call = JSON.parse(text);
      chrome.calls.push(call.method);
      setImmediate(() => {
        if (chrome.closed) return;
        this._emit("message", { data: JSON.stringify(answerTo(call)) });
      });
    }

    /** Close the connection: no call is answered after. */
    close() {
      if (chrome.closed) return;
      chrome.closed = true;
      this._emit("close", {});
    }
  };
  return chrome;
}

module.exports = { BODY_HEIGHT, dashboardPage, standInChrome };

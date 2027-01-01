"use strict";

/**
 * @file test/helpers/dashboard-page.js
 * @description Opens the dashboard as a browser does, for a test of how the
 *   page starts: index.html's body, a url in the address bar, what the
 *   browser has saved, and the page's own entry point
 *   (src/client/web/js/dashboard-init.js), with the server's answers
 *   scripted. A caller registers jsdom (`global-jsdom/register`) before
 *   calling it.
 *
 *   The entry point runs once in a process, so a test file opens one page.
 */

const {
  answered,
  drawingStandIn,
  settled,
  showIndexHtml,
} = require("./pool-chart-page");
const { loadShippedDefaults } = require("../../src/lib/load-merged-defaults");

/** The wallet the scripted server holds, unless a test says otherwise. */
const WALLET = "0x1111111111111111111111111111111111111111";
const CONTRACT = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";

/**
 * The path of a position's url.
 * @param {string} tokenId
 * @param {string} [wallet]  `WALLET` unless given.
 * @returns {string}
 */
function positionPath(tokenId, wallet = WALLET) {
  return `/pulsechain/${wallet}/${CONTRACT}/${tokenId}`;
}

/**
 * One of that wallet's NFT positions, as the browser saves it and as a
 * scan answers with it.
 * @param {string} tokenId
 * @returns {object}
 */
function nftPosition(tokenId) {
  return {
    walletAddress: WALLET,
    positionType: "nft",
    contractAddress: CONTRACT,
    tokenId,
    token0: "0x" + "a".repeat(40),
    token1: "0x" + "b".repeat(40),
    token0Symbol: "AAA",
    token1Symbol: "BBB",
    fee: 2500,
    tickLower: -100,
    tickUpper: 100,
    liquidity: "1000",
    poolTick: 0,
  };
}

/** What the scripted server answers unless a test says otherwise. */
function usualAnswers() {
  return {
    "/api/csrf-token": { token: "a token", refreshIntervalMs: 300000 },
    "/api/chain": { chainId: "pulsechain", displayName: "PulseChain" },
    "/api/ui-defaults": loadShippedDefaults(
      "ui-defaults_non-layout_for-server-up-scenario.json",
    ),
    "/api/wallet/status": { loaded: true, locked: false, address: WALLET },
  };
}

/**
 * Put the scripted server and timers that end with the process in the
 * place of the browser's.
 *
 * @param {object} answers  Each url's answer, as `openDashboardPage` takes
 *   them.
 * @param {string[]} asked  Takes each url asked for, in order.
 * @returns {() => void}  Puts the browser's back.
 */
function standInForTheBrowser(answers, asked) {
  const swapped = { fetch: globalThis.fetch };
  /*-
   *  TEST-ONLY global swap: three, which the returned function puts back.
   *  The page asks the server through the browser's fetch, and takes no
   *  stand-in for it. It sets timers for as long as it is open, and takes
   *  no clock either: each is let go of here, so that the test's process
   *  ends, whatever the page has started.
   */
  globalThis.fetch = async (url) => {
    asked.push(url);
    const answer = answers[url];
    const body = typeof answer === "function" ? await answer() : answer;
    // As in a browser, where each answer arrives in a task of its own.
    await new Promise((resolve) => setImmediate(resolve));
    return answered(body ?? { ok: false });
  };
  for (const name of ["setTimeout", "setInterval"]) {
    swapped[name] = globalThis[name];
    globalThis[name] = (...args) => {
      const timer = swapped[name](...args);
      timer.unref?.();
      return timer;
    };
  }
  return () => Object.assign(globalThis, swapped);
}

/**
 * Open the dashboard at `path`, up to its Disclosure.
 *
 * @param {object} o
 * @param {string} o.path  The url's path.
 * @param {object} [o.saved]  What the browser has saved: each
 *   localStorage key's value, saved as JSON.
 * @param {object} [o.answers]  The server's answers that differ from
 *   `usualAnswers`, by url: a body, or a function giving one or a promise
 *   of one, for an answer a test holds back. A url with none is refused.
 * @returns {Promise<object>}  `asked`, each url asked for, in order;
 *   `navigated`, where the page sent the browser, each time; `el(id)`;
 *   `dialogsOpen()`, the ids of the dialogs on screen, without the
 *   Disclosure; `acceptDisclosure()`, which starts the page and lets what
 *   it asked be answered; and `close()`, which puts the browser's own back.
 */
async function openDashboardPage({ path, saved = {}, answers = {} }) {
  const asked = [];
  const navigated = [];
  const putBack = standInForTheBrowser(
    { ...usualAnswers(), ...answers },
    asked,
  );
  drawingStandIn();
  showIndexHtml();
  for (const [key, value] of Object.entries(saved))
    window.localStorage.setItem(key, JSON.stringify(value));
  window.history.pushState({}, "", path);
  const change =
    await import("../../src/client/web/js/dashboard-wallet-change.js");
  const restoreNavigate = change._setNavigateForTests((url) =>
    navigated.push(url),
  );
  await import("../../src/client/web/js/dashboard-init.js");
  await settled();
  const el = (id) => document.getElementById(id);
  return {
    asked,
    navigated,
    el,
    dialogsOpen: () =>
      [...document.querySelectorAll(".modal-overlay:not(.hidden)")].map(
        (o) => o.id,
      ),
    async acceptDisclosure() {
      el("disclaimerAccept").click();
      await settled();
    },
    close() {
      restoreNavigate();
      putBack();
    },
  };
}

module.exports = {
  CONTRACT,
  WALLET,
  nftPosition,
  openDashboardPage,
  positionPath,
  settled,
};

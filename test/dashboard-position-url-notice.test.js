"use strict";

/**
 * @file test/dashboard-position-url-notice.test.js
 * @description Which urls, in a browser that has no saved list of LP
 *   positions, stop the page's start with the dialog about initializing:
 *   `stopAtPositionUrlIfNothingSaved`
 *   (src/client/web/js/dashboard-position-url-notice.js). One that names a
 *   position in full does, whosever it is and however its addresses are
 *   written, unless the server says it holds no wallet. Any other url
 *   does not, and the server is asked nothing for it. A list since
 *   emptied, as a page that asks for another wallet leaves it, counts as
 *   none.
 *
 *   The page's start around it, as a browser runs it, is in
 *   test/dashboard-position-url-first-visit.test.js.
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { learnActiveChain } = require("./helpers/active-chain");
const {
  CONTRACT,
  WALLET,
  nftPosition,
  positionPath,
} = require("./helpers/dashboard-page");
const { answered, showIndexHtml } = require("./helpers/pool-chart-page");

const OTHER_WALLET = "0x2222222222222222222222222222222222222222";
const PATH = positionPath("100001");

let notice, store, savedFetch, asked, answerWalletStatus;

before(async () => {
  await learnActiveChain("pulsechain");
  store = await import("../src/client/web/js/dashboard-positions-store.js");
  notice =
    await import("../src/client/web/js/dashboard-position-url-notice.js");
  /*-
   *  TEST-ONLY global swap, put back in `after`: the page asks the server
   *  through the browser's fetch, and takes no stand-in for it.
   */
  savedFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(url);
    return answerWalletStatus();
  };
});

after(() => {
  globalThis.fetch = savedFetch;
});

beforeEach(() => {
  showIndexHtml();
  asked = [];
  answerWalletStatus = () => answered({ loaded: true, address: WALLET });
});

/** Open `url` and ask whether the page's start stops, as startup asks it. */
async function stopsAt(url) {
  window.history.pushState({}, "", url);
  const stops = await notice.stopAtPositionUrlIfNothingSaved();
  const dialog = document.getElementById("positionUrlModal");
  assert.equal(!dialog.classList.contains("hidden"), stops, "dialog shown");
  return stops;
}

const NAMES_A_POSITION = {
  "as the app writes it": PATH,
  "with its addresses in lower case": positionPath("100001").toLowerCase(),
  "with a slash at its end": PATH + "/",
  "with a query and a fragment": PATH + "?from=a-note#top",
  "of a wallet the server does not hold": positionPath("100001", OTHER_WALLET),
};

const NAMES_NONE = {
  "the start address": "/",
  "a wallet's url": `/pulsechain/${WALLET}`,
  "a position on another blockchain": PATH.replace(
    "/pulsechain/",
    "/pulsechain-testnet/",
  ),
  "a wallet address cut short": PATH.replace(WALLET, WALLET.slice(0, -1)),
  "a contract address cut short": PATH.replace(CONTRACT, CONTRACT.slice(0, -1)),
  "a token id that is no number": positionPath("100001a"),
  "a position's url with more after it": PATH + "/more",
};

describe("a url that names a position, with no positions saved", () => {
  for (const [what, url] of Object.entries(NAMES_A_POSITION))
    it(`shows the dialog: ${what}`, async () => {
      assert.equal(await stopsAt(url), true);
    });

  it("shows the dialog when the wallet's status goes unanswered", async () => {
    answerWalletStatus = () => Promise.reject(new Error("no connection"));
    assert.equal(await stopsAt(PATH), true);
  });

  it("shows the dialog when the wallet's status is answered with an error", async () => {
    answerWalletStatus = () => answered({ ok: false, error: "busy" }, 500);
    assert.equal(await stopsAt(PATH), true);
  });

  it("shows none when the server says it holds no wallet", async () => {
    answerWalletStatus = () => answered({ loaded: false, address: null });
    assert.equal(await stopsAt(PATH), false);
    assert.deepEqual(asked, ["/api/wallet/status"]);
  });

  it("shows the dialog when the saved list has been emptied", async () => {
    store.posStore.add(nftPosition("100001"));
    store._loadPosStore();
    assert.equal(await stopsAt(PATH), false, "the list holds a position");
    // One by one, as the page does (`clearAllPositionState`).
    store.posStore.remove(0);
    store._loadPosStore();
    assert.equal(await stopsAt(PATH), true, "the list is still saved, empty");
  });
});

describe("a url that names no position, with no positions saved", () => {
  for (const [what, url] of Object.entries(NAMES_NONE))
    it(`shows no dialog and asks nothing: ${what}`, async () => {
      assert.equal(await stopsAt(url), false);
      assert.deepEqual(asked, []);
    });
});

"use strict";

/**
 * @file test/dashboard-position-url-saved-list.test.js
 * @description A position's url opened in a browser that has the saved list
 *   of LP positions: the page shows the position the url names, whichever
 *   one was on screen last, and no dialog about initializing
 *   (src/client/web/js/dashboard-position-url-notice.js). Beside
 *   test/dashboard-position-url-first-visit.test.js, the same url with no
 *   list saved.
 */

require("global-jsdom/register");

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const {
  WALLET,
  nftPosition,
  openDashboardPage,
  positionPath,
} = require("./helpers/dashboard-page");

const PATH = positionPath("100001");

let page, store;

before(async () => {
  page = await openDashboardPage({
    path: PATH,
    saved: {
      "9mm_position_store_pulsechain": {
        entries: [nftPosition("100001"), nftPosition("100002")],
        activeIdx: 1,
      },
    },
    answers: {
      "/api/status": {
        global: { walletAddress: WALLET, managedPositions: [] },
        positions: {},
      },
    },
  });
  store = await import("../src/client/web/js/dashboard-positions-store.js");
  await page.acceptDisclosure();
});

after(() => page.close());

describe("a position's url opened in a browser with the saved positions", () => {
  it("puts the position the url names on screen, and shows no dialog", () => {
    assert.equal(store.posStore.getActive().tokenId, "100001");
    assert.deepEqual(page.dialogsOpen(), []);
  });

  it("keeps the url, and stays on the page", () => {
    assert.equal(window.location.pathname, PATH);
    assert.deepEqual(page.navigated, []);
  });
});

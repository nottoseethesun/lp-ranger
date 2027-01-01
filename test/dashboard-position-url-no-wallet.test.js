"use strict";

/**
 * @file test/dashboard-position-url-no-wallet.test.js
 * @description A position's url opened in a browser that has no saved list
 *   of LP positions, while LP Ranger holds no wallet, as after
 *   `npm run clean`. No scan is on its way, so there is nothing to wait
 *   for: Wallet Setup opens, with no dialog about initializing, and the
 *   url, which names a position nobody can show, leaves the address bar.
 *   Beside test/dashboard-position-url-first-visit.test.js, the same url
 *   with a wallet on the server.
 */

require("global-jsdom/register");

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { openDashboardPage, positionPath } = require("./helpers/dashboard-page");

let page;

before(async () => {
  page = await openDashboardPage({
    path: positionPath("100001"),
    answers: {
      "/api/wallet/status": { loaded: false, locked: false, address: null },
      "/api/status": {
        global: { walletAddress: null, managedPositions: [] },
        positions: {},
      },
    },
  });
  await page.acceptDisclosure();
});

after(() => page.close());

describe("a position's url opened while LP Ranger holds no wallet", () => {
  it("opens Wallet Setup, and no other dialog", () => {
    assert.deepEqual(page.dialogsOpen(), ["walletModal"]);
  });

  it("takes the url out of the address bar, without leaving the page", () => {
    assert.equal(window.location.pathname, "/");
    assert.deepEqual(page.navigated, []);
  });
});

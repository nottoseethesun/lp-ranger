"use strict";

/**
 * @file test/dashboard-first-scan-sync-badge.test.js
 * @description The sync badge in a browser that has no saved list of LP
 *   positions, while LP Ranger has scanned the wallet before, as for
 *   another browser. The server's scan status is then "ready" from the
 *   start, though this page has yet to learn which wallet the server
 *   holds, and then to get the answer to its own scan. The badge reads
 *   Synced in neither time, and only once this browser holds the list.
 *
 *   The dialog a position's url opens in such a browser rests on this: it
 *   says to wait for Synced and then to open the url again
 *   (src/client/web/js/dashboard-position-url-notice.js), and the url's
 *   position is looked up in the saved list.
 */

require("global-jsdom/register");

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const {
  CONTRACT,
  WALLET,
  nftPosition,
  openDashboardPage,
  settled,
} = require("./helpers/dashboard-page");

const SAVED_LIST = "9mm_position_store_pulsechain";

/** The bot manages the wallet's one position, and has synced it. */
const STATUS = {
  global: {
    walletAddress: WALLET,
    walletUnlocked: true,
    positionScan: { status: "ready", progress: null },
    managedPositions: [{ tokenId: "100001", status: "running" }],
  },
  positions: {
    [`pulsechain-${WALLET}-${CONTRACT}-100001`]: {
      status: "running",
      running: true,
      rebalanceScanComplete: true,
      lifetimeScanComplete: true,
    },
  },
};

/** An answer the test gives when it is ready to: `{promise, give}`. */
function heldBack() {
  const held = {};
  held.promise = new Promise((resolve) => {
    held.give = resolve;
  });
  return held;
}

const whichWallet = heldBack();
const scan = heldBack();
let page, poll;

before(async () => {
  page = await openDashboardPage({
    path: "/",
    answers: {
      "/api/status": STATUS,
      "/api/wallet/status": () => whichWallet.promise,
      "/api/positions/scan": () => scan.promise,
    },
  });
  poll = await import("../src/client/web/js/dashboard-data-poll.js");
  await page.acceptDisclosure();
});

after(() => page.close());

const badge = () => page.el("syncBadge").textContent;
const savedList = () => window.localStorage.getItem(SAVED_LIST);

describe("the sync badge in a browser with no saved positions", () => {
  it("does not read Synced while the page has yet to learn the wallet", () => {
    assert.ok(page.asked.includes("/api/status"), "a poll is answered");
    assert.equal(page.asked.includes("/api/positions/scan"), false);
    assert.notEqual(badge(), "Synced");
  });

  it("reads Syncing while the page's own scan is out", async () => {
    whichWallet.give({ loaded: true, locked: false, address: WALLET });
    await settled();
    assert.ok(page.asked.includes("/api/positions/scan"), "the scan is out");
    await poll.pollNow();
    assert.equal(badge(), "Syncing…");
    assert.equal(savedList(), null);
  });

  it("reads Synced once the answer is in and the list is saved", async () => {
    scan.give({
      ok: true,
      positionManagerAddress: CONTRACT,
      nftPositions: [nftPosition("100001")],
    });
    await settled();
    assert.equal(badge(), "Synced");
    assert.match(savedList(), /"tokenId":"100001"/);
  });
});

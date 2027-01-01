"use strict";

/**
 * @file test/dashboard-position-url-first-visit.test.js
 * @description A position's url opened in a browser that has no saved list
 *   of LP positions, while LP Ranger holds a wallet
 *   (src/client/web/js/dashboard-position-url-notice.js). The page shows
 *   one dialog and starts nothing beneath it: LP Ranger first needs to
 *   initialize itself, so wait until the badge reads Synced and open the
 *   url again. Each way out of the dialog, OK, Close and Escape, loads the
 *   dashboard at its start address.
 *
 *   The same url in a browser that has the saved list, and with no wallet
 *   on the server, each have a file of their own, since a file opens one
 *   page: test/dashboard-position-url-saved-list.test.js and
 *   test/dashboard-position-url-no-wallet.test.js. Which urls name a
 *   position is in test/dashboard-position-url-notice.test.js.
 */

require("global-jsdom/register");

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const {
  WALLET,
  openDashboardPage,
  positionPath,
} = require("./helpers/dashboard-page");

const PATH = positionPath("100001");

let page;

before(async () => {
  page = await openDashboardPage({
    path: PATH,
    answers: {
      "/api/wallet/status": { loaded: true, locked: true, address: WALLET },
    },
  });
});

after(() => page.close());

describe("a position's url opened in a browser with no saved positions", () => {
  it("shows the Disclosure first, and no dialog with it", () => {
    const disclosure = page.el("disclaimerOverlay");
    assert.equal(disclosure.classList.contains("hidden"), false);
    assert.deepEqual(page.dialogsOpen(), []);
  });

  it("then shows the one dialog, the position's url still in the address bar", async () => {
    await page.acceptDisclosure();
    assert.deepEqual(page.dialogsOpen(), ["positionUrlModal"]);
    assert.equal(window.location.pathname, PATH);
  });

  it("says what to wait for, and last of all where the page reloads", () => {
    const text = page
      .el("positionUrlModal")
      .querySelector('[class*="confirm-body"]')
      .textContent.replace(/\s+/g, " ")
      .trim();
    assert.match(text, /position's url, such as the current one/);
    assert.match(text, /needs to initialize itself/);
    assert.match(text, /“Syncing” badge at top right reads “Synced”/);
    // Where this page came from, whatever its host and port are.
    const last = `reloads the page at ${window.location.host}.`;
    assert.ok(text.endsWith(last), text);
  });

  it("starts nothing beneath the dialog: no poll, no scan", () => {
    assert.ok(page.asked.includes("/api/wallet/status"));
    assert.deepEqual(
      page.asked.filter((url) => url === "/api/status" || /scan/.test(url)),
      [],
    );
  });

  it("loads the start address on OK, on Close and on Escape, and not before", () => {
    assert.deepEqual(page.navigated, []);
    page.el("positionUrlOk").click();
    assert.deepEqual(page.navigated, ["/"]);
    page.el("positionUrlClose").click();
    assert.deepEqual(page.navigated, ["/", "/"]);
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.deepEqual(page.navigated, ["/", "/", "/"]);
  });
});

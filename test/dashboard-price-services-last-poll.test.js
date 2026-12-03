"use strict";

/**
 * @file test/dashboard-price-services-last-poll.test.js
 * @description The Price Services dialog, opened while the server cannot
 *   be asked for its settings, shows the order and the switches of the
 *   last status answer the page polled.
 *
 *   The dialog asks the server for the settings as it opens
 *   (`_serverGlobal`, src/client/web/js/dashboard-price-services.js).
 *   When that request fails it falls back to the page's own copy of the
 *   last status answer. The poll keeps that copy flattened, with the
 *   global settings at its top level (`flattenV2Status`,
 *   src/client/web/js/dashboard-data-cache.js), so the copy itself holds
 *   the rankings and the switches. Read at a `global` key it does not
 *   have, the fallback gave nothing, and the dialog opened with no
 *   drop-down at all.
 *
 *   Driven through the page's own poll on the whole page from
 *   src/client/web/index.html, in a process of its own, so the copy is
 *   the one a real poll leaves.
 */

require("global-jsdom/register");

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { learnActiveChain } = require("./helpers/active-chain");
const { learnUiSettings } = require("./helpers/ui-settings");
const { indexHtmlDocument } = require("./helpers/index-html");
const {
  CURRENT,
  PAST,
  SHIPPED,
  el,
  shown,
} = require("./helpers/price-services-dialog");

/** The settings the server holds, neither ranking the shipped one. */
const POLLED = Object.freeze({
  [CURRENT]: ["dexscreener", "dextools"],
  [PAST]: ["moralis", "defillama", "coingecko"],
  moralisEnabled: false,
});

/** An answer as the dashboard reads one, its body `body`. */
const answer = (body) => ({
  ok: true,
  status: 200,
  json: async () => body,
  clone() {
    return this;
  },
});

let statusDown = false;
let realFetch;
let poll;
let mod;

before(async () => {
  /*-
   *  TEST-ONLY global swap, put back in `after`: the dashboard asks the
   *  server through the browser's fetch. The server here holds no
   *  wallet, answers the status poll with its settings until
   *  `statusDown` is set, and says a Moralis key is stored and switched
   *  off.
   */
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url === "/api/status") {
      if (statusDown) throw new Error("connection refused");
      return answer({
        global: {
          walletAddress: null,
          walletJustChanged: null,
          importingWallet: false,
          walletUnlocked: false,
          clearWalletRefusal: null,
          managedPositions: [],
          ...POLLED,
        },
        positions: {},
      });
    }
    if (url === "/api/api-keys/status")
      return answer({
        coingecko: "none",
        dextools: "none",
        moralis: "disabled",
      });
    return answer({ ok: false });
  };
  await learnActiveChain("pulsechain", "PulseChain");
  await learnUiSettings();
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...[...page.body.childNodes].map((n) => document.importNode(n, true)),
  );
  await import("../src/client/web/js/dashboard-data.js");
  poll = await import("../src/client/web/js/dashboard-data-poll.js");
  mod = await import("../src/client/web/js/dashboard-price-services.js");
});

after(() => {
  globalThis.fetch = realFetch;
});

/** Let every request under way be answered and shown. */
async function settled() {
  for (let i = 0; i < 20; i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("the Price Services dialog, opened while the server cannot be asked for its settings", () => {
  it("shows nothing before any status answer has been polled", async () => {
    statusDown = true;
    await mod.refreshPriceServicesDialog();
    assert.deepEqual(shown(PAST), []);
    assert.deepEqual(shown(CURRENT), []);
  });

  it("shows the order and the switches of the last status answer polled", async () => {
    assert.notDeepEqual(POLLED[PAST], SHIPPED[PAST], "not the shipped order");
    statusDown = false;
    poll.pollNow();
    await settled();
    statusDown = true;
    await mod.refreshPriceServicesDialog();
    assert.deepEqual(shown(PAST), POLLED[PAST]);
    assert.deepEqual(shown(CURRENT), POLLED[CURRENT]);
    const box = el("moralisEnabledToggle");
    assert.equal(box.disabled, false, "the key is stored");
    assert.equal(box.checked, false, "and switched off, as the poll said");
  });
});

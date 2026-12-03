"use strict";

/**
 * @file test/dashboard-price-services.test.js
 * @description The Price Services dialog
 *   (src/client/web/js/dashboard-price-services.js): the two rankings of
 *   the price services, and the dialog's place on the page. Its api keys,
 *   their switches and the menu item's dot are in
 *   test/dashboard-price-service-keys.test.js.
 *
 *   The dialog is the real one, cloned from src/client/web/index.html, so
 *   a control the script looks up by an id the page does not have fails
 *   here. The page holds no service and no order: the drop-downs are
 *   built from the order the server sends. The server is a stand-in each
 *   case sets, which records every request made of it
 *   (test/helpers/price-services-dialog.js).
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { indexHtmlDocument } = require("./helpers/index-html");
const {
  RANKINGS,
  SERVICE_NAMES,
} = require("../src/lib/price-service-rankings");
const {
  CURRENT,
  PAST,
  SHIPPED,
  standInServer,
  serve,
  mountPage,
  el,
  shown,
  choose,
  logged,
} = require("./helpers/price-services-dialog");

let mod;
let realFetch;
let server;

before(async () => {
  mod = await import("../src/client/web/js/dashboard-price-services.js");
});

beforeEach(() => {
  mountPage();
  server = standInServer();
  /*-
   *  TEST-ONLY global swap: the dialog asks the server with the global
   *  `fetch` and offers no seam for it. Restored pristine in `afterEach`.
   */
  realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => serve(server, url, options);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the page itself", () => {
  it("holds no ranking, no order and no drop-down before the server answers", () => {
    assert.equal(document.querySelectorAll("select").length, 0);
    assert.equal(el(`${CURRENT}Places`).children.length, 0);
    assert.equal(el(`${PAST}Places`).children.length, 0);
    assert.equal(el("priceServicesDot").title, "");
  });

  it("has a field and a switch for each key, each field naming its service", () => {
    const fields = [...document.querySelectorAll(".priceServiceKeyInput")];
    assert.deepEqual(fields.map((f) => f.dataset.service).sort(), [
      "coingecko",
      "dextools",
      "moralis",
    ]);
    for (const field of fields) {
      const { service } = field.dataset;
      assert.equal(field.id, `${service}KeyInput`);
      assert.notEqual(el(`${service}EnabledToggle`), null, service);
      assert.notEqual(el(`${service}EnabledRow`), null, service);
    }
  });

  it("keeps each switch disabled until the server says its key exists", () => {
    for (const field of document.querySelectorAll(".priceServiceKeyInput")) {
      const box = el(`${field.dataset.service}EnabledToggle`);
      assert.equal(box.disabled, true, field.dataset.service);
      assert.equal(box.checked, false, field.dataset.service);
    }
  });
});

describe("the two rankings", () => {
  it("show one drop-down for each place, in the order the server sends", async () => {
    await mod.refreshPriceServicesDialog();
    assert.deepEqual(shown(CURRENT), SHIPPED[CURRENT]);
    assert.deepEqual(shown(PAST), SHIPPED[PAST]);
  });

  it("offer in each drop-down every service of the ranking, by its name, and no other", async () => {
    await mod.refreshPriceServicesDialog();
    for (const setting of [CURRENT, PAST])
      for (const select of el(`${setting}Places`).querySelectorAll("select")) {
        const options = [...select.options];
        assert.deepEqual(
          options.map((o) => o.value).sort(),
          [...RANKINGS[setting]].sort(),
        );
        for (const option of options)
          assert.equal(option.textContent, SERVICE_NAMES[option.value]);
      }
  });

  it("number the places from one", async () => {
    await mod.refreshPriceServicesDialog();
    assert.deepEqual(
      [...el(`${PAST}Places`).querySelectorAll("label")].map(
        (row) => row.textContent.trim().split(/\s+/)[0],
      ),
      ["1", "2", "3"],
    );
  });

  it("show an order the operator saved, not the shipped one", async () => {
    server.global[PAST] = ["moralis", "coingecko", "defillama"];
    await mod.refreshPriceServicesDialog();
    assert.deepEqual(shown(PAST), ["moralis", "coingecko", "defillama"]);
  });

  it("are shown before the keys' states are in, each key's switch held until then", async () => {
    /*-
     *  The keys' states wait on each service in use answering about its
     *  key, which can take long when a service is failing. The order
     *  waits for none of that: a failing service is when an operator
     *  comes to change it.
     */
    server.states.moralis = "valid";
    let letTheStatesAnswer;
    server.statesWaitFor = new Promise((resolve) => {
      letTheStatesAnswer = resolve;
    });
    const filling = mod.refreshPriceServicesDialog();
    for (let i = 0; i < 20 && server.statusAsked === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(server.statusAsked, 1, "the keys are being asked about");
    assert.deepEqual(shown(PAST), SHIPPED[PAST]);
    assert.deepEqual(shown(CURRENT), SHIPPED[CURRENT]);
    assert.equal(el("moralisEnabledToggle").disabled, true, "held meanwhile");
    letTheStatesAnswer();
    await filling;
    assert.equal(el("moralisEnabledToggle").disabled, false);
  });

  it("swap two services when one already placed is chosen, so each is named once", async () => {
    await mod.refreshPriceServicesDialog();
    choose(PAST, 0, "moralis");
    assert.deepEqual(shown(PAST), ["moralis", "defillama", "coingecko"]);
    choose(PAST, 1, "coingecko");
    assert.deepEqual(shown(PAST), ["moralis", "coingecko", "defillama"]);
    choose(CURRENT, 0, "dexscreener");
    assert.deepEqual(shown(CURRENT), ["dexscreener", "dextools"]);
  });

  it("write nothing when a drop-down changes: only Save does", async () => {
    await mod.refreshPriceServicesDialog();
    choose(PAST, 0, "moralis");
    assert.deepEqual(server.configPosts, []);
  });

  it("are saved by Save, each changed ranking whole, and said in the Activity Log", async () => {
    await mod.refreshPriceServicesDialog();
    choose(PAST, 0, "moralis");
    assert.equal(await mod.savePriceServices(), true);
    assert.deepEqual(server.configPosts, [
      { [PAST]: ["moralis", "defillama", "coingecko"] },
    ]);
    assert.deepEqual(logged(), [
      [
        "Price Service Order Saved",
        "Current and historical services: Moralis, then DefiLlama, then CoinGecko",
      ],
    ]);
  });

  it("are not saved again by a second Save with nothing changed", async () => {
    await mod.refreshPriceServicesDialog();
    choose(CURRENT, 0, "dexscreener");
    await mod.savePriceServices();
    assert.equal(await mod.savePriceServices(), true);
    assert.equal(server.configPosts.length, 1);
  });

  it("go back to what the server holds when the server refuses the save", async () => {
    await mod.refreshPriceServicesDialog();
    choose(PAST, 0, "moralis");
    server.configAnswer = { ok: false, error: "the ranking was refused" };
    assert.equal(await mod.savePriceServices(), false, "the dialog stays open");
    assert.deepEqual(shown(PAST), SHIPPED[PAST]);
    assert.deepEqual(logged().at(-1), [
      "Save Failed",
      "the ranking was refused",
    ]);
  });
});

describe("the menu item and the dialog's buttons", () => {
  let dialogs;

  before(async () => {
    dialogs =
      await import("../src/client/web/js/dashboard-settings-dialogs.js");
  });

  it("are on the page under the ids the scripts look them up by", () => {
    const page = indexHtmlDocument();
    for (const id of [
      "priceServicesBtn",
      "priceServicesDot",
      "priceServicesModal",
      "priceServicesCloseBtn",
      "priceServicesSaveBtn",
    ])
      assert.notEqual(page.getElementById(id), null, id);
    const help = page.querySelector('[data-param-help="priceServices"]');
    assert.notEqual(help, null, "the circle-i names the dialog's own help");
    assert.equal(help.closest(".modal-overlay").id, "priceServicesModal");
  });

  it("open the dialog filled from the server, and close it", async () => {
    dialogs.bindSettingsDialogEvents();
    const modal = el("priceServicesModal");
    assert.ok(modal.classList.contains("hidden"), "closed as the page loads");
    el("priceServicesBtn").click();
    assert.ok(!modal.classList.contains("hidden"), "the menu item opens it");
    // The dialog is filled once the server has answered.
    for (let i = 0; i < 20 && shown(PAST).length === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(shown(PAST), SHIPPED[PAST]);
    el("priceServicesCloseBtn").click();
    assert.ok(modal.classList.contains("hidden"), "Close closes it");
  });
});

describe("the dialog when it is not on the page", () => {
  it("is filled and saved without an error", async () => {
    document.body.replaceChildren();
    await assert.doesNotReject(() => mod.refreshPriceServicesDialog());
    await assert.doesNotReject(() => mod.savePriceServices());
    await assert.doesNotReject(() => mod.checkPriceServiceKeyStatus());
  });
});

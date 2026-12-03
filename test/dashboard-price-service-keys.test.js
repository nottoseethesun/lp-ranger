"use strict";

/**
 * @file test/dashboard-price-service-keys.test.js
 * @description The api keys in the Price Services dialog
 *   (src/client/web/js/dashboard-price-services.js): each key's switch,
 *   a key typed and saved, the dot beside the menu item, and the check
 *   after an unlock. The dialog's two rankings are in
 *   test/dashboard-price-services.test.js, and the dialog as the first
 *   set-up runs it, with the page's own buttons, in
 *   test/dashboard-price-services-setup.test.js.
 *
 *   Three services take a key: DexTools, CoinGecko and Moralis. Each key
 *   has a field and a "Use … Key" switch, which stops the key's use
 *   without deleting it. Nothing is written before Save.
 *
 *   The dialog is the real one, cloned from src/client/web/index.html,
 *   and the server is a stand-in each case sets
 *   (test/helpers/price-services-dialog.js).
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { SERVICE_NAMES } = require("../src/lib/price-service-rankings");
const {
  CURRENT,
  standInServer,
  serve,
  mountPage,
  el,
  choose,
  logged,
} = require("./helpers/price-services-dialog");

let mod;
let realFetch;
let server;

/** Answer a request as this case's stand-in server does. */
const answer = (url, options) => serve(server, url, options);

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
  globalThis.fetch = answer;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("each key's switch", () => {
  it("is disabled, and off, for a service with no key", async () => {
    await mod.refreshPriceServicesDialog();
    for (const service of Object.keys(server.states)) {
      const box = el(`${service}EnabledToggle`);
      assert.equal(box.disabled, true, service);
      assert.equal(box.checked, false, service);
      assert.ok(el(`${service}EnabledRow`).classList.contains("disabled"));
      assert.equal(box.title, `Add a ${SERVICE_NAMES[service]} API key first`);
    }
  });

  it("is usable, and on, once a key exists that nobody has switched", async () => {
    server.states = {
      coingecko: "valid",
      dextools: "quota",
      moralis: "locked",
    };
    await mod.refreshPriceServicesDialog();
    for (const service of Object.keys(server.states)) {
      const box = el(`${service}EnabledToggle`);
      assert.equal(box.disabled, false, service);
      assert.equal(box.checked, true, service);
      assert.ok(!el(`${service}EnabledRow`).classList.contains("disabled"));
    }
  });

  it("stays usable for a key that is switched off, and shows it off", async () => {
    server.states.dextools = "disabled";
    server.global.dextoolsEnabled = false;
    await mod.refreshPriceServicesDialog();
    assert.equal(el("dextoolsEnabledToggle").disabled, false);
    assert.equal(el("dextoolsEnabledToggle").checked, false);
  });

  it("is held while the keys are asked about again, so a flip is not put back by the answer", async () => {
    server.states.moralis = "valid";
    await mod.refreshPriceServicesDialog();
    const box = el("moralisEnabledToggle");
    assert.equal(box.disabled, false, "live after the first fill");
    let letTheStatesAnswer;
    server.statesWaitFor = new Promise((resolve) => {
      letTheStatesAnswer = resolve;
    });
    const filling = mod.refreshPriceServicesDialog();
    assert.equal(box.disabled, true, "held at once, before any answer");
    letTheStatesAnswer();
    await filling;
    assert.equal(box.disabled, false, "live again once the answer is in");
    assert.equal(box.checked, true);
  });

  it("writes nothing when it is flipped: only Save does", async () => {
    server.states.moralis = "valid";
    await mod.refreshPriceServicesDialog();
    const box = el("moralisEnabledToggle");
    box.checked = false;
    box.dispatchEvent(new window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(server.configPosts, []);
  });

  it("is saved by Save when it was flipped, under the service's own setting", async () => {
    server.states = { coingecko: "valid", dextools: "valid", moralis: "valid" };
    await mod.refreshPriceServicesDialog();
    el("dextoolsEnabledToggle").checked = false;
    assert.equal(await mod.savePriceServices(), true);
    assert.deepEqual(server.configPosts, [{ dextoolsEnabled: false }]);
    assert.deepEqual(logged(), [
      [
        "DexTools Key Off",
        "Price lookups will not use your DexTools key. The key is kept.",
      ],
    ]);
  });

  it("is saved on again the same way, and said so", async () => {
    server.states.moralis = "disabled";
    server.global.moralisEnabled = false;
    await mod.refreshPriceServicesDialog();
    el("moralisEnabledToggle").checked = true;
    await mod.savePriceServices();
    assert.deepEqual(server.configPosts, [{ moralisEnabled: true }]);
    assert.deepEqual(logged(), [
      ["Moralis Key On", "Price lookups will use your Moralis key."],
    ]);
  });

  it("records nothing for a service with no key, however Save is used", async () => {
    await mod.refreshPriceServicesDialog();
    assert.equal(await mod.savePriceServices(), true);
    assert.deepEqual(server.configPosts, []);
  });

  it("goes with a changed ranking in one request", async () => {
    server.states.coingecko = "valid";
    await mod.refreshPriceServicesDialog();
    choose(CURRENT, 0, "dexscreener");
    el("coingeckoEnabledToggle").checked = false;
    await mod.savePriceServices();
    assert.deepEqual(server.configPosts, [
      { [CURRENT]: ["dexscreener", "dextools"], coingeckoEnabled: false },
    ]);
  });
});

describe("a key typed into the dialog", () => {
  it("is saved by Save for its own service, and its field is emptied", async () => {
    await mod.refreshPriceServicesDialog();
    el("dextoolsKeyInput").value = "  a-dextools-key  ";
    server.keySaves.dextools = { ok: true, plan: "standard" };
    assert.equal(await mod.savePriceServices(), true);
    assert.deepEqual(server.keyPosts, [
      { service: "dextools", key: "a-dextools-key" },
    ]);
    assert.equal(el("dextoolsKeyInput").value, "");
    assert.deepEqual(logged(), [
      ["API Key Saved", "DexTools key encrypted & saved, on the standard plan"],
      ["DexTools Key Valid", "API key verified — working"],
    ]);
  });

  it("makes its switch usable at once, without the dialog being opened again", async () => {
    await mod.refreshPriceServicesDialog();
    assert.equal(el("coingeckoEnabledToggle").disabled, true);
    el("coingeckoKeyInput").value = "a-coingecko-key";
    server.keySaves.coingecko = { ok: true, keyType: "demo" };
    await mod.savePriceServices();
    assert.equal(el("coingeckoEnabledToggle").disabled, false);
    assert.equal(el("coingeckoEnabledToggle").checked, true);
    assert.deepEqual(logged()[0], [
      "API Key Saved",
      "CoinGecko key encrypted & saved, as a Demo key",
    ]);
  });

  it("saves every key typed, each to its own service", async () => {
    await mod.refreshPriceServicesDialog();
    el("coingeckoKeyInput").value = "a-coingecko-key";
    el("moralisKeyInput").value = "a-moralis-key";
    await mod.savePriceServices();
    assert.deepEqual(server.keyPosts.map((p) => [p.service, p.key]).sort(), [
      ["coingecko", "a-coingecko-key"],
      ["moralis", "a-moralis-key"],
    ]);
  });

  it("stays in its field, and the dialog open, when the server refuses it", async () => {
    await mod.refreshPriceServicesDialog();
    el("dextoolsKeyInput").value = "a-bad-key";
    server.keySaves.dextools = { ok: false, error: "DexTools refused the key" };
    assert.equal(await mod.savePriceServices(), false);
    assert.equal(el("dextoolsKeyInput").value, "a-bad-key");
    assert.deepEqual(logged(), [
      ["DexTools Key Not Saved", "DexTools refused the key"],
    ]);
  });

  it("is saved though the server could not be asked about the keys before", async () => {
    /*-
     *  The dialog was opened while the status request failed, so it
     *  knows no key's state. A key typed all the same is still sent.
     */
    globalThis.fetch = async (url, options) => {
      if (
        String(url) === "/api/api-keys/status" &&
        server.keyPosts.length === 0
      )
        throw new Error("network down");
      return answer(url, options);
    };
    await mod.refreshPriceServicesDialog();
    el("moralisKeyInput").value = "a-moralis-key";
    assert.equal(await mod.savePriceServices(), true);
    assert.deepEqual(server.keyPosts, [
      { service: "moralis", key: "a-moralis-key" },
    ]);
  });

  it("says what its service makes of it: out of calls, or refused", async () => {
    for (const [state, title] of [
      ["quota", "Moralis Key Out of Calls"],
      ["invalid", "Moralis Key Invalid"],
    ]) {
      mountPage();
      server = standInServer();
      await mod.refreshPriceServicesDialog();
      el("moralisKeyInput").value = "a-moralis-key";
      globalThis.fetch = async (url, options) => {
        const res = await answer(url, options);
        if (String(url) === "/api/api-keys") server.states.moralis = state;
        return res;
      };
      assert.equal(await mod.savePriceServices(), true, "saved all the same");
      assert.equal(logged().at(-1)[0], title);
    }
  });

  it("is not asked about again by a Save that wrote nothing", async () => {
    server.states.moralis = "valid";
    await mod.refreshPriceServicesDialog();
    const asked = server.statusAsked;
    assert.equal(await mod.savePriceServices(), true);
    assert.equal(server.statusAsked, asked);
  });
});

describe("the dot beside Price Services", () => {
  const DOT = {
    valid: "9mm-pos-mgr-api-dot--valid",
    quota: "9mm-pos-mgr-api-dot--quota",
    invalid: "9mm-pos-mgr-api-dot--invalid",
  };

  /** The colour classes the dot has. */
  const colours = () =>
    Object.keys(DOT).filter((c) =>
      el("priceServicesDot").classList.contains(DOT[c]),
    );

  it("is red when a key in use is refused, whatever the others are", async () => {
    server.states = {
      coingecko: "valid",
      dextools: "invalid",
      moralis: "quota",
    };
    await mod.checkPriceServiceKeyStatus();
    assert.deepEqual(colours(), ["invalid"]);
  });

  it("is orange when a key is out of calls and none is refused", async () => {
    server.states = { coingecko: "valid", dextools: "quota", moralis: "none" };
    await mod.checkPriceServiceKeyStatus();
    assert.deepEqual(colours(), ["quota"]);
  });

  it("is green when every key in use is valid", async () => {
    server.states = {
      coingecko: "valid",
      dextools: "disabled",
      moralis: "none",
    };
    await mod.checkPriceServiceKeyStatus();
    assert.deepEqual(colours(), ["valid"]);
  });

  it("has no colour when no key is in use: none stored, locked, or switched off", async () => {
    server.states = {
      coingecko: "none",
      dextools: "locked",
      moralis: "disabled",
    };
    await mod.checkPriceServiceKeyStatus();
    assert.deepEqual(colours(), []);
  });

  it("says each key's state by its service's name, a stored key never as no key", async () => {
    server.states = {
      coingecko: "locked",
      dextools: "disabled",
      moralis: "unsupported",
    };
    await mod.checkPriceServiceKeyStatus();
    assert.equal(
      el("priceServicesDot").title,
      "CoinGecko: key stored, wallet locked\n" +
        "DexTools: key stored, switched off\n" +
        "Moralis: key stored, not used on this chain",
    );
    for (const service of Object.keys(server.states))
      assert.equal(
        el(`${service}KeyInput`).placeholder,
        "Paste replacement key",
        service,
      );
  });

  it("says no key only for a service the server says has none stored", async () => {
    await mod.checkPriceServiceKeyStatus();
    assert.equal(
      el("priceServicesDot").title,
      "CoinGecko: no key\nDexTools: no key\nMoralis: no key",
    );
    assert.equal(el("moralisKeyInput").placeholder, "Paste key here");
  });

  it("is left as it is when the server cannot be asked, or answers no states", async () => {
    server.states = { coingecko: "valid", dextools: "none", moralis: "none" };
    await mod.checkPriceServiceKeyStatus();
    globalThis.fetch = async () => {
      throw new Error("network down");
    };
    assert.deepEqual(await mod.checkPriceServiceKeyStatus(), {});
    assert.deepEqual(colours(), ["valid"]);
    globalThis.fetch = async () => ({ json: async () => ({ error: "nope" }) });
    assert.deepEqual(await mod.checkPriceServiceKeyStatus(), {});
    assert.deepEqual(colours(), ["valid"], "not painted as no key stored");
    assert.match(el("priceServicesDot").title, /^CoinGecko: key in use/);
  });
});

describe("the keys after an unlock", () => {
  it("are checked, and each one its service refuses is said in the Activity Log", async () => {
    server.states = {
      coingecko: "invalid",
      dextools: "valid",
      moralis: "invalid",
    };
    await mod.validateKeysAfterUnlock();
    assert.deepEqual(
      logged().map(([title]) => title),
      ["CoinGecko Key Invalid", "Moralis Key Invalid"],
    );
  });

  it("say nothing when none is refused", async () => {
    server.states = { coingecko: "valid", dextools: "quota", moralis: "none" };
    await mod.validateKeysAfterUnlock();
    assert.deepEqual(logged(), []);
  });
});

describe("a key whose service could not be asked about it", () => {
  it("is said to be stored and not checked, and gives the dot no colour", async () => {
    server.states = {
      coingecko: "unanswered",
      dextools: "none",
      moralis: "none",
    };
    await mod.checkPriceServiceKeyStatus();
    const dot = el("priceServicesDot");
    assert.equal(
      dot.title,
      "CoinGecko: key stored, its service could not be asked just now\n" +
        "DexTools: no key\nMoralis: no key",
    );
    assert.equal(
      [...dot.classList].some((c) => c.includes("api-dot--")),
      false,
      "neither valid nor refused",
    );
    assert.equal(el("coingeckoKeyInput").placeholder, "Paste replacement key");
  });

  it("keeps its switch usable, since the key exists", async () => {
    server.states.moralis = "unanswered";
    await mod.refreshPriceServicesDialog();
    assert.equal(el("moralisEnabledToggle").disabled, false);
    assert.equal(el("moralisEnabledToggle").checked, true);
  });

  it("is said to be saved and not checked, when the service cannot be asked after the save", async () => {
    await mod.refreshPriceServicesDialog();
    el("moralisKeyInput").value = "a-moralis-key";
    globalThis.fetch = async (url, options) => {
      const res = await answer(url, options);
      if (String(url) === "/api/api-keys") server.states.moralis = "unanswered";
      return res;
    };
    assert.equal(await mod.savePriceServices(), true, "saved all the same");
    assert.deepEqual(logged().at(-1), [
      "Moralis Key Not Checked",
      "Saved, but Moralis could not be asked about the key just now",
    ]);
  });

  it("is not said to be refused after an unlock", async () => {
    server.states = {
      coingecko: "unanswered",
      dextools: "unanswered",
      moralis: "unanswered",
    };
    await mod.validateKeysAfterUnlock();
    assert.deepEqual(logged(), []);
  });
});

describe("the dialog's Save, while a save is under way", () => {
  it("is disabled until the save has settled, and usable again after", async () => {
    await mod.refreshPriceServicesDialog();
    el("dextoolsKeyInput").value = "a-dextools-key";
    let letTheSaveAnswer;
    const held = new Promise((resolve) => {
      letTheSaveAnswer = resolve;
    });
    globalThis.fetch = async (url, options) => {
      if (String(url) === "/api/api-keys") await held;
      return answer(url, options);
    };
    const button = el("priceServicesSaveBtn");
    const saving = mod.savePriceServices();
    assert.equal(button.disabled, true, "at once, before any answer");
    letTheSaveAnswer();
    assert.equal(await saving, true);
    assert.equal(button.disabled, false);
  });

  it("is usable again when the save fails", async () => {
    await mod.refreshPriceServicesDialog();
    el("dextoolsKeyInput").value = "a-bad-key";
    server.keySaves.dextools = { ok: false, error: "DexTools refused the key" };
    assert.equal(await mod.savePriceServices(), false);
    assert.equal(el("priceServicesSaveBtn").disabled, false);
  });
});

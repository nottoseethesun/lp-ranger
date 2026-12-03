"use strict";

/**
 * @file test/dashboard-price-services-setup.test.js
 * @description The first set-up runs the Price Services dialog, and the
 *   dialog's buttons do what the page binds them to.
 *
 *   A wallet's set-up dialog has a "Set Up Price Services" button on each
 *   of its three tabs, beside Telegram's. It opens the Price Services
 *   dialog in the set-up dialog's place. No wallet exists yet, so the
 *   server has no password to encrypt a key with: Save is hidden, a line
 *   says when the choices are saved, and Close goes back to the set-up
 *   dialog with nothing sent. The order chosen and each key typed are
 *   sent once the wallet is confirmed, the keys with the wallet's new
 *   password.
 *
 *   Driven on the whole page from src/client/web/index.html with the
 *   dashboard's own handlers bound (`bindAllEvents`,
 *   src/client/web/js/dashboard-events.js), in a process of its own, so
 *   each button is clicked as an operator clicks it. The server is the
 *   stand-in of test/helpers/price-services-dialog.js, which refuses a
 *   request that changes anything unless it carries the server's token.
 */

require("global-jsdom/register");

const {
  describe,
  it,
  before,
  after,
  beforeEach,
  afterEach,
} = require("node:test");
const assert = require("node:assert/strict");
const { learnActiveChain } = require("./helpers/active-chain");
const { learnUiSettings } = require("./helpers/ui-settings");
const { indexHtmlDocument } = require("./helpers/index-html");
const {
  CURRENT,
  PAST,
  SHIPPED,
  standInServer,
  serve,
  el,
  shown,
  choose,
  logged,
} = require("./helpers/price-services-dialog");

const ADDRESS = "0x1111111111111111111111111111111111111111";
const WALLET_KEY = "0x" + "ab".repeat(32);
const PASSWORD = "the wallet's new password";

/** The order chosen in the cases below, which is not the shipped one. */
const CHOSEN = Object.freeze(["moralis", "defillama", "coingecko"]);

let server;
let walletPosts;
let walletMod;
let priceMod;
let realFetch;
let realAlert;
let realOffsetParent;

/**
 * Answer a request as the server does: the wallet's import is taken, and
 * everything else is the stand-in server's to answer.
 */
async function answer(url, options = {}) {
  if (String(url) === "/api/wallet") {
    walletPosts.push(JSON.parse(options.body));
    const taken = {
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
      clone: () => taken,
    };
    return taken;
  }
  return serve(server, url, options);
}

before(async () => {
  /*-
   *  TEST-ONLY global swaps, each put back in `after`. The dashboard asks
   *  the server through the browser's `fetch`. It finds the password
   *  field in use by whether the field is laid out (`offsetParent`),
   *  which jsdom never reports, so every element counts as laid out
   *  here. And it tells of a failed import with `alert`, which jsdom does
   *  not have.
   */
  realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => answer(url, options);
  realOffsetParent = Object.getOwnPropertyDescriptor(
    window.HTMLElement.prototype,
    "offsetParent",
  );
  Object.defineProperty(window.HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get() {
      return this.parentNode;
    },
  });
  realAlert = globalThis.alert;
  globalThis.alert = (said) => {
    throw new Error(`the page alerted: ${said}`);
  };
  await learnActiveChain("pulsechain", "PulseChain");
  await learnUiSettings();
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...[...page.body.childNodes].map((n) => document.importNode(n, true)),
  );
  walletMod = await import("../src/client/web/js/dashboard-wallet.js");
  priceMod = await import("../src/client/web/js/dashboard-price-services.js");
  const events = await import("../src/client/web/js/dashboard-events.js");
  events.bindAllEvents();
});

after(() => {
  globalThis.fetch = realFetch;
  globalThis.alert = realAlert;
  Object.defineProperty(
    window.HTMLElement.prototype,
    "offsetParent",
    realOffsetParent,
  );
});

beforeEach(() => {
  server = standInServer();
  walletPosts = [];
  for (const field of document.querySelectorAll(".priceServiceKeyInput"))
    field.value = "";
  el("priceServicesModal").classList.add("hidden");
  // The set-up's dialog is what is on screen as each case begins.
  el("walletModal").classList.remove("hidden");
  el("actList").replaceChildren();
});

afterEach(async () => {
  /*-
   *  Each case leaves nothing waiting for a wallet: a confirm here sends
   *  no order and no key. Checked after every case, so one that kept
   *  something cannot hand it to the next.
   */
  const sent = () => [server.configPosts.length, server.keyPosts.length];
  const before = sent();
  await priceMod.flushPendingPriceServices("a later wallet's password");
  assert.deepEqual(sent(), before, "something was left waiting for a wallet");
});

/** Whether a dialog is on screen. */
const onScreen = (id) => !el(id).classList.contains("hidden");

/** Let every request under way be answered and shown. */
async function settled() {
  for (let i = 0; i < 20; i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The set-up dialog's Set Up Price Services buttons, one a tab. */
const setupButtons = () => [
  ...document.querySelectorAll("#walletModal .setupPriceServicesBtn"),
];

/** Open the Price Services dialog from a tab of the set-up's dialog. */
async function openFromSetup(tab = 0) {
  setupButtons()[tab].click();
  await settled();
}

/** Open the Price Services dialog from the Settings menu. */
async function openFromSettings() {
  el("walletModal").classList.add("hidden");
  el("priceServicesBtn").click();
  await settled();
}

/** Close the Price Services dialog with its own Close button. */
function close() {
  el("priceServicesCloseBtn").click();
}

/** Confirm a wallet's import, as the set-up dialog's own button does. */
async function confirmWallet() {
  walletMod.wallet._pending = {
    address: ADDRESS,
    privateKey: WALLET_KEY,
    mnemonic: null,
    source: "key",
  };
  el("keyInput").value = WALLET_KEY;
  el("keyPassword").value = PASSWORD;
  el("keyPasswordConfirm").value = PASSWORD;
  await walletMod.confirmWallet();
}

describe("the first set-up's dialog", () => {
  it("has a Set Up Price Services button on each of its three tabs, beside Telegram's", () => {
    const buttons = setupButtons();
    assert.deepEqual(
      buttons.map((b) => b.closest(".modal-panel").id),
      ["wpanel-generate", "wpanel-seed", "wpanel-key"],
    );
    for (const button of buttons) {
      assert.equal(button.textContent, "Set Up Price Services");
      assert.notEqual(
        button.parentElement.querySelector(".setupTelegramBtn"),
        null,
        "Telegram's button is beside it",
      );
    }
  });

  it("has no key field of its own: the keys are the Price Services dialog's", () => {
    const wallet = el("walletModal");
    assert.equal(wallet.querySelectorAll(".priceServiceKeyInput").length, 0);
    assert.equal(wallet.querySelectorAll('[id$="CoinGeckoKey"]').length, 0);
  });
});

describe("Set Up Price Services, clicked during the first set-up", () => {
  it("opens the dialog in the set-up dialog's place, on each tab", async () => {
    for (const tab of [0, 1, 2]) {
      el("walletModal").classList.remove("hidden");
      await openFromSetup(tab);
      assert.equal(onScreen("priceServicesModal"), true, `tab ${tab}`);
      assert.equal(onScreen("walletModal"), false, `tab ${tab}`);
      close();
    }
  });

  it("shows the order the server holds, with Save hidden and a line saying when the choices are saved", async () => {
    await openFromSetup();
    assert.deepEqual(shown(CURRENT), SHIPPED[CURRENT]);
    assert.deepEqual(shown(PAST), SHIPPED[PAST]);
    assert.equal(el("priceServicesSaveBtn").hidden, true);
    assert.equal(el("priceServicesSetupNote").hidden, false);
    assert.match(
      el("priceServicesSetupNote").textContent,
      /saved once wallet setup completes/,
    );
    close();
  });

  it("goes back to the set-up dialog on Close, with nothing sent", async () => {
    await openFromSetup();
    choose(PAST, 0, "moralis");
    el("coingeckoKeyInput").value = "a-coingecko-key";
    close();
    assert.equal(onScreen("priceServicesModal"), false);
    assert.equal(onScreen("walletModal"), true);
    assert.deepEqual(server.configPosts, []);
    assert.deepEqual(server.keyPosts, []);
    assert.deepEqual(logged(), []);
    await confirmWallet();
  });

  it("shows what was entered again when it is opened again before the wallet is confirmed", async () => {
    await openFromSetup(0);
    choose(PAST, 0, "moralis");
    el("dextoolsKeyInput").value = "a-dextools-key";
    close();
    await openFromSetup(2);
    assert.deepEqual(shown(PAST), CHOSEN, "the order chosen, not the server's");
    assert.deepEqual(shown(CURRENT), SHIPPED[CURRENT]);
    assert.equal(el("dextoolsKeyInput").value, "a-dextools-key");
    close();
    await confirmWallet();
    assert.deepEqual(server.configPosts, [{ [PAST]: CHOSEN }]);
  });

  it("keeps nothing when the order is put back and no key is left typed", async () => {
    await openFromSetup();
    choose(PAST, 0, "moralis");
    el("moralisKeyInput").value = "a-moralis-key";
    close();
    await openFromSetup();
    choose(PAST, 0, "coingecko");
    el("moralisKeyInput").value = "";
    close();
    await confirmWallet();
    assert.deepEqual(server.configPosts, []);
    assert.deepEqual(server.keyPosts, []);
  });
});

describe("the wallet's confirm, after the first set-up ran Price Services", () => {
  it("saves the order chosen, then each key typed with the wallet's new password", async () => {
    server.keySaves.coingecko = { ok: true, keyType: "demo" };
    await openFromSetup();
    choose(PAST, 0, "moralis");
    choose(CURRENT, 0, "dexscreener");
    el("coingeckoKeyInput").value = "  a-coingecko-key  ";
    el("moralisKeyInput").value = "a-moralis-key";
    close();
    await confirmWallet();
    assert.deepEqual(
      walletPosts.map((w) => w.address),
      [ADDRESS],
    );
    assert.deepEqual(server.configPosts, [
      { [CURRENT]: ["dexscreener", "dextools"], [PAST]: CHOSEN },
    ]);
    assert.deepEqual(server.keyPosts, [
      { service: "coingecko", key: "a-coingecko-key", password: PASSWORD },
      { service: "moralis", key: "a-moralis-key", password: PASSWORD },
    ]);
    assert.equal(el("coingeckoKeyInput").value, "", "its field is emptied");
    assert.equal(el("moralisKeyInput").value, "");
  });

  it("says in the Activity Log what was saved and what each service makes of its key", async () => {
    server.keySaves.coingecko = { ok: true, keyType: "paid" };
    await openFromSetup();
    choose(PAST, 0, "moralis");
    el("coingeckoKeyInput").value = "a-coingecko-key";
    close();
    await confirmWallet();
    const said = logged().filter(([title]) => !title.startsWith("Wallet"));
    assert.deepEqual(said, [
      [
        "Price Service Order Saved",
        "Current and historical services: Moralis, then DefiLlama, then CoinGecko",
      ],
      [
        "API Key Saved",
        "CoinGecko key encrypted & saved, as a paid plan's key",
      ],
      ["CoinGecko Key Valid", "API key verified — working"],
    ]);
  });

  it("says so, and leaves the key in its field, when the server refuses a key", async () => {
    server.keySaves.dextools = {
      ok: false,
      error: "DexTools did not accept this key on any plan.",
    };
    await openFromSetup();
    el("dextoolsKeyInput").value = "a-key-dextools-refuses";
    close();
    await confirmWallet();
    assert.deepEqual(server.keyPosts, [
      {
        service: "dextools",
        key: "a-key-dextools-refuses",
        password: PASSWORD,
      },
    ]);
    assert.equal(el("dextoolsKeyInput").value, "a-key-dextools-refuses");
    assert.deepEqual(
      logged().filter(([title]) => title.startsWith("DexTools")),
      [
        [
          "DexTools Key Not Saved",
          "DexTools did not accept this key on any plan.",
        ],
      ],
    );
  });

  it("sends nothing a second time: a later confirm finds nothing waiting", async () => {
    await openFromSetup();
    choose(PAST, 0, "moralis");
    close();
    await confirmWallet();
    await confirmWallet();
    assert.equal(server.configPosts.length, 1);
    assert.equal(walletPosts.length, 2);
  });

  it("sends no order and no key when none was entered", async () => {
    await openFromSetup();
    close();
    await confirmWallet();
    assert.deepEqual(server.configPosts, []);
    assert.deepEqual(server.keyPosts, []);
    assert.equal(walletPosts.length, 1);
  });

  it("keeps a switch flipped during the set-up, for a wallet whose keys are already saved", async () => {
    /*-
     *  A wallet imported over another finds the keys of the last one
     *  saved, so their switches are live in the dialog.
     */
    server.states.moralis = "locked";
    await openFromSetup();
    assert.equal(el("moralisEnabledToggle").checked, true);
    el("moralisEnabledToggle").checked = false;
    close();
    await openFromSetup();
    assert.equal(el("moralisEnabledToggle").checked, false, "still off");
    close();
    await confirmWallet();
    assert.deepEqual(server.configPosts, [{ moralisEnabled: false }]);
  });
});

describe("the dialog opened from Settings, after a set-up", () => {
  it("shows Save again, and no line about the wallet's set-up", async () => {
    await openFromSetup();
    close();
    await openFromSettings();
    assert.equal(el("priceServicesSaveBtn").hidden, false);
    assert.equal(el("priceServicesSetupNote").hidden, true);
    close();
    assert.equal(onScreen("walletModal"), false, "Close shows no other dialog");
  });

  it("saves what a set-up left unsaved with its own Save, and a later confirm sends nothing over it", async () => {
    await openFromSetup();
    choose(PAST, 0, "moralis");
    close();
    // The set-up's dialog is left without a wallet, and Settings opened.
    await openFromSettings();
    assert.deepEqual(shown(PAST), CHOSEN, "what the set-up kept is shown");
    choose(PAST, 0, "defillama");
    el("priceServicesSaveBtn").click();
    await settled();
    const saved = ["defillama", "moralis", "coingecko"];
    assert.deepEqual(server.configPosts, [{ [PAST]: saved }]);
    await confirmWallet();
    assert.deepEqual(
      server.configPosts,
      [{ [PAST]: saved }],
      "the order the set-up kept is not sent over the one saved since",
    );
    assert.deepEqual(server.global[PAST], saved);
  });

  it("goes back to what the server holds when Save is refused, though a set-up had kept an order", async () => {
    await openFromSetup();
    choose(PAST, 0, "moralis");
    close();
    await openFromSettings();
    server.configAnswer = { ok: false, error: "the ranking was refused" };
    el("priceServicesSaveBtn").click();
    await settled();
    assert.deepEqual(shown(PAST), SHIPPED[PAST]);
    assert.equal(onScreen("priceServicesModal"), true, "left open");
    close();
  });
});

describe("the dialog's Save button, as the page binds it", () => {
  it("saves with the server's token and closes the dialog", async () => {
    /*-
     *  A server started since the page last saved anything takes no
     *  token the page holds. The save is refused once, the page asks
     *  for the server's token, and sends the save again with it. A save
     *  sent without the page's token handling would stay refused.
     */
    server.csrfToken = "the token of a server started since";
    await openFromSettings();
    choose(CURRENT, 0, "dexscreener");
    el("moralisKeyInput").value = "a-moralis-key";
    el("priceServicesSaveBtn").click();
    await settled();
    assert.equal(server.tokenAsked, 1, "the page asked for the token once");
    assert.deepEqual(server.configPosts, [
      { [CURRENT]: ["dexscreener", "dextools"] },
    ]);
    assert.deepEqual(server.keyPosts, [
      { service: "moralis", key: "a-moralis-key" },
    ]);
    assert.equal(onScreen("priceServicesModal"), false, "closed once saved");
  });

  it("leaves the dialog open, with the key in its field, when the server refuses the key", async () => {
    server.keySaves.dextools = { ok: false, error: "DexTools refused the key" };
    await openFromSettings();
    el("dextoolsKeyInput").value = "a-bad-key";
    el("priceServicesSaveBtn").click();
    await settled();
    assert.equal(onScreen("priceServicesModal"), true);
    assert.equal(el("dextoolsKeyInput").value, "a-bad-key");
    close();
  });

  it("saves once, however often it is clicked while the save is under way", async () => {
    await openFromSettings();
    choose(PAST, 0, "moralis");
    const button = el("priceServicesSaveBtn");
    button.click();
    assert.equal(button.disabled, true, "disabled until the save settles");
    button.click();
    button.click();
    await settled();
    assert.equal(server.configPosts.length, 1);
    assert.equal(button.disabled, false, "usable again once it has");
  });
});

"use strict";

/**
 * @file test/api-key-save-and-status.test.js
 * @description The server's save of a price service's api key, and its
 *   answer for each key's state (src/server/api-key-save.js,
 *   src/server/api-key-status.js): what `POST /api/api-keys` and
 *   `GET /api/api-keys/status` do.
 *
 *   A CoinGecko key comes in two types, each taken at an address of its
 *   own, so the server saves one only once CoinGecko takes it, and keeps
 *   the type found beside it. A key CoinGecko refuses as each type is
 *   not saved. A DexTools key belongs to one of DexTools's plans, each
 *   asked at an address of its own, so the server saves one only once a
 *   plan's address takes it, and holds the plan found in memory. The
 *   status answer names every key's state in one word, which the key
 *   dialog shows and the Settings menu's dot is coloured by.
 *
 *   The keys these cases save go to a key file of this test's own, named
 *   to the store before it loads (`API_KEYS_FILE_PATH`), and each case
 *   answers the services itself, so nothing reaches the install's keys
 *   or the network.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { format } = require("node:util");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/** This test's own key file, which every case starts without. */
const KEY_FILE = path.join(makeTestTempFolder("api-key-save"), "api-keys.json");
process.env.API_KEYS_FILE_PATH = KEY_FILE;

const { saveApiKey } = require("../src/server/api-key-save");
const { handleApiKeyStatus } = require("../src/server/api-key-status");
const {
  loadEncryptedKey,
  savedKeyType,
  hasEncryptedKey,
  saveEncryptedKey,
} = require("../src/lib/api-key-store");
const { KEYED_SERVICE_NAMES } = require("../src/lib/price-service-keys");
const { _resetForTest: _resetDexTools } = require("../src/lib/dextools-key");
const holder = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const { mockedClock } = require("./helpers/mocked-clock");
const PRICE_SERVICES = require("../app-config/app-defaults-for-user-configurable/price-services.json");

const PASSWORD = "the wallet's password";
const KEY = "CG-a-key-nobody-holds";
const DEMO = PRICE_SERVICES.coinGecko.demo.baseUrl;
const PAID = PRICE_SERVICES.coinGecko.paid.baseUrl;
const DEXTOOLS = PRICE_SERVICES.dexTools.baseUrl;

/** The address a DexTools plan is asked about a key at. */
const planCheck = (plan) =>
  `${DEXTOOLS}/${plan}/v2/blockchain?sort=name&order=asc`;

let asked;
let redirects;
let logged;
let restoreLog;
let realFetch;

/**
 * Answer each request with the status `statusFor` gives its address, as
 * a real `Response`, noting the addresses asked and what each request
 * said of following a redirect.
 */
function answering(statusFor) {
  globalThis.fetch = async (url, options) => {
    asked.push(String(url));
    redirects.push(options?.redirect);
    return new Response("{}", { status: statusFor(String(url)) });
  };
}

/** What `GET /api/api-keys/status` answers. */
async function statusAnswer() {
  let sent;
  await handleApiKeyStatus({}, {}, (_res, status, body) => {
    sent = { status, body };
  });
  assert.equal(sent.status, 200);
  return sent.body;
}

beforeEach(() => {
  fs.rmSync(KEY_FILE, { force: true });
  for (const service of KEYED_SERVICE_NAMES) {
    holder.setApiKey(service, null);
    holder.setServiceEnabled(service, true);
  }
  _resetDexTools();
  asked = [];
  redirects = [];
  logged = [];
  restoreLog = _setSinkForTests({
    log: (...a) => logged.push(format(...a)),
    warn: (...a) => logged.push(format(...a)),
    error: (...a) => logged.push(format(...a)),
  });
  /*-
   *  TEST-ONLY global swap: a service is asked about a key with the
   *  global `fetch`, which the checks take no seam for. Put back pristine
   *  in `afterEach`.
   */
  realFetch = globalThis.fetch;
});

afterEach(() => {
  restoreLog();
  globalThis.fetch = realFetch;
  for (const service of KEYED_SERVICE_NAMES) holder.setApiKey(service, null);
  _resetDexTools();
  fs.rmSync(KEY_FILE, { force: true });
});

describe("saving a CoinGecko key", () => {
  it("keeps a key CoinGecko takes as a Demo key, with that type", async () => {
    answering(() => 200);
    const saved = await saveApiKey({
      service: "coingecko",
      key: KEY,
      password: PASSWORD,
    });
    assert.deepEqual(saved, {
      status: 200,
      body: { ok: true, keyType: "demo" },
    });
    assert.equal(savedKeyType("coingecko"), "demo");
    assert.equal(await loadEncryptedKey("coingecko", PASSWORD), KEY);
    assert.equal(holder.getApiKey("coingecko"), KEY);
    assert.equal(holder.getApiKeyType("coingecko"), "demo");
  });

  it("keeps a key CoinGecko takes only as a paid plan's, with that type", async () => {
    answering((url) => (url.startsWith(PAID) ? 200 : 401));
    const saved = await saveApiKey({
      service: "coingecko",
      key: KEY,
      password: PASSWORD,
    });
    assert.deepEqual(saved.body, { ok: true, keyType: "paid" });
    assert.equal(savedKeyType("coingecko"), "paid");
    assert.equal(holder.getApiKeyType("coingecko"), "paid");
    assert.deepEqual(
      asked,
      [`${DEMO}/ping`, `${PAID}/ping`],
      "asked as each type once, and not again after the save",
    );
  });

  it("keeps a paid plan's key while CoinGecko's public api cannot be asked", async () => {
    answering((url) => (url.startsWith(PAID) ? 200 : 503));
    const saved = await saveApiKey({
      service: "coingecko",
      key: KEY,
      password: PASSWORD,
    });
    assert.deepEqual(saved, {
      status: 200,
      body: { ok: true, keyType: "paid" },
    });
    assert.equal(savedKeyType("coingecko"), "paid");
  });

  it("saves nothing for a key CoinGecko refuses as each type, and says so", async () => {
    answering(() => 401);
    const saved = await saveApiKey({
      service: "coingecko",
      key: KEY,
      password: PASSWORD,
    });
    assert.equal(saved.status, 400);
    assert.equal(saved.body.ok, false);
    assert.match(
      saved.body.error,
      /^CoinGecko refused the key, both as a Demo key and as a paid plan's key, so it was not saved\./,
    );
    assert.equal(hasEncryptedKey("coingecko"), false);
    assert.equal(holder.getApiKey("coingecko"), null);
  });

  it("saves nothing when CoinGecko cannot be asked, and says to try again", async () => {
    answering(() => 429);
    const saved = await saveApiKey({
      service: "coingecko",
      key: KEY,
      password: PASSWORD,
    });
    assert.equal(saved.status, 502);
    assert.match(
      saved.body.error,
      /^CoinGecko could not be asked about the key, so it was not saved: .*Try again in a minute\.$/,
    );
    assert.equal(hasEncryptedKey("coingecko"), false);
  });

  it("never puts the key in an address asked or a log line", async () => {
    answering(() => 200);
    await saveApiKey({ service: "coingecko", key: KEY, password: PASSWORD });
    for (const text of [...asked, ...logged])
      assert.ok(!text.includes(KEY), text);
  });
});

describe("saving a key", () => {
  it("keeps a Moralis key, with no type, and holds it in memory", async () => {
    answering(() => 200);
    const saved = await saveApiKey({
      service: "moralis",
      key: "a-moralis-key",
      password: PASSWORD,
    });
    assert.deepEqual(saved, { status: 200, body: { ok: true } });
    assert.equal(await loadEncryptedKey("moralis", PASSWORD), "a-moralis-key");
    assert.equal(savedKeyType("moralis"), null);
    assert.equal(holder.getApiKey("moralis"), "a-moralis-key");
    assert.deepEqual(asked, [], "Moralis is not asked at a save");
  });

  it("answers that a key was saved though its service cannot be reached after", async () => {
    /*-
     *  The save has succeeded once the key is written and held. No check
     *  is made after it, so none can fail and be told as a failed save,
     *  with the dialog keeping a key the bot already uses.
     */
    globalThis.fetch = async () => {
      throw new Error("fetch failed");
    };
    const saved = await saveApiKey({
      service: "moralis",
      key: "a-moralis-key",
      password: PASSWORD,
    });
    assert.deepEqual(saved, { status: 200, body: { ok: true } });
    assert.equal(holder.getApiKey("moralis"), "a-moralis-key");
  });

  it("refuses a request with no service, no key or no password", async () => {
    for (const body of [
      { key: KEY, password: PASSWORD },
      { service: "moralis", password: PASSWORD },
      { service: "moralis", key: KEY },
    ]) {
      const saved = await saveApiKey(body);
      assert.equal(saved.status, 400, JSON.stringify(Object.keys(body)));
      assert.equal(saved.body.error, "service, key, and password are required");
    }
  });

  it("refuses a service LP Ranger keeps no key for, naming those it does", async () => {
    const saved = await saveApiKey({
      service: "nosuchservice",
      key: KEY,
      password: PASSWORD,
    });
    assert.equal(saved.status, 400);
    assert.equal(
      saved.body.error,
      '"nosuchservice" is not a service LP Ranger keeps an api key for; ' +
        `those are ${KEYED_SERVICE_NAMES.join(", ")}`,
    );
    assert.equal(fs.existsSync(KEY_FILE), false);
  });
});

describe("saving a DexTools key", () => {
  /*-
   *  A DexTools key is asked about at each plan's address in turn, about
   *  a second apart, so these cases run under a mocked clock.
   */
  const save = () =>
    saveApiKey({ service: "dextools", key: KEY, password: PASSWORD });

  it("keeps a key the address of one of its plans takes, the plan in memory only", async (t) => {
    const clock = mockedClock(t);
    answering((url) => (url.includes("/standard/") ? 200 : 403));
    assert.deepEqual(await clock.run(save), {
      status: 200,
      body: { ok: true, plan: "standard" },
    });
    assert.deepEqual(
      asked,
      [planCheck("trial"), planCheck("standard")],
      "each plan asked until one takes the key, and none again after",
    );
    assert.equal(holder.getApiKey("dextools"), KEY);
    assert.equal(holder.getApiKeyType("dextools"), "standard");
    assert.equal(await loadEncryptedKey("dextools", PASSWORD), KEY);
    assert.equal(savedKeyType("dextools"), null);
    assert.deepEqual(
      Object.keys(JSON.parse(fs.readFileSync(KEY_FILE, "utf8"))),
      ["dextoolsEncrypted"],
      "the key file holds the key and no plan",
    );
  });

  it("saves nothing for a key every plan's address refuses, and says so", async (t) => {
    const clock = mockedClock(t);
    answering(() => 403);
    const saved = await clock.run(save);
    assert.equal(saved.status, 400);
    assert.match(
      saved.body.error,
      /^DexTools refused the key at the address of each of its plans, so it was not saved\./,
    );
    assert.equal(hasEncryptedKey("dextools"), false);
    assert.equal(holder.getApiKey("dextools"), null);
    assert.equal(asked.length, 4, "each of the four plans was asked");
  });

  it("saves nothing when DexTools cannot be asked, and says to try again", async (t) => {
    const clock = mockedClock(t);
    answering(() => 500);
    const saved = await clock.run(save);
    assert.equal(saved.status, 502);
    assert.equal(
      saved.body.error,
      "DexTools could not be asked about the key, so it was not saved: " +
        "DexTools answered with status 500. Try again in a minute.",
    );
    assert.equal(hasEncryptedKey("dextools"), false);
  });

  it("never puts the key in an address asked or a log line", async (t) => {
    const clock = mockedClock(t);
    answering((url) => (url.includes("/trial/") ? 200 : 403));
    await clock.run(save);
    for (const text of [...asked, ...logged])
      assert.ok(!text.includes(KEY), text);
  });
});

describe("GET /api/api-keys/status", () => {
  it("answers for every key, none where none is saved", async () => {
    assert.deepEqual(await statusAnswer(), {
      coingecko: "none",
      dextools: "none",
      moralis: "none",
    });
  });

  it("calls a key locked while it is saved and not yet opened", async () => {
    await saveEncryptedKey("coingecko", KEY, PASSWORD, "paid");
    await saveEncryptedKey("dextools", KEY, PASSWORD);
    assert.deepEqual(await statusAnswer(), {
      coingecko: "locked",
      dextools: "locked",
      moralis: "none",
    });
  });

  it("asks DexTools about its key: valid on the plan found, out of requests, or refused", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    answering((url) => (url.includes("/advanced/") ? 200 : 403));
    assert.equal((await clock.run(statusAnswer)).dextools, "valid");
    assert.equal(holder.getApiKeyType("dextools"), "advanced");
    answering(() => 429);
    assert.equal((await clock.run(statusAnswer)).dextools, "quota");
    answering(() => 403);
    assert.equal((await clock.run(statusAnswer)).dextools, "invalid");
    holder.setServiceEnabled("dextools", false);
    asked.length = 0;
    assert.equal((await clock.run(statusAnswer)).dextools, "disabled");
    assert.deepEqual(asked, [], "a key turned off is not asked about");
  });

  it("calls a key disabled while its switch is off, without asking its service", async () => {
    holder.setApiKey("coingecko", KEY, "paid");
    holder.setServiceEnabled("coingecko", false);
    answering(() => 200);
    assert.equal((await statusAnswer()).coingecko, "disabled");
    assert.deepEqual(asked, []);
  });

  it("asks each service about a key in use: valid, out of calls, or refused", async () => {
    holder.setApiKey("coingecko", KEY, "paid");
    holder.setApiKey("moralis", "a-moralis-key");
    for (const [status, state] of [
      [200, "valid"],
      [429, "quota"],
      [401, "invalid"],
    ]) {
      answering(() => status);
      assert.deepEqual(
        await statusAnswer(),
        { coingecko: state, dextools: "none", moralis: state },
        String(status),
      );
    }
  });

  it("follows no redirect when it asks a service about its key, which would carry the key to another address", async (t) => {
    const clock = mockedClock(t);
    for (const service of KEYED_SERVICE_NAMES) {
      asked.length = 0;
      redirects.length = 0;
      for (const other of KEYED_SERVICE_NAMES) holder.setApiKey(other, null);
      holder.setApiKey(service, KEY, service === "coingecko" ? "paid" : null);
      answering(() => 200);
      await clock.run(statusAnswer);
      assert.ok(asked.length > 0, `${service} was asked`);
      assert.deepEqual(
        redirects,
        asked.map(() => "error"),
        service,
      );
    }
  });

  it("does not call a key refused when its service cannot be reached", async () => {
    /*-
     *  A service that is down says nothing of the key. Told as refused,
     *  it would have the operator enter a good key again.
     */
    holder.setApiKey("coingecko", KEY, "paid");
    holder.setApiKey("moralis", "a-moralis-key");
    globalThis.fetch = async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    };
    assert.deepEqual(await statusAnswer(), {
      coingecko: "unanswered",
      dextools: "none",
      moralis: "unanswered",
    });
    assert.ok(
      logged.some((l) => l.includes("key check could not be made")),
      logged.join("\n"),
    );
  });

  it("does not call a key refused when its service answers with a failure of its own", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("coingecko", KEY, "paid");
    holder.setApiKey("dextools", KEY);
    holder.setApiKey("moralis", "a-moralis-key");
    for (const status of [500, 503]) {
      answering(() => status);
      assert.deepEqual(
        await clock.run(statusAnswer),
        {
          coingecko: "unanswered",
          dextools: "unanswered",
          moralis: "unanswered",
        },
        String(status),
      );
    }
  });
});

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
 *   not saved. The status answer names every key's state in one word,
 *   which the key dialog shows and the Settings menu's dot is coloured
 *   by.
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
const holder = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const PRICE_SERVICES = require("../app-config/app-defaults-for-user-configurable/price-services.json");

const PASSWORD = "the wallet's password";
const KEY = "CG-a-key-nobody-holds";
const DEMO = PRICE_SERVICES.coinGecko.demo.baseUrl;
const PAID = PRICE_SERVICES.coinGecko.paid.baseUrl;

let asked;
let logged;
let restoreLog;
let realFetch;

/**
 * Answer each request with the status `statusFor` gives its address, as
 * a real `Response`, noting the addresses asked.
 */
function answering(statusFor) {
  globalThis.fetch = async (url) => {
    asked.push(String(url));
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
  asked = [];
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
    assert.deepEqual(asked.slice(0, 2), [`${DEMO}/ping`, `${PAID}/ping`]);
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

describe("GET /api/api-keys/status", () => {
  it("answers for every key, none where none is saved", async () => {
    assert.deepEqual(await statusAnswer(), {
      coingecko: "none",
      moralis: "none",
    });
  });

  it("calls a key locked while it is saved and not yet opened", async () => {
    await saveEncryptedKey("coingecko", KEY, PASSWORD, "paid");
    assert.deepEqual(await statusAnswer(), {
      coingecko: "locked",
      moralis: "none",
    });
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
        { coingecko: state, moralis: state },
        String(status),
      );
    }
  });

  it("calls a key invalid when its service cannot be reached", async () => {
    holder.setApiKey("coingecko", KEY, "paid");
    globalThis.fetch = async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    };
    assert.equal((await statusAnswer()).coingecko, "invalid");
  });
});

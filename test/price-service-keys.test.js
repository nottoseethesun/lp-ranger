"use strict";

/**
 * @file test/price-service-keys.test.js
 * @description The one way LP Ranger opens the saved api keys of its
 *   price services (src/lib/price-service-keys.js).
 *
 *   Each key is saved encrypted with the wallet's password. Once a
 *   program has that password it opens every saved key the same way: the
 *   server at the wallet's unlock, and the headless bot when it unlocks
 *   the wallet with a password. Each key is then held in memory with its
 *   type and its switch applied, and its service is asked about it once,
 *   so a refused key shows in the log before a price lookup fails on it.
 *
 *   The keys these cases save go to a key file of this test's own, in a
 *   temp folder, named to the store before it loads
 *   (`API_KEYS_FILE_PATH`). So the install's keys are never touched,
 *   however this file is run. Each case answers the services' checks
 *   itself.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { format } = require("node:util");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/** This test's own key file, which every case starts without. */
const KEY_FILE = path.join(
  makeTestTempFolder("price-service-keys"),
  "api-keys.json",
);
process.env.API_KEYS_FILE_PATH = KEY_FILE;

const {
  KEYED_SERVICE_NAMES,
  openPriceServiceKeys,
  checkPriceServiceKeys,
  applyKeySwitches,
} = require("../src/lib/price-service-keys");
const { saveEncryptedKey, savedKeyType } = require("../src/lib/api-key-store");
const { _resetForTest: _resetDexTools } = require("../src/lib/dextools-key");
const holder = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const { mockedClock } = require("./helpers/mocked-clock");

const PASSWORD = "the wallet's password";

let logged;
let restoreLog;
let realFetch;

beforeEach(() => {
  fs.rmSync(KEY_FILE, { force: true });
  for (const service of KEYED_SERVICE_NAMES) {
    holder.setApiKey(service, null);
    holder.setServiceEnabled(service, true);
  }
  logged = [];
  restoreLog = _setSinkForTests({
    log: (...a) => logged.push(format(...a)),
    warn: (...a) => logged.push(format(...a)),
  });
  /*-
   *  TEST-ONLY global swap: a service is asked about its key with the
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

describe("opening the saved keys", () => {
  it("holds each saved key in memory, a CoinGecko key with its type", async () => {
    await saveEncryptedKey("moralis", "a-moralis-key", PASSWORD);
    await saveEncryptedKey("coingecko", "a-coingecko-key", PASSWORD, "paid");
    const opened = await openPriceServiceKeys({
      password: PASSWORD,
      globalCfg: {},
    });
    assert.deepEqual(opened, ["coingecko", "moralis"]);
    assert.equal(holder.getApiKey("moralis"), "a-moralis-key");
    assert.equal(holder.getApiKeyType("moralis"), null);
    assert.equal(holder.getApiKey("coingecko"), "a-coingecko-key");
    assert.equal(holder.getApiKeyType("coingecko"), "paid");
  });

  it("opens what is saved, and nothing for a service with no key", async () => {
    await saveEncryptedKey("moralis", "a-moralis-key", PASSWORD);
    assert.deepEqual(
      await openPriceServiceKeys({ password: PASSWORD, globalCfg: {} }),
      ["moralis"],
    );
    assert.equal(holder.getApiKey("coingecko"), null);
    assert.deepEqual(
      await openPriceServiceKeys({ password: PASSWORD, globalCfg: {} }),
      ["moralis"],
      "and again, the same",
    );
  });

  it("applies each key's saved switch as it opens the keys", async () => {
    await saveEncryptedKey("moralis", "a-moralis-key", PASSWORD);
    await saveEncryptedKey("coingecko", "a-coingecko-key", PASSWORD, "demo");
    await openPriceServiceKeys({
      password: PASSWORD,
      globalCfg: { moralisEnabled: false, coingeckoEnabled: true },
    });
    assert.equal(holder.isServiceEnabled("moralis"), false);
    assert.equal(holder.isServiceEnabled("coingecko"), true);
    applyKeySwitches({ moralisEnabled: true, coingeckoEnabled: false });
    assert.equal(holder.isServiceEnabled("moralis"), true);
    assert.equal(holder.isServiceEnabled("coingecko"), false);
  });

  it("applies the switches before the first key is held, so a key switched off is never usable", async () => {
    /*-
     *  Each key takes a moment to decrypt, and a switch never set reads
     *  as on. The moment CoinGecko's key is held, with Moralis's still
     *  being decrypted, its switch must already be off: a lookup made
     *  then would otherwise send the key the operator switched off.
     */
    await saveEncryptedKey("coingecko", "a-coingecko-key", PASSWORD, "demo");
    await saveEncryptedKey("moralis", "a-moralis-key", PASSWORD);
    const seen = [];
    const watch = async () => {
      while (holder.getApiKey("coingecko") === null)
        await new Promise((turn) => setImmediate(turn));
      seen.push({
        used: holder.isServiceEnabled("coingecko"),
        moralisHeld: holder.getApiKey("moralis") !== null,
      });
    };
    const opening = openPriceServiceKeys({
      password: PASSWORD,
      globalCfg: { coingeckoEnabled: false },
    });
    await Promise.all([opening, watch()]);
    assert.deepEqual(seen, [{ used: false, moralisHeld: false }]);
  });

  it("takes a key and its type from one read of the file", async () => {
    /*-
     *  A save lands while the key is being decrypted: the key that was
     *  read is then held with the type that was read with it, never
     *  with the type the save has just written.
     */
    await saveEncryptedKey("coingecko", "the-first-key", PASSWORD, "demo");
    const opening = openPriceServiceKeys({ password: PASSWORD, globalCfg: {} });
    const store = JSON.parse(fs.readFileSync(KEY_FILE, "utf8"));
    fs.writeFileSync(
      KEY_FILE,
      JSON.stringify({ ...store, coingeckoKeyType: "paid" }),
    );
    await opening;
    assert.equal(holder.getApiKey("coingecko"), "the-first-key");
    assert.equal(holder.getApiKeyType("coingecko"), "demo");
  });

  it("logs a key the password does not open, and still opens the rest", async () => {
    await saveEncryptedKey("coingecko", "a-coingecko-key", "another", "paid");
    await saveEncryptedKey("moralis", "a-moralis-key", PASSWORD);
    const opened = await openPriceServiceKeys({
      password: PASSWORD,
      globalCfg: {},
    });
    assert.deepEqual(opened, ["moralis"]);
    assert.equal(holder.getApiKey("coingecko"), null);
    assert.ok(
      logged.some((l) => l.includes("Failed to decrypt the CoinGecko key")),
      logged.join("\n"),
    );
    assert.ok(
      logged.every((l) => !l.includes("a-moralis-key")),
      "no key is in a log line",
    );
  });

  it("opens a DexTools key with no plan, which its check then finds and holds", async (t) => {
    /*-
     *  The key file keeps no plan beside a DexTools key. So the key is
     *  held with none, and the check after the unlock asks each plan's
     *  address about it, about a second apart: under a mocked clock here.
     */
    await saveEncryptedKey("dextools", "a-dextools-key", PASSWORD);
    const opened = await openPriceServiceKeys({
      password: PASSWORD,
      globalCfg: {},
    });
    assert.deepEqual(opened, ["dextools"]);
    assert.equal(holder.getApiKey("dextools"), "a-dextools-key");
    assert.equal(holder.getApiKeyType("dextools"), null);
    const clock = mockedClock(t);
    _resetDexTools();
    globalThis.fetch = async (url) =>
      new Response("{}", {
        status: String(url).includes("/standard/") ? 200 : 403,
      });
    await clock.run(() => checkPriceServiceKeys(opened));
    assert.equal(holder.getApiKeyType("dextools"), "standard");
    assert.ok(
      logged.every((l) => !l.includes("refused its API key")),
      logged.join("\n"),
    );
  });

  it("keeps a CoinGecko key's type beside it in the key file, in plain text", async () => {
    await saveEncryptedKey("coingecko", "a-coingecko-key", PASSWORD, "demo");
    assert.equal(savedKeyType("coingecko"), "demo");
    const file = JSON.parse(fs.readFileSync(KEY_FILE, "utf8"));
    assert.equal(file.coingeckoKeyType, "demo");
    assert.equal(typeof file.coingeckoEncrypted.ciphertextHex, "string");
    assert.ok(!JSON.stringify(file).includes("a-coingecko-key"));
    assert.equal(savedKeyType("moralis"), null);
    await saveEncryptedKey("coingecko", "another-key", PASSWORD, "paid");
    assert.equal(savedKeyType("coingecko"), "paid");
  });
});

describe("asking each service about its key", () => {
  /** Answer every request with `status`, noting the addresses asked. */
  function answering(status) {
    const asked = [];
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      return new Response("{}", { status });
    };
    return asked;
  }

  beforeEach(() => {
    holder.setApiKey("moralis", "a-moralis-key");
    holder.setApiKey("coingecko", "a-coingecko-key", "paid");
  });

  it("asks once for each key opened, and says nothing of a key its service takes", async () => {
    const asked = answering(200);
    await checkPriceServiceKeys(["coingecko", "moralis"]);
    assert.equal(asked.length, 2);
    assert.ok(
      logged.every((l) => !l.includes("refused its API key")),
      logged.join("\n"),
    );
  });

  it("logs a warning for a key its service refuses, naming the service", async () => {
    answering(401);
    await checkPriceServiceKeys(["coingecko", "moralis"]);
    for (const name of ["CoinGecko", "Moralis"])
      assert.ok(
        logged.some((l) =>
          l.includes(
            `${name} refused its API key — enter it again in Settings`,
          ),
        ),
        logged.join("\n"),
      );
  });

  it("does not ask about a key whose switch is off", async () => {
    holder.setServiceEnabled("moralis", false);
    const asked = answering(200);
    await checkPriceServiceKeys(["coingecko", "moralis"]);
    assert.equal(asked.length, 1, "CoinGecko alone");
    assert.ok(logged.some((l) => l.includes("Not checking the Moralis key")));
  });

  it("goes on to the next key when a service cannot be reached", async () => {
    globalThis.fetch = async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    };
    await checkPriceServiceKeys(["coingecko", "moralis"]);
    assert.equal(
      logged.filter((l) => l.includes("key check failed")).length,
      2,
      logged.join("\n"),
    );
  });
});

describe("the headless bot opens the saved keys as the server does", () => {
  /** The bot's start, its comments left out. */
  const main = fs
    .readFileSync(path.join(__dirname, "..", "src", "bot.js"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");

  it("with the password that opened the wallet, before the bot is built", () => {
    const settings = main.indexOf("loadConfig()");
    const opens = main.indexOf("openPriceServiceKeys(");
    const built = main.indexOf("createBot(");
    assert.ok(settings > 0 && opens > settings, "after the settings are read");
    assert.ok(built > opens, "before the bot is built");
    assert.match(main, /onWalletPassword:/);
    assert.match(
      main,
      /if \(walletPassword !== null\) \{\s+const opened = await openPriceServiceKeys\(\{\s+password: walletPassword,\s+globalCfg: diskConfig\.global,/,
    );
  });

  it("and so does the server, at the wallet's unlock", () => {
    const routes = fs.readFileSync(
      path.join(__dirname, "..", "src", "server", "server-routes.js"),
      "utf8",
    );
    assert.match(
      routes,
      /openPriceServiceKeys\(\{ password, globalCfg: diskConfig\.global \}\)/,
    );
  });

  it("in its turn with a save of a key, so neither undoes the other", () => {
    /*-
     *  Both run under the one lock: an opener that had read a key's
     *  entry before a save replaced it would otherwise hold the replaced
     *  key after the save, until the next unlock.
     */
    const routes = fs
      .readFileSync(
        path.join(__dirname, "..", "src", "server", "server-routes.js"),
        "utf8",
      )
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    assert.match(
      routes,
      /_keysLock\.runExclusive\(\(\) =>\s+openPriceServiceKeys\(/,
    );
    assert.match(routes, /_keysLock\.runExclusive\(\(\) =>\s+saveApiKey\(/);
  });
});

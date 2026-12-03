"use strict";

/**
 * @file util/test/bookkeeping-saved-keys.test.js
 * @description
 * Tests for the api keys the bookkeeping report opens for a run
 * (`util/bookkeeping/saved-keys.js`): LP Ranger's own CoinGecko and
 * Moralis keys, kept in its api-key store (src/lib/api-key-store.js).
 * The report needs none, so a run with no key saved asks nothing. With
 * one saved it asks for the wallet's password, opens what the password
 * opens, and has each service check its key. Every prompt is answered by
 * a stand-in and every question to a price service goes to one, so no
 * case waits on a terminal or reaches the network.
 *
 * The store is a file of the test process's own, named in
 * `API_KEYS_FILE_PATH`, which the store reads on every read and write,
 * and emptied before each case. The operator's settings folder is the
 * test's own too, and its copy of the defaults switches the Moralis and
 * the DexTools key off: the report uses a key it prices with whatever
 * its switch says, which a default left on would not show, and leaves
 * the switch of a key it has no use for alone. The real store's place is
 * checked against git's own rules, so it never reaches the remote.
 */

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");

/*-
 *  The test's own files, named before anything under src/lib/ loads: the
 *  settings folder's path is read as the defaults' reader loads, and the
 *  store asks for its path on every read and write.
 */
const FOLDER = makeTestTempFolder("saved-keys");
const STORE = path.join(FOLDER, "api-keys.json");
process.env.API_KEYS_FILE_PATH = STORE;
const SETTINGS = path.join(FOLDER, "user-configurable");
fs.mkdirSync(SETTINGS);
fs.writeFileSync(
  path.join(SETTINGS, "bot-config-defaults.json"),
  JSON.stringify({ moralisEnabled: false, dextoolsEnabled: false }),
);
process.env.LP_RANGER_USER_CONFIG_DIR = SETTINGS;

const {
  getApiKey,
  getApiKeyType,
  setApiKey,
  setServiceEnabled,
  isServiceEnabled,
} = require("../../src/lib/api-key-holder");
const {
  saveEncryptedKey,
  loadEncryptedKey,
} = require("../../src/lib/api-key-store");
const { readBotConfigDefaults } = require("../../src/lib/bot-config-defaults");
const {
  STORE_FILE,
  REPORT_KEY_SERVICES,
  passwordPrompt,
  noKeyNote,
  openSavedKeys,
} = require("../bookkeeping/saved-keys");

const COINGECKO_KEY = "CG-test-key-0123456789";
const MORALIS_KEY = "moralis-test-key-0123456789";
const DEXTOOLS_KEY = "dextools-test-key-0123456789";
const PASSWORD = "correct horse battery staple";

/** The two ways a key is saved, as the report's messages name them. */
const WAYS = "`npm run api-keys`, or the dashboard's Settings → Price Services";

beforeEach(() => {
  fs.rmSync(STORE, { force: true });
  for (const service of ["coingecko", "moralis", "dextools"]) {
    setApiKey(service, "");
    setServiceEnabled(service, true);
  }
});

/**
 * A run's stand-ins: answers to the prompt in order, each service's
 * answer about its key, and what was asked and printed.
 * @param {Array<string|null>} answers  What is typed at each prompt.
 * @param {Object<string, string|Function>} [states]  Each service's
 *   answer about its key, or a function giving it; "valid" when left
 *   out.
 * @returns {{deps: object, prompts: string[], said: string[],
 *   pinged: string[]}}
 */
function stage(answers, states = {}) {
  const prompts = [];
  const said = [];
  const pinged = [];
  const queue = [...answers];
  const deps = {
    ask: async (prompt) => {
      prompts.push(prompt);
      return queue.shift();
    },
    ping: async (service) => {
      pinged.push(service);
      const state = states[service];
      if (typeof state === "function") return state();
      return state === undefined ? "valid" : state;
    },
    say: (line) => said.push(line),
  };
  return { deps, prompts, said, pinged };
}

/** Whether an error stops the run over its keys, with `words` in it. */
const refusedWith = (words) => (error) => {
  assert.equal(error.keyRefused, true);
  assert.ok(error.message.includes(words), error.message);
  return true;
};

test("the keys a run can use are those of the services that give a past price", () => {
  assert.deepEqual(REPORT_KEY_SERVICES, ["coingecko", "moralis"]);
});

test("with no key saved, a run asks nothing and says it prices with no key", async () => {
  const { deps, prompts, said, pinged } = stage([]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, []);
  assert.deepEqual(prompts, [], "no password is asked for");
  assert.deepEqual(pinged, [], "no service is asked about a key");
  assert.deepEqual(said, [
    "No CoinGecko or Moralis api key is saved, so the report prices with " +
      "the price services that need none: CoinGecko, through " +
      "GeckoTerminal, which reaches back 180 days, and DefiLlama, for the " +
      "coins it covers. To price an older day of a coin DefiLlama does " +
      `not cover, save a key with ${WAYS}.`,
  ]);
  assert.equal(said[0], noKeyNote());
});

test("a DexTools key saved alone asks for no password: DexTools gives no past price", async () => {
  await saveEncryptedKey("dextools", DEXTOOLS_KEY, PASSWORD);
  const { deps, prompts, said, pinged } = stage([]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, []);
  assert.deepEqual(prompts, []);
  assert.deepEqual(pinged, []);
  assert.deepEqual(said, [noKeyNote()]);
});

test("a DexTools key saved beside another is not named, not asked about, and its switch is left as the settings have it", async () => {
  /*-
   *  The one function opens every saved key, so DexTools's is decrypted
   *  with the rest. The report has no use for it: the prompt names the
   *  CoinGecko key alone, DexTools is asked nothing, and the report
   *  switches on only the keys it prices with.
   */
  await saveEncryptedKey("dextools", DEXTOOLS_KEY, PASSWORD);
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  const { deps, prompts, said, pinged } = stage([PASSWORD]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(prompts, [
    "LP Ranger's wallet password, to open the saved CoinGecko api key " +
      "(Enter alone runs with no key): ",
  ]);
  assert.deepEqual(pinged, ["coingecko"]);
  assert.deepEqual(inUse, ["coingecko"]);
  assert.deepEqual(said, []);
  const dexToolsUsed = isServiceEnabled("dextools");
  assert.equal(dexToolsUsed, false, "off in the settings, and left off");
});

test("a run opens the saved keys with the wallet's password, and each service checks its key once", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, prompts, said, pinged } = stage([PASSWORD]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(prompts, [
    "LP Ranger's wallet password, to open the saved CoinGecko and Moralis " +
      "api keys (Enter alone runs with no key): ",
  ]);
  assert.deepEqual(inUse, ["coingecko", "moralis"]);
  assert.deepEqual(pinged, ["coingecko", "moralis"]);
  const coinGecko = getApiKey("coingecko");
  const moralis = getApiKey("moralis");
  const coinGeckoType = getApiKeyType("coingecko");
  assert.equal(coinGecko, COINGECKO_KEY);
  assert.equal(coinGeckoType, "demo", "held with the type saved beside it");
  assert.equal(moralis, MORALIS_KEY);
  assert.deepEqual(said, [], "nothing to say of keys their services take");
});

test("the prompt names the one key saved", async () => {
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, prompts, pinged } = stage([PASSWORD]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(prompts, [
    "LP Ranger's wallet password, to open the saved Moralis api key " +
      "(Enter alone runs with no key): ",
  ]);
  assert.equal(prompts[0], passwordPrompt(["moralis"]));
  assert.deepEqual(inUse, ["moralis"]);
  assert.deepEqual(pinged, ["moralis"]);
});

test("a run uses a key it opens whatever its switch says", async () => {
  /*-
   *  The settings folder's copy of the defaults switches the Moralis key
   *  off, and the app would leave it unused. A tool reads none of the
   *  app's preferences.
   */
  const shippedOff = readBotConfigDefaults().moralisEnabled;
  assert.equal(shippedOff, false, "the switch is off in the settings");
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps } = stage([PASSWORD]);
  const inUse = await openSavedKeys(deps);
  const used = isServiceEnabled("moralis");
  assert.equal(used, true);
  assert.deepEqual(inUse, ["moralis"]);
});

test("Enter alone runs with no key, opening and asking nothing", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "paid");
  const { deps, prompts, said, pinged } = stage([""]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, []);
  assert.equal(prompts.length, 1);
  assert.deepEqual(pinged, []);
  const held = getApiKey("coingecko");
  assert.equal(held, null, "the key stays closed");
  assert.deepEqual(said, [
    "No password was typed, so the report leaves the saved CoinGecko api " +
      "key closed and prices with the price services that need no key.",
  ]);
});

test("a password that opens none of the saved keys stops the run, asking no service", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, pinged } = stage(["wrong"]);
  const run = openSavedKeys(deps);
  await assert.rejects(
    run,
    refusedWith(
      "That password did not open the saved CoinGecko and Moralis api " +
        `keys, which LP Ranger keeps in ${STORE_FILE}. Run again with ` +
        "LP Ranger's wallet password, or press Enter alone at the prompt " +
        "to run with no key. If that is the password you typed: a key " +
        "saved before the wallet was imported again under a new password " +
        `opens only with the old one. Save each key again with ${WAYS}.`,
    ),
  );
  assert.deepEqual(pinged, []);
  const kept = await loadEncryptedKey("moralis", PASSWORD);
  assert.equal(kept, MORALIS_KEY, "the saved key stays");
});

test("a password that opens one key and not another goes on with the one it opened", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  // Under another password, as a key saved before a new import of the wallet is.
  await saveEncryptedKey("moralis", MORALIS_KEY, "the password before");
  const { deps, said, pinged } = stage([PASSWORD]);
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, ["coingecko"]);
  assert.deepEqual(pinged, ["coingecko"], "only the opened key is checked");
  assert.deepEqual(said, [
    "That password did not open the saved Moralis api key, so the report " +
      "goes on with what it opened. A key saved before the wallet was " +
      "imported again under a new password opens only with the old one. " +
      `Save each such key again with ${WAYS}.`,
  ]);
});

test("a key its service refuses is left out of the run, which goes on", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, said } = stage([PASSWORD], { moralis: "invalid" });
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, ["coingecko"]);
  const moralisUsed = isServiceEnabled("moralis");
  const coinGeckoUsed = isServiceEnabled("coingecko");
  assert.equal(moralisUsed, false, "no request goes out with the refused key");
  assert.equal(coinGeckoUsed, true);
  assert.deepEqual(said, [
    `Moralis refused its api key saved in ${STORE_FILE}, so the report ` +
      "goes on without that key. To use a Moralis key again, save a new " +
      `one with ${WAYS}.`,
  ]);
});

test("a key that is out of calls stays in the run, which says the others answer", async () => {
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, said } = stage([PASSWORD], { moralis: "quota" });
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, ["moralis"]);
  const used = isServiceEnabled("moralis");
  assert.equal(used, true);
  assert.deepEqual(said, [
    "Moralis takes its api key, but the key is out of calls for now, so " +
      "the other price services answer until it has calls again.",
  ]);
});

test("a service that does not answer the check is asked again as the run prices", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  const { deps, said } = stage([PASSWORD], {
    coingecko: () => {
      throw new Error("fetch failed");
    },
  });
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, ["coingecko"]);
  const used = isServiceEnabled("coingecko");
  assert.equal(used, true);
  assert.deepEqual(said, [
    "CoinGecko did not answer the check of its api key: fetch failed. " +
      "The report goes on, and asks CoinGecko again as it prices.",
  ]);
});

test("a key the blockchain leaves unused is said, and counts for nothing", async () => {
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, said } = stage([PASSWORD], { moralis: "unsupported" });
  const inUse = await openSavedKeys(deps);
  assert.deepEqual(inUse, []);
  assert.deepEqual(said, [
    "Moralis is not asked on this blockchain, so its api key is not used.",
  ]);
});

test("a prompt closed with nothing typed stops the run, opening and asking nothing", async () => {
  /*-
   *  The prompt answers null when its input ends first, as with no
   *  terminal to type into (src/lib/ask-password.js).
   */
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, pinged } = stage([null]);
  const run = openSavedKeys(deps);
  await assert.rejects(
    run,
    refusedWith(
      "Nothing was typed: the prompt closed first. Run the report again " +
        "in a terminal you can type into.",
    ),
  );
  assert.deepEqual(pinged, []);
  const held = getApiKey("moralis");
  assert.equal(held, null);
});

test("nothing a run prints holds a key or the password", async () => {
  await saveEncryptedKey("coingecko", COINGECKO_KEY, PASSWORD, "demo");
  await saveEncryptedKey("moralis", MORALIS_KEY, PASSWORD);
  const { deps, prompts, said } = stage([PASSWORD], {
    coingecko: "quota",
    moralis: "invalid",
  });
  await openSavedKeys(deps);
  const printed = [...prompts, ...said].join("\n");
  assert.equal(said.length, 2);
  for (const secret of [COINGECKO_KEY, MORALIS_KEY, PASSWORD])
    assert.equal(printed.includes(secret), false);
});

test("git ignores LP Ranger's key store, so it never reaches the remote", () => {
  const root = path.resolve(__dirname, "../..");
  const res = spawnSync(
    "git",
    ["check-ignore", "--quiet", "--no-index", STORE_FILE],
    { cwd: root },
  );
  assert.equal(res.status, 0, "git check-ignore finds a rule ignoring it");
});

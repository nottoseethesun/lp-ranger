"use strict";

/**
 * @file util/test/dev-api-keys-keep.test.js
 * @description The api-key tool's keeping of keys (util/dev/api-keys):
 *   what it lists, what it saves and when, and which password it takes.
 *   A key is saved only once its service takes it, with the type the
 *   service takes it as, and only with the password that opens the keys
 *   already saved; the saved key is one LP Ranger's own reader opens
 *   (src/lib/api-key-store.js). The password is typed, never taken from
 *   the environment.
 *
 *   No service is reached: a stand-in answers each service's check, and
 *   the key file is the test process's own.
 */

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");

/*-
 *  The test's own key file. The app's store asks for its path on every
 *  read and write, so the name holds for the whole run, for the store and
 *  for the tool, which asks the store.
 */
const STORE = path.join(makeTestTempFolder("dev-api-keys"), "api-keys.json");
process.env.API_KEYS_FILE_PATH = STORE;

const {
  saveEncryptedKey,
  loadEncryptedKey,
} = require("../../src/lib/api-key-store");
const { main } = require("../dev/api-keys");

const PASSWORD = "correct horse battery staple";
const COINGECKO_KEY = "CG-test-key-0123456789";
const DEXTOOLS_KEY = "dextools-test-key-0123456789";

beforeEach(() => {
  fs.rmSync(STORE, { force: true });
});

/**
 * A run's stand-ins: the answers typed at each prompt, in order, each
 * service's answer to the check of a key, and what was printed and
 * asked.
 *
 * @param {string[]} answers  What is typed at each prompt.
 * @param {(url: string) => number} [statusOf]  The status a service
 *   answers a check with, by url; 200 unless given.
 * @returns {{seams: object, prompts: string[], printed: string[],
 *   said: string[], asked: {url: string, headers: string[]}[]}}
 */
function stage(answers, statusOf = () => 200) {
  const prompts = [];
  const printed = [];
  const said = [];
  const asked = [];
  const queue = [...answers];
  const seams = {
    ask: async (prompt) => {
      prompts.push(prompt);
      if (queue.length === 0) throw new Error(`No answer left for: ${prompt}`);
      return queue.shift();
    },
    print: (line) => printed.push(line),
    say: (line) => said.push(line),
    checkOptions: {
      // TEST-ONLY: stands in for the service, which is never reached.
      fetch: async (url, options) => {
        asked.push({ url: String(url), headers: Object.keys(options.headers) });
        return new Response("{}", { status: statusOf(String(url)) });
      },
      sleep: async () => {},
    },
  };
  return { seams, prompts, printed, said, asked };
}

/** CoinGecko takes the key at its Pro api, and refuses it at its public one. */
function asPaidKey(url) {
  return url.startsWith("https://pro-api.coingecko.com/") ? 200 : 401;
}

test("with no key saved, it lists each service as not saved and asks for each", async () => {
  const run = stage(["", "", ""]);
  const exitCode = await main([], run.seams);
  assert.equal(exitCode, 0);
  assert.deepEqual(run.printed, [
    `Api keys of LP Ranger's price services, kept in ${STORE}:`,
    "  DexTools   not saved",
    "  CoinGecko  not saved",
    "  Moralis    not saved",
  ]);
  assert.deepEqual(run.prompts, [
    "DexTools api key (Enter alone skips it): ",
    "CoinGecko api key (Enter alone skips it): ",
    "Moralis api key (Enter alone skips it): ",
  ]);
  assert.equal(fs.existsSync(STORE), false, "Enter alone saves nothing");
});

test("a key its service takes is saved with its type, and LP Ranger's own reader opens it", async () => {
  await saveEncryptedKey("moralis", "a moralis key", PASSWORD);
  const run = stage([COINGECKO_KEY, PASSWORD], asPaidKey);
  const exitCode = await main(["set", "coingecko"], run.seams);
  assert.equal(exitCode, 0, run.said.join("\n"));
  // The app's own reader, with the same password.
  assert.equal(await loadEncryptedKey("coingecko", PASSWORD), COINGECKO_KEY);
  const saved = JSON.parse(fs.readFileSync(STORE, "utf8"));
  assert.equal(saved.coingeckoKeyType, "paid");
  assert.ok(
    run.said.some((line) => line.endsWith("as a paid plan's key.")),
    run.said.join("\n"),
  );
  // Checked as a Demo key first, then as a paid plan's.
  assert.deepEqual(
    run.asked.map((request) => request.url),
    [
      "https://api.coingecko.com/api/v3/ping",
      "https://pro-api.coingecko.com/api/v3/ping",
    ],
  );
  const listing = stage([]);
  await main([], listing.seams);
  assert.ok(
    listing.printed.includes("  CoinGecko  saved, a paid plan's key"),
    listing.printed.join("\n"),
  );
  assert.ok(listing.printed.includes("  Moralis    saved"));
});

test("a key its service refuses is not saved", async () => {
  await saveEncryptedKey("moralis", "a moralis key", PASSWORD);
  const run = stage([DEXTOOLS_KEY, PASSWORD], () => 403);
  const exitCode = await main(["set", "dextools"], run.seams);
  assert.equal(exitCode, 1);
  assert.equal(await loadEncryptedKey("dextools", PASSWORD), null);
  assert.ok(
    run.said.some((line) => line.includes("DexTools refused the api key")),
    run.said.join("\n"),
  );
});

test("a password that does not open the keys already saved saves nothing", async () => {
  await saveEncryptedKey("moralis", "a moralis key", PASSWORD);
  const run = stage([DEXTOOLS_KEY, "not it", "nor this", "nor this either"]);
  const exitCode = await main(["set", "dextools"], run.seams);
  assert.equal(exitCode, 1);
  assert.equal(await loadEncryptedKey("dextools", PASSWORD), null);
  assert.ok(
    run.said.some((line) =>
      line.includes(`does not open the api keys saved in ${STORE}`),
    ),
    run.said.join("\n"),
  );
  assert.deepEqual(
    run.asked,
    [],
    "no service is asked about a key not to be saved",
  );
});

test("the password is typed, never taken from the environment", async () => {
  await saveEncryptedKey("moralis", "a moralis key", PASSWORD);
  const run = stage([DEXTOOLS_KEY, PASSWORD]);
  /*-
   *  TEST-ONLY: the variable the key store reads a password from, set to
   *  the right password and put back in the `finally`. Were it read, no
   *  password would be asked for.
   */
  const before = process.env.API_KEYS_PASSWORD;
  process.env.API_KEYS_PASSWORD = PASSWORD;
  try {
    assert.equal(await main(["set", "dextools"], run.seams), 0);
  } finally {
    if (before === undefined) delete process.env.API_KEYS_PASSWORD;
    else process.env.API_KEYS_PASSWORD = before;
  }
  assert.deepEqual(run.prompts, [
    "DexTools api key (Enter alone skips it): ",
    `Password for the api keys in ${STORE}: `,
  ]);
  assert.equal(await loadEncryptedKey("dextools", PASSWORD), DEXTOOLS_KEY);
});

test("the first key's password is typed twice, and the run says it cannot be checked", async () => {
  const run = stage([DEXTOOLS_KEY, PASSWORD, PASSWORD]);
  assert.equal(await main(["set", "dextools"], run.seams), 0);
  assert.ok(
    run.said.some((line) => line.startsWith("No api key is saved yet")),
    run.said.join("\n"),
  );
  assert.equal(await loadEncryptedKey("dextools", PASSWORD), DEXTOOLS_KEY);
});

test("check-password says whether a typed password opens every saved key", async () => {
  await saveEncryptedKey("moralis", "a moralis key", PASSWORD);
  await saveEncryptedKey("telegramBotToken", "a bot token", PASSWORD);
  const right = stage([PASSWORD]);
  assert.equal(await main(["check-password"], right.seams), 0);
  assert.deepEqual(right.printed, [
    `The password opens the 2 api keys saved in ${STORE}.`,
  ]);
  const wrong = stage(["not it"]);
  assert.equal(await main(["check-password"], wrong.seams), 1);
  assert.ok(
    wrong.said[0].startsWith(
      `That password does not open the api keys saved in ${STORE}`,
    ),
    wrong.said.join("\n"),
  );
});

test("check-password asks nothing when no key is saved", async () => {
  const run = stage([]);
  assert.equal(await main(["check-password"], run.seams), 0);
  assert.deepEqual(run.prompts, []);
  assert.deepEqual(run.printed, [`No api key is saved in ${STORE} yet.`]);
});

test("a service the tool keeps no key for is refused before anything is asked", async () => {
  const run = stage([]);
  const errors = [];
  const exitCode = await main(["set", "telegram"], {
    ...run.seams,
    writeError: (text) => errors.push(text),
  });
  assert.equal(exitCode, 1);
  assert.match(
    errors.join(""),
    /The services are dextools, coingecko, moralis\./,
  );
  assert.deepEqual(run.prompts, []);
});

test("no line it prints holds a key or the password", async () => {
  await saveEncryptedKey("moralis", "a moralis key", PASSWORD);
  const run = stage([COINGECKO_KEY, PASSWORD], asPaidKey);
  await main(["set", "coingecko"], run.seams);
  const lines = [...run.printed, ...run.said, ...run.prompts].join("\n");
  assert.ok(!lines.includes(COINGECKO_KEY), "the key is not printed");
  assert.ok(!lines.includes(PASSWORD), "the password is not printed");
});

"use strict";

/**
 * @file test/bounded-read.test.js
 * @description A read of the chain asked within the budget of attempts
 *   (`boundedRead`, src/bot/bounded-read.js): it runs on the endpoint the
 *   app's failover holds, a failure is asked again, the budget is the
 *   settings' and is taken when a read is asked, and a spent budget raises
 *   the caller's own error.
 *
 *   The settings are an operator's own, in a folder of this test's,
 *   written before anything under src/lib/ loads, since the settings'
 *   loader reads the folder's path as it loads. `setBudget` rewrites them
 *   and has the next read of the settings go to the file again, which is
 *   what a restart does.
 */

const fs = require("fs");
const path = require("path");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

const SETTINGS_DIR = makeTestTempFolder("bounded-read-settings");
const SETTINGS_FILE = path.join(SETTINGS_DIR, "bot-config-defaults.json");
fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ boundedReadRetryDelayMs: 1 }));
process.env.LP_RANGER_USER_CONFIG_DIR = SETTINGS_DIR;

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { RPC_URLS } = require("../src/lib/config");
const mergedLoader = require("../src/lib/load-merged-defaults");
const botDefaults = require("../src/lib/bot-config-defaults");
const sendTx = require("../src/bot/send-transaction");
const { boundedRead } = require("../src/bot/bounded-read");
const { withMockRpc, makeMockEthers } = require("./helpers/mock-pool-rpc");

/** Write the operator's settings, as a restart would then read them. */
function setBudget(settings) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings));
  mergedLoader._resetMemoForTests();
  botDefaults._resetMemoForTests();
}

/** The error a read raises once its budget is spent. */
class Spent extends Error {
  constructor(attempts, lastErr) {
    super(`spent after ${attempts}`, { cause: lastErr });
    this.attempts = attempts;
  }
}

/** Ask a read that fails every time, and answer with how it ended. */
async function askFailing() {
  let asked = 0;
  let spent = null;
  try {
    await boundedRead({
      tag: "test",
      label: "a read that fails",
      run: async () => {
        asked++;
        throw new Error(`refusal ${asked}`);
      },
      onExhausted: (attempts, lastErr) => {
        throw new Spent(attempts, lastErr);
      },
    });
  } catch (err) {
    spent = err;
  }
  return { asked, spent };
}

afterEach(() => setBudget({ boundedReadRetryDelayMs: 1 }));

describe("a read asked within the budget of attempts", () => {
  it("runs on the endpoint the failover holds, and answers with what it read", async () => {
    const { lib } = makeMockEthers();
    await withMockRpc(lib, async () => {
      let handed = null;
      const value = await boundedRead({
        tag: "test",
        label: "a read",
        run: async (provider) => {
          handed = provider;
          return 42;
        },
        onExhausted: () => assert.fail("the budget was not spent"),
      });
      assert.equal(value, 42);
      assert.equal(handed, sendTx.getCurrentRPC());
    });
  });

  it("asks a failed read again, and answers once it is read", async () => {
    const { lib } = makeMockEthers();
    await withMockRpc(lib, async () => {
      let asked = 0;
      const value = await boundedRead({
        tag: "test",
        label: "a read",
        run: async () => {
          asked++;
          if (asked === 1) throw new Error("refused once");
          return "read";
        },
        onExhausted: () => assert.fail("the budget was not spent"),
      });
      assert.equal(value, "read");
      assert.equal(asked, 2);
    });
  });

  it("raises the caller's own error once the budget is spent, with the last failure", async () => {
    const { lib } = makeMockEthers();
    const perEndpoint =
      botDefaults.readBotConfigDefaults().boundedReadAttemptsPerEndpoint;
    const { asked, spent } = await withMockRpc(lib, askFailing);
    assert.ok(spent instanceof Spent);
    assert.equal(asked, RPC_URLS.length * perEndpoint);
    assert.equal(spent.attempts, asked);
    assert.equal(spent.cause.message, `refusal ${asked}`);
  });

  it("takes the budget from the settings when the read is asked", async () => {
    const { lib } = makeMockEthers();
    await withMockRpc(lib, async () => {
      setBudget({
        boundedReadAttemptsPerEndpoint: 3,
        boundedReadRetryDelayMs: 1,
      });
      assert.equal((await askFailing()).asked, RPC_URLS.length * 3);
      setBudget({
        boundedReadAttemptsPerEndpoint: 1,
        boundedReadRetryDelayMs: 1,
      });
      assert.equal((await askFailing()).asked, RPC_URLS.length);
    });
  });

  it("waits the settings' delay before it asks the same endpoint again", async () => {
    const { lib } = makeMockEthers();
    // One endpoint, so every attempt after the first asks the same one.
    sendTx._resetForTests();
    sendTx.init({ urls: ["http://only-endpoint"] }, lib);
    try {
      setBudget({
        boundedReadAttemptsPerEndpoint: 3,
        boundedReadRetryDelayMs: 60,
      });
      const started = Date.now();
      const { asked } = await askFailing();
      const tookMs = Date.now() - started;
      assert.equal(asked, 3);
      // Two waits of 60 ms; a timer may fire a millisecond early.
      assert.ok(tookMs >= 110, `took ${tookMs} ms`);
    } finally {
      sendTx._resetForTests();
    }
  });
});

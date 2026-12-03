"use strict";

/**
 * @file test/price-service-figures-moved.test.js
 * @description Each figure a price service is asked by, moved off its
 *   shipped value, is the figure the code that uses it runs on.
 *
 *   The figures are settings in price-services.json, which an operator's
 *   copy can change. A test at the shipped value proves nothing of that:
 *   code with the shipped figure typed into it passes too. So every case
 *   here runs over an operator's copy that moves each figure, and drives
 *   the module that uses the figure, not the reader of the file, which
 *   has its own tests (test/price-service-settings.test.js).
 *
 *   The copy is written to a temp folder of this test's own, named to the
 *   loader before anything under src/ loads
 *   (`LP_RANGER_USER_CONFIG_DIR`). No case reaches the network: each
 *   answers the service itself.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/** Every figure, at a value that is not the shipped one. */
const MOVED = Object.freeze({
  geckoTerminal: { callsPerMinute: 3 },
  coinGecko: {
    demo: { callsPerMinute: 7 },
    paid: { callsPerMinute: 9 },
    listedPriceWithinSec: 600,
  },
  defiLlama: { atTheMinuteSec: 120, estimateWithinSec: 3600 },
  dexTools: { requestTimeoutSec: 7 },
  backoff: { retryDelaysMs: [1000, 2000], maxPenaltyMs: 3000 },
  rateWindow: { slackMs: 700 },
  keyChecks: { timeoutSec: 5 },
});

const USER_DIR = makeTestTempFolder("price-figures-moved");
fs.writeFileSync(
  path.join(USER_DIR, "price-services.json"),
  JSON.stringify(MOVED),
);
process.env.LP_RANGER_USER_CONFIG_DIR = USER_DIR;

const SHIPPED = require("../app-config/app-defaults-for-user-configurable/price-services.json");
const {
  geckoRateLimit,
  _resetForTest: _resetGeckoRateLimit,
  _WINDOW_MS,
} = require("../src/bot/gecko-rate-limit");
const backoff = require("../src/bot/price-source-backoff");
const { defiLlamaWindows } = require("../src/bot/defillama-prices");
const { listedCoinPriceNear } = require("../src/bot/coingecko-listed-history");
const {
  coinGeckoKeyApi,
  askCoinGeckoAbout,
} = require("../src/lib/coingecko-key");
const { pingMoralis } = require("../src/lib/moralis-key");
const {
  dexToolsRequest,
  _resetForTest: _resetDexTools,
} = require("../src/lib/dextools-key");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");

const COIN = "0x" + "c".repeat(40);
const MOMENT = 1_788_337_050;

let services;
let realSetTimeout;
let realTimeout;
let realFetch;

beforeEach(() => {
  /*-
   *  TEST-ONLY global swaps: a full window waits with the global
   *  `setTimeout`, a request's time limit is `AbortSignal.timeout`'s, and
   *  each service is asked with the global `fetch`; the modules take no
   *  seam for any of them. The originals are captured here and put back
   *  pristine in `afterEach`.
   */
  realSetTimeout = global.setTimeout;
  realTimeout = AbortSignal.timeout;
  realFetch = globalThis.fetch;
  _resetGeckoRateLimit();
  _resetDexTools();
});

afterEach(() => {
  services?.restore();
  services = undefined;
  global.setTimeout = realSetTimeout;
  AbortSignal.timeout = realTimeout;
  globalThis.fetch = realFetch;
  for (const service of ["coingecko", "moralis", "dextools"]) {
    setApiKey(service, null);
    setServiceEnabled(service, true);
  }
  _resetGeckoRateLimit();
  _resetDexTools();
});

/**
 * Have every time limit be up at once, and note the time each asked for.
 * @returns {number[]}  The limits asked for, in milliseconds, as they come.
 */
function limitsAskedFor() {
  const limits = [];
  AbortSignal.timeout = (ms) => {
    limits.push(ms);
    return AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
  };
  // As `fetch` does once its signal is up: it rejects with the reason.
  globalThis.fetch = (_url, options) => Promise.reject(options.signal.reason);
  return limits;
}

describe("every figure is moved off what ships", () => {
  it("so a figure typed into the code would not pass these cases", () => {
    assert.notEqual(
      MOVED.geckoTerminal.callsPerMinute,
      SHIPPED.geckoTerminal.callsPerMinute,
    );
    assert.notEqual(MOVED.rateWindow.slackMs, SHIPPED.rateWindow.slackMs);
    assert.notDeepEqual(
      MOVED.backoff.retryDelaysMs,
      SHIPPED.backoff.retryDelaysMs,
    );
    assert.notEqual(MOVED.backoff.maxPenaltyMs, SHIPPED.backoff.maxPenaltyMs);
    assert.notEqual(
      MOVED.dexTools.requestTimeoutSec,
      SHIPPED.dexTools.requestTimeoutSec,
    );
    assert.notEqual(MOVED.keyChecks.timeoutSec, SHIPPED.keyChecks.timeoutSec);
    assert.notEqual(
      MOVED.coinGecko.listedPriceWithinSec,
      SHIPPED.coinGecko.listedPriceWithinSec,
    );
    for (const keyType of ["demo", "paid"])
      assert.notEqual(
        MOVED.coinGecko[keyType].callsPerMinute,
        SHIPPED.coinGecko[keyType].callsPerMinute,
      );
    for (const window of ["atTheMinuteSec", "estimateWithinSec"])
      assert.notEqual(MOVED.defiLlama[window], SHIPPED.defiLlama[window]);
  });
});

describe("GeckoTerminal's budget and the slack of a full minute's wait", () => {
  it("are the operator's: the call after the budget waits out the minute and the slack", async () => {
    const waits = [];
    global.setTimeout = (fn, ms) => {
      waits.push(ms);
      return realSetTimeout(fn, 0);
    };
    const began = Date.now();
    for (let i = 0; i < MOVED.geckoTerminal.callsPerMinute; i++)
      await geckoRateLimit();
    assert.deepEqual(waits, [], "no wait within the budget");
    await geckoRateLimit();
    const spent = Date.now() - began;
    const whole = _WINDOW_MS + MOVED.rateWindow.slackMs;
    assert.equal(waits.length, 1, "the next call waits");
    assert.ok(
      waits[0] <= whole && waits[0] >= whole - spent - 5,
      `waited ${waits[0]} ms of ${whole}, ${spent} ms after the first call`,
    );
  });
});

describe("the pace kept with a CoinGecko key", () => {
  it("is the operator's, for each type of key", () => {
    for (const keyType of ["demo", "paid"])
      assert.equal(
        coinGeckoKeyApi(keyType).callsPerMinute,
        MOVED.coinGecko[keyType].callsPerMinute,
        keyType,
      );
  });
});

describe("the backoff's delays and its longest rest", () => {
  it("are the operator's", () => {
    backoff._setDelays(null);
    assert.deepEqual(backoff._getDelays(), MOVED.backoff.retryDelaysMs);
    const rests = [];
    for (let i = 0; i < 4; i++) rests.push(backoff.noteRefusal("key:any"));
    const expected = [1000, 2000, 3000, 3000];
    rests.forEach((rest, i) =>
      assert.ok(
        rest <= expected[i] && rest > expected[i] - 500,
        `refusal ${i + 1}: ${rest} ms, of ${expected[i]}`,
      ),
    );
  });
});

describe("how far from a past moment a price may be", () => {
  it("is the operator's, for a DefiLlama record", () => {
    assert.deepEqual(defiLlamaWindows(), MOVED.defiLlama);
  });

  it("is the operator's, for a listed coin's hourly price", async () => {
    const within = MOVED.coinGecko.listedPriceWithinSec;
    setApiKey("coingecko", "CG-a-key-nobody-holds", "paid");
    const priceNear = () => listedCoinPriceNear("someplatform", COIN, MOMENT);
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: within, price: 2 }] },
      listedBeyondSpan: true,
    });
    assert.equal(await priceNear(), 2, "at the distance it counts");
    assert.equal(services.asked[0].from, MOMENT - within);
    assert.equal(services.asked[0].to, MOMENT + within);
    services.restore();
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: within + 1, price: 2 }] },
      listedBeyondSpan: true,
    });
    assert.equal(await priceNear(), 0, "a second farther it does not");
  });
});

describe("the time a request is given to answer", () => {
  it("is the operator's, for a request to DexTools", async () => {
    const limits = limitsAskedFor();
    await assert.rejects(
      dexToolsRequest({
        plan: "trial",
        path: "/blockchain?sort=name&order=asc",
        key: "a-dextools-key-nobody-holds",
      }),
      /DexTools gave no answer within 7 seconds/,
    );
    assert.deepEqual(limits, [MOVED.dexTools.requestTimeoutSec * 1000]);
  });

  it("is the operator's, for a check of a CoinGecko key", async () => {
    const limits = limitsAskedFor();
    await assert.rejects(
      askCoinGeckoAbout("CG-a-key-nobody-holds", "paid"),
      /CoinGecko gave no answer within 5 seconds/,
    );
    assert.deepEqual(limits, [MOVED.keyChecks.timeoutSec * 1000]);
  });

  it("is the operator's, for a check of the Moralis key", async () => {
    setApiKey("moralis", "a-moralis-key");
    const limits = limitsAskedFor();
    await assert.rejects(
      pingMoralis(),
      /Moralis gave no answer within 5 seconds/,
    );
    assert.deepEqual(limits, [MOVED.keyChecks.timeoutSec * 1000]);
  });
});

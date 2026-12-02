"use strict";

/**
 * @file test/price-key-rest.test.js
 * @description The rest a price service's api key takes after its
 *   service refuses it (src/bot/price-key-rest.js).
 *
 *   A service refuses a key with http 401 or 403 when it does not take
 *   the key, and with 429 when the key has had too many requests. Asking
 *   again at once only earns another refusal. So a refused key is left
 *   unused for a time that doubles with each refusal in a row, from ten
 *   seconds up to two minutes, and the lookup goes on with the other
 *   services meanwhile. The first answer that is not a refusal ends the
 *   rest.
 *
 *   The first groups drive the rule itself. The last drives a token's
 *   price lookup with Moralis ranked first and refusing its key, with a
 *   stand-in answering as each service does
 *   (test/helpers/price-service-stand-in.js) and the clock moved by the
 *   test runner's own mock, so no case waits out a real rest.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const {
  usableKey,
  isKeyRefusal,
  restKey,
  noteKeyTaken,
  noteKeyAnswer,
} = require("../src/bot/price-key-rest");
const backoff = require("../src/bot/price-source-backoff");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const {
  fetchTokenPriceUsd,
  _resetPauseStateForTests,
  _cache,
} = require("../src/bot/price-fetcher");
const {
  setPriceServiceRankings,
  _resetPriceOrderForTests,
} = require("../src/bot/price-order");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");

const TOKEN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";

let restoreLog;
let logged;

beforeEach(() => {
  backoff._resetForTest();
  setApiKey("moralis", "a-moralis-key");
  setApiKey("coingecko", "a-coingecko-key", "paid");
  setServiceEnabled("moralis", true);
  setServiceEnabled("coingecko", true);
  logged = [];
  restoreLog = _setSinkForTests({
    log: (...a) => logged.push(format(...a)),
    warn: (...a) => logged.push(format(...a)),
  });
});

afterEach(() => {
  restoreLog();
  setApiKey("moralis", null);
  setApiKey("coingecko", null);
  backoff._resetForTest();
});

/** The seconds each "rests for" line the rule logged names, in order. */
const restsLogged = () =>
  logged
    .map((line) => /the key rests for (\d+) s/.exec(line))
    .filter((m) => m !== null)
    .map((m) => Number(m[1]));

describe("the key to send a request with", () => {
  it("is the stored key, with its type where its service has types", () => {
    assert.deepEqual(usableKey("moralis"), {
      key: "a-moralis-key",
      keyType: null,
    });
    assert.deepEqual(usableKey("coingecko"), {
      key: "a-coingecko-key",
      keyType: "paid",
    });
  });

  it("is none with no key stored, or with the key's switch off", () => {
    setApiKey("moralis", null);
    assert.equal(usableKey("moralis"), null);
    setServiceEnabled("coingecko", false);
    assert.equal(usableKey("coingecko"), null);
  });

  it("is none while the key rests after a refusal", () => {
    restKey("moralis", 401);
    assert.equal(usableKey("moralis"), null);
    assert.notEqual(usableKey("coingecko"), null, "another key is not rested");
  });
});

describe("a refusal of a key", () => {
  it("is http 401, 403 or 429, and no other status", () => {
    for (const status of [401, 403, 429])
      assert.equal(isKeyRefusal(status), true, String(status));
    for (const status of [0, 200, 400, 404, 500, 503])
      assert.equal(isKeyRefusal(status), false, String(status));
  });

  it("rests the key for a time that doubles with each one in a row, two minutes at most", () => {
    for (let i = 0; i < 6; i += 1) noteKeyAnswer("moralis", 429);
    assert.deepEqual(restsLogged(), [10, 20, 40, 80, 120, 120]);
  });

  it("names the service and the status in the log, and never the key", () => {
    noteKeyAnswer("coingecko", 403);
    const line = logged.find((l) => l.includes("rests for"));
    assert.match(line, /CoinGecko refused its API key \(status 403\)/);
    assert.ok(
      logged.every((l) => !l.includes("a-coingecko-key")),
      logged.join("\n"),
    );
  });
});

describe("an answer that is not a refusal", () => {
  it("ends the key's rest when it shows the service took the key", () => {
    for (const status of [200, 404, 400]) {
      restKey("moralis", 401);
      noteKeyAnswer("moralis", status);
      assert.notEqual(usableKey("moralis"), null, String(status));
    }
    restKey("moralis", 401);
    noteKeyTaken("moralis");
    assert.notEqual(usableKey("moralis"), null);
  });

  it("starts the count of refusals in a row again", () => {
    noteKeyAnswer("moralis", 401);
    noteKeyAnswer("moralis", 401);
    noteKeyAnswer("moralis", 200);
    noteKeyAnswer("moralis", 401);
    assert.deepEqual(restsLogged(), [10, 20, 10]);
  });

  it("changes nothing when the service itself failed, or did not answer", () => {
    restKey("moralis", 401);
    for (const status of [500, 503, 0]) {
      noteKeyAnswer("moralis", status);
      assert.equal(usableKey("moralis"), null, String(status));
    }
    backoff._resetForTest();
    noteKeyAnswer("moralis", 500);
    assert.notEqual(usableKey("moralis"), null, "a failure rests no key");
  });
});

describe("a token's price while Moralis refuses its key", () => {
  let services;

  beforeEach(() => {
    setApiKey("coingecko", null);
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: [
        "moralis",
        "coingecko",
        "defillama",
      ],
    });
    _cache.clear();
    _resetPauseStateForTests();
    _resetGeckoRateLimit();
  });

  afterEach(() => {
    services.restore();
    _resetPriceOrderForTests();
    _cache.clear();
  });

  it("comes from the next service, and Moralis is not asked again while its key rests", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    services = standInForPriceServices({
      now: { GeckoTerminal: { [TOKEN]: 3 } },
      failing: { "Moralis price now": 401 },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 3);
    assert.deepEqual(services.names(), [
      "DexScreener price now",
      "Moralis price now",
      "GeckoTerminal price now",
    ]);

    // A second lookup, its cached price put aside: the key rests.
    _cache.clear();
    services.asked.length = 0;
    assert.equal(await fetchTokenPriceUsd(TOKEN), 3);
    assert.deepEqual(services.names(), [
      "DexScreener price now",
      "GeckoTerminal price now",
    ]);

    // Once the rest is over, Moralis is asked again.
    t.mock.timers.tick(10_001);
    _cache.clear();
    services.asked.length = 0;
    await fetchTokenPriceUsd(TOKEN);
    assert.deepEqual(services.names(), [
      "DexScreener price now",
      "Moralis price now",
      "GeckoTerminal price now",
    ]);
  });
});

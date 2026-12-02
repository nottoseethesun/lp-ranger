"use strict";

/**
 * @file test/coingecko-request.test.js
 * @description Where a request to CoinGecko goes, and what happens when
 *   CoinGecko refuses the operator's key (src/bot/coingecko-request.js).
 *
 *   CoinGecko serves the prices of decentralized exchanges' pools from
 *   two places with the same requests and answers: GeckoTerminal, its
 *   public api, which takes no key, and its own api, under `/onchain`,
 *   for a caller with an api key. With a key stored and switched on,
 *   every such request goes to the api of the key's type, the key in
 *   that type's header and never in the url, at the key's own pace. A
 *   request the key is refused for is sent again without the key at
 *   once, and the key rests. A refusal that is the request's, not the
 *   key's, is answered as it comes.
 *
 *   A stand-in answers as each place does
 *   (test/helpers/price-service-stand-in.js), so no case reaches the
 *   network. The addresses and headers are read from the settings and
 *   the key store, as the module reads them.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const {
  coinGeckoPoolsRequest,
  coinGeckoKeyedRequest,
  _refusalIsTheRequests,
} = require("../src/bot/coingecko-request");
const { usableKey } = require("../src/bot/price-key-rest");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const _MAX_CALLS =
  require("../app-config/app-defaults-for-user-configurable/price-services.json")
    .geckoTerminal.callsPerMinute;
const { coinGeckoKeyApi } = require("../src/lib/coingecko-key");
const { GECKO_TERMINAL_API } = require("../src/lib/price-service-urls");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");

const TOKEN = "0xabcdef0123456789abcdef0123456789abcdef01";
const KEY = "CG-a-key-nobody-holds";
const PATH = `/simple/networks/somenetwork/token_price/${TOKEN}`;

/** The refusals CoinGecko words as the request's, not the key's. */
const REQUEST_REFUSALS = {
  "the plan does not include the request": {
    status: { error_code: 10005, error_message: "Plan Restricted" },
  },
  "the moment is older than the plan's history": {
    error: { status: { error_code: 10012, error_message: "time range" } },
  },
  "a parameter of the request is wrong": {
    status: { error_code: 10014, error_message: "Invalid Query Parameter" },
  },
  "the pools api's own refusal of an old moment": {
    errors: [{ status: "401", title: "You can only access data from …" }],
  },
};

/** The refusals CoinGecko words as the key's. */
const KEY_REFUSALS = {
  "no key was sent": { status: { error_code: 10002 } },
  "the key is of the other type": { status: { error_code: 10010 } },
  "a Demo key at the paid api": { status: { error_code: 10011 } },
  "a body with nothing to read": {},
};

let services;
let fetchedUrls;
let realFetch;
let restoreLog;
let logged;

/** Stand in for the services, and note every address asked. */
function serve(answers) {
  services = standInForPriceServices(answers);
  const standIn = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    fetchedUrls.push(String(url));
    return standIn(url, options);
  };
}

/** Hold a CoinGecko key of a type, switched on. */
function holdKey(keyType) {
  setApiKey("coingecko", KEY, keyType);
  setServiceEnabled("coingecko", true);
}

beforeEach(() => {
  /*-
   *  TEST-ONLY global swap: `serve` wraps the stand-in's own `fetch` to
   *  note each address; the real one is captured here and put back
   *  pristine in `afterEach`.
   */
  realFetch = globalThis.fetch;
  fetchedUrls = [];
  _resetGeckoRateLimit();
  logged = [];
  restoreLog = _setSinkForTests({
    log: (...a) => logged.push(format(...a)),
    warn: (...a) => logged.push(format(...a)),
  });
});

afterEach(() => {
  restoreLog();
  globalThis.fetch = realFetch;
  setApiKey("coingecko", null);
  setServiceEnabled("coingecko", true);
  _resetGeckoRateLimit();
});

describe("a request to CoinGecko with no key", () => {
  it("goes to GeckoTerminal, with no key's header", async () => {
    serve({ now: { GeckoTerminal: { [TOKEN]: 1.5 } } });
    const res = await coinGeckoPoolsRequest(PATH);
    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.attributes.token_prices[TOKEN], "1.5");
    assert.deepEqual(fetchedUrls, [`${GECKO_TERMINAL_API}${PATH}`]);
    assert.deepEqual(services.names(), ["GeckoTerminal price now"]);
  });

  it("goes there too while the key's switch is off", async () => {
    holdKey("paid");
    setServiceEnabled("coingecko", false);
    serve();
    await coinGeckoPoolsRequest(PATH);
    assert.deepEqual(services.names(), ["GeckoTerminal price now"]);
  });

  it("goes there too for a key saved with no type", async () => {
    holdKey(null);
    serve();
    await coinGeckoPoolsRequest(PATH);
    assert.deepEqual(services.names(), ["GeckoTerminal price now"]);
  });
});

describe("a request to CoinGecko with the operator's key", () => {
  for (const keyType of ["paid", "demo"])
    it(`goes to the api of a ${keyType} key, the key in that type's header`, async () => {
      holdKey(keyType);
      serve({ now: { GeckoTerminal: { [TOKEN]: 1.5 } } });
      const res = await coinGeckoPoolsRequest(PATH);
      assert.equal(res.body.data.attributes.token_prices[TOKEN], "1.5");
      const api = coinGeckoKeyApi(keyType);
      assert.deepEqual(fetchedUrls, [`${api.baseUrl}/onchain${PATH}`]);
      assert.deepEqual(
        services.asked.map((a) => [a.service, a.keyType, a.key]),
        [["CoinGecko", keyType, KEY]],
      );
    });

  it("never puts the key in an address or a log line", async () => {
    holdKey("paid");
    serve({ failing: { "CoinGecko price now": 401 } });
    await coinGeckoPoolsRequest(PATH);
    for (const text of [...fetchedUrls, ...logged])
      assert.ok(!text.includes(KEY), text);
  });
});

describe("a request CoinGecko refuses the key for", () => {
  for (const status of [401, 403, 429])
    it(`is sent again without the key at once, on http ${status}, and the key rests`, async () => {
      holdKey("paid");
      serve({
        now: { GeckoTerminal: { [TOKEN]: 1.5 } },
        failing: { "CoinGecko price now": status },
      });
      const res = await coinGeckoPoolsRequest(PATH);
      assert.equal(res.ok, true, "the answer is GeckoTerminal's");
      assert.deepEqual(services.names(), [
        "CoinGecko price now",
        "GeckoTerminal price now",
      ]);
      assert.equal(usableKey("coingecko"), null, "the key rests");
      services.asked.length = 0;
      await coinGeckoPoolsRequest(PATH);
      assert.deepEqual(services.names(), ["GeckoTerminal price now"]);
    });

  for (const [why, body] of Object.entries(KEY_REFUSALS))
    it(`is the key's when ${why}`, async () => {
      holdKey("paid");
      serve({
        failing: { "CoinGecko price now": 401 },
        failingBody: { "CoinGecko price now": body },
      });
      await coinGeckoPoolsRequest(PATH);
      assert.equal(usableKey("coingecko"), null);
      assert.equal(services.asked.length, 2);
    });
});

describe("a refusal that is the request's, not the key's", () => {
  for (const [why, body] of Object.entries(REQUEST_REFUSALS))
    it(`is answered as it comes when ${why}`, async () => {
      holdKey("paid");
      serve({
        now: { GeckoTerminal: { [TOKEN]: 1.5 } },
        failing: { "CoinGecko price now": 401 },
        failingBody: { "CoinGecko price now": body },
      });
      const res = await coinGeckoPoolsRequest(PATH);
      assert.equal(res.ok, false);
      assert.equal(res.status, 401);
      assert.deepEqual(services.names(), ["CoinGecko price now"]);
      assert.notEqual(usableKey("coingecko"), null, "the key does not rest");
    });

  it("is told from the key's by the answer's body alone", () => {
    for (const body of Object.values(REQUEST_REFUSALS))
      assert.equal(_refusalIsTheRequests(body), true, JSON.stringify(body));
    for (const body of [...Object.values(KEY_REFUSALS), null, "no", 7])
      assert.equal(_refusalIsTheRequests(body), false, JSON.stringify(body));
  });

  it("is never a refusal for too many requests, whatever its body says", async () => {
    holdKey("paid");
    serve({
      failing: { "CoinGecko price now": 429 },
      failingBody: {
        "CoinGecko price now":
          REQUEST_REFUSALS["the plan does not include the request"],
      },
    });
    await coinGeckoPoolsRequest(PATH);
    assert.equal(usableKey("coingecko"), null);
  });
});

describe("an answer that is not a refusal", () => {
  it("comes back as it is, the key still in use", async () => {
    holdKey("paid");
    for (const status of [404, 500]) {
      serve({ failing: { "CoinGecko price now": status } });
      const res = await coinGeckoPoolsRequest(PATH);
      assert.equal(res.status, status);
      assert.equal(res.ok, false);
      assert.notEqual(usableKey("coingecko"), null, String(status));
      assert.deepEqual(services.names(), ["CoinGecko price now"]);
      services.restore();
    }
  });

  it("has no body when the body is not JSON", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    });
    assert.deepEqual(await coinGeckoPoolsRequest(PATH), {
      ok: true,
      status: 200,
      body: null,
    });
  });
});

describe("the pace of requests to CoinGecko", () => {
  let realSetTimeout;
  let waits;

  beforeEach(() => {
    /*-
     *  TEST-ONLY global swap: a full window waits with the global
     *  `setTimeout`, which the limiter takes no seam for. Each wait is
     *  noted and made to pass at once; the original is put back pristine
     *  in `afterEach`.
     */
    realSetTimeout = global.setTimeout;
    waits = [];
    global.setTimeout = (fn, ms) => {
      waits.push(ms);
      return realSetTimeout(fn, 0);
    };
  });

  afterEach(() => {
    global.setTimeout = realSetTimeout;
  });

  it("is the key's own with a key, apart from GeckoTerminal's public one", async () => {
    serve();
    for (let i = 0; i < _MAX_CALLS; i += 1) await coinGeckoPoolsRequest(PATH);
    assert.deepEqual(waits, [], "the public window is full, with no wait yet");
    holdKey("paid");
    await coinGeckoPoolsRequest(PATH);
    assert.deepEqual(waits, [], "a keyed request does not wait on it");
    setApiKey("coingecko", null);
    await coinGeckoPoolsRequest(PATH);
    assert.equal(waits.length, 1, "the next request without a key does");
  });

  it("holds a key to the calls a minute of its type", async () => {
    holdKey("demo");
    const { callsPerMinute } = coinGeckoKeyApi("demo");
    serve();
    for (let i = 0; i < callsPerMinute; i += 1)
      await coinGeckoPoolsRequest(PATH);
    assert.deepEqual(waits, []);
    await coinGeckoPoolsRequest(PATH);
    assert.equal(waits.length, 1, "one more than the pace waits");
  });
});

describe("a request CoinGecko answers only with a key", () => {
  const LISTED =
    "/coins/someplatform/contract/0xabc/market_chart/range?from=1&to=3";

  it("is not made with no usable key", async () => {
    serve();
    assert.equal(await coinGeckoKeyedRequest(LISTED), null);
    assert.deepEqual(fetchedUrls, []);
  });

  it("goes to the api of the key's type, below its address", async () => {
    holdKey("paid");
    serve();
    const res = await coinGeckoKeyedRequest(LISTED);
    assert.equal(res.ok, true);
    assert.deepEqual(fetchedUrls, [
      `${coinGeckoKeyApi("paid").baseUrl}${LISTED}`,
    ]);
  });

  it("gives nothing when the key is refused, and the key rests", async () => {
    holdKey("paid");
    serve({ failing: { "CoinGecko listed coin's hourly prices": 401 } });
    assert.equal(await coinGeckoKeyedRequest(LISTED), null);
    assert.equal(usableKey("coingecko"), null);
    assert.equal(fetchedUrls.length, 1, "no second request without the key");
  });
});

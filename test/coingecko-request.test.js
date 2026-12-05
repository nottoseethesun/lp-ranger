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
 *   key's, is answered as it comes. CoinGecko's http 401 for a moment
 *   older than the history it serves is put right to 403 and logged as
 *   an incorrect code.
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
let fetched;
let realFetch;
let restoreLog;
let logged;

/** The two headers a CoinGecko key goes in, one for each type of key. */
const KEY_HEADERS = ["paid", "demo"].map((t) => coinGeckoKeyApi(t).header);

/**
 * Stand in for the services, and note every request made: its address,
 * the headers it carried and whether it follows a redirect.
 */
function serve(answers) {
  services = standInForPriceServices(answers);
  const standIn = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    fetchedUrls.push(String(url));
    fetched.push({
      url: String(url),
      headers: options?.headers ?? {},
      redirect: options?.redirect,
    });
    return standIn(url, options);
  };
}

/** Whether a request carried a CoinGecko key in either of its headers. */
const carriedKey = (request) =>
  KEY_HEADERS.some((header) => request.headers[header] !== undefined);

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
  fetched = [];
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
    assert.equal(carriedKey(fetched[0]), false);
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

  it("follows no redirect, which would carry the key to another address", async () => {
    holdKey("paid");
    serve({ now: { GeckoTerminal: { [TOKEN]: 1.5 } } });
    await coinGeckoPoolsRequest(PATH);
    assert.equal(carriedKey(fetched[0]), true);
    assert.equal(fetched[0].redirect, "error");
  });

  it("never sends the key to GeckoTerminal, which takes none", async () => {
    holdKey("paid");
    serve({
      now: { GeckoTerminal: { [TOKEN]: 1.5 } },
      failing: { "CoinGecko price now": 401 },
    });
    await coinGeckoPoolsRequest(PATH);
    assert.equal(fetched.length, 2);
    assert.equal(fetched[1].url, `${GECKO_TERMINAL_API}${PATH}`);
    assert.equal(carriedKey(fetched[1]), false);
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

  /*-
   *  A key sent to the other type's api, as after a change of plan, is
   *  answered with http 400 and one of CoinGecko's codes for a key. Taken
   *  as an answer, it would stop every CoinGecko lookup, where an install
   *  with no key at all is answered by GeckoTerminal.
   */
  for (const why of [
    "the key is of the other type",
    "a Demo key at the paid api",
    "no key was sent",
  ])
    it(`is the key's on http 400 when ${why}, and GeckoTerminal answers`, async () => {
      holdKey("paid");
      serve({
        now: { GeckoTerminal: { [TOKEN]: 1.5 } },
        failing: { "CoinGecko price now": 400 },
        failingBody: { "CoinGecko price now": KEY_REFUSALS[why] },
      });
      const res = await coinGeckoPoolsRequest(PATH);
      assert.equal(res.ok, true, "the answer is GeckoTerminal's");
      assert.deepEqual(services.names(), [
        "CoinGecko price now",
        "GeckoTerminal price now",
      ]);
      assert.equal(usableKey("coingecko"), null, "the key rests");
    });

  it("gives nothing for a request only a key gets, on such a 400", async () => {
    holdKey("paid");
    const listed = "CoinGecko listed coin's hourly prices";
    serve({
      failing: { [listed]: 400 },
      failingBody: { [listed]: KEY_REFUSALS["the key is of the other type"] },
    });
    const answer = await coinGeckoKeyedRequest(
      `/coins/someplatform/contract/${TOKEN}/market_chart/range?from=1&to=2`,
    );
    assert.equal(answer, null);
    assert.deepEqual(services.names(), [listed]);
    assert.equal(usableKey("coingecko"), null, "the key rests");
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

/**
 * CoinGecko's answers to a moment older than the history it serves, by
 * where each came from: its own api with the key, and GeckoTerminal.
 */
const PAST_PLAN_HISTORY = {
  CoinGecko: {
    status: {
      timestamp: "2026-12-05T19:45:15.663Z",
      error_code: 401,
      error_message:
        "You can only access data from the past 180 days. To access data beyond 180 days, please upgrade to the Analyst plan or above. Learn more: https://docs.coingecko.com/reference/pool-ohlcv-contract-address",
    },
  },
  GeckoTerminal: {
    errors: [
      {
        status: "401",
        title:
          "You can only access data from the past 180 days with Public API. To access data beyond 180 days, please upgrade to the Analyst plan or above. Learn more: https://docs.coingecko.com/reference/pool-ohlcv-contract-address",
      },
    ],
  },
};

/** A request for a pool's minute candle, where CoinGecko gives that answer. */
const CANDLE_PATH =
  "/networks/somenetwork/pools/0x1234567890abcdef1234567890abcdef12345678/ohlcv/minute?before_timestamp=1700000000&limit=1&token=base";

/** Whether a line logged the incorrect 401 of a place, naming the 403. */
const loggedTheCorrection = (place) =>
  logged.some(
    (line) =>
      line.includes(
        `${place} answered with an incorrect http error code: 401 (Unauthorized)`,
      ) && line.includes("The correct code is 403 (Forbidden)"),
  );

describe("an answer CoinGecko gives an incorrect http error code", () => {
  /*-
   *  CoinGecko answers a moment older than the history it serves with
   *  http 401, which says a valid key is missing, though the key is
   *  valid. The correct code is 403: the request is refused for what it
   *  asks. Taken as a refusal of the key, it would rest a valid key at
   *  every old moment a lookup asks about.
   */
  it("is put right to 403 at CoinGecko's own api, and the key stays in use", async () => {
    holdKey("paid");
    serve({
      failing: { "CoinGecko minute candle": 401 },
      failingBody: { "CoinGecko minute candle": PAST_PLAN_HISTORY.CoinGecko },
    });
    const res = await coinGeckoPoolsRequest(CANDLE_PATH);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, PAST_PLAN_HISTORY.CoinGecko, "its reply");
    assert.deepEqual(services.names(), ["CoinGecko minute candle"]);
    assert.notEqual(usableKey("coingecko"), null, "the key does not rest");
    assert.ok(loggedTheCorrection("CoinGecko"), logged.join("\n"));
    services.asked.length = 0;
    await coinGeckoPoolsRequest(PATH);
    assert.deepEqual(services.names(), ["CoinGecko price now"]);
  });

  it("is put right to 403 at GeckoTerminal too, its reply logged", async () => {
    serve({
      failing: { "GeckoTerminal minute candle": 401 },
      failingBody: {
        "GeckoTerminal minute candle": PAST_PLAN_HISTORY.GeckoTerminal,
      },
    });
    const res = await coinGeckoPoolsRequest(CANDLE_PATH);
    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, PAST_PLAN_HISTORY.GeckoTerminal, "its reply");
    assert.ok(loggedTheCorrection("GeckoTerminal"), logged.join("\n"));
    assert.ok(
      logged.some((line) =>
        line.includes("You can only access data from the past 180 days"),
      ),
      logged.join("\n"),
    );
  });

  for (const [why, message] of [
    ["in other words", "Invalid API Key"],
    [
      "the same words in other case",
      "you can only access data from the past 180 days.",
    ],
  ])
    it(`keeps its 401 when CoinGecko's message is ${why}, and the key rests`, async () => {
      holdKey("paid");
      serve({
        failing: { "CoinGecko minute candle": 401 },
        failingBody: {
          "CoinGecko minute candle": {
            status: { error_code: 401, error_message: message },
          },
        },
      });
      await coinGeckoPoolsRequest(CANDLE_PATH);
      assert.equal(usableKey("coingecko"), null, "the key rests");
      assert.deepEqual(services.names(), [
        "CoinGecko minute candle",
        "GeckoTerminal minute candle",
      ]);
      assert.equal(loggedTheCorrection("CoinGecko"), false);
    });
});

describe("an answer that is not a refusal", () => {
  it("is a 400 that carries no code of CoinGecko's, or one of the request's", async () => {
    /*-
     *  CoinGecko could not take the request. That says nothing against
     *  the key, so the key stays in use and nothing is sent again.
     */
    holdKey("paid");
    for (const body of [
      {},
      { error: "invalid vs_currency" },
      REQUEST_REFUSALS["a parameter of the request is wrong"],
      REQUEST_REFUSALS["the pools api's own refusal of an old moment"],
    ]) {
      serve({
        failing: { "CoinGecko price now": 400 },
        failingBody: { "CoinGecko price now": body },
      });
      const res = await coinGeckoPoolsRequest(PATH);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.notEqual(usableKey("coingecko"), null, JSON.stringify(body));
      assert.deepEqual(services.names(), ["CoinGecko price now"]);
      services.restore();
    }
  });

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

  it("keeps a body that is not JSON as its text, so an error's reply can be logged", async () => {
    globalThis.fetch = async () =>
      new Response("<html>Bad Gateway</html>", { status: 502 });
    assert.deepEqual(await coinGeckoPoolsRequest(PATH), {
      ok: false,
      status: 502,
      body: "<html>Bad Gateway</html>",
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

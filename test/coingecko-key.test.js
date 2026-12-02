"use strict";

/**
 * @file test/coingecko-key.test.js
 * @description The CoinGecko api key: its two types, where a key of each
 *   is taken, and how CoinGecko is asked about a key
 *   (src/lib/coingecko-key.js).
 *
 *   CoinGecko gives a free Demo key and keys of its paid plans, and takes
 *   each at an api of its own, in a header of its own. A key sent to the
 *   other type's api is refused. So a new key's type is found by asking
 *   CoinGecko about it as each type in turn, and the type is kept beside
 *   the key.
 *
 *   The types and headers are the key store's of crypto-price-fetchers;
 *   the addresses are LP Ranger's setting, and one case holds the two to
 *   each other. Each case answers CoinGecko's ping itself, so none
 *   reaches the network.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { COINGECKO_KEY_TYPES } = require("crypto-price-fetchers/api-key-store");
const {
  COINGECKO_KEY_TYPE_NAMES,
  coinGeckoKeyApi,
  coinGeckoKeyTypeOf,
  pingCoinGecko,
} = require("../src/lib/coingecko-key");
const { setApiKey } = require("../src/lib/api-key-holder");
const SHIPPED =
  require("../app-config/app-defaults-for-user-configurable/price-services.json").coinGecko;

const KEY = "CG-a-key-nobody-holds";

/**
 * A ping answered with the status `statusFor` gives its address, noting
 * what was asked. The answer is a real `Response`, which the key store's
 * check reads whole.
 */
function pingAnswering(statusFor) {
  const asked = [];
  const fetch = async (url, options) => {
    asked.push({ url: String(url), headers: options.headers });
    return new Response("{}", { status: statusFor(String(url)) });
  };
  return { asked, fetch };
}

describe("the types a CoinGecko key comes in", () => {
  it("are a Demo key and a paid plan's key, asked about in that order", () => {
    assert.deepEqual(COINGECKO_KEY_TYPE_NAMES, ["demo", "paid"]);
  });

  it("are each taken at an address and in a header of their own", () => {
    const demo = coinGeckoKeyApi("demo");
    const paid = coinGeckoKeyApi("paid");
    assert.notEqual(demo.baseUrl, paid.baseUrl);
    assert.notEqual(demo.header, paid.header);
    for (const [keyType, api] of [
      ["demo", demo],
      ["paid", paid],
    ]) {
      assert.equal(api.baseUrl, SHIPPED[keyType].baseUrl);
      assert.equal(api.callsPerMinute, SHIPPED[keyType].callsPerMinute);
      assert.equal(api.header, COINGECKO_KEY_TYPES[keyType].header);
    }
  });

  it("have the address the key store checks a key of that type at", () => {
    for (const keyType of COINGECKO_KEY_TYPE_NAMES)
      assert.equal(
        SHIPPED[keyType].baseUrl,
        COINGECKO_KEY_TYPES[keyType].base,
        keyType,
      );
  });

  it("keep a key under the plan's own limit", () => {
    assert.ok(SHIPPED.demo.callsPerMinute < 100, "a Demo key's 100 a minute");
    assert.ok(SHIPPED.paid.callsPerMinute < 300, "the Basic plan's 300");
  });

  it("have no api for a type CoinGecko does not give, or for none", () => {
    for (const keyType of [null, undefined, "", "pro", "free"])
      assert.equal(coinGeckoKeyApi(keyType), null, String(keyType));
  });
});

describe("the type of a new CoinGecko key", () => {
  it("is demo when CoinGecko takes it as a Demo key, asked about first", async () => {
    const ping = pingAnswering(() => 200);
    assert.equal(await coinGeckoKeyTypeOf(KEY, { fetch: ping.fetch }), "demo");
    assert.equal(ping.asked.length, 1);
    assert.equal(ping.asked[0].url, `${SHIPPED.demo.baseUrl}/ping`);
    assert.equal(ping.asked[0].headers[COINGECKO_KEY_TYPES.demo.header], KEY);
  });

  it("is paid when it is refused as a Demo key and taken as a paid plan's", async () => {
    const ping = pingAnswering((url) =>
      url.startsWith(SHIPPED.paid.baseUrl) ? 200 : 401,
    );
    assert.equal(await coinGeckoKeyTypeOf(KEY, { fetch: ping.fetch }), "paid");
    assert.deepEqual(
      ping.asked.map((a) => a.url),
      [`${SHIPPED.demo.baseUrl}/ping`, `${SHIPPED.paid.baseUrl}/ping`],
    );
    assert.equal(ping.asked[1].headers[COINGECKO_KEY_TYPES.paid.header], KEY);
    assert.ok(
      ping.asked.every((a) => !a.url.includes(KEY)),
      "the key is in a header, never in an address",
    );
  });

  it("is none when CoinGecko refuses the key as each", async () => {
    const ping = pingAnswering(() => 401);
    assert.equal(await coinGeckoKeyTypeOf(KEY, { fetch: ping.fetch }), null);
    assert.equal(ping.asked.length, 2);
  });

  it("is not told when CoinGecko cannot be asked, or answers neither way", async () => {
    await assert.rejects(
      coinGeckoKeyTypeOf(KEY, { fetch: pingAnswering(() => 429).fetch }),
      /CoinGecko answered with status 429/,
    );
    await assert.rejects(
      coinGeckoKeyTypeOf(KEY, {
        fetch: async () => {
          throw new Error("getaddrinfo ENOTFOUND");
        },
      }),
    );
  });
});

describe("asking CoinGecko about the key held", () => {
  let realFetch;

  beforeEach(() => {
    /*-
     *  TEST-ONLY global swap: the ping is sent with the global `fetch`,
     *  which the module takes no seam for. Put back pristine in
     *  `afterEach`.
     */
    realFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    setApiKey("coingecko", null);
  });

  it("answers nothing with no key held, and asks nothing", async () => {
    const ping = pingAnswering(() => 200);
    globalThis.fetch = ping.fetch;
    assert.equal(await pingCoinGecko(), null);
    assert.deepEqual(ping.asked, []);
  });

  it("pings the api of the key's type, the key in that type's header", async () => {
    for (const keyType of COINGECKO_KEY_TYPE_NAMES) {
      setApiKey("coingecko", KEY, keyType);
      const ping = pingAnswering(() => 200);
      globalThis.fetch = ping.fetch;
      assert.equal(await pingCoinGecko(), "valid");
      assert.equal(ping.asked[0].url, `${SHIPPED[keyType].baseUrl}/ping`);
      assert.equal(
        ping.asked[0].headers[COINGECKO_KEY_TYPES[keyType].header],
        KEY,
      );
    }
  });

  it("tells a key out of calls from a key CoinGecko does not take", async () => {
    setApiKey("coingecko", KEY, "paid");
    for (const [status, state] of [
      [429, "quota"],
      [401, "invalid"],
      [403, "invalid"],
      [400, "invalid"],
    ]) {
      globalThis.fetch = pingAnswering(() => status).fetch;
      assert.equal(await pingCoinGecko(), state, String(status));
    }
  });

  it("calls a key held with no type invalid, without asking", async () => {
    setApiKey("coingecko", KEY);
    const ping = pingAnswering(() => 200);
    globalThis.fetch = ping.fetch;
    assert.equal(await pingCoinGecko(), "invalid");
    assert.deepEqual(ping.asked, []);
  });
});

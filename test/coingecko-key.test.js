"use strict";

/**
 * @file test/coingecko-key.test.js
 * @description The CoinGecko api key: its two types, where a key of each
 *   is taken, and how CoinGecko is asked about a key
 *   (src/lib/coingecko-key.js, and the server's finding of a new key's
 *   type, src/server/api-key-save.js).
 *
 *   CoinGecko gives a free Demo key and keys of its paid plans, and takes
 *   each at an api of its own, in a header of its own. A key sent to the
 *   other type's api is refused. So a new key's type is found by asking
 *   CoinGecko about it as each type in turn, and the type is kept beside
 *   the key.
 *
 *   An answer about a key is one of three: CoinGecko takes it, refuses
 *   it, or has had too many requests. Anything else, a failure of
 *   CoinGecko's own or no answer in time, says nothing of the key and is
 *   thrown, never told as a refusal.
 *
 *   The types and headers are the key store's of crypto-price-fetchers;
 *   the addresses are LP Ranger's setting, and one case holds the two to
 *   each other. Each case answers CoinGecko's ping itself, so none
 *   reaches the network.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");
const { _setSinkForTests } = require("../src/lib/log");

const { COINGECKO_KEY_TYPES } = require("crypto-price-fetchers/api-key-store");
const {
  COINGECKO_KEY_TYPE_NAMES,
  coinGeckoKeyApi,
  askCoinGeckoAbout,
  pingCoinGecko,
} = require("../src/lib/coingecko-key");
const { coinGeckoKeyTypeOf } = require("../src/server/api-key-save");
const { setApiKey } = require("../src/lib/api-key-holder");
const SHIPPED = require("../app-config/app-defaults-for-user-configurable/price-services.json");

const KEY = "CG-a-key-nobody-holds";

/** CoinGecko's settings as shipped. */
const COINGECKO = SHIPPED.coinGecko;

/**
 * A ping answered with the status `statusFor` gives its address, noting
 * what was asked. The answer is a real `Response`, which the request's
 * time limit reads whole.
 */
function pingAnswering(statusFor) {
  const asked = [];
  const fetch = async (url, options) => {
    asked.push({
      url: String(url),
      headers: options.headers,
      redirect: options.redirect,
    });
    return new Response("{}", { status: statusFor(String(url)) });
  };
  return { asked, fetch };
}

let realFetch;

beforeEach(() => {
  /*-
   *  TEST-ONLY global swap: CoinGecko is asked with the global `fetch`,
   *  which the module takes no seam for. Put back pristine in
   *  `afterEach`.
   */
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setApiKey("coingecko", null);
});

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
      assert.equal(api.baseUrl, COINGECKO[keyType].baseUrl);
      assert.equal(api.callsPerMinute, COINGECKO[keyType].callsPerMinute);
      assert.equal(api.header, COINGECKO_KEY_TYPES[keyType].header);
    }
  });

  it("have the address the key store checks a key of that type at", () => {
    for (const keyType of COINGECKO_KEY_TYPE_NAMES)
      assert.equal(
        COINGECKO[keyType].baseUrl,
        COINGECKO_KEY_TYPES[keyType].base,
        keyType,
      );
  });

  it("keep a key under the plan's own limit", () => {
    assert.ok(COINGECKO.demo.callsPerMinute < 100, "a Demo key's 100 a minute");
    assert.ok(COINGECKO.paid.callsPerMinute < 300, "the Basic plan's 300");
  });

  it("have no api for a type CoinGecko does not give, or for none", () => {
    for (const keyType of [null, undefined, "", "pro", "free"])
      assert.equal(coinGeckoKeyApi(keyType), null, String(keyType));
  });
});

describe("asking CoinGecko whether it takes a key as a type", () => {
  it("pings that type's own address, the key in that type's header", async () => {
    for (const keyType of COINGECKO_KEY_TYPE_NAMES) {
      const ping = pingAnswering(() => 200);
      globalThis.fetch = ping.fetch;
      assert.equal(await askCoinGeckoAbout(KEY, keyType), "valid");
      assert.equal(ping.asked.length, 1);
      assert.equal(ping.asked[0].url, `${COINGECKO[keyType].baseUrl}/ping`);
      assert.equal(
        ping.asked[0].headers[COINGECKO_KEY_TYPES[keyType].header],
        KEY,
      );
      assert.equal(ping.asked[0].url.includes(KEY), false, "never in the url");
    }
  });

  it("follows no redirect, which would carry the key to another address", async () => {
    const ping = pingAnswering(() => 200);
    globalThis.fetch = ping.fetch;
    await askCoinGeckoAbout(KEY, "paid");
    assert.equal(ping.asked[0].redirect, "error");
  });

  it("tells a key CoinGecko refuses from one that is out of calls", async () => {
    for (const [status, state] of [
      [429, "quota"],
      [401, "invalid"],
      [403, "invalid"],
      [400, "invalid"],
    ]) {
      globalThis.fetch = pingAnswering(() => status).fetch;
      assert.equal(await askCoinGeckoAbout(KEY, "paid"), state, String(status));
    }
  });

  it("logs CoinGecko's reply to a refusal, which says why, with the key taken out", async () => {
    const logged = [];
    const keep = (...a) => logged.push(format(...a));
    const restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          status: { error_code: 10010, error_message: `Invalid key ${KEY}` },
        }),
        { status: 401 },
      );
    try {
      assert.equal(await askCoinGeckoAbout(KEY, "paid"), "invalid");
    } finally {
      restoreLog();
    }
    assert.ok(
      logged.some(
        (l) =>
          l.includes("as paid answered status 401, its reply:") &&
          l.includes('"error_message":"Invalid key [key]"'),
      ),
      logged.join("\n"),
    );
    assert.ok(
      logged.every((l) => !l.includes(KEY)),
      logged.join("\n"),
    );
  });

  it("does not call a failure of CoinGecko's own a refusal of the key", async () => {
    for (const status of [500, 502, 503, 404]) {
      globalThis.fetch = pingAnswering(() => status).fetch;
      await assert.rejects(
        askCoinGeckoAbout(KEY, "paid"),
        (err) => {
          assert.equal(err.status, status);
          assert.match(err.message, /answered the check of the key with/);
          return true;
        },
        String(status),
      );
    }
  });

  it("throws when CoinGecko cannot be reached", async () => {
    globalThis.fetch = async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    };
    await assert.rejects(askCoinGeckoAbout(KEY, "demo"), /ENOTFOUND/);
  });

  it("gives the request the time a key check is given, and no longer", async (t) => {
    /*-
     *  TEST-ONLY global swap: the time limit is `AbortSignal.timeout`'s,
     *  which no mocked clock moves. For this case it is replaced by one
     *  that notes the time asked for and is up at once; `t.after` puts
     *  the real one back.
     */
    const realTimeout = AbortSignal.timeout;
    let limitMs = null;
    AbortSignal.timeout = (ms) => {
      limitMs = ms;
      return AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
    };
    t.after(() => {
      AbortSignal.timeout = realTimeout;
    });
    // As `fetch` does once its signal is up: it rejects with the reason.
    globalThis.fetch = (_url, options) => Promise.reject(options.signal.reason);
    await assert.rejects(
      askCoinGeckoAbout(KEY, "paid"),
      /CoinGecko gave no answer within 15 seconds/,
    );
    assert.equal(limitMs, SHIPPED.keyChecks.timeoutSec * 1000);
  });
});

describe("the type of a new CoinGecko key", () => {
  it("is demo when CoinGecko takes it as a Demo key, asked about first", async () => {
    const ping = pingAnswering(() => 200);
    globalThis.fetch = ping.fetch;
    assert.equal(await coinGeckoKeyTypeOf(KEY), "demo");
    assert.equal(ping.asked.length, 1);
    assert.equal(ping.asked[0].url, `${COINGECKO.demo.baseUrl}/ping`);
    assert.equal(ping.asked[0].headers[COINGECKO_KEY_TYPES.demo.header], KEY);
  });

  it("is paid when it is refused as a Demo key and taken as a paid plan's", async () => {
    const ping = pingAnswering((url) =>
      url.startsWith(COINGECKO.paid.baseUrl) ? 200 : 401,
    );
    globalThis.fetch = ping.fetch;
    assert.equal(await coinGeckoKeyTypeOf(KEY), "paid");
    assert.deepEqual(
      ping.asked.map((a) => a.url),
      [`${COINGECKO.demo.baseUrl}/ping`, `${COINGECKO.paid.baseUrl}/ping`],
    );
    assert.equal(ping.asked[1].headers[COINGECKO_KEY_TYPES.paid.header], KEY);
    assert.ok(
      ping.asked.every((a) => !a.url.includes(KEY)),
      "the key is in a header, never in an address",
    );
  });

  it("is none when CoinGecko refuses the key as each", async () => {
    const ping = pingAnswering(() => 401);
    globalThis.fetch = ping.fetch;
    assert.equal(await coinGeckoKeyTypeOf(KEY), null);
    assert.equal(ping.asked.length, 2);
  });

  it("is still found as paid when the Demo api cannot be asked", async () => {
    /*-
     *  CoinGecko's public api fails, has had too many requests, or does
     *  not answer: none of them says the key is not a paid plan's, so
     *  the paid api is asked all the same.
     */
    for (const demoAnswers of [500, 503, 429]) {
      const ping = pingAnswering((url) =>
        url.startsWith(COINGECKO.paid.baseUrl) ? 200 : demoAnswers,
      );
      globalThis.fetch = ping.fetch;
      assert.equal(await coinGeckoKeyTypeOf(KEY), "paid", String(demoAnswers));
      assert.equal(ping.asked.length, 2);
    }
    globalThis.fetch = async (url) => {
      if (String(url).startsWith(COINGECKO.paid.baseUrl))
        return new Response("{}", { status: 200 });
      throw new Error("getaddrinfo ENOTFOUND");
    };
    assert.equal(await coinGeckoKeyTypeOf(KEY), "paid");
  });

  it("is not told when no type took the key and one could not be asked", async () => {
    globalThis.fetch = pingAnswering((url) =>
      url.startsWith(COINGECKO.paid.baseUrl) ? 401 : 503,
    ).fetch;
    await assert.rejects(
      coinGeckoKeyTypeOf(KEY),
      /CoinGecko answered the check of the key with 503/,
    );
    globalThis.fetch = pingAnswering(() => 429).fetch;
    await assert.rejects(
      coinGeckoKeyTypeOf(KEY),
      /CoinGecko answered that it has had too many requests/,
    );
    globalThis.fetch = async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    };
    await assert.rejects(coinGeckoKeyTypeOf(KEY), /ENOTFOUND/);
  });
});

describe("asking CoinGecko about the key held", () => {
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
      assert.equal(ping.asked[0].url, `${COINGECKO[keyType].baseUrl}/ping`);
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

  it("throws, and calls nothing invalid, when CoinGecko itself fails", async () => {
    setApiKey("coingecko", KEY, "paid");
    globalThis.fetch = pingAnswering(() => 503).fetch;
    await assert.rejects(pingCoinGecko(), (err) => err.status === 503);
  });

  it("calls a key held with no type invalid, without asking", async () => {
    setApiKey("coingecko", KEY);
    const ping = pingAnswering(() => 200);
    globalThis.fetch = ping.fetch;
    assert.equal(await pingCoinGecko(), "invalid");
    assert.deepEqual(ping.asked, []);
  });
});

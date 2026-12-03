/**
 * @file test/price-fetcher.test.js
 * @description Unit tests for the price-fetcher module: a token's price
 *   now, with its cache, and the read of one GeckoTerminal candle.
 *
 *   No case holds a key, so a price now is asked of the three services
 *   that need none, in the shipped order: DexScreener, then GeckoTerminal,
 *   then DefiLlama. The order itself, and what an operator's ranking does
 *   to it, is test/price-sources-current.test.js's.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const {
  fetchTokenPriceUsd,
  fetchHistoricalPriceGecko,
  _cache,
} = require("../src/bot/price-fetcher");
const { candleCloseAt } = require("../src/bot/gecko-candles");
const { getPriceCacheTtlMs } = require("../src/bot/price-fetcher-gate");
const { _fetchDexScreener } = require("../src/bot/price-sources-current");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");

// ── helpers ──────────────────────────────────────────────────────────────────

const TOKEN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
// GeckoTerminal's id for the chain these fixtures sit on.
const NETWORK = "pulsechain";

/** The base token's minute candle on that network, the read most cases make. */
const baseCandle = (pool, ts) =>
  candleCloseAt(pool, ts, "base", NETWORK, "minute");

/** Save and restore the real global fetch around every test. */
let _originalFetch;

/**
 * Build a mock fetch that returns the given JSON body.
 * @param {object} body   - Response body.
 * @param {number} [status=200] - HTTP status code.
 * @returns {Function} A mock fetch function.
 */
function mockFetch(body, status = 200) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

/**
 * Build a mock fetch that rejects with an error.
 * @param {string} message - Error message.
 * @returns {Function} A mock fetch function.
 */
function _mockFetchError(message) {
  return async () => {
    throw new Error(message);
  };
}

// ── setup / teardown ─────────────────────────────────────────────────────────

beforeEach(() => {
  /*-
   *  TEST-ONLY global swap: the cases below replace `fetch`, because the
   *  price sources ask their services through the global one and offer
   *  no seam for another. The original is captured here and restored
   *  pristine in `afterEach`, after each case's call.
   */
  _originalFetch = globalThis.fetch;
  _cache.clear();
  _resetGeckoRateLimit();
});

afterEach(() => {
  globalThis.fetch = _originalFetch;
  _cache.clear();
  _resetGeckoRateLimit();
});

// ── DexScreener success ──────────────────────────────────────────────────────

describe("DexScreener success", () => {
  it("returns priceUsd from highest-liquidity PulseChain pair", async () => {
    globalThis.fetch = mockFetch({
      pairs: [
        {
          chainId: "pulsechain",
          baseToken: { address: TOKEN },
          priceUsd: "0.50",
          liquidity: { usd: 1000 },
        },
        {
          chainId: "pulsechain",
          baseToken: { address: TOKEN },
          priceUsd: "0.55",
          liquidity: { usd: 50000 },
        },
        {
          chainId: "ethereum",
          baseToken: { address: TOKEN },
          priceUsd: "9.99",
          liquidity: { usd: 999999 },
        },
      ],
    });

    const price = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(
      price,
      0.55,
      "should pick the highest-liquidity PulseChain pair",
    );
  });

  it("returns price from _fetchDexScreener directly", async () => {
    globalThis.fetch = mockFetch({
      pairs: [
        {
          chainId: "pulsechain",
          baseToken: { address: TOKEN },
          priceUsd: "1.23",
          liquidity: { usd: 5000 },
        },
      ],
    });

    const price = await _fetchDexScreener(TOKEN, "pulsechain");
    assert.strictEqual(price, 1.23);
  });
});

// ── DexScreener → GeckoTerminal fallback ─────────────────────────────────────

describe("DexScreener has no price, GeckoTerminal has one", () => {
  it("falls through to GeckoTerminal", async () => {
    const services = standInForPriceServices({
      now: { GeckoTerminal: { [TOKEN]: 2.34 } },
    });
    const price = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(price, 2.34, "should fall through to GeckoTerminal");
    assert.deepStrictEqual(services.names(), [
      "DexScreener price now",
      "GeckoTerminal price now",
    ]);
  });
});

// ── Every service fails ──────────────────────────────────────────────────────

describe("Every service fails", () => {
  it("returns 0 when no service that needs no key can be reached", async () => {
    let callCount = 0;

    globalThis.fetch = async () => {
      callCount += 1;
      throw new Error(`network error ${callCount}`);
    };

    const price = await fetchTokenPriceUsd(TOKEN);

    assert.strictEqual(price, 0, "should return 0 when all sources fail");
    assert.strictEqual(callCount, 3, "should have attempted all three");
  });

  it("returns 0 when none returns usable data", async () => {
    globalThis.fetch = mockFetch({ data: { attributes: {} } });

    const price = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(price, 0);
  });
});

// ── Cache hit ────────────────────────────────────────────────────────────────

describe("Cache hit", () => {
  it("second call returns cached value without fetch", async () => {
    const services = standInForPriceServices({
      dexScreenerChain: NETWORK,
      now: { DexScreener: { [TOKEN]: 1.11 } },
    });

    const price1 = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(price1, 1.11);
    assert.strictEqual(services.asked.length, 1);

    const price2 = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(price2, 1.11, "should return cached value");
    assert.strictEqual(services.asked.length, 1, "should not have asked again");
  });

  it("cache key is case-insensitive on token address", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        data: {
          attributes: {
            token_prices: { [TOKEN.toLowerCase()]: "2.22" },
          },
        },
      }),
    });

    await fetchTokenPriceUsd(TOKEN.toLowerCase());
    const price = await fetchTokenPriceUsd(TOKEN.toUpperCase());
    assert.strictEqual(price, 2.22, "should hit cache regardless of case");
  });
});

// ── Cache expiry ─────────────────────────────────────────────────────────────

describe("Cache expiry", () => {
  it("after TTL, fetches again", async () => {
    const now = { DexScreener: { [TOKEN]: 1 } };
    const services = standInForPriceServices({
      dexScreenerChain: NETWORK,
      now,
    });

    const price1 = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(price1, 1.0);
    assert.strictEqual(services.asked.length, 1);

    // Manually expire the cache entry by backdating its timestamp.
    const key = `pulsechain-${TOKEN.toLowerCase()}`;
    const entry = _cache.get(key);
    entry.ts = Date.now() - getPriceCacheTtlMs() - 1;
    now.DexScreener[TOKEN] = 2;

    const price2 = await fetchTokenPriceUsd(TOKEN);
    assert.strictEqual(price2, 2.0, "should fetch fresh price after TTL");
    assert.strictEqual(services.asked.length, 2, "should have asked again");
  });
});

// ── One GeckoTerminal candle ────────────────────────────────────────────────

const POOL = "0x1234567890abcdef1234567890abcdef12345678";
const TIMESTAMP = 1700000000;

describe("GeckoTerminal candleCloseAt", () => {
  it("returns close price from a valid OHLCV candle", async () => {
    globalThis.fetch = mockFetch({
      data: {
        attributes: {
          ohlcv_list: [[1700000000, 0.1, 0.12, 0.09, 0.11, 50000]],
        },
      },
    });

    const price = await baseCandle(POOL, TIMESTAMP);
    assert.strictEqual(price, 0.11, "should return close price (index 4)");
  });

  it("returns 0 on HTTP error", async () => {
    globalThis.fetch = mockFetch({}, 500);

    const price = await baseCandle(POOL, TIMESTAMP);
    assert.strictEqual(price, 0);
  });

  it("returns 0 when ohlcv_list is empty", async () => {
    globalThis.fetch = mockFetch({
      data: { attributes: { ohlcv_list: [] } },
    });

    const price = await baseCandle(POOL, TIMESTAMP);
    assert.strictEqual(price, 0);
  });

  it("returns 0 when response has no attributes", async () => {
    globalThis.fetch = mockFetch({ data: {} });

    const price = await baseCandle(POOL, TIMESTAMP);
    assert.strictEqual(price, 0);
  });

  it("returns 0 on network error", async () => {
    globalThis.fetch = _mockFetchError("network timeout");

    const price = await baseCandle(POOL, TIMESTAMP);
    assert.strictEqual(price, 0);
  });

  it("returns 0 when close price is NaN", async () => {
    globalThis.fetch = mockFetch({
      data: {
        attributes: {
          ohlcv_list: [[1700000000, 0.1, 0.12, 0.09, "bad", 50000]],
        },
      },
    });

    const price = await baseCandle(POOL, TIMESTAMP);
    assert.strictEqual(price, 0);
  });

  it("asks for the candle size it is given", async () => {
    let lastUrl = "";
    globalThis.fetch = async (url) => {
      lastUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { attributes: { ohlcv_list: [] } } }),
      };
    };
    await candleCloseAt(POOL, TIMESTAMP, "base", NETWORK, "hour");
    assert.ok(lastUrl.includes("/ohlcv/hour"), "should hit hour endpoint");
    await candleCloseAt(POOL, TIMESTAMP, "base", NETWORK, "minute");
    assert.ok(lastUrl.includes("/ohlcv/minute"), "should hit minute endpoint");
  });
});

/*-
 *  Three parts of the past-price read have files of their own: the retry
 *  on http 429 (test/price-fetcher-429-retry.test.js), the order the
 *  candle sizes are asked in with the day a candle must be of
 *  (test/price-fetcher-candle-for-moment.test.js), and the order among
 *  the services (test/price-sources-historical.test.js).
 */

describe("GeckoTerminal fetchHistoricalPriceGecko", () => {
  it("takes no price without the pool's tokens to tell base from quote", async () => {
    /*-
     *  Which of GeckoTerminal's base and quote is token0 is learned from
     *  the pool's tokens. Without them the two prices could only be
     *  guessed, and a guess swaps them for some pools; test/
     *  price-fetcher-orientation.test.js covers the read once they are
     *  known.
     */
    const urls = [];
    globalThis.fetch = async (url) => {
      urls.push(url);
      return {
        ok: true,
        json: async () => ({
          data: { attributes: { ohlcv_list: [[1700000000, 1, 1, 1, 1, 1]] } },
        }),
      };
    };

    const { price0, price1 } = await fetchHistoricalPriceGecko(POOL, TIMESTAMP);
    assert.strictEqual(price0, 0);
    assert.strictEqual(price1, 0);
    assert.ok(urls.every((u) => !u.includes("/ohlcv/")));
  });

  it("returns zeros when both calls fail", async () => {
    globalThis.fetch = _mockFetchError("server down");

    const { price0, price1 } = await fetchHistoricalPriceGecko(POOL, TIMESTAMP);
    assert.strictEqual(price0, 0);
    assert.strictEqual(price1, 0);
  });
});

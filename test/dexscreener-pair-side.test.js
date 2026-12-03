/**
 * @file test/dexscreener-pair-side.test.js
 * @description A token's current price is taken from DexScreener only
 *   out of a pair that prices that token.
 *
 *   DexScreener answers a token with every pair it trades in, whichever
 *   side of the pair it is on. Each pair names a base token and a quote
 *   token, and its `priceUsd` is the base token's price. So a pair the
 *   token is the quote of holds the other coin's price, and LP Ranger
 *   passes over it for the next pair, by liquidity, that the token is the
 *   base of. A token that is the base of none has no price from
 *   DexScreener.
 *
 *   The stand-in answers in DexScreener's own shape: each pair names both
 *   of its tokens.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { fetchTokenPriceUsd, _cache } = require("../src/bot/price-fetcher");
const { _fetchDexScreener } = require("../src/bot/price-sources-current");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");

// DexScreener's id for the chain these fixtures sit on.
const CHAIN = "pulsechain";

// The token whose price is asked for, and two it is paired with.
const TOKEN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
const OTHER = "0x1111111111111111111111111111111111111111";
const WRAPPED = "0x2222222222222222222222222222222222222222";

/**
 * One pair as DexScreener lists it.
 * @param {string} base  The base token's address, the one `priceUsd` prices.
 * @param {string} quote  The quote token's address.
 * @param {string} priceUsd  The base token's USD price.
 * @param {number} liquidityUsd  The pair's liquidity in USD.
 * @returns {object}
 */
function pair(base, quote, priceUsd, liquidityUsd) {
  return {
    chainId: CHAIN,
    baseToken: { address: base },
    quoteToken: { address: quote },
    priceUsd,
    liquidity: { usd: liquidityUsd },
  };
}

let _originalFetch;

/**
 * Stand in for the price services: DexScreener answers with `pairs`, and
 * GeckoTerminal, which the cascade asks when DexScreener has no price,
 * has none either.
 * @param {object[]} pairs
 */
function answerWith(pairs) {
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () =>
      String(url).includes("/latest/dex/tokens/")
        ? { pairs }
        : { data: { attributes: {} } },
  });
}

beforeEach(() => {
  /*-
   *  TEST-ONLY global swap: the price sources ask their services through
   *  the global `fetch` and offer no seam for another. The original is
   *  captured here and restored pristine in `afterEach`, after each
   *  case's call.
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

describe("a current price from DexScreener is the token's own", () => {
  it("passes over the pair with the most liquidity when the token is its quote", async () => {
    answerWith([
      pair(OTHER, TOKEN, "0.4349", 900_000),
      pair(TOKEN, WRAPPED, "59900", 40_000),
    ]);
    assert.strictEqual(await fetchTokenPriceUsd(TOKEN), 59900);
  });

  it("has no price when the token is the quote of every pair", async () => {
    answerWith([
      pair(OTHER, TOKEN, "0.4349", 900_000),
      pair(WRAPPED, TOKEN, "0.00003", 40_000),
    ]);
    assert.strictEqual(await fetchTokenPriceUsd(TOKEN), 0);
  });

  it("takes the pair with the most liquidity among those the token is the base of", async () => {
    answerWith([
      pair(TOKEN, WRAPPED, "59000", 10_000),
      pair(OTHER, TOKEN, "0.4349", 900_000),
      pair(TOKEN, OTHER, "59900", 40_000),
    ]);
    assert.strictEqual(await _fetchDexScreener(TOKEN, CHAIN), 59900);
  });

  it("knows the token whatever letter case its address is written in", async () => {
    answerWith([pair(TOKEN.toLowerCase(), WRAPPED, "59900", 40_000)]);
    assert.strictEqual(await _fetchDexScreener(TOKEN, CHAIN), 59900);
    answerWith([pair(TOKEN, WRAPPED, "59900", 40_000)]);
    assert.strictEqual(
      await _fetchDexScreener(TOKEN.toLowerCase(), CHAIN),
      59900,
    );
  });

  it("passes over a pair that names no base token", async () => {
    answerWith([
      { chainId: CHAIN, priceUsd: "0.4349", liquidity: { usd: 900_000 } },
      {
        chainId: CHAIN,
        baseToken: {},
        priceUsd: "0.4349",
        liquidity: { usd: 800_000 },
      },
    ]);
    assert.strictEqual(await _fetchDexScreener(TOKEN, CHAIN), 0);
  });

  it("still leaves out a pair on another chain that the token is the base of", async () => {
    answerWith([
      { ...pair(TOKEN, WRAPPED, "9.99", 999_999), chainId: "ethereum" },
      pair(TOKEN, WRAPPED, "59900", 40_000),
    ]);
    assert.strictEqual(await _fetchDexScreener(TOKEN, CHAIN), 59900);
  });
});

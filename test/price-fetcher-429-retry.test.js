/**
 * @file test/price-fetcher-429-retry.test.js
 * @description Tests for GeckoTerminal OHLCV 429 handling.
 *
 * GeckoTerminal enforces a server-side rate limit on top of our in-process
 * limiter. A 429 means "retry later", not "no data". Before the fix, the
 * candle read (`candleCloseAt`, src/bot/gecko-candles.js) returned 0 on
 * any non-2xx, so 429s were silently treated as "no data" and callers
 * fell through to current-price fallback (skewing lifetime deposit USD).
 *
 * Fix behavior (tested here):
 *  1. On 429, retry with a bounded backoff schedule.
 *  2. On 429, signal the shared gecko-rate-limit so later callers cool down.
 *  3. Do NOT retry 2xx/empty or 4xx/5xx — only 429.
 *  4. A candle size still refused after the retries is passed over like
 *     one that holds no candle, and the next size is asked: a coarser
 *     price of the same day is taken before none at all.
 *
 * Split into its own file so price-fetcher.test.js stays under the 500-line
 * cap.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { fetchHistoricalPriceGecko } = require("../src/bot/price-fetcher");
const { candleCloseAt } = require("../src/bot/gecko-candles");
const {
  _resetForTest: _resetGeckoRateLimit,
  _getPenaltyUntilMs,
} = require("../src/bot/gecko-rate-limit");
/*- The schedule is owned by price-source-backoff.js and shared by every
 *  price source, so it is imported from there rather than through
 *  price-fetcher (per feedback_no_reexports) — and RESTORED from what it
 *  actually was, not from a copy of the numbers. A hardcoded restore
 *  writes one module's stale constant into state the whole process
 *  reads. */
const {
  _setDelays: _setOhlcv429Delays,
  _getDelays,
} = require("../src/bot/price-source-backoff");

const _REAL_DELAYS = _getDelays();

const POOL = "0x1234567890abcdef1234567890abcdef12345678";
const TS = 1700000000;

let _originalFetch;
let _origSetTimeout;

describe("GeckoTerminal OHLCV 429 retry", () => {
  beforeEach(() => {
    _originalFetch = globalThis.fetch;
    _origSetTimeout = global.setTimeout;
    _resetGeckoRateLimit();
    _setOhlcv429Delays([1, 1]);
    // Stub setTimeout to pass-through with 0ms so tests run in ms not seconds.
    // (Same technique as gecko-pool-cache.test.js.)
    global.setTimeout = (fn, _ms) => _origSetTimeout(fn, 0);
  });

  afterEach(() => {
    globalThis.fetch = _originalFetch;
    global.setTimeout = _origSetTimeout;
    _setOhlcv429Delays(_REAL_DELAYS);
    _resetGeckoRateLimit();
  });

  it("retries once on 429 and returns the candle when the retry succeeds", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) {
        return { ok: false, status: 429, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            attributes: {
              ohlcv_list: [[1700000000, 0.1, 0.12, 0.09, 0.11, 50000]],
            },
          },
        }),
      };
    };
    const price = await candleCloseAt(POOL, TS, "base", "pulsechain", "day");
    assert.strictEqual(price, 0.11, "should return the retry's close price");
    assert.strictEqual(calls, 2, "should fetch twice (original + 1 retry)");
  });

  it("gives up after exhausting the retry schedule on persistent 429s", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return { ok: false, status: 429, json: async () => ({}) };
    };
    const price = await candleCloseAt(POOL, TS, "base", "pulsechain", "day");
    assert.strictEqual(price, 0, "should return 0 after exhausting retries");
    // 1 initial + 2 retries (delays array has 2 entries) = 3 total.
    assert.strictEqual(calls, 3, "should fetch initial + 2 retries = 3 times");
  });

  it("goes on to the hour's candle when the minute request stays refused", async () => {
    // The pool's two tokens, the first its base token at GeckoTerminal.
    const TOKEN0 = "0x" + "a".repeat(40);
    const TOKEN1 = "0x" + "b".repeat(40);
    const asked = [];
    globalThis.fetch = async (address) => {
      const url = new URL(address);
      if (!url.pathname.includes("/ohlcv/"))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              relationships: {
                base_token: { data: { id: `pulsechain_${TOKEN0}` } },
              },
            },
          }),
        };
      const timeframe = url.pathname.split("/").pop();
      if (url.searchParams.get("token") === "base") asked.push(timeframe);
      if (timeframe === "minute")
        return { ok: false, status: 429, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: { attributes: { ohlcv_list: [[TS, 9, 9, 9, 9, 1]] } },
        }),
      };
    };
    const { price0 } = await fetchHistoricalPriceGecko(POOL, TS, {
      token0Address: TOKEN0,
      token1Address: TOKEN1,
      refresh: true,
    });
    assert.strictEqual(price0, 9, "the hour's close, rather than no price");
    assert.deepStrictEqual(
      asked,
      ["minute", "minute", "minute", "hour"],
      "the minute candle is asked for and retried, then the hour's",
    );
  });

  it("signals noteGecko429() to push the shared limiter window forward", async () => {
    globalThis.fetch = async () => ({
      ok: false,
      status: 429,
      json: async () => ({}),
    });
    const before = _getPenaltyUntilMs();
    await candleCloseAt(POOL, TS, "base", "pulsechain", "day");
    const after = _getPenaltyUntilMs();
    assert.ok(
      after > before,
      `penalty timestamp should advance on 429 (before=${before}, after=${after})`,
    );
  });

  it("does NOT retry on 5xx (non-429 errors fall through immediately)", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return { ok: false, status: 500, json: async () => ({}) };
    };
    const price = await candleCloseAt(POOL, TS, "base", "pulsechain", "day");
    assert.strictEqual(price, 0);
    assert.strictEqual(calls, 1, "should only fetch once for 5xx");
  });

  it("does NOT retry on HTTP 200 with empty ohlcv_list", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { attributes: { ohlcv_list: [] } } }),
      };
    };
    const price = await candleCloseAt(POOL, TS, "base", "pulsechain", "day");
    assert.strictEqual(price, 0);
    assert.strictEqual(
      calls,
      1,
      "empty candles is a real 'no data' — no retry",
    );
  });
});

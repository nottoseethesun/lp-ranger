/**
 * @file test/price-fetcher-candle-for-moment.test.js
 * @description A past moment's price from GeckoTerminal is read from a
 *   candle of that moment's own UTC day, the finest one there is.
 *
 *   GeckoTerminal keeps a pool's price as candles of a minute, an hour
 *   and a day. LP Ranger asks for the one candle that starts at or
 *   before the moment: the minute's first, then the hour's, then the
 *   day's, and it takes the first that starts on the moment's UTC day.
 *   So the price is that of the last trade before the moment that day;
 *   where the pool had not yet traded that day, the close of the
 *   moment's hour; and last, the day's close. A candle of another day is
 *   never used, and a pool with no trade that day gives no price.
 *
 *   A candle size GeckoTerminal answers with an error, or cannot be asked
 *   for, is passed over like one that holds no candle of that day, and
 *   the next is asked. A coarser price of the moment's own day is taken
 *   before none at all, since a caller left with none may value a deposit
 *   at today's price.
 *
 *   The stand-in answers as GeckoTerminal's free api was measured to: a
 *   candle carries the Unix second it starts at, and a request is
 *   answered with the newest candles that start at or before its
 *   `before_timestamp`, that second included.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/lib/config");
const {
  fetchHistoricalPriceGecko,
  _fetchGeckoTerminalOhlcv,
} = require("../src/bot/price-fetcher");
const {
  getHistoricalPrice,
  _resetForTest: _resetPriceCache,
} = require("../src/bot/price-cache");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");

const NETWORK = config.CHAIN.priceServices.geckoTerminalNetwork;
const POOL = "0x" + "c".repeat(40);
const TOKEN0 = "0x" + "a".repeat(40);
const TOKEN1 = "0x" + "b".repeat(40);

/** Unix seconds of an ISO time. */
const at = (iso) => Date.parse(iso) / 1000;

/** The moment most cases ask a price for. */
const MOMENT = at("2026-09-02T08:17:30Z");

/**
 * One candle as GeckoTerminal lists it: when it starts, then its open,
 * high, low, close and volume.
 * @param {string} startIso  When the candle starts.
 * @param {number} close  Its closing price.
 * @returns {number[]}
 */
const candle = (startIso, close) => [
  at(startIso),
  close,
  close,
  close,
  close,
  1,
];

let _originalFetch;

/**
 * Stand in for GeckoTerminal. A candle request is answered from
 * `candles`, by its timeframe; any other request is the pool lookup, and
 * is answered with TOKEN0 as the pool's base token.
 * @param {{minute?: number[][], hour?: number[][], day?: number[][]}} candles
 * @param {{minute?: number|string, hour?: number|string,
 *   day?: number|string}} [failing]  A timeframe whose requests fail:
 *   with the http status given, or, for "unreachable", before any answer.
 * @returns {{requests: object[]}}  The candle requests made, in order.
 */
function serveCandles(candles, failing = {}) {
  const requests = [];
  globalThis.fetch = async (url) => {
    const asked = new URL(String(url));
    if (!asked.pathname.includes("/ohlcv/"))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            relationships: {
              base_token: { data: { id: `${NETWORK}_${TOKEN0}` } },
            },
          },
        }),
      };
    const timeframe = asked.pathname.split("/").pop();
    const before = Number(asked.searchParams.get("before_timestamp"));
    const limit = Number(asked.searchParams.get("limit"));
    requests.push({ timeframe, before, limit });
    const failure = failing[timeframe];
    if (failure === "unreachable") throw new Error("connection refused");
    if (failure !== undefined)
      return { ok: false, status: failure, json: async () => ({}) };
    const list = (candles[timeframe] ?? [])
      .filter((c) => c[0] <= before)
      .sort((a, b) => b[0] - a[0])
      .slice(0, limit);
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: { attributes: { ohlcv_list: list } } }),
    };
  };
  return { requests };
}

/** The base token's price at a moment, the call most cases make. */
const priceAt = (moment) =>
  _fetchGeckoTerminalOhlcv(POOL, moment, "base", NETWORK);

/** One request for one candle as of a moment, at each timeframe named. */
const asked = (moment, ...timeframes) =>
  timeframes.map((timeframe) => ({ timeframe, before: moment, limit: 1 }));

beforeEach(() => {
  /*-
   *  TEST-ONLY global swap: the candle read and the pool lookup are made
   *  with the global `fetch` by two different modules, and neither offers
   *  a seam for it. The original is captured here and restored pristine
   *  in `afterEach`, after each case's call.
   */
  _originalFetch = globalThis.fetch;
  _resetPriceCache();
  _resetGeckoRateLimit();
});

afterEach(() => {
  globalThis.fetch = _originalFetch;
  _resetPriceCache();
  _resetGeckoRateLimit();
});

describe("a past moment's GeckoTerminal price is from its own UTC day", () => {
  it("takes the minute candle the moment falls in, with one request", async () => {
    const service = serveCandles({
      minute: [
        candle("2026-09-02T08:16:00Z", 1.6),
        candle("2026-09-02T08:17:00Z", 1.7),
        candle("2026-09-02T08:18:00Z", 1.8),
      ],
      hour: [candle("2026-09-02T08:00:00Z", 1.9)],
      day: [
        candle("2026-09-02T00:00:00Z", 2),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    assert.strictEqual(await priceAt(MOMENT), 1.7);
    assert.deepStrictEqual(service.requests, asked(MOMENT, "minute"));
  });

  it("takes the last minute traded before the moment when its own minute had no trade", async () => {
    const service = serveCandles({
      minute: [
        candle("2026-09-02T08:14:00Z", 1.4),
        candle("2026-09-02T08:20:00Z", 1.8),
      ],
      hour: [candle("2026-09-02T08:00:00Z", 1.9)],
      day: [
        candle("2026-09-02T00:00:00Z", 2),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    assert.strictEqual(await priceAt(MOMENT), 1.4);
    assert.deepStrictEqual(service.requests, asked(MOMENT, "minute"));
  });

  it("takes the moment's hour when the pool had not yet traded that day", async () => {
    const service = serveCandles({
      minute: [
        candle("2026-09-01T23:58:00Z", 9),
        candle("2026-09-02T08:40:00Z", 1.85),
      ],
      hour: [
        candle("2026-09-01T23:00:00Z", 9),
        candle("2026-09-02T08:00:00Z", 1.85),
      ],
      day: [
        candle("2026-09-01T00:00:00Z", 9),
        candle("2026-09-02T00:00:00Z", 2),
      ],
    });
    assert.strictEqual(await priceAt(MOMENT), 1.85);
    assert.deepStrictEqual(service.requests, asked(MOMENT, "minute", "hour"));
  });

  it("takes the day's close last, and never the following day's", async () => {
    const service = serveCandles({
      minute: [candle("2026-09-01T23:58:00Z", 9)],
      hour: [
        candle("2026-09-01T23:00:00Z", 9),
        candle("2026-09-02T15:00:00Z", 2),
      ],
      day: [
        candle("2026-09-01T00:00:00Z", 9),
        candle("2026-09-02T00:00:00Z", 2),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    assert.strictEqual(await priceAt(MOMENT), 2);
    assert.deepStrictEqual(
      service.requests,
      asked(MOMENT, "minute", "hour", "day"),
    );
  });

  it("gives no price when the pool did not trade on the moment's day", async () => {
    const service = serveCandles({
      minute: [candle("2026-09-01T23:58:00Z", 9)],
      hour: [candle("2026-09-01T23:00:00Z", 9)],
      day: [
        candle("2026-09-01T00:00:00Z", 9),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    assert.strictEqual(await priceAt(MOMENT), 0);
    assert.deepStrictEqual(
      service.requests,
      asked(MOMENT, "minute", "hour", "day"),
    );
  });

  it("keeps to the day at its first second and at its last", async () => {
    serveCandles({
      minute: [
        candle("2026-09-01T23:59:00Z", 9),
        candle("2026-09-02T00:00:00Z", 1),
        candle("2026-09-02T23:59:00Z", 2.5),
        candle("2026-09-03T00:00:00Z", 3),
      ],
      day: [
        candle("2026-09-02T00:00:00Z", 2.5),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    assert.strictEqual(await priceAt(at("2026-09-02T00:00:00Z")), 1);
    assert.strictEqual(await priceAt(at("2026-09-02T23:59:59Z")), 2.5);
  });

  it("passes over a candle that does not say when it starts", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: { attributes: { ohlcv_list: [["soon", 1, 1, 1, 7, 1]] } },
      }),
    });
    assert.strictEqual(await priceAt(MOMENT), 0);
  });

  it("gives no price for a moment that is not a number, whatever candle comes back", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: { attributes: { ohlcv_list: [[MOMENT, 1, 1, 1, 7, 1]] } },
      }),
    });
    assert.strictEqual(await priceAt(NaN), 0);
  });

  it("prices a pool's two tokens from the moment's day, and keeps them under the block", async () => {
    const BLOCK = 25_252_525;
    serveCandles({
      day: [
        candle("2026-09-02T00:00:00Z", 2),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    const { price0, price1 } = await fetchHistoricalPriceGecko(POOL, MOMENT, {
      token0Address: TOKEN0,
      token1Address: TOKEN1,
      blockNumber: BLOCK,
    });
    assert.strictEqual(price0, 2);
    assert.strictEqual(price1, 2);
    assert.strictEqual(
      getHistoricalPrice(config.CHAIN_NAME, TOKEN0, `@${BLOCK}`),
      2,
    );
  });
});

describe("a candle size that fails is passed over for the next", () => {
  /** A pool whose every candle size holds a candle of the moment's day. */
  const tradedAllDay = {
    minute: [candle("2026-09-02T08:17:00Z", 1.7)],
    hour: [candle("2026-09-02T08:00:00Z", 1.9)],
    day: [candle("2026-09-02T00:00:00Z", 2)],
  };

  it("takes the hour's candle when the minute request is answered with an error", async () => {
    const service = serveCandles(tradedAllDay, { minute: 500 });
    assert.strictEqual(await priceAt(MOMENT), 1.9);
    assert.deepStrictEqual(service.requests, asked(MOMENT, "minute", "hour"));
  });

  it("takes the hour's candle when the minute request cannot be made", async () => {
    const service = serveCandles(tradedAllDay, { minute: "unreachable" });
    assert.strictEqual(await priceAt(MOMENT), 1.9);
    assert.deepStrictEqual(service.requests, asked(MOMENT, "minute", "hour"));
  });

  it("takes the day's close only when the minute and the hour requests both fail", async () => {
    const service = serveCandles(tradedAllDay, { minute: 500, hour: 500 });
    assert.strictEqual(await priceAt(MOMENT), 2);
    assert.deepStrictEqual(
      service.requests,
      asked(MOMENT, "minute", "hour", "day"),
    );
  });

  it("gives no price when every size fails", async () => {
    const service = serveCandles(tradedAllDay, {
      minute: 500,
      hour: "unreachable",
      day: 500,
    });
    assert.strictEqual(await priceAt(MOMENT), 0);
    assert.deepStrictEqual(
      service.requests,
      asked(MOMENT, "minute", "hour", "day"),
    );
  });
});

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
 *   moment's hour; then the day's close. Where the pool did not trade on
 *   the moment's day at all, the price is the last-known one: the close
 *   of the last day it traded before the moment, read from the same day
 *   candle, with no request more. A pool that never traded before the
 *   moment gives no price.
 *
 *   A candle size GeckoTerminal answers with an error, or cannot be asked
 *   for, is passed over like one that holds no candle of that day, and
 *   the next is asked. A coarser price of the moment's own day is taken
 *   before none at all, since a caller left with none may value a deposit
 *   at today's price.
 *
 *   The cases hold no key for another service, so GeckoTerminal is the
 *   one service asked and its three sizes come one after the other; the
 *   order among services is test/price-sources-historical.test.js's. Each
 *   case asks through the lookup the app calls
 *   (`fetchHistoricalPriceGecko`, src/bot/price-fetcher.js). The stand-in
 *   answers as GeckoTerminal's free api was measured to
 *   (test/helpers/price-service-stand-in.js): a candle carries the Unix
 *   second it starts at, and a request is answered with the newest
 *   candles that start at or before its `before_timestamp`, that second
 *   included. The pool's base token is its token0, whose price the cases
 *   read.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");
const { _setSinkForTests } = require("../src/lib/log");

const config = require("../src/lib/config");
const { fetchHistoricalPriceGecko } = require("../src/bot/price-fetcher");
const { candleCloseAt, lastKnownClose } = require("../src/bot/gecko-candles");
const { getHistoricalPrice } = require("../src/bot/price-cache");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const {
  standInForPriceServices,
  candle,
  at,
} = require("./helpers/price-service-stand-in");

const NETWORK = config.CHAIN.priceServices.geckoTerminalNetwork;
const TOKEN0 = "0x" + "a".repeat(40);
const TOKEN1 = "0x" + "b".repeat(40);

/** The moment most cases ask a price for. */
const MOMENT = at("2026-09-02T08:17:30Z");

let services;
let _case = 0;
let pool;

/**
 * Stand in for GeckoTerminal with a pool's candles, the pool's base token
 * its token0.
 * @param {{minute?: number[][], hour?: number[][], day?: number[][]}} candles
 * @param {{minute?: number|string, hour?: number|string,
 *   day?: number|string}} [failing]  A size whose requests fail: with the
 *   http status given, or, for "unreachable", before any answer.
 */
function serveCandles(candles, failing = {}) {
  services = standInForPriceServices({
    baseToken: TOKEN0,
    candles,
    failing: Object.fromEntries(
      Object.entries(failing).map(([size, how]) => [
        `GeckoTerminal ${size} candle`,
        how,
      ]),
    ),
  });
}

/** Token0's price at a moment, read past anything kept. */
async function priceAt(moment) {
  const { price0 } = await fetchHistoricalPriceGecko(pool, moment, {
    token0Address: TOKEN0,
    token1Address: TOKEN1,
    refresh: true,
  });
  return price0;
}

/** The candle requests made for the pool's base token, in order. */
const baseRequests = () =>
  services.asked
    .filter((a) => a.side === "base")
    .map((a) => ({
      timeframe: a.what.split(" ")[0],
      before: a.before,
      limit: a.limit,
    }));

/** One request for one candle as of a moment, at each size named. */
const asked = (moment, ...timeframes) =>
  timeframes.map((timeframe) => ({ timeframe, before: moment, limit: 1 }));

beforeEach(() => {
  _case += 1;
  pool = "0x" + String(_case).padStart(40, "0");
  _resetGeckoRateLimit();
});

afterEach(() => {
  services?.restore();
  services = undefined;
});

describe("a past moment's GeckoTerminal price is from its own UTC day, else the last known", () => {
  it("takes the minute candle the moment falls in, with one request", async () => {
    serveCandles({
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
    assert.deepStrictEqual(baseRequests(), asked(MOMENT, "minute"));
  });

  it("takes the last minute traded before the moment when its own minute had no trade", async () => {
    serveCandles({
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
    assert.deepStrictEqual(baseRequests(), asked(MOMENT, "minute"));
  });

  it("takes the moment's hour when the pool had not yet traded that day", async () => {
    serveCandles({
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
    assert.deepStrictEqual(baseRequests(), asked(MOMENT, "minute", "hour"));
  });

  it("takes the day's close last, and never the following day's", async () => {
    serveCandles({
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
      baseRequests(),
      asked(MOMENT, "minute", "hour", "day"),
    );
  });

  it("takes the last-known price, the close of the last day the pool traded, when it did not trade on the moment's day", async () => {
    /*-
     *  A Rebalance entry's figures in the Activity Log need a price, and
     *  the pool's price moved only with a trade, so its last trade before
     *  the moment set the price it held then. The day candle the day's
     *  close was read from is that candle: no request more.
     */
    serveCandles({
      minute: [candle("2026-08-30T23:58:00Z", 9)],
      hour: [candle("2026-08-30T23:00:00Z", 9)],
      day: [
        candle("2026-08-29T00:00:00Z", 7),
        candle("2026-08-30T00:00:00Z", 9),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    assert.strictEqual(await priceAt(MOMENT), 9);
    assert.deepStrictEqual(
      baseRequests(),
      asked(MOMENT, "minute", "hour", "day"),
    );
  });

  it("gives no price when the pool never traded before the moment", async () => {
    serveCandles({
      minute: [candle("2026-09-02T09:00:00Z", 3)],
      hour: [candle("2026-09-02T09:00:00Z", 3)],
      day: [candle("2026-09-03T00:00:00Z", 3)],
    });
    assert.strictEqual(await priceAt(MOMENT), 0);
    assert.deepStrictEqual(
      baseRequests(),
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

  it("prices a pool's two tokens from the moment's day, and keeps them under the block", async () => {
    const BLOCK = 25_252_525;
    serveCandles({
      day: [
        candle("2026-09-02T00:00:00Z", 2),
        candle("2026-09-03T00:00:00Z", 3),
      ],
    });
    const { price0, price1 } = await fetchHistoricalPriceGecko(pool, MOMENT, {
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

describe("a candle that cannot be placed on the moment's day is not used", () => {
  let realFetch;

  /** Answer every request with one candle, whatever is asked. */
  function answerWith(oneCandle) {
    /*-
     *  TEST-ONLY global swap: the candle is read with the global `fetch`,
     *  and the reader takes no seam for it. Restored pristine in
     *  `afterEach`, after each case's single call.
     */
    realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { attributes: { ohlcv_list: [oneCandle] } } }),
    });
  }

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("passes over a candle that does not say when it starts", async () => {
    answerWith(["soon", 1, 1, 1, 7, 1]);
    assert.strictEqual(
      await candleCloseAt(pool, MOMENT, "base", NETWORK, "minute"),
      0,
    );
  });

  it("gives no price for a moment that is not a number, whatever candle comes back", async () => {
    answerWith([MOMENT, 1, 1, 1, 7, 1]);
    assert.strictEqual(
      await candleCloseAt(pool, NaN, "base", NETWORK, "minute"),
      0,
    );
  });

  it("takes as the last-known price only a candle placed at or before the moment", () => {
    const daysBefore = MOMENT - 3 * 86400;
    assert.strictEqual(
      lastKnownClose({ start: daysBefore, close: 7 }, MOMENT, pool),
      7,
    );
    assert.strictEqual(
      lastKnownClose({ start: null, close: 7 }, MOMENT, pool),
      0,
    );
    assert.strictEqual(
      lastKnownClose({ start: MOMENT + 60, close: 7 }, MOMENT, pool),
      0,
    );
    assert.strictEqual(
      lastKnownClose({ start: daysBefore, close: 7 }, NaN, pool),
      0,
    );
    assert.strictEqual(
      lastKnownClose({ start: daysBefore, close: 0 }, MOMENT, pool),
      0,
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
    serveCandles(tradedAllDay, { minute: 500 });
    assert.strictEqual(await priceAt(MOMENT), 1.9);
    assert.deepStrictEqual(baseRequests(), asked(MOMENT, "minute", "hour"));
  });

  it("logs GeckoTerminal's reply to the error, which says why", async () => {
    const logged = [];
    const keep = (...a) => logged.push(format(...a));
    const restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
    try {
      services = standInForPriceServices({
        baseToken: TOKEN0,
        candles: tradedAllDay,
        failing: { "GeckoTerminal minute candle": 401 },
        failingBody: {
          "GeckoTerminal minute candle": {
            errors: [{ status: "401", title: "Unauthorized" }],
          },
        },
      });
      assert.strictEqual(await priceAt(MOMENT), 1.9);
    } finally {
      restoreLog();
    }
    assert.ok(
      logged.some(
        (l) =>
          l.includes("GeckoTerminal OHLCV minute") &&
          l.includes(
            'status=401, its reply: {"errors":[{"status":"401","title":"Unauthorized"}]}',
          ),
      ),
      logged.join("\n"),
    );
  });

  it("takes the hour's candle when the minute request cannot be made", async () => {
    serveCandles(tradedAllDay, { minute: "unreachable" });
    assert.strictEqual(await priceAt(MOMENT), 1.9);
    assert.deepStrictEqual(baseRequests(), asked(MOMENT, "minute", "hour"));
  });

  it("takes the day's close only when the minute and the hour requests both fail", async () => {
    serveCandles(tradedAllDay, { minute: 500, hour: 500 });
    assert.strictEqual(await priceAt(MOMENT), 2);
    assert.deepStrictEqual(
      baseRequests(),
      asked(MOMENT, "minute", "hour", "day"),
    );
  });

  it("gives no price when every size fails", async () => {
    serveCandles(tradedAllDay, {
      minute: 500,
      hour: "unreachable",
      day: 500,
    });
    assert.strictEqual(await priceAt(MOMENT), 0);
    assert.deepStrictEqual(
      baseRequests(),
      asked(MOMENT, "minute", "hour", "day"),
    );
  });
});

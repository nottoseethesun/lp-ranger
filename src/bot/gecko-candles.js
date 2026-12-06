"use strict";

/**
 * @file src/bot/gecko-candles.js
 * @module geckoCandles
 * @description
 * A pool's price at a past moment, read from one GeckoTerminal candle.
 *
 * GeckoTerminal, CoinGecko's api for the pools of decentralized
 * exchanges, keeps a pool's price as candles of a minute, an hour and a
 * day: each holds the pool's trades of that span, and its close is the
 * price of the last of them. `readCandleAt` asks for one candle of one
 * size as of a moment: the newest that starts at or before it.
 * `closeOfMomentsDay` takes its close when the candle is of the moment's
 * own UTC day, and `candleCloseAt` does both. `lastKnownClose` takes the
 * close of a candle of an earlier day too: the price the pool's last
 * trade before the moment left, the last-known price. With the
 * operator's CoinGecko key the same request goes to CoinGecko's own api,
 * which answers alike (./coingecko-request.js).
 *
 * Which sizes are asked, and in what order among the other price
 * services, is decided by the list of past-price sources
 * (./price-sources-historical.js): the minute's candle is the pool's
 * price at the moment, the hour's and the day's are estimates taken only
 * when no service has that, and the last-known price is taken last,
 * when no service has a price of the moment's day.
 *
 * Every request keeps to its pace, GeckoTerminal's public one or the
 * key's (./gecko-rate-limit.js), and goes through the backoff for an
 * http 429, the status a service refuses a request with when it has had
 * too many (./price-source-backoff.js).
 */

const { log } = require("../lib/log");
const { replyForLog } = require("../lib/http-error-reply");
const { retryOn429 } = require("./price-source-backoff");
const { coinGeckoPoolsRequest } = require("./coingecko-request");

/**
 * Perform one OHLCV HTTP request. Returns `{ status, start, close }`:
 *  - `status` is the HTTP response code (0 on network/parse error).
 *  - `start` is the Unix second the candle starts at, which is the
 *    timestamp GeckoTerminal lists it under; null when it gives none.
 *  - `close` is the numeric close price or 0 when unavailable.
 *  - `reply`, with an error status, is what the service answered, for
 *    the log line that tells it.
 *
 * Splitting this from the retry wrapper lets the caller distinguish 429
 * (retry) from 200-with-empty-list (genuine no-data, no retry).
 */
async function _fetchOhlcvOnce(path, timeframe) {
  try {
    const res = await coinGeckoPoolsRequest(path);
    if (!res.ok)
      return { status: res.status, start: null, close: 0, reply: res.body };
    const candles = res.body?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(candles) || candles.length === 0)
      return { status: 200, start: null, close: 0 };
    // Candle format: [timestamp, open, high, low, close, volume]
    const start = candles[0][0];
    const close = Number(candles[0][4]);
    return {
      status: 200,
      start: typeof start === "number" && Number.isFinite(start) ? start : null,
      close: Number.isFinite(close) ? close : 0,
    };
  } catch (err) {
    log.warn(
      "[price-fetcher] GeckoTerminal OHLCV error (%s): %s",
      timeframe,
      err.message ?? err,
    );
    return { status: 0, start: null, close: 0 };
  }
}

/** Seconds in a UTC day. */
const _DAY_SEC = 86400;

/**
 * Whether a candle is of the UTC day a moment falls in. A candle that
 * does not say when it starts is of no known day, and no candle is of
 * the day of a moment that is not a number.
 *
 * @param {number|null} candleStart  Unix second the candle starts at.
 * @param {number} moment            Unix second of the moment asked for.
 * @returns {boolean}
 */
function _isOfMomentsDay(candleStart, moment) {
  if (candleStart === null || !Number.isFinite(moment)) return false;
  return Math.floor(candleStart / _DAY_SEC) === Math.floor(moment / _DAY_SEC);
}

/**
 * A candle as read: the Unix second it starts at, null when the service
 * gives none, and its USD close, 0 when there is none.
 * @typedef {{start: (number|null), close: number}} Candle
 */

/**
 * Read one candle of one size for a past moment: the newest that starts
 * at or before the moment, of whatever day.
 *
 * GeckoTerminal lists a candle under the Unix second it starts at, and
 * answers `before_timestamp` with the newest candles that start at or
 * before that second. Asked as of the moment itself, it returns the
 * candle the moment falls in, or the last one before it in which the
 * pool traded. For the minute's size that is the pool's last trade at or
 * before the moment, so its close is the pool's price at the moment. The
 * hour's candle and the day's also hold the trades that came after the
 * moment in that hour or day, so their closes are estimates of it. For a
 * pool that had not traded yet on the moment's day, the candle is of an
 * earlier day, and its dollar figures are that day's.
 *
 * A request GeckoTerminal still refuses after the retries, answers with
 * an error status, or that fails on the way reads as no candle, so the
 * caller goes on to the next source as it does for none.
 *
 * @param {string} poolAddress  V3 pool contract address.
 * @param {number} timestamp    Unix seconds for the target moment.
 * @param {'base'|'quote'} token Which pool token to price.
 * @param {string} network      GeckoTerminal network identifier.
 * @param {'day'|'hour'|'minute'} timeframe  Candle granularity.
 * @returns {Promise<Candle>}
 */
async function readCandleAt(poolAddress, timestamp, token, network, timeframe) {
  const moment = Math.floor(timestamp);
  const path =
    `/networks/${network}` +
    `/pools/${poolAddress}/ohlcv/${timeframe}` +
    `?before_timestamp=${moment}&limit=1&currency=usd&token=${token}`;
  /*-
   *  GeckoTerminal enforces its own limit on top of our in-process one,
   *  which tracks our intent rather than their counter, so a burst can
   *  trip them while the limiter still says OK. A 429 means "retry
   *  later", distinct from "no data".
   *
   *  The retry AND the cross-call escalation both live in
   *  `price-source-backoff.js`: the other GeckoTerminal caller raises
   *  the same penalty, and neither module owns the other.
   */
  const res = await retryOn429({
    source: "gecko",
    label: `OHLCV ${timeframe} pool=${poolAddress}`,
    /*-
     *  The limiter is consulted INSIDE each attempt, by the request
     *  itself (./coingecko-request.js): a retry is a request like any
     *  other and must take a slot in the window and honour the
     *  cool-down. Outside, a call that retried three times made four
     *  requests and recorded one, and its retries were the only Gecko
     *  traffic in the process that ignored the penalty.
     */
    fetchOnce: () => _fetchOhlcvOnce(path, timeframe),
  });
  if (res.status !== 200 && res.status !== 0) {
    log.warn(
      "[price-fetcher] GeckoTerminal OHLCV %s pool=%s status=%d, its reply: %s (treating as empty)",
      timeframe,
      poolAddress,
      res.status,
      replyForLog(res.reply),
    );
  }
  return { start: res.start, close: res.close };
}

/**
 * A candle's close when the candle is of the moment's own UTC day, the
 * day read from the candle's own start, so the price does not rest on
 * how the service counts its bound; 0 for a candle of an earlier day,
 * or one that does not say when it starts, as for no candle.
 *
 * @param {Candle} candle  As `readCandleAt` read it.
 * @param {number} timestamp  Unix seconds of the moment.
 * @param {'day'|'hour'|'minute'} timeframe  The candle's size, for the
 *   log line.
 * @param {string} poolAddress  For the log line.
 * @returns {number}
 */
function closeOfMomentsDay(candle, timestamp, timeframe, poolAddress) {
  const moment = Math.floor(timestamp);
  if (candle.close > 0 && !_isOfMomentsDay(candle.start, moment)) {
    log.info(
      "[price-fetcher] GeckoTerminal OHLCV %s pool=%s ts=%d: the newest candle (start=%s) is not of that UTC day — not used",
      timeframe,
      poolAddress,
      moment,
      candle.start ?? "none given",
    );
    return 0;
  }
  return candle.close;
}

/**
 * The pool's last-known price at a moment: the close of the newest
 * candle that starts at or before it, of whatever day. A pool's price
 * moves only with a trade, so its last trade before the moment set the
 * price it still held then. Its dollar figure is the one of that trade's
 * day. 0 when the pool never traded before the moment, and for a candle
 * that does not say when it starts, which cannot be placed before it.
 *
 * @param {Candle} candle  As `readCandleAt` read it.
 * @param {number} timestamp  Unix seconds of the moment.
 * @param {string} poolAddress  For the log line.
 * @returns {number}
 */
function lastKnownClose(candle, timestamp, poolAddress) {
  const moment = Math.floor(timestamp);
  const placed =
    candle.start !== null && Number.isFinite(moment) && candle.start <= moment;
  if (!(candle.close > 0) || !placed) return 0;
  log.info(
    "[price-fetcher] GeckoTerminal OHLCV pool=%s ts=%d: the pool's last-known price, the close of %s, is taken",
    poolAddress,
    moment,
    new Date(candle.start * 1000).toISOString().slice(0, 10),
  );
  return candle.close;
}

/**
 * Read one candle of one size for a past moment, and take its close
 * when it is of the moment's UTC day (`readCandleAt`,
 * `closeOfMomentsDay`).
 *
 * @param {string} poolAddress  V3 pool contract address.
 * @param {number} timestamp    Unix seconds for the target moment.
 * @param {'base'|'quote'} token Which pool token to price.
 * @param {string} network      GeckoTerminal network identifier.
 * @param {'day'|'hour'|'minute'} timeframe  Candle granularity.
 * @returns {Promise<number>}  USD close price (0 if unavailable).
 */
async function candleCloseAt(
  poolAddress,
  timestamp,
  token,
  network,
  timeframe,
) {
  const candle = await readCandleAt(
    poolAddress,
    timestamp,
    token,
    network,
    timeframe,
  );
  return closeOfMomentsDay(candle, timestamp, timeframe, poolAddress);
}

module.exports = {
  candleCloseAt,
  readCandleAt,
  closeOfMomentsDay,
  lastKnownClose,
  _isOfMomentsDay,
};

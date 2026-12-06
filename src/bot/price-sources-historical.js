"use strict";

/**
 * @file src/bot/price-sources-historical.js
 * @module priceSourcesHistorical
 * @description
 * A token's USD price at a PAST moment: the services that can give one,
 * and the steps a lookup asks them in.
 *
 * LP Ranger knows the moment of a transaction, so what it wants is the
 * price at that minute, and anything coarser only when no service has
 * that. A lookup therefore goes in four steps, and within each step it
 * asks the services in the operator's order (`pastPriceOrder`,
 * ./price-order.js), stopping at the first price above zero:
 *
 * 1. The price at the minute. CoinGecko, asked through GeckoTerminal:
 *    the close of the pool's minute candle, which is the pool's last
 *    trade at or before the moment (./gecko-candles.js). DefiLlama: the
 *    price record it holds nearest the moment, when that record is
 *    within a minute of it (./defillama-prices.js). Moralis: the price
 *    at the transaction's block.
 * 2. An estimate near the moment, only when no service has the first.
 *    CoinGecko: the close of the pool's hour candle, then, with the
 *    operator's CoinGecko key, its own hourly price of the coin nearest
 *    the moment (./coingecko-listed-history.js). DefiLlama: the same
 *    record, when it is within six hours of the moment.
 * 3. The day's closing price, only when no service has an estimate: the
 *    close of the pool's day candle.
 * 4. The last-known price, only when no service has a price of the
 *    moment's day: the close of the pool's newest day candle before the
 *    moment, of the last day it traded. A pool's price moves only with a
 *    trade, so that is the price it still held at the moment, valued in
 *    dollars as of that day. A figure needs a price, as a Rebalance
 *    entry's in the Activity Log does, and this is the last one known. A
 *    pool that never traded before the moment gives none; a position's
 *    first deposit then has Edit Initial Deposit.
 *
 * The day candle is asked for once per lookup, for each side of each
 * pool it reads, and the third step and the fourth read that one answer
 * (`dayCandle`).
 *
 * A service has a part in a step only where the table below gives it
 * one. A service is asked only where the chain has an id for it; Moralis
 * also needs a key stored and switched on, and the moment's block, which
 * is what it prices by. DefiLlama is asked once for a lookup, for every
 * token it is to price, and its one answer serves both of its steps. The
 * minute and the six hours are its two settings in price-services.json.
 *
 * Two lookups are built on the steps, and every past price in the app
 * comes through one of them: `historicalPairPrices`, for a pool's two
 * tokens (`fetchHistoricalPriceGecko`, ./price-fetcher.js), and
 * `historicalTokenPrice`, for one token with no pool in hand
 * (`fetchHistoricalTokenPriceUsd`, ./historical-token-price.js). Neither
 * keeps an order of its own. Both callers keep what is found in the
 * price cache; this module keeps nothing.
 */

const { log } = require("../lib/log");
const { MORALIS_API } = require("../lib/price-service-urls");
const { _moralisKey } = require("./price-sources-current");
const { noteKeyAnswer, isKeyRefusal } = require("./price-key-rest");
const { readErrorReply, replyForLog } = require("../lib/http-error-reply");
const {
  candleCloseAt,
  readCandleAt,
  closeOfMomentsDay,
  lastKnownClose,
} = require("./gecko-candles");
const { listedCoinPriceNear } = require("./coingecko-listed-history");
const {
  defiLlamaRecordsNear,
  defiLlamaWindows,
  priceWithin,
} = require("./defillama-prices");
const {
  getGeckoPoolOrientation,
  getBestPoolForToken,
  flushGeckoPoolCache,
} = require("./gecko-pool-cache");
const { pastPriceOrder } = require("./price-order");
const { formatToken } = require("./price-source-cascade");

/** The steps of a lookup, in the order they are taken. */
const _STEPS = Object.freeze([
  "atTheMinute",
  "estimate",
  "dayClose",
  "lastKnown",
]);

/** No price for either token of a pair. */
const _NEITHER = Object.freeze({ p0: 0, p1: 0 });

/**
 * Whether a set of ids names the chain at a service: its id there is a
 * text that is not empty.
 *
 * @param {*} id  The service's id for the chain.
 * @returns {boolean}
 */
function _covers(id) {
  return typeof id === "string" && id !== "";
}

/**
 * Run an async lookup at most once, however many steps ask for its
 * answer.
 *
 * @param {() => Promise<*>} lookup
 * @returns {() => Promise<*>} Gives the one answer.
 */
function _once(lookup) {
  let answer = null;
  return () => {
    if (answer === null) answer = lookup();
    return answer;
  };
}

/**
 * A lookup's day candle of one side of one pool, asked for at most once
 * however many steps read it: the day's close reads it, and the
 * last-known price reads the same answer.
 *
 * @param {number} ts  Unix seconds of the moment.
 * @param {string} network  GeckoTerminal's id for the chain.
 * @returns {(pool: string, side: string) => Promise<object>}
 */
function _dayCandleOnce(ts, network) {
  const answers = new Map();
  return (pool, side) => {
    const key = `${pool} ${side}`;
    if (!answers.has(key))
      answers.set(key, readCandleAt(pool, ts, side, network, "day"));
    return answers.get(key);
  };
}

// ── Moralis (at the block) ──────────────────────────────────────────────────

/**
 * Fetch a historical USD price from the Moralis Token API by block number.
 * Requires a decrypted Moralis API key in api-key-holder. A refusal of
 * the key rests it (./price-key-rest.js).
 *
 * @param {string} tokenAddress - ERC-20 contract address.
 * @param {number} blockNumber  - Block number for the historical price.
 * @param {string} chain - Moralis's hex id for the token's chain.
 * @returns {Promise<number>} USD price (0 if unavailable).
 */
async function _fetchMoralisHistorical(tokenAddress, blockNumber, chain) {
  const apiKey = _moralisKey();
  if (!apiKey) return 0;
  const url =
    `${MORALIS_API}/erc20` +
    `/${tokenAddress}/price` +
    `?chain=${chain}&to_block=${blockNumber}`;
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", "X-API-Key": apiKey },
      // A redirect to another address would carry the key there.
      redirect: "error",
    });
    const reply = res.ok ? null : await readErrorReply(res);
    noteKeyAnswer("moralis", res.status, reply);
    if (!res.ok) {
      // A refusal of the key is logged as its rest begins.
      if (!isKeyRefusal(res.status))
        log.warn(
          "[price-fetcher] Moralis historical price of %s at block %s status=%d, its reply: %s",
          formatToken(tokenAddress),
          blockNumber,
          res.status,
          replyForLog(reply, [apiKey]),
        );
      return 0;
    }
    const json = await res.json();
    const price = Number(json?.usdPrice ?? 0);
    return Number.isFinite(price) && price > 0 ? price : 0;
  } catch (err) {
    log.warn(
      "[price-fetcher] Moralis historical error token=%s block=%s — %s",
      formatToken(tokenAddress),
      blockNumber,
      err.message ?? err,
    );
    return 0;
  }
}

/**
 * Whether Moralis can be asked about a moment: a key is stored and
 * switched on, and the caller knows the block, which is what Moralis
 * prices by.
 *
 * @param {{blockNumber: (number|undefined|null)}} ask
 * @returns {boolean}
 */
function _moralisCanAnswer(ask) {
  return (
    ask.blockNumber !== undefined &&
    ask.blockNumber !== null &&
    ask.blockNumber !== 0 &&
    _moralisKey() !== null
  );
}

/** Moralis's price of each token of a pair still needed, at the block. */
async function _moralisPair(ask) {
  if (!_moralisCanAnswer(ask)) return _NEITHER;
  const at = (token) =>
    _fetchMoralisHistorical(token, ask.blockNumber, ask.ids.moralisChain);
  return {
    p0: ask.need0 && ask.t0 ? await at(ask.t0) : 0,
    p1: ask.need1 && ask.t1 ? await at(ask.t1) : 0,
  };
}

/** Moralis's price of one token, at the block. */
async function _moralisToken(ask) {
  if (!_moralisCanAnswer(ask)) return 0;
  return _fetchMoralisHistorical(
    ask.token,
    ask.blockNumber,
    ask.ids.moralisChain,
  );
}

// ── CoinGecko, through GeckoTerminal (a pool's candles) ─────────────────────

/**
 * The close a candle reader gives for each token of a pair still needed.
 *
 * GeckoTerminal prices a pool's base token or its quote token, and its
 * base/quote ordering is NOT guaranteed to match a Uniswap v3 pool's
 * token0/token1: for some pools they are swapped, which silently gives
 * each token the other's price. The orientation is looked up once per
 * pool and kept on disk (./gecko-pool-cache.js); `ask.orientation` gives
 * it, asked once per lookup however many sizes are read.
 *
 * When the orientation cannot be learned (the lookup was refused, timed
 * out, or named a base token that is neither of the pool's), no price is
 * taken from the candles at all. Guessing would be right for most pools
 * and would swap the two prices for the rest, and a historical price is
 * cached with no expiry, so a wrong one would stand until Re-scan Prices.
 *
 * @param {object} ask  The lookup's ask.
 * @param {Function} closeOf  `(ask, pool, side) => Promise<number>`.
 */
async function _candlePair(ask, closeOf) {
  const orientation = await ask.orientation();
  if (orientation === null) return _NEITHER;
  const flipped = orientation === "flipped";
  const close = (side) => closeOf(ask, ask.poolAddr, side);
  return {
    p0: ask.need0 ? await close(flipped ? "quote" : "base") : 0,
    p1: ask.need1 ? await close(flipped ? "base" : "quote") : 0,
  };
}

/**
 * The close a candle reader gives for one token, read from the pool
 * GeckoTerminal ranks best for it, on the side of that pool the token is
 * on (`getBestPoolForToken`, ./gecko-pool-cache.js). `ask.bestPool` gives
 * the pool, asked once per lookup.
 *
 * @param {object} ask  The lookup's ask.
 * @param {Function} closeOf  `(ask, pool, side) => Promise<number>`.
 */
async function _candleToken(ask, closeOf) {
  const best = await ask.bestPool();
  if (best === null) return 0;
  return closeOf(ask, best.pool, best.side);
}

/**
 * A candle size's close of the moment's own day, read by a request of
 * its own.
 *
 * @param {'hour'|'minute'} timeframe
 * @returns {Function}  `(ask, pool, side) => Promise<number>`.
 */
function _sizeClose(timeframe) {
  return (ask, pool, side) =>
    candleCloseAt(pool, ask.ts, side, ask.ids.geckoTerminalNetwork, timeframe);
}

/** The day's close: the lookup's day candle, when of the moment's day. */
async function _dayClose(ask, pool, side) {
  const candle = await ask.dayCandle(pool, side);
  return closeOfMomentsDay(candle, ask.ts, "day", pool);
}

/** The last-known price: the lookup's day candle, of whatever day. */
async function _lastKnown(ask, pool, side) {
  return lastKnownClose(await ask.dayCandle(pool, side), ask.ts, pool);
}

/**
 * A pool's candles as a part of a lookup: its name, and how it is asked.
 *
 * @param {Function} closeOf  `(ask, pool, side) => Promise<number>`.
 * @param {string} what  The words a log line names the answer with.
 * @returns {object}
 */
function _candlePart(closeOf, what) {
  return Object.freeze({
    what,
    covers: (ids) => _covers(ids.geckoTerminalNetwork),
    pair: (ask) => _candlePair(ask, closeOf),
    token: (ask) => _candleToken(ask, closeOf),
  });
}

// ── CoinGecko (a listed coin's own hourly price) ────────────────────────────

/**
 * CoinGecko's own hourly price of a token nearest the moment, when the
 * token has an address and CoinGecko is asked (./coingecko-listed-history.js,
 * which asks only with a key, and only takes a price near enough).
 */
function _listedPrice(ask, token) {
  if (typeof token !== "string" || token === "") return 0;
  return listedCoinPriceNear(ask.ids.coinGeckoPlatform, token, ask.ts);
}

/**
 * CoinGecko's hourly price of a listed coin as a part of a lookup: an
 * estimate, asked after the pool's hour candle.
 */
const _LISTED_PART = Object.freeze({
  what: "CoinGecko, the coin's hourly price nearest the moment",
  covers: (ids) => _covers(ids.coinGeckoPlatform),
  pair: async (ask) => ({
    p0: ask.need0 ? await _listedPrice(ask, ask.t0) : 0,
    p1: ask.need1 ? await _listedPrice(ask, ask.t1) : 0,
  }),
  token: (ask) => _listedPrice(ask, ask.token),
});

// ── DefiLlama (the record nearest the moment) ───────────────────────────────

/**
 * DefiLlama's records nearest a lookup's moment, asked for at most once
 * however many steps read them: one request for every token named.
 *
 * @param {string} chain  DefiLlama's name for the tokens' chain.
 * @param {Array<string|undefined>} tokens  The tokens to price; one with
 *   no address is left out.
 * @param {number} ts  Unix seconds of the moment.
 * @returns {() => Promise<object>}  Gives the records, by lower-case
 *   address.
 */
function _llamaRecords(chain, tokens, ts) {
  const named = tokens.filter((t) => typeof t === "string" && t !== "");
  return _once(() => defiLlamaRecordsNear(chain, named, ts));
}

/**
 * DefiLlama's price of a token from the records, when its record is no
 * farther from the moment than one of DefiLlama's two windows allows.
 */
function _llamaPrice(records, token, ask, window) {
  if (typeof token !== "string" || token === "") return 0;
  const withinSec = defiLlamaWindows()[window];
  return priceWithin(records[token.toLowerCase()], ask.ts, withinSec);
}

/**
 * DefiLlama as a part of a lookup at one step: its record within the
 * step's window of the moment.
 *
 * @param {'atTheMinuteSec'|'estimateWithinSec'} window  The step's window.
 * @param {string} what  The words a log line names the answer with.
 */
function _llamaPart(window, what) {
  return Object.freeze({
    what,
    covers: (ids) => _covers(ids.defiLlamaChain),
    pair: async (ask) => {
      const records = await ask.llamaRecords();
      return {
        p0: ask.need0 ? _llamaPrice(records, ask.t0, ask, window) : 0,
        p1: ask.need1 ? _llamaPrice(records, ask.t1, ask, window) : 0,
      };
    },
    token: async (ask) =>
      _llamaPrice(await ask.llamaRecords(), ask.token, ask, window),
  });
}

// ── the steps ───────────────────────────────────────────────────────────────

/**
 * What each ranked service gives a past-price lookup, by the name it is
 * ranked under (src/lib/price-service-rankings.js): its parts at each
 * step it has something to give at, in the order they are asked. A part
 * holds `what`, the words a log line names the answer with; `covers`,
 * whether the chain's ids name the chain where the part asks; and how
 * the answer is asked for, for a pool's two tokens (`pair`) and for one
 * token (`token`).
 */
const _SERVICES = Object.freeze({
  coingecko: Object.freeze({
    atTheMinute: [
      _candlePart(
        _sizeClose("minute"),
        "GeckoTerminal, the pool's minute candle",
      ),
    ],
    estimate: [
      _candlePart(_sizeClose("hour"), "GeckoTerminal, the pool's hour candle"),
      _LISTED_PART,
    ],
    dayClose: [
      _candlePart(
        _dayClose,
        "GeckoTerminal, the pool's day candle, the day's close",
      ),
    ],
    lastKnown: [
      _candlePart(
        _lastKnown,
        "GeckoTerminal, the pool's last-known price, the close of the last day it traded",
      ),
    ],
  }),
  defillama: Object.freeze({
    atTheMinute: [
      _llamaPart("atTheMinuteSec", "DefiLlama, its record at the minute"),
    ],
    estimate: [
      _llamaPart(
        "estimateWithinSec",
        "DefiLlama, its record nearest the moment",
      ),
    ],
  }),
  moralis: Object.freeze({
    atTheMinute: [
      Object.freeze({
        what: "Moralis, at the block",
        covers: (ids) => _covers(ids.moralisChain),
        pair: _moralisPair,
        token: _moralisToken,
      }),
    ],
  }),
});

/**
 * Every part of a lookup, in the order it is asked: each step in turn,
 * and within it each service in the operator's order, with the parts it
 * has at that step that cover the chain.
 *
 * @param {object} ids  The chain's id at each price service.
 * @returns {Array<{what: string, pair: Function, token: Function}>}
 */
function _partsInOrder(ids) {
  const services = pastPriceOrder().map((name) => _SERVICES[name]);
  return _STEPS.flatMap((step) =>
    services
      .flatMap((service) => service[step] ?? [])
      .filter((part) => part.covers(ids)),
  );
}

/** Log which service gave a token's past price, and at which step. */
function _logAnswer(token, price, what, ts) {
  log.info(
    "[price-fetcher] past price of %s at ts=%d → $%s (%s)",
    formatToken(token),
    ts,
    price,
    what,
  );
}

/**
 * Log each pool token the caller asked a price for and no service gave
 * one: a token it named, and held no price of.
 *
 * @param {object} o   What `historicalPairPrices` was asked.
 * @param {number} p0  Token0's price found, 0 for none.
 * @param {number} p1  Token1's price found, 0 for none.
 */
function _logUnpriced(o, p0, p1) {
  const tokens = [
    [o.t0, o.known0, p0],
    [o.t1, o.known1, p1],
  ];
  for (const [token, known, price] of tokens)
    if (token && known === null && price === 0)
      log.warn(
        "[price-fetcher] no price service gave a past price of %s at ts=%d",
        formatToken(token),
        o.ts,
      );
}

/**
 * What the parts of a pair lookup share: what was asked, and each lookup
 * a service needs first, made at most once however many parts read it:
 * the pool's orientation at GeckoTerminal, its day candles, and
 * DefiLlama's records for the tokens the caller wants a price of.
 *
 * @param {object} o  What `historicalPairPrices` was asked.
 * @param {boolean} wanted0  Whether token0's price is wanted.
 * @param {boolean} wanted1  Whether token1's price is wanted.
 * @returns {object}
 */
function _pairAsk(o, wanted0, wanted1) {
  return {
    ...o,
    orientation: _once(async () => {
      const orientation = await getGeckoPoolOrientation(
        o.ids.geckoTerminalNetwork,
        o.poolAddr,
        o.t0,
        o.t1,
      );
      flushGeckoPoolCache();
      if (orientation === null)
        log.warn(
          "[price-fetcher] GeckoTerminal orientation unknown for pool %s — no historical price from it this time",
          o.poolAddr,
        );
      return orientation;
    }),
    dayCandle: _dayCandleOnce(o.ts, o.ids.geckoTerminalNetwork),
    llamaRecords: _llamaRecords(
      o.ids.defiLlamaChain,
      [wanted0 ? o.t0 : undefined, wanted1 ? o.t1 : undefined],
      o.ts,
    ),
  };
}

/**
 * The USD prices of a pool's two tokens at a past moment.
 *
 * A token whose price the caller already holds is not asked for. The
 * steps are walked until both prices are found; a token no service can
 * price comes back 0, and the caller decides what that means. On a chain
 * no service covers, none is asked and nothing is logged.
 *
 * @param {object} o
 * @param {string} o.poolAddr  The pool's address.
 * @param {number} o.ts        Unix seconds of the moment.
 * @param {object} o.ids       The chain's id at each price service
 *   (`priceServices` in chains.json).
 * @param {string} [o.t0]      Token0's address.
 * @param {string} [o.t1]      Token1's address.
 * @param {number} [o.blockNumber]  The moment's block, which Moralis
 *   prices by; without it Moralis is not asked.
 * @param {number|null} o.known0  Token0's price when the caller holds
 *   it, else null.
 * @param {number|null} o.known1  Token1's price when the caller holds
 *   it, else null.
 * @returns {Promise<{price0: number, price1: number}>}
 */
async function historicalPairPrices(o) {
  const wanted0 = o.known0 === null;
  const wanted1 = o.known1 === null;
  const ask = _pairAsk(o, wanted0, wanted1);
  let p0 = o.known0 ?? 0;
  let p1 = o.known1 ?? 0;
  const parts = _partsInOrder(o.ids);
  for (const part of parts) {
    const need0 = wanted0 && p0 === 0;
    const need1 = wanted1 && p1 === 0;
    if (!need0 && !need1) break;
    const got = await part.pair({ ...ask, need0, need1 });
    if (need0 && got.p0 > 0) {
      p0 = got.p0;
      _logAnswer(o.t0, p0, part.what, o.ts);
    }
    if (need1 && got.p1 > 0) {
      p1 = got.p1;
      _logAnswer(o.t1, p1, part.what, o.ts);
    }
  }
  if (parts.length > 0) _logUnpriced(o, p0, p1);
  return { price0: p0, price1: p1 };
}

/**
 * One token's USD price at a past moment, with no pool in hand.
 *
 * @param {object} o
 * @param {string} o.token  The token's address.
 * @param {number} o.ts     Unix seconds of the moment.
 * @param {object} o.ids    The chain's id at each price service.
 * @param {number} [o.blockNumber]  The moment's block, which Moralis
 *   prices by; without it Moralis is not asked.
 * @returns {Promise<number>} The price, or 0 when no service has one.
 */
async function historicalTokenPrice(o) {
  const ask = {
    ...o,
    bestPool: _once(async () => {
      const best = await getBestPoolForToken(
        o.ids.geckoTerminalNetwork,
        o.token,
      );
      flushGeckoPoolCache();
      return best;
    }),
    dayCandle: _dayCandleOnce(o.ts, o.ids.geckoTerminalNetwork),
    llamaRecords: _llamaRecords(o.ids.defiLlamaChain, [o.token], o.ts),
  };
  for (const part of _partsInOrder(o.ids)) {
    const price = await part.token(ask);
    if (price > 0) {
      _logAnswer(o.token, price, part.what, o.ts);
      return price;
    }
  }
  return 0;
}

module.exports = {
  historicalPairPrices,
  historicalTokenPrice,
  _fetchMoralisHistorical,
};

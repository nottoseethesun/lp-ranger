"use strict";

/**
 * @file test/helpers/price-service-stand-in.js
 * @description A stand-in for the price services LP Ranger asks over the
 *   network, for the tests of which service a price lookup asks, and in
 *   what order.
 *
 *   The price modules ask each service with the global `fetch`, and offer
 *   no seam for it. `standInForPriceServices` replaces it for one case and
 *   records every request, in the order made. A request is answered as
 *   the service itself answers, from the prices the case gives; one the
 *   case gives no price for gets what that service says when it has none.
 *   The case's `afterEach` calls `restore`, which puts the real `fetch`
 *   back.
 *
 *   Each service's address is the one LP Ranger asks
 *   (price-services.json, through src/lib/price-service-urls.js), so a
 *   request the app sends anywhere else fails its case as a request to
 *   no known service.
 */

const {
  DEXSCREENER_API,
  GECKO_TERMINAL_API,
  MORALIS_API,
  priceServiceBaseUrl,
} = require("../../src/lib/price-service-urls");

/** An answer in the shape `fetch` resolves to. */
const _answer = (status, body) => ({
  ok: status === 200,
  status,
  json: async () => body,
});

/** A token's price in a table keyed by address, whatever its case. */
function _priceOf(table, token) {
  if (table === undefined) return undefined;
  const wanted = String(token).toLowerCase();
  const key = Object.keys(table).find((k) => k.toLowerCase() === wanted);
  return key === undefined ? undefined : table[key];
}

/** Unix seconds of an ISO time. */
const at = (iso) => Date.parse(iso) / 1000;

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

/** DexScreener: a token's pairs, the token the base of each. */
function _dexScreener(url, answers) {
  const token = url.pathname.split("/").pop();
  const price = _priceOf(answers.now?.DexScreener, token);
  const asked = { service: "DexScreener", what: "price now", token };
  if (price === undefined) return [asked, _answer(200, { pairs: null })];
  const pair = {
    chainId: answers.dexScreenerChain,
    baseToken: { address: token },
    priceUsd: String(price),
    liquidity: { usd: 1e6 },
  };
  return [asked, _answer(200, { pairs: [pair] })];
}

/** GeckoTerminal: a token's price now. */
function _geckoNow(parts, answers) {
  const [, network, , token] = parts;
  const price = _priceOf(answers.now?.GeckoTerminal, token);
  const prices = price === undefined ? {} : { [token]: String(price) };
  return [
    { service: "GeckoTerminal", what: "price now", token, network },
    _answer(200, { data: { attributes: { token_prices: prices } } }),
  ];
}

/**
 * GeckoTerminal: a pool's newest candles of one size that start at or
 * before the second asked for, as its free api was measured to answer.
 */
function _geckoCandles(parts, url, answers) {
  const [, network, , pool, , timeframe] = parts;
  const side = url.searchParams.get("token");
  const before = Number(url.searchParams.get("before_timestamp"));
  const limit = Number(url.searchParams.get("limit"));
  const asked = {
    service: "GeckoTerminal",
    what: `${timeframe} candle`,
    pool,
    network,
    side,
    before,
    limit,
  };
  const all =
    side === "quote" && answers.quoteCandles !== undefined
      ? answers.quoteCandles
      : answers.candles;
  const list = (all?.[timeframe] ?? [])
    .filter((c) => c[0] <= before)
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit);
  return [asked, _answer(200, { data: { attributes: { ohlcv_list: list } } })];
}

/** GeckoTerminal: a pool, which names its base token. */
function _geckoPool(parts, answers) {
  const [, network, , pool] = parts;
  const asked = { service: "GeckoTerminal", what: "pool", pool, network };
  if (answers.baseToken === undefined) return [asked, _answer(404, {})];
  const id = `${network}_${answers.baseToken.toLowerCase()}`;
  return [
    asked,
    _answer(200, { data: { relationships: { base_token: { data: { id } } } } }),
  ];
}

/** GeckoTerminal: a token's pools, the pool to read its price from first. */
function _geckoPoolsOfToken(parts, answers) {
  const [, network, , token] = parts;
  const best = _priceOf(answers.bestPools, token);
  const asked = {
    service: "GeckoTerminal",
    what: "pools of token",
    token,
    network,
  };
  if (best === undefined) return [asked, _answer(200, { data: [] })];
  const here = { data: { id: `${network}_${token}` } };
  const other = { data: { id: `${network}_0x${"e".repeat(40)}` } };
  const pool = {
    attributes: {
      address: best.pool,
      name: "A / B",
      reserve_in_usd: "1000000",
      volume_usd: { h24: "5000" },
    },
    relationships: {
      base_token: best.side === "base" ? here : other,
      quote_token: best.side === "base" ? other : here,
    },
  };
  return [asked, _answer(200, { data: [pool] })];
}

/** GeckoTerminal, by the request's path below its address. */
function _geckoTerminal(url, answers) {
  const base = new URL(GECKO_TERMINAL_API).pathname;
  const parts = url.pathname.slice(base.length + 1).split("/");
  if (parts[0] === "simple") return _geckoNow(parts.slice(1), answers);
  if (parts[4] === "ohlcv") return _geckoCandles(parts, url, answers);
  if (parts[2] === "tokens") return _geckoPoolsOfToken(parts, answers);
  return _geckoPool(parts, answers);
}

/** Moralis: a token's price now, or at a block. */
function _moralis(url, answers, headers) {
  const token = url.pathname.split("/").slice(-2)[0];
  const block = url.searchParams.get("to_block");
  const asked = {
    service: "Moralis",
    what: block === null ? "price now" : "price at block",
    token,
    chain: url.searchParams.get("chain"),
    key: headers?.["X-API-Key"],
  };
  if (block !== null) asked.block = Number(block);
  const table = block === null ? answers.now?.Moralis : answers.atBlock;
  const price = _priceOf(table, token);
  if (price === undefined)
    return [asked, _answer(404, { message: "No liquidity pools found" })];
  return [asked, _answer(200, { usdPrice: price })];
}

/**
 * DefiLlama: each coin's price record, now or nearest a past moment. A
 * coin it has no record for is left out of the answer. A record now is
 * `llamaAgeSec` old; one near a past moment is `awaySec` from it.
 */
function _defiLlama(url, answers) {
  const parts = url.pathname.split("/");
  const coins = decodeURIComponent(parts.pop()).split(",");
  const past = parts.at(-2) === "historical";
  const moment = past ? Number(parts.at(-1)) : Math.floor(Date.now() / 1000);
  const tokens = coins.map((coin) => coin.slice(coin.indexOf(":") + 1));
  const asked = {
    service: "DefiLlama",
    what: past ? "record near moment" : "price now",
    chain: coins[0].slice(0, coins[0].indexOf(":")),
    tokens,
  };
  if (past) asked.moment = moment;
  const found = {};
  coins.forEach((coin, i) => {
    if (past) {
      const record = _priceOf(answers.llamaNear, tokens[i]);
      if (record !== undefined)
        found[coin] = {
          price: record.price,
          timestamp: moment + record.awaySec,
          confidence: 0.99,
        };
      return;
    }
    const price = _priceOf(answers.now?.DefiLlama, tokens[i]);
    if (price !== undefined)
      found[coin] = {
        price,
        timestamp: moment - (answers.llamaAgeSec ?? 0),
        confidence: 0.99,
      };
  });
  return [asked, _answer(200, { coins: found })];
}

/** The service a request is for, and its answer. */
function _route(url, answers, headers) {
  const href = url.href;
  if (href.startsWith(DEXSCREENER_API)) return _dexScreener(url, answers);
  if (href.startsWith(GECKO_TERMINAL_API)) return _geckoTerminal(url, answers);
  if (href.startsWith(MORALIS_API)) return _moralis(url, answers, headers);
  if (href.startsWith(priceServiceBaseUrl("defiLlama")))
    return _defiLlama(url, answers);
  throw new Error(`a request to no known price service: ${href}`);
}

/**
 * Stand in for the price services until `restore` is called.
 *
 * @param {object} [answers]  What each service has; a price left out is
 *   one the service does not have.
 * @param {{DexScreener?: object, GeckoTerminal?: object, DefiLlama?: object,
 *   Moralis?: object}} [answers.now]  Each service's prices now, by token
 *   address.
 * @param {number} [answers.llamaAgeSec]  How old DefiLlama's prices now
 *   are, in seconds; left out, they are of this second.
 * @param {Object<string, {price: number, awaySec: number}>}
 *   [answers.llamaNear]  The record DefiLlama holds nearest any past
 *   moment, by token address: its price, and how many seconds after the
 *   moment it is of (before it, when negative).
 * @param {string} [answers.dexScreenerChain]  DexScreener's id of the
 *   chain its pairs are on.
 * @param {object} [answers.atBlock]  Moralis's prices at any block, by
 *   token address.
 * @param {{minute?: number[][], hour?: number[][], day?: number[][]}}
 *   [answers.candles]  A pool's candles at GeckoTerminal, for either side
 *   of the pool.
 * @param {object} [answers.quoteCandles]  The quote side's candles, where
 *   they differ from the base side's.
 * @param {string} [answers.baseToken]  The base token GeckoTerminal names
 *   for any pool; left out, it knows no pool.
 * @param {Object<string, {pool: string, side: 'base'|'quote'}>}
 *   [answers.bestPools]  The pool GeckoTerminal lists first for a token.
 * @param {Object<string, number|'unreachable'>} [answers.failing]  How a
 *   kind of request fails, by its service and what it asks for ("Moralis
 *   price at block"): with the http status given, or, for "unreachable",
 *   before any answer.
 * @returns {{asked: object[], names: () => string[], restore: () => void}}
 *   `asked` is every request made, in order; `names` gives each as its
 *   service and what it asked for.
 */
function standInForPriceServices(answers = {}) {
  const asked = [];
  /*-
   *  TEST-ONLY global swap: the price modules ask every service with the
   *  global `fetch` and take no seam for it. The original is captured
   *  here, and `restore` puts it back pristine.
   */
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (address, options) => {
    const [request, answer] = _route(
      new URL(String(address)),
      answers,
      options?.headers,
    );
    asked.push(request);
    const failure = answers.failing?.[`${request.service} ${request.what}`];
    if (failure === "unreachable") throw new Error("connection refused");
    if (failure !== undefined) return _answer(failure, {});
    return answer;
  };
  return {
    asked,
    names: () => asked.map((a) => `${a.service} ${a.what}`),
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

module.exports = { standInForPriceServices, candle, at };

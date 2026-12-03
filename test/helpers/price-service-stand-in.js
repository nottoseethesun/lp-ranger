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
 *   no known service. CoinGecko is at three addresses: GeckoTerminal,
 *   which takes no key, and CoinGecko's own api for each type of key,
 *   which answers the same requests under `/onchain`. A request to the
 *   first is recorded as GeckoTerminal's, and one to either of the others
 *   as CoinGecko's, with the key it carried and the key's type. DexTools
 *   is at one address for each of its plans, and takes a key only at the
 *   address of the key's plan.
 *
 *   A service that answers only with a key answers nothing without one,
 *   as the service itself does: Moralis and CoinGecko's own api refuse
 *   with http 401, and DexTools with 403. So a request the app sends
 *   without its key, or with the key in the wrong header, gets no price
 *   here, and the case that expected one fails.
 */

const {
  DEXTOOLS_KEY_HEADER,
} = require("crypto-price-fetchers/dex-prices/dextools");
const {
  DEXSCREENER_API,
  GECKO_TERMINAL_API,
  MORALIS_API,
  priceServiceBaseUrl,
} = require("../../src/lib/price-service-urls");
const {
  coinGeckoKeyApi,
  COINGECKO_KEY_TYPE_NAMES,
} = require("../../src/lib/coingecko-key");

/**
 * An answer as `fetch` resolves to one: a real `Response`, which the
 * DexTools requests read whole before they hand it on.
 */
const _answer = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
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

/**
 * DexTools, asked at one plan's address with a key. Only the address of
 * the key's plan (`answers.dexToolsPlan`) takes the key; every other
 * refuses it, as does every address when the case names no plan. Two
 * requests are answered: the list of blockchains, which LP Ranger asks a
 * plan about a key with, and a token's price now, inside the `data`
 * wrapper DexTools's own client reads it from. DexTools's reference does
 * not say what it answers for a token it has no price for; here it is a
 * 404, and LP Ranger reads any answer with no price above zero as none.
 */
function _dexTools(url, answers, headers) {
  // /<plan>/v2/blockchain, or /<plan>/v2/token/<chain>/<address>/price
  const [, plan, , kind, chain, token] = url.pathname.split("/");
  const who = {
    service: "DexTools",
    plan,
    key: headers?.[DEXTOOLS_KEY_HEADER],
  };
  const asked =
    kind === "blockchain"
      ? { ...who, what: "plan check" }
      : { ...who, what: "price now", chain, token };
  // No plan's address takes a request that carries no key.
  if (who.key === undefined || plan !== answers.dexToolsPlan)
    return [asked, _answer(403, { statusCode: 403, message: "Forbidden" })];
  if (kind === "blockchain")
    return [asked, _answer(200, { statusCode: 200, data: { results: [] } })];
  const price = _priceOf(answers.now?.DexTools, token);
  if (price === undefined)
    return [asked, _answer(404, { statusCode: 404, message: "Not found" })];
  return [
    asked,
    _answer(200, { statusCode: 200, data: { price, priceChain: price / 2 } }),
  ];
}

/** The pools api: a token's price now. */
function _poolsNow(who, parts, answers) {
  const [, network, , token] = parts;
  const price = _priceOf(answers.now?.GeckoTerminal, token);
  const prices = price === undefined ? {} : { [token]: String(price) };
  return [
    { ...who, what: "price now", token, network },
    _answer(200, { data: { attributes: { token_prices: prices } } }),
  ];
}

/**
 * The pools api: a pool's newest candles of one size that start at or
 * before the second asked for, as GeckoTerminal's free api was measured
 * to answer.
 */
function _poolsCandles(who, parts, url, answers) {
  const [, network, , pool, , timeframe] = parts;
  const side = url.searchParams.get("token");
  const before = Number(url.searchParams.get("before_timestamp"));
  const limit = Number(url.searchParams.get("limit"));
  const asked = {
    ...who,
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

/** The pools api: a pool, which names its base token. */
function _poolsPool(who, parts, answers) {
  const [, network, , pool] = parts;
  const asked = { ...who, what: "pool", pool, network };
  if (answers.baseToken === undefined) return [asked, _answer(404, {})];
  const id = `${network}_${answers.baseToken.toLowerCase()}`;
  return [
    asked,
    _answer(200, { data: { relationships: { base_token: { data: { id } } } } }),
  ];
}

/** The pools api: a token's pools, the pool to read its price from first. */
function _poolsOfToken(who, parts, answers) {
  const [, network, , token] = parts;
  const best = _priceOf(answers.bestPools, token);
  const asked = { ...who, what: "pools of token", token, network };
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

/**
 * The pools api, by the request's path below it: GeckoTerminal's, and
 * the same under `/onchain` at CoinGecko's own api.
 * @param {object} who  What every record of the request carries: the
 *   service asked, and for a keyed request the key and its type.
 * @param {string} path  The request's path below the pools api.
 */
function _poolsApi(who, path, url, answers) {
  const parts = path.split("/").filter((part) => part !== "");
  if (parts[0] === "simple") return _poolsNow(who, parts.slice(1), answers);
  if (parts[4] === "ohlcv") return _poolsCandles(who, parts, url, answers);
  if (parts[2] === "tokens") return _poolsOfToken(who, parts, answers);
  return _poolsPool(who, parts, answers);
}

/**
 * CoinGecko's own api, asked with a key: the pools api under `/onchain`,
 * a listed coin's hourly prices over a span, and its ping.
 */
function _coinGecko(keyType, url, answers, headers) {
  const api = coinGeckoKeyApi(keyType);
  const who = { service: "CoinGecko", keyType, key: headers?.[api.header] };
  const path = url.pathname.slice(new URL(api.baseUrl).pathname.length);
  /*-
   *  A request with no key in this type's header is refused as CoinGecko
   *  refuses one: http 401, its code for a missing key. A request the
   *  app sends without its key therefore gets no price here.
   */
  if (who.key === undefined)
    return [
      { ...who, what: "request with no key" },
      _answer(401, { status: { error_code: 10002 } }),
    ];
  if (path.startsWith("/onchain/"))
    return _poolsApi(who, path.slice("/onchain".length), url, answers);
  if (path === "/ping")
    return [{ ...who, what: "ping" }, _answer(200, { gecko_says: "ok" })];
  // /coins/<platform>/contract/<address>/market_chart/range
  const [, , platform, , address] = path.split("/");
  const from = Number(url.searchParams.get("from"));
  const to = Number(url.searchParams.get("to"));
  const moment = (from + to) / 2;
  const points = (_priceOf(answers.listed, address) ?? [])
    .map((p) => [(moment + p.awaySec) * 1000, p.price])
    .filter(
      ([ms]) =>
        answers.listedBeyondSpan === true ||
        (ms >= from * 1000 && ms <= to * 1000),
    );
  return [
    {
      ...who,
      what: "listed coin's hourly prices",
      platform,
      address,
      from,
      to,
    },
    _answer(200, { prices: points, market_caps: [], total_volumes: [] }),
  ];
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
  // Moralis answers nothing without a key, as the service itself does.
  if (asked.key === undefined)
    return [asked, _answer(401, { message: "API KEY is missing" })];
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
  if (href.startsWith(`${priceServiceBaseUrl("dexTools")}/`))
    return _dexTools(url, answers, headers);
  if (href.startsWith(GECKO_TERMINAL_API)) {
    const path = url.pathname.slice(
      new URL(GECKO_TERMINAL_API).pathname.length,
    );
    return _poolsApi({ service: "GeckoTerminal" }, path, url, answers);
  }
  if (href.startsWith(MORALIS_API)) return _moralis(url, answers, headers);
  if (href.startsWith(priceServiceBaseUrl("defiLlama")))
    return _defiLlama(url, answers);
  for (const keyType of COINGECKO_KEY_TYPE_NAMES)
    if (href.startsWith(`${coinGeckoKeyApi(keyType).baseUrl}/`))
      return _coinGecko(keyType, url, answers, headers);
  throw new Error(`a request to no known price service: ${href}`);
}

/**
 * Stand in for the price services until `restore` is called.
 *
 * @param {object} [answers]  What each service has; a price left out is
 *   one the service does not have.
 * @param {{DexTools?: object, DexScreener?: object, GeckoTerminal?: object,
 *   DefiLlama?: object, Moralis?: object}} [answers.now]  Each service's
 *   prices now, by token address. GeckoTerminal's are also what
 *   CoinGecko's own api answers a keyed request with.
 * @param {string} [answers.dexToolsPlan]  The DexTools plan whose address
 *   takes a key; left out, every plan's address refuses one.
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
 *   [answers.candles]  A pool's candles, for either side of the pool, at
 *   GeckoTerminal and at CoinGecko's own api alike.
 * @param {object} [answers.quoteCandles]  The quote side's candles, where
 *   they differ from the base side's.
 * @param {string} [answers.baseToken]  The base token named for any
 *   pool; left out, no pool is known.
 * @param {Object<string, {pool: string, side: 'base'|'quote'}>}
 *   [answers.bestPools]  The pool listed first for a token.
 * @param {Object<string, Array<{price: number, awaySec: number}>>}
 *   [answers.listed]  CoinGecko's own hourly prices of a listed coin, by
 *   the coin's address: each price, and how many seconds after the moment
 *   asked about it is of. A coin left out is one CoinGecko does not list.
 * @param {boolean} [answers.listedBeyondSpan]  True to answer with every
 *   one of those prices, those outside the span asked for included, as a
 *   service that gives more than it was asked does; left out, only the
 *   prices inside the span come back.
 * @param {Object<string, number|'unreachable'>} [answers.failing]  How a
 *   kind of request fails, by its service and what it asks for ("Moralis
 *   price at block", "CoinGecko minute candle"): with the http status
 *   given, or, for "unreachable", before any answer.
 * @param {Object<string, object>} [answers.failingBody]  The body a
 *   failing kind of request is answered with, by the same name; left
 *   out, an empty one.
 * @returns {{asked: object[], sent: object[], names: () => string[],
 *   restore: () => void}}
 *   `asked` is every request made, in order, as what it asked of which
 *   service; `sent` is the same requests as they went out, each with its
 *   address, its headers and whether it follows a redirect; `names`
 *   gives each as its service and what it asked for.
 */
function standInForPriceServices(answers = {}) {
  const asked = [];
  const sent = [];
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
    sent.push({
      service: request.service,
      what: request.what,
      url: String(address),
      headers: options?.headers ?? {},
      redirect: options?.redirect,
    });
    const kind = `${request.service} ${request.what}`;
    const failure = answers.failing?.[kind];
    if (failure === "unreachable") throw new Error("connection refused");
    if (failure !== undefined)
      return _answer(failure, answers.failingBody?.[kind] ?? {});
    return answer;
  };
  return {
    asked,
    sent,
    names: () => asked.map((a) => `${a.service} ${a.what}`),
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

module.exports = { standInForPriceServices, candle, at };

/**
 * @file src/bot/price-sources-current.js
 * @module priceSourcesCurrent
 * @description
 * The services that answer a token's CURRENT USD price, and the list of
 * them a lookup walks, `currentPriceSources`: DexTools, DexScreener,
 * CoinGecko, DefiLlama and Moralis. DexTools answers only with the
 * operator's key, at the pace of the key's plan (./dextools-prices.js).
 * CoinGecko is asked for the price at the pools of decentralized
 * exchanges: through GeckoTerminal, its public api, with no key, and at
 * its own api with the operator's key (./coingecko-request.js).
 *
 * DefiLlama's price is one it recorded some time ago, and its answer
 * says when. It counts as a price now only while it is no older than
 * LP Ranger itself keeps a current price, which the lookup passes
 * (`freshWithinMs`); an older one is passed over for the next service.
 *
 * The order is the operator's. `currentPriceSources` takes it from
 * ./price-order.js: the services that give only a price now, in their
 * ranking, then the services that give a price now and at a past moment,
 * in theirs. Every lookup of a current price is built on this one list:
 * a token's (`fetchTokenPriceUsd`) and the dust unit's
 * (`fetchDustUnitPriceUsd`), both in ./price-fetcher.js, and the compare
 * tool's (util/diagnostic/verify-compound-usd). None has an order of its
 * own.
 *
 * Each fetcher takes the service's own id for the token's chain, because
 * each service names chains its own way. The ids come as one set
 * (`priceServices`): the active chain's from its chains.json entry, the
 * dust unit's reference tokens' from dust-threshold.json. "" means the
 * service does not cover the chain, and it is then left out of the list.
 */

"use strict";

const { log } = require("../lib/log");
const { formatToken: _formatToken } = require("./price-source-cascade");
const { currentPriceOrder } = require("./price-order");
const { defiLlamaCurrent } = require("./defillama-prices");
const { dexToolsCurrent, dexToolsUsable } = require("./dextools-prices");
const { coinGeckoPoolsRequest } = require("./coingecko-request");
const { usableKey, noteKeyAnswer, isKeyRefusal } = require("./price-key-rest");
const { readErrorReply, replyForLog } = require("../lib/http-error-reply");
const { DEXSCREENER_API, MORALIS_API } = require("../lib/price-service-urls");

/**
 * The Moralis key, but only when it may be used: stored, left on by the
 * operator, and not resting after Moralis refused it (`usableKey`,
 * ./price-key-rest.js).
 *
 * One gate rather than a check at each of the call sites — the question
 * "may we call Moralis?" has exactly one answer, and several copies of
 * it are several chances for them to drift.
 *
 * Returns null when Moralis is not to be asked, which is precisely when
 * the lookup goes on to the next service.
 * @returns {string|null}
 */
function _moralisKey() {
  const held = usableKey("moralis");
  return held === null ? null : held.key;
}

/**
 * Moralis as a price-source entry, or nothing at all when it is not
 * usable.
 *
 * Returns an empty list rather than a source that returns 0, because
 * the cascade logs a zero as "Moralis miss — no data". That reads as
 * "Moralis was asked and had nothing", which is indistinguishable from
 * a real miss and left an operator who had just switched Moralis off
 * watching lines that said it was still being consulted. A source that
 * is not in the list produces no line, which is the truth.
 *
 * @param {Function} fn  The fetcher to run when Moralis IS usable.
 * @returns {Array<{name: string, fn: Function}>}  One entry, or none.
 */
function _moralisSource(fn) {
  return _moralisKey() ? [{ name: "Moralis", fn }] : [];
}

// ── DexScreener ──────────────────────────────────────────────────────────────

/**
 * Whether a DexScreener pair prices a token: the pair is on the chain
 * asked for, and the token is its base. DexScreener lists a token's pairs
 * whichever side of each it is on, and a pair's `priceUsd` is its base
 * token's price, so a pair the token is the quote of holds the other
 * coin's price. A pair that names no base token cannot be told apart from
 * one, and is left out with it.
 *
 * @param {object} pair - One pair of DexScreener's answer.
 * @param {string} chain - DexScreener's id for the token's chain.
 * @param {string} tokenAddress - The token whose price is asked for.
 * @returns {boolean}
 */
function _pricesToken(pair, chain, tokenAddress) {
  if (pair?.chainId !== chain) return false;
  const base = pair?.baseToken?.address;
  return (
    typeof base === "string" &&
    base.toLowerCase() === tokenAddress.toLowerCase()
  );
}

/**
 * Fetch USD price for a token from the DexScreener API.
 *
 * Of the returned pairs, reads only those on the requested chain that the
 * token is the base of (`_pricesToken`), and takes the price of the one
 * with the highest USD liquidity. A pair the token is the quote of is
 * passed over for the next rather than inverted into the token's price.
 *
 * @param {string} tokenAddress - ERC-20 contract address.
 * @param {string} chain - DexScreener's id for the token's chain, which
 *   the pairs are filtered to.
 * @returns {Promise<number>} USD price; 0 when the service answers an error
 *   status or has no pair on the chain that the token is the base of. A
 *   network or parse failure rejects, and the cascade (`tryPriceSources`)
 *   catches and logs it.
 */
async function _fetchDexScreener(tokenAddress, chain) {
  const url = `${DEXSCREENER_API}/latest/dex/tokens/${tokenAddress}`;

  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  if (!res.ok) {
    log.warn(
      "[price-fetcher] DexScreener price of %s status=%d, its reply: %s",
      _formatToken(tokenAddress),
      res.status,
      replyForLog(await readErrorReply(res)),
    );
    return 0;
  }

  const json = await res.json();
  const pairs = json?.pairs;

  if (!Array.isArray(pairs) || pairs.length === 0) {
    return 0;
  }

  // Keep the pairs on the requested chain that price this token.
  const ownPairs = pairs.filter((p) => _pricesToken(p, chain, tokenAddress));

  if (ownPairs.length === 0) {
    return 0;
  }

  // Select the pair with the highest USD liquidity.
  const best = ownPairs.reduce((a, b) => {
    const liqA = Number(a?.liquidity?.usd ?? 0);
    const liqB = Number(b?.liquidity?.usd ?? 0);
    return liqB > liqA ? b : a;
  });

  const price = Number(best?.priceUsd ?? 0);
  return Number.isFinite(price) ? price : 0;
}

// ── GeckoTerminal (current price) ────────────────────────────────────────────

/**
 * Fetch current USD price for a token from CoinGecko's simple price api
 * for decentralized exchanges: GeckoTerminal with no key, CoinGecko's own
 * api with one (./coingecko-request.js, which also keeps each to its
 * pace).
 *
 * Returns 0 when the service answers an error status or has no price for
 * the token.  A request that cannot be sent rejects, and the cascade
 * catches it.
 *
 * @param {string} tokenAddress - ERC-20 contract address.
 * @param {string} network - GeckoTerminal's id for the token's chain.
 * @returns {Promise<number>} USD price (0 if unavailable).
 */
async function _fetchGeckoTerminalCurrent(tokenAddress, network) {
  const token = tokenAddress.toLowerCase();
  const res = await coinGeckoPoolsRequest(
    `/simple/networks/${network}/token_price/${token}`,
  );
  if (!res.ok) {
    log.warn(
      "[price-fetcher] GeckoTerminal price of %s status=%d, its reply: %s",
      _formatToken(tokenAddress),
      res.status,
      replyForLog(res.body),
    );
    return 0;
  }
  const prices = res.body?.data?.attributes?.token_prices;
  if (!prices) return 0;
  const price = Number(prices[token]);
  return Number.isFinite(price) && price > 0 ? price : 0;
}

// ── Moralis (current price) ──────────────────────────────────────────────────

/**
 * Fetch current USD price from the Moralis Token API.
 * Requires a decrypted Moralis API key in api-key-holder. A refusal of
 * the key rests it (./price-key-rest.js), so the next lookup does not
 * ask Moralis again at once.
 *
 * @param {string} tokenAddress - ERC-20 contract address.
 * @param {string} chain - Moralis's hex id for the token's chain.
 * @returns {Promise<number>} USD price (0 if unavailable).
 */
async function _fetchMoralisCurrent(tokenAddress, chain) {
  const apiKey = _moralisKey();
  if (!apiKey) return 0;
  const url =
    `${MORALIS_API}/erc20` +
    `/${tokenAddress}/price?chain=${chain}&include=percent_change`;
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
          "[price-fetcher] Moralis current price of %s on %s status=%d, its reply: %s",
          _formatToken(tokenAddress),
          chain,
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
      "[price-fetcher] Moralis current error token=%s chain=%s — %s",
      _formatToken(tokenAddress),
      chain,
      err.message ?? err,
    );
    return 0;
  }
}

// ── DefiLlama (current price) ────────────────────────────────────────────────

/**
 * DefiLlama's price of a token, when its record is fresh enough to count
 * as a price now. An older one answers 0, as no price does, and a log
 * line says how old it is.
 *
 * @param {string} tokenAddress - ERC-20 contract address.
 * @param {string} chain - DefiLlama's name for the token's chain.
 * @param {number} freshWithinMs - The oldest a price may be to count as a
 *   price now, in milliseconds.
 * @returns {Promise<number>} USD price (0 if unavailable or too old).
 */
async function _fetchDefiLlamaCurrent(tokenAddress, chain, freshWithinMs) {
  const record = await defiLlamaCurrent(chain, tokenAddress);
  if (record === null) return 0;
  const ageMs = Date.now() - record.timestamp * 1000;
  if (ageMs <= freshWithinMs) return record.price;
  log.info(
    "[price-fetcher] DefiLlama's price of %s is %d min old, so it is not a price now — passed over",
    _formatToken(tokenAddress),
    Math.round(ageMs / 60000),
  );
  return 0;
}

// ── the cascade's order ──────────────────────────────────────────────────────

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
 * How each ranked service is asked for a token's price now, by the name
 * it is ranked under (src/lib/price-service-rankings.js): given the
 * token, the chain's ids and the oldest a price may be, the sources it
 * adds to the list. A service that does not cover the chain adds none.
 * Neither does DexTools or Moralis, which answer only with a key, while
 * its key is not stored, switched on and unrested; nor DexTools while it
 * rests after a request it did not answer. A service left out is not
 * logged as a miss, as one that was asked and had no price is.
 * @type {Readonly<Object<string, (token: string, ids: object, freshWithinMs: number) => Array<{name: string, fn: Function}>>>}
 */
const _CURRENT_SOURCES = Object.freeze({
  dextools: (token, ids) =>
    _covers(ids.dexToolsChain) && dexToolsUsable()
      ? [
          {
            name: "DexTools",
            fn: () => dexToolsCurrent(ids.dexToolsChain, token),
          },
        ]
      : [],
  dexscreener: (token, ids) =>
    _covers(ids.dexScreenerChain)
      ? [
          {
            name: "DexScreener",
            fn: () => _fetchDexScreener(token, ids.dexScreenerChain),
          },
        ]
      : [],
  coingecko: (token, ids) =>
    _covers(ids.geckoTerminalNetwork)
      ? [
          {
            name: "GeckoTerminal",
            fn: () =>
              _fetchGeckoTerminalCurrent(token, ids.geckoTerminalNetwork),
          },
        ]
      : [],
  defillama: (token, ids, freshWithinMs) =>
    _covers(ids.defiLlamaChain)
      ? [
          {
            name: "DefiLlama",
            fn: () =>
              _fetchDefiLlamaCurrent(token, ids.defiLlamaChain, freshWithinMs),
          },
        ]
      : [],
  moralis: (token, ids) =>
    _covers(ids.moralisChain)
      ? _moralisSource(() => _fetchMoralisCurrent(token, ids.moralisChain))
      : [],
});

/**
 * The sources for a token's current price, in the operator's order
 * (`currentPriceOrder`, ./price-order.js), leaving out any service that
 * does not cover the token's chain. Left out rather than asked and
 * answered with 0, which the cascade would log as a miss, as it would a
 * service that had been asked.
 *
 * @param {string} tokenAddress  ERC-20 contract address.
 * @param {{dexToolsChain: string, dexScreenerChain: string,
 *   geckoTerminalNetwork: string, defiLlamaChain: string,
 *   moralisChain: string}} services  The ids of the token's chain at
 *   each service (`priceServices`).
 * @param {number} freshWithinMs  The oldest a price may be to count as a
 *   price now, in milliseconds: how long the lookup itself keeps one. A
 *   service whose answer says when its price is of is held to it.
 * @returns {Array<{name: string, fn: Function}>}
 */
function currentPriceSources(tokenAddress, services, freshWithinMs) {
  return currentPriceOrder().flatMap((service) =>
    _CURRENT_SOURCES[service](tokenAddress, services, freshWithinMs),
  );
}

module.exports = {
  currentPriceSources,
  _moralisKey,
  _moralisSource,
  _fetchDexScreener,
  _fetchGeckoTerminalCurrent,
  _fetchMoralisCurrent,
};

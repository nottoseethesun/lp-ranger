"use strict";

/**
 * @file util/dev/api-keys/key-services.js
 * @description
 * The price services whose api keys LP Ranger keeps, and the addresses a
 * request can be sent on to with one of those keys: what the api-key tool
 * lists, saves and forwards to.
 *
 * Each service is the key store's own entry (`SERVICES`,
 * crypto-price-fetchers/api-key-store): its name in the key file, its
 * name in messages, and the check that asks it whether it takes a key.
 * So the tool and the store judge a key one way, and a key the tool saves
 * is saved as the store saves it.
 *
 * A target is one address a request is forwarded to, with the header the
 * key goes in there. CoinGecko has two, since it takes a paid plan's key
 * at one api and a Demo key at another, and a developer needs to ask
 * either. The addresses and headers are the key store's too, so the tool
 * holds none of its own.
 */

const {
  SERVICES,
  COINGECKO_KEY_TYPES,
} = require("crypto-price-fetchers/api-key-store");
const {
  DEXTOOLS_API_URL,
  DEXTOOLS_KEY_HEADER,
} = require("crypto-price-fetchers/dex-prices/dextools");
const {
  MORALIS_API_URL,
  MORALIS_KEY_HEADER,
} = require("crypto-price-fetchers/dex-prices/moralis");

/**
 * The services whose keys the tool keeps, in the order it lists them.
 * @type {ReadonlyArray<object>}
 */
const KEY_SERVICES = Object.freeze([
  SERVICES.dextools,
  SERVICES.coingecko,
  SERVICES.moralis,
]);

/**
 * Where a request is forwarded to, by the name a request leads its path
 * with: the service whose key it carries, the address every path is
 * added to, and the header the key goes in.
 * @type {Readonly<Object<string, {service: string, base: string, header: string}>>}
 */
const TARGETS = Object.freeze({
  "coingecko-paid": Object.freeze({
    service: SERVICES.coingecko.service,
    base: COINGECKO_KEY_TYPES.paid.base,
    header: COINGECKO_KEY_TYPES.paid.header,
  }),
  "coingecko-demo": Object.freeze({
    service: SERVICES.coingecko.service,
    base: COINGECKO_KEY_TYPES.demo.base,
    header: COINGECKO_KEY_TYPES.demo.header,
  }),
  dextools: Object.freeze({
    service: SERVICES.dextools.service,
    base: DEXTOOLS_API_URL,
    header: DEXTOOLS_KEY_HEADER,
  }),
  moralis: Object.freeze({
    service: SERVICES.moralis.service,
    base: MORALIS_API_URL,
    header: MORALIS_KEY_HEADER,
  }),
});

/**
 * Find one of the tool's services by its name in the key file.
 *
 * @param {string} name  Such as "coingecko".
 * @returns {object|undefined} The service, or undefined for a name the
 *   tool keeps no key for.
 */
function keyServiceNamed(name) {
  return KEY_SERVICES.find((service) => service.service === name);
}

module.exports = { KEY_SERVICES, TARGETS, keyServiceNamed };

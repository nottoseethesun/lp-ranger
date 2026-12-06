"use strict";

/**
 * @file test/price-sources-historical-last-known.test.js
 * @description The last step of a past-price lookup: the last-known
 *   price, the close of the last day the pool traded before the moment.
 *
 *   A figure needs a price, as a Rebalance entry's in the Activity Log
 *   does. Where no service has a price of the moment's day, LP Ranger
 *   takes the one the pool's last trade before the moment left: a pool's
 *   price moves only with a trade. It is taken only after every other
 *   step found nothing, and is read from the day candle the day's close
 *   was read from, with no request more
 *   (src/bot/price-sources-historical.js). The earlier steps, and the
 *   order among services, are test/price-sources-historical.test.js's.
 *
 *   Every case calls the lookup the app calls (`fetchHistoricalPriceGecko`,
 *   src/bot/price-fetcher.js), with a stand-in answering as each service
 *   does (test/helpers/price-service-stand-in.js). Each case has a pool and
 *   a block of its own, so no case reads what another kept.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { fetchHistoricalPriceGecko } = require("../src/bot/price-fetcher");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const {
  standInForPriceServices,
  candle,
  at,
} = require("./helpers/price-service-stand-in");
const LLAMA =
  require("../app-config/app-defaults-for-user-configurable/price-services.json").defiLlama;

const TOKEN0 = "0x" + "a".repeat(40);
const TOKEN1 = "0x" + "b".repeat(40);

/** The moment every case asks a price for. */
const MOMENT = at("2026-09-02T08:17:30Z");

/** The pool's day candle of the last day it traded before the moment's. */
const LAST_DAY = [candle("2026-08-30T00:00:00Z", 4)];

/** DefiLlama's records of both tokens, each `awaySec` from the moment. */
const llamaNear = (awaySec) => ({
  [TOKEN0]: { price: 5, awaySec },
  [TOKEN1]: { price: 0.25, awaySec: -awaySec },
});

let services;
let _case = 0;
let pool;
let block;

/** The pool's two prices at the moment, as the app asks for them. */
const pricesAtTheBlock = () =>
  fetchHistoricalPriceGecko(pool, MOMENT, {
    token0Address: TOKEN0,
    token1Address: TOKEN1,
    blockNumber: block,
  });

/** The requests that ask for a price, leaving out the pool's own lookup. */
const priceRequests = () =>
  services.names().filter((name) => !name.endsWith(" pool"));

beforeEach(() => {
  _case += 1;
  pool = "0x" + String(_case).padStart(40, "0");
  block = 26_000_000 + _case;
  _resetGeckoRateLimit();
});

afterEach(() => {
  services.restore();
  setApiKey("moralis", null);
});

describe("a pool's past prices: the last-known price comes last", () => {
  it("is taken once no service has a price of the moment's day, with no request more", async () => {
    // DefiLlama's record is farther from the moment than an estimate may be.
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: LAST_DAY },
      llamaNear: llamaNear(LLAMA.estimateWithinSec + 1),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 4, price1: 4 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "GeckoTerminal hour candle",
      "GeckoTerminal hour candle",
      "GeckoTerminal day candle",
      "GeckoTerminal day candle",
    ]);
  });

  it("gives way to DefiLlama's record within an estimate's reach of the moment", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: LAST_DAY },
      llamaNear: llamaNear(LLAMA.estimateWithinSec - 60),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 5, price1: 0.25 });
  });

  it("gives way to Moralis's price at the block", async () => {
    setApiKey("moralis", "a-stored-key");
    setServiceEnabled("moralis", true);
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: LAST_DAY },
      atBlock: { [TOKEN0]: 3, [TOKEN1]: 0.5 },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0.5 });
  });

  it("gives no price for a pool that never traded before the moment", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: [candle("2026-09-03T00:00:00Z", 3)] },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 0, price1: 0 });
  });
});

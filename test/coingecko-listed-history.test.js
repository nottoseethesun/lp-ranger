"use strict";

/**
 * @file test/coingecko-listed-history.test.js
 * @description A listed coin's own price near a past moment, from
 *   CoinGecko (src/bot/coingecko-listed-history.js).
 *
 *   Besides the prices of pools, CoinGecko keeps a price of its own for
 *   each coin it lists, one figure each hour, and gives it by the coin's
 *   contract address. It reaches further back than the pools' candles,
 *   so it prices a moment the candles no longer cover. LP Ranger takes
 *   the hourly price nearest the moment, when that is no farther from
 *   the moment than `coinGecko.listedPriceWithinSec` in
 *   price-services.json allows, and asks only with a CoinGecko key.
 *
 *   A stand-in answers as CoinGecko does
 *   (test/helpers/price-service-stand-in.js), so no case reaches the
 *   network.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { listedCoinPriceNear } = require("../src/bot/coingecko-listed-history");
const { usableKey } = require("../src/bot/price-key-rest");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");
const WITHIN =
  require("../app-config/app-defaults-for-user-configurable/price-services.json")
    .coinGecko.listedPriceWithinSec;

const COIN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
const MOMENT = 1_788_337_050;
const KIND = "CoinGecko listed coin's hourly prices";

let services;

/** The coin's hourly price near the moment, on a platform of the test's. */
const priceNear = () => listedCoinPriceNear("someplatform", COIN, MOMENT);

beforeEach(() => {
  _resetGeckoRateLimit();
  setApiKey("coingecko", "CG-a-key-nobody-holds", "paid");
  setServiceEnabled("coingecko", true);
});

afterEach(() => {
  services?.restore();
  services = undefined;
  setApiKey("coingecko", null);
  _resetGeckoRateLimit();
});

describe("a listed coin's hourly price near a past moment", () => {
  it("is the one nearest the moment, either side of it", async () => {
    services = standInForPriceServices({
      listed: {
        [COIN]: [
          { awaySec: -1700, price: 1.1 },
          { awaySec: 900, price: 1.3 },
          { awaySec: 1790, price: 1.9 },
        ],
      },
    });
    assert.equal(await priceNear(), 1.3);
  });

  it("is asked for by the coin's contract, over a span around the moment", async () => {
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: 0, price: 2 }] },
    });
    await priceNear();
    assert.deepEqual(services.asked, [
      {
        service: "CoinGecko",
        keyType: "paid",
        key: "CG-a-key-nobody-holds",
        what: "listed coin's hourly prices",
        platform: "someplatform",
        address: COIN.toLowerCase(),
        from: MOMENT - WITHIN,
        to: MOMENT + WITHIN,
      },
    ]);
  });

  it("counts up to the allowed distance from the moment, and no farther", async () => {
    assert.equal(WITHIN, 1800, "half an hour as shipped");
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: WITHIN, price: 2 }] },
    });
    assert.equal(await priceNear(), 2);
    services.restore();
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: -(WITHIN + 1), price: 2 }] },
    });
    assert.equal(await priceNear(), 0);
  });

  it("takes no price farther than that, though CoinGecko answers with one", async () => {
    /*-
     *  The span asked for is the allowed distance either side. A price
     *  outside it that comes back all the same is held to the distance
     *  here, not to what the service chose to send.
     */
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: WITHIN + 1, price: 2 }] },
      listedBeyondSpan: true,
    });
    assert.equal(await priceNear(), 0);
    services.restore();
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: WITHIN, price: 2 }] },
      listedBeyondSpan: true,
    });
    assert.equal(await priceNear(), 2);
  });

  it("is none for a coin CoinGecko does not list, or gives no price for", async () => {
    services = standInForPriceServices();
    assert.equal(await priceNear(), 0);
    services.restore();
    services = standInForPriceServices({ failing: { [KIND]: 404 } });
    assert.equal(await priceNear(), 0);
    services.restore();
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: 10, price: 0 }] },
    });
    assert.equal(await priceNear(), 0);
  });

  it("is none for a moment that is not a number, with nothing asked", async () => {
    services = standInForPriceServices();
    assert.equal(await listedCoinPriceNear("someplatform", COIN, NaN), 0);
    assert.deepEqual(services.asked, []);
  });

  it("is none when CoinGecko cannot be reached", async () => {
    services = standInForPriceServices({ failing: { [KIND]: "unreachable" } });
    assert.equal(await priceNear(), 0);
  });
});

describe("a listed coin's hourly price and the CoinGecko key", () => {
  it("is not asked for with no key, or with the key's switch off", async () => {
    services = standInForPriceServices({
      listed: { [COIN]: [{ awaySec: 0, price: 2 }] },
    });
    setServiceEnabled("coingecko", false);
    assert.equal(await priceNear(), 0);
    setServiceEnabled("coingecko", true);
    setApiKey("coingecko", null);
    assert.equal(await priceNear(), 0);
    assert.deepEqual(services.asked, []);
  });

  it("is none when CoinGecko refuses the key, which then rests", async () => {
    services = standInForPriceServices({ failing: { [KIND]: 401 } });
    assert.equal(await priceNear(), 0);
    assert.equal(usableKey("coingecko"), null);
  });

  it("is none, the key still in use, for a moment older than the key's plan reaches", async () => {
    services = standInForPriceServices({
      failing: { [KIND]: 401 },
      failingBody: {
        [KIND]: { error: { status: { error_code: 10012 } } },
      },
    });
    assert.equal(await priceNear(), 0);
    assert.notEqual(usableKey("coingecko"), null);
  });
});

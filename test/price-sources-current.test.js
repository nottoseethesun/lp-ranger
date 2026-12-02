/**
 * @file test/price-sources-current.test.js
 * @description Which services a current-price lookup asks, and in what
 *   order.
 *
 *   The order is the operator's, kept as two rankings in the settings:
 *   the services that give only a price now, then the services that give
 *   a price now and at a past moment. Each service is asked by its own id
 *   for the token's chain (`priceServices`), and one whose id is "" does
 *   not cover the chain and is not asked at all, so the cascade logs no
 *   miss for a service that was never consulted. Moralis is asked only
 *   while a key is held and turned on.
 *
 *   The first group reads the list itself (`currentPriceSources`). The
 *   last drives the two lookups built on it, a token's price and the dust
 *   unit's, with a stand-in answering as each service does
 *   (test/helpers/price-service-stand-in.js), and shows both follow the
 *   one order.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/lib/config");
const { currentPriceSources } = require("../src/bot/price-sources-current");
const {
  setPriceServiceRankings,
  _resetPriceOrderForTests,
} = require("../src/bot/price-order");
const {
  fetchTokenPriceUsd,
  fetchDustUnitPriceUsd,
  _resetDustUnitPriceCache,
  _resetPauseStateForTests,
  _cache,
} = require("../src/bot/price-fetcher");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");
const SHIPPED_DUST = require("../app-config/app-defaults-for-user-configurable/dust-threshold.json");

const TOKEN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
const names = (sources) => sources.map((s) => s.name);

/** A chain every service covers, under ids no shipped chain uses. */
const EVERY_SERVICE = Object.freeze({
  dexScreenerChain: "somechain",
  geckoTerminalNetwork: "somenetwork",
  moralisChain: "0x9a",
});

/** Hold a Moralis key, turned on, until `afterEach` drops it. */
function holdMoralisKey() {
  setApiKey("moralis", "a-stored-key");
  setServiceEnabled("moralis", true);
}

afterEach(() => {
  setApiKey("moralis", null);
  setServiceEnabled("moralis", true);
  _resetPriceOrderForTests();
});

describe("currentPriceSources", () => {
  it("asks the current-only services, then the current and historical ones", () => {
    holdMoralisKey();
    assert.deepEqual(names(currentPriceSources(TOKEN, EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
      "Moralis",
    ]);
  });

  it("asks the services of a ranking in the order the operator saved", () => {
    holdMoralisKey();
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: ["moralis", "coingecko"],
    });
    assert.deepEqual(names(currentPriceSources(TOKEN, EVERY_SERVICE)), [
      "DexScreener",
      "Moralis",
      "GeckoTerminal",
    ]);
  });

  it("goes back to the shipped order when the saved ranking is cleared", () => {
    holdMoralisKey();
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: ["moralis", "coingecko"],
    });
    setPriceServiceRankings({});
    assert.deepEqual(names(currentPriceSources(TOKEN, EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
      "Moralis",
    ]);
  });

  it("leaves Moralis out while no key is held", () => {
    assert.deepEqual(names(currentPriceSources(TOKEN, EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
    ]);
  });

  it("leaves Moralis out once it is turned off, though the key is kept", () => {
    holdMoralisKey();
    setServiceEnabled("moralis", false);
    assert.deepEqual(names(currentPriceSources(TOKEN, EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
    ]);
  });

  it("leaves out a service whose id for the chain is empty", () => {
    holdMoralisKey();
    assert.deepEqual(
      names(
        currentPriceSources(TOKEN, {
          ...EVERY_SERVICE,
          geckoTerminalNetwork: "",
        }),
      ),
      ["DexScreener", "Moralis"],
    );
    assert.deepEqual(
      names(
        currentPriceSources(TOKEN, {
          dexScreenerChain: "",
          geckoTerminalNetwork: "somenetwork",
          moralisChain: "",
        }),
      ),
      ["GeckoTerminal"],
    );
  });

  it("asks nothing on a chain no service covers", () => {
    holdMoralisKey();
    assert.deepEqual(
      currentPriceSources(TOKEN, {
        dexScreenerChain: "",
        geckoTerminalNetwork: "",
        moralisChain: "",
      }),
      [],
    );
  });
});

describe("currentPriceSources — how Moralis is asked", () => {
  let services;
  const moralisOf = (sources) => sources.find((s) => s.name === "Moralis");

  beforeEach(holdMoralisKey);
  afterEach(() => services.restore());

  it("asks by the chain's own id and with the key", async () => {
    services = standInForPriceServices({ now: { Moralis: { [TOKEN]: 1.25 } } });
    const moralis = moralisOf(currentPriceSources(TOKEN, EVERY_SERVICE));
    assert.equal(await moralis.fn(), 1.25);
    assert.deepEqual(services.asked, [
      {
        service: "Moralis",
        what: "price now",
        token: TOKEN,
        chain: "0x9a",
        key: "a-stored-key",
      },
    ]);
  });

  it("answers zero for a refusal, a price that is no price, and an error", async () => {
    const failures = [
      { failing: { "Moralis price now": 401 } },
      { now: { Moralis: { [TOKEN]: "n/a" } } },
      { failing: { "Moralis price now": "unreachable" } },
    ];
    for (const failure of failures) {
      services = standInForPriceServices(failure);
      const moralis = moralisOf(currentPriceSources(TOKEN, EVERY_SERVICE));
      assert.equal(await moralis.fn(), 0, JSON.stringify(failure));
      services.restore();
    }
  });
});

describe("the lookups of a price now follow the one order", () => {
  let services;
  const IDS = config.CHAIN.priceServices;
  const GOLD = SHIPPED_DUST.priceSourceTokens[0];

  beforeEach(() => {
    _cache.clear();
    _resetDustUnitPriceCache();
    _resetPauseStateForTests();
    _resetGeckoRateLimit();
  });
  afterEach(() => {
    services.restore();
    _cache.clear();
    _resetDustUnitPriceCache();
  });

  it("a token's price is the first service's that has one", async () => {
    services = standInForPriceServices({
      dexScreenerChain: IDS.dexScreenerChain,
      now: { DexScreener: { [TOKEN]: 2 }, GeckoTerminal: { [TOKEN]: 3 } },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 2);
    assert.deepEqual(services.names(), ["DexScreener price now"]);
  });

  it("a token's price comes from the next ranking when the first has none", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      now: { Moralis: { [TOKEN]: 4 } },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 4);
    assert.deepEqual(services.names(), [
      "DexScreener price now",
      "GeckoTerminal price now",
      "Moralis price now",
    ]);
  });

  it("a token's price follows a ranking the operator saved", async () => {
    holdMoralisKey();
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: ["moralis", "coingecko"],
    });
    services = standInForPriceServices({
      now: { Moralis: { [TOKEN]: 4 }, GeckoTerminal: { [TOKEN]: 3 } },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 4);
    assert.deepEqual(services.names(), [
      "DexScreener price now",
      "Moralis price now",
    ]);
  });

  it("the dust unit's price asks the same services in the same order", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      now: { Moralis: { [GOLD.address]: 4800 } },
    });
    assert.equal(await fetchDustUnitPriceUsd(), 4800);
    assert.deepEqual(
      services.asked.map((a) => [a.service, a.network ?? a.chain ?? null]),
      [
        ["DexScreener", null],
        ["GeckoTerminal", GOLD.priceServices.geckoTerminalNetwork],
        ["Moralis", GOLD.priceServices.moralisChain],
      ],
    );
    assert.ok(
      services.asked.every((a) => a.what === "price now"),
      services.names().join(", "),
    );
  });

  it("the dust unit's price follows a ranking the operator saved", async () => {
    holdMoralisKey();
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: ["moralis", "coingecko"],
    });
    services = standInForPriceServices({
      now: { GeckoTerminal: { [GOLD.address]: 4801 } },
    });
    assert.equal(await fetchDustUnitPriceUsd(), 4801);
    assert.deepEqual(
      services.asked.map((a) => a.service),
      ["DexScreener", "Moralis", "GeckoTerminal"],
    );
  });
});

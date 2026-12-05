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
 *   miss for a service that was never consulted. DexTools and Moralis
 *   are each asked only while a key is held and turned on. DefiLlama's price is one it
 *   recorded some time ago, so it counts as a price now only while it is
 *   no older than the lookup itself keeps a price.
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
const { format } = require("node:util");
const { _setSinkForTests } = require("../src/lib/log");

const config = require("../src/lib/config");
const { currentPriceSources } = require("../src/bot/price-sources-current");
const {
  setPriceServiceRankings,
  _resetPriceOrderForTests,
} = require("../src/bot/price-order");
const {
  fetchTokenPriceUsd,
  fetchDustUnitPriceUsd,
  withFreshPricesAllowed,
  _resetDustUnitPriceCache,
  _resetPauseStateForTests,
  _cache,
} = require("../src/bot/price-fetcher");
const {
  getPriceCacheTtlMs,
  getMoveCacheTtlMs,
  getDustUnitPriceCacheTtlMs,
} = require("../src/bot/price-fetcher-gate");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { noteRefusal } = require("../src/bot/price-source-backoff");
const { _resetForTest: _resetDexTools } = require("../src/lib/dextools-key");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");
const SHIPPED_DUST = require("../app-config/app-defaults-for-user-configurable/dust-threshold.json");

const TOKEN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
const names = (sources) => sources.map((s) => s.name);

/** A chain every service covers, under ids no shipped chain uses. */
const EVERY_SERVICE = Object.freeze({
  dexScreenerChain: "somechain",
  geckoTerminalNetwork: "somenetwork",
  defiLlamaChain: "somellama",
  moralisChain: "0x9a",
});

/** The oldest a price may be, for the cases that read the list alone. */
const FRESH_MS = 120_000;

/** The list for `TOKEN` on a chain with these ids. */
const sourcesOn = (ids) => currentPriceSources(TOKEN, ids, FRESH_MS);

/** A ranking of the current and historical services with Moralis first. */
const MORALIS_FIRST = Object.freeze({
  currentAndHistoricalPriceServiceOrder: ["moralis", "coingecko", "defillama"],
});

/** Hold a Moralis key, turned on, until `afterEach` drops it. */
function holdMoralisKey() {
  setApiKey("moralis", "a-stored-key");
  setServiceEnabled("moralis", true);
}

/** The chain of `EVERY_SERVICE`, which DexTools covers too. */
const WITH_DEXTOOLS = Object.freeze({
  dexToolsChain: "sometools",
  ...EVERY_SERVICE,
});

/**
 * Hold a DexTools key of a plan, turned on, until `afterEach` drops it.
 * @param {string} [plan]  The key's plan, as found before.
 */
function holdDexToolsKey(plan = "standard") {
  setApiKey("dextools", "a-dextools-key", plan);
  setServiceEnabled("dextools", true);
}

afterEach(() => {
  setApiKey("moralis", null);
  setServiceEnabled("moralis", true);
  setApiKey("dextools", null);
  setServiceEnabled("dextools", true);
  _resetDexTools();
  _resetPriceOrderForTests();
  // Also ends the rest of a key, or of a service, a case had brought on.
  _resetGeckoRateLimit();
});

describe("currentPriceSources", () => {
  it("asks the current-only services, then the current and historical ones", () => {
    holdMoralisKey();
    assert.deepEqual(names(sourcesOn(EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
      "DefiLlama",
      "Moralis",
    ]);
  });

  it("asks the services of a ranking in the order the operator saved", () => {
    holdMoralisKey();
    setPriceServiceRankings(MORALIS_FIRST);
    assert.deepEqual(names(sourcesOn(EVERY_SERVICE)), [
      "DexScreener",
      "Moralis",
      "GeckoTerminal",
      "DefiLlama",
    ]);
  });

  it("goes back to the shipped order when the saved ranking is cleared", () => {
    holdMoralisKey();
    setPriceServiceRankings(MORALIS_FIRST);
    setPriceServiceRankings({});
    assert.deepEqual(names(sourcesOn(EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
      "DefiLlama",
      "Moralis",
    ]);
  });

  it("leaves Moralis out while no key is held", () => {
    assert.deepEqual(names(sourcesOn(EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
      "DefiLlama",
    ]);
  });

  it("leaves Moralis out once it is turned off, though the key is kept", () => {
    holdMoralisKey();
    setServiceEnabled("moralis", false);
    assert.deepEqual(names(sourcesOn(EVERY_SERVICE)), [
      "DexScreener",
      "GeckoTerminal",
      "DefiLlama",
    ]);
  });

  it("leaves out a service whose id for the chain is empty", () => {
    holdMoralisKey();
    assert.deepEqual(
      names(sourcesOn({ ...EVERY_SERVICE, geckoTerminalNetwork: "" })),
      ["DexScreener", "DefiLlama", "Moralis"],
    );
    assert.deepEqual(
      names(sourcesOn({ ...EVERY_SERVICE, defiLlamaChain: "" })),
      ["DexScreener", "GeckoTerminal", "Moralis"],
    );
    assert.deepEqual(
      names(
        sourcesOn({
          dexScreenerChain: "",
          geckoTerminalNetwork: "somenetwork",
          defiLlamaChain: "",
          moralisChain: "",
        }),
      ),
      ["GeckoTerminal"],
    );
  });

  it("asks nothing on a chain no service covers", () => {
    holdMoralisKey();
    assert.deepEqual(
      sourcesOn({
        dexScreenerChain: "",
        geckoTerminalNetwork: "",
        defiLlamaChain: "",
        moralisChain: "",
      }),
      [],
    );
  });
});

describe("currentPriceSources — DexTools, which answers only with a key", () => {
  it("is asked first, ahead of DexScreener, while its key is held and turned on", () => {
    holdDexToolsKey();
    assert.deepEqual(names(sourcesOn(WITH_DEXTOOLS)), [
      "DexTools",
      "DexScreener",
      "GeckoTerminal",
      "DefiLlama",
    ]);
  });

  it("is asked after DexScreener when the operator ranks it so", () => {
    holdDexToolsKey();
    setPriceServiceRankings({
      currentOnlyPriceServiceOrder: ["dexscreener", "dextools"],
    });
    assert.deepEqual(names(sourcesOn(WITH_DEXTOOLS)), [
      "DexScreener",
      "DexTools",
      "GeckoTerminal",
      "DefiLlama",
    ]);
  });

  it("is left out with no key, with its key turned off, and on a chain it does not cover", () => {
    const withoutIt = ["DexScreener", "GeckoTerminal", "DefiLlama"];
    assert.deepEqual(names(sourcesOn(WITH_DEXTOOLS)), withoutIt, "no key");
    holdDexToolsKey();
    setServiceEnabled("dextools", false);
    assert.deepEqual(names(sourcesOn(WITH_DEXTOOLS)), withoutIt, "turned off");
    setServiceEnabled("dextools", true);
    assert.deepEqual(
      names(sourcesOn({ ...WITH_DEXTOOLS, dexToolsChain: "" })),
      withoutIt,
      "a chain it does not cover",
    );
    assert.deepEqual(names(sourcesOn(EVERY_SERVICE)), withoutIt, "no id");
  });

  it("is left out while its key rests, and while DexTools itself rests", () => {
    const withoutIt = ["DexScreener", "GeckoTerminal", "DefiLlama"];
    holdDexToolsKey();
    noteRefusal("key:dextools");
    assert.deepEqual(names(sourcesOn(WITH_DEXTOOLS)), withoutIt, "its key");
    _resetGeckoRateLimit();
    assert.equal(names(sourcesOn(WITH_DEXTOOLS))[0], "DexTools");
    noteRefusal("dextools");
    assert.deepEqual(names(sourcesOn(WITH_DEXTOOLS)), withoutIt, "DexTools");
  });
});

describe("currentPriceSources — how Moralis is asked", () => {
  let services;
  const moralisOf = (sources) => sources.find((s) => s.name === "Moralis");

  beforeEach(holdMoralisKey);
  afterEach(() => services.restore());

  it("asks by the chain's own id and with the key", async () => {
    services = standInForPriceServices({ now: { Moralis: { [TOKEN]: 1.25 } } });
    const moralis = moralisOf(sourcesOn(EVERY_SERVICE));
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
    // A redirect to another address would carry the key there.
    assert.equal(services.sent[0].redirect, "error");
    assert.equal(services.sent[0].url.includes("a-stored-key"), false);
  });

  it("answers zero for a price that is no price, an error and a refusal", async () => {
    // The refusal comes last: it rests the key, and Moralis is then not asked.
    const failures = [
      { now: { Moralis: { [TOKEN]: "n/a" } } },
      { failing: { "Moralis price now": "unreachable" } },
      { failing: { "Moralis price now": 500 } },
      { failing: { "Moralis price now": 401 } },
    ];
    for (const failure of failures) {
      services = standInForPriceServices(failure);
      const moralis = moralisOf(sourcesOn(EVERY_SERVICE));
      assert.equal(await moralis.fn(), 0, JSON.stringify(failure));
      services.restore();
    }
    assert.equal(moralisOf(sourcesOn(EVERY_SERVICE)), undefined);
  });

  it("logs Moralis's reply to an error, which says why, with the key taken out", async () => {
    const logged = [];
    const keep = (...a) => logged.push(format(...a));
    const restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
    try {
      services = standInForPriceServices({
        failing: { "Moralis price now": 400 },
        failingBody: {
          "Moralis price now": {
            message: "chain 0x9a is not on the plan of a-stored-key",
          },
        },
      });
      const moralis = moralisOf(sourcesOn(EVERY_SERVICE));
      assert.equal(await moralis.fn(), 0);
    } finally {
      restoreLog();
    }
    const line = logged.find((l) => l.includes("Moralis current price of"));
    assert.ok(line, logged.join("\n"));
    assert.match(
      line,
      /status=400, its reply: \{"message":"chain 0x9a is not on the plan of \[key\]"\}/,
    );
  });
});

describe("currentPriceSources — a DefiLlama price is a price now only while fresh", () => {
  let services;
  const llamaOf = (sources) => sources.find((s) => s.name === "DefiLlama");
  const llamaPrice = () => llamaOf(sourcesOn(EVERY_SERVICE)).fn();

  afterEach(() => services.restore());

  it("takes a price no older than the lookup keeps one", async () => {
    services = standInForPriceServices({
      now: { DefiLlama: { [TOKEN]: 7 } },
      llamaAgeSec: FRESH_MS / 1000 - 5,
    });
    assert.equal(await llamaPrice(), 7);
    assert.deepEqual(services.asked, [
      {
        service: "DefiLlama",
        what: "price now",
        chain: "somellama",
        tokens: [TOKEN],
      },
    ]);
  });

  it("passes over an older one, as it does a coin with no price", async () => {
    services = standInForPriceServices({
      now: { DefiLlama: { [TOKEN]: 7 } },
      llamaAgeSec: FRESH_MS / 1000 + 60,
    });
    assert.equal(await llamaPrice(), 0);
    services.restore();
    services = standInForPriceServices();
    assert.equal(await llamaPrice(), 0);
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

  it("a token's price is DexTools's first, with a DexTools key", async () => {
    holdDexToolsKey();
    services = standInForPriceServices({
      dexToolsPlan: "standard",
      dexScreenerChain: IDS.dexScreenerChain,
      now: { DexTools: { [TOKEN]: 5 }, DexScreener: { [TOKEN]: 2 } },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 5);
    assert.deepEqual(services.names(), ["DexTools price now"]);
    assert.equal(services.asked[0].chain, IDS.dexToolsChain);
    assert.equal(services.asked[0].plan, "standard");
  });

  it("a token DexTools has no price for is priced by the next service", async () => {
    holdDexToolsKey();
    services = standInForPriceServices({
      dexToolsPlan: "standard",
      dexScreenerChain: IDS.dexScreenerChain,
      now: { DexScreener: { [TOKEN]: 2 } },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 2);
    assert.deepEqual(services.names(), [
      "DexTools price now",
      "DexScreener price now",
    ]);
  });

  it("a token's price comes from the next service at once when DexTools refuses the key", async () => {
    holdDexToolsKey();
    services = standInForPriceServices({
      dexToolsPlan: "standard",
      dexScreenerChain: IDS.dexScreenerChain,
      now: { DexScreener: { [TOKEN]: 2 } },
      failing: { "DexTools price now": 429 },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 2);
    _cache.clear();
    services.asked.length = 0;
    assert.equal(await fetchTokenPriceUsd(TOKEN), 2);
    assert.deepEqual(
      services.names(),
      ["DexScreener price now"],
      "DexTools is not asked while its key rests",
    );
  });

  it("the dust unit's price asks DexTools by the reference token's own chain", async () => {
    holdDexToolsKey();
    services = standInForPriceServices({
      dexToolsPlan: "standard",
      now: { DexTools: { [GOLD.address]: 4803 } },
    });
    assert.equal(await fetchDustUnitPriceUsd(), 4803);
    assert.deepEqual(
      services.asked.map((a) => [a.service, a.chain]),
      [["DexTools", GOLD.priceServices.dexToolsChain]],
    );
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
      "DefiLlama price now",
      "Moralis price now",
    ]);
  });

  it("a token's price follows a ranking the operator saved", async () => {
    holdMoralisKey();
    setPriceServiceRankings(MORALIS_FIRST);
    services = standInForPriceServices({
      now: { Moralis: { [TOKEN]: 4 }, GeckoTerminal: { [TOKEN]: 3 } },
    });
    assert.equal(await fetchTokenPriceUsd(TOKEN), 4);
    assert.deepEqual(services.names(), [
      "DexScreener price now",
      "Moralis price now",
    ]);
  });

  it("a token's price is not DefiLlama's once that is older than a price is kept", async () => {
    holdMoralisKey();
    const answers = {
      now: { DefiLlama: { [TOKEN]: 7 }, Moralis: { [TOKEN]: 4 } },
      llamaAgeSec: getPriceCacheTtlMs() / 1000 - 10,
    };
    services = standInForPriceServices(answers);
    assert.equal(await fetchTokenPriceUsd(TOKEN), 7, "a fresh one is taken");
    services.restore();
    _cache.clear();
    answers.llamaAgeSec = getPriceCacheTtlMs() / 1000 + 60;
    services = standInForPriceServices(answers);
    assert.equal(await fetchTokenPriceUsd(TOKEN), 4, "an old one is not");
    assert.equal(services.names().at(-1), "Moralis price now");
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
        ["DefiLlama", GOLD.priceServices.defiLlamaChain],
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
    setPriceServiceRankings(MORALIS_FIRST);
    services = standInForPriceServices({
      now: { GeckoTerminal: { [GOLD.address]: 4801 } },
    });
    assert.equal(await fetchDustUnitPriceUsd(), 4801);
    assert.deepEqual(
      services.asked.map((a) => a.service),
      ["DexScreener", "Moralis", "GeckoTerminal"],
    );
  });

  it("the dust unit takes a DefiLlama price as old as it keeps its own", async () => {
    /*-
     *  The dust unit's price is kept far longer than a token's, an hour
     *  as shipped, so a DefiLlama price too old for a token still counts
     *  for it.
     */
    const ageSec = getPriceCacheTtlMs() / 1000 + 60;
    assert.ok(ageSec * 1000 < getDustUnitPriceCacheTtlMs());
    services = standInForPriceServices({
      now: { DefiLlama: { [GOLD.address]: 4802 } },
      llamaAgeSec: ageSec,
    });
    assert.equal(await fetchDustUnitPriceUsd(), 4802);
    services.restore();
    _resetDustUnitPriceCache();
    services = standInForPriceServices({
      now: { DefiLlama: { [GOLD.address]: 4802 } },
      llamaAgeSec: getDustUnitPriceCacheTtlMs() / 1000 + 60,
    });
    assert.equal(await fetchDustUnitPriceUsd(), 0);
  });

  /*-
   *  A rebalance or a compound keeps a price for seconds, not minutes, so
   *  a price as old as a poll would keep is not a price now inside one.
   *  This age is between the two: older than a move keeps a price,
   *  younger than a poll does.
   */
  const BETWEEN_SEC = (getMoveCacheTtlMs() + getPriceCacheTtlMs()) / 2000;

  it("a token's price inside a move is not DefiLlama's once that is older than the move keeps one", async () => {
    holdMoralisKey();
    assert.ok(BETWEEN_SEC * 1000 > getMoveCacheTtlMs());
    assert.ok(BETWEEN_SEC * 1000 < getPriceCacheTtlMs());
    const answers = {
      now: { DefiLlama: { [TOKEN]: 7 }, Moralis: { [TOKEN]: 4 } },
      llamaAgeSec: BETWEEN_SEC,
    };
    services = standInForPriceServices(answers);
    assert.equal(await fetchTokenPriceUsd(TOKEN), 7, "a poll takes it");
    services.restore();
    _cache.clear();
    services = standInForPriceServices(answers);
    const inMove = await withFreshPricesAllowed(() =>
      fetchTokenPriceUsd(TOKEN),
    );
    assert.equal(inMove, 4, "a move does not");
    assert.equal(services.names().at(-1), "Moralis price now");
  });

  it("the dust unit's price inside a move is not DefiLlama's once that is older than the move keeps one", async () => {
    const answers = {
      now: { DefiLlama: { [GOLD.address]: 4802 } },
      llamaAgeSec: BETWEEN_SEC,
    };
    services = standInForPriceServices(answers);
    assert.equal(await fetchDustUnitPriceUsd(), 4802, "a poll takes it");
    services.restore();
    _resetDustUnitPriceCache();
    services = standInForPriceServices(answers);
    const inMove = await withFreshPricesAllowed(() => fetchDustUnitPriceUsd());
    assert.equal(inMove, 0, "a move does not");
  });
});

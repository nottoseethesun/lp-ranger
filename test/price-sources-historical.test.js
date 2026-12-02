"use strict";

/**
 * @file test/price-sources-historical.test.js
 * @description Which service prices a pool's two tokens at a past moment,
 *   and at which step.
 *
 *   LP Ranger knows the moment of a transaction, so it wants the price at
 *   that minute, and takes a coarser one only when no service has it. A
 *   lookup goes in three steps: the price at the minute, then an estimate
 *   near the moment, then the day's closing price. Within a step the
 *   services are asked in the operator's order, the ranking of the
 *   services that give a price now and at a past moment. So, with
 *   CoinGecko ranked first and no minute candle for the moment, Moralis's
 *   price at the block is taken before CoinGecko's hour candle.
 *
 *   Every case calls the lookup the app calls (`fetchHistoricalPriceGecko`,
 *   src/bot/price-fetcher.js), with a stand-in answering as each service
 *   does (test/helpers/price-service-stand-in.js). CoinGecko is asked
 *   through GeckoTerminal, its api for the pools of decentralized
 *   exchanges. Each case has a pool and a block of its own, so no case
 *   reads what another kept. Under `node --test` the caches are this
 *   process's own (src/lib/scan-cache-dir.js).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/lib/config");
const { fetchHistoricalPriceGecko } = require("../src/bot/price-fetcher");
const { historicalPairPrices } = require("../src/bot/price-sources-historical");
const {
  setPriceServiceRankings,
  _resetPriceOrderForTests,
} = require("../src/bot/price-order");
const { getHistoricalPrice } = require("../src/bot/price-cache");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const {
  standInForPriceServices,
  candle,
  at,
} = require("./helpers/price-service-stand-in");

const TOKEN0 = "0x" + "a".repeat(40);
const TOKEN1 = "0x" + "b".repeat(40);

/** The moment every case asks a price for. */
const MOMENT = at("2026-09-02T08:17:30Z");

/** Candles of the moment's day, at each size. */
const MINUTE = [candle("2026-09-02T08:17:00Z", 1.7)];
const HOUR = [candle("2026-09-02T08:00:00Z", 1.9)];
const DAY = [candle("2026-09-02T00:00:00Z", 2)];

/** Moralis's price of each token at the block. */
const AT_BLOCK = { [TOKEN0]: 3, [TOKEN1]: 0.5 };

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
  services.names().filter((name) => name !== "GeckoTerminal pool");

/** Hold a Moralis key, turned on, until `afterEach` drops it. */
function holdMoralisKey() {
  setApiKey("moralis", "a-stored-key");
  setServiceEnabled("moralis", true);
}

beforeEach(() => {
  _case += 1;
  pool = "0x" + String(_case).padStart(40, "0");
  block = 25_000_000 + _case;
  _resetGeckoRateLimit();
});

afterEach(() => {
  services.restore();
  setApiKey("moralis", null);
  _resetPriceOrderForTests();
});

describe("a pool's past prices: the price at the minute first", () => {
  it("takes the pool's minute candle, and asks for nothing coarser", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.7, price1: 1.7 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
    ]);
  });

  it("takes Moralis's price at the block before any hour candle", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { hour: HOUR, day: DAY },
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0.5 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "Moralis price at block",
      "Moralis price at block",
    ]);
    const moralis = services.asked.filter((a) => a.service === "Moralis");
    assert.deepEqual(
      moralis.map((a) => [a.token, a.block, a.chain]),
      [TOKEN0, TOKEN1].map((token) => [
        token,
        block,
        config.CHAIN.priceServices.moralisChain,
      ]),
    );
  });

  it("keeps what it found under the block", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      atBlock: AT_BLOCK,
    });
    await pricesAtTheBlock();
    const kept = (token) =>
      getHistoricalPrice(config.CHAIN_NAME, token, `@${block}`);
    assert.equal(kept(TOKEN0), 3);
    assert.equal(kept(TOKEN1), 0.5);
  });
});

describe("a pool's past prices: an estimate, then the day's close", () => {
  it("takes the hour candle once no service has the price at the minute", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { hour: HOUR, day: DAY },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.9, price1: 1.9 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "Moralis price at block",
      "Moralis price at block",
      "GeckoTerminal hour candle",
      "GeckoTerminal hour candle",
    ]);
  });

  it("takes the day's close only once no service has an estimate", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: DAY },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 2, price1: 2 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "GeckoTerminal hour candle",
      "GeckoTerminal hour candle",
      "GeckoTerminal day candle",
      "GeckoTerminal day candle",
    ]);
  });

  it("gives each token the finest price there is for it", async () => {
    // The pool's base token traded in the moment's minute; its quote did not.
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR },
      quoteCandles: { hour: [candle("2026-09-02T08:00:00Z", 0.4)] },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.7, price1: 0.4 });
    assert.deepEqual(
      services.asked
        .filter((a) => a.what !== "pool")
        .map((a) => [a.what, a.side]),
      [
        ["minute candle", "base"],
        ["minute candle", "quote"],
        ["hour candle", "quote"],
      ],
    );
  });

  it("gives no price for a token no service has one for", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      atBlock: { [TOKEN0]: 3 },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0 });
    assert.equal(
      getHistoricalPrice(config.CHAIN_NAME, TOKEN1, `@${block}`),
      null,
      "a price not found is not kept",
    );
  });
});

describe("a pool's past prices follow the operator's ranking", () => {
  beforeEach(() =>
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: ["moralis", "coingecko"],
    }),
  );

  it("asks Moralis first when it is ranked first, and CoinGecko not at all", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0.5 });
    assert.deepEqual(services.names(), [
      "Moralis price at block",
      "Moralis price at block",
    ]);
  });

  it("asks CoinGecko only for the token Moralis has no price for", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE },
      atBlock: { [TOKEN0]: 3 },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 1.7 });
    assert.deepEqual(
      services.asked
        .filter((a) => a.service === "GeckoTerminal" && a.what !== "pool")
        .map((a) => [a.what, a.side]),
      [["minute candle", "quote"]],
    );
  });

  it("still takes the minute candle before any coarser price", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.7, price1: 1.7 });
    assert.deepEqual(priceRequests(), [
      "Moralis price at block",
      "Moralis price at block",
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
    ]);
  });
});

describe("a pool's past prices: when a service is not asked", () => {
  it("never asks Moralis without a block, which it prices by", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE },
      atBlock: AT_BLOCK,
    });
    const got = await fetchHistoricalPriceGecko(pool, MOMENT, {
      token0Address: TOKEN0,
      token1Address: TOKEN1,
      refresh: true,
    });
    assert.deepEqual(got, { price0: 1.7, price1: 1.7 });
    assert.ok(
      services.asked.every((a) => a.service !== "Moralis"),
      services.names().join(", "),
    );
  });

  it("never asks Moralis while no key is held, or while it is turned off", async () => {
    const keptButOff = () => {
      holdMoralisKey();
      setServiceEnabled("moralis", false);
    };
    for (const setUp of [() => {}, keptButOff]) {
      setUp();
      services = standInForPriceServices({
        baseToken: TOKEN0,
        atBlock: AT_BLOCK,
      });
      block += 1000;
      assert.deepEqual(await pricesAtTheBlock(), { price0: 0, price1: 0 });
      assert.ok(
        services.asked.every((a) => a.service !== "Moralis"),
        services.names().join(", "),
      );
      services.restore();
      setServiceEnabled("moralis", true);
    }
  });

  it("takes Moralis's price when the pool's orientation cannot be learned", async () => {
    // GeckoTerminal knows no such pool, so no candle of it can be read.
    holdMoralisKey();
    services = standInForPriceServices({
      candles: { minute: MINUTE },
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0.5 });
    assert.ok(
      services.asked.every((a) => !a.what.endsWith("candle")),
      services.names().join(", "),
    );
  });

  it("asks no service on a chain none covers", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE },
      atBlock: AT_BLOCK,
    });
    const got = await historicalPairPrices({
      poolAddr: pool,
      ts: MOMENT,
      ids: { dexScreenerChain: "", geckoTerminalNetwork: "", moralisChain: "" },
      t0: TOKEN0,
      t1: TOKEN1,
      blockNumber: block,
      known0: null,
      known1: null,
    });
    assert.deepEqual(got, { price0: 0, price1: 0 });
    assert.deepEqual(services.asked, []);
  });

  it("asks for no price the caller already holds", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE },
    });
    const got = await historicalPairPrices({
      poolAddr: pool,
      ts: MOMENT,
      ids: config.CHAIN.priceServices,
      t0: TOKEN0,
      t1: TOKEN1,
      known0: 9,
      known1: null,
    });
    assert.deepEqual(got, { price0: 9, price1: 1.7 });
    assert.deepEqual(
      services.asked.filter((a) => a.what !== "pool").map((a) => a.side),
      ["quote"],
    );
  });
});

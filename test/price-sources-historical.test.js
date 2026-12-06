"use strict";

/**
 * @file test/price-sources-historical.test.js
 * @description Which service prices a pool's two tokens at a past moment,
 *   and at which step.
 *
 *   LP Ranger knows the moment of a transaction, so it wants the price at
 *   that minute, and takes a coarser one only when no service has it. A
 *   lookup goes in four steps: the price at the minute, then an estimate
 *   near the moment, then the day's closing price, and last the
 *   last-known price, the close of the last day the pool traded before
 *   the moment (test/price-sources-historical-last-known.test.js).
 *   Within a step the
 *   services are asked in the operator's order, the ranking of the
 *   services that give a price now and at a past moment. So, with
 *   CoinGecko ranked first and no minute candle for the moment, Moralis's
 *   price at the block is taken before CoinGecko's hour candle.
 *
 *   Every case calls the lookup the app calls (`fetchHistoricalPriceGecko`,
 *   src/bot/price-fetcher.js), with a stand-in answering as each service
 *   does (test/helpers/price-service-stand-in.js). CoinGecko is asked
 *   through GeckoTerminal, its api for the pools of decentralized
 *   exchanges. DefiLlama answers with the price record it holds nearest
 *   the moment, and how far that record is from the moment decides the
 *   step it counts at; the two distances are read from the shipped
 *   price-services.json. Each case has a pool and a block of its own, so
 *   no case reads what another kept. Under `node --test` the caches are
 *   this process's own (src/lib/scan-cache-dir.js). A key Moralis refuses
 *   on a past lookup, and the rest it then takes, is in
 *   test/price-key-rest.test.js.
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
const LLAMA =
  require("../app-config/app-defaults-for-user-configurable/price-services.json").defiLlama;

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

/** DefiLlama's records of both tokens, each `awaySec` from the moment. */
const llamaNear = (awaySec) => ({
  [TOKEN0]: { price: 5, awaySec },
  [TOKEN1]: { price: 0.25, awaySec: -awaySec },
});

/** The current and historical services, with one of them moved first. */
const RANKED_FIRST = {
  moralis: ["moralis", "coingecko", "defillama"],
  defillama: ["defillama", "coingecko", "moralis"],
};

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

/** The candle requests, as the size and the side of the pool each asks. */
const candleRequests = () =>
  services.asked
    .filter((a) => a.what.endsWith("candle"))
    .map((a) => [a.what, a.side]);

/** Hold a Moralis key, turned on, until `afterEach` drops it. */
function holdMoralisKey() {
  setApiKey("moralis", "a-stored-key");
  setServiceEnabled("moralis", true);
}

/** Hold a CoinGecko key of a paid plan, turned on, until `afterEach` drops it. */
function holdCoinGeckoKey() {
  setApiKey("coingecko", "CG-a-key-nobody-holds", "paid");
  setServiceEnabled("coingecko", true);
}

/** Ask the current and historical services with `service` first. */
function rankFirst(service) {
  setPriceServiceRankings({
    currentAndHistoricalPriceServiceOrder: RANKED_FIRST[service],
  });
}

beforeEach(() => {
  _case += 1;
  pool = "0x" + String(_case).padStart(40, "0");
  block = 25_000_000 + _case;
  // Also ends the rest of a key a case before had brought on.
  _resetGeckoRateLimit();
});

afterEach(() => {
  services.restore();
  setApiKey("moralis", null);
  setApiKey("coingecko", null);
  _resetPriceOrderForTests();
});

describe("a pool's past prices: the price at the minute first", () => {
  it("takes the pool's minute candle, and asks for nothing coarser", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
      llamaNear: llamaNear(10),
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.7, price1: 1.7 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
    ]);
  });

  it("takes DefiLlama's record when it is within a minute of the moment", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { hour: HOUR, day: DAY },
      llamaNear: llamaNear(LLAMA.atTheMinuteSec),
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 5, price1: 0.25 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
    ]);
  });

  it("takes Moralis's price at the block before any hour candle or farther record", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { hour: HOUR, day: DAY },
      llamaNear: llamaNear(LLAMA.atTheMinuteSec + 1),
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0.5 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "Moralis price at block",
      "Moralis price at block",
    ]);
    const moralis = services.asked.filter((a) => a.service === "Moralis");
    assert.deepEqual(
      moralis.map((a) => [a.token, a.block, a.chain, a.key]),
      [TOKEN0, TOKEN1].map((token) => [
        token,
        block,
        config.CHAIN.priceServices.moralisChain,
        "a-stored-key",
      ]),
    );
  });

  it("sends Moralis its key in a header, and follows no redirect with it", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      atBlock: AT_BLOCK,
    });
    await pricesAtTheBlock();
    const sent = services.sent.filter((s) => s.service === "Moralis");
    assert.equal(sent.length, 2);
    for (const request of sent) {
      assert.equal(request.url.includes("a-stored-key"), false);
      assert.equal(request.redirect, "error");
    }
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
      llamaNear: llamaNear(600),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.9, price1: 1.9 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "Moralis price at block",
      "Moralis price at block",
      "GeckoTerminal hour candle",
      "GeckoTerminal hour candle",
    ]);
  });

  it("takes DefiLlama's record as an estimate where the pool has no hour candle", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: DAY },
      llamaNear: llamaNear(LLAMA.estimateWithinSec),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 5, price1: 0.25 });
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "GeckoTerminal hour candle",
      "GeckoTerminal hour candle",
    ]);
  });

  it("takes the day's close only once no service has an estimate", async () => {
    // DefiLlama's record is farther from the moment than an estimate may be.
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: DAY },
      llamaNear: llamaNear(LLAMA.estimateWithinSec + 1),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 2, price1: 2 });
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

  it("gives each token the finest price there is for it", async () => {
    // The pool's base token traded in the moment's minute; its quote did not.
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR },
      quoteCandles: { hour: [candle("2026-09-02T08:00:00Z", 0.4)] },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.7, price1: 0.4 });
    assert.deepEqual(candleRequests(), [
      ["minute candle", "base"],
      ["minute candle", "quote"],
      ["hour candle", "quote"],
    ]);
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

describe("a pool's past prices: CoinGecko's own hourly price of a listed coin", () => {
  /** CoinGecko's hourly prices of both tokens, ten minutes from the moment. */
  const LISTED = {
    [TOKEN0]: [{ awaySec: 600, price: 6 }],
    [TOKEN1]: [{ awaySec: -600, price: 0.6 }],
  };

  it("is an estimate, asked for after the pool's hour candle and before DefiLlama's record", async () => {
    holdCoinGeckoKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { day: DAY },
      listed: LISTED,
      llamaNear: llamaNear(600),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 6, price1: 0.6 });
    assert.deepEqual(priceRequests(), [
      "CoinGecko minute candle",
      "CoinGecko minute candle",
      "DefiLlama record near moment",
      "CoinGecko hour candle",
      "CoinGecko hour candle",
      "CoinGecko listed coin's hourly prices",
      "CoinGecko listed coin's hourly prices",
    ]);
    const listed = services.asked.filter((a) => a.what.startsWith("listed"));
    assert.deepEqual(
      listed.map((a) => [a.platform, a.address]),
      [TOKEN0, TOKEN1].map((token) => [
        config.CHAIN.priceServices.coinGeckoPlatform,
        token,
      ]),
    );
  });

  it("is not asked for once the hour candle has the estimate", async () => {
    holdCoinGeckoKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { hour: HOUR },
      listed: LISTED,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 1.9, price1: 1.9 });
    assert.ok(
      services.asked.every((a) => !a.what.startsWith("listed")),
      services.names().join(", "),
    );
  });

  it("is not asked for with no CoinGecko key: DefiLlama's record is the estimate", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      listed: LISTED,
      llamaNear: llamaNear(600),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 5, price1: 0.25 });
    assert.ok(
      services.asked.every((a) => a.service !== "CoinGecko"),
      services.names().join(", "),
    );
  });

  it("leaves a coin CoinGecko does not list to the next service", async () => {
    holdCoinGeckoKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      listed: { [TOKEN0]: LISTED[TOKEN0] },
      llamaNear: llamaNear(600),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 6, price1: 0.25 });
  });
});

describe("a pool's past prices: DefiLlama is asked once", () => {
  it("for both tokens in one request, whose answer serves both of its steps", async () => {
    services = standInForPriceServices({
      baseToken: TOKEN0,
      llamaNear: llamaNear(600),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 5, price1: 0.25 });
    assert.deepEqual(
      services.asked.filter((a) => a.service === "DefiLlama"),
      [
        {
          service: "DefiLlama",
          what: "record near moment",
          chain: config.CHAIN.priceServices.defiLlamaChain,
          tokens: [TOKEN0, TOKEN1],
          moment: MOMENT,
        },
      ],
    );
  });

  it("for the one token whose price the lookup does not hold", async () => {
    services = standInForPriceServices({ llamaNear: llamaNear(10) });
    const got = await historicalPairPrices({
      poolAddr: pool,
      ts: MOMENT,
      ids: config.CHAIN.priceServices,
      t0: TOKEN0,
      t1: TOKEN1,
      known0: 9,
      known1: null,
    });
    assert.deepEqual(got, { price0: 9, price1: 0.25 });
    const llama = services.asked.filter((a) => a.service === "DefiLlama");
    assert.deepEqual(
      llama.map((a) => a.tokens),
      [[TOKEN1]],
    );
  });
});

describe("a pool's past prices follow the operator's ranking", () => {
  it("asks Moralis first when it is ranked first, and no other service", async () => {
    holdMoralisKey();
    rankFirst("moralis");
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
      llamaNear: llamaNear(10),
      atBlock: AT_BLOCK,
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 0.5 });
    assert.deepEqual(services.names(), [
      "Moralis price at block",
      "Moralis price at block",
    ]);
  });

  it("asks DefiLlama first when it is ranked first, and no candle once its record is at the minute", async () => {
    rankFirst("defillama");
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
      llamaNear: llamaNear(10),
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 5, price1: 0.25 });
    assert.deepEqual(services.names(), ["DefiLlama record near moment"]);
  });

  it("asks CoinGecko only for the token Moralis has no price for", async () => {
    holdMoralisKey();
    rankFirst("moralis");
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE },
      atBlock: { [TOKEN0]: 3 },
    });
    assert.deepEqual(await pricesAtTheBlock(), { price0: 3, price1: 1.7 });
    assert.deepEqual(candleRequests(), [["minute candle", "quote"]]);
  });

  it("still takes the minute candle before any coarser price", async () => {
    holdMoralisKey();
    rankFirst("moralis");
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
    assert.deepEqual(candleRequests(), []);
  });

  it("asks no service on a chain none covers", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      baseToken: TOKEN0,
      candles: { minute: MINUTE },
      llamaNear: llamaNear(10),
      atBlock: AT_BLOCK,
    });
    const got = await historicalPairPrices({
      poolAddr: pool,
      ts: MOMENT,
      ids: {
        dexScreenerChain: "",
        geckoTerminalNetwork: "",
        coinGeckoPlatform: "",
        defiLlamaChain: "",
        moralisChain: "",
      },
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
    assert.deepEqual(candleRequests(), [["minute candle", "quote"]]);
  });
});

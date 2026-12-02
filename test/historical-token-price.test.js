/**
 * @file test/historical-token-price.test.js
 * @description `fetchHistoricalTokenPriceUsd` prices one token on a past
 *   day. It exists for gas, which is spent in the chain's native token
 *   and so belongs to no pool in particular.
 *
 *   Three behaviours a caller depends on and cannot see are pinned here.
 *   The price services are asked in the operator's order, the price at
 *   the minute before any coarser one, as for a pool's two tokens. Where
 *   a service prices a pool, the token's price is read from the side of
 *   the pool the token is on. And a day is looked up once however many
 *   callers ask, which is the whole reason the module exists rather than
 *   a bare fetch: a chain of a hundred rebalances must not become a
 *   hundred api calls.
 *
 *   A stand-in answers as each service does
 *   (test/helpers/price-service-stand-in.js). Each case prices a token of
 *   its own, so no case reads the day another kept. Under `node --test`
 *   the caches are this process's own (src/lib/scan-cache-dir.js).
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const {
  fetchHistoricalTokenPriceUsd,
} = require("../src/bot/historical-token-price");
const {
  setPriceServiceRankings,
  _resetPriceOrderForTests,
} = require("../src/bot/price-order");
const {
  _resetForTest: _resetGeckoRateLimit,
} = require("../src/bot/gecko-rate-limit");
const { setApiKey, setServiceEnabled } = require("../src/lib/api-key-holder");
const {
  standInForPriceServices,
  candle,
  at,
} = require("./helpers/price-service-stand-in");

/** The moment most cases ask a price for, and its block. */
const MOMENT = at("2026-09-02T08:17:30Z");
const BLOCK = 27_000_000;

/** Candles of the moment's day, at each size. */
const MINUTE = [candle("2026-09-02T08:17:00Z", 0.0000122)];
const HOUR = [candle("2026-09-02T08:00:00Z", 0.0000125)];
const DAY = [candle("2026-09-02T00:00:00Z", 0.000013)];

const POOL = "0x" + "c".repeat(40);

let services;
let _case = 0;
let token;

/** The pool GeckoTerminal lists first for the case's token. */
const bestPool = (side = "quote") => ({ [token]: { pool: POOL, side } });

/** The token's price at the moment and its block. */
const priceAtTheBlock = () =>
  fetchHistoricalTokenPriceUsd(token, {
    timestamp: MOMENT,
    blockNumber: BLOCK,
  });

/** The requests that ask for a price, leaving out the search for a pool. */
const priceRequests = () =>
  services.names().filter((name) => name !== "GeckoTerminal pools of token");

/** Hold a Moralis key, turned on, until `afterEach` drops it. */
function holdMoralisKey() {
  setApiKey("moralis", "a-stored-key");
  setServiceEnabled("moralis", true);
}

beforeEach(() => {
  _case += 1;
  token = "0x" + String(_case).padStart(40, "0");
  _resetGeckoRateLimit();
});

afterEach(() => {
  services.restore();
  setApiKey("moralis", null);
  _resetPriceOrderForTests();
});

describe("fetchHistoricalTokenPriceUsd — which service, at which step", () => {
  it("takes the minute candle of the token's pool, and asks for nothing coarser", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: MINUTE, hour: HOUR, day: DAY },
      atBlock: { [token]: 0.0000117 },
    });
    assert.equal(await priceAtTheBlock(), 0.0000122);
    assert.deepEqual(priceRequests(), ["GeckoTerminal minute candle"]);
  });

  it("takes Moralis's price at the block before any hour candle", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { hour: HOUR, day: DAY },
      atBlock: { [token]: 0.0000117 },
    });
    assert.equal(await priceAtTheBlock(), 0.0000117);
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "Moralis price at block",
    ]);
  });

  it("takes DefiLlama's record when it is within a minute of the moment", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { hour: HOUR, day: DAY },
      llamaNear: { [token]: { price: 0.0000119, awaySec: -20 } },
      atBlock: { [token]: 0.0000117 },
    });
    assert.equal(await priceAtTheBlock(), 0.0000119);
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
    ]);
  });

  it("takes DefiLlama's record as an estimate where the pool has no hour candle", async () => {
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { day: DAY },
      llamaNear: { [token]: { price: 0.0000119, awaySec: 780 } },
    });
    assert.equal(await priceAtTheBlock(), 0.0000119);
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "GeckoTerminal hour candle",
    ]);
  });

  it("takes the hour candle, then the day's close, once nothing finer is found", async () => {
    holdMoralisKey();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { day: DAY },
    });
    assert.equal(await priceAtTheBlock(), 0.000013);
    assert.deepEqual(priceRequests(), [
      "GeckoTerminal minute candle",
      "DefiLlama record near moment",
      "Moralis price at block",
      "GeckoTerminal hour candle",
      "GeckoTerminal day candle",
    ]);
  });

  it("asks Moralis first when the operator ranks it first, and no other service", async () => {
    holdMoralisKey();
    setPriceServiceRankings({
      currentAndHistoricalPriceServiceOrder: [
        "moralis",
        "coingecko",
        "defillama",
      ],
    });
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: MINUTE },
      atBlock: { [token]: 0.0000117 },
    });
    assert.equal(await priceAtTheBlock(), 0.0000117);
    assert.deepEqual(services.names(), ["Moralis price at block"]);
  });

  it("skips Moralis entirely when no block is known", async () => {
    /*-
     *  Moralis prices by block. With no block there is nothing to ask it,
     *  and asking anyway spends a call to be told so.
     */
    holdMoralisKey();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { hour: HOUR },
      atBlock: { [token]: 0.0000117 },
    });
    const price = await fetchHistoricalTokenPriceUsd(token, {
      timestamp: MOMENT,
    });
    assert.equal(price, 0.0000125);
    assert.ok(
      services.asked.every((a) => a.service !== "Moralis"),
      services.names().join(", "),
    );
  });

  it("answers zero when no source can price the day", async () => {
    holdMoralisKey();
    services = standInForPriceServices({ bestPools: bestPool() });
    assert.equal(await priceAtTheBlock(), 0);
  });

  it("reads no candle when no pool can be found for the token", async () => {
    services = standInForPriceServices({ candles: { minute: MINUTE } });
    assert.equal(await priceAtTheBlock(), 0);
    assert.deepEqual(services.names(), [
      "GeckoTerminal pools of token",
      "DefiLlama record near moment",
    ]);
  });

  it("answers zero without asking anything when inputs are missing", async () => {
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: MINUTE },
    });
    assert.equal(await fetchHistoricalTokenPriceUsd(token, {}), 0);
    assert.equal(
      await fetchHistoricalTokenPriceUsd("", { timestamp: MOMENT }),
      0,
    );
    assert.deepEqual(services.asked, []);
  });
});

describe("fetchHistoricalTokenPriceUsd — the side of the pool", () => {
  /*-
   *  The failure this prevents is not a missing price but a wrong one:
   *  WPLS is the quote token of PLSX/WPLS, so reading `base` returns
   *  PLSX's price under WPLS's name. The two cases together show the
   *  side is carried through, not fixed.
   */
  for (const side of ["base", "quote"])
    it(`reads the ${side} side when the token is the pool's ${side} token`, async () => {
      services = standInForPriceServices({
        bestPools: bestPool(side),
        candles: { minute: MINUTE },
      });
      await priceAtTheBlock();
      const read = services.asked.find((a) => a.what === "minute candle");
      assert.equal(read.side, side);
      assert.equal(read.pool, POOL);
    });
});

describe("fetchHistoricalTokenPriceUsd — one lookup per day", () => {
  it("serves a repeat ask for the same day from cache", async () => {
    /*-
     *  The reason this module is not a bare fetch. A hundred-rebalance
     *  chain asks about the same handful of days over and over.
     */
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: MINUTE },
    });
    const first = await priceAtTheBlock();
    const asked = services.asked.length;
    const second = await fetchHistoricalTokenPriceUsd(token, {
      timestamp: MOMENT + 3600, // later the same UTC day
      blockNumber: BLOCK + 900, // and a different block
    });
    assert.equal(first, 0.0000122);
    assert.equal(second, first);
    assert.equal(
      services.asked.length,
      asked,
      "the second ask must not refetch",
    );
  });

  it("treats a different day as a different question", async () => {
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: {
        minute: [...MINUTE, candle("2026-09-05T08:17:00Z", 0.00002)],
      },
    });
    assert.equal(await priceAtTheBlock(), 0.0000122);
    const later = await fetchHistoricalTokenPriceUsd(token, {
      timestamp: MOMENT + 86_400 * 3,
      blockNumber: BLOCK + 9000,
    });
    assert.equal(later, 0.00002);
  });

  it("reads past the kept day when asked to, and keeps what comes back", async () => {
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: MINUTE },
    });
    await priceAtTheBlock();
    services.restore();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: [candle("2026-09-02T08:17:00Z", 0.00005)] },
    });
    const again = await fetchHistoricalTokenPriceUsd(token, {
      timestamp: MOMENT,
      blockNumber: BLOCK,
      refresh: true,
    });
    assert.equal(again, 0.00005);
    assert.equal(await priceAtTheBlock(), 0.00005);
  });

  it("does not cache a failed lookup", async () => {
    /*-
     *  A zero is the absence of an answer, not an answer of zero.
     *  Caching it would make one bad day permanent.
     */
    services = standInForPriceServices({ bestPools: bestPool() });
    assert.equal(await priceAtTheBlock(), 0);
    services.restore();
    services = standInForPriceServices({
      bestPools: bestPool(),
      candles: { minute: MINUTE },
    });
    assert.equal(await priceAtTheBlock(), 0.0000122, "a retry must succeed");
  });
});

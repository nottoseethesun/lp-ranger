"use strict";

/**
 * @file test/pool-ticks.test.js
 * @description One reading of a pool's ticks (src/bot/pool-ticks.js),
 *   asked of a made-up chain through the real ethers library
 *   (test/helpers/made-up-pool.js): which ticks it finds with which net
 *   change, that the whole reading is of one block, that no request asks
 *   an endpoint for a larger answer than the setting allows, that a
 *   reading that does not add up is refused, and that a failed reading is
 *   asked again within the app's budget of attempts and no further.
 *
 *   The wait before the same endpoint is asked again is one millisecond
 *   here, an operator's own setting, not the three seconds that ship. It
 *   is written before anything under src/lib/ loads, since the settings'
 *   loader reads the folder's path as it loads.
 */

const fs = require("fs");
const path = require("path");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

const SETTINGS_DIR = makeTestTempFolder("pool-ticks-settings");
fs.writeFileSync(
  path.join(SETTINGS_DIR, "bot-config-defaults.json"),
  JSON.stringify({ boundedReadRetryDelayMs: 1 }),
);
process.env.LP_RANGER_USER_CONFIG_DIR = SETTINGS_DIR;

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const ethers = require("ethers");
const { RPC_URLS } = require("../src/lib/config");
const { readBotConfigDefaults } = require("../src/lib/bot-config-defaults");
const {
  readPoolTicks,
  PoolTicksUnavailableError,
  _readPoolTicksOnce,
} = require("../src/bot/pool-ticks");
const { withMockRpc } = require("./helpers/mock-pool-rpc");
const {
  madeUpPool,
  madeUpChain,
  MULTICALL3,
  POOL,
} = require("./helpers/made-up-pool");
const BOUNDS = require("../app-config/app-defaults-for-user-configurable/setting-bounds.json");

/** The largest answer the reading asks an endpoint for, as shipped. */
const ANSWER_BYTES_MAX =
  readBotConfigDefaults().poolLiquidityChart.answerBytesMaxPerRequest;

/** The smallest and the largest that setting may be. */
const ANSWER_BYTES_RANGE = BOUNDS.poolLiquidityChart.answerBytesMaxPerRequest;

/** The least the setting allows, what ships, and the most it allows. */
const ANSWER_SIZES = [
  ANSWER_BYTES_RANGE.min,
  ANSWER_BYTES_MAX,
  ANSWER_BYTES_RANGE.max,
];

/** The bytes of the answer one `ticks(t)` call takes. */
const TICK_ANSWER_BYTES = 384;

/*-
 *  A pool with a tick spacing of 200. Two of its positions share an
 *  edge: one stops at tick 200 where another of the same size starts, so
 *  the pool holds a position edge there and its net change is zero. One
 *  position runs over the full range, and the price is inside three.
 */
const SMALL = madeUpPool({
  tickSpacing: 200,
  tick: 37,
  positions: [
    { tickLower: -4000, tickUpper: 4000, liquidity: 5000n },
    { tickLower: -200, tickUpper: 200, liquidity: 7000n },
    { tickLower: 200, tickUpper: 4000, liquidity: 7000n },
    { tickLower: -4000, tickUpper: -200, liquidity: 300n },
    { tickLower: -887200, tickUpper: 887200, liquidity: 11n },
  ],
});

/*-
 *  A pool with a tick spacing of 10, whose bitmap is 694 words, and 350
 *  positions that each start and stop where no other does: 700 ticks. Its
 *  reading takes several requests at every size of answer the setting
 *  allows.
 */
const MANY = madeUpPool({
  tickSpacing: 10,
  tick: 50,
  positions: Array.from({ length: 350 }, (_unused, i) => ({
    tickLower: (-40000 + i * 97) * 10,
    tickUpper: (3 + i * 113) * 10,
    liquidity: BigInt(1000 + i),
  })),
});

/*-
 *  A pool with a tick spacing of 1, whose bitmap is the longest a pool
 *  has: 6,932 words. One position runs over the full range, so the first
 *  word and the last each hold a tick.
 */
const FINEST = madeUpPool({
  tickSpacing: 1,
  tick: 5,
  positions: [
    { tickLower: -887272, tickUpper: 887272, liquidity: 11n },
    { tickLower: -40011, tickUpper: 39993, liquidity: 300n },
    { tickLower: -3, tickUpper: 8, liquidity: 7000n },
  ],
});

/** A request for a reading of `pool`. */
const requestFor = (pool, answerBytesMax = ANSWER_BYTES_MAX) => ({
  multicall3: MULTICALL3,
  poolAddress: POOL,
  tickSpacing: pool.tickSpacing,
  answerBytesMax,
});

/** The pool's own ticks and net changes, lowest first. */
const ticksOf = (pool) =>
  [...pool.net].sort(([a], [b]) => a - b).map(([tick, net]) => ({ tick, net }));

describe("a reading of a pool's ticks", () => {
  it("finds each tick where a position starts or stops, with its net change", async () => {
    const chain = madeUpChain(SMALL, { block: 7321 });
    const reading = await _readPoolTicksOnce(
      chain.provider,
      ethers,
      requestFor(SMALL),
    );
    assert.deepEqual(reading.ticks, ticksOf(SMALL));
    assert.deepEqual(
      reading.ticks.map((t) => t.tick),
      [-887200, -4000, -200, 200, 4000, 887200],
    );
    // Tick 200 is a position edge whose net change is zero.
    assert.equal(reading.ticks[3].net, 0n);
    assert.equal(reading.tick, 37);
    assert.equal(reading.sqrtPriceX96, SMALL.sqrtPriceX96);
    assert.equal(reading.block, 7321);
  });

  it("reads the whole bitmap of a pool with a tick spacing of 1, its first word and its last among the 6,932", async () => {
    const chain = madeUpChain(FINEST);
    const reading = await _readPoolTicksOnce(
      chain.provider,
      ethers,
      requestFor(FINEST, ANSWER_BYTES_RANGE.min),
    );
    assert.deepEqual(reading.ticks, ticksOf(FINEST));
    assert.equal(reading.ticks[0].tick, -887272);
    assert.equal(reading.ticks.at(-1).tick, 887272);
    // Every call but the opening three and one for each tick asks for a word.
    const calls = chain.requests.reduce((sum, r) => sum + r.calls, 0);
    assert.equal(calls - 3 - reading.ticks.length, 6932);
    /*-
     *  At the least the setting allows, the bitmap takes the 112 requests
     *  setting-bounds.json says it does, and the pool's six ticks one more.
     */
    assert.equal(ANSWER_BYTES_RANGE.min, 10_000);
    assert.equal(chain.requests.length, 113);
  });

  it("refuses a reading whose net changes do not add up to zero", async () => {
    const chain = madeUpChain(SMALL, {
      netAt: (tick, net) => (tick === 4000 ? net + 1n : net),
    });
    await assert.rejects(
      () => _readPoolTicksOnce(chain.provider, ethers, requestFor(SMALL)),
      /add up to 1, not zero/,
    );
  });

  it("refuses a reading that disagrees with the liquidity the pool says is in use", async () => {
    // Still zero in all, and 5 too many from tick -4000 to tick 4000.
    const off = new Map([
      [-4000, 5n],
      [4000, -5n],
    ]);
    const chain = madeUpChain(SMALL, {
      netAt: (tick, net) => net + (off.get(tick) ?? 0n),
    });
    await assert.rejects(
      () => _readPoolTicksOnce(chain.provider, ethers, requestFor(SMALL)),
      /add up to 12016, and the pool says 12011 is in use/,
    );
  });
});

describe("a reading that takes several requests", () => {
  /*-
   *  One reading of the pool at each size of answer, taken once for the
   *  tests below: the requests each made, by its size.
   */
  const requestsAt = new Map();
  before(async () => {
    for (const answerBytesMax of ANSWER_SIZES) {
      const chain = madeUpChain(MANY, { block: 7321 });
      await _readPoolTicksOnce(
        chain.provider,
        ethers,
        requestFor(MANY, answerBytesMax),
      );
      requestsAt.set(answerBytesMax, chain.requests);
    }
  });

  it("is of one block: every request after the first asks at the block the first ran in", () => {
    for (const requests of requestsAt.values()) {
      assert.ok(requests.length > 2, "the reading takes several requests");
      assert.equal(requests[0].blockTag, undefined);
      for (const request of requests.slice(1))
        assert.equal(request.blockTag, 7321);
    }
  });

  for (const answerBytesMax of ANSWER_SIZES) {
    it(`asks for no answer above ${answerBytesMax} bytes, in as few requests as that takes`, () => {
      const requests = requestsAt.get(answerBytesMax);
      for (const request of requests)
        assert.ok(
          request.answerBytes <= answerBytesMax,
          `an answer of ${request.answerBytes} bytes`,
        );
      /*-
       *  A request with room for one more call was not filled. The bitmap
       *  words and the ticks are split apart, so each may end with one
       *  such request, and no other may be.
       */
      const notFull = requests.filter(
        (r) => r.answerBytes + TICK_ANSWER_BYTES <= answerBytesMax,
      );
      assert.ok(notFull.length <= 2, `${notFull.length} requests not full`);
    });
  }

  it("takes fewer requests the larger the answer it may ask for", () => {
    const counts = ANSWER_SIZES.map((size) => requestsAt.get(size).length);
    assert.ok(counts[0] > counts[1] && counts[1] > counts[2], String(counts));
  });
});

describe("a reading that fails", () => {
  it("is asked again from its first request", async () => {
    const chain = madeUpChain(SMALL, { failsAt: (request) => request === 1 });
    const reading = await withMockRpc(chain.lib, () =>
      readPoolTicks(chain.lib, requestFor(SMALL)),
    );
    assert.deepEqual(reading.ticks, ticksOf(SMALL));
    /*-
     *  The first attempt's second request failed. The second attempt
     *  starts over at the latest block, not at the first attempt's.
     */
    assert.deepEqual(
      chain.requests.map((r) => r.blockTag),
      [undefined, 5000, undefined, 5000],
    );
  });

  it("ends as unavailable once the budget of attempts is spent", async () => {
    const chain = madeUpChain(SMALL, { failsAt: () => true });
    const attempts =
      RPC_URLS.length * readBotConfigDefaults().boundedReadAttemptsPerEndpoint;
    await assert.rejects(
      () =>
        withMockRpc(chain.lib, () =>
          readPoolTicks(chain.lib, requestFor(SMALL)),
        ),
      (err) => {
        assert.ok(err instanceof PoolTicksUnavailableError);
        assert.ok(err.message.includes(`in ${attempts} attempt(s)`));
        assert.equal(err.cause.message, "the made-up chain refused");
        return true;
      },
    );
    assert.ok(attempts > 1, "the budget is more than one attempt");
    assert.equal(chain.requests.length, attempts);
  });
});

"use strict";

/**
 * @file test/pool-liquidity.test.js
 * @description What the bot answers for the chart of a position in its
 *   entire pool (`readPoolLiquidity`, src/bot/pool-liquidity.js), and how
 *   the operation the server asks turns a failed read into the answer's
 *   reason (`poolLiquidity`, src/bot/position-views.js).
 *
 *   The chain is made up (test/helpers/made-up-pool.js) and asked through
 *   the real ethers library and the app's own failover, so the pool's
 *   state, the reading of its ticks and the bars are the real ones end to
 *   end. The settings are an operator's own, in a folder of this test's,
 *   written before anything under src/lib/ loads; `setSettings` rewrites
 *   them and has the next read of the settings go to the file again, as a
 *   restart does.
 */

const fs = require("fs");
const path = require("path");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

const SETTINGS_DIR = makeTestTempFolder("pool-liquidity-settings");
const SETTINGS_FILE = path.join(SETTINGS_DIR, "bot-config-defaults.json");
/** One millisecond before an endpoint is asked again, not three seconds. */
const QUICK = { boundedReadRetryDelayMs: 1 };
fs.writeFileSync(SETTINGS_FILE, JSON.stringify(QUICK));
process.env.LP_RANGER_USER_CONFIG_DIR = SETTINGS_DIR;

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const mergedLoader = require("../src/lib/load-merged-defaults");
const botDefaults = require("../src/lib/bot-config-defaults");
const { readPoolLiquidity } = require("../src/bot/pool-liquidity");
const { createPositionViews } = require("../src/bot/position-views");
const { PoolTicksUnavailableError } = require("../src/bot/pool-ticks");
const { PoolStateUnavailableError } = require("../src/bot/pool-state-validate");
const { statusOf } = require("../src/server/bot-result");
const { botOperations } = require("../src/bot/bot-interface");
const { createPositionRoutes } = require("../src/server/position-routes");
const { withMockRpc } = require("./helpers/mock-pool-rpc");
const {
  madeUpPool,
  madeUpChain,
  TOKEN0,
  TOKEN1,
} = require("./helpers/made-up-pool");

/** Write the operator's settings, as a restart would then read them. */
function setSettings(settings) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ ...QUICK, ...settings }));
  mergedLoader._resetMemoForTests();
  botDefaults._resetMemoForTests();
}

afterEach(() => setSettings({}));

const OWN = { tickLower: -200, tickUpper: 200, liquidity: 7n * 10n ** 21n };
const WIDE = {
  tickLower: -20000,
  tickUpper: 20000,
  liquidity: 5n * 10n ** 21n,
};

/** A pool with a tick spacing of 200, its price in tick 37. */
const poolOf = (positions) =>
  madeUpPool({ tickSpacing: 200, tick: 37, positions });

/** The request the dashboard sends for a position. */
const bodyFor = (position, over = {}) => ({
  tokenId: "101",
  token0: TOKEN0,
  token1: TOKEN1,
  fee: 10000,
  tickLower: position.tickLower,
  tickUpper: position.tickUpper,
  liquidity: String(position.liquidity),
  ...over,
});

/** Ask the bot for the chart of `body`'s position on `chain`. */
const ask = (chain, body) =>
  withMockRpc(chain.lib, () => readPoolLiquidity(chain.lib, body));

/** The requests of a chain that went through Multicall3. */
const batched = (chain) => chain.requests.filter((r) => r.calls !== null);

describe("the chart of a position in its entire pool", () => {
  it("is the pool's bars, with the position's own, at one block", async () => {
    const chain = madeUpChain(poolOf([WIDE, OWN]), { block: 7321 });
    const answer = await ask(chain, bodyFor(OWN));
    assert.equal(answer.ok, true);
    assert.equal(answer.block, 7321);
    assert.equal(answer.tick, 37);
    assert.equal(answer.tickSpacing, 200);
    assert.equal(answer.position.tickLower, -200);
    assert.equal(answer.position.tickUpper, 200);
    assert.ok(answer.bars.length > 2);
    const own = answer.bars.filter((bar) => bar.own !== null);
    assert.deepEqual(
      own.map((bar) => bar.tickLower),
      [-200, 0],
    );
    assert.ok(batched(chain).length >= 1);
  });

  it("is plain figures the server can send as json", async () => {
    const chain = madeUpChain(poolOf([WIDE, OWN]));
    const answer = await ask(chain, bodyFor(OWN));
    assert.deepEqual(JSON.parse(JSON.stringify(answer)), answer);
  });

  it("is nothing for a position with no liquidity, and the chain is not asked", async () => {
    const chain = madeUpChain(poolOf([WIDE, OWN]));
    const answer = await ask(chain, bodyFor(OWN, { liquidity: "0" }));
    assert.deepEqual(answer, { ok: true, position: null });
    assert.equal(chain.requests.length, 0);
  });

  it("is nothing in a pool that holds no liquidity at any tick", async () => {
    const chain = madeUpChain(poolOf([]));
    assert.deepEqual(await ask(chain, bodyFor(OWN)), {
      ok: true,
      position: null,
    });
  });

  const malformed = {
    "no start": { tickLower: undefined },
    "a start that is not a number": { tickLower: "-200" },
    "a stop that is not a whole number": { tickUpper: 200.5 },
    "a start at the stop": { tickLower: 200 },
    "a start above the stop": { tickLower: 400 },
    "no liquidity figure": { liquidity: undefined },
    "a liquidity that is a number": { liquidity: 7000 },
    "a liquidity below zero": { liquidity: "-5" },
    "a liquidity with a fraction": { liquidity: "1.5" },
  };
  for (const [what, over] of Object.entries(malformed)) {
    it(`is refused for ${what}, and the chain is not asked`, async () => {
      const chain = madeUpChain(poolOf([WIDE, OWN]));
      const answer = await ask(chain, bodyFor(OWN, over));
      assert.equal(answer.ok, false);
      assert.equal(answer.reason, "invalid");
      assert.equal(chain.requests.length, 0);
    });
  }

  it("is refused for a tick no position of the pool can have, and its ticks are not read", async () => {
    const chain = madeUpChain(poolOf([WIDE, OWN]));
    const answer = await ask(chain, bodyFor(OWN, { tickLower: -150 }));
    assert.equal(answer.ok, false);
    assert.equal(answer.reason, "invalid");
    assert.match(answer.error, /tick spacing is 200/);
    assert.equal(batched(chain).length, 0);
  });
});

describe("the chart's settings", () => {
  it("are taken when the chart is asked for", async () => {
    const pool = poolOf([WIDE, OWN]);
    const every = await ask(madeUpChain(pool), bodyFor(OWN));
    assert.ok(every.bars.length > 150, String(every.bars.length));
    setSettings({ poolLiquidityChart: { maxBars: 100 } });
    const grouped = await ask(madeUpChain(pool), bodyFor(OWN));
    assert.ok(grouped.bars.length <= 100, String(grouped.bars.length));
  });

  it("set how much of the pool's worth the range of the entire pool holds", async () => {
    const pool = poolOf([WIDE, OWN]);
    setSettings({ poolLiquidityChart: { coveragePct: 50 } });
    const half = await ask(madeUpChain(pool), bodyFor(OWN));
    assert.equal(half.coveragePct, 50);
    setSettings({ poolLiquidityChart: { coveragePct: 100 } });
    const all = await ask(madeUpChain(pool), bodyFor(OWN));
    assert.deepEqual([all.pool.tickLower, all.pool.tickUpper], [-20000, 20000]);
    assert.ok(half.pool.tickLower > all.pool.tickLower);
    assert.ok(half.pool.tickUpper < all.pool.tickUpper);
  });

  it("set the largest answer an endpoint is asked for", async () => {
    // Sixty more ticks, whose net changes do not fit one answer of 10,000 bytes.
    const many = Array.from({ length: 30 }, (_unused, i) => ({
      tickLower: -6000 - 200 * i,
      tickUpper: 6000 + 200 * i,
      liquidity: 10n ** 18n,
    }));
    const pool = poolOf([WIDE, OWN, ...many]);
    const shipped = madeUpChain(pool);
    await ask(shipped, bodyFor(OWN));
    setSettings({ poolLiquidityChart: { answerBytesMaxPerRequest: 10_000 } });
    const small = madeUpChain(pool);
    await ask(small, bodyFor(OWN));
    for (const request of batched(small))
      assert.ok(request.answerBytes <= 10_000, String(request.answerBytes));
    assert.ok(batched(small).length > batched(shipped).length);
  });
});

describe("the operation the server asks for the chart", () => {
  /** The views, their read of the pool stood in for. */
  const viewsWith = (readPoolLiquidityStandIn) =>
    createPositionViews({
      diskConfig: { positions: {} },
      positionMgr: {},
      walletManager: { getAddress: () => null },
      getPrivateKey: () => null,
      getAllPositionBotStates: () => new Map(),
      readPoolLiquidity: readPoolLiquidityStandIn,
    });

  it("answers with the chart", async () => {
    const chart = { ok: true, bars: [] };
    const seen = [];
    const views = viewsWith(async (_ethers, body) => {
      seen.push(body);
      return chart;
    });
    const body = bodyFor(OWN);
    assert.equal(await views.poolLiquidity(body), chart);
    assert.deepEqual(seen, [body]);
  });

  it("refuses a request that does not name its position, and reads nothing", async () => {
    const views = viewsWith(async () => assert.fail("the pool was read"));
    for (const missing of ["tokenId", "token0", "token1", "fee"]) {
      const answer = await views.poolLiquidity(
        bodyFor(OWN, { [missing]: undefined }),
      );
      assert.equal(answer.reason, "invalid", missing);
      assert.equal(statusOf(answer), 400);
    }
  });

  it("answers unavailable when the pool's ticks could not be read", async () => {
    const views = viewsWith(async () => {
      throw new PoolTicksUnavailableError(4, new Error("header not found"));
    });
    const answer = await views.poolLiquidity(bodyFor(OWN));
    assert.equal(answer.reason, "unavailable");
    assert.match(answer.error, /4 attempt\(s\): header not found/);
    assert.equal(statusOf(answer), 503);
  });

  it("answers unavailable when the pool's state could not be read", async () => {
    const views = viewsWith(async () => {
      throw new PoolStateUnavailableError(4, new Error("timeout"));
    });
    const answer = await views.poolLiquidity(bodyFor(OWN));
    assert.equal(answer.reason, "unavailable");
    assert.equal(statusOf(answer), 503);
  });

  it("answers failed for any other failure", async () => {
    const views = viewsWith(async () => {
      throw new TypeError("not a read of the chain");
    });
    const answer = await views.poolLiquidity(bodyFor(OWN));
    assert.equal(answer.reason, "failed");
    assert.equal(answer.error, "not a read of the chain");
    assert.equal(statusOf(answer), 500);
  });

  it("reads the pool itself when no test stands in for the read", async () => {
    const chain = madeUpChain(poolOf([WIDE, OWN]), { block: 7321 });
    const views = viewsWith(undefined);
    const answer = await withMockRpc(chain.lib, () =>
      views.poolLiquidity(bodyFor(OWN)),
    );
    assert.equal(answer.ok, true);
    assert.equal(answer.block, 7321);
    assert.ok(answer.bars.length > 150, String(answer.bars.length));
  });
});

describe("POST /api/position/pool-liquidity", () => {
  /**
   * Send `body` to the server's route over the bot's interface, the
   * bot's read of the pool stood in for.
   */
  async function post(body, readPoolLiquidityStandIn) {
    const bot = botOperations({
      diskConfig: { global: {}, positions: {} },
      positionMgr: {},
      walletManager: { getAddress: () => null },
      readPoolLiquidity: readPoolLiquidityStandIn,
    });
    let answered = null;
    const routes = createPositionRoutes({
      bot,
      readJsonBody: async () => body,
      jsonResponse: (_res, status, answer) => {
        answered = { status, answer };
      },
    });
    await routes["POST /api/position/pool-liquidity"]({}, {});
    return answered;
  }

  it("answers 200 with the chart", async () => {
    const chart = { ok: true, position: null };
    const answered = await post(bodyFor(OWN), async () => chart);
    assert.deepEqual(answered, { status: 200, answer: chart });
  });

  it("answers 503 when the pool could not be read, without the bot's reason", async () => {
    const answered = await post(bodyFor(OWN), async () => {
      throw new PoolTicksUnavailableError(4, new Error("header not found"));
    });
    assert.equal(answered.status, 503);
    assert.equal(answered.answer.ok, false);
    assert.equal("reason" in answered.answer, false);
    assert.match(answered.answer.error, /header not found/);
  });

  it("answers 400 for a request that does not name its position", async () => {
    const answered = await post({ tokenId: "101" }, async () =>
      assert.fail("the pool was read"),
    );
    assert.equal(answered.status, 400);
  });
});

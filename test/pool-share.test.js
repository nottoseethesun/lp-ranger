"use strict";

/**
 * @file test/pool-share.test.js
 * @description How much of its liquidity pool a position is
 *   (src/bot/pool-share.js): a share of each of the pool's two coins, and
 *   a share of the pool's whole value, which the dashboard shows as
 *   Percent of $usd Value of Entire Pool.
 *
 *   That percent is Current Value over the value of every coin in the
 *   pool. It reaches the dashboard by two roads: a managed position's
 *   poll, and an unmanaged position's details request. On each, the tests
 *   hold it to the Current Value sent beside it, by the rules of the
 *   dashboard's Edit dialog: a price the operator saves stands in for one
 *   the price services do not have, and replaces one they do have only
 *   once the dialog's box is ticked.
 */

// First, so that every price lookup below answers from its fixed table.
const { priceToken } = require("./helpers/price-stand-ins");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/lib/config");
const { compositeKey } = require("../src/lib/bot-config-v2");
const { createPnlTracker } = require("../src/bot/pnl-tracker");
const { readPoolShares } = require("../src/bot/pool-share");
const { computeQuickDetails } = require("../src/bot/position-details-quick");
const { ADDR, _poll, buildPollDeps } = require("./_bot-loop-helpers");

/** Two percents equal but for the last digits a division leaves. */
function assertPct(actual, expected, message) {
  assert.equal(typeof actual, "number", message);
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);
}

/*-
 *  A pool of 100 whole coins of the first and 2,000 of the second, whose
 *  decimals differ, so that one coin read at the other's scale shows. The
 *  position has 10 of the first and 40 of the second.
 */
const POOL = {
  poolAddress: "0x" + "f0".repeat(20),
  decimals0: 18,
  decimals1: 6,
};
const POSITION = {
  token0: "0x" + "a0".repeat(20),
  token1: "0x" + "b1".repeat(20),
};
const IN_POOL = {
  [POSITION.token0]: 100n * 10n ** 18n,
  [POSITION.token1]: 2000n * 10n ** 6n,
};

/** A chain whose pool holds `balances`, and where nobody else has a coin. */
function chainWith(balances) {
  return {
    Contract: class {
      constructor(coin) {
        this.coin = coin;
      }

      async balanceOf(holder) {
        if (holder !== POOL.poolAddress) return 0n;
        const units = balances[this.coin];
        if (units === undefined) throw new Error("rpc: no answer");
        return units;
      }
    },
  };
}

const shares = (over = {}) =>
  readPoolShares({
    amounts: { amount0: 10, amount1: 40 },
    prices: { price0: 3, price1: 0.5 },
    position: POSITION,
    poolState: POOL,
    ethersLib: chainWith(IN_POOL),
    provider: null,
    ...over,
  });

describe("a position's shares of its pool", () => {
  it("are its coins over the pool's, coin by coin and by value", async () => {
    const s = await shares();
    assertPct(s.poolShare0Pct, 10);
    assertPct(s.poolShare1Pct, 2);
    // $30 and $20 of the pool's $300 and $1,000.
    assertPct(s.poolShareUsdPct, (50 / 1300) * 100);
  });

  it("have none by value while either coin has no price, and keep the two by coin", async () => {
    for (const prices of [
      null,
      { price0: 0, price1: 0.5 },
      { price0: 3, price1: 0 },
    ]) {
      const s = await shares({ prices });
      const of = JSON.stringify(prices);
      assert.equal(s.poolShareUsdPct, null, of);
      assertPct(s.poolShare0Pct, 10, of);
      assertPct(s.poolShare1Pct, 2, of);
    }
  });

  it("are never more than all of the pool", async () => {
    // A swap took coins out between the read of the price and this one.
    const s = await shares({ amounts: { amount0: 101, amount1: 2001 } });
    assert.deepEqual(s, {
      poolShare0Pct: 100,
      poolShare1Pct: 100,
      poolShareUsdPct: 100,
    });
  });

  it("are 0% for a position with no coins left", async () => {
    const s = await shares({ amounts: { amount0: 0, amount1: 0 } });
    assert.deepEqual(s, {
      poolShare0Pct: 0,
      poolShare1Pct: 0,
      poolShareUsdPct: 0,
    });
  });

  it("have none by value in a pool with no coins", async () => {
    const empty = { [POSITION.token0]: 0n, [POSITION.token1]: 0n };
    const s = await shares({
      amounts: { amount0: 0, amount1: 0 },
      ethersLib: chainWith(empty),
    });
    assert.deepEqual(s, {
      poolShare0Pct: 0,
      poolShare1Pct: 0,
      poolShareUsdPct: null,
    });
  });

  it("are not known when either of the pool's balances cannot be read", async () => {
    for (const coin of [POSITION.token0, POSITION.token1]) {
      const { [coin]: _unread, ...rest } = IN_POOL;
      assert.deepEqual(await shares({ ethersLib: chainWith(rest) }), {});
    }
  });
});

/*-
 *  The two roads to the dashboard, on one stand-in chain: a pool with
 *  4,000 of the first coin and 1,000 of the second, and a position with
 *  about 148 of each. The price services have the first coin at $3, and
 *  no price for the second.
 */
const WALLET = "0x" + "11".repeat(20);
const E18 = 10n ** 18n;
const COINS = { first: 4000, second: 1000 };
priceToken(ADDR.token0, 3);

/** Put the coins in the pool, and the position's liquidity in the NFT. */
function fillPool(d) {
  d.position.liquidity = 5000n * E18;
  const poolHas = (coins) => async (holder) =>
    holder === ADDR.pool ? BigInt(coins) * E18 : 0n;
  d.dispatch[ADDR.token0].balanceOf = poolHas(COINS.first);
  d.dispatch[ADDR.token1].balanceOf = poolHas(COINS.second);
}

/** One poll of a managed position with `saved` settings: what it sends. */
async function pollSends(saved, over = {}) {
  const { captured } = await _poll(0, {
    setupDeps: fillPool,
    getConfig: (key) => saved[key],
    botState: {},
    tracker: createPnlTracker({ initialDeposit: 100 }),
    captureState: true,
    ...over,
  });
  return captured;
}

/** An unmanaged position's details answer, with `saved` settings. */
async function detailsAnswer(saved) {
  const d = buildPollDeps();
  fillPool(d);
  const body = {
    tokenId: "1",
    token0: ADDR.token0,
    token1: ADDR.token1,
    fee: d.position.fee,
    tickLower: d.position.tickLower,
    tickUpper: d.position.tickUpper,
    liquidity: String(d.position.liquidity),
    walletAddress: WALLET,
    contractAddress: config.POSITION_MANAGER,
  };
  const key = compositeKey(
    config.CHAIN_NAME,
    WALLET,
    config.POSITION_MANAGER,
    body.tokenId,
  );
  // A saved baseline, so nothing is read from the chain for it.
  const hodlBaseline = {
    entryValue: 100,
    price0: 1,
    price1: 1,
    mintDate: "2026-01-01",
    hodlAmount0: 1,
    hodlAmount1: 1,
  };
  const disk = { positions: { [key]: { ...saved, hodlBaseline } } };
  return computeQuickDetails({}, d.ethersLib, body, disk, null);
}

/** Each road's Current Value, with the shares it sends beside it. */
const ROADS = {
  "a managed position's poll": async (saved) => {
    const sent = await pollSends(saved);
    return {
      currentValue: sent.pnlSnapshot.currentValue,
      ...sent.positionStats,
    };
  },
  "an unmanaged position's details": async (saved) => {
    const answer = await detailsAnswer(saved);
    return { currentValue: answer.value, ...answer };
  },
};

/** What the operator saved with Edit, and the prices that are then used. */
const EDITS = [
  {
    name: "takes a saved price for the coin the price services have none for",
    saved: { priceOverride1: 2 },
    used: { first: 3, second: 2 },
  },
  {
    name: "keeps the price services' own price over a saved one",
    saved: { priceOverride0: 5, priceOverride1: 2 },
    used: { first: 3, second: 2 },
  },
  {
    name: "takes the saved price over theirs once the box is ticked",
    saved: { priceOverride0: 5, priceOverride1: 2, priceOverrideForce: true },
    used: { first: 5, second: 2 },
  },
];

for (const [road, figures] of Object.entries(ROADS)) {
  describe(`the percent of the pool's value from ${road}`, () => {
    for (const { name, saved, used } of EDITS)
      it(`${name}, as Current Value does`, async () => {
        const f = await figures(saved);
        const poolUsd = COINS.first * used.first + COINS.second * used.second;
        assert.ok(f.currentValue > 0);
        assertPct(f.poolShareUsdPct, (f.currentValue / poolUsd) * 100);
      });

    it("is not known while a coin has no price", async () => {
      const f = await figures({});
      assert.equal(f.poolShareUsdPct, null);
      assert.ok(f.poolShare0Pct > 0, "its share of each coin still is");
    });
  });
}

describe("a poll", () => {
  it("sends no percent of the pool's value while no prices are known", async () => {
    // No P&L tracker yet, so the poll looks no prices up.
    const { positionStats } = await pollSends(
      { priceOverride1: 2 },
      { tracker: null },
    );
    assert.equal(positionStats.poolShareUsdPct, null);
    assert.ok(positionStats.poolShare0Pct > 0);
  });

  it("still sends the rest of the position's stats when the pool's coins cannot be read", async () => {
    const { positionStats } = await pollSends(
      { priceOverride1: 2 },
      {
        setupDeps: (d) => {
          fillPool(d);
          d.dispatch[ADDR.token1].balanceOf = async (holder) => {
            if (holder === ADDR.pool) throw new Error("rpc: no answer");
            return 0n;
          };
        },
      },
    );
    assert.equal(positionStats.poolShareUsdPct, undefined);
    assert.equal(positionStats.poolShare0Pct, undefined);
    assert.ok(Number(positionStats.balance0) > 0);
  });
});

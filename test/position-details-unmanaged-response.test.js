"use strict";

/**
 * @file test/position-details-unmanaged-response.test.js
 * @description What the unmanaged details request returns, and what it
 *   refuses to do to get there.
 *
 *   The Current panel's Fees Compounded and Gas reach the dashboard by a
 *   long route: this response's `pnlSnapshot` → `_syncLifetimeState`
 *   (src/server/server-routes.js) → the position's bot state → the next
 *   `/api/status` poll → `_applyUnmanagedSnapshotOverlay`. Every step
 *   drops the figures when the snapshot is absent, and the last one
 *   leaves the two rows as dashes.
 *
 *   A never-managed position has no P&L epochs, and nothing here builds
 *   any — so the snapshot cannot be conditional on having them. That is
 *   what the first test pins.
 *
 *   The second pins the point of the change: no NFT event walk. The
 *   batched read is replaced by one that fails loudly, so any return to
 *   walking the chain fails here rather than costing minutes in
 *   production.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const config = require("../src/lib/config");

const WALLET = "0x" + "3".repeat(40);
const BODY = {
  tokenId: "300",
  token0: "0x" + "1".repeat(40),
  token1: "0x" + "2".repeat(40),
  fee: 3000,
  walletAddress: WALLET,
  liquidity: "1000",
  tickLower: -600,
  tickUpper: 600,
};
/** #100 → #200 → #300: a chain with two closed NFTs. */
const CHAIN = [
  { oldTokenId: "100", newTokenId: "200", blockNumber: 5_000 },
  { oldTokenId: "200", newTokenId: "300", blockNumber: 6_000 },
];

/**
 * A closed period as the pool-keyed epoch cache stores one.
 *
 * Only pools that were managed at some point have these. A position in
 * such a pool that was never itself managed still restores them, because
 * the cache is keyed by pool — which is the whole reason the response
 * has to be explicit about what it withholds.
 */
const CACHED_EPOCH = Object.freeze({
  id: 1,
  openTime: Date.parse("2026-01-01T00:00:00Z"),
  closeTime: Date.parse("2026-01-02T00:00:00Z"),
  entryValue: 100,
  exitValue: 95,
  fees: 2,
  feePnl: 2,
  priceChangePnl: -7,
  gas: 0.04,
  gasNative: 0.03,
  il: 0,
  status: "closed",
});

/** Load the module with everything that would touch a chain replaced. */
function load(cachedEpochs) {
  const walked = [];
  // The saved settings each price override is taken from.
  const overridesFrom = [];
  // What the Current panel's figures were worked out from.
  const pnlArgs = [];
  const stubs = {
    "./epoch-cache": {
      getCachedEpochs: () =>
        cachedEpochs ? { closedEpochs: cachedEpochs, liveEpoch: null } : null,
      setCachedEpochs: () => {},
    },
    "./rebalancer-pools": {
      getPoolState: async () => ({
        tick: 0,
        price: 1,
        decimals0: 18,
        decimals1: 18,
        poolAddress: "0xPool",
        tickSpacing: 60,
      }),
    },
    "./bot-pnl-updater": {
      positionValueUsd: () => 500,
      fetchTokenPrices: async () => ({ price0: 1, price1: 1 }),
      actualGasCostUsd: async () => 0,
    },
    "./pool-scanner": {
      scanPoolHistory: async (_p, _e, opts) => {
        await opts.computeFromHistoricalPrices(CHAIN);
        return CHAIN;
      },
    },
    "./position-details-quick": {
      computeQuickDetails: async () => ({}),
      _currentPnl: (...args) => {
        pnlArgs.push(args);
        // No Wallet Residual, as `_currentPnl` answers for every position.
        return {
          value: 500,
          il: null,
          priceGainLoss: null,
          residualValueUsd: null,
          residualUsd0: null,
          residualUsd1: null,
          residualAmount0: null,
          residualAmount1: null,
        };
      },
      _applyPriceOverrides: (_prices, saved) => overridesFrom.push(saved),
    },
    "./position-details-compound": {
      _detectCurrentNftValues: async () => ({
        compoundUsd: 7.5,
        gasUsd: 1.25,
      }),
      savedNftCompoundedUsd: () => 0,
      // The wallet's coins the NFT's compounds took in, from the saved list.
      savedWalletCoinsPutIn: () => ({ amount0: 3, amount1: 4 }),
      // What Initial Deposit for This LP adds for those wallet coins.
      savedDepositAdded: async () => ({ usd: 6.5, fallback: true }),
    },
    "./resolve-position-symbols": { resolvePositionSymbols: async () => {} },
    /*- Any whole-chain NFT read is the thing this change removed. */
    "./nft-events-batch": {
      scanChainNftEvents: async (ids) => {
        walked.push([...ids]);
        throw new Error("the unmanaged path must not walk the chain");
      },
      emptyEvents: () => ({}),
      eventsFor: () => ({}),
      shareRead: (f) => f,
    },
  };
  const loadedBefore = new Set(Object.keys(require.cache));
  const origRequire = Module.prototype.require;
  Module.prototype.require = function (id) {
    /*- A module in src/server/ names a shared one `../lib/<name>`, one in
     *  src/lib/ `./<name>`: either way it gets the stand-in. */
    const name = id.replace(/^\.\.\/lib\//, "./");
    if (Object.prototype.hasOwnProperty.call(stubs, name)) return stubs[name];
    return origRequire.apply(this, arguments);
  };
  const file = require.resolve("../src/bot/position-details");
  delete require.cache[file];
  try {
    return {
      fn: require(file).computeLifetimeDetails,
      walked,
      overridesFrom,
      pnlArgs,
    };
  } finally {
    Module.prototype.require = origRequire;
    for (const k of Object.keys(require.cache))
      if (!loadedBefore.has(k)) delete require.cache[k];
  }
}

const run = (cachedEpochs) => {
  const { fn, walked, pnlArgs } = load(cachedEpochs);
  return fn(null, null, BODY, { global: {}, positions: {} }).then((r) => ({
    r,
    walked,
    pnlArgs,
  }));
};

describe("the unmanaged details response", () => {
  it("carries the Current-panel figures for a position with no epochs", async () => {
    /*-
     *  Keying the snapshot on the epoch count would leave a
     *  never-managed position without one, and the two Current rows
     *  would render as dashes with nothing in the log to say why.
     */
    const { r } = await run();
    assert.ok(r.pnlSnapshot, "a snapshot must be returned, epochs or not");
    assert.equal(r.pnlSnapshot.currentCompoundedUsd, 7.5);
    assert.equal(r.pnlSnapshot.currentGasUsd, 1.25);
    assert.equal(
      r.pnlSnapshot.currentDepositAddedUsd,
      6.5,
      "what Initial Deposit for This LP adds, as the bot reports it",
    );
    assert.equal(r.pnlSnapshot.currentDepositAddedFallback, true);
  });

  it("writes no Wallet Residual and no Fees Left Over, each as none, so no earlier figure stays", async () => {
    /*-
     *  An unmanaged position has no LP Position Accounting Ledger, so
     *  which of the wallet's coins are its own is not known. The snapshot
     *  replaces the position's state, so each figure is written as none
     *  rather than left out.
     */
    const { r } = await run();
    for (const k of [
      "residualValueUsd",
      "residualUsd0",
      "residualUsd1",
      "residualAmount0",
      "residualAmount1",
      "currentFeesLeftUsd",
    ]) {
      assert.ok(Object.hasOwn(r.pnlSnapshot, k), `${k} is written`);
      assert.equal(r.pnlSnapshot[k], null, `${k} is none`);
    }
  });

  it("returns the rebalance events the table renders", async () => {
    const { r } = await run();
    assert.equal(r.ok, true);
    assert.deepEqual(r.rebalanceEvents, CHAIN);
  });

  it("carries no lifetime figures", async () => {
    /*-
     *  They are shown only in the Lifetime panel, which an unmanaged
     *  position replaces with a placeholder. Returning them would mean
     *  the walk that produces them.
     */
    const { r } = await run();
    for (const k of ["ltNetPnl", "ltProfit", "ltCompounded", "dailyPnl"])
      assert.equal(r[k], undefined, `${k} must not be returned`);
    assert.equal(r.pnlSnapshot.lifetimeIL, undefined);
    assert.equal(r.pnlSnapshot.totalCompoundedUsd, undefined);
  });

  it("never walks the rebalance chain", async () => {
    /*-
     *  The point of the change. The stub throws if asked, so a
     *  reintroduced walk fails here rather than costing minutes per
     *  request in production.
     */
    const { walked } = await run();
    assert.deepEqual(walked, [], "no NFT event read may be made");
  });

  it("still names the pool's own scan as the source of the events", async () => {
    /*- The Transfer scan stays: it is what the Rebalance Events table
     *  is built from, and it is not the per-NFT walk. */
    const { r } = await run();
    assert.equal(r.rebalanceEvents.length, 2);
  });

  it("ships no Per-Day rows even when the pool's cache holds epochs", async () => {
    /*-
     *  The case that can fail. With no cached epochs the snapshot has no
     *  rows to leak and any implementation passes; the leak needs a pool
     *  that was managed at some point, whose epochs this position
     *  inherits through the pool-keyed cache.
     *
     *  `dashboard-history.js` reads `pnlSnapshot.dailyPnl` straight off
     *  the polled payload, so a row reaching this field is a row on
     *  screen — on a view that has no Per-Day table of its own.
     */
    const { r } = await run([{ ...CACHED_EPOCH }]);
    assert.ok(r.pnlSnapshot, "the Current panel still needs the snapshot");
    assert.equal(
      r.pnlSnapshot.dailyPnl,
      undefined,
      "Per-Day rows must not reach an unmanaged position",
    );
  });

  it("measures the Current IL/G against the coins compounds took from the wallet", async () => {
    /*-
     *  The bot saved its compound list while it managed the position, so
     *  the figure stays where the bot had it (src/bot/bot-pnl-il.js).
     */
    const { pnlArgs } = await run();
    assert.equal(pnlArgs.length, 1);
    assert.deepEqual(pnlArgs[0].at(-1), { amount0: 3, amount1: 4 });
  });

  it("keeps the Current panel's figures alongside that", async () => {
    /*-
     *  Withholding the rows must not cost the two rows this view does
     *  show. Dropping the whole snapshot would dash them.
     */
    const { r } = await run([{ ...CACHED_EPOCH }]);
    assert.equal(r.pnlSnapshot.currentCompoundedUsd, 7.5);
    assert.equal(r.pnlSnapshot.currentGasUsd, 1.25);
  });
});

describe("the route's own key shape is unchanged", () => {
  it("builds the composite key the sync writes against", () => {
    const { compositeKey } = require("../src/lib/bot-config-v2");
    const key = compositeKey(
      "pulsechain",
      WALLET,
      config.POSITION_MANAGER,
      BODY.tokenId,
    );
    assert.match(key, /^pulsechain-0x[0-9a-fA-F]{40}-0x[0-9a-fA-F]{40}-300$/);
  });
});

describe("the unmanaged details' price override", () => {
  it("is the one saved under the position's key, not one the request carries", async () => {
    /*-
     *  The dashboard sends no override: the server is its only home. The
     *  first phase read it there and this second phase read it from the
     *  request, so its figures (the position's value, Fees Compounded)
     *  went without it.
     */
    const { compositeKey } = require("../src/lib/bot-config-v2");
    const key = compositeKey(
      config.CHAIN_NAME,
      WALLET,
      config.POSITION_MANAGER,
      BODY.tokenId,
    );
    const saved = { priceOverride0: 1.5, priceOverrideForce: true };
    const { fn, overridesFrom } = load();
    await fn(
      null,
      null,
      { ...BODY, priceOverride0: 9.9 },
      {
        global: {},
        positions: { [key]: saved },
      },
    );
    assert.deepEqual(overridesFrom, [saved]);
  });
});

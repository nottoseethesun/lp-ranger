/**
 * @file test/bot-hodl-scan.test.js
 * @description Tests for the Lifetime scan helpers:
 *  1. `computeAndCacheHodl` attaches `hodl.poolAddress` BEFORE calling
 *     `setCachedLifetimeHodl`, so saved results always have it (without
 *     this, a restart would load results without one and price the
 *     additions at current prices — see bot-hodl-scan.js:_ensureHodlPoolAddress
 *     docstring), and hands the tally the saved results and the ledger's
 *     reader.
 *  2. `_ensureHodlPoolAddress` resolves a missing pool address from the
 *     factory and writes the updated results back to the epoch cache.
 *  3. `_ensureHodlPoolAddress` returns the cached value without touching
 *     the chain when one is already present.
 *  4. `priceAdditions` prices each addition at its own block and saves the
 *     priced list.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("module");

// ── Module-level require mocks for epoch-cache + rebalancer ─────────────

const _origRequire = Module.prototype.require;
let _cachedHodlWrites = [];
// The saved Lifetime results, read when the scan starts.
let _hodlReads = () => null;
let _poolStateImpl = () => ({ poolAddress: "0xPOOL" });
let _historicalImpl = async () => ({ price0: 0, price1: 0 });
let _blockTsImpl = async () => 0;

/**
 * Local ethers stub matching the `mockEthersLib()` pattern used by
 * bot-loop.test.js / bot.test.js / hodl-baseline.test.js. The project has no
 * shared helper for this and no npm package provides a purpose-built ethers v6
 * mock (ganache is referenced in CLAUDE.md but not installed).
 *
 * Why needed: `bot-hodl-scan.computeAndCacheHodl` calls
 * `new ethers.JsonRpcProvider(config.RPC_URL)`, and ethers v6's real
 * constructor kicks off a background health-check poller that keeps the
 * process alive — causing `node:test` to hang at suite end even after the
 * test assertions have all passed.
 */
function mockEthersLib() {
  function JsonRpcProvider() {}
  JsonRpcProvider.prototype.destroy = function () {};
  return {
    JsonRpcProvider,
    ZeroAddress: "0x0000000000000000000000000000000000000000",
  };
}
const _ETHERS_STUB = mockEthersLib();

function _installMocks() {
  Module.prototype.require = function (id) {
    if (id === "./epoch-cache") {
      return {
        getCachedLifetimeHodl: () => _hodlReads(),
        setCachedLifetimeHodl: (key, hodl) => {
          // Deep-clone so later mutations to `hodl` don't leak into the
          // assertion — we want to verify the state AT CACHE TIME.
          _cachedHodlWrites.push({
            key,
            hodl: JSON.parse(JSON.stringify(hodl)),
          });
        },
      };
    }
    if (id === "./rebalancer-pools") {
      return {
        getPoolState: async () => _poolStateImpl(),
      };
    }
    if (id === "ethers") return _ETHERS_STUB;
    /*- The historical price source, for the Re-scan Prices re-value.
     *  `hodl-baseline` reaches for the same module, and the stub is
     *  equally right there. */
    if (id === "./price-fetcher") {
      return {
        fetchHistoricalPriceGecko: (...args) => _historicalImpl(...args),
      };
    }
    /*- bot-hodl-scan now sources its provider via
     *  sendTx.getManagedReadProvider().  Return a stub for sendTx so
     *  the test doesn't need to drive a full send-transaction init. */
    if (id === "./send-transaction") {
      return {
        getManagedReadProvider: () => new _ETHERS_STUB.JsonRpcProvider(),
      };
    }
    // When a deposit's block was mined, for its historical price.
    if (id === "./block-time-cache") {
      return {
        getBlockTimestamp: (...args) => _blockTsImpl(...args),
        flushBlockTimeCache: () => {},
      };
    }
    return _origRequire.apply(this, arguments);
  };
  delete require.cache[require.resolve("../src/bot/bot-hodl-scan")];
}

function _restoreMocks() {
  Module.prototype.require = _origRequire;
  delete require.cache[require.resolve("../src/bot/bot-hodl-scan")];
}

// ── computeAndCacheHodl ordering ────────────────────────────────────────

describe("computeAndCacheHodl — poolAddress ordering", () => {
  let computeAndCacheHodl;

  beforeEach(() => {
    _cachedHodlWrites = [];
    _poolStateImpl = () => ({ poolAddress: "0xPOOL" });
    _installMocks();
    ({ computeAndCacheHodl } = require("../src/bot/bot-hodl-scan"));
  });

  afterEach(_restoreMocks);

  it("attaches hodl.poolAddress BEFORE writing to the epoch cache", async () => {
    const computeFn = async () => ({
      deposits: [{ raw0: "100", raw1: "200", block: 10, kind: "external" }],
    });
    await computeAndCacheHodl(
      computeFn,
      [], // allNftEvents
      [], // rebalanceEvents
      {
        token0: "0xA",
        token1: "0xB",
        fee: 3000,
        tokenId: 1,
      },
      { decimals0: 18, decimals1: 18 },
      "0xW",
      "epoch-key-1",
    );
    assert.strictEqual(_cachedHodlWrites.length, 1);
    assert.strictEqual(
      _cachedHodlWrites[0].hodl.poolAddress,
      "0xPOOL",
      "poolAddress must be in the hodl object at cache-write time",
    );
  });

  it("omits poolAddress when the pool state resolve fails", async () => {
    _poolStateImpl = () => {
      throw new Error("RPC timeout");
    };
    const computeFn = async () => ({ deposits: [] });
    await computeAndCacheHodl(
      computeFn,
      [],
      [],
      { token0: "0xA", token1: "0xB", fee: 500, tokenId: 2 },
      { decimals0: 18, decimals1: 18 },
      "0xW",
      "epoch-key-2",
    );
    assert.strictEqual(_cachedHodlWrites.length, 1);
    assert.strictEqual(_cachedHodlWrites[0].hodl.poolAddress, undefined);
  });
});

describe("computeAndCacheHodl — what the tally is handed", () => {
  /*-
   *  The tally asks the ledger nothing for a compound LP Ranger recorded,
   *  which paid from the wallet (src/bot/lifetime-hodl.js), so it is
   *  handed the compound list as saved when it runs: after this pass's
   *  rebuild of it, which keeps every compound the bot recorded. It takes
   *  each addition's payer from the position's LP Position Accounting
   *  Ledger, through the reader the Lifetime scan hands in, keeps the
   *  prices of the saved results, and is handed nothing to read the chain
   *  with.
   */
  let computeAndCacheHodl;

  beforeEach(() => {
    _cachedHodlWrites = [];
    _poolStateImpl = () => ({ poolAddress: "0xPOOL" });
    _installMocks();
    ({ computeAndCacheHodl } = require("../src/bot/bot-hodl-scan"));
  });

  afterEach(() => {
    _hodlReads = () => null;
    _restoreMocks();
  });

  it("is the compound list as saved when it runs, the ledger's reader, the saved results, and no provider", async () => {
    const saved = [{ txHash: "0xc", trigger: "auto" }];
    const results = { deposits: [{ kind: "external", usd: 3 }] };
    _hodlReads = () => results;
    const walletPaid = () => true;
    let handed;
    const computeFn = async (_events, o) => {
      handed = o;
      return { deposits: [] };
    };
    await computeAndCacheHodl(
      computeFn,
      [],
      [],
      { token0: "0xA", token1: "0xB", fee: 500, tokenId: 2 },
      {
        decimals0: 18,
        decimals1: 18,
        savedCompoundHistory: () => saved,
        walletPaid,
      },
      "0xW",
      "epoch-key-4",
    );
    assert.strictEqual(handed.compoundHistory, saved);
    assert.strictEqual(handed.walletPaid, walletPaid);
    assert.strictEqual(handed.cachedHodl, results);
    for (const key of ["provider", "ethersLib", "depositsIn"])
      assert.equal(Object.hasOwn(handed, key), false, key);
  });
});

// ── _ensureHodlPoolAddress pool-address resolution ─────────────────────────────────────

describe("_ensureHodlPoolAddress", () => {
  let _ensureHodlPoolAddress;

  beforeEach(() => {
    _cachedHodlWrites = [];
    _poolStateImpl = () => ({ poolAddress: "0xPOOL" });
    _installMocks();
    ({ _ensureHodlPoolAddress } = require("../src/bot/bot-hodl-scan"));
  });

  afterEach(_restoreMocks);

  it("returns the already-cached poolAddress without touching the chain", async () => {
    // Throwing would cause the test to fail if getPoolState is invoked.
    _poolStateImpl = () => {
      throw new Error("getPoolState should not be called");
    };
    const botState = {
      lifetimeHodlAmounts: { poolAddress: "0xCACHED", deposits: [] },
    };
    const result = await _ensureHodlPoolAddress(
      botState,
      { token0: "0xA", token1: "0xB", fee: 3000 },
      "epoch-key",
      {},
    );
    assert.strictEqual(result, "0xCACHED");
    assert.strictEqual(_cachedHodlWrites.length, 0);
  });

  it("resolves a missing poolAddress and persists it to the epoch cache", async () => {
    const botState = {
      lifetimeHodlAmounts: {
        deposits: [{ raw0: "1", raw1: "2", block: 1 }],
      },
    };
    const result = await _ensureHodlPoolAddress(
      botState,
      { token0: "0xA", token1: "0xB", fee: 3000 },
      "epoch-key-resolve",
      {},
    );
    assert.strictEqual(result, "0xPOOL");
    assert.strictEqual(botState.lifetimeHodlAmounts.poolAddress, "0xPOOL");
    assert.strictEqual(_cachedHodlWrites.length, 1);
    assert.strictEqual(_cachedHodlWrites[0].key, "epoch-key-resolve");
    assert.strictEqual(_cachedHodlWrites[0].hodl.poolAddress, "0xPOOL");
  });

  it("returns '' when getPoolState fails, without writing to the cache", async () => {
    _poolStateImpl = () => {
      throw new Error("RPC unreachable");
    };
    const botState = {
      lifetimeHodlAmounts: { deposits: [] },
    };
    const result = await _ensureHodlPoolAddress(
      botState,
      { token0: "0xA", token1: "0xB", fee: 3000 },
      "epoch-key-fail",
      {},
    );
    assert.strictEqual(result, "");
    assert.strictEqual(_cachedHodlWrites.length, 0);
    assert.strictEqual(botState.lifetimeHodlAmounts.poolAddress, undefined);
  });

  it("skips the cache write when no epochKey is provided", async () => {
    const botState = { lifetimeHodlAmounts: { deposits: [] } };
    const result = await _ensureHodlPoolAddress(
      botState,
      { token0: "0xA", token1: "0xB", fee: 3000 },
      null,
      {},
    );
    assert.strictEqual(result, "0xPOOL");
    assert.strictEqual(botState.lifetimeHodlAmounts.poolAddress, "0xPOOL");
    assert.strictEqual(_cachedHodlWrites.length, 0);
  });
});

// ── revalueHodlBaseline (Re-scan Prices) ────────────────────────────────

describe("revalueHodlBaseline", () => {
  let revalueHodlBaseline;
  let patches;

  const POSITION = { token0: "0xA", token1: "0xB", fee: 3000, tokenId: 7 };
  /** A saved baseline: 10 of token0 and 20 of token1, valued at $100. */
  const saved = () => ({
    entryValue: 100,
    hodlAmount0: 10,
    hodlAmount1: 20,
    token0UsdPrice: 6,
    token1UsdPrice: 2,
    mintDate: "2026-03-15",
    mintTimestamp: 1_773_000_000,
    mintGasWei: "42",
  });
  const stateWith = (baseline) => ({
    hodlBaseline: baseline,
    lifetimeHodlAmounts: { poolAddress: "0xPOOL", deposits: [] },
  });

  beforeEach(() => {
    patches = [];
    _cachedHodlWrites = [];
    _poolStateImpl = () => ({ poolAddress: "0xPOOL" });
    _historicalImpl = async () => ({ price0: 2, price1: 3 });
    _installMocks();
    ({ revalueHodlBaseline } = require("../src/bot/bot-hodl-scan"));
  });

  afterEach(_restoreMocks);

  const run = (botState, mintBlock) =>
    revalueHodlBaseline(
      botState,
      (p) => patches.push(p),
      POSITION,
      mintBlock,
      "epoch-key",
    );

  it("re-prices the mint amounts, which it keeps as the chain recorded them", async () => {
    const botState = stateWith(saved());
    await run(botState, 123);
    const base = botState.hodlBaseline;
    assert.strictEqual(base.entryValue, 10 * 2 + 20 * 3);
    assert.strictEqual(base.hodlAmount0, 10, "amounts are not re-derived");
    assert.strictEqual(base.hodlAmount1, 20);
    assert.strictEqual(base.mintDate, "2026-03-15");
    assert.strictEqual(base.mintGasWei, "42");
    assert.strictEqual(patches.length, 1, "the dashboard is told once");
  });

  it("reads past the cached price, at the block of this NFT's mint", async () => {
    let seen = null;
    _historicalImpl = async (_pool, ts, opts) => {
      seen = { ts, opts };
      return { price0: 1, price1: 1 };
    };
    await run(stateWith(saved()), 123);
    assert.strictEqual(seen.ts, 1_773_000_000, "priced at the mint");
    assert.strictEqual(seen.opts.blockNumber, 123);
    assert.strictEqual(
      seen.opts.refresh,
      true,
      "a cached bad price is what this action exists to replace",
    );
  });

  it("keeps the saved figure when no price comes back", async () => {
    _historicalImpl = async () => ({ price0: 0, price1: 0 });
    const botState = stateWith(saved());
    await run(botState, 123);
    assert.strictEqual(botState.hodlBaseline.entryValue, 100, "left alone");
    assert.strictEqual(patches.length, 0);
  });

  it("does nothing when there is no saved baseline", async () => {
    const botState = stateWith(null);
    await run(botState, 123);
    assert.strictEqual(botState.hodlBaseline, null);
    assert.strictEqual(patches.length, 0);
  });

  it("leaves a baseline that carries no mint amounts", async () => {
    /*- Amounts come from the mint event, so a baseline without them is
     *  one no scan wrote. Multiplying by a price would publish NaN into
     *  the Lifetime panel and into the value the IL Guard measures
     *  against. */
    const baseline = { ...saved(), hodlAmount0: undefined };
    const botState = stateWith(baseline);
    await run(botState, 123);
    assert.strictEqual(botState.hodlBaseline.entryValue, 100, "untouched");
    assert.strictEqual(patches.length, 0);
  });
});

describe("priceAdditions", () => {
  /*-
   *  An addition is priced at its own block's candle. Without the block's
   *  time there is no such candle: asking for today's instead would cache
   *  today's price under the block's key, which never expires, and value
   *  the addition at it unflagged.
   */
  let priceAdditions;
  let asked;
  let updates;

  const botState = () => ({
    lifetimeHodlAmounts: {
      poolAddress: "0xPOOL",
      deposits: [
        {
          raw0: "1000000000000000000",
          raw1: "0",
          block: 555,
          kind: "external",
          txHash: "0xadd",
        },
      ],
    },
  });
  // No token addresses, so a missing price is not looked up at today's rate.
  const POSITION = { fee: 3000, tokenId: 7 };
  const OPTS = { decimals0: 18, decimals1: 18 };

  beforeEach(() => {
    asked = [];
    updates = [];
    _cachedHodlWrites = [];
    _historicalImpl = async (pool, ts, opts) => {
      asked.push({ pool, ts, block: opts.blockNumber });
      return { price0: 2, price1: 3 };
    };
    _installMocks();
    ({ priceAdditions } = require("../src/bot/bot-hodl-scan"));
  });

  afterEach(() => {
    _blockTsImpl = async () => 0;
    _historicalImpl = async () => ({ price0: 0, price1: 0 });
    _restoreMocks();
  });

  it("asks for no historical price when the block's time cannot be read", async () => {
    _blockTsImpl = async () => 0;
    const state = botState();
    await priceAdditions(state, (p) => updates.push(p), POSITION, OPTS, "k");
    assert.deepStrictEqual(asked, []);
    assert.equal(state.lifetimeHodlAmounts.deposits[0].usd, undefined);
  });

  it("prices each addition at its own block, and saves the list priced, in the epoch cache and the state", async () => {
    _blockTsImpl = async () => 1_700_000_000;
    const state = botState();
    await priceAdditions(state, (p) => updates.push(p), POSITION, OPTS, "k");
    assert.deepStrictEqual(asked, [
      { pool: "0xPOOL", ts: 1_700_000_000, block: 555 },
    ]);
    assert.equal(state.lifetimeHodlAmounts.deposits[0].usd, 2);
    assert.equal(_cachedHodlWrites.at(-1).hodl.deposits[0].usd, 2);
    assert.deepStrictEqual(updates, [
      { lifetimeHodlAmounts: state.lifetimeHodlAmounts },
    ]);
    assert.equal(
      Object.hasOwn(state, "totalLifetimeDepositUsd"),
      false,
      "no total of its own",
    );
  });

  it("does nothing while the results hold no addition", async () => {
    const state = { lifetimeHodlAmounts: { deposits: [] } };
    await priceAdditions(state, (p) => updates.push(p), POSITION, OPTS, "k");
    assert.deepStrictEqual(updates, []);
    assert.deepStrictEqual(_cachedHodlWrites, []);
  });
});

/**
 * @file test/liquidity-pair-details.test.js
 * @description Tests for the per-scope "liquidity pair details" disk cache.
 *   Covers: scope-keyed lookup, idempotent fetch+persist, atomic write,
 *   reload from disk, env-var path isolation, missing-arg short-circuits,
 *   and graceful degradation when the historical price fetch throws.
 */

"use strict";

const path = require("path");
const fs = require("fs");

// CRITICAL: redirect cache path BEFORE requiring the module, so tests cannot
// clobber the production file regardless of how they are invoked.
process.env.LIQUIDITY_PAIR_DETAILS_CACHE_PATH = path.join(
  process.cwd(),
  "tmp",
  `test-liquidity-pair-details-${process.pid}.json`,
);

// Stub out the historical-price fetcher BEFORE requiring the module under
// test, so the production fetcher (network + cache writes) never runs.
const Module = require("module");
const _origResolve = Module._resolve_filename || Module._resolveFilename;
let _stubPrice0 = 0;
let _stubPrice1 = 0;
let _stubThrows = false;
let _stubPriceCalls = 0;
const _origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === "./price-fetcher" || request.endsWith("/price-fetcher")) {
    return {
      fetchHistoricalPriceGecko: async () => {
        _stubPriceCalls++;
        if (_stubThrows) throw new Error("stubbed price failure");
        return { price0: _stubPrice0, price1: _stubPrice1 };
      },
    };
  }
  return _origLoad.call(this, request, parent, ...rest);
};

const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");

const {
  ensureInitialResidualData,
  loadInitialResidualData,
  readBalanceAt,
  readBalanceUnitsAt,
  _resetForTest,
  _CACHE_PATH,
} = require("../src/bot/liquidity-pair-details");
const { liquidityPairScopeKey } = require("../src/lib/cache-store");

/** Mock ethers module used to inject deterministic balance reads. */
function _makeEthersStub({ rawBal0, rawBal1, decimals0, decimals1 }) {
  let _idx = 0;
  const balances = [rawBal0, rawBal1];
  const decimals = [decimals0, decimals1];
  return {
    Contract: class {
      constructor() {
        this._i = _idx++;
      }
      async balanceOf(_owner, _opts) {
        return balances[this._i];
      }
      async decimals() {
        return decimals[this._i];
      }
    },
    formatUnits: (raw, dec) => {
      const s = String(raw);
      if (dec === 0) return s;
      const padded = s.padStart(dec + 1, "0");
      const intPart = padded.slice(0, -dec) || "0";
      const fracPart = padded.slice(-dec).replace(/0+$/, "");
      return fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
    },
  };
}

function _baseArgs(overrides = {}) {
  return {
    chain: "pulsechain",
    factory: "0xCC05bf00000000000000000000000000000000aB",
    wallet: "0x4e448400000000000000000000000000000000Cd",
    token0: "0x95B30398aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    token1: "0xA1077A29bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    fee: 2500,
    firstMintBlock: 12345,
    firstMintTimestamp: 1700000000,
    poolAddress: "0xE8FdBb02cdfbDb43807E33190Ebcea809316f2B9",
    provider: {},
    ethersLib: _makeEthersStub({
      rawBal0: 1000000000n,
      rawBal1: 2000000000000000000n,
      decimals0: 6,
      decimals1: 18,
    }),
    ...overrides,
  };
}

describe("liquidity-pair-details cache", () => {
  beforeEach(() => {
    _resetForTest();
    _stubPrice0 = 0;
    _stubPrice1 = 0;
    _stubThrows = false;
    _stubPriceCalls = 0;
    try {
      fs.unlinkSync(_CACHE_PATH);
    } catch {
      /* ignore */
    }
  });

  after(() => {
    try {
      fs.unlinkSync(_CACHE_PATH);
    } catch {
      /* ignore */
    }
    Module._load = _origLoad;
  });

  it("uses an isolated env-var cache path so it cannot clobber production", () => {
    assert.match(_CACHE_PATH, /test-liquidity-pair-details-\d+\.json$/);
  });

  it("loadInitialResidualData returns null for an unknown scope", () => {
    assert.equal(loadInitialResidualData("missing-scope-key"), null);
  });

  it("ensureInitialResidualData populates the cache on first call", async () => {
    _stubPrice0 = 0.5;
    _stubPrice1 = 1500;
    const args = _baseArgs();
    const data = await ensureInitialResidualData(args);
    assert.ok(data, "should return data");
    assert.equal(data.token0Amount, 1000); // 1e9 / 1e6
    assert.equal(data.token0Price, 0.5);
    assert.equal(data.token1Amount, 2); // 2e18 / 1e18
    assert.equal(data.token1Price, 1500);
    assert.equal(
      data.date,
      new Date(args.firstMintTimestamp * 1000).toISOString(),
    );
    // Persisted under the canonical scope key.
    const scope = liquidityPairScopeKey({
      blockchain: args.chain,
      factory: args.factory,
      wallet: args.wallet,
      token0: args.token0,
      token1: args.token1,
      fee: args.fee,
    });
    const onDisk = JSON.parse(fs.readFileSync(_CACHE_PATH, "utf8"));
    assert.deepEqual(onDisk[scope].initialResidualData, data);
  });

  it("is idempotent: a second call short-circuits and does not re-fetch", async () => {
    _stubPrice0 = 0.5;
    _stubPrice1 = 1500;
    await ensureInitialResidualData(_baseArgs());
    assert.equal(_stubPriceCalls, 1);
    // Second call should hit the cache; price fetch must not run again.
    await ensureInitialResidualData(_baseArgs());
    assert.equal(_stubPriceCalls, 1);
  });

  it("re-reads and overwrites when asked, which is the only way back", async () => {
    /*- Why a way back has to exist. This figure is stored once and
     *  returned ever after — right, because the leftover and the day it
     *  was left on never change — but the price it was valued at can come
     *  back wrong, or missing, which is stored as zero. The subtraction
     *  that keeps the first deposit's leftover out of lifetime profit is
     *  built on that price, so a bad one is permanent without this.
     *
     *  `refresh` is what Reload Position and Re-scan Prices set. The first
     *  call here stands in for a failed lookup. */
    _stubPrice0 = 0;
    _stubPrice1 = 0;
    const first = await ensureInitialResidualData(_baseArgs());
    assert.equal(first.token0Price, 0, "a failed lookup is stored as zero");
    assert.equal(_stubPriceCalls, 1);

    _stubPrice0 = 0.5;
    _stubPrice1 = 1500;
    const second = await ensureInitialResidualData(
      _baseArgs({ refresh: true }),
    );
    assert.equal(_stubPriceCalls, 2, "the price must actually be asked again");
    assert.equal(second.token0Price, 0.5, "and the new figure is returned");

    /*- Overwritten on disk, not merely returned: the next scan without a
     *  refresh has to see the repaired figure. */
    const scope = liquidityPairScopeKey({
      blockchain: "pulsechain",
      factory: _baseArgs().factory,
      wallet: _baseArgs().wallet,
      token0: _baseArgs().token0,
      token1: _baseArgs().token1,
      fee: _baseArgs().fee,
    });
    assert.equal(loadInitialResidualData(scope).token0Price, 0.5);
  });

  it("asks the price source to read past its own cache on a refresh", async () => {
    /*- Clearing the entry alone would not be enough. A historical price is
     *  cached with no expiry, so a re-read would be served the same wrong
     *  number — the figure would be "reloaded" and unchanged. The refresh
     *  has to reach the price lookup too. */
    let observed = null;
    const _origLoadInner = Module._load;
    Module._load = function (request, parent, ...rest) {
      if (request === "./price-fetcher" || request.endsWith("/price-fetcher")) {
        return {
          fetchHistoricalPriceGecko: async (_pool, _ts, opts) => {
            observed = opts;
            return { price0: 1, price1: 2 };
          },
        };
      }
      return _origLoadInner.call(this, request, parent, ...rest);
    };
    try {
      _resetForTest();
      delete require.cache[
        require.resolve("../src/bot/liquidity-pair-details")
      ];
      const fresh = require("../src/bot/liquidity-pair-details");
      await fresh.ensureInitialResidualData(_baseArgs({ refresh: true }));
      assert.equal(
        observed.refresh,
        true,
        "a refresh must reach the historical price lookup",
      );
    } finally {
      Module._load = _origLoadInner;
      delete require.cache[
        require.resolve("../src/bot/liquidity-pair-details")
      ];
    }
  });

  it("survives an in-memory reset by reloading from disk", async () => {
    _stubPrice0 = 0.5;
    _stubPrice1 = 1500;
    await ensureInitialResidualData(_baseArgs());
    _resetForTest();
    const scope = liquidityPairScopeKey({
      blockchain: "pulsechain",
      factory: _baseArgs().factory,
      wallet: _baseArgs().wallet,
      token0: _baseArgs().token0,
      token1: _baseArgs().token1,
      fee: 2500,
    });
    const reloaded = loadInitialResidualData(scope);
    assert.ok(reloaded);
    assert.equal(reloaded.token0Amount, 1000);
  });

  it("returns null when required args are missing", async () => {
    const r1 = await ensureInitialResidualData(
      _baseArgs({ firstMintBlock: 0 }),
    );
    assert.equal(r1, null);
    const r2 = await ensureInitialResidualData(
      _baseArgs({ poolAddress: null }),
    );
    assert.equal(r2, null);
    const r3 = await ensureInitialResidualData(_baseArgs({ provider: null }));
    assert.equal(r3, null);
  });

  it("reads balances at firstMintBlock end-of-block (post-mint state)", async () => {
    let observedBlockTag = null;
    const ethersLib = {
      Contract: class {
        async balanceOf(_owner, opts) {
          observedBlockTag = opts && opts.blockTag;
          return 1n;
        }
        async decimals() {
          return 18;
        }
      },
      formatUnits: (raw, _dec) => String(raw),
    };
    _stubPrice0 = 1;
    _stubPrice1 = 1;
    await ensureInitialResidualData(
      _baseArgs({ ethersLib, firstMintBlock: 9999 }),
    );
    assert.equal(observedBlockTag, 9999);
  });

  it("still persists with zero prices when historical price fetch throws", async () => {
    _stubThrows = true;
    const data = await ensureInitialResidualData(_baseArgs());
    assert.ok(data);
    assert.equal(data.token0Price, 0);
    assert.equal(data.token1Price, 0);
    assert.equal(data.token0Amount, 1000);
  });
});

describe("readBalanceAt", () => {
  /** A token contract that counts how often it is asked its decimals. */
  function countingEthers() {
    const asked = { decimals: 0, blockTags: [] };
    return {
      asked,
      Contract: class {
        async balanceOf(_owner, opts) {
          asked.blockTags.push(opts.blockTag);
          return 2500000n;
        }
        async decimals() {
          asked.decimals++;
          return 6;
        }
      },
      formatUnits: _makeEthersStub({}).formatUnits,
    };
  }
  const args = (ethersLib, more = {}) => ({
    tokenAddress: "0x95B30398aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    wallet: "0x4e448400000000000000000000000000000000Cd",
    blockTag: 777,
    provider: {},
    ethersLib,
    ...more,
  });

  it("reads the balance at the end of the block, in whole coins", async () => {
    const ethersLib = countingEthers();
    assert.equal(await readBalanceAt(args(ethersLib)), 2.5);
    assert.deepEqual(ethersLib.asked, { decimals: 1, blockTags: [777] });
  });

  it("does not ask the token its decimals when the caller knows them", async () => {
    const ethersLib = countingEthers();
    assert.equal(await readBalanceAt(args(ethersLib, { decimals: 3 })), 2500);
    assert.equal(ethersLib.asked.decimals, 0);
  });

  it("gives the same balance in the token's smallest unit, asking no decimals", async () => {
    const ethersLib = countingEthers();
    assert.equal(await readBalanceUnitsAt(args(ethersLib)), 2500000n);
    assert.deepEqual(ethersLib.asked, { decimals: 0, blockTags: [777] });
  });

  it("asks the token named about the wallet named, through the provider given", async () => {
    /*-
     *  A ledger of two tokens and two wallets: the right answer comes
     *  only from the right token's contract, asked about the right owner.
     */
    const TOKEN = "0x95B30398aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const OTHER_TOKEN = "0x" + "77".repeat(20);
    const OWNER = "0x4e448400000000000000000000000000000000Cd";
    const held = {
      [TOKEN]: { [OWNER]: 2500000n, other: 9n },
      [OTHER_TOKEN]: { [OWNER]: 31n },
    };
    const provider = { name: "the read provider" };
    const built = [];
    const ethersLib = {
      Contract: class {
        constructor(address, _abi, prov) {
          built.push({ address, prov });
          this.address = address;
        }
        async balanceOf(owner) {
          return held[this.address][owner];
        }
      },
    };
    const read = (tokenAddress) =>
      readBalanceUnitsAt({
        tokenAddress,
        wallet: OWNER,
        blockTag: 777,
        provider,
        ethersLib,
      });
    assert.equal(await read(TOKEN), 2500000n);
    assert.equal(await read(OTHER_TOKEN), 31n);
    assert.deepEqual(built, [
      { address: TOKEN, prov: provider },
      { address: OTHER_TOKEN, prov: provider },
    ]);
  });
});

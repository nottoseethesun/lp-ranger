"use strict";

/**
 * @file test/event-scanner-first-arrival.test.js
 * @description The block a pool's oldest NFT came to the wallet
 *   (`firstArrivalBlock`), which the event scanner keeps with the pool's
 *   cached history beside its first mint (`resolveFirstMintWithForeign`,
 *   src/bot/event-scanner-mint-lookup.js, through `scanRebalanceHistory`,
 *   src/bot/event-scanner.js, and `loadCache`,
 *   src/bot/event-scanner-cache.js): its mint's block for an NFT minted to
 *   the wallet, the block it arrived for one minted in another wallet and
 *   sent in, whose mint stays the first mint. A position's LP Position
 *   Accounting Ledger starts there
 *   (test/lp-position-accounting-ledger-positions.test.js).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  WALLET,
  POS_MGR,
  ZERO,
  BASE_TS,
  mkProvider,
  mkEvent,
  mkCache,
  scanOpts,
  rangeRecordingEthers,
} = require("./helpers/event-scanner-fixtures");
const {
  resolveFirstMintWithForeign,
} = require("../src/bot/event-scanner-mint-lookup");
const { scanRebalanceHistory } = require("../src/bot/event-scanner");

/** The wallet NFT 7 was minted in, at block 100, before it was sent in. */
const OTHER = "0x9999999999999999999999999999999999999999";

/** The key of the one entry the cache holds, with no pool named. */
const CACHE_KEY = `rebalance:${WALLET.toLowerCase()}:${POS_MGR.toLowerCase()}`;

/** NFT 7's mint, in the other wallet, at block 100. */
const MINT = mkEvent(ZERO, OTHER, "7", 100, "0xmint");

/** NFT 7 sent from the other wallet into this one, at block 900. */
const ARRIVAL = mkEvent(OTHER, WALLET.toLowerCase(), "7", 900, "0xarrival");

/**
 * An ethers stand-in whose position manager serves the wallet's incoming
 * transfers, no outgoing one, and, to the lookup of an NFT's mint (a
 * Transfer from the zero address), the mints given.
 */
function chainEthers(incoming, mints) {
  return {
    Contract: class {
      constructor() {
        this.filters = {
          Transfer: (from, to, tokenId) => ({ from, to, tokenId }),
        };
        this.queryFilter = async (filter) => {
          if (filter.from === ZERO)
            return mints.filter(
              (m) => m.args[2].toString() === String(filter.tokenId),
            );
          return filter.from === null ? incoming : [];
        };
      }
    },
  };
}

/** A transfer into the wallet as the scanner describes one. */
const into = (tokenId, from, blockNumber) => ({
  direction: "in",
  tokenId,
  from,
  blockNumber,
  timestamp: BASE_TS + blockNumber,
});

/** The lookup over these transfers, with this cache and these mints. */
const lookUp = (transfers, cached = {}, mints = [MINT]) =>
  resolveFirstMintWithForeign(
    mkProvider(5000),
    chainEthers([], mints),
    POS_MGR,
    cached,
    transfers,
    { factoryAddress: null, poolAddress: null },
  );

describe("the block a pool's oldest NFT came to the wallet", () => {
  it("is its mint's block for an NFT minted to the wallet", async () => {
    const r = await lookUp([into("5", ZERO, 300)]);
    assert.equal(r.firstMintTokenId, "5");
    assert.equal(r.firstMintBlockNumber, 300);
    assert.equal(r.firstArrivalBlock, 300);
  });

  it("is the block it arrived for an NFT sent in from another wallet, whose mint stays the first mint", async () => {
    const r = await lookUp([into("7", OTHER.toLowerCase(), 900)]);
    assert.equal(r.firstMintTokenId, "7");
    assert.equal(r.firstMintBlockNumber, 100);
    assert.equal(r.firstMintTimestamp, BASE_TS + 100);
    assert.equal(r.firstArrivalBlock, 900);
  });

  it("is the block it arrived, as is the first mint, when the mint is not found", async () => {
    const r = await lookUp([into("7", OTHER.toLowerCase(), 900)], {}, []);
    assert.equal(r.firstMintBlockNumber, 900);
    assert.equal(r.firstArrivalBlock, 900);
  });

  it("stays as cached when the window brings no NFT in, or only one minted later", async () => {
    const cached = {
      firstMintTimestamp: BASE_TS + 100,
      firstMintBlockNumber: 100,
      firstMintTokenId: "7",
      firstArrivalBlock: 900,
    };
    assert.deepEqual(await lookUp([], cached), cached);
    assert.deepEqual(await lookUp([into("8", ZERO, 1200)], cached), cached);
  });

  it("is none when nothing is known, or when the cache records none", async () => {
    assert.equal((await lookUp([])).firstArrivalBlock, null);
    const cached = {
      firstMintTimestamp: BASE_TS + 100,
      firstMintBlockNumber: 100,
      firstMintTokenId: "7",
    };
    assert.equal((await lookUp([], cached)).firstArrivalBlock, null);
  });
});

describe("the arrival kept with a pool's cached history", () => {
  it("is saved by the scan that reads the NFT come in, beside its mint", async () => {
    const cache = mkCache();
    const events = await scanRebalanceHistory(
      mkProvider(5000),
      chainEthers([ARRIVAL], [MINT]),
      scanOpts({ cache }),
    );
    const saved = cache._store.get(CACHE_KEY);
    assert.equal(saved.firstMintTokenId, "7");
    assert.equal(saved.firstMintBlockNumber, 100);
    assert.equal(saved.firstArrivalBlock, 900);
    assert.equal(events.firstArrivalBlock, 900);
  });

  it("survives a scan that finds nothing new, and comes back with the history", async () => {
    const cache = mkCache();
    cache._store.set(CACHE_KEY, {
      events: [
        {
          index: 1,
          timestamp: BASE_TS + 2000,
          oldTokenId: "7",
          newTokenId: "8",
          txHash: "0x222",
          blockNumber: 2000,
        },
      ],
      lastBlock: 4000,
      firstMintTimestamp: BASE_TS + 100,
      firstMintBlockNumber: 100,
      firstMintTokenId: "7",
      firstArrivalBlock: 900,
      mintSchemaVersion: 2,
    });
    const events = await scanRebalanceHistory(
      mkProvider(5000),
      rangeRecordingEthers([]),
      scanOpts({ cache }),
    );
    const saved = cache._store.get(CACHE_KEY);
    assert.equal(saved.lastBlock, 5000, "the scan read on");
    assert.equal(saved.firstArrivalBlock, 900);
    assert.equal(events.firstArrivalBlock, 900);
  });
});

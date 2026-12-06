"use strict";

/**
 * @file test/event-scanner-cache.test.js
 * @description A pool's cached rebalance history, as the event scanner
 *   loads it (`loadCache`, src/bot/event-scanner-cache.js, through
 *   `scanRebalanceHistory`, src/bot/event-scanner.js): a scan reads on from
 *   the block after the cache's last one, hands the cached records back
 *   when no block is new, and marks only a rebalance new to the cache as
 *   waiting for its Activity Log figures. A cache without
 *   `mintSchemaVersion: 2`, or one holding a rebalance record with no
 *   block, is read again from the start. The pool's address is kept with
 *   the history, where the LP Position Accounting Ledgers' build reads it
 *   for a position whose pass it is not.
 */

const { describe, it } = require("node:test");
const assert = require("assert");

const {
  WALLET,
  POS_MGR,
  BASE_TS,
  mkProvider,
  mkEthers,
  rangeRecordingEthers,
  mkCache,
  scanOpts,
  wOut,
  wIn,
} = require("./helpers/event-scanner-fixtures");
const { scanRebalanceHistory } = require("../src/bot/event-scanner");

/** The key of the one entry the cache holds, with no pool named. */
const CACHE_KEY = `rebalance:${WALLET.toLowerCase()}:${POS_MGR.toLowerCase()}`;

/** The pool's address, as a scan is given it. */
const POOL = "0x3333333333333333333333333333333333333333";

/** A cached rebalance record. */
const record = (index, oldTokenId, newTokenId, txHash, blockNumber) => ({
  index,
  timestamp: BASE_TS + index * 100,
  oldTokenId,
  newTokenId,
  txHash,
  blockNumber,
});

describe("a pool's cached rebalance history", () => {
  it("is read on from the block after the cache's last one", async () => {
    const ranges = [];
    const cache = mkCache();
    cache._store.set(CACHE_KEY, {
      events: [record(1, "1", "2", "0x111", 100)],
      lastBlock: 4000,
      /*- Stamp the current mint-schema version so `loadCache` treats
       *  this fixture as an already-migrated entry.  Without the marker
       *  the entry would be dropped and the incremental-scan assertion
       *  below would fail — the migration IS the entry point for the
       *  test's setup, not the code under test. */
      mintSchemaVersion: 2,
    });
    const r = await scanRebalanceHistory(
      mkProvider(5000, BASE_TS),
      rangeRecordingEthers(ranges),
      scanOpts({ cache }),
    );
    assert.ok(ranges[0] >= 4001, `Expected ≥4001, got ${ranges[0]}`);
    assert.ok(r.some((e) => e.txHash === "0x111"));
  });

  it("is handed back as it is when no block is new", async () => {
    const cache = mkCache();
    cache._store.set(CACHE_KEY, {
      events: [record(1, "10", "11", "0xaaa", 100)],
      lastBlock: 4000,
      mintSchemaVersion: 2,
    });
    const r = await scanRebalanceHistory(
      mkProvider(4000, BASE_TS),
      mkEthers(),
      scanOpts({ cache }),
    );
    assert.strictEqual(r.length, 1);
    assert.strictEqual(r[0].txHash, "0xaaa");
  });

  it("marks a rebalance new to the cache as waiting for its Activity Log figures", async () => {
    /*-
     *  The scan pass works the figures out once it has the deposits. A
     *  rebalance the cache already held keeps its record as it was.
     */
    const cache = mkCache();
    cache._store.set(CACHE_KEY, {
      events: [record(1, "1", "2", "0x111", 100)],
      lastBlock: 4000,
      mintSchemaVersion: 2,
    });
    const r = await scanRebalanceHistory(
      mkProvider(5000, BASE_TS),
      mkEthers([wIn("3", 4105, "0x222")], [wOut("2", 4100, "0xout")]),
      scanOpts({ cache }),
    );
    const byTx = new Map(r.map((e) => [e.txHash, e]));
    assert.strictEqual(byTx.get("0x222").figuresDue, true);
    assert.strictEqual("figuresDue" in byTx.get("0x111"), false);
  });

  it("is read again from the start when it has no mintSchemaVersion 2", async () => {
    /*- `loadCache` must drop entries without `mintSchemaVersion: 2`,
     *  whose first-mint fields can make a year-old NFT read as days old,
     *  so the fresh scan runs `resolveFirstMintWithForeign` on the full
     *  transfer history. */
    const ranges = [];
    const cache = mkCache();
    cache._store.set(CACHE_KEY, {
      events: [record(1, "1", "2", "0x111", 100)],
      lastBlock: 4000,
    });
    await scanRebalanceHistory(
      mkProvider(5000, BASE_TS),
      rangeRecordingEthers(ranges),
      scanOpts({ cache }),
    );
    /*- `scanFrom` falls back to the `fromBlock` passed into `loadCache`,
     *  not `cached.lastBlock + 1`, so the range starts well before 4001. */
    assert.ok(
      ranges.length > 0 && ranges[0] < 4001,
      `expected full re-scan (range < 4001), got ${ranges[0]}`,
    );
  });

  it("is read again from the start when it holds a rebalance with no block", async () => {
    /*-
     *  A record with no block cannot place its mint: the check that the
     *  position's ledger is built past its last move would pass that
     *  rebalance by, and the Rebalance entry's figures would wait for a
     *  block never named. Block 0 means the same.
     */
    for (const blockNumber of [undefined, 0]) {
      const ranges = [];
      const cache = mkCache();
      cache._store.set(CACHE_KEY, {
        events: [
          record(1, "1", "2", "0x111", 100),
          record(2, "2", "3", "0x222", blockNumber),
        ],
        lastBlock: 4000,
        mintSchemaVersion: 2,
      });
      await scanRebalanceHistory(
        mkProvider(5000, BASE_TS),
        rangeRecordingEthers(ranges),
        scanOpts({ cache }),
      );
      assert.ok(
        ranges.length > 0 && ranges[0] < 4001,
        `block ${blockNumber}: expected the history read again (range < 4001), got ${ranges[0]}`,
      );
    }
  });
});

describe("the pool's address kept with its history", () => {
  /** A cache holding one rebalance, read to block 4000. */
  const cacheWith = (extra = {}) => {
    const cache = mkCache();
    cache._store.set(CACHE_KEY, {
      events: [record(1, "1", "2", "0x111", 100)],
      lastBlock: 4000,
      mintSchemaVersion: 2,
      ...extra,
    });
    return cache;
  };

  it("is the address the scan was given", async () => {
    const cache = cacheWith();
    await scanRebalanceHistory(
      mkProvider(5000, BASE_TS),
      mkEthers([wIn("3", 4105, "0x222")], [wOut("2", 4100, "0xout")]),
      scanOpts({ cache, poolAddress: POOL }),
    );
    assert.strictEqual(cache._store.get(CACHE_KEY).poolAddress, POOL);
  });

  it("stays as cached when a scan is given none, whether it finds a new transfer or not", async () => {
    const found = cacheWith({ poolAddress: POOL });
    await scanRebalanceHistory(
      mkProvider(5000, BASE_TS),
      mkEthers([wIn("3", 4105, "0x222")], [wOut("2", 4100, "0xout")]),
      scanOpts({ cache: found }),
    );
    assert.strictEqual(found._store.get(CACHE_KEY).poolAddress, POOL);
    assert.strictEqual(found._store.get(CACHE_KEY).events.length, 2);

    const none = cacheWith({ poolAddress: POOL });
    await scanRebalanceHistory(
      mkProvider(5000, BASE_TS),
      rangeRecordingEthers([]),
      scanOpts({ cache: none }),
    );
    assert.strictEqual(none._store.get(CACHE_KEY).poolAddress, POOL);
    assert.strictEqual(none._store.get(CACHE_KEY).lastBlock, 5000);
  });
});

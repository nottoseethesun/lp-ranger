"use strict";

/**
 * @file test/event-scanner-later-mint.test.js
 * @description A mint that a later scan meets alone is paired with the
 *   last NFT the cache already holds.
 *
 *   The scanner reads consecutive mints as successive rebalances. A scan
 *   that continues from a cache reads only the blocks it has not read,
 *   so the mint before the first one it meets is not among its
 *   transfers. It paired that mint with nothing, and a rebalance this
 *   install had not made itself was never listed: not in the Activity
 *   Log, not in the Rebalance Events table. The cache names the NFT that
 *   mint replaces (`lastMintHeld`, src/bot/event-scanner-mint-lookup.js),
 *   and `scanRebalanceHistory` pairs the two.
 *
 *   A rebalance the bot made itself is appended to the cache before a
 *   scan reads its blocks, so the cache can already name the mint the
 *   scan then meets. Its record is kept as it is, and it is listed once.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { scanRebalanceHistory } = require("../src/bot/event-scanner");
const { lastMintHeld } = require("../src/bot/event-scanner-mint-lookup");

const WALLET = "0xABCDEF0000000000000000000000000000000001";
const POS_MGR = "0x1234560000000000000000000000000000000099";
const ZERO = "0x0000000000000000000000000000000000000000";
const BASE_TS = 1_700_000_000;
const KEY = `rebalance:${WALLET.toLowerCase()}:${POS_MGR.toLowerCase()}`;

/** A provider whose head is `block`, each block one second after the last. */
const provider = (block) => ({
  getBlockNumber: async () => block,
  getBlock: async (n) => ({ timestamp: BASE_TS + n }),
});

/** A mint of an NFT to the wallet, as the chain logs it. */
const mintOf = (tokenId, block, tx) => ({
  args: [ZERO, WALLET.toLowerCase(), { toString: () => tokenId }],
  blockNumber: block,
  transactionHash: tx,
  index: 0,
});

/** An ethers stand-in whose position manager logged these mints. */
const ethersWith = (mints) => ({
  Contract: class {
    constructor() {
      this.filters = { Transfer: (f, t) => ({ _from: f, _to: t }) };
      this.queryFilter = async (filter) => (filter._from === null ? mints : []);
    }
  },
});

/** A cache holding what an earlier scan left, read up to block 4000. */
function cacheHolding(entry) {
  const store = new Map([
    [KEY, { lastBlock: 4000, mintSchemaVersion: 2, ...entry }],
  ]);
  return {
    store,
    async get(k) {
      return store.get(k) ?? null;
    },
    async set(k, v) {
      store.set(k, v);
    },
  };
}

/** The rebalance #1 to #2 that an earlier scan read. */
const EARLIER = Object.freeze({
  index: 1,
  timestamp: BASE_TS + 100,
  oldTokenId: "1",
  newTokenId: "2",
  txHash: "0x111",
  blockNumber: 100,
});

const scan = (mints, cache) =>
  scanRebalanceHistory(provider(5000), ethersWith(mints), {
    positionManagerAddress: POS_MGR,
    walletAddress: WALLET,
    maxYears: 1,
    chunkSize: 50_000,
    cache,
  });

/** A window's mint, as the scanner describes a transfer. */
const windowMint = (tokenId) => ({ direction: "in", from: ZERO, tokenId });

describe("the NFT minted last among those the cache holds", () => {
  it("is the newest NFT the cache's rebalances name", () => {
    const older = {
      ...EARLIER,
      oldTokenId: "0",
      newTokenId: "1",
      timestamp: 5,
    };
    assert.equal(lastMintHeld([EARLIER, older], [windowMint("3")]), "2");
  });

  it("is the chain's first mint while the cache holds no rebalance", () => {
    const events = Object.assign([], { chainFirstTokenId: "7" });
    assert.equal(lastMintHeld(events, [windowMint("8")]), "7");
  });

  it("passes over a mint this window brings, which the cache already names", () => {
    const own = {
      ...EARLIER,
      oldTokenId: "2",
      newTokenId: "3",
      timestamp: BASE_TS + 4110,
    };
    assert.equal(lastMintHeld([EARLIER, own], [windowMint("3")]), "2");
    // With no such mint in the window, the newest the cache names is #3.
    assert.equal(lastMintHeld([EARLIER, own], [windowMint("4")]), "3");
    // The chain's first mint, read again by a scan that starts over it.
    const events = Object.assign([], { chainFirstTokenId: "7" });
    assert.equal(lastMintHeld(events, [windowMint("7")]), null);
  });

  it("is none when the cache holds nothing, and an arrival by transfer is no mint", () => {
    assert.equal(lastMintHeld([], [windowMint("3")]), null);
    const arrived = {
      direction: "in",
      from: "0x" + "ab".repeat(20),
      tokenId: "2",
    };
    assert.equal(lastMintHeld([EARLIER], [arrived]), "2");
  });
});

describe("a scan that continues from a cache", () => {
  it("lists a rebalance this install did not make, by its mint met alone", async () => {
    const cache = cacheHolding({ events: [{ ...EARLIER }] });
    const r = await scan([mintOf("3", 4105, "0x222")], cache);
    assert.equal(r.length, 2);
    const found = r.find((e) => e.txHash === "0x222");
    assert.equal(found.oldTokenId, "2");
    assert.equal(found.newTokenId, "3");
    assert.equal(found.blockNumber, 4105);
    // New to the cache, so its Activity Log figures are still to be worked out.
    assert.equal(found.figuresDue, true);
    assert.equal(cache.store.get(KEY).events.length, 2);
  });

  it("pairs it with the chain's first mint while the cache holds no rebalance", async () => {
    const cache = cacheHolding({
      events: [],
      chainFirstTokenId: "7",
      chainFirstMintBlock: 90,
      chainFirstMintTimestamp: BASE_TS + 90,
    });
    const r = await scan([mintOf("8", 4105, "0x222")], cache);
    assert.equal(r.length, 1);
    assert.equal(r[0].oldTokenId, "7");
    assert.equal(r[0].newTokenId, "8");
  });

  it("pairs two mints in one window in turn, the first with the cache's last", async () => {
    const cache = cacheHolding({ events: [{ ...EARLIER }] });
    const r = await scan(
      [mintOf("3", 4105, "0x222"), mintOf("4", 4300, "0x333")],
      cache,
    );
    assert.deepEqual(
      r.map((e) => [e.oldTokenId, e.newTokenId]),
      [
        ["1", "2"],
        ["2", "3"],
        ["3", "4"],
      ],
    );
  });

  it("keeps the bot's own record of a rebalance it made, and lists it once", async () => {
    // Appended when the rebalance succeeded, before any scan read block 4105.
    const own = {
      index: 2,
      timestamp: BASE_TS + 4110,
      oldTokenId: "2",
      newTokenId: "3",
      txHash: "0x222",
      blockNumber: 4105,
      trigger: "manual",
      swapSources: "the aggregator",
    };
    const cache = cacheHolding({ events: [{ ...EARLIER }, own] });
    const r = await scan([mintOf("3", 4105, "0x222")], cache);
    assert.equal(r.length, 2);
    const kept = r.find((e) => e.txHash === "0x222");
    assert.equal(kept.trigger, "manual");
    assert.equal(kept.swapSources, "the aggregator");
    assert.equal(kept.oldTokenId, "2");
    assert.equal("figuresDue" in kept, false);
  });
});

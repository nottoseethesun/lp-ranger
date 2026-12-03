"use strict";

/**
 * @file test/nft-events-newest.test.js
 * @description One NFT's newest events, read from the chain's head down
 *   (`fetchNewestNftEvents`, src/bot/nft-events-batch.js, and
 *   `scanNewestCollectAndDrain`,
 *   src/bot/position-history-scan-helpers.js).
 *
 *   A rebalance that found its NFT already empty wants that NFT's final
 *   Collect and its last DecreaseLiquidity, and reads them while it holds
 *   the rebalance lock (src/bot/earlier-drain.js). Both sit near the
 *   head. Read oldest first, the walk covers the NFT's whole life, or
 *   the pool's when no mint is named, before it reaches them: for an old
 *   pool, minutes of requests with every other position waiting. What
 *   needs pinning is that the walk starts at the head, stops at the
 *   first window that answers, goes no lower than its floor, and answers
 *   the same two events the whole history does.
 *
 *   The node here filters as a real one does, and the real interface and
 *   decoder are used (test/helpers/nft-log-fixtures.js).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { fetchNewestNftEvents } = require("../src/bot/nft-events-batch");
const {
  scanCollectAndDrain,
  scanNewestCollectAndDrain,
  finalCollectOf,
} = require("../src/bot/position-history-scan-helpers");
const { drainBefore } = require("../src/bot/nft-move-rules");
const {
  IFACE,
  PM,
  logFor,
  encodedLog,
  makeProvider,
} = require("./helpers/nft-log-fixtures");

const COLLECT = IFACE.getEvent("Collect").topicHash;
const DECREASE = IFACE.getEvent("DecreaseLiquidity").topicHash;

/** A decoder that keeps what the cases here compare. */
const parseLogs = (_iface, logs) =>
  logs.map((l) => ({ blockNumber: l.blockNumber, index: l.index }));

const base = (provider, extra) => ({
  provider,
  iface: IFACE,
  address: PM,
  parseLogs,
  chunkSize: 100,
  ...extra,
});

/** The requests a node was sent for one event type. */
const asked = (provider, topic) =>
  provider.calls.filter((c) => c.method === "getLogs" && c.topics[0] === topic);

describe("one NFT's newest events", () => {
  it("walks from the head down and stops at the first window that holds one", async () => {
    const p = makeProvider(
      [
        logFor("Collect", "7", 150),
        { ...logFor("Collect", "7", 520), index: 3 },
        { ...logFor("Collect", "7", 560), index: 1 },
        logFor("DecreaseLiquidity", "7", 560),
        // Another NFT's, nearer the head: it must not stop the walk.
        logFor("Collect", "8", 980),
      ],
      1000,
    );
    const entry = await fetchNewestNftEvents(
      base(p, { tokenId: "7", fromBlock: 0, eventNames: ["Collect"] }),
    );
    assert.deepEqual(
      entry.collectEvents.map((e) => e.blockNumber),
      [520, 560],
      "the newest window's Collects, and not the one at block 150",
    );
    const sent = asked(p, COLLECT);
    assert.equal(sent[0].toBlock, 1000, "the first window is the head's");
    assert.equal(
      Math.min(...sent.map((c) => c.fromBlock)),
      500,
      "no window below the one that answered",
    );
    // The head's own block, then five windows of a hundred, down to 500.
    assert.equal(sent.length, 6);
  });

  it("walks each event type on its own", async () => {
    const p = makeProvider(
      [
        logFor("DecreaseLiquidity", "7", 310),
        logFor("Collect", "7", 310),
        logFor("Collect", "7", 940),
      ],
      1000,
    );
    const entry = await fetchNewestNftEvents(
      base(p, {
        tokenId: "7",
        fromBlock: 0,
        eventNames: ["Collect", "DecreaseLiquidity"],
      }),
    );
    assert.deepEqual(
      entry.collectEvents.map((e) => e.blockNumber),
      [940],
    );
    assert.deepEqual(
      entry.dlEvents.map((e) => e.blockNumber),
      [310],
    );
    assert.equal(Math.min(...asked(p, COLLECT).map((c) => c.fromBlock)), 900);
    assert.equal(Math.min(...asked(p, DECREASE).map((c) => c.fromBlock)), 300);
    assert.equal("ilEvents" in entry, false, "only the types asked for");
  });

  it("goes down to the floor and no lower for a type with no event", async () => {
    const p = makeProvider([logFor("Collect", "7", 250)], 1000);
    const entry = await fetchNewestNftEvents(
      base(p, { tokenId: "7", fromBlock: 300, eventNames: ["Collect"] }),
    );
    assert.deepEqual(entry.collectEvents, []);
    const sent = asked(p, COLLECT);
    assert.equal(Math.min(...sent.map((c) => c.fromBlock)), 300);
    assert.ok(sent.every((c) => c.fromBlock >= 300 && c.toBlock <= 1000));
  });

  it("puts the window's events in chain order when the node does not", async () => {
    const p = makeProvider(
      [
        { ...logFor("Collect", "7", 960), index: 9 },
        { ...logFor("Collect", "7", 960), index: 2 },
        { ...logFor("Collect", "7", 930), index: 5 },
      ],
      1000,
    );
    const entry = await fetchNewestNftEvents(
      base(p, { tokenId: "7", fromBlock: 0, eventNames: ["Collect"] }),
    );
    assert.deepEqual(entry.collectEvents, [
      { blockNumber: 930, index: 5 },
      { blockNumber: 960, index: 2 },
      { blockNumber: 960, index: 9 },
    ]);
  });

  it("asks for the head once, and not at all when it is given", async () => {
    const p = makeProvider([], 1000);
    await fetchNewestNftEvents(
      base(p, {
        tokenId: "7",
        fromBlock: 900,
        eventNames: ["Collect", "DecreaseLiquidity"],
      }),
    );
    const heads = p.calls.filter((c) => c.method === "getBlockNumber");
    assert.equal(heads.length, 1);

    const q = makeProvider([], 1000);
    await fetchNewestNftEvents(
      base(q, { tokenId: "7", fromBlock: 300, toBlock: 450 }),
    );
    assert.equal(
      q.calls.some((c) => c.method === "getBlockNumber"),
      false,
    );
    assert.ok(q.calls.every((c) => c.toBlock <= 450));
  });

  it("fails when a window's read fails, and answers nothing short", async () => {
    const p = makeProvider([logFor("Collect", "7", 120)], 1000);
    const real = p.getLogs;
    p.getLogs = async (q) => {
      if (q.toBlock < 700) throw new Error("endpoint down");
      return real(q);
    };
    await assert.rejects(
      fetchNewestNftEvents(
        base(p, { tokenId: "7", fromBlock: 0, eventNames: ["Collect"] }),
      ),
      /endpoint down/,
    );
  });
});

describe("an NFT's final Collect and its drain, read from the head down", () => {
  const RECIPIENT = "0x" + "11".repeat(20);
  const E = (n) => BigInt(n) * 10n ** 18n;
  /** The NFT's mint, and the mint of the NFT that replaced it. */
  const NFT_MINT = 2_000;
  const NEW_MINT = 61_500;
  const HEAD = 61_520;

  /**
   * NFT #100's life: two compounds' collects, then its drain at block
   * 61,000, which removed its liquidity and collected in one transaction.
   * NFT #999 is another position's.
   */
  const LOGS = [
    encodedLog("Collect", "100", [RECIPIENT, E(3), E(1)], 8_000, 0),
    encodedLog("Collect", "100", [RECIPIENT, E(4), E(2)], 30_000, 0),
    encodedLog("DecreaseLiquidity", "100", [510n, E(98), E(104)], 61_000, 4),
    encodedLog("Collect", "100", [RECIPIENT, E(99), E(105)], 61_000, 5),
    encodedLog("Collect", "999", [RECIPIENT, E(50), E(50)], 61_400, 0),
  ];

  it("answers the same two events the whole history does, in far fewer requests", async () => {
    const whole = makeProvider(LOGS, HEAD);
    const full = await scanCollectAndDrain("100", whole, NFT_MINT);
    const newest = makeProvider(LOGS, HEAD);
    const last = await scanNewestCollectAndDrain("100", newest, NFT_MINT);

    assert.equal(full.collectEvents.length, 3);
    assert.equal(last.collectEvents.length, 1, "the drain's Collect alone");
    assert.deepEqual(finalCollectOf(last), finalCollectOf(full));
    assert.equal(finalCollectOf(last).amount0, E(99));
    assert.deepEqual(
      drainBefore(last.dlEvents, NEW_MINT),
      drainBefore(full.dlEvents, NEW_MINT),
    );
    assert.equal(drainBefore(last.dlEvents, NEW_MINT).blockNumber, 61_000);

    const count = (p) => p.calls.filter((c) => c.method === "getLogs").length;
    // One window each for the two types, against the NFT's whole life.
    assert.equal(count(newest), 2);
    assert.ok(count(whole) > 10, `the whole history took ${count(whole)}`);
  });

  it("is null for an NFT with no Collect at or above its floor", async () => {
    const p = makeProvider(LOGS, HEAD);
    assert.equal(await scanNewestCollectAndDrain("555", p, NFT_MINT), null);
    // The one Collect below the floor is not this read's to find.
    const q = makeProvider(
      [encodedLog("Collect", "100", [RECIPIENT, E(3), E(1)], 8_000, 0)],
      HEAD,
    );
    assert.equal(await scanNewestCollectAndDrain("100", q, 9_000), null);
  });

  it("says why when the read fails, where the whole-history read answers null", async () => {
    const p = makeProvider(LOGS, HEAD);
    p.getLogs = async () => {
      throw new Error("rate limited");
    };
    await assert.rejects(
      scanNewestCollectAndDrain("100", p, NFT_MINT),
      /rate limited/,
    );
  });
});

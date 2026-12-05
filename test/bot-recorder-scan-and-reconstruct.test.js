"use strict";

/**
 * @file test/bot-recorder-scan-and-reconstruct.test.js
 * @description One scan pass reads the chain once: epoch reconstruction
 *   and the lifetime scan share a single read when both need one.
 *
 *   Driven through `_scanAndReconstruct`, the entry point that sequences
 *   them. The event scan hands its callback the chain; the pass prepares
 *   the lifetime read there when the lifetime scan will need it;
 *   reconstruction runs inside the callback and may use that read; the
 *   lifetime scan runs afterwards and uses it only while it still
 *   describes the chain the scan sees. A Rebalance event waiting for its
 *   Activity Log figures, which needs no read of the NFT events, has a
 *   file of its own (test/bot-recorder-scan-rebalance-figures.test.js).
 *
 *   The lifetime scan and its read are real. Around them: the shared
 *   lifetime harness, the event scan (which returns a fixed chain), a
 *   stand-in for epoch reconstruction that records what it was given, and
 *   a recording batched read (test/helpers/scan-pass-harness.js).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");
const { _setSinkForTests } = require("../src/lib/log");
const { captureWarnings } = require("./helpers/capture-warnings");
const {
  state,
  resetState,
  restoreMocks,
  makeBotState,
} = require("./helpers/bot-recorder-lifetime-mocks");
const {
  POOL_FLOOR,
  SAVED,
  COUNTED,
  run,
  load,
  position,
  pass,
  coldState,
} = require("./helpers/scan-pass-harness");

beforeEach(() => {
  resetState();
  state.poolCreationBlock = POOL_FLOOR;
});
afterEach(restoreMocks);

describe("one scan pass, one chain read", () => {
  it("reads the chain once when both need it", async () => {
    const scan = load({ epochReads: true });
    await pass(scan, position(), coldState());
    assert.equal(
      run.reads.length + run.ownEpochReads,
      1,
      "the chain was read twice",
    );
    assert.equal(state.classifyCalled, true, "the lifetime scan computed");
  });

  it("gives reconstruction the lifetime read, covering every closed NFT", async () => {
    const scan = load({ epochReads: true });
    await pass(scan, position(), coldState());
    assert.equal(typeof run.epochCalls[0].readChainEvents, "function");
    assert.ok(run.epochEvents.has("100"));
    assert.ok(run.epochEvents.has("200"));
    // From each NFT's mint: the pool floor lifted to the chain's first mint.
    assert.equal(run.reads[0].fromBlock, 4_000);
  });

  it("still reads once when reconstruction needs nothing", async () => {
    const scan = load({ epochReads: false });
    await pass(scan, position(), coldState());
    assert.equal(run.reads.length, 1);
  });

  it("lets reconstruction read for itself when the lifetime scan will not", async () => {
    state.cachedHodl = { ...COUNTED };
    const scan = load({ epochReads: true });
    await pass(scan, position(), makeBotState(SAVED));
    assert.strictEqual(run.epochCalls[0].readChainEvents, undefined);
    assert.equal(run.reads.length, 0);
    assert.equal(run.ownEpochReads, 1);
  });

  it("builds the wallet's ledgers once, and works out no Lifetime figure while they are not up to date", async () => {
    /*-
     *  A managed position the ledgers wait for, as a newly managed one
     *  before its first scan: the Lifetime scan takes its deposits from
     *  them, so it reads no NFT events, saves no figure, and leaves the
     *  Sync badge on Syncing for the next scan.
     */
    const botState = coldState();
    botState._needsCompoundReclassify = true;
    const scan = load({
      epochReads: false,
      ledgers: { built: false, unknown: [] },
    });
    await pass(scan, position(), botState);
    assert.equal(run.ledgerBuilds.length, 1);
    assert.equal(run.reads.length, 0, "no NFT events read");
    assert.equal(state.classifyCalled, false);
    assert.equal(state.hodlComputed, false);
    assert.equal(state.depositCalled, false);
    assert.notEqual(botState.lifetimeScanComplete, true);
    assert.equal(botState._needsCompoundReclassify, true, "the request stands");
  });

  it("reads nothing on a restart with everything saved, and reports ready", async () => {
    /*-
     *  The common restart: epochs restored from cache, every lifetime
     *  figure on disk. The pass lowers readiness as it starts, so the
     *  skipped lifetime scan must raise it again.
     */
    state.cachedHodl = { ...COUNTED };
    const botState = makeBotState(SAVED);
    botState.totalLifetimeDepositUsd = SAVED.totalLifetimeDepositUsd;
    const scan = load({ epochReads: false });
    await pass(scan, position(), botState);
    assert.equal(run.reads.length + run.ownEpochReads, 0);
    assert.equal(botState.rebalanceScanComplete, true);
    assert.equal(botState.lifetimeScanComplete, true);
  });

  it("reads once after a rebalance, from the first mint, and finishes ready", async () => {
    /*-
     *  The pass every rebalance queues: figures saved, a full rescan
     *  flagged, the epochs already closed live. The flag forces the read
     *  and the deposit recompute, and it is cleared once they succeed.
     */
    state.cachedHodl = { ...COUNTED };
    const botState = makeBotState(SAVED);
    botState.totalLifetimeDepositUsd = SAVED.totalLifetimeDepositUsd;
    botState._needsFullRescan = true;
    const scan = load({ epochReads: false });
    await pass(scan, position(), botState);
    assert.equal(run.reads.length + run.ownEpochReads, 1);
    assert.equal(run.reads[0].fromBlock, 4_000);
    assert.equal(state.depositCalled, true);
    assert.equal(botState._needsFullRescan, false);
    assert.equal(botState.lifetimeScanComplete, true);
  });

  it("shares the read before any P&L tracker, and so any cache key, exists", async () => {
    /*-
     *  A fresh install whose token prices could not be fetched at start
     *  has no tracker; epoch reconstruction then does nothing, and the
     *  lifetime scan still reads the chain, once.
     */
    const scan = load({ epochReads: false });
    await pass(scan, position(), coldState(), { epochKey: undefined });
    assert.equal(typeof run.epochCalls[0].readChainEvents, "function");
    assert.equal(run.reads.length, 1);
    assert.equal(run.reads[0].fromBlock, 4_000);
    assert.equal(state.classifyCalled, true);
  });

  it("reads for the lifetime scan alone when the event scan finds no chain", async () => {
    const scan = load({ epochReads: true, found: () => [] });
    await pass(scan, position(), coldState());
    assert.equal(run.epochCalls.length, 0);
    assert.equal(run.reads.length, 1);
  });
});

describe("the first deposit's leftover is re-priced only when asked", () => {
  /*- Two different requests reach this scan, and only one of them means
   *  "the stored prices are wrong".
   *
   *  A rebalance asks the scan to recompute the saved figures, and it has
   *  to: a new NFT means those figures no longer describe the chain. An
   *  operator pressing Reload Position or Re-scan Prices asks for
   *  something more — the figures re-valued at freshly fetched prices.
   *
   *  The leftover from a position's first deposit is valued at that day's
   *  prices, and both the amounts and the day are fixed history, so that
   *  price can never change. It is cached with no expiry for exactly that
   *  reason. Re-reading it bypasses that cache, which is right when an
   *  operator says the figure is wrong and pure waste after a rebalance —
   *  a quota-limited lookup for a number that could not have moved. */

  it("does not re-price after a rebalance, which only asks for a recompute", async () => {
    const scan = load({});
    const botState = coldState();
    botState._needsFullRescan = true;
    await pass(scan, position(), botState);
    assert.ok(run.residualArgs, "the leftover must still be looked up");
    assert.notStrictEqual(
      run.residualArgs.refresh,
      true,
      "a recompute must not bypass the price cache",
    );
  });

  it("re-prices when fresh prices were asked for", async () => {
    const scan = load({});
    const botState = coldState();
    botState._needsPriceRevalue = true;
    await pass(scan, position(), botState);
    assert.strictEqual(
      run.residualArgs.refresh,
      true,
      "a repair must read past the price cache",
    );
  });
});

describe("when the pass does not go to plan", () => {
  it("computes no lifetime figures on a cold start whose event scan failed", async () => {
    /*-
     *  The bot holds no chain yet. Figures computed now would cover the
     *  live NFT alone and be saved as settled, and later passes keep
     *  saved figures.
     */
    const botState = coldState();
    const scan = load({ scanFails: true });
    const cap = captureWarnings();
    try {
      await pass(scan, position(), botState);
    } finally {
      cap.restore();
    }
    assert.equal(run.reads.length, 0, "the empty chain was read");
    assert.equal(state.classifyCalled, false);
    assert.equal(state.depositCalled, false);
    assert.equal(botState.lifetimeScanComplete, false, "so the rescan retries");
    assert.ok(
      cap.lines.some((l) =>
        l.includes("The rebalance history could not be read"),
      ),
      cap.lines.join("\n"),
    );
  });

  it("stays on Syncing when the event scan fails, even with every figure saved", async () => {
    /*-
     *  The user, 2026-10-19: "If the history didn't complete, then the
     *  badge has to stay on 'Syncing...'". A restart during an rpc outage
     *  used to report the position ready from its saved figures alone,
     *  so the 30-minute rescan never ran and its Rebalance Events table
     *  stayed empty. The saved figures are left as they are.
     */
    state.cachedHodl = { ...COUNTED };
    const botState = makeBotState(SAVED);
    botState.totalLifetimeDepositUsd = SAVED.totalLifetimeDepositUsd;
    const scan = load({ scanFails: true });
    const cap = captureWarnings();
    try {
      await pass(scan, position(), botState);
    } finally {
      cap.restore();
    }
    assert.equal(run.reads.length, 0);
    assert.equal(botState.lifetimeScanComplete, false, "so the rescan retries");
    assert.equal(
      botState.totalLifetimeDepositUsd,
      SAVED.totalLifetimeDepositUsd,
    );
    assert.ok(
      cap.lines.some((l) => l.includes("Sync badge stays on Syncing")),
      cap.lines.join("\n"),
    );
  });

  it("reports ready when the event scan succeeds with every figure saved", async () => {
    state.cachedHodl = { ...COUNTED };
    const botState = makeBotState(SAVED);
    botState.totalLifetimeDepositUsd = SAVED.totalLifetimeDepositUsd;
    await pass(load({}), position(), botState);
    assert.equal(run.reads.length, 0, "nothing to read: every figure saved");
    assert.equal(botState.lifetimeScanComplete, true);
  });

  it("names the position and the cost when the event scan fails", async () => {
    /*-
     *  The Manual's FAQ sends an operator here from a Sync badge stuck
     *  on "Syncing…", telling them to search the log for "Event scan
     *  error". So the phrase has to stay, and the line has to say which
     *  position it is about and what the failure cost — a bare message
     *  leaves them with a symptom and no next step.
     */
    const scan = load({ scanFails: true });
    const cap = captureWarnings();
    try {
      await pass(scan, position(), coldState());
    } finally {
      cap.restore();
    }
    const line = cap.lines.find((l) => l.includes("Event scan error"));
    assert.ok(line, cap.lines.join("\n"));
    assert.match(line, /A\/B NFT #300/, "names the position and its pair");
    assert.match(line, /simulated event scan failure/, "carries the reason");
    assert.match(line, /lifetime figures skipped/, "says what it cost");
    assert.match(line, /retries in 30 minutes/, "says what happens next");
  });

  it("reads afresh when a rebalance lands during reconstruction", async () => {
    /*-
     *  A manual rebalance moves the live NFT and flags a full rescan
     *  while reconstruction runs. The prepared read describes the chain
     *  before it.
     */
    const pos = position();
    const botState = coldState();
    const scan = load({
      epochReads: true,
      afterEpochs: () => {
        pos.tokenId = "301";
        botState._needsFullRescan = true;
      },
    });
    const lines = [];
    const restore = _setSinkForTests({
      log: (...a) => lines.push(format(...a)),
    });
    try {
      await pass(scan, pos, botState);
    } finally {
      restore();
    }
    assert.equal(run.reads.length, 2);
    assert.equal(run.reads[1].opts.liveTokenId, "301");
    assert.ok(run.reads[1].ids.includes("301"));
    assert.ok(
      lines.some((l) => l.includes("The chain changed during this scan pass")),
    );
  });

  it("gives the lifetime scan its own attempt when the shared read fails", async () => {
    const scan = load({ epochReads: true, failReads: 1 });
    await pass(scan, position(), coldState());
    assert.match(String(run.epochError), /simulated read failure/);
    assert.equal(run.reads.length, 2);
    assert.equal(state.classifyCalled, true);
  });

  it("costs only the sharing when preparation fails", async () => {
    /*-
     *  The first config read throws — inside the event scan's callback —
     *  and the second succeeds. The event scan must still complete, and
     *  both consumers still get their data.
     */
    let calls = 0;
    const botState = coldState();
    botState._getConfig = () => {
      calls += 1;
      if (calls === 1) throw new Error("config unreadable");
      return undefined;
    };
    const scan = load({ epochReads: true });
    const cap = captureWarnings();
    let events;
    try {
      events = await pass(scan, position(), botState);
    } finally {
      cap.restore();
    }
    assert.equal(events.length, 2, "the event scan completed");
    assert.strictEqual(run.epochCalls[0].readChainEvents, undefined);
    assert.equal(run.reads.length, 1, "the lifetime scan read for itself");
    assert.ok(
      cap.lines.some((l) =>
        l.includes("Could not prepare the shared chain read"),
      ),
      cap.lines.join("\n"),
    );
  });
});

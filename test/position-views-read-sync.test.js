"use strict";

/**
 * @file test/position-views-read-sync.test.js
 * @description The Sync badge of a stopped position while the page reads
 *   it. A saved slot with status `stopped` and no bot state gets a terminal
 *   sync state in the status answer (`buildStatusPositions`,
 *   src/bot/build-status-positions.js); while the page reads such a
 *   position's details, the bot marks its bot state not synced
 *   (src/bot/position-views.js), so the badge reads Syncing from the start
 *   of phase one until the read ends: when phase two ends or fails, or when
 *   phase one finds the position closed (`detailsShowClosed`,
 *   src/lib/details-show-closed.js), since the page then asks for no phase
 *   two. A running position's flag is its loop's, and a position with no
 *   saved slot is not marked.
 *
 *   Driven through the views' two phases, their chain reads stood in for,
 *   then the status answer's builder and the badge's own decision
 *   (`_computeSyncStatus`, src/client/web/js/dashboard-sync-decisions.js).
 */

require("global-jsdom/register");
const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

const config = require("../src/lib/config");
const { compositeKey } = require("../src/lib/bot-config-v2");
const { createPositionViews } = require("../src/bot/position-views");
const { buildStatusPositions } = require("../src/bot/build-status-positions");

let decisions;
before(async () => {
  decisions = await import("../src/client/web/js/dashboard-sync-decisions.js");
});

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";

/** The position's key. */
const keyOf = (tokenId) =>
  compositeKey(config.CHAIN_NAME, WALLET, MANAGER, tokenId);

/** A details request, as the page sends it. */
const body = (tokenId) => ({
  tokenId,
  token0: "0xA",
  token1: "0xB",
  fee: 2500,
  walletAddress: WALLET,
  contractAddress: MANAGER,
});

/** Phase one's answer for a position holding coins, and for a closed one. */
const OPEN = { ok: true, amounts: { amount0: 5, amount1: 7 }, value: 12 };
const CLOSED = { ok: true, amounts: { amount0: 0, amount1: 0 }, value: 0 };

/** A promise, with the functions that settle it. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

/**
 * The views over these saved slots, each phase's chain read held until the
 * test settles it, and what the status answer and the badge say.
 */
function setup(slots, states = new Map()) {
  const quick = [];
  const lifetime = [];
  const diskConfig = { positions: slots };
  const views = createPositionViews({
    diskConfig,
    positionMgr: { get: () => undefined, getAll: () => [] },
    walletManager: { getAddress: () => WALLET },
    getPrivateKey: () => null,
    getAllPositionBotStates: () => states,
    computeQuickDetails: () => {
      quick.push(deferred());
      return quick[quick.length - 1].promise;
    },
    computeLifetimeDetails: () => {
      lifetime.push(deferred());
      return lifetime[lifetime.length - 1].promise;
    },
  });
  /** The position's entry in the status answer. */
  const entry = (tokenId) =>
    buildStatusPositions(diskConfig, {}, null, config, {
      getStates: () => states,
      attachPoolKeys: () => {},
    })[keyOf(tokenId)];
  /** The badge's label for the position on screen, not managed. */
  const badge = (tokenId) =>
    decisions._computeSyncStatus({
      active: { tokenId },
      walletAddress: WALLET,
      positionCount: 1,
      positionManaged: false,
      viewingClosed: false,
      positionScan: null,
      rebalanceScanComplete: entry(tokenId)?.rebalanceScanComplete,
      lifetimeScanComplete: entry(tokenId)?.lifetimeScanComplete,
    }).label;
  return { states, views, quick, lifetime, entry, badge };
}

describe("the Sync badge of a stopped position the page reads", () => {
  it("reads Syncing from the start of phase one until phase two ends, then Synced", async () => {
    const t = setup({ [keyOf("500")]: { status: "stopped" } });
    assert.equal(t.badge("500"), "Synced", "nothing read yet: terminal");

    const one = t.views.positionDetails(body("500"));
    assert.equal(t.badge("500"), "Syncing…", "phase one under way");
    t.quick[0].resolve(OPEN);
    await one;
    assert.equal(t.badge("500"), "Syncing…", "phase two to come");

    const two = t.views.positionLifetime(body("500"));
    assert.equal(t.badge("500"), "Syncing…", "phase two under way");
    t.lifetime[0].resolve({ ok: true });
    await two;
    assert.equal(t.badge("500"), "Synced", "the read has ended");
  });

  it("reads Synced again once phase one finds the position closed, which gets no phase two", async () => {
    const t = setup({ [keyOf("500")]: { status: "stopped" } });
    const one = t.views.positionDetails(body("500"));
    assert.equal(t.badge("500"), "Syncing…");
    t.quick[0].resolve(CLOSED);
    await one;
    assert.equal(t.badge("500"), "Synced");
  });

  it("reads Synced again when phase two fails, since nothing more is coming", async () => {
    const t = setup({ [keyOf("500")]: { status: "stopped" } });
    const one = t.views.positionDetails(body("500"));
    t.quick[0].resolve(OPEN);
    await one;
    const two = t.views.positionLifetime(body("500"));
    t.lifetime[0].reject(new Error("the rpc endpoint did not answer"));
    const answer = await two;
    assert.equal(answer.ok, false);
    assert.equal(t.badge("500"), "Synced");
  });

  it("leaves a running position's flag to its loop", async () => {
    const loopState = { running: true, rebalanceScanComplete: true };
    const t = setup(
      { [keyOf("700")]: { status: "running" } },
      new Map([[keyOf("700"), loopState]]),
    );
    const one = t.views.positionDetails(body("700"));
    assert.equal(loopState.rebalanceScanComplete, true);
    t.quick[0].resolve(OPEN);
    await one;
    assert.equal(loopState.rebalanceScanComplete, true);
  });

  it("marks no position with no saved slot, which reads Syncing until phase two ends already", async () => {
    const t = setup({});
    const one = t.views.positionDetails(body("600"));
    assert.equal(t.states.has(keyOf("600")), false);
    assert.equal(t.badge("600"), "Syncing…");
    t.quick[0].resolve(OPEN);
    await one;
    assert.equal(t.states.has(keyOf("600")), false);
  });
});

"use strict";

/**
 * @file test/bot-recorder-lifetime-held-results.test.js
 * @description A Lifetime scan that does not work the Lifetime results out
 *   again keeps the results the bot holds (`_scanLifetimePoolData`,
 *   src/bot/bot-recorder-lifetime.js). A Re-scan Prices scan, for one,
 *   reads the saved results when it starts and does not work them out
 *   again. With no results held, as when the P&L tracker could not start
 *   for want of a price, the scan takes the saved ones.
 *
 *   Driven through the scan with the shared harness's stand-ins for the
 *   chain read.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const {
  state,
  resetState,
  installMocks,
  restoreMocks,
  makePosition,
  makeBotState,
} = require("./helpers/bot-recorder-lifetime-mocks");

const MINT = 5000;

/** The rebalance that minted the current NFT, #7. */
const EVENTS = Object.freeze([
  Object.freeze({ oldTokenId: "6", newTokenId: "7", blockNumber: MINT }),
]);

/** Every lifetime figure saved, so only Re-scan Prices asks for the scan. */
const SAVED = Object.freeze({ compoundedAmount0: 1.5 });

describe("a Lifetime scan that does not work the Lifetime results out again", () => {
  let lifetime;

  beforeEach(() => {
    resetState();
    installMocks();
    lifetime = require("../src/bot/bot-recorder-lifetime");
  });

  afterEach(restoreMocks);

  /** Run a Re-scan Prices scan for the bot state given. */
  async function rescanPrices(botState) {
    state.cachedHodl = { poolAddress: "0xPOOL", deposits: [] };
    botState._needsPriceRevalue = true;
    await lifetime._scanLifetimePoolData(
      { ...makePosition(), tokenId: "7" },
      botState,
      () => {},
      [...EVENTS],
      "0xW",
      null,
      "epoch-key",
    );
  }

  it("keeps the results the bot holds", async () => {
    const botState = makeBotState(SAVED);
    const held = {
      poolAddress: "0xPOOL",
      deposits: [{ kind: "external", txHash: "0xadd", usd: 5 }],
    };
    botState.lifetimeHodlAmounts = held;
    await rescanPrices(botState);
    assert.equal(state.scanCalled, true, "the chain was read");
    assert.equal(state.hodlComputed, false, "the results were not worked out");
    assert.equal(botState.lifetimeHodlAmounts, held);
  });

  it("takes the saved results when it holds none", async () => {
    const botState = makeBotState(SAVED);
    await rescanPrices(botState);
    assert.deepEqual(botState.lifetimeHodlAmounts, {
      poolAddress: "0xPOOL",
      deposits: [],
    });
  });
});

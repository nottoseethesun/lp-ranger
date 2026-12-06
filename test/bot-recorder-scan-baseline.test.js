"use strict";

/**
 * @file test/bot-recorder-scan-baseline.test.js
 * @description The HODL baseline after Reload Current Position. The
 *   Reload clears it and asks for every figure at a fresh price
 *   (`_resetBotState`, src/bot/reload-position.js), so the scan pass it
 *   starts reads the baseline from the chain, as a position's start does
 *   (`initHodlBaseline`, src/bot/hodl-baseline.js), before the Lifetime
 *   scan prices it afresh: without it the Current panel's APR, its dates
 *   and the position's age show dashes, its IL/G is blank and the
 *   Impermanent Loss Guard has nothing to measure against until the next
 *   start. The pass reads it once, and no other pass reads it.
 *
 *   Driven through `_scanAndReconstruct`, the pass's entry point, with the
 *   shared pass harness (test/helpers/scan-pass-harness.js), whose
 *   stand-in for the baseline's read records each read and puts a
 *   baseline on the bot state as the real read does.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { _resetBotState } = require("../src/bot/reload-position");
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
  READ_BASELINE,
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

/** A baseline a start read, as the position's records hold it. */
const SAVED_BASELINE = Object.freeze({ ...READ_BASELINE, entryValue: 1100 });

/** A position with every figure saved, its baseline among them. */
function withBaseline() {
  state.cachedHodl = { ...COUNTED, deposits: [] };
  const botState = makeBotState(SAVED);
  botState.hodlBaseline = { ...SAVED_BASELINE };
  return botState;
}

describe("the HODL baseline after Reload Current Position", () => {
  it("is read from the chain once by the pass the Reload starts, before the Lifetime scan prices it afresh", async () => {
    const botState = withBaseline();
    _resetBotState(botState);
    assert.equal(botState.hodlBaseline, null, "the Reload cleared it");

    await pass(load({ epochReads: false }), position(), botState);

    assert.equal(run.baselineReads.length, 1);
    const [read] = run.baselineReads;
    assert.equal(read.tokenId, "300", "for the position's own NFT");
    assert.equal(read.botState, botState);
    assert.equal(read.revaluedBefore, false, "read before the re-pricing");
    assert.equal(state.baselineRevalued, true, "then priced afresh");
    assert.equal(botState.hodlBaseline.mintDate, READ_BASELINE.mintDate);
    assert.equal(botState._needsPriceRevalue, false, "the request answered");

    // The next pass reads it no more.
    await pass(load({ epochReads: false }), position(), botState);
    assert.equal(run.baselineReads.length, 0);
  });

  it("is not read by a pass that finds one, as after Re-scan Prices, which re-prices the saved one", async () => {
    const botState = withBaseline();
    botState._needsPriceRevalue = true;

    await pass(load({ epochReads: false }), position(), botState);

    assert.equal(run.baselineReads.length, 0);
    assert.equal(state.baselineRevalued, true);
    assert.equal(botState.hodlBaseline.entryValue, SAVED_BASELINE.entryValue);
  });

  it("is not read by a pass not asked for fresh prices, as a start's, whose own read it is", async () => {
    await pass(load({ epochReads: false }), position(), coldState());
    assert.equal(run.baselineReads.length, 0);
  });
});

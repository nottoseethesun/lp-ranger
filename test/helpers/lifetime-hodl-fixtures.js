/**
 * @file test/helpers/lifetime-hodl-fixtures.js
 * @description Shared fixtures for the `src/bot/lifetime-hodl.js` test files:
 * the three NFT event shapes and a chain of two NFTs. Each file used to
 * carry its own copy, which drifted the moment one grew a case the others
 * did not have.
 */

"use strict";

/**
 * An `IncreaseLiquidity` event.
 *
 * @param {bigint|number|string} a0  Token0 amount, raw units.
 * @param {bigint|number|string} a1  Token1 amount, raw units.
 * @param {number} [block]  Block number.
 * @returns {object}
 */
function ilEvent(a0, a1, block = 100) {
  return {
    amount0: BigInt(a0),
    amount1: BigInt(a1),
    blockNumber: block,
    txHash: "0x" + block.toString(16),
  };
}

/**
 * A `Collect` event.
 *
 * @param {bigint|number|string} a0  Token0 amount, raw units.
 * @param {bigint|number|string} a1  Token1 amount, raw units.
 * @param {number} [block]  Block number.
 * @returns {object}
 */
function colEvent(a0, a1, block = 200) {
  return {
    amount0: BigInt(a0),
    amount1: BigInt(a1),
    blockNumber: block,
    txHash: "0x" + block.toString(16),
  };
}

/**
 * A `DecreaseLiquidity` event.
 *
 * @param {bigint|number|string} liq  Liquidity released.
 * @param {number} [block]  Block number.
 * @param {bigint|number|string} [a0]  Token0 principal released.
 * @param {bigint|number|string} [a1]  Token1 principal released.
 * @returns {object}
 */
function dlEvent(liq, block = 150, a0 = 0, a1 = 0) {
  return {
    amount0: BigInt(a0),
    amount1: BigInt(a1),
    liquidity: BigInt(liq),
    blockNumber: block,
    txHash: "0x" + block.toString(16),
  };
}

/**
 * A two-NFT chain: #50 drains into #100.
 *
 * @param {bigint|number|string} drain0  Token0 collected on the drain.
 * @param {bigint|number|string} drain1  Token1 collected on the drain.
 * @param {bigint|number|string} mint0   Token0 the new NFT was minted with.
 * @param {bigint|number|string} mint1   Token1 the new NFT was minted with.
 * @returns {{events: Map<string, object>, rebalanceEvents: object[]}}
 */
function twoNftFixture(drain0, drain1, mint0, mint1) {
  const events = new Map();
  events.set("50", {
    ilEvents: [ilEvent(1000_00000000, 2000_00000000, 10)],
    collectEvents: [colEvent(drain0, drain1, 200)],
    dlEvents: [dlEvent(1000, 150)],
  });
  events.set("100", {
    ilEvents: [ilEvent(mint0, mint1, 210)],
    collectEvents: [],
    dlEvents: [],
  });
  const rebalanceEvents = [{ oldTokenId: "50", newTokenId: "100" }];
  return { events, rebalanceEvents };
}

module.exports = {
  ilEvent,
  colEvent,
  dlEvent,
  twoNftFixture,
};

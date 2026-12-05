/**
 * @file test/counted-deposits.test.js
 * @description The helpers for the money put into a position that the
 *   figures read outside its LP Position Accounting Ledger
 *   (src/bot/counted-deposits.js): the Lifetime scan's additions another
 *   wallet paid for, found by their entries and in the compound list; the
 *   coins a figure measures against, with coins put in since added; and an
 *   NFT's mint block.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  isAdditionEntry,
  paidForByAnotherWallet,
  plusDeposits,
  nftMintBlock,
} = require("../src/bot/counted-deposits");

/** An addition another wallet paid for, as the Lifetime scan enters it. */
const addition = (txHash, block = 260) => ({
  raw0: "700",
  raw1: "700",
  block,
  kind: "external",
  txHash,
});

describe("an addition another wallet paid for", () => {
  it("is an entry of the kind the Lifetime scan enters for one", () => {
    assert.equal(isAdditionEntry(addition("0xadd")), true);
    assert.equal(
      isAdditionEntry({ raw0: "1", raw1: "0", block: 9, kind: "fresh" }),
      false,
    );
    assert.equal(isAdditionEntry(null), false);
  });

  it("is the compound-list entry whose transaction one of the deposit list's additions names", () => {
    /*- The compound list holds every addition to the NFT after its mint
     *  outside a rebalance, the other wallet's among them. */
    const byAnother = paidForByAnotherWallet([
      addition("0xAdd"),
      { ...addition(""), block: 270 },
    ]);
    // The same transaction, whatever case each side writes it in.
    assert.equal(byAnother({ txHash: "0xaDD", amount0Deposited: "700" }), true);
    assert.equal(byAnother({ txHash: "0xa" }), false);
    assert.equal(byAnother({ txHash: "" }), false);
    assert.equal(byAnother({}), false);
    assert.equal(byAnother(null), false);
    assert.equal(paidForByAnotherWallet(undefined)({ txHash: "0xadd" }), false);
  });
});

describe("the coins a figure measures against", () => {
  it("take the coins put in since", () => {
    assert.deepEqual(
      plusDeposits({ amount0: 10, amount1: 0 }, { amount0: 1, amount1: 2 }),
      { amount0: 11, amount1: 2 },
    );
  });

  it("stay unknown while none are resolved, not the coins put in since alone", () => {
    assert.deepEqual(
      plusDeposits(
        { amount0: undefined, amount1: undefined },
        { amount0: 1, amount1: 2 },
      ),
      { amount0: undefined, amount1: undefined },
    );
    assert.deepEqual(plusDeposits(null, { amount0: 1, amount1: 2 }), {
      amount0: undefined,
      amount1: undefined,
    });
  });
});

describe("an NFT's mint block", () => {
  const chain = Object.assign(
    [
      { oldTokenId: "1", newTokenId: "2", blockNumber: 500 },
      { oldTokenId: "2", newTokenId: "3", blockNumber: 900 },
    ],
    { chainFirstTokenId: "1", chainFirstMintBlock: 100 },
  );

  it("comes from the rebalance that minted it", () => {
    assert.equal(nftMintBlock("3", chain), 900);
  });

  it("comes from the chain's first mint for the chain's first NFT", () => {
    assert.equal(nftMintBlock("1", chain), 100);
    const single = Object.assign([], {
      firstMintTokenId: "7",
      firstMintBlockNumber: 42,
    });
    assert.equal(nftMintBlock("7", single), 42);
  });

  it("is unknown when the events do not say", () => {
    assert.equal(nftMintBlock("8", chain), null);
    assert.equal(nftMintBlock("1", undefined), null);
  });
});

/**
 * @file test/nft-move-rules.test.js
 * @description The rule that finds the transaction a compound began
 * with: its collect. The bot applies it to the NFT events its lifetime
 * scan reads, for a Compound entry's Activity Log figures, and the
 * bookkeeping report in util/bookkeeping applies it to the logs it
 * searches for (its own suite covers that wiring, and the rule for a
 * rebalance's drain, which is the report's alone).
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { collectBeforeDeposit } = require("../src/bot/nft-move-rules");

const hash = (n) => "0x" + String(n).padStart(64, "0");
const SPAN = 9000;

describe("collectBeforeDeposit", () => {
  const deposit = { blockNumber: 105, txHash: hash(105) };
  const ev = (kind, blockNumber, extra = {}) => ({
    kind,
    blockNumber,
    txHash: hash(blockNumber),
    ...extra,
  });

  it("finds the collect just before the deposit", () => {
    const events = [ev("deposit", 50), ev("collect", 100), ev("deposit", 105)];
    assert.equal(collectBeforeDeposit(events, deposit, SPAN).blockNumber, 100);
  });

  it("finds none when another deposit came after the collect", () => {
    /*-
     *  The owner's own deposit at 95 sits between the collect and this
     *  deposit, so nothing was collected for this one.
     */
    const events = [ev("collect", 90), ev("deposit", 95), ev("deposit", 105)];
    assert.equal(collectBeforeDeposit(events, deposit, SPAN), null);
  });

  it("counts the mint as a deposit", () => {
    const events = [ev("deposit", 50), ev("deposit", 105)];
    assert.equal(collectBeforeDeposit(events, deposit, SPAN), null);
  });

  it("finds none when the deposit is alone in the span", () => {
    assert.equal(
      collectBeforeDeposit([ev("deposit", 105)], deposit, SPAN),
      null,
    );
    assert.equal(collectBeforeDeposit([], deposit, SPAN), null);
  });

  it("looks back one span of blocks and no further", () => {
    // A collect exactly one span back is the oldest the rule reaches.
    const atEdge = { blockNumber: 10_000, txHash: hash(10_000) };
    const inside = [ev("collect", 1001), ev("deposit", 10_000)];
    assert.equal(collectBeforeDeposit(inside, atEdge, SPAN).blockNumber, 1001);
    const outside = [ev("collect", 1000), ev("deposit", 10_000)];
    assert.equal(collectBeforeDeposit(outside, atEdge, SPAN), null);
  });

  it("sets the deposit's own transaction aside, whatever its case", () => {
    /*-
     *  A hash with letters in it, written in lower case by the chain and
     *  in upper case by the caller: still the same transaction, so the
     *  deposit is not mistaken for another deposit before itself.
     */
    const lower = "0x" + "ab".repeat(32);
    const events = [
      ev("collect", 100),
      { kind: "deposit", blockNumber: 105, txHash: lower },
    ];
    const caller = { blockNumber: 105, txHash: "0x" + "AB".repeat(32) };
    assert.equal(collectBeforeDeposit(events, caller, SPAN).blockNumber, 100);
  });

  it("orders a shared block by place in it, the deposit's own place taken from its event", () => {
    const sameBlock = { blockNumber: 105, txHash: hash(5) };
    const before = [
      { kind: "collect", blockNumber: 105, logIndex: 1, txHash: hash(1) },
      { kind: "deposit", blockNumber: 105, logIndex: 4, txHash: hash(5) },
    ];
    assert.equal(collectBeforeDeposit(before, sameBlock, SPAN).txHash, hash(1));
    const after = [
      { kind: "deposit", blockNumber: 105, logIndex: 1, txHash: hash(5) },
      { kind: "collect", blockNumber: 105, logIndex: 4, txHash: hash(1) },
    ];
    assert.equal(collectBeforeDeposit(after, sameBlock, SPAN), null);
  });

  it("ignores events after the deposit", () => {
    const events = [ev("deposit", 105), ev("collect", 110)];
    assert.equal(collectBeforeDeposit(events, deposit, SPAN), null);
  });
});

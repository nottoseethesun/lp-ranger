"use strict";

/**
 * @file test/lp-position-accounting-ledger-positions.test.js
 * @description A wallet's running positions as the LP Position
 *   Accounting Ledgers' build takes them, from what each position's bot
 *   state holds (src/bot/lp-position-accounting-ledger-positions.js).
 *
 *   The build is told of a position by its key, its pool's two coins,
 *   its pool's address and every NFT it has had with its mint's block.
 *   A position whose scan has not left one of those is not described,
 *   and the build waits for it: built without it, the other ledgers
 *   would count its coins as nobody's.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  ledgerKeyOf,
  ledgerPositionOf,
  ledgerPositionsOf,
  depositUsdOf,
} = require("../src/bot/lp-position-accounting-ledger-positions");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const WHERE = { chain: "pulsechain", wallet: WALLET, positionManager: MANAGER };
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const POOL = "0x3333333333333333333333333333333333333333";
const TX = "0x" + "ab".repeat(32);

/** A bot state as a finished scan pass leaves it, with `over` laid on. */
function state(over = {}) {
  return {
    walletAddress: WALLET,
    lifetimeScanComplete: true,
    // The coins as a pool reports them: in lower case.
    activePosition: {
      tokenId: "103",
      token0: WPLS.toLowerCase(),
      token1: HEX.toLowerCase(),
    },
    lifetimeHodlAmounts: {
      poolAddress: POOL,
      deposits: [
        { raw0: "5", raw1: "0", block: 900, kind: "fresh", txHash: TX },
        { raw0: "1", raw1: "1", block: 60, kind: "fresh" },
      ],
    },
    rebalanceEvents: [
      { oldTokenId: "101", newTokenId: "102", blockNumber: 500 },
      { oldTokenId: "102", newTokenId: "103", blockNumber: 800 },
    ],
    ...over,
  };
}

describe("a running position, as the ledgers' build takes it", () => {
  it("has its key, its coins as EIP-55 addresses, its pool, and every NFT it has had with its mint's block", () => {
    const s = state();
    const p = ledgerPositionOf(s, WHERE);
    assert.deepEqual(p, {
      key: `pulsechain-${WALLET}-${MANAGER}-103`,
      coins: [WPLS, HEX],
      pool: POOL,
      nfts: [
        // Its first NFT's mint is the earliest block its deposit list holds.
        { tokenId: "101", fromBlock: 60 },
        { tokenId: "102", fromBlock: 500 },
        { tokenId: "103", fromBlock: 800 },
      ],
      firstMint: 60,
      state: s,
    });
    assert.equal(ledgerKeyOf(s, WHERE), p.key);
  });

  it("has one NFT, from its first mint, when it has never rebalanced", () => {
    const p = ledgerPositionOf(state({ rebalanceEvents: [] }), WHERE);
    assert.deepEqual(p.nfts, [{ tokenId: "103", fromBlock: 60 }]);
  });

  it("takes its pool's address from its state when its Lifetime results hold none", () => {
    const s = state({ poolAddress: POOL });
    delete s.lifetimeHodlAmounts.poolAddress;
    assert.equal(ledgerPositionOf(s, WHERE).pool, POOL);
  });

  it("is not described while its scan has not left what the build needs", () => {
    const noDeposits = state();
    noDeposits.lifetimeHodlAmounts.deposits = [];
    const noPool = state();
    delete noPool.lifetimeHodlAmounts.poolAddress;
    const noMintBlock = state({
      rebalanceEvents: [{ oldTokenId: "101", newTokenId: "103" }],
    });
    const noFlag = state();
    delete noFlag.lifetimeScanComplete;
    for (const [why, s] of [
      ["no bot state", null],
      /*-
       *  As LP Ranger starts: the Lifetime results are back from the
       *  position's records, and no scan pass has read its rebalances.
       */
      [
        "its Lifetime scan not complete in this run",
        state({ lifetimeScanComplete: false, rebalanceEvents: undefined }),
      ],
      [
        "a pass under way, which lowered the flag",
        state({ lifetimeScanComplete: false }),
      ],
      ["no word on its Lifetime scan", noFlag],
      ["no active position", state({ activePosition: null })],
      ["no NFT", state({ activePosition: { token0: WPLS, token1: HEX } })],
      ["no Lifetime results", state({ lifetimeHodlAmounts: null })],
      ["no pool address", noPool],
      ["no first mint", noDeposits],
      ["a later NFT with no mint block", noMintBlock],
    ])
      assert.equal(ledgerPositionOf(s, WHERE), null, why);
  });
});

describe("a wallet's running positions", () => {
  it("are those that can be described, with how many the build must wait for", () => {
    const ready = state();
    const { positions, notReady } = ledgerPositionsOf(
      [ready, state({ lifetimeScanComplete: false }), state()],
      WHERE,
    );
    assert.equal(positions.length, 2);
    assert.equal(positions[0].state, ready);
    assert.equal(notReady, 1);
    assert.deepEqual(ledgerPositionsOf([], WHERE), {
      positions: [],
      notReady: 0,
    });
  });
});

describe("the dollar value of the deposits the positions' lists hold", () => {
  it("is each priced deposit's, by its transaction, from the list and from what polls found since", () => {
    const listed = state();
    listed.lifetimeHodlAmounts.deposits[0].usd = 48;
    const polled = state({
      lifetimeHodlAmounts: null,
      _depositOverlay: {
        entries: [
          {
            raw0: "9",
            raw1: "0",
            block: 950,
            kind: "fresh",
            txHash: "0xCD",
            usd: 7,
          },
          // Not priced yet.
          { raw0: "9", raw1: "0", block: 960, kind: "fresh", txHash: "0xEF" },
        ],
      },
    });
    assert.deepEqual(
      [...depositUsdOf([listed, polled, null])],
      [
        [TX, 48],
        ["0xcd", 7],
      ],
    );
  });

  it("holds nothing for the first mint's entry, which names no transaction", () => {
    const s = state();
    s.lifetimeHodlAmounts.deposits[1].usd = 99;
    assert.deepEqual([...depositUsdOf([s])], []);
  });
});

"use strict";

/**
 * @file test/lp-position-accounting-ledger-positions.test.js
 * @description A wallet's managed positions as the LP Position Accounting
 *   Ledgers' build takes them, from what is recorded of each
 *   (src/bot/lp-position-accounting-ledger-positions.js): its ledger, its
 *   pool's history as the scans cached it, the pool's address with it,
 *   and its compounds' records; for the position whose scan pass it is,
 *   the pass.
 *
 *   No position is described from another's bot state, so the test hands
 *   in only readers of records. A position nothing records yet is not
 *   described, and the build waits for it: built without it, the other
 *   ledgers would count its coins as nobody's.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  ledgerPositionsOf,
} = require("../src/bot/lp-position-accounting-ledger-positions");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const POOL = "0x3333333333333333333333333333333333333333";

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) => `pulsechain-${WALLET}-${MANAGER}-${tokenId}`;

/** A transaction's hash, made from its block. */
const hashAt = (block) => "0x" + String(block).padStart(64, "0");

/**
 * The WPLS/HEX pool's history as the scans cached it: NFT 101 minted at
 * block 60, then rebalances to 102 at block 500 and to 103 at block 800,
 * read to block 1000, with the pool's address.
 */
const HISTORY = Object.freeze({
  poolAddress: POOL,
  events: [
    {
      oldTokenId: "101",
      newTokenId: "102",
      txHash: hashAt(500),
      blockNumber: 500,
    },
    {
      oldTokenId: "102",
      newTokenId: "103",
      txHash: hashAt(800),
      blockNumber: 800,
    },
  ],
  lastBlock: 1000,
  chainFirstTokenId: "101",
  chainFirstMintBlock: 60,
});

/** The pool as a ledger keeps it. */
const LEDGER_POOL = Object.freeze({
  address: POOL,
  token0: WPLS,
  token1: HEX,
  fee: 10000,
});

/**
 * What reads the records, with `over` laid on. A pool's history is found
 * by its pair in either case, as the event cache's key lower-cases it.
 */
function readers(over = {}) {
  return {
    poolHistory: (pair) =>
      pair.token0.toLowerCase() === WPLS.toLowerCase() ? HISTORY : null,
    walletHistories: () => [
      { token0: WPLS, token1: HEX, fee: 10000, history: HISTORY },
    ],
    compounds: () => new Map([[hashAt(900), "103"]]),
    ...over,
  };
}

/** The pass of another position than any here. */
const OTHER_OWN = Object.freeze({ key: keyOf(999) });

/** Describe the positions, with `over` laid on the options. */
function describeThem(over = {}) {
  return ledgerPositionsOf({
    keys: [keyOf(103)],
    ledgers: new Map(),
    own: OTHER_OWN,
    full: true,
    read: readers(),
    ...over,
  });
}

describe("a managed position with no ledger yet", () => {
  it("has its pool, its address included, from the wallet's event caches, its mints and compounds by transaction, and its first NFT, whose mint a build from the first mint starts at", () => {
    const { positions, unknown } = describeThem();
    assert.deepEqual(unknown, []);
    assert.deepEqual(positions, [
      {
        key: keyOf(103),
        coins: [WPLS, HEX],
        pool: POOL,
        ledgerPool: LEDGER_POOL,
        nft: "101",
        mints: new Map([
          [hashAt(500), "102"],
          [hashAt(800), "103"],
          [hashAt(900), "103"],
        ]),
        scannedTo: 1000,
        startsAt: 60,
      },
    ]);
  });

  it("is found by any NFT its pool's history lists, its first and its last included", () => {
    for (const tokenId of ["101", "102", "103"])
      assert.equal(
        describeThem({ keys: [keyOf(tokenId)] }).positions.length,
        1,
        tokenId,
      );
  });

  it("takes the first mint of a pool never rebalanced from its direct mint", () => {
    const once = {
      events: [],
      lastBlock: 1000,
      poolAddress: POOL,
      firstMintTokenId: "103",
      firstMintBlockNumber: 70,
    };
    const read = readers({
      poolHistory: () => once,
      walletHistories: () => [
        { token0: WPLS, token1: HEX, fee: 10000, history: once },
      ],
    });
    const [p] = describeThem({ read }).positions;
    assert.equal(p.nft, "103");
    assert.equal(p.startsAt, 70);
  });

  it("starts where its NFT arrived when the NFT was minted in another wallet and sent in, and at the mint when its history records no arrival", () => {
    /** NFT 103, minted at block 70 in another wallet, never rebalanced. */
    const startOf = (arrival) => {
      const history = {
        events: [],
        lastBlock: 1000,
        poolAddress: POOL,
        firstMintTokenId: "103",
        firstMintBlockNumber: 70,
        ...arrival,
      };
      const read = readers({
        poolHistory: () => history,
        walletHistories: () => [
          { token0: WPLS, token1: HEX, fee: 10000, history },
        ],
      });
      const [p] = describeThem({ read }).positions;
      assert.equal(p.nft, "103");
      return p.startsAt;
    };
    assert.equal(startOf({ firstArrivalBlock: 400 }), 400, "sent in");
    assert.equal(startOf({ firstArrivalBlock: 70 }), 70, "minted here");
    assert.equal(startOf({ firstArrivalBlock: null }), 70, "none recorded");
    assert.equal(startOf({}), 70, "none recorded");
  });

  it("is described from the scan pass when it is the position whose pass it is, its coins in EIP-55 form", () => {
    const own = {
      key: keyOf(103),
      token0: WPLS.toLowerCase(),
      token1: HEX.toLowerCase(),
      fee: 10000,
      poolAddress: POOL,
    };
    const read = readers({
      walletHistories: () => assert.fail("the pass named its pool"),
    });
    const [p] = describeThem({ own, read }).positions;
    assert.deepEqual(p.coins, [WPLS, HEX]);
    assert.deepEqual(p.ledgerPool, LEDGER_POOL);
  });
});

describe("a managed position with a ledger", () => {
  const ledger = {
    lastBlock: 950,
    pool: LEDGER_POOL,
    entries: [
      {
        kind: "intoPosition",
        block: 40,
        txHash: hashAt(40),
        coin: WPLS,
        amount: "5",
        tokenId: "101",
      },
      {
        kind: "fromPosition",
        block: 600,
        txHash: hashAt(600),
        coin: WPLS,
        amount: "5",
        tokenId: "102",
      },
    ],
  };

  it("has its pool from its ledger, and holds the last NFT its entries name", () => {
    const read = readers({
      walletHistories: () => assert.fail("its ledger names its pool"),
    });
    const [p] = describeThem({
      ledgers: new Map([[keyOf(103), ledger]]),
      full: false,
      read,
    }).positions;
    assert.deepEqual(p.ledgerPool, LEDGER_POOL);
    assert.equal(p.nft, "102");
    assert.equal(p.scannedTo, 1000);
  });

  it("waits in a build from the first mint while its pool's history is not recorded, as after Reload Current Position clears it", () => {
    const read = readers({ poolHistory: () => null });
    const ledgers = new Map([[keyOf(103), ledger]]);
    assert.deepEqual(describeThem({ ledgers, read }).unknown, [
      { key: keyOf(103), why: "its history has not been read yet" },
    ]);
    // A build that reads on goes on from its ledger.
    const [p] = describeThem({ ledgers, read, full: false }).positions;
    assert.equal(p.nft, "102");
    assert.equal(p.scannedTo, 0);
  });

  it("holds its first NFT in a build from the first mint, which starts at the earlier of its first entry and its first mint", () => {
    const [p] = describeThem({
      ledgers: new Map([[keyOf(103), ledger]]),
    }).positions;
    assert.equal(p.nft, "101");
    assert.equal(p.startsAt, 40);
  });
});

describe("a managed position that cannot be described yet", () => {
  it("waits while its history has not been read: no event cache lists its NFT, or the history holds no pool's address", () => {
    const { poolAddress: _address, ...noAddress } = HISTORY;
    for (const read of [
      readers({ walletHistories: () => [] }),
      readers({
        walletHistories: () => [
          { token0: WPLS, token1: HEX, fee: 10000, history: noAddress },
        ],
      }),
    ])
      assert.deepEqual(describeThem({ read }), {
        positions: [],
        unknown: [
          { key: keyOf(103), why: "its history has not been read yet" },
        ],
      });
    const ownWithoutPool = {
      key: keyOf(103),
      token0: WPLS,
      token1: HEX,
      fee: 10000,
    };
    assert.equal(describeThem({ own: ownWithoutPool }).unknown.length, 1);
  });

  it("waits in a build from the first mint while its history holds no first mint", () => {
    const noMint = {
      events: [],
      lastBlock: 1000,
      poolAddress: POOL,
      firstMintTokenId: "103",
    };
    const read = readers({
      poolHistory: () => noMint,
      walletHistories: () => [
        { token0: WPLS, token1: HEX, fee: 10000, history: noMint },
      ],
    });
    assert.deepEqual(describeThem({ read }).unknown, [
      { key: keyOf(103), why: "its history holds no first mint" },
    ]);
    // A build that reads on needs no first mint.
    assert.equal(describeThem({ read, full: false }).positions.length, 1);
  });
});

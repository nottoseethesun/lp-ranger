"use strict";

/**
 * @file test/lifetime-hodl.test.js
 * @description The Lifetime scan's results (src/bot/lifetime-hodl.js): the
 *   additions of liquidity to the chain's NFTs that another wallet paid
 *   for, each at its own block and naming its transaction. A mint, a
 *   rebalance's included, is never one: the position's LP Position
 *   Accounting Ledger counts the coins it took. And the IL/G helpers the
 *   Lifetime figures use.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  computeLifetimeHodl,
  _buildChainOrder,
} = require("../src/bot/lifetime-hodl");

/*- The event shapes and the chain fixture are shared with the other
 *  lifetime-HODL test files; a copy per file drifted as soon as one of
 *  them grew a case the others lacked. */
const {
  ilEvent,
  colEvent,
  dlEvent,
  twoNftFixture,
} = require("./helpers/lifetime-hodl-fixtures");

/**
 * What the tally asks to judge an addition to an NFT after its mint: the
 * position's ledger, which says whether the wallet paid for the addition
 * at block 5000 (transaction `0x1388`).
 *
 * @param {boolean} [walletPaid]  Whether the wallet paid for it.
 */
function readsAdditionAt5000(walletPaid = false) {
  return {
    walletPaid: (txHash) => {
      assert.equal(txHash, "0x1388");
      return walletPaid;
    },
  };
}

/** The addition at block 5000, as the tally enters it. */
const ADDITION = Object.freeze({
  raw0: "50000000000",
  raw1: "30000000000",
  block: 5000,
  kind: "external",
  txHash: "0x1388",
  tokenId: "100",
});

/** A single NFT, #100, minted at block 10, with an addition at 5000. */
function nftWithAddition() {
  const events = new Map();
  events.set("100", {
    ilEvents: [
      ilEvent(1000_00000000, 2000_00000000, 10),
      ilEvent(500_00000000, 300_00000000, 5000),
    ],
    collectEvents: [],
    dlEvents: [],
  });
  return events;
}

describe("lifetime-hodl", () => {
  describe("_buildChainOrder", () => {
    it("returns single tokenId for no rebalances", () => {
      assert.deepStrictEqual(_buildChainOrder("100", []), ["100"]);
    });

    it("orders oldest to newest with rebalance events", () => {
      const events = [
        { oldTokenId: "10", newTokenId: "20" },
        { oldTokenId: "20", newTokenId: "30" },
      ];
      assert.deepStrictEqual(_buildChainOrder("30", events), [
        "10",
        "20",
        "30",
      ]);
    });
  });

  describe("computeLifetimeHodl", () => {
    const position = { tokenId: "100" };

    it("enters no mint: the position's ledger counts the coins it took", async () => {
      const events = new Map();
      events.set("100", {
        ilEvents: [ilEvent(1000_00000000, 2000_00000000, 10)],
        collectEvents: [],
        dlEvents: [],
      });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position,
      });
      assert.deepStrictEqual(r, { deposits: [] });
    });

    it("enters no rebalance's mint, whatever the wallet received before it", async () => {
      const { events, rebalanceEvents } = twoNftFixture(
        1000_00000000,
        2000_00000000,
        1500_00000000,
        2000_00000000,
      );
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents,
        position,
      });
      assert.deepStrictEqual(r, { deposits: [] });
    });

    it("enters an addition another wallet paid for, at its own block, naming its transaction and its NFT", async () => {
      const r = await computeLifetimeHodl(nftWithAddition(), {
        rebalanceEvents: [],
        position,
        ...readsAdditionAt5000(),
      });
      assert.deepStrictEqual(r.deposits, [ADDITION]);
    });

    it("enters no addition the wallet paid for: the ledger counts its coins", async () => {
      const r = await computeLifetimeHodl(nftWithAddition(), {
        rebalanceEvents: [],
        position,
        ...readsAdditionAt5000(true),
      });
      assert.deepStrictEqual(r.deposits, []);
    });

    it("enters an addition another wallet paid for on the second NFT", async () => {
      const events = new Map();
      events.set("50", {
        ilEvents: [ilEvent(1000_00000000, 2000_00000000, 10)],
        collectEvents: [colEvent(1000_00000000, 2000_00000000, 200)],
        dlEvents: [dlEvent(1000, 150)],
      });
      events.set("100", {
        ilEvents: [
          ilEvent(1000_00000000, 2000_00000000, 210),
          ilEvent(500_00000000, 300_00000000, 5000),
        ],
        collectEvents: [],
        dlEvents: [],
      });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [{ oldTokenId: "50", newTokenId: "100" }],
        position,
        ...readsAdditionAt5000(),
      });
      assert.deepStrictEqual(r.deposits, [ADDITION]);
    });

    it("keeps the price an earlier scan gave the same addition, by its transaction", async () => {
      const r = await computeLifetimeHodl(nftWithAddition(), {
        rebalanceEvents: [],
        position,
        ...readsAdditionAt5000(),
        cachedHodl: {
          deposits: [
            { ...ADDITION, txHash: "0X1388", usd: 42, fallback: true },
            // A saved entry of another kind is not carried over.
            { raw0: "1", raw1: "1", block: 10, kind: "fresh", usd: 9 },
          ],
        },
      });
      assert.deepStrictEqual(r.deposits, [
        { ...ADDITION, usd: 42, fallback: true },
      ]);
    });

    it("stops the scan when the ledger cannot say who paid for an addition", async () => {
      await assert.rejects(
        computeLifetimeHodl(nftWithAddition(), {
          rebalanceEvents: [],
          position,
          walletPaid: () => {
            throw new Error(
              "the position's LP Position Accounting Ledger is built to block 100, short of block 5000",
            );
          },
        }),
        /short of block 5000/,
      );
    });

    it("handles empty events gracefully", async () => {
      const events = new Map();
      events.set("100", { ilEvents: [], collectEvents: [], dlEvents: [] });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position,
      });
      assert.deepStrictEqual(r, { deposits: [] });
    });
  });

  describe("_lifetimeAmounts in bot-pnl-il", () => {
    it("is the coins put in less those taken out, from a current ledger", () => {
      const { _lifetimeAmounts } = require("../src/bot/bot-pnl-il");
      const held = { amount0: 100, amount1: 50 };
      assert.deepStrictEqual(_lifetimeAmounts({ current: true, held }), held);
    });

    it("is none while the ledger is not current, with no fallback to a guess", () => {
      const { _lifetimeAmounts } = require("../src/bot/bot-pnl-il");
      assert.strictEqual(_lifetimeAmounts({ current: false }), null);
      assert.strictEqual(_lifetimeAmounts(undefined), null);
    });

    it("_ilFor returns undefined when amounts are zero", () => {
      const { _ilFor } = require("../src/bot/bot-pnl-il");
      assert.strictEqual(_ilFor(100, 0, 0, 1, 1), undefined);
    });

    it("_ilFor computes HODL IL", () => {
      const { _ilFor } = require("../src/bot/bot-pnl-il");
      assert.strictEqual(_ilFor(100, 50, 50, 1, 1), 0);
    });

    it("_maxAmount picks larger value", () => {
      const { _maxAmount } = require("../src/bot/bot-pnl-updater");
      assert.strictEqual(_maxAmount(10, 5), 10);
      assert.strictEqual(_maxAmount(3, 7), 7);
    });
  });
});

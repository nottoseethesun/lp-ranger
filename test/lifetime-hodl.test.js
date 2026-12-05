"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  computeLifetimeHodl,
  _buildChainOrder,
  _freshDeposits,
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
 * The wallet's ledgers, as the tally asks them for a window's deposits:
 * those of `deposits` after block `after`, through block `through`
 * (`depositsIn`, src/bot/lp-position-accounting-ledger-reads.js).
 *
 * @param {object[]} deposits  `{txHash, block, raw0, raw1}`, bigints.
 * @returns {(after: number, through: number) => object[]}
 */
function ledgersHolding(deposits) {
  return (after, through) =>
    deposits.filter((d) => d.block > after && d.block <= through);
}

/**
 * What the tally asks to judge an addition to an NFT after its mint: the
 * position's ledger, which says another wallet paid for the addition at
 * block 5000 (transaction `0x1388`), and the wallet's ledgers, which
 * hold no deposit.
 */
function readsAdditionAt5000() {
  return {
    walletAddress: "0xWallet",
    depositsIn: ledgersHolding([]),
    walletPaid: (txHash) => {
      assert.equal(txHash, "0x1388");
      return false;
    },
  };
}

/** The pool's coins. */
const COINS = { token0: "0xToken0", token1: "0xToken1" };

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
    const pos8 = { tokenId: "100", decimals0: 8, decimals1: 8 };

    it("single NFT, original deposit only", async () => {
      const events = new Map();
      events.set("100", {
        ilEvents: [ilEvent(1000_00000000, 2000_00000000, 10)],
        collectEvents: [],
        dlEvents: [],
      });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position: pos8,
      });
      assert.strictEqual(r.amount0, 1000);
      assert.strictEqual(r.amount1, 2000);
    });

    it("single NFT + an addition another wallet paid for", async () => {
      const events = new Map();
      events.set("100", {
        ilEvents: [
          ilEvent(1000_00000000, 2000_00000000, 10),
          ilEvent(500_00000000, 800_00000000, 5000),
        ],
        collectEvents: [],
        dlEvents: [],
      });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position: { ...pos8, ...COINS },
        ...readsAdditionAt5000(),
      });
      assert.strictEqual(r.amount0, 1500);
      assert.strictEqual(r.amount1, 2800);
    });

    it("two NFTs, no fresh deposits — no ledgers given", async () => {
      const { events, rebalanceEvents } = twoNftFixture(
        1000_00000000,
        2000_00000000,
        1000_00000000,
        2000_00000000,
      );
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents,
        position: pos8,
      });
      assert.strictEqual(r.amount0, 1000);
      assert.strictEqual(r.amount1, 2000);
    });

    it("rebalance with no fresh capital (the ledgers hold no deposit)", async () => {
      const { events, rebalanceEvents } = twoNftFixture(
        1000_00000000,
        2000_00000000,
        1000_00000000,
        2000_00000000,
      );
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents,
        position: { ...pos8, ...COINS },
        walletAddress: "0xWallet",
        depositsIn: ledgersHolding([]),
      });
      assert.strictEqual(r.amount0, 1000);
      assert.strictEqual(r.amount1, 2000);
    });

    it("rebalance with a deposit before the drain", async () => {
      // 500 token0 deposited between prev mint (block 10) and next mint (block 210)
      const { events, rebalanceEvents } = twoNftFixture(
        1000_00000000,
        2000_00000000,
        1500_00000000,
        2000_00000000,
      );
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents,
        position: { ...pos8, ...COINS },
        walletAddress: "0xWallet",
        depositsIn: ledgersHolding([
          { txHash: "0xdep1", block: 50, raw0: 500_00000000n, raw1: 0n },
        ]),
      });
      assert.strictEqual(r.amount0, 1500);
      assert.strictEqual(r.amount1, 2000);
    });

    it("rebalance with a deposit between the drain and the mint", async () => {
      const { events, rebalanceEvents } = twoNftFixture(
        1000_00000000,
        2000_00000000,
        1300_00000000,
        2000_00000000,
      );
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents,
        position: { ...pos8, ...COINS },
        walletAddress: "0xWallet",
        depositsIn: ledgersHolding([
          { txHash: "0xdeposit1", block: 205, raw0: 300_00000000n, raw1: 0n },
        ]),
      });
      assert.strictEqual(r.amount0, 1300);
      assert.strictEqual(r.amount1, 2000);
    });

    it("stops the scan when the ledgers fall short of a window", async () => {
      const { events, rebalanceEvents } = twoNftFixture(1, 1, 1, 1);
      await assert.rejects(
        computeLifetimeHodl(events, {
          rebalanceEvents,
          position: { ...pos8, ...COINS },
          walletAddress: "0xWallet",
          depositsIn: () => {
            throw new Error(
              "the wallet's LP Position Accounting Ledgers are built to block 100, short of block 210",
            );
          },
        }),
        /short of block 210/,
      );
    });

    it("an addition another wallet paid for, on the second NFT", async () => {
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
        position: { ...pos8, ...COINS },
        ...readsAdditionAt5000(),
      });
      assert.strictEqual(r.amount0, 1500);
      assert.strictEqual(r.amount1, 2300);
    });

    it("tags each deposit: the wallet's coins at a mint, or added to an NFT", async () => {
      /*-
       *  A rebalance's Activity Log figures set aside only the wallet's
       *  coins that went into its mint, so the tag tells them apart from
       *  an addition another wallet paid for, here to the new NFT after a
       *  rebalance whose mint took in none. The addition is at its own
       *  block, naming its transaction (src/bot/rebalance-activity-figures.js).
       */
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
        position: { ...pos8, ...COINS },
        ...readsAdditionAt5000(),
      });
      assert.deepStrictEqual(r.deposits, [
        {
          raw0: "100000000000",
          raw1: "200000000000",
          block: 10,
          kind: "fresh",
        },
        {
          raw0: "50000000000",
          raw1: "30000000000",
          block: 5000,
          kind: "external",
          txHash: "0x1388",
          tokenId: "100",
        },
      ]);
    });

    it("does not duplicate deposits from cached entries", async () => {
      const events = new Map();
      events.set("100", {
        ilEvents: [ilEvent(1000_00000000, 2000_00000000, 10)],
        collectEvents: [],
        dlEvents: [],
      });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position: pos8,
        cachedFreshDeposits: {
          raw0: "0",
          raw1: "0",
          lastBlock: 10,
          deposits: [{ raw0: "100000000000", raw1: "200000000000", block: 10 }],
        },
      });
      assert.strictEqual(r.deposits.length, 1);
      assert.strictEqual(r.amount0, 1000);
      assert.strictEqual(r.amount1, 2000);
    });

    it("handles empty events gracefully", async () => {
      const events = new Map();
      events.set("100", { ilEvents: [], collectEvents: [], dlEvents: [] });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position: pos8,
      });
      assert.strictEqual(r.amount0, 0);
      assert.strictEqual(r.amount1, 0);
    });

    it("uses position decimals for conversion", async () => {
      const events = new Map();
      events.set("100", {
        ilEvents: [ilEvent("1000000000000000000", "2000000000000000000", 10)],
        collectEvents: [],
        dlEvents: [],
      });
      const r = await computeLifetimeHodl(events, {
        rebalanceEvents: [],
        position: { tokenId: "100", decimals0: 18, decimals1: 18 },
      });
      assert.strictEqual(r.amount0, 1);
      assert.strictEqual(r.amount1, 2);
    });
  });

  describe("_freshDeposits", () => {
    it("takes the deposits after the previous mint, through this one, from the ledgers", () => {
      const asked = [];
      const depositsIn = (after, through) => {
        asked.push([after, through]);
        return ledgersHolding([
          { txHash: "0xdep1", block: 105, raw0: 500n, raw1: 0n },
          { txHash: "0xlate", block: 211, raw0: 9n, raw1: 0n },
        ])(after, through);
      };
      const { f0, f1, entries } = _freshDeposits(depositsIn, 100, 210);
      assert.deepStrictEqual(asked, [[100, 210]]);
      assert.strictEqual(f0, 500n);
      assert.strictEqual(f1, 0n);
      assert.deepStrictEqual(entries, [
        { raw0: "500", raw1: "0", block: 105, kind: "fresh", txHash: "0xdep1" },
      ]);
    });

    it("returns zero when the window holds no deposit", () => {
      const { f0, f1 } = _freshDeposits(ledgersHolding([]), 100, 210);
      assert.strictEqual(f0, 0n);
      assert.strictEqual(f1, 0n);
    });
  });

  describe("_lifetimeAmounts in bot-pnl-il", () => {
    it("prefers lifetimeHodlAmounts over closedEpochs[0]", () => {
      const { _lifetimeAmounts } = require("../src/bot/bot-pnl-il");
      const deps = {
        _botState: {
          lifetimeHodlAmounts: { amount0: 100, amount1: 50 },
          hodlBaseline: { hodlAmount0: 5, hodlAmount1: 3 },
        },
      };
      const snap = { closedEpochs: [{ hodlAmount0: 30, hodlAmount1: 15 }] };
      const { a0, a1 } = _lifetimeAmounts(deps, snap);
      assert.strictEqual(a0, 100);
      assert.strictEqual(a1, 50);
    });

    it("falls back to closedEpochs[0] when no lifetimeHodlAmounts", () => {
      const { _lifetimeAmounts } = require("../src/bot/bot-pnl-il");
      const deps = {
        _botState: { hodlBaseline: { hodlAmount0: 5, hodlAmount1: 3 } },
      };
      const snap = { closedEpochs: [{ hodlAmount0: 30, hodlAmount1: 15 }] };
      const { a0, a1 } = _lifetimeAmounts(deps, snap);
      assert.strictEqual(a0, 30);
      assert.strictEqual(a1, 15);
    });

    it("uses scan amounts even when baseline is larger", () => {
      const { _lifetimeAmounts } = require("../src/bot/bot-pnl-il");
      const deps = {
        _botState: {
          lifetimeHodlAmounts: { amount0: 50, amount1: 30 },
          hodlBaseline: { hodlAmount0: 200, hodlAmount1: 100 },
        },
      };
      const { a0, a1 } = _lifetimeAmounts(deps, { closedEpochs: [] });
      assert.strictEqual(a0, 50);
      assert.strictEqual(a1, 30);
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

    it("returns zeros when no data available", () => {
      const { _lifetimeAmounts } = require("../src/bot/bot-pnl-il");
      const { a0, a1 } = _lifetimeAmounts(
        { _botState: {} },
        { closedEpochs: [] },
      );
      assert.strictEqual(a0, 0);
      assert.strictEqual(a1, 0);
    });
  });
});

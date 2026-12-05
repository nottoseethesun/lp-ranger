/**
 * @file test/bot-cycle-residual.test.js
 * @description Tests for src/bot/bot-cycle-residual.js — the Automatic
 *   Residual Cleanup: it measures the wallet's whole balance of the
 *   pool's two coins, whoever's they are (`deps._walletPoolCoinsUsd`, read
 *   once by the poll), against the position's value, and reads the wallet
 *   again once its rebalance holds the lock.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("assert");
const {
  checkResidualCleanup,
  confirmResidualCleanup,
  cancelResidualCleanup,
  classifyTrigger: _classifyTrigger,
  updateCleanupState: _updateCleanupState,
  TUNABLES,
} = require("../src/bot/bot-cycle-residual");

/**
 * Build a deps object with a fresh botState, a throttle mock, and the
 * wallet's coins of the pool as this poll valued them.
 */
function mkDeps(overrides = {}) {
  const state = {
    lastRebalanceAt: Date.now() - TUNABLES.delayMs - 1000,
    rebalanceInProgress: false,
    residualCleanupUsed: false,
    rebalancePaused: false,
    forceRebalance: false,
    ...(overrides.state || {}),
  };
  const throttle = {
    canRebalance: () => ({ allowed: true, msUntilAllowed: 0, reason: "ok" }),
    ...(overrides.throttle || {}),
  };
  const emitted = [];
  return {
    _botState: state,
    throttle,
    updateBotState: (patch) => emitted.push(patch),
    _emitted: emitted,
    _walletPoolCoinsUsd: overrides.wallet === undefined ? 10 : overrides.wallet,
    ...overrides.extra,
  };
}

/** This poll's P&L snapshot: the position's value. */
function mkSnap({ lp = 90 } = {}) {
  return { currentValue: lp };
}

describe("bot-cycle-residual: checkResidualCleanup", () => {
  it("arms cleanup when all gates pass and the wallet's coins exceed the threshold", () => {
    const deps = mkDeps({ wallet: 10 });
    const fired = checkResidualCleanup(deps, mkSnap({ lp: 90 })); // 10/100 = 10% > 5%
    assert.strictEqual(fired, true);
    assert.strictEqual(deps._botState.forceRebalance, true);
    assert.strictEqual(deps._botState.residualCleanupInProgress, true);
    assert.ok(
      deps._emitted.some((p) => p.residualCleanupInProgress === true),
      "emits residualCleanupInProgress via updateBotState",
    );
  });

  it("measures the wallet's whole balance, not the position's own Wallet Residual", () => {
    /*- The position's ledger holds $1 of the wallet's coins; the rest is a
     *  deposit still waiting and another position's coins, which its mint
     *  would sweep in too. */
    const deps = mkDeps({ wallet: 20 });
    const snap = { currentValue: 80, residualValueUsd: 1 };
    assert.strictEqual(checkResidualCleanup(deps, snap), true);
  });

  it("does NOT arm when the wallet's coins are at or below the threshold", () => {
    // 5/105 = ~4.76% which is below the 5% threshold default
    const deps = mkDeps({ wallet: 5 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 100 })), false);
    assert.strictEqual(deps._botState.residualCleanupInProgress, undefined);
  });

  it("does NOT arm when this poll could not value the wallet's coins", () => {
    const deps = mkDeps({ wallet: null });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 10 })), false);
    assert.strictEqual(deps._botState.forceRebalance, false);
  });

  it("does NOT arm when lastRebalanceAt is within the delay window", () => {
    const deps = mkDeps({
      state: { lastRebalanceAt: Date.now() - 1000 },
      wallet: 50,
    });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
  });

  it("does NOT arm when lastRebalanceAt is missing", () => {
    const deps = mkDeps({ state: { lastRebalanceAt: 0 }, wallet: 50 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
  });

  it("does NOT arm while residualCleanupUsed is set (no back-to-back)", () => {
    const deps = mkDeps({ state: { residualCleanupUsed: true }, wallet: 50 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
  });

  it("does NOT arm while rebalanceInProgress", () => {
    const deps = mkDeps({ state: { rebalanceInProgress: true }, wallet: 50 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
  });

  it("does NOT arm while rebalancePaused", () => {
    const deps = mkDeps({ state: { rebalancePaused: true }, wallet: 50 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
  });

  it("does NOT arm when forceRebalance is already set (manual pending)", () => {
    const deps = mkDeps({ state: { forceRebalance: true }, wallet: 50 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
    // Must not set residualCleanupInProgress on an existing manual request.
    assert.strictEqual(deps._botState.residualCleanupInProgress, undefined);
  });

  it("does NOT arm when throttle blocks", () => {
    const deps = mkDeps({
      wallet: 50,
      throttle: {
        canRebalance: () => ({
          allowed: false,
          msUntilAllowed: 5000,
          reason: "min_interval",
        }),
      },
    });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 50 })), false);
  });

  it("does NOT arm when snap is null", () => {
    const deps = mkDeps();
    assert.strictEqual(checkResidualCleanup(deps, null), false);
  });

  it("does NOT arm when currentValue is zero (drained position)", () => {
    const deps = mkDeps({ wallet: 10 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 0 })), false);
  });

  it("does NOT arm when the wallet holds none of the pool's coins", () => {
    const deps = mkDeps({ wallet: 0 });
    assert.strictEqual(checkResidualCleanup(deps, mkSnap({ lp: 100 })), false);
  });
});

describe("bot-cycle-residual: confirmResidualCleanup", () => {
  const TOKEN0 = "0x" + "aa".repeat(20);
  const TOKEN1 = "0x" + "bb".repeat(20);

  /*- Minimal ethers-like stub: new Contract(addr, abi, provider) returns
   *  an object whose balanceOf() resolves to the balance given for addr. */
  function mkEthers(balances) {
    return {
      Contract: function (addr) {
        this.balanceOf = async () => {
          if (balances instanceof Error) throw balances;
          return balances[addr] ?? 0n;
        };
      },
    };
  }

  /** The cleanup's deps, with this poll's prices. */
  function mkConfirmDeps({ price0 = 2, price1 = 3 } = {}) {
    return {
      provider: {},
      signer: { getAddress: async () => "0x" + "11".repeat(20) },
      position: { token0: TOKEN0, token1: TOKEN1 },
      _lastPrice0: price0,
      _lastPrice1: price1,
    };
  }

  const POOL = { decimals0: 0, decimals1: 0 };

  it("sends the cleanup when the wallet read again still holds coins enough", async () => {
    // 5 × $2 + 2 × $3 = $16; 16 / (16 + 84) = 16% > 5%
    const ethersLib = mkEthers({ [TOKEN0]: 5n, [TOKEN1]: 2n });
    const send = await confirmResidualCleanup(
      mkConfirmDeps(),
      ethersLib,
      POOL,
      mkSnap({ lp: 84 }),
    );
    assert.strictEqual(send, true);
  });

  it("sends no cleanup when the coins left the wallet after it armed", async () => {
    // $2 / ($2 + $98) = 2%, at or below the threshold
    const ethersLib = mkEthers({ [TOKEN0]: 1n });
    const send = await confirmResidualCleanup(
      mkConfirmDeps(),
      ethersLib,
      POOL,
      mkSnap({ lp: 98 }),
    );
    assert.strictEqual(send, false);
  });

  it("sends no cleanup when the wallet cannot be read again", async () => {
    const ethersLib = mkEthers(new Error("rpc down"));
    const send = await confirmResidualCleanup(
      mkConfirmDeps(),
      ethersLib,
      POOL,
      mkSnap({ lp: 10 }),
    );
    assert.strictEqual(send, false);
  });

  it("sends no cleanup when a coin the wallet holds has no price", async () => {
    const ethersLib = mkEthers({ [TOKEN0]: 50n, [TOKEN1]: 50n });
    const send = await confirmResidualCleanup(
      mkConfirmDeps({ price1: 0 }),
      ethersLib,
      POOL,
      mkSnap({ lp: 10 }),
    );
    assert.strictEqual(send, false);
  });
});

describe("bot-cycle-residual: cancelResidualCleanup", () => {
  it("takes an armed cleanup down, and tells the dashboard", () => {
    const state = { residualCleanupInProgress: true };
    const emitted = [];
    cancelResidualCleanup(state, (p) => emitted.push(p));
    assert.strictEqual(state.residualCleanupInProgress, false);
    assert.deepStrictEqual(emitted, [{ residualCleanupInProgress: false }]);
    assert.strictEqual(state.residualCleanupUsed, undefined, "not used");
  });

  it("does nothing when no cleanup is armed", () => {
    const state = {};
    const emitted = [];
    cancelResidualCleanup(state, (p) => emitted.push(p));
    assert.deepStrictEqual(emitted, []);
  });
});

describe("bot-cycle: _classifyTrigger", () => {
  it("classifies residual-cleanup when residualCleanupInProgress is set", () => {
    assert.strictEqual(
      _classifyTrigger({
        residualCleanupInProgress: true,
        forceRebalance: true,
      }),
      "residual-cleanup",
    );
  });

  it("classifies manual when forceRebalance without cleanup-in-progress", () => {
    assert.strictEqual(_classifyTrigger({ forceRebalance: true }), "manual");
  });

  it("classifies out-of-range by default", () => {
    assert.strictEqual(_classifyTrigger({}), "out-of-range");
    assert.strictEqual(_classifyTrigger(null), "out-of-range");
  });
});

describe("bot-cycle: _updateCleanupState", () => {
  it("on normal rebalance success: clears used flag, stamps lastRebalanceAt, clears in-progress", () => {
    const state = {
      residualCleanupInProgress: false,
      residualCleanupUsed: true,
      lastRebalanceAt: 123,
    };
    const emitted = [];
    _updateCleanupState(state, "out-of-range", (p) => emitted.push(p));
    assert.strictEqual(state.residualCleanupUsed, false);
    assert.ok(state.lastRebalanceAt > 123, "lastRebalanceAt refreshed");
  });

  it("on manual rebalance success: also clears used flag, stamps lastRebalanceAt", () => {
    const state = { residualCleanupUsed: true, lastRebalanceAt: 123 };
    _updateCleanupState(state, "manual", () => {});
    assert.strictEqual(state.residualCleanupUsed, false);
    assert.ok(state.lastRebalanceAt > 123);
  });

  it("on cleanup rebalance success: sets used flag, does NOT refresh lastRebalanceAt", () => {
    const state = {
      residualCleanupInProgress: true,
      residualCleanupUsed: false,
      lastRebalanceAt: 123,
    };
    const emitted = [];
    _updateCleanupState(state, "residual-cleanup", (p) => emitted.push(p));
    assert.strictEqual(state.residualCleanupUsed, true);
    assert.strictEqual(
      state.lastRebalanceAt,
      123,
      "lastRebalanceAt preserved (cleanup cannot re-arm against own baseline)",
    );
    assert.strictEqual(state.residualCleanupInProgress, false);
    assert.ok(
      emitted.some((p) => p.residualCleanupInProgress === false),
      "clears residualCleanupInProgress via emit",
    );
  });
});

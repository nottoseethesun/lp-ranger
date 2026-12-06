"use strict";

/**
 * @file test/lifetime-figures-saved.test.js
 * @description When a restart finds the Lifetime figures saved, so it reads
 *   nothing from the chain, and when it reports the position ready.
 *
 *   `_scanLifetimePoolData` has nothing to compute, and returns without a
 *   chain read, only when three results are saved: the pool's Lifetime
 *   results (the additions another wallet paid for), the compound total,
 *   and a price on every addition (`lifetimeFiguresSaved`). Total Lifetime
 *   Deposit is no record: the position's LP Position Accounting Ledger
 *   gives it at each poll, so readiness asks the ledger (`ledgerReady`).
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  createPerPositionBotState,
  updatePositionState,
  getAllPositionBotStates,
  PERSISTED_STATE_KEYS,
} = require("../src/bot/position-states");
const { readConfigValue } = require("../src/lib/bot-config-v2");
const {
  lifetimeFiguresSaved,
  _resolveDiskState,
} = require("../src/bot/bot-recorder-lifetime");
const {
  state: harness,
  resetState,
  installMocks,
  restoreMocks,
  makePosition,
} = require("./helpers/bot-recorder-lifetime-mocks");

const KEY =
  "pulsechain-0x4e44847675763D5540B32Bee8a713CfDcb4bE61A-" +
  "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2-164418";

let dir;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lifetime-saved-"));
});
after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  getAllPositionBotStates().delete(KEY);
});

/** A disk config with a managed slot, as Manage leaves it. */
function freshConfig() {
  return { global: {}, positions: { [KEY]: { status: "running" } } };
}

/** Minimal position manager: updatePositionState only needs these. */
const mgr = { migrateKey: () => {} };

/** Bot state wired to read config the way `bot-state-init.js` wires it. */
function botStateReading(cfg) {
  return { _getConfig: (k) => readConfigValue(cfg, KEY, k) };
}

/** An addition another wallet paid for, priced or not. */
const addition = (usd) => ({
  raw0: "1",
  raw1: "1",
  block: 50,
  kind: "external",
  txHash: "0x" + "ab".repeat(32),
  ...(usd === undefined ? {} : { usd }),
});

describe("PERSISTED_STATE_KEYS", () => {
  it("holds no Total Lifetime Deposit: the position's ledger gives it at each poll", () => {
    assert.equal(
      PERSISTED_STATE_KEYS.includes("totalLifetimeDepositUsd"),
      false,
    );
    assert.equal(PERSISTED_STATE_KEYS.includes("depositUsedFallback"), false);
  });

  it("round-trips every persisted key", () => {
    /*- One list drives both directions, so anything saved comes back. */
    const saved = {};
    for (const [i, k] of PERSISTED_STATE_KEYS.entries()) saved[k] = `v${i}`;
    const st = createPerPositionBotState({}, saved);
    for (const k of PERSISTED_STATE_KEYS) assert.equal(st[k], saved[k], k);
  });
});

describe("a restart finds the lifetime figures saved", () => {
  it("sees the compound total on disk once the bot has reported it", () => {
    const cfg = freshConfig();
    updatePositionState(
      { current: KEY },
      { compoundedAmount0: 1111.16 },
      cfg,
      mgr,
      dir,
    );
    assert.equal(
      _resolveDiskState(botStateReading(cfg), null).hasCompoundData,
      true,
    );
  });

  const saved = { cachedHodl: { deposits: [] }, hasCompoundData: true };

  it("counts them as saved when the results, the compounds and every addition's price are there", () => {
    assert.equal(
      lifetimeFiguresSaved({ ...saved, additionsPriced: true }),
      true,
    );
  });

  it("does not while an addition has no price", () => {
    assert.equal(
      lifetimeFiguresSaved({ ...saved, additionsPriced: false }),
      false,
    );
  });

  it("does not while no results or no compound total are saved", () => {
    const priced = { ...saved, additionsPriced: true };
    assert.equal(lifetimeFiguresSaved({ ...priced, cachedHodl: null }), false);
    assert.equal(
      lifetimeFiguresSaved({ ...priced, hasCompoundData: false }),
      false,
    );
  });
});

describe("the additions' prices, as the saved results hold them", () => {
  /*- `_resolveDiskState` reads the results from the epoch cache; the
   *  harness's stand-in hands them in. */
  before(() => {
    resetState();
    installMocks();
  });
  after(restoreMocks);

  const priced = (cachedHodl) => {
    harness.cachedHodl = cachedHodl;
    const {
      _resolveDiskState: resolve,
    } = require("../src/bot/bot-recorder-lifetime");
    return resolve({ _getConfig: () => undefined }, "epoch-key")
      .additionsPriced;
  };

  it("are there when every addition holds its dollar value, or there is none", () => {
    assert.equal(priced({ deposits: [addition(12.5), addition(3)] }), true);
    assert.equal(priced({ deposits: [] }), true);
  });

  it("are not while one has no price, or a price of nothing", () => {
    assert.equal(priced({ deposits: [addition(12.5), addition()] }), false);
    assert.equal(priced({ deposits: [addition(0)] }), false);
    assert.equal(priced(null), false);
  });
});

describe("a restart with every figure saved", () => {
  /*-
   *  Through the real restore and scan: nothing is read from the chain,
   *  and the position is reported ready once its ledger can give its
   *  Lifetime figures, not before.
   */
  let scan;
  before(() => {
    resetState();
    installMocks();
    scan = require("../src/bot/bot-recorder-lifetime")._scanLifetimePoolData;
  });
  after(restoreMocks);

  /** A restarted state with the compound total saved. */
  function restarted() {
    const cfg = freshConfig();
    updatePositionState(
      { current: KEY },
      { compoundedAmount0: 1111.16 },
      cfg,
      mgr,
      dir,
    );
    const st = createPerPositionBotState({}, cfg.positions[KEY]);
    Object.assign(st, botStateReading(cfg));
    return st;
  }

  const run = (st) =>
    scan(
      { ...makePosition(), tokenId: "164418" },
      st,
      () => {},
      [],
      "0xW",
      null,
      "epoch-key",
    );

  it("reads nothing and reports the position ready", async () => {
    harness.cachedHodl = { deposits: [addition(12.5)], poolAddress: "0xP" };
    harness.ledgerReady = true;
    const st = restarted();
    assert.equal(st.lifetimeScanComplete, false, "a fresh state");
    await run(st);
    assert.equal(harness.scanCalled, false, "no chain read");
    assert.equal(st.lifetimeScanComplete, true);
  });

  it("reads nothing, and stays on Syncing while the position's ledger cannot give its Lifetime figures", async () => {
    harness.cachedHodl = { deposits: [], poolAddress: "0xP" };
    harness.ledgerReady = false;
    const st = restarted();
    await run(st);
    assert.equal(harness.scanCalled, false, "no chain read");
    assert.equal(st.lifetimeScanComplete, false);
  });
});

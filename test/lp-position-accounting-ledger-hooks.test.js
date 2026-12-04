"use strict";

/**
 * @file test/lp-position-accounting-ledger-hooks.test.js
 * @description Where the LP Position Accounting Ledgers meet the rest of
 *   the bot: the three places a ledger's file is built, renamed or
 *   deleted.
 *
 *   - **The end of a scan pass** builds the wallet's ledgers
 *     (src/bot/bot-recorder.js), once the Lifetime scan has left the
 *     position's pool and first mint on its state, and before the
 *     Rebalance entries' figures are finished.
 *   - **A rebalance** gives a position a new NFT and so a new key, and
 *     its ledger's file follows it (src/bot/position-states.js).
 *   - **Reload Current Position** deletes the position's ledger, so the
 *     scan it starts builds the wallet's ledgers again from the
 *     blockchain (src/bot/reload-position.js).
 *
 *   The pass's steps are stand-ins that note the order they ran in, so
 *   nothing here reaches the chain. The ledgers' folder is the test
 *   process's own (src/lib/scan-cache-dir.js).
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const {
  compositeKey,
  addManagedPosition,
  getPositionConfig,
} = require("../src/lib/bot-config-v2");
const {
  ledgersDir,
  ledgerPath,
  emptyLedger,
  readLedger,
  writeLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  updatePositionState,
  createPerPositionBotState,
  getAllPositionBotStates,
} = require("../src/bot/position-states");
const { createReloadPosition } = require("../src/bot/reload-position");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const keyOf = (tokenId) => compositeKey("pulsechain", WALLET, MANAGER, tokenId);

/** A ledger built to block 500, with one entry. */
const ledger = () => ({
  ...emptyLedger(500),
  entries: [
    {
      kind: "foundInWallet",
      block: 100,
      txHash: "0x" + "ab".repeat(32),
      coin: "0xA1077a294dDE1B09bB078844df40758a5D0f9a27",
      amount: "1000",
    },
  ],
});

/** Remove a ledger a case wrote, so the next case starts without it. */
function forget(...keys) {
  for (const key of keys) fs.rmSync(ledgerPath(key), { force: true });
}

describe("the end of a scan pass", () => {
  let restoreLog = () => {};
  let restoreRequire = () => {};

  afterEach(() => {
    restoreRequire();
    restoreLog();
  });

  /**
   * The scan pass, with its steps replaced by stand-ins that note the
   * order they ran in, and what the ledgers' build was handed.
   */
  function loadPass() {
    const ran = { order: [], build: null };
    const stubs = {
      "./rebalancer-pools": {
        getPoolState: async () => ({ poolAddress: "0xPOOL" }),
      },
      "./pool-scanner": {
        scanPoolHistory: async () => [],
        updateCachedEvents: async () => {},
      },
      "./epoch-reconstructor": { reconstructEpochs: async () => 0 },
      "./liquidity-pair-details": {
        ensureInitialResidualData: async () => null,
      },
      "./shared-chain-read": {
        prepareSharedRead: () => null,
        epochEventsFrom: () => undefined,
      },
      "./bot-recorder-lifetime": {
        _scanLifetimePoolData: async () => ran.order.push("lifetime scan"),
        scanLogCtx: () => ({}),
      },
      "./lp-position-accounting-ledger-build": {
        buildWalletLedgers: async (o) => {
          ran.order.push("ledgers");
          ran.build = o;
          return { built: false };
        },
      },
      "./bot-rebalance-figures": {
        finishPassRebalanceFigures: async () => ran.order.push("figures"),
      },
    };
    /*-
     *  TEST-ONLY swap: bot-recorder.js takes each of its steps by
     *  `require` as it loads, and the pass takes none as a parameter.
     */
    const realRequire = Module.prototype.require;
    Module.prototype.require = function (id) {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      return realRequire.apply(this, arguments);
    };
    restoreRequire = () => {
      Module.prototype.require = realRequire;
    };
    restoreLog = _setSinkForTests({ log: () => {}, warn: () => {} });
    const file = require.resolve("../src/bot/bot-recorder");
    delete require.cache[file];
    try {
      return { scan: require(file)._scanAndReconstruct, ran };
    } finally {
      delete require.cache[file];
    }
  }

  /** Run one pass for a position with this bot state. */
  function pass(scan, botState, provider, ethersLib) {
    const position = {
      tokenId: "300",
      token0: "0xA",
      token1: "0xB",
      fee: 3000,
    };
    return scan(
      provider,
      ethersLib,
      WALLET,
      position,
      null,
      [],
      (patch) => Object.assign(botState, patch),
      null,
      null,
      botState,
      "epoch-key",
    );
  }

  it("builds the wallet's ledgers after the Lifetime scan and before the Rebalance entries' figures", async () => {
    const { scan, ran } = loadPass();
    const other = { running: true };
    const botState = { _walletDepositStates: () => [botState, other] };
    const provider = { name: "the pass's provider" };
    const ethersLib = { name: "the pass's ethers" };

    await pass(scan, botState, provider, ethersLib);

    assert.deepEqual(ran.order, ["lifetime scan", "ledgers", "figures"]);
    // Every running position of the wallet, this one first.
    assert.deepEqual(ran.build.states, [botState, other]);
    assert.equal(ran.build.wallet, WALLET);
    assert.equal(ran.build.provider, provider);
    assert.equal(ran.build.ethersLib, ethersLib);
  });

  it("builds for the position alone when it cannot see the wallet's others", async () => {
    const { scan, ran } = loadPass();
    const botState = {};
    await pass(scan, botState, {}, {});
    assert.deepEqual(ran.build.states, [botState]);
  });
});

describe("a rebalance that gives a position a new NFT", () => {
  it("moves the position's ledger to its new key with it", () => {
    const dir = makeTestTempFolder("ledger-key-move");
    const [oldKey, newKey] = [keyOf("100"), keyOf("200")];
    forget(oldKey, newKey);
    writeLedger(oldKey, ledger());
    const diskConfig = { global: {}, positions: {} };
    addManagedPosition(diskConfig, oldKey);
    const state = createPerPositionBotState(
      diskConfig.global,
      getPositionConfig(diskConfig, oldKey),
    );
    getAllPositionBotStates().set(oldKey, state);
    const keyRef = { current: oldKey };
    const restoreLog = _setSinkForTests({ log: () => {} });
    try {
      updatePositionState(
        keyRef,
        { activePositionId: "200" },
        diskConfig,
        { migrateKey: () => {} },
        dir,
      );
    } finally {
      restoreLog();
      getAllPositionBotStates().delete(newKey);
    }

    assert.equal(keyRef.current, newKey);
    assert.equal(readLedger(oldKey), null);
    assert.deepEqual(readLedger(newKey), ledger());
    forget(newKey);
  });

  it("moves no file for a position that has no ledger yet", () => {
    const dir = makeTestTempFolder("ledger-key-move-none");
    const [oldKey, newKey] = [keyOf("300"), keyOf("400")];
    forget(oldKey, newKey);
    const diskConfig = { global: {}, positions: {} };
    addManagedPosition(diskConfig, oldKey);
    getAllPositionBotStates().set(oldKey, {});
    const keyRef = { current: oldKey };
    const restoreLog = _setSinkForTests({ log: () => {} });
    try {
      updatePositionState(
        keyRef,
        { activePositionId: "400" },
        diskConfig,
        { migrateKey: () => {} },
        dir,
      );
    } finally {
      restoreLog();
      getAllPositionBotStates().delete(newKey);
    }
    assert.equal(keyRef.current, newKey);
    assert.equal(readLedger(newKey), null);
  });
});

describe("Reload Current Position", () => {
  it("deletes the position's ledger, and leaves the wallet's others for the scan to build again", () => {
    const [reloaded, other] = [keyOf("161973"), keyOf("161974")];
    forget(reloaded, other);
    writeLedger(reloaded, ledger());
    writeLedger(other, ledger());
    const position = {
      tokenId: "161973",
      token0: "0x0000000000000000000000000000000000000A11",
      token1: "0x0000000000000000000000000000000000000A12",
      fee: 10000,
    };
    let scans = 0;
    const state = {
      activePosition: position,
      _triggerScan: async () => {
        scans += 1;
      },
    };
    const reload = createReloadPosition({
      getAllPositionBotStates: () => new Map([[reloaded, state]]),
      positionMgr: {
        get: (key) => ({ key }),
        getPosition: () => position,
        getAll: () => [],
      },
      walletManager: { getAddress: () => WALLET },
      diskConfig: { global: {}, positions: {} },
    });
    const restoreLog = _setSinkForTests({ log: () => {}, warn: () => {} });
    let answer;
    try {
      answer = reload({ positionKey: reloaded });
    } finally {
      restoreLog();
    }

    assert.equal(answer.ok, true, JSON.stringify(answer));
    assert.equal(scans, 1, "the scan that builds it again was started");
    assert.equal(readLedger(reloaded), null);
    assert.deepEqual(readLedger(other), ledger());
    assert.ok(fs.existsSync(ledgersDir()));
    forget(other);
  });
});

"use strict";

/**
 * @file test/lp-position-accounting-ledger-hooks.test.js
 * @description Where the LP Position Accounting Ledgers meet the rest of
 *   the bot: the three places a ledger's file is built, renamed or
 *   deleted.
 *
 *   - **A scan pass** hands its Lifetime scan the build of the wallet's
 *     ledgers, for every position saved as managed on the wallet, as that
 *     scan's first step (src/bot/bot-recorder.js); the Rebalance entries'
 *     figures are finished after it.
 *   - **A rebalance** gives a position a new NFT and so a new key, and
 *     its ledger's file follows it (src/bot/position-states.js).
 *   - **Reload Current Position** marks the position's ledger to be built
 *     again, so the scan it starts builds the wallet's ledgers again from
 *     the blockchain (src/bot/reload-position.js): a request, so nothing
 *     is cleared first.
 *
 *   The pass's steps are stand-ins that note the order they ran in, so
 *   nothing here reaches the chain. The ledgers' folder is the test
 *   process's own (src/lib/scan-cache-dir.js).
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");

/*-
 *  Refused outside the test runner, before the app loads: the steps here
 *  take no folder, so they write the ledgers' folder the scan-cache
 *  folder holds, which under `node --test` is this process's own and
 *  otherwise the install's.
 */
if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run test/lp-position-accounting-ledger-hooks.test.js with node --test: it would write the operator's LP Position Accounting Ledgers",
  );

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
  readLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  emptyLedger,
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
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
  ...emptyLedger(500, {
    address: "0x3333333333333333333333333333333333333333",
    token0: "0xA1077a294dDE1B09bB078844df40758a5D0f9a27",
    token1: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39",
    fee: 10000,
  }),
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

describe("a scan pass", () => {
  let restoreLog = () => {};
  let restoreRequire = () => {};

  afterEach(() => {
    restoreRequire();
    restoreLog();
  });

  /**
   * The scan pass, with its steps replaced by stand-ins that note the
   * order they ran in, and what the ledgers' build was handed. The
   * Lifetime scan's stand-in runs the first step it is handed, as the
   * scan does, and keeps its answer.
   *
   * @param {object} [answer]  What the build answers.
   */
  function loadPass(answer = { built: true }) {
    const ran = { order: [], build: null, step: undefined, ready: null };
    const stubs = {
      "./rebalancer-pools": {
        getPoolState: async () => ({ poolAddress: "0xPOOL" }),
      },
      "./pool-scanner": {
        scanPoolHistory: async () => [],
        updateCachedEvents: async () => {},
      },
      "./epoch-reconstructor": { reconstructEpochs: async () => 0 },
      "./shared-chain-read": {
        prepareSharedRead: () => null,
        epochEventsFrom: () => undefined,
      },
      "./bot-recorder-lifetime": {
        _scanLifetimePoolData: async (...args) => {
          ran.order.push("lifetime scan starts");
          ran.step = args[9];
          if (typeof ran.step === "function") ran.ready = await ran.step();
          ran.order.push("lifetime scan ends");
        },
      },
      "./lp-position-accounting-ledger-build": {
        buildWalletLedgers: async (o) => {
          ran.order.push("ledgers");
          ran.build = o;
          return answer;
        },
      },
      "./bot-rebalance-figures": {
        finishPassRebalanceFigures: async () => ran.order.push("figures"),
      },
      "./residual-warning": {
        residualWarningDue: () => null,
        publishDueResidualWarning: (o) => {
          ran.order.push("residual warning");
          ran.warning = o;
          return false;
        },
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

  it("builds the wallet's ledgers as the Lifetime scan's first step, for every position saved as managed on the wallet, and nowhere else in the pass", async () => {
    const { scan, ran } = loadPass();
    const asked = [];
    const botState = {
      // The positions saved as managed, started or not.
      _managedKeys: (wallet) => {
        asked.push(wallet);
        return [keyOf("300"), keyOf("400")];
      },
      // The pool's address, as the poll records it.
      poolAddress: "0xPOLLED",
      lifetimeHodlAmounts: { poolAddress: "0xSAVED" },
    };
    const provider = { name: "the pass's provider" };
    const ethersLib = { name: "the pass's ethers" };

    await pass(scan, botState, provider, ethersLib);

    /*- Built once, inside the Lifetime scan, before the entries' figures;
     *  and a Residual Above Threshold warning still due is published last,
     *  from the ledger the build brought up to date. */
    assert.deepEqual(ran.order, [
      "lifetime scan starts",
      "ledgers",
      "lifetime scan ends",
      "figures",
      "residual warning",
    ]);
    assert.equal(ran.warning.botState, botState);
    assert.equal(ran.warning.address, WALLET);
    assert.equal(ran.warning.position.tokenId, "300");
    // No Re-scan Prices asked: no ledger priced again in full.
    assert.equal(ran.build.repriceKey, null);
    assert.equal(ran.ready, true);
    /*- The list is the build's to ask for, once it holds the wallet's
     *  lock: the pass reads none of it before. */
    assert.equal(typeof ran.build.managed, "function");
    assert.deepEqual(asked, []);
    assert.deepEqual(ran.build.managed(), [keyOf("300"), keyOf("400")]);
    assert.deepEqual(asked, [WALLET]);
    // This position's pool, from this pass, for when it has no ledger yet.
    assert.deepEqual(ran.build.own, {
      key: keyOf("300"),
      token0: "0xA",
      token1: "0xB",
      fee: 3000,
      poolAddress: "0xPOLLED",
    });
    assert.equal(ran.build.wallet, WALLET);
    assert.equal(ran.build.provider, provider);
    assert.equal(ran.build.ethersLib, ethersLib);
  });

  it("asks for the position's ledger to be priced again in full when Re-scan Prices or Reload asked for fresh prices", async () => {
    const { scan, ran } = loadPass();
    await pass(scan, { _needsPriceRevalue: true }, {}, {});
    assert.equal(ran.build.repriceKey, keyOf("300"));
  });

  it("takes the pool's address from the saved Lifetime results when no poll has recorded it", async () => {
    const { scan, ran } = loadPass();
    await pass(scan, { lifetimeHodlAmounts: { poolAddress: "0xSAVED" } }, {});
    assert.equal(ran.build.own.poolAddress, "0xSAVED");
  });

  it("builds for the position alone when it is handed no managed list, as the headless bot with none saved", async () => {
    const { scan, ran } = loadPass();
    await pass(scan, {}, {}, {});
    assert.deepEqual(ran.build.managed(), []);
    assert.equal(ran.build.own.key, keyOf("300"));
  });

  it("tells the Lifetime scan the ledgers are up to date only when the build built them or found them so", async () => {
    const answers = [
      [{ built: true, full: false }, true],
      [{ upToDate: true }, true],
      [{ built: false, unknown: [] }, false],
      [{ changed: true }, false],
      [{ why: "the rpc endpoint did not answer" }, false],
    ];
    for (const [answer, ready] of answers) {
      const { scan, ran } = loadPass(answer);
      await pass(scan, {}, {}, {});
      assert.equal(ran.ready, ready, JSON.stringify(answer));
    }
  });

  it("hands no build without a position's bot state", async () => {
    const { scan, ran } = loadPass();
    const position = { tokenId: "300", token0: "0xA", token1: "0xB", fee: 1 };
    await scan({}, {}, WALLET, position, null, [], () => {}, null, null, null);
    assert.equal(ran.step, null);
    assert.deepEqual(ran.order, [
      "lifetime scan starts",
      "lifetime scan ends",
      "figures",
      "residual warning",
    ]);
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
  it("marks the position's ledger to be built again, keeping all it holds, and leaves the wallet's others as they are", () => {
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
    // A request: its pool and entries stay until the build replaces them.
    assert.deepEqual(readLedger(reloaded), {
      ...ledger(),
      rebuildRequested: true,
    });
    assert.deepEqual(readLedger(other), ledger());
    assert.ok(fs.existsSync(ledgersDir()));
    forget(reloaded, other);
  });
});

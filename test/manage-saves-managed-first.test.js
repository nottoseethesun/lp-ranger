"use strict";

/**
 * @file test/manage-saves-managed-first.test.js
 * @description Manage saves the position as managed first thing, before
 *   it asks for the signer, starts the bot loop, or anything reads or
 *   sends (`_start`, src/bot/position-lifecycle.js): the user's rule,
 *   2026-12-04. A re-open's first check can rebalance the position, and
 *   every other part of LP Ranger, the wallet's LP Position Accounting
 *   Ledgers among them, must find it managed from its first move.
 *
 *   A start that then fails is undone on disk too: the slot goes back to
 *   what it held, as "stopped", so no managed entry stays behind for a
 *   position that never started.
 *
 *   Driven through the real Manage, with the signer and the bot loop
 *   stood in for, and the settings read back from the file each save
 *   writes, in the test process's own settings folder.
 */

const { it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createPositionRoutes } = require("./_bot-route-adapters");
const config = require("../src/lib/config");
const { compositeKey, loadConfig } = require("../src/lib/bot-config-v2");
const { getAllPositionBotStates } = require("../src/bot/position-states");
const { _setSinkForTests } = require("../src/lib/log");
const { poolReadStandIn } = require("./helpers/pool-read-stand-in");

const WALLET = "0x4E448BeF0DBD0e2F7bd2e6209E6f44dc8af0E5cE";
const PM = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";

/** The slot of a position as the settings file holds it now. */
const onDisk = (key) => loadConfig(undefined, true).positions[key];

/**
 * Manage's routes over a settings object, with the signer and the bot loop
 * stood in for. `startPosition` runs the loop, or fails when told to.
 */
function routesFor(diskConfig, tokenId, { fail = false, seen = [] } = {}) {
  return createPositionRoutes({
    diskConfig,
    positionMgr: {
      startPosition: async (_key, { startLoop }) => {
        if (fail) throw new Error("the loop could not start");
        await startLoop();
      },
      migrateKey: () => {},
      get: () => null,
      count: () => 0,
      runningCount: () => 1,
      poolKey: (...parts) => parts.join("-").toLowerCase(),
      getRebalanceLock: () => ({ acquire: async () => () => {} }),
      getScanLock: () => ({ acquire: async () => () => {} }),
      canRebalancePool: () => true,
      recordPoolRebalance: () => {},
      getSharedSigner: async () => {
        seen.push([
          "signer",
          onDisk(compositeKey(config.CHAIN_NAME, WALLET, PM, tokenId))?.status,
        ]);
        return {};
      },
    },
    walletManager: { getAddress: () => WALLET },
    getPrivateKey: () => "0xpk123",
    jsonResponse: (res, status, answer) => {
      res.status = status;
      res.body = answer;
    },
    readJsonBody: async () => ({ tokenId, contract: PM }),
    startBotLoop: async () => {
      seen.push([
        "loop",
        onDisk(compositeKey(config.CHAIN_NAME, WALLET, PM, tokenId))?.status,
      ]);
      return { stop: async () => {} };
    },
    ...poolReadStandIn(),
  });
}

/** Send a Manage request through the routes. */
async function manage(routes) {
  const res = {};
  await routes["POST /api/position/manage"]({}, res);
  return res;
}

let restoreLog = () => {};
afterEach(() => {
  restoreLog();
  getAllPositionBotStates().clear();
});

it("saves the position as managed before it asks for the signer or starts its loop", async () => {
  restoreLog = _setSinkForTests({ log: () => {}, warn: () => {} });
  const seen = [];
  const res = await manage(
    routesFor({ global: {}, positions: {} }, "301", { seen }),
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(seen, [
    ["signer", "running"],
    ["loop", "running"],
  ]);
});

it("undoes the save on disk when the start fails: a slot that held settings gets them back, stopped", async () => {
  restoreLog = _setSinkForTests({
    log: () => {},
    warn: () => {},
    error: () => {},
  });
  const key = compositeKey(config.CHAIN_NAME, WALLET, PM, "302");
  const diskConfig = {
    global: {},
    positions: { [key]: { autoCompoundEnabled: false } },
  };
  const res = await manage(routesFor(diskConfig, "302", { fail: true }));
  assert.notEqual(res.status, 200);
  assert.deepEqual(diskConfig.positions[key], {
    autoCompoundEnabled: false,
    status: "stopped",
  });
  assert.deepEqual(onDisk(key), {
    autoCompoundEnabled: false,
    status: "stopped",
  });
});

it("undoes the save on disk when the start fails: a fresh slot is left stopped, no managed position", async () => {
  restoreLog = _setSinkForTests({
    log: () => {},
    warn: () => {},
    error: () => {},
  });
  const key = compositeKey(config.CHAIN_NAME, WALLET, PM, "303");
  const diskConfig = { global: {}, positions: {} };
  const res = await manage(routesFor(diskConfig, "303", { fail: true }));
  assert.notEqual(res.status, 200);
  assert.deepEqual(diskConfig.positions[key], { status: "stopped" });
  assert.deepEqual(onDisk(key), { status: "stopped" });
});

"use strict";

/**
 * @file test/price-key-switch-default.test.js
 * @description An operator's default for a price service's "Use Key"
 *   switch decides whether the stored key is used, until a choice is
 *   saved.
 *
 *   Each price service that takes an api key has a switch, saved in
 *   bot-config.json's `global` section: `moralisEnabled` for Moralis's
 *   key and `coingeckoEnabled` for CoinGecko's. bot-config-defaults.json
 *   ships each as true, and an operator's copy of that file may say
 *   false. One rule (`keyEnabledIn`, src/lib/price-service-keys.js)
 *   answers for the unlock, the save and the status the switch reads:
 *   the saved choice, else that default.
 *
 *   The operator's copy here says false for every key, so a server that
 *   ignored it would answer true. It is set, and the working directory
 *   moved to a scratch one, before anything under src/lib/ loads: the
 *   loader reads the override directory's path at load, and a file a
 *   module finds from the working directory is looked for in the scratch
 *   one. The saves these cases reach go to bot-config-v2's test folder,
 *   and the key file they read is the api-key store's (both under
 *   `node --test`), so the install's own are never touched.
 */

const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

/** Each key's switch, by the service its key is for. */
const SWITCHES = {
  coingecko: "coingeckoEnabled",
  dextools: "dextoolsEnabled",
  moralis: "moralisEnabled",
};

const _USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "key-switch-default-"));
fs.writeFileSync(
  path.join(_USER_DIR, "bot-config-defaults.json"),
  JSON.stringify(
    Object.fromEntries(Object.values(SWITCHES).map((s) => [s, false])),
  ),
);
process.env.LP_RANGER_USER_CONFIG_DIR = _USER_DIR;
/*-
 *  TEST-ONLY global swap: the working directory moves to a scratch folder
 *  before anything under src/lib/ loads, so a file a module finds from
 *  the working directory is looked for there, never in the install; the
 *  modules take no seam for it. Restored pristine after the file's cases
 *  (`after`).
 */
const _SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "key-switch-cwd-"));
const _CWD = process.cwd();
process.chdir(_SCRATCH);
after(() => {
  process.chdir(_CWD);
  fs.rmSync(_USER_DIR, { recursive: true, force: true });
  fs.rmSync(_SCRATCH, { recursive: true, force: true });
});

const holder = require("../src/lib/api-key-holder");
const {
  KEYED_SERVICE_NAMES,
  keyEnabledIn,
} = require("../src/lib/price-service-keys");
const { keySwitchesIn } = require("../src/server/key-switches");
const {
  rankingsIn: priceServiceRankingsIn,
} = require("../src/lib/price-service-order");
const { createRouteHandlers } = require("./_bot-route-adapters");
const { createApiStatusHandler } = require("./_bot-route-adapters");
const { primaryRouteLabel } = require("../src/bot/rebalancer-swap");
const config = require("../src/lib/config");

/** The smallest set of route dependencies, with `global` as given. */
function routeDeps(global, body = {}) {
  return {
    diskConfig: { global, positions: {} },
    positionMgr: { getAll: () => [], get: () => null },
    privateKeyRef: { current: null },
    walletManager: {
      getStatus: () => ({ loaded: false }),
      getAddress: () => null,
      hasWallet: () => false,
    },
    jsonResponse: (res, status, b) => Object.assign(res, { status, body: b }),
    readJsonBody: async () => body,
    getAllPositionBotStates: () => new Map(),
    createPerPositionBotState: () => ({}),
    attachMultiPosDeps: () => {},
    updatePositionState: () => {},
  };
}

/** The `global` section `GET /api/status` answers with. */
async function statusGlobal(global) {
  let sent = null;
  await createApiStatusHandler({
    config,
    diskConfig: { global, positions: {} },
    positionMgr: {
      runningCount: () => 0,
      getAll: () => [],
      getPoolDailyCounts: () => ({}),
    },
    walletManager: { getAddress: () => "0xW" },
    routeHandlers: { getPositionScanStatus: () => null },
    buildStatusPositions: () => ({}),
    buildGasStatusPayload: async () => ({}),
    actualGasCostUsd: async () => 0,
    getLpProviderDisplayName: () => "",
    managedKeys: () => [],
    primaryRouteLabel,
    keySwitchesIn,
    priceServiceRankingsIn,
    jsonResponse: (_res, _code, b) => {
      sent = b;
    },
  })({}, {});
  return sent.global;
}

describe("every key that is stored has a switch", () => {
  it("one for each price service that takes a key", () => {
    assert.deepEqual([...KEYED_SERVICE_NAMES].sort(), Object.keys(SWITCHES));
    assert.deepEqual(Object.keys(keySwitchesIn({})).sort(), [
      ...Object.values(SWITCHES),
    ]);
  });

  it("each saved under its service's name and Enabled, as the dashboard names it", () => {
    /*-
     *  The Price Services dialog builds a switch's setting from the
     *  service's name (`_switchSetting`,
     *  src/client/web/js/dashboard-price-services.js), since it cannot
     *  load the server's table of them. A switch saved under any other
     *  name would be one the dialog never reads or writes.
     */
    for (const [service, setting] of Object.entries(SWITCHES))
      assert.equal(setting, `${service}Enabled`);
    for (const service of KEYED_SERVICE_NAMES)
      assert.ok(`${service}Enabled` in keySwitchesIn({}), service);
  });
});

for (const [service, setting] of Object.entries(SWITCHES))
  describe(`the default of ${setting}`, () => {
    it("decides while no choice is saved, and a saved choice wins", () => {
      assert.equal(keyEnabledIn({}, service), false);
      assert.equal(keyEnabledIn(undefined, service), false);
      assert.equal(keyEnabledIn({ [setting]: true }, service), true);
      assert.equal(keyEnabledIn({ [setting]: false }, service), false);
      assert.equal(keyEnabledIn({ [setting]: "yes" }, service), false);
    });

    describe("on unlock", () => {
      beforeEach(() => holder.setServiceEnabled(service, true));

      it("leaves the key unused when the default says off", async () => {
        await createRouteHandlers(routeDeps({}))._decryptApiKeys("pw");
        assert.equal(holder.isServiceEnabled(service), false);
      });

      it("uses it when the saved choice says on", async () => {
        holder.setServiceEnabled(service, false);
        await createRouteHandlers(
          routeDeps({ [setting]: true }),
        )._decryptApiKeys("pw");
        assert.equal(holder.isServiceEnabled(service), true);
      });
    });

    describe("on a save", () => {
      it("falls back to the default when the choice is cleared", async () => {
        holder.setServiceEnabled(service, true);
        const deps = routeDeps({ [setting]: true }, { [setting]: null });
        const res = {};
        await createRouteHandlers(deps)._handleApiConfig({}, res);
        assert.equal(res.status, 200);
        assert.equal(setting in deps.diskConfig.global, false);
        assert.equal(holder.isServiceEnabled(service), false);
      });

      it("applies the choice saved", async () => {
        holder.setServiceEnabled(service, false);
        const res = {};
        await createRouteHandlers(
          routeDeps({}, { [setting]: true }),
        )._handleApiConfig({}, res);
        assert.equal(res.status, 200);
        assert.equal(holder.isServiceEnabled(service), true);
      });

      it("refuses a value that is not a yes or a no", async () => {
        const res = {};
        await createRouteHandlers(
          routeDeps({}, { [setting]: "yes" }),
        )._handleApiConfig({}, res);
        assert.equal(res.status, 400);
        assert.equal(res.body.invalidValueForKey, setting);
      });
    });

    describe("in GET /api/status", () => {
      it("is published as the server applies it, so the switch shows it", async () => {
        assert.equal((await statusGlobal({}))[setting], false);
        assert.equal((await statusGlobal({ [setting]: true }))[setting], true);
      });
    });
  });

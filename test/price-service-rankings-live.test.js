"use strict";

/**
 * @file test/price-service-rankings-live.test.js
 * @description A ranking of the price services is in force wherever the
 *   running app reads it: at the bot's start, at once after a save, and
 *   in what `GET /api/status` publishes.
 *
 *   The operator chooses the order LP Ranger asks its price services in,
 *   as two rankings saved in bot-config.json's `global` section
 *   (src/lib/price-service-rankings.js). The bot keeps the two in force
 *   (src/bot/price-order.js): it takes them from the settings as its
 *   parts are built (`readPriceSettings`, src/bot/price-fetcher-gate.js),
 *   and again when `POST /api/config` saves one
 *   (src/bot/settings-save.js), so the next price lookup follows the
 *   saved order with no restart. The status answer gives the order
 *   applied, so a client shows what the bot does.
 *
 *   The saves these cases make go to bot-config-v2's test folder (under
 *   `node --test`), so the install's own settings are never touched.
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

/*-
 *  Refused outside the test runner, before anything of the app loads.
 *  The cases below write bot-config.json and save settings through it.
 *  Under `node --test` that file is this process's own
 *  (src/lib/bot-config-v2.js); run as a plain script it would be the
 *  operator's, with its managed positions.
 */
if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run test/price-service-rankings-live.test.js with node --test: it would write the operator's settings",
  );

const { botConfigPath } = require("../src/lib/bot-config-v2");
const {
  rankingsIn: priceServiceRankingsIn,
} = require("../src/lib/price-service-order");
const { keySwitchesIn } = require("../src/server/key-switches");
const {
  currentPriceOrder,
  pastPriceOrder,
  _resetPriceOrderForTests,
} = require("../src/bot/price-order");
const { readPriceSettings } = require("../src/bot/price-fetcher-gate");
const { primaryRouteLabel } = require("../src/bot/rebalancer-swap");
const {
  createRouteHandlers,
  createApiStatusHandler,
} = require("./_bot-route-adapters");
const config = require("../src/lib/config");
const SHIPPED = require("../app-config/app-defaults-for-user-configurable/bot-config-defaults.json");

const CURRENT_ONLY = "currentOnlyPriceServiceOrder";
const BOTH = "currentAndHistoricalPriceServiceOrder";

/** The current and historical services in the reverse of the shipped order. */
const REVERSED = [...SHIPPED[BOTH]].reverse();

/** The order a price now is asked in, with the second ranking as given. */
const currentOrderWith = (both) => [...SHIPPED[CURRENT_ONLY], ...both];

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

/** Send `body` to `POST /api/config` over `global`; the answer and the settings. */
async function save(global, body) {
  const deps = routeDeps(global, body);
  const res = {};
  await createRouteHandlers(deps)._handleApiConfig({}, res);
  return { res, global: deps.diskConfig.global };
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

afterEach(_resetPriceOrderForTests);

describe("the order of the price services, in the running bot", () => {
  it("is the shipped one until a ranking is read", () => {
    assert.notDeepEqual(REVERSED, SHIPPED[BOTH]);
    assert.deepEqual(currentPriceOrder(), currentOrderWith(SHIPPED[BOTH]));
    assert.deepEqual(pastPriceOrder(), SHIPPED[BOTH]);
  });

  it("is the saved one once the bot's parts read the settings", () => {
    const file = botConfigPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ global: { [BOTH]: REVERSED }, positions: {} }),
    );
    readPriceSettings(true);
    assert.deepEqual(currentPriceOrder(), currentOrderWith(REVERSED));
    assert.deepEqual(pastPriceOrder(), REVERSED);
  });

  it("gives a caller a list of its own, so none can reorder the one in force", () => {
    currentPriceOrder().reverse();
    pastPriceOrder().reverse();
    assert.deepEqual(currentPriceOrder(), currentOrderWith(SHIPPED[BOTH]));
    assert.deepEqual(pastPriceOrder(), SHIPPED[BOTH]);
  });
});

describe("a ranking saved from the dashboard", () => {
  it("is kept in the settings and followed by the next lookup", async () => {
    const { res, global } = await save({}, { [BOTH]: REVERSED });
    assert.equal(res.status, 200);
    assert.deepEqual(global[BOTH], REVERSED);
    assert.deepEqual(currentPriceOrder(), currentOrderWith(REVERSED));
    assert.deepEqual(pastPriceOrder(), REVERSED);
  });

  it("gives way to the shipped order again when it is cleared", async () => {
    await save({}, { [BOTH]: REVERSED });
    const { res, global } = await save({ [BOTH]: REVERSED }, { [BOTH]: null });
    assert.equal(res.status, 200);
    assert.equal(BOTH in global, false);
    assert.deepEqual(pastPriceOrder(), SHIPPED[BOTH]);
  });

  it("is refused when it repeats or omits a service, and nothing changes", async () => {
    for (const bad of [[REVERSED[0], REVERSED[0]], [REVERSED[0]]]) {
      const { res, global } = await save({}, { [BOTH]: bad });
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.equal(res.body.invalidValueForKey, BOTH);
      assert.equal(BOTH in global, false);
      assert.deepEqual(pastPriceOrder(), SHIPPED[BOTH]);
    }
  });
});

describe("the order of the price services, in GET /api/status", () => {
  it("is published as the bot applies it, the shipped order included", async () => {
    assert.deepEqual((await statusGlobal({}))[BOTH], SHIPPED[BOTH]);
    assert.deepEqual(
      (await statusGlobal({}))[CURRENT_ONLY],
      SHIPPED[CURRENT_ONLY],
    );
    assert.deepEqual(
      (await statusGlobal({ [BOTH]: REVERSED }))[BOTH],
      REVERSED,
    );
  });
});

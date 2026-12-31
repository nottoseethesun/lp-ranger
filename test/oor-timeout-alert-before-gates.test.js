"use strict";

/**
 * @file test/oor-timeout-alert-before-gates.test.js
 * @description The OOR Timeout alert goes out though the rebalance it
 * announces is then held.
 *
 * A position that has been out of range, and not past its OOR threshold,
 * for longer than its OOR timeout is due a rebalance. The poll that finds
 * the timeout run out sends the Telegram alert first
 * (`_checkRangeAndThreshold`, src/bot/bot-cycle.js) and only then decides
 * whether it may rebalance (`_decideRebalance`). So the operator hears of
 * a position that stays out of range whatever holds its rebalance: the
 * wait between rebalances, the pool's daily cap, a pause, a scan under
 * way, the Impermanent Loss Guard, dry run, or gas that costs too much
 * for the position. The User Manual says so under Telegram Notifications.
 *
 * Each case is one whole poll (`pollCycle`, through `_poll` of
 * test/_bot-loop-helpers.js) on the stand-in chain the bot-loop tests
 * use: two hours into an out-of-range spell, with a ninety-minute timeout
 * and a 7% threshold, off the shipped 180 minutes and 5%, so no case can
 * pass on the defaults. A gate moved ahead of the alert fails its case
 * here. The messages are caught at the fetch the telegram module makes,
 * so none leaves the machine.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
// Before anything that reads a price loads: prices come from a fixed table.
const { priceToken } = require("./helpers/price-stand-ins");
const { ADDR, _poll } = require("./_bot-loop-helpers");
const tg = require("../src/lib/telegram-notifications/telegram");
const {
  EVENT_DEFAULTS,
} = require("../src/lib/telegram-notifications/telegram-events");

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/*-
 *  Above the stand-in position's upper tick, 600, so the position is out
 *  of range. The stand-in pool's price stays at 1, between the range's
 *  two prices, so the position is not past its threshold, and only the
 *  timeout can make the rebalance due.
 */
const OUT_OF_RANGE_TICK = 660;

/** The bot state two hours into the spell, with whatever a case adds. */
function twoHoursOut(more = {}) {
  return {
    rebalanceTimeoutMin: 90,
    rebalanceOutOfRangeThresholdPercent: 7,
    slippagePct: 0.5,
    oorSince: Date.now() - TWO_HOURS_MS,
    ...more,
  };
}

/*-
 *  Each thing that holds a rebalance: how a poll is given it, and what
 *  the poll's result then says. `given` runs as the case does, since a
 *  bot state holds times counted from now.
 */
const HOLDS = [
  {
    by: "the wait between rebalances",
    given: () => ({
      botState: twoHoursOut(),
      setupDeps: (deps) => {
        deps.throttle._state.allowed = false;
      },
    }),
    result: { rebalanced: false },
  },
  {
    by: "the pool's daily cap",
    given: () => ({
      botState: twoHoursOut(),
      extraDeps: { _poolKey: () => "the pool", _canRebalancePool: () => false },
    }),
    result: { rebalanced: false },
  },
  {
    by: "a pause",
    given: () => ({ botState: twoHoursOut({ rebalancePaused: true }) }),
    result: { rebalanced: false, paused: true },
  },
  {
    by: "a scan under way",
    given: () => ({ botState: twoHoursOut({ _scanRunning: true }) }),
    result: { rebalanced: false, scanRunning: true },
  },
  {
    // Its third rejection in a row, a minute ago: a wait of hours.
    by: "the Impermanent Loss Guard, in the wait after it rejected",
    given: () => ({
      botState: twoHoursOut({
        _ilGuardRejectedAt: Date.now() - 60_000,
        _ilGuardRejectCount: 3,
      }),
    }),
    result: { rebalanced: false, ilGuardRejected: true },
  },
  {
    by: "dry run",
    given: () => ({ botState: twoHoursOut(), dryRun: true }),
    result: { rebalanced: false },
  },
  {
    // A whole native coin for each unit of gas, against a position of dust.
    by: "gas that costs too much for the position",
    given: () => ({
      botState: twoHoursOut(),
      provider: { getFeeData: async () => ({ gasPrice: 10n ** 18n }) },
    }),
    priced: true,
    result: { rebalanced: false, gasDeferred: true },
  },
];

describe("the OOR Timeout alert, in a whole poll", () => {
  const realFetch = globalThis.fetch;
  // The OOR Timeout messages sent.
  let sent;

  beforeEach(() => {
    sent = [];
    /*-
     *  TEST-ONLY global swap: the telegram module sends through the
     *  global fetch and takes none of its own. Any other request a poll
     *  made would be one to an outside service, so it fails the case. The
     *  original is put back pristine after each case.
     */
    globalThis.fetch = async (url, opts) => {
      if (!String(url).startsWith("https://api.telegram.org/"))
        throw new Error(`a test poll asked an outside service: ${url}`);
      const text = JSON.parse(opts.body).text;
      if (text.includes("OOR Timeout Triggered")) sent.push(text);
      return { ok: true, json: async () => ({ ok: true }) };
    };
    tg.setBotToken("tok");
    tg.setChatId("123");
    tg.setEnabledEvents(EVENT_DEFAULTS);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    tg.setBotToken(null);
    tg.setChatId(null);
  });

  /** One whole poll of the out-of-range position, then the alert's send. */
  async function poll(overrides) {
    const { r } = await _poll(OUT_OF_RANGE_TICK, overrides);
    await new Promise((resolve) => setImmediate(resolve));
    return r;
  }

  it("goes out, and the rebalance is made, when nothing holds it", async () => {
    const r = await poll({ botState: twoHoursOut() });
    assert.equal(r.rebalanced, true, "the timeout alone makes it due");
    assert.equal(sent.length, 1);
  });

  for (const hold of HOLDS)
    it(`goes out though the rebalance is held by ${hold.by}`, async () => {
      // The gas wait compares two dollar figures, so the coins need a price.
      const usd = hold.priced === true ? 1 : 0;
      priceToken(ADDR.token0, usd);
      priceToken(ADDR.token1, usd);
      try {
        const r = await poll(hold.given());
        for (const [key, value] of Object.entries(hold.result))
          assert.equal(r[key], value, `the poll's result, ${key}`);
        assert.equal(sent.length, 1, "the alert went out");
      } finally {
        priceToken(ADDR.token0, 0);
        priceToken(ADDR.token1, 0);
      }
    });
});

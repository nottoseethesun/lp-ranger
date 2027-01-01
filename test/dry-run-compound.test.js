"use strict";

/**
 * @file test/dry-run-compound.test.js
 * @description In dry-run mode (`DRY_RUN=true`) the bot sends no compound:
 *   not an automatic one whose fees are past their threshold, and not a
 *   Compound Now, whether the price is in the position's range or out of
 *   it. Each case is one whole poll (`pollCycle`, src/bot/bot-cycle.js),
 *   with a stand-in signer that keeps every transaction it is asked to
 *   send. Outside a dry run the same poll sends the compound's first
 *   transaction, its collect, so no case here passes by never coming to a
 *   compound.
 *
 *   A Compound Now the dry run turns down is over, as a Rebalance Now is:
 *   left waiting, it would hold the position's scans until a restart
 *   (src/bot/scan-state.js). And the poll does not report a compound it
 *   turned down: the loop polls again early after each compound, and with
 *   the fees still past the threshold would do so without end.
 *
 *   A dry run's rebalances are in test/bot-loop.test.js and
 *   test/bot-cycle-helpers.test.js.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");
// Before anything that reads a price loads: prices come from a fixed table.
require("./helpers/price-stand-ins");
const { _poll } = require("./_bot-loop-helpers");
const { isItOkayToStartAscan } = require("../src/bot/scan-state");
const { _setSinkForTests } = require("../src/lib/log");

// The stand-in position's range is tick -600 to 600.
const IN_RANGE = 0;
const OUT_OF_RANGE = 700;

/** Each way a compound comes about. */
const COMPOUNDS = [
  {
    name: "an automatic compound, its fees past the threshold",
    tick: IN_RANGE,
    auto: true,
    forced: false,
  },
  {
    name: "a Compound Now, the price in range",
    tick: IN_RANGE,
    auto: false,
    forced: true,
  },
  {
    name: "a Compound Now, the price out of range",
    tick: OUT_OF_RANGE,
    auto: false,
    forced: true,
  },
];

/**
 * Run one poll of a position with $100 of unclaimed fees and a threshold
 * of $5 for automatic compounds.
 * @param {{tick: number, auto: boolean, forced: boolean}} compound
 * @param {boolean} dryRun
 * @returns {Promise<{result: object, sent: string[], reported: string[],
 *   botState: object, lines: string[]}>}  What the poll came to, the
 *   method of each transaction it sent, the name of each thing it reported
 *   about a compound, the position's state after it, and its log lines.
 */
async function pollWith({ tick, auto, forced }, dryRun) {
  const sent = [];
  const reported = [];
  const lines = [];
  // As a Compound Now leaves it (src/bot/manual-moves.js).
  const botState = forced ? { forceCompound: true } : {};
  const settings = {
    autoCompoundEnabled: auto,
    autoCompoundThresholdUsd: 5,
    rebalanceOutOfRangeThresholdPercent: 0,
    slippagePct: 0.5,
  };
  const keep = (...a) => lines.push(format(...a));
  const restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  try {
    const { r } = await _poll(tick, {
      dryRun,
      botState,
      getConfig: (key) => settings[key],
      setupDeps: (deps) => {
        const send = deps.signer.sendTransaction;
        deps.signer.sendTransaction = (populated) => {
          sent.push(populated.data.__mock_method);
          return send(populated);
        };
      },
      extraDeps: {
        _lastUnclaimedFeesUsd: 100,
        updateBotState: (update) => {
          const names = Object.keys(update);
          reported.push(...names.filter((name) => /compound/i.test(name)));
        },
      },
    });
    return { result: r, sent, reported, botState, lines };
  } finally {
    restoreLog();
  }
}

describe("a dry run", () => {
  for (const compound of COMPOUNDS) {
    it(`sends nothing for ${compound.name}`, async () => {
      const { result, sent, reported } = await pollWith(compound, true);
      assert.deepEqual(sent, [], "no transaction");
      assert.deepEqual(reported, [], "no compound begun, made or failed");
      assert.notEqual(result.compounded, true, "no early poll after it");
    });

    it(`says in the log that it turned down ${compound.name}`, async () => {
      const { lines } = await pollWith(compound, true);
      const said = lines.filter(
        (l) => /DRY RUN/.test(l) && /compound/i.test(l),
      );
      assert.equal(said.length, 1, "once");
      assert.match(said[0], /#1 /, "the position it was for");
    });

    it(`outside it, the same poll starts ${compound.name}`, async () => {
      const { result, sent } = await pollWith(compound, false);
      assert.equal(sent[0], "collect", "a compound's first transaction");
      assert.equal(result.compounded, true);
    });
  }

  it("is done with a Compound Now it turned down, so the scans go on", async () => {
    for (const compound of COMPOUNDS.filter((c) => c.forced)) {
      const { botState } = await pollWith(compound, true);
      assert.equal(botState.forceCompound, false, compound.name);
      assert.equal(isItOkayToStartAscan(botState), true, compound.name);
    }
  });
});

/**
 * @file test/build-status-positions.test.js
 * @description Tests for src/bot/position-states.js `buildStatusPositions`.
 *
 * A position that was managed, attempted a re-open, failed, then
 * auto-retired needs the /api/status payload to publish a
 * terminal sync state, so the dashboard's syncBadge resolves to
 * "Synced" (and the closed-position Manage button re-enables for the
 * user to retry).  See the loop-2 comment block in
 * src/bot/build-status-positions.js.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("assert");
const {
  buildStatusPositions,
  getAllPositionBotStates,
} = require("../src/bot/position-states");
const { buildRebalanceOpts } = require("../src/bot/bot-cycle-opts");

const WALLET = "0x4E448BeF0DBD0e2F7bd2e6209E6f44dc8af0E5cE";
const CONTRACT = "0xCC05BF51E2B8f0A457E8F15FD5E8e25F34f8b279";
const key = (tid) => `pulsechain-${WALLET}-${CONTRACT}-${tid}`;

const POS_DEFAULTS = {
  slippagePctToken0: 0.5,
  rebalanceOutOfRangeThresholdPercent: 5,
};

const FAKE_POSITION_MGR = {
  poolKey: () => null,
  getAll: () => [],
};

const FAKE_CFG = {
  CHAIN_NAME: "pulsechain",
  POSITION_MANAGER: CONTRACT,
};

function resetBotStates() {
  const m = getAllPositionBotStates();
  for (const k of [...m.keys()]) m.delete(k);
}

describe("buildStatusPositions — sync state for stopped (disk-only) positions", () => {
  it("publishes rebalanceScanComplete=true and lifetimeScanComplete=true for status='stopped'", () => {
    resetBotStates();
    const k = key("161624");
    const diskConfig = {
      global: {},
      positions: {
        [k]: {
          status: "stopped",
          slippagePctToken0: 9,
          hodlBaseline: { entry: 100 },
        },
      },
    };
    const out = buildStatusPositions(
      diskConfig,
      POS_DEFAULTS,
      FAKE_POSITION_MGR,
      FAKE_CFG,
    );
    assert.ok(out[k], "entry exists for the stopped key");
    assert.strictEqual(
      out[k].rebalanceScanComplete,
      true,
      "rebalanceScanComplete must be true for stopped positions so the " +
        "dashboard syncBadge resolves to Synced instead of staying stuck " +
        "on Syncing… (which would disable the closed-pos Manage button)",
    );
    assert.strictEqual(
      out[k].lifetimeScanComplete,
      true,
      "lifetimeScanComplete must also be true for symmetry — even though " +
        "the dashboard's _syncStatus only gates lifetimeScanComplete for " +
        "managed positions, publishing it consistently avoids any future " +
        "consumer reading undefined and re-introducing the same bug class",
    );
    assert.strictEqual(out[k].status, "stopped", "status surfaced for clarity");
    assert.strictEqual(
      out[k].slippagePctToken0,
      9,
      "settings (slippagePctToken0) still flow through to the dashboard",
    );
  });

  it("does NOT publish rebalanceScanComplete for status='running' but bot not yet started", () => {
    /*- Mid-boot scenario: disk has the position as running, but the
     *  bot-loop hasn't fired its first scan yet (e.g. it's behind a
     *  startup stagger).  We must NOT lie about the scan being done
     *  here — the dashboard's "Syncing…" indicator is correct in that
     *  window.  Bot loop will fill in the real flag once its first
     *  scan completes and the entry flips from loop-2 to loop-1. */
    resetBotStates();
    const k = key("161597");
    const diskConfig = {
      global: {},
      positions: {
        [k]: {
          status: "running",
          slippagePctToken0: 0.75,
        },
      },
    };
    const out = buildStatusPositions(
      diskConfig,
      POS_DEFAULTS,
      FAKE_POSITION_MGR,
      FAKE_CFG,
    );
    assert.ok(out[k], "entry exists for the running-but-not-yet-started key");
    assert.strictEqual(
      out[k].rebalanceScanComplete,
      undefined,
      "must NOT publish true for running positions before bot fills in real state",
    );
    assert.strictEqual(
      out[k].lifetimeScanComplete,
      undefined,
      "must NOT publish true for running positions",
    );
    assert.strictEqual(
      out[k].status,
      "running",
      "must echo status='running' so the dashboard's All Stats button's " +
        "readiness gate counts this slot in its denominator — otherwise the " +
        "button prematurely enables at (N-1)/(N-1) instead of N/N",
    );
  });

  it("says whether a running position's scan is in progress, for the Rebalance Now dialog", () => {
    resetBotStates();
    const m = getAllPositionBotStates();
    m.set(key("1"), { _scanRunning: true, activePosition: { tokenId: "1" } });
    m.set(key("2"), { activePosition: { tokenId: "2" } });
    const diskConfig = {
      global: {},
      positions: {
        [key("1")]: { status: "running" },
        [key("2")]: { status: "running" },
      },
    };
    const out = buildStatusPositions(
      diskConfig,
      POS_DEFAULTS,
      FAKE_POSITION_MGR,
      FAKE_CFG,
    );
    resetBotStates();
    assert.strictEqual(out[key("1")].scanInProgress, true);
    assert.strictEqual(out[key("2")].scanInProgress, false);
  });

  it("loop-1 (live bot state) wins over loop-2 — running entries keep their real flags", () => {
    /*- The bot is alive and has updated state.  Loop 1 spreads in the
     *  real state including rebalanceScanComplete (possibly false
     *  mid-scan).  Loop 2 must skip this key entirely so our terminal-
     *  state injection doesn't clobber the live mid-scan signal. */
    resetBotStates();
    const k = key("161597");
    const m = getAllPositionBotStates();
    m.set(k, {
      rebalanceScanComplete: false,
      lifetimeScanComplete: false,
      activePosition: { tokenId: "161597" },
    });
    const diskConfig = {
      global: {},
      positions: {
        [k]: { status: "running", slippagePctToken0: 0.75 },
      },
    };
    const out = buildStatusPositions(
      diskConfig,
      POS_DEFAULTS,
      FAKE_POSITION_MGR,
      FAKE_CFG,
    );
    resetBotStates();
    assert.strictEqual(
      out[k].rebalanceScanComplete,
      false,
      "live bot state's false value preserved — loop 2 did not overwrite",
    );
    assert.strictEqual(
      out[k].lifetimeScanComplete,
      false,
      "live bot state's false value preserved for lifetime flag too",
    );
  });

  it("user-stopped position via 'Stop Managing' also gets terminal sync state", () => {
    /*- Same shape as auto-retire: status moves to 'stopped' on disk
     *  and the bot loop is gone.  The dashboard should not show
     *  Syncing for a position the user deliberately stopped. */
    resetBotStates();
    const k = key("161500");
    const diskConfig = {
      global: {},
      positions: {
        [k]: {
          status: "stopped",
          slippagePctToken0: 2,
          rebalanceTimeoutMin: 180,
        },
      },
    };
    const out = buildStatusPositions(
      diskConfig,
      POS_DEFAULTS,
      FAKE_POSITION_MGR,
      FAKE_CFG,
    );
    assert.strictEqual(out[k].rebalanceScanComplete, true);
    assert.strictEqual(out[k].lifetimeScanComplete, true);
    assert.strictEqual(out[k].status, "stopped");
    assert.strictEqual(out[k].rebalanceTimeoutMin, 180);
  });

  it("a stopped position the page is reading keeps its live state's flag, so the badge reads Syncing until the read ends", () => {
    /*- While the page reads a stopped position's details, the bot marks
     *  its bot state not synced (src/bot/position-views.js). Loop 1
     *  publishes that state, and loop 2's terminal state does not paint
     *  over it. */
    resetBotStates();
    const k = key("161501");
    getAllPositionBotStates().set(k, { rebalanceScanComplete: false });
    const diskConfig = {
      global: {},
      positions: { [k]: { status: "stopped" } },
    };
    const out = buildStatusPositions(
      diskConfig,
      POS_DEFAULTS,
      FAKE_POSITION_MGR,
      FAKE_CFG,
    );
    resetBotStates();
    assert.strictEqual(out[k].rebalanceScanComplete, false);
    assert.strictEqual(out[k].status, "stopped");
  });
});

describe("buildStatusPositions — the offset the next rebalance uses", () => {
  /*-
   *  The Rebalance Now preview reads this, so it must be what the bot
   *  builds its rebalance from, for a running position and a stopped one
   *  alike.
   */
  const botOffset = (saved) =>
    buildRebalanceOpts(
      {
        position: { token0: "0xA", token1: "0xB" },
        _getConfig: (n) => saved[n],
      },
      {},
    ).offsetToken0Pct;

  for (const [name, saved] of [
    ["a saved offset", { rangeOverrideEnabled: true, offsetToken0Pct: 30 }],
    ["the install's default", { rangeOverrideEnabled: true }],
    ["No Override", { rangeOverrideEnabled: false, offsetToken0Pct: 30 }],
  ]) {
    it(`publishes the bot's own figure, with ${name}`, () => {
      resetBotStates();
      const running = key("170001");
      const stopped = key("170002");
      getAllPositionBotStates().set(running, {});
      const out = buildStatusPositions(
        {
          global: {},
          positions: {
            [running]: { status: "running", ...saved },
            [stopped]: { status: "stopped", ...saved },
          },
        },
        POS_DEFAULTS,
        FAKE_POSITION_MGR,
        FAKE_CFG,
      );
      resetBotStates();
      assert.strictEqual(
        out[running].rebalanceOffsetToken0Pct,
        botOffset(saved),
      );
      assert.strictEqual(
        out[stopped].rebalanceOffsetToken0Pct,
        botOffset(saved),
      );
    });
  }
});

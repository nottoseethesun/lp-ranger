"use strict";

/**
 * @file test/clear-scan-derived-config.test.js
 * @description `npm run clear-blockchain-scan-cache` clears the
 *   scan-derived records of each position (app-data/position-records.json),
 *   not just the scan-cache folder.
 *
 *   The lifetime scan treats a record already saved as settled and does
 *   not re-derive it. Clearing only the caches therefore gives a start
 *   that is cold for the caches but warm for everything the records
 *   remember — including any error in them. These tests pin that the
 *   command clears exactly the chain-derived keys, from every position,
 *   and leaves settings and live-recorded values alone.
 *
 *   Every test works in its own temporary directory; the real config is
 *   never read or written.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  clearScanDerivedConfig,
} = require("../scripts/clear-blockchain-scan-cache");
const { CHAIN_DERIVED_POSITION_KEYS } = require("../src/lib/bot-config-keys");
const { loadConfig } = require("../src/lib/bot-config-v2");

const A = "pulsechain-0xW-0xC-100";
const B = "pulsechain-0xW-0xC-200";

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "clear-scan-cfg-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const file = () => path.join(dir, "bot-config.json");
const write = (cfg) => fs.writeFileSync(file(), JSON.stringify(cfg));
/*-
 *  Each position's whole slot: its settings from bot-config.json, and its
 *  records, which a save writes to the records file beside it.
 */
const read = () => loadConfig(dir);

/** A slot holding every chain-derived key plus settings and live values. */
function fullSlot(status) {
  return {
    status,
    slippagePctToken0: 0.75,
    autoCompoundEnabled: true,
    lastCompoundAt: "2026-09-15T17:53:11.894Z",
    compoundHistory: [{ txHash: "0x1" }],
    compoundedAmount0: 1111.16,
    compoundedAmount1: 12,
    nftCompoundedAmountsByTokenId: { 100: { amount0: 3, amount1: 0 } },
    nftGasWeiByTokenId: { 100: "1" },
    hodlBaseline: { entryValue: 1 },
    lifetimeHodlAmounts: { deposits: [] },
  };
}

describe("clearScanDerivedConfig", () => {
  it("removes every chain-derived key", () => {
    write({ global: {}, positions: { [A]: fullSlot("running") } });
    clearScanDerivedConfig({ dir });
    const slot = read().positions[A];
    for (const k of CHAIN_DERIVED_POSITION_KEYS) {
      assert.equal(k in slot, false, `${k} should be gone`);
    }
  });

  it("keeps settings, status and live-recorded values", () => {
    /*-
     *  `lastCompoundAt` is recorded at compound time; a scan cannot
     *  reproduce it, so clearing it would lose it rather than rebuild it.
     */
    write({ global: {}, positions: { [A]: fullSlot("running") } });
    clearScanDerivedConfig({ dir });
    const slot = read().positions[A];
    assert.equal(slot.status, "running");
    assert.equal(slot.slippagePctToken0, 0.75);
    assert.equal(slot.autoCompoundEnabled, true);
    assert.equal(slot.lastCompoundAt, "2026-09-15T17:53:11.894Z");
    /*-
     *  The next scan rebuilds the compound list, keeping each entry's
     *  Auto or Manual and its Activity Log figures, so it stays for that.
     */
    assert.deepEqual(slot.compoundHistory, [{ txHash: "0x1" }]);
  });

  it("writes the records file again with only the records LP Ranger keeps, so one it does not keep goes too", () => {
    /*-
     *  The update asks for this wipe before the first start (README, Step
     *  Ten), and the start-up check refuses a records file holding a
     *  record LP Ranger does not keep.
     */
    const { positionRecordsPath } = require("../src/lib/util/position-records");
    write({ global: {}, positions: { [A]: { status: "running" } } });
    fs.writeFileSync(
      positionRecordsPath(dir),
      JSON.stringify({
        positions: {
          [A]: {
            compoundedAmount0: 1111.16,
            lastCompoundAt: "2026-09-15T17:53:11.894Z",
            residuals: { "0xPool": { token0: "5", token1: "6" } },
            totalLifetimeDepositUsd: 2406.7,
            depositUsedFallback: true,
          },
        },
      }),
    );
    clearScanDerivedConfig({ dir });
    const records = JSON.parse(
      fs.readFileSync(positionRecordsPath(dir), "utf8"),
    );
    assert.deepEqual(records.positions[A], {
      lastCompoundAt: "2026-09-15T17:53:11.894Z",
    });
  });

  it("writes the records file again when its only change is a record LP Ranger does not keep", () => {
    /*- No scan-derived value to clear, so only the count of records not
     *  kept makes the save run; without it the start-up check would
     *  refuse the file after the wipe as before it. */
    const { positionRecordsPath } = require("../src/lib/util/position-records");
    const file = positionRecordsPath(dir);
    write({ global: {}, positions: { [A]: { status: "running" } } });
    const old = JSON.stringify({
      positions: {
        [A]: {
          lastCompoundAt: "2026-09-15T17:53:11.894Z",
          residuals: { "0xPool": { token0: "5", token1: "6" } },
        },
      },
    });
    fs.writeFileSync(file, old);
    const dry = clearScanDerivedConfig({ dir, dryRun: true });
    assert.deepEqual(dry, { positions: 0, keys: 0, unkept: 1 });
    assert.equal(fs.readFileSync(file, "utf8"), old);
    const r = clearScanDerivedConfig({ dir });
    assert.deepEqual(r, { positions: 0, keys: 0, unkept: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).positions[A], {
      lastCompoundAt: "2026-09-15T17:53:11.894Z",
    });
  });

  it("clears stopped positions as well as running ones", () => {
    write({
      global: {},
      positions: { [A]: fullSlot("running"), [B]: fullSlot("stopped") },
    });
    const r = clearScanDerivedConfig({ dir });
    assert.equal(r.positions, 2);
    assert.equal("compoundedAmount0" in read().positions[B], false);
  });

  it("leaves the global section untouched", () => {
    const global = { telegramEvents: { x: true }, gasFeePct: 0.5 };
    write({ global, positions: { [A]: fullSlot("running") } });
    clearScanDerivedConfig({ dir });
    assert.deepEqual(read().global, global);
  });

  it("reports how much it removed", () => {
    write({ global: {}, positions: { [A]: fullSlot("running") } });
    const r = clearScanDerivedConfig({ dir });
    assert.equal(r.positions, 1);
    assert.equal(r.keys, CHAIN_DERIVED_POSITION_KEYS.length);
  });

  it("a dry run reports the same counts and changes nothing", () => {
    write({ global: {}, positions: { [A]: fullSlot("running") } });
    const before = fs.readFileSync(file(), "utf8");
    const r = clearScanDerivedConfig({ dir, dryRun: true });
    assert.equal(r.keys, CHAIN_DERIVED_POSITION_KEYS.length);
    assert.equal(fs.readFileSync(file(), "utf8"), before);
  });

  it("snapshots the pre-clear file to bot-config.backup.json", () => {
    // The recovery path the command's output points the operator to.
    write({ global: {}, positions: { [A]: fullSlot("running") } });
    clearScanDerivedConfig({ dir });
    const backup = JSON.parse(
      fs.readFileSync(path.join(dir, "bot-config.backup.json"), "utf8"),
    );
    assert.equal(backup.positions[A].compoundedAmount0, 1111.16);
  });

  it("does not rewrite a config with nothing to clear", () => {
    write({ global: {}, positions: { [A]: { status: "running" } } });
    const mtime = fs.statSync(file()).mtimeMs;
    const r = clearScanDerivedConfig({ dir });
    assert.equal(r.keys, 0);
    assert.equal(fs.statSync(file()).mtimeMs, mtime);
  });

  it("never overwrites a config it could not parse", () => {
    /*-
     *  `loadConfig` returns an empty config for a damaged file. Saving
     *  that would replace a recoverable file with an empty one.
     */
    fs.writeFileSync(file(), "{ this is not json");
    const r = clearScanDerivedConfig({ dir });
    assert.equal(r.keys, 0);
    assert.equal(fs.readFileSync(file(), "utf8"), "{ this is not json");
  });

  it("does nothing when there is no config at all", () => {
    const r = clearScanDerivedConfig({ dir });
    assert.deepEqual(r, { positions: 0, keys: 0, unkept: 0 });
    assert.equal(fs.existsSync(file()), false);
  });
});

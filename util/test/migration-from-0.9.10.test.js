/**
 * @file util/test/migration-from-0.9.10.test.js
 * @description Tests for the migration's from-0.9.10 steps
 *   (util/migration/from-0.9.10/): the settings for retrying a rebalance
 *   the price outran come out, and so does a gentle-stop interval longer
 *   than its range allows. Such an install starts once the migration has
 *   run.
 *
 *   The install a case builds holds a whole copy of app-runtime.json,
 *   made from the shipped file with the retry settings and a five-minute
 *   gentle-stop interval put back, and a `.env` setting the retry limit. The longest interval the tests
 *   expect is read from the shipped setting-bounds.json, so they follow
 *   its range. Each case's install is in a temp folder of its own, so no
 *   operator file is in reach.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");
const { settingsProblems } = require("../../src/lib/settings-check");
const { runMigration, report } = require("../migration");
const { keepCopy } = require("../migration/settings-copies");

const SHIPPED = path.join(
  __dirname,
  "..",
  "..",
  "app-config",
  "app-defaults-for-user-configurable",
);
const USER = "app-config/user-configurable";
const RUNTIME = `${USER}/app-runtime.json`;

/** A shipped file, parsed afresh, so a case may change it. */
const shipped = (file) =>
  JSON.parse(fs.readFileSync(path.join(SHIPPED, file), "utf8"));

/** The gentle-stop interval's shipped range. */
const INTERVAL = shipped("setting-bounds.json").timers.settings
  .gentleStopPollMs;

/** A whole copy of app-runtime.json with the settings the steps change, and an operator's own value. */
function runtimeToUpdate() {
  const runtime = shipped("app-runtime.json");
  runtime.tx.speedupSec = 90;
  Object.assign(runtime.tx, {
    retrySwapLimit: 8,
    _swapBackoff_comment: "How a rebalance is retried after the price moved.",
    swapBackoffBaseMs: 60000,
    swapBackoffMaxMs: 1200000,
  });
  // A five-minute gentle-stop interval, longer than its range allows.
  runtime.shutdown.gentleStopPollMs = 300000;
  return runtime;
}

const ENV_TO_UPDATE = [
  "# The operator's own note stays.",
  "REBALANCE_RETRY_SWAP_LIMIT=6",
  "CHECK_INTERVAL_SEC=300",
  "",
].join("\n");

/** Write `text` to `rel` in `root`. */
function put(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** An install with `runtime` as its copy of app-runtime.json, and `env` as its `.env` when given. */
function installWith(runtime, env) {
  const root = makeTestTempFolder("migration-from-0.9.10");
  put(root, RUNTIME, JSON.stringify(runtime, null, 2));
  if (env !== undefined) {
    put(root, ".env", env);
    fs.chmodSync(path.join(root, ".env"), 0o600);
  }
  return root;
}

/** An install the from-0.9.10 steps update. */
const installToUpdate = (env = ENV_TO_UPDATE) =>
  installWith(runtimeToUpdate(), env);

const read = (root, rel) =>
  JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));

/** Every problem the startup check finds in the install at `root`. */
const problemsAt = (root) =>
  settingsProblems({
    userDir: path.join(root, USER),
    envFile: path.join(root, ".env"),
    env: {},
    botConfigFile: path.join(root, USER, "bot-config.json"),
    recordsFile: path.join(root, "app-data", "position-records.json"),
  });

describe("an install the from-0.9.10 steps update", () => {
  it("would not start before the migration, and starts after it", () => {
    const root = installToUpdate();
    const before = problemsAt(root).join("\n");
    for (const said of [
      "tx.retrySwapLimit is not a setting",
      "tx.swapBackoffBaseMs is not a setting",
      "tx.swapBackoffMaxMs is not a setting",
      "REBALANCE_RETRY_SWAP_LIMIT is not a setting",
      "shutdown.gentleStopPollMs must be",
    ])
      assert.ok(before.includes(said), before);
    runMigration({ root });
    assert.deepEqual(problemsAt(root), []);
  });

  it("keeps a copy of app-runtime.json, as it was, in tmp/", () => {
    // Two steps change the file; the oldest copy is the file as it was.
    const root = installToUpdate();
    runMigration({ root });
    const kept = fs
      .readdirSync(path.join(root, "tmp"))
      .filter((f) => f.startsWith("app-runtime.pre-migration-"))
      .sort();
    assert.ok(kept.length >= 1, kept.join(", "));
    assert.deepEqual(read(root, `tmp/${kept[0]}`), runtimeToUpdate());
  });

  it("changes nothing on a dry run, and nothing more when run again", () => {
    const root = installToUpdate();
    const runtimeBefore = fs.readFileSync(path.join(root, RUNTIME), "utf8");
    const dry = report(runMigration({ root, dryRun: true }), true);
    assert.match(dry, /would remove tx\.retrySwapLimit/);
    assert.match(dry, /would make REBALANCE_RETRY_SWAP_LIMIT a comment/);
    assert.match(dry, /would remove shutdown\.gentleStopPollMs/);
    assert.equal(
      fs.readFileSync(path.join(root, RUNTIME), "utf8"),
      runtimeBefore,
    );
    assert.equal(
      fs.readFileSync(path.join(root, ".env"), "utf8"),
      ENV_TO_UPDATE,
    );
    runMigration({ root });
    assert.equal(
      report(runMigration({ root }), false),
      "Nothing to change: this install is up to date.",
    );
  });
});

describe("the settings for retrying a rebalance the price outran", () => {
  it("come out of the copy, which keeps the operator's own", () => {
    const root = installToUpdate();
    runMigration({ root });
    assert.deepEqual(read(root, RUNTIME).tx, {
      ...shipped("app-runtime.json").tx,
      speedupSec: 90,
    });
  });

  it("make the retry limit in .env a comment, never quoting its value", () => {
    const root = installToUpdate();
    const said = report(runMigration({ root }), false);
    const env = fs.readFileSync(path.join(root, ".env"), "utf8");
    assert.match(env, /^# REBALANCE_RETRY_SWAP_LIMIT=6$/m);
    assert.match(env, /^# The operator's own note stays\.$/m);
    assert.match(env, /^CHECK_INTERVAL_SEC=300$/m);
    assert.match(said, /made REBALANCE_RETRY_SWAP_LIMIT a comment/);
    assert.ok(!/REBALANCE_RETRY_SWAP_LIMIT\s*=/.test(said), said);
    assert.equal(fs.statSync(path.join(root, ".env")).mode & 0o777, 0o600);
  });

  it("make an exported retry limit a comment too", () => {
    const root = installToUpdate("export REBALANCE_RETRY_SWAP_LIMIT=6\n");
    runMigration({ root });
    assert.equal(
      fs.readFileSync(path.join(root, ".env"), "utf8"),
      "# LP Ranger does not read REBALANCE_RETRY_SWAP_LIMIT; util/migration made it a comment:\n" +
        "# export REBALANCE_RETRY_SWAP_LIMIT=6\n",
    );
  });
});

describe("a gentle-stop interval", () => {
  it("comes out whenever it is longer than LP Ranger allows, saying so", () => {
    for (const ms of [INTERVAL.max + 1, 300000, 3600000]) {
      const root = installWith({
        shutdown: { gentleStopPollMs: ms, exitTimeoutMs: 4000 },
      });
      const said = report(runMigration({ root }), false);
      assert.deepEqual(read(root, RUNTIME), {
        shutdown: { exitTimeoutMs: 4000 },
      });
      assert.ok(
        said.includes(
          `removed shutdown.gentleStopPollMs: ${ms} is over the ${INTERVAL.max} ms`,
        ),
        said,
      );
    }
  });

  it("stays when LP Ranger allows it, as does a copy without one", () => {
    for (const runtime of [
      { shutdown: { gentleStopPollMs: INTERVAL.max } },
      { shutdown: { gentleStopPollMs: INTERVAL.min } },
      { shutdown: { exitTimeoutMs: 4000 } },
      { tx: { speedupSec: 90 } },
    ]) {
      const root = installWith(runtime);
      assert.equal(
        report(runMigration({ root }), false),
        "Nothing to change: this install is up to date.",
      );
      assert.deepEqual(read(root, RUNTIME), runtime);
    }
  });
});

describe("keepCopy", () => {
  it("keeps the older file when two steps name their copies alike", () => {
    /*-
     *  Two steps of one run can change the same file in the same
     *  millisecond. The first copy is the file before the run, which is
     *  what undoing the run needs.
     */
    const root = makeTestTempFolder("migration-keep-copy");
    const file = path.join(root, "app-runtime.json");
    fs.writeFileSync(file, '{ "before": "the run" }');
    keepCopy(root, file, "same-stamp");
    fs.writeFileSync(file, '{ "after": "the first step" }');
    keepCopy(root, file, "same-stamp");
    assert.deepEqual(
      read(root, "tmp/app-runtime.pre-migration-same-stamp.json"),
      { before: "the run" },
    );
  });
});

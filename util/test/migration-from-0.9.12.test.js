/**
 * @file util/test/migration-from-0.9.12.test.js
 * @description Tests for the migration's from-0.9.12 step
 *   (util/migration/from-0.9.12/): each reference token of the dust
 *   threshold, in the operator's copy of dust-threshold.json, takes a
 *   `priceServices` group for its ids at the price services. Such an
 *   install starts once the migration has run.
 *
 *   The dust threshold is counted in units of a reference asset, and
 *   `priceSourceTokens` lists the tokens its price is read from, each
 *   with the ids of its own chain at the price services. LP Ranger keeps
 *   one id for each service in a group, the same group a chain has in
 *   chains.json.
 *
 *   The install a case builds holds a whole copy of dust-threshold.json,
 *   made from the shipped file with two ids put back on each token itself,
 *   and an operator's own threshold. Each case's install is in a temp
 *   folder of its own, so no operator file is in reach.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");
const { settingsProblems } = require("../../src/lib/settings-check");
const { PRICE_SERVICE_ID_KEYS } = require("../../src/lib/price-service-ids");
const { runMigration, report } = require("../migration");

const SHIPPED = path.join(
  __dirname,
  "..",
  "..",
  "app-config",
  "app-defaults-for-user-configurable",
);
const USER = "app-config/user-configurable";
const DUST = `${USER}/dust-threshold.json`;

/** The ids a token can carry on itself, outside the group. */
const NAMED_ON_THE_TOKEN = ["dexScreenerChain", "moralisChain"];

/** A shipped file, parsed afresh, so a case may change it. */
const shipped = (file) =>
  JSON.parse(fs.readFileSync(path.join(SHIPPED, file), "utf8"));

/** A whole copy of dust-threshold.json with the ids on each token, and an operator's own threshold. */
function dustToUpdate() {
  const dust = shipped("dust-threshold.json");
  dust.thresholdUnits = 0.0005;
  for (const t of dust.priceSourceTokens) {
    for (const key of NAMED_ON_THE_TOKEN) t[key] = t.priceServices[key];
    delete t.priceServices;
  }
  return dust;
}

/** An install with `dust` as its copy of dust-threshold.json. */
function installWith(dust) {
  const root = makeTestTempFolder("migration-from-0.9.12");
  const file = path.join(root, DUST);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(dust, null, 2));
  return root;
}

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

/** A token's ids as the step leaves them: those it named, "" for the rest. */
const idsKept = (ids) =>
  Object.fromEntries(
    PRICE_SERVICE_ID_KEYS.map((key) => [
      key,
      NAMED_ON_THE_TOKEN.includes(key) ? ids[key] : "",
    ]),
  );

describe("an install the from-0.9.12 step updates", () => {
  it("would not start before the migration, and starts after it", () => {
    const root = installWith(dustToUpdate());
    const before = problemsAt(root).join("\n");
    for (const said of [
      "dust-threshold.json → priceSourceTokens[0].moralisChain is not a setting",
      "dust-threshold.json → priceSourceTokens[0].dexScreenerChain is not a setting",
      "dust-threshold.json → priceSourceTokens[0].priceServices",
      "dust-threshold.json → priceSourceTokens[1].priceServices",
    ])
      assert.ok(before.includes(said), before);
    runMigration({ root });
    assert.deepEqual(problemsAt(root), []);
  });

  it("keeps each token's own ids, and every other value of the copy", () => {
    const root = installWith(dustToUpdate());
    runMigration({ root });
    const now = read(root, DUST);
    const ships = shipped("dust-threshold.json");
    assert.equal(now.thresholdUnits, 0.0005);
    assert.equal(now.fallbackThresholdUsd, ships.fallbackThresholdUsd);
    assert.deepEqual(
      now.priceSourceTokens,
      ships.priceSourceTokens.map((t) => ({
        symbol: t.symbol,
        name: t.name,
        address: t.address,
        priceServices: idsKept(t.priceServices),
      })),
    );
  });

  it("says which token it changed, and which services it names no id for", () => {
    const root = installWith(dustToUpdate());
    const text = report(runMigration({ root }), false);
    const unnamed = PRICE_SERVICE_ID_KEYS.filter(
      (key) => !NAMED_ON_THE_TOKEN.includes(key),
    );
    for (const { symbol } of shipped("dust-threshold.json").priceSourceTokens)
      assert.ok(
        text.includes(
          `dust-threshold.json: moved ${symbol}'s ids at the price ` +
            `services into priceServices; it names no ${unnamed.join(", no ")}`,
        ),
        text,
      );
  });

  it("keeps a copy of dust-threshold.json, as it was, in tmp/", () => {
    const root = installWith(dustToUpdate());
    runMigration({ root });
    const kept = fs
      .readdirSync(path.join(root, "tmp"))
      .filter((f) => f.startsWith("dust-threshold.pre-migration-"));
    assert.equal(kept.length, 1, kept.join(", "));
    assert.deepEqual(read(root, `tmp/${kept[0]}`), dustToUpdate());
  });

  it("changes nothing on a dry run, and nothing more when run again", () => {
    const root = installWith(dustToUpdate());
    const before = fs.readFileSync(path.join(root, DUST), "utf8");
    const dry = report(runMigration({ root, dryRun: true }), true);
    assert.match(dry, /would move PAXG's ids at the price services/);
    assert.equal(fs.readFileSync(path.join(root, DUST), "utf8"), before);
    runMigration({ root });
    const after = fs.readFileSync(path.join(root, DUST), "utf8");
    assert.equal(
      report(runMigration({ root }), false),
      "Nothing to change: this install is up to date.",
    );
    assert.equal(fs.readFileSync(path.join(root, DUST), "utf8"), after);
  });
});

describe("a copy the step has nothing to change in", () => {
  it("is left as it is when each token's ids are already in its priceServices group", () => {
    const root = installWith(shipped("dust-threshold.json"));
    const before = fs.readFileSync(path.join(root, DUST), "utf8");
    assert.equal(
      report(runMigration({ root }), false),
      "Nothing to change: this install is up to date.",
    );
    assert.equal(fs.readFileSync(path.join(root, DUST), "utf8"), before);
  });

  it("is left as it is when it sets the threshold alone", () => {
    const root = installWith({ thresholdUnits: 0.0005 });
    assert.equal(
      report(runMigration({ root }), false),
      "Nothing to change: this install is up to date.",
    );
    assert.deepEqual(read(root, DUST), { thresholdUnits: 0.0005 });
    assert.deepEqual(problemsAt(root), []);
  });
});

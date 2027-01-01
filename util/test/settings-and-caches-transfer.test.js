"use strict";

/**
 * @file util/test/settings-and-caches-transfer.test.js
 * @description The settings and caches transfer tool's two commands
 *   (util/end-user/settings-and-caches-transfer/).
 *
 *   An export writes everything an installation keeps for its operator to
 *   one file, the secrets in `.env` left out and named. An import puts
 *   those files in the place of an installation's own and touches nothing
 *   else; it first names what goes and asks once, anything but y being no,
 *   and it saves what was there as a file that brings it back. Every check
 *   that fails leaves the installation exactly as it was.
 *
 *   The installations are made up, each in a temp folder
 *   (util/test/_settings-and-caches-installs.js). Two more files test the
 *   tool: settings-and-caches-transfer-versions.test.js, what it makes of
 *   LP Ranger's versions, and settings-and-caches-transfer-parts.test.js,
 *   the parts the commands are built of and the commands as an operator
 *   starts them.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  VERSION,
  NOW,
  WALLET_A,
  WALLET_B,
  SETTINGS,
  CACHE,
  SECRETS_A,
  CARRIED_A,
  FILES_A,
  CARRIED_B,
  OTHERS_B,
  FILES_B,
  walletText,
  install,
  snapshot,
  toolFiles,
  run,
  exportedA,
  carriedIn,
  handMade,
} = require("./_settings-and-caches-installs");

const LATER = () => new Date(NOW.getTime() + 60_000);
const modeOf = (file) => fs.statSync(file).mode & 0o777;

/** What keeps either command from starting its work, and its words. */
const NOT_NOW = {
  "the server runs here": [
    { running: () => ({ server: 41, bot: null, unknown: [] }) },
    /server is running here \(PID 41\)/,
  ],
  "the headless bot runs here": [
    { running: () => ({ server: null, bot: 42, unknown: [] }) },
    /headless bot is running here \(PID 42\)/,
  ],
  "a process it cannot tell apart from LP Ranger runs here": [
    { running: () => ({ server: null, bot: null, unknown: ["PID 43"] }) },
    /PID 43 may be LP Ranger/,
  ],
};

describe("an export of the settings and caches", () => {
  it("writes one file, which only its owner can read, with everything LP Ranger keeps for its operator, and changes nothing else", async () => {
    const a = install(FILES_A);
    const done = await run(a, ["export"]);
    assert.equal(done.code, 0, done.text);
    assert.deepEqual(
      toolFiles(a).map((f) => path.basename(f)),
      ["settings-and-caches-1a2b3c4d-2026-12-31T21-04-33Z.tar.xz"],
    );
    assert.equal(modeOf(toolFiles(a)[0]), 0o600);
    const { contents, files } = await carriedIn(toolFiles(a)[0]);
    assert.deepEqual(files, CARRIED_A);
    assert.deepEqual(contents.madeBy, VERSION);
    assert.deepEqual(snapshot(a), FILES_A, "the installation is as it was");
  });

  it("leaves out the secrets and the comments of .env, naming each secret and showing none", async () => {
    const a = install(FILES_A);
    const done = await run(a, ["export"]);
    const { files, leftOut } = await carriedIn(toolFiles(a)[0]);
    assert.deepEqual(leftOut, ["PRIVATE_KEY", "WALLET_PASSWORD"]);
    assert.match(done.text, /PRIVATE_KEY, WALLET_PASSWORD/);
    for (const shown of [...Object.values(files), done.text])
      for (const hidden of Object.values(SECRETS_A))
        assert.ok(!shown.includes(hidden));
  });

  it("says what the file holds, the wallet by its address, and to run LP Ranger in only one of the two installations", async () => {
    const done = await run(install(FILES_A), ["export"]);
    const held = done.text.match(/^ {2}- .*$/gm);
    assert.deepEqual(held.slice(0, 4), [
      `  - the wallet ${WALLET_A}`,
      "  - the saved api keys",
      "  - settings: bot-config.json, bot-config.backup.json, logging.json, .env",
      "  - records: position-records.json, position-records.backup.json, pool-daily-counts.json, rebalance_log.json",
    ]);
    assert.match(held[4], /^ {2}- the blockchain scan cache: 2 file\(s\), /);
    assert.equal(held.length, 5);
    assert.match(done.text, /LP Ranger in only one of the two installations/);
  });

  it("carries the rebalance log from wherever the settings keep it", async () => {
    const far = path.join(install(), "far-away.json");
    for (const [settings, at] of [
      [{ ".env": "LOG_FILE=./app-data/elsewhere.json\n" }, null],
      [{ ".env": `LOG_FILE=${far}\n` }, far],
      [
        {
          [`${SETTINGS}/app-runtime.json`]: JSON.stringify({
            log: { file: "app-data/elsewhere.json" },
          }),
        },
        null,
      ],
    ]) {
      const a = install(settings);
      const log = at ?? path.join(a, "app-data", "elsewhere.json");
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.writeFileSync(log, '[{"from":"elsewhere"}]');
      const done = await run(a, ["export"]);
      assert.equal(done.code, 0, done.text);
      const { files } = await carriedIn(toolFiles(a)[0]);
      assert.equal(
        files["app-data/rebalance_log.json"],
        '[{"from":"elsewhere"}]',
      );
    }
  });

  for (const [why, [seams, words]] of Object.entries(NOT_NOW))
    it(`writes nothing while ${why}`, async () => {
      const a = install(FILES_A);
      const done = await run(a, ["export"], seams);
      assert.equal(done.code, 1);
      assert.match(done.text, words);
      assert.deepEqual(toolFiles(a), []);
    });

  it("writes nothing when the installation has nothing of its own", async () => {
    const a = install({ [`${SETTINGS}/README.md`]: "shipped" });
    const done = await run(a, ["export"]);
    assert.equal(done.code, 1);
    assert.match(done.text, /Nothing to export/);
    assert.deepEqual(toolFiles(a), []);
  });

  it("writes nothing when LP Ranger would not start on the settings, listing each problem by its file", async () => {
    const a = install({
      ...FILES_A,
      [`${SETTINGS}/logging.json`]: '{"path":5}',
      ".env": "PORT=http\nNO_SUCH_SETTING=1\n",
    });
    const done = await run(a, ["export"]);
    assert.equal(done.code, 1);
    assert.match(done.text, /Nothing was exported/);
    assert.match(done.text, /logging\.json/);
    assert.match(done.text, /PORT in \.env/);
    assert.match(done.text, /NO_SUCH_SETTING is not a setting/);
    assert.deepEqual(toolFiles(a), []);
  });
});

describe("an import of the settings and caches", () => {
  it("puts the file's in the place of the installation's own, and touches nothing else in it", async () => {
    const file = await exportedA();
    const b = install(FILES_B);
    const done = await run(b, ["import", file], { answer: "y" });
    assert.equal(done.code, 0, done.text);
    assert.deepEqual(snapshot(b), { ...CARRIED_A, ...OTHERS_B });
  });

  it("asks once, naming the wallet, the files and the secrets that go; Enter is no, and changes nothing", async () => {
    const file = await exportedA();
    const b = install(FILES_B);
    const done = await run(b, ["import", file]);
    assert.equal(done.code, 1);
    assert.equal(done.asked.length, 1);
    const [question] = done.asked;
    assert.ok(question.includes(`the wallet ${WALLET_B}`));
    assert.match(question, /settings: bot-config\.json, chains\.json, \.env/);
    assert.match(question, /records: rebalance_log\.json/);
    assert.match(question, /scan cache: 1 file/);
    assert.match(question, /\nNOT saved: PRIVATE_KEY, which \.env holds /);
    assert.match(question, /\nAre you sure\? \[y\/N\] $/);
    assert.doesNotMatch(question, /WARNING/, "one version wrote and reads it");
    assert.match(done.text, /Exiting now\. Nothing was changed/);
    assert.deepEqual(snapshot(b), FILES_B);
    assert.deepEqual(toolFiles(b), []);
  });

  it("goes ahead on y or Y, and on no other answer", async () => {
    const file = await exportedA();
    for (const [answer, code] of [
      ["y", 0],
      ["Y", 0],
      ["yes", 1],
      ["n", 1],
      ["", 1],
    ]) {
      const b = install(FILES_B);
      const done = await run(b, ["import", file], { answer });
      assert.equal(done.code, code, answer);
      if (code === 1) assert.deepEqual(snapshot(b), FILES_B, answer);
    }
  });

  it("asks nothing of an installation that has nothing of its own, and saves nothing", async () => {
    const b = install({ [`${SETTINGS}/README.md`]: "shipped" });
    const done = await run(b, ["import", await exportedA()]);
    assert.equal(done.code, 0, done.text);
    assert.deepEqual(done.asked, []);
    assert.deepEqual(toolFiles(b), []);
    assert.deepEqual(snapshot(b), {
      ...CARRIED_A,
      [`${SETTINGS}/README.md`]: "shipped",
    });
  });

  it("first saves the installation's own, and importing that file brings them back", async () => {
    const b = install(FILES_B);
    await run(b, ["import", await exportedA()], { answer: "y" });
    const saved = toolFiles(b);
    assert.deepEqual(
      saved.map((f) => path.basename(f)),
      [
        "settings-and-caches-before-import-1a2b3c4d-2026-12-31T21-04-33Z.tar.xz",
      ],
    );
    assert.equal(modeOf(saved[0]), 0o600);
    const back = await run(b, ["import", saved[0]], {
      answer: "y",
      now: LATER,
    });
    assert.equal(back.code, 0, back.text);
    assert.deepEqual(snapshot(b), { ...CARRIED_B, ...OTHERS_B });
    assert.match(back.text, /leaves out PRIVATE_KEY/);
  });

  it("never writes over a file it made in the same second, and then changes nothing", async () => {
    const b = install(FILES_B);
    await run(b, ["import", await exportedA()], { answer: "y" });
    const [saved] = toolFiles(b);
    const before = fs.readFileSync(saved);
    const again = await run(b, ["import", saved], { answer: "y" });
    assert.equal(again.code, 1);
    assert.match(again.text, /Nothing was written.*is there already/);
    assert.deepEqual(fs.readFileSync(saved), before);
    assert.deepEqual(snapshot(b), { ...CARRIED_A, ...OTHERS_B });
  });

  it("keeps the permissions of each file it replaces, and lets only its owner read a new one", async () => {
    const b = install(FILES_B);
    fs.chmodSync(path.join(b, SETTINGS, "wallet.json"), 0o640);
    await run(b, ["import", await exportedA()], { answer: "y" });
    assert.equal(modeOf(path.join(b, SETTINGS, "wallet.json")), 0o640);
    assert.equal(modeOf(path.join(b, SETTINGS, "api-keys.json")), 0o600);
  });

  it("names the secrets the other installation's .env held, and says to run LP Ranger in only one of the two", async () => {
    const done = await run(install(FILES_B), ["import", await exportedA()], {
      answer: "y",
    });
    assert.match(done.text, /leaves out PRIVATE_KEY, WALLET_PASSWORD/);
    assert.match(done.text, /never in both/);
  });

  it("replaces settings LP Ranger does not start on, saying an import refuses the file they are saved in", async () => {
    for (const log of ["null", '{"file":5}']) {
      const b = install({
        ...OTHERS_B,
        [`${SETTINGS}/wallet.json`]: "{ cut sho",
        [`${SETTINGS}/app-runtime.json`]: `{"log":${log}}`,
        "app-data/rebalance_log.json": '[{"from":"b"}]',
        ".env": "PORT=http\n",
      });
      const done = await run(b, ["import", await exportedA()], {
        answer: "y",
      });
      assert.equal(done.code, 0, done.text);
      assert.match(done.asked[0], /a wallet file LP Ranger cannot read/);
      assert.match(done.text, /an import refuses that file\. tar -xf opens it/);
      assert.deepEqual(snapshot(b), { ...CARRIED_A, ...OTHERS_B });
    }
  });
});

describe("where an import puts the rebalance log", () => {
  /** A file whose settings keep the log at `place`, as A's. */
  const withLogAt = (place) =>
    handMade({
      files: {
        ".env": `LOG_FILE=${place}\n`,
        "app-data/rebalance_log.json": '[{"from":"a"}]',
      },
    });

  it("is where the file's settings keep it, outside the installation too", async () => {
    const far = path.join(install(), "logs", "far-away.json");
    const b = install(FILES_B);
    const done = await run(b, ["import", await withLogAt(far)], {
      answer: "y",
    });
    assert.equal(done.code, 0, done.text);
    assert.equal(fs.readFileSync(far, "utf8"), '[{"from":"a"}]');
    assert.deepEqual(snapshot(b), {
      ".env": `LOG_FILE=${far}\n`,
      ...OTHERS_B,
    });
  });

  it("is never over a file that is not the installation's own, and then nothing changes", async () => {
    const other = path.join(install({ "log.json": "not ours" }), "log.json");
    const b = install(FILES_B);
    const done = await run(b, ["import", await withLogAt(other)], {
      answer: "y",
    });
    assert.equal(done.code, 1);
    assert.match(done.text, /log\.json, and a file that is not this/);
    assert.deepEqual(done.asked, []);
    assert.equal(fs.readFileSync(other, "utf8"), "not ours");
    assert.deepEqual(snapshot(b), FILES_B);
  });

  it("may hold the same log already, as when both installations are on one computer", async () => {
    const same = '[{"from":"a"}]';
    const shared = path.join(install({ "log.json": same }), "log.json");
    const b = install(FILES_B);
    const done = await run(b, ["import", await withLogAt(shared)], {
      answer: "y",
    });
    assert.equal(done.code, 0, done.text);
    assert.equal(fs.readFileSync(shared, "utf8"), same);
  });

  it("must be a place it can write to, and otherwise nothing changes", async () => {
    // Too long a name once the import writes it beside its place.
    const place = `./app-data/${"x".repeat(245)}.json`;
    const b = install(FILES_B);
    const done = await run(b, ["import", await withLogAt(place)], {
      answer: "y",
    });
    assert.equal(done.code, 1);
    assert.match(done.text, /Nothing was changed: ENAMETOOLONG/);
    assert.deepEqual(snapshot(b), FILES_B);
  });
});

describe("an import that is refused", () => {
  /** Import `file` into B: refused with `words`, nothing asked or changed. */
  async function refused(file, words, seams = {}) {
    const b = install(FILES_B);
    const done = await run(b, ["import", file], { answer: "y", ...seams });
    assert.equal(done.code, 1, done.text);
    assert.match(done.text, words);
    assert.doesNotMatch(done.text, /format differences/);
    assert.deepEqual(done.asked, []);
    assert.deepEqual(snapshot(b), FILES_B);
    assert.deepEqual(toolFiles(b), []);
  }

  for (const [why, [seams, words]] of Object.entries(NOT_NOW))
    it(`changes nothing while ${why}`, async () =>
      refused(await exportedA(), words, seams));

  it("is of a file that is not there", async () =>
    refused(
      path.join(install(), "none.tar.xz"),
      /Cannot read .*none\.tar\.xz/,
    ));

  it("is of a file that is not a .tar.xz file, or was cut short", async () => {
    const not = path.join(install({ "x.tar.xz": "not one" }), "x.tar.xz");
    await refused(not, /not a \.tar\.xz file, or it is damaged/);
    const whole = fs.readFileSync(await exportedA());
    fs.writeFileSync(not, whole.subarray(0, whole.length - 100));
    await refused(not, /not a \.tar\.xz file, or it is damaged/);
  });

  it("is of a file another tool wrote", async () =>
    refused(
      await handMade({ contents: { kind: "something else" } }),
      /not a transfer file of this tool/,
    ));

  it("is of a file with a file altered, missing or not listed", async () => {
    const wallet = `${SETTINGS}/wallet.json`;
    const files = { [wallet]: walletText(WALLET_A) };
    for (const [contents, words] of [
      [{ files: { [wallet]: "00" } }, /wallet\.json does not match its check/],
      [{ files: {} }, /wallet\.json", which it does not list/],
      [{ files: null }, /list of files is missing/],
    ])
      await refused(await handMade({ files, contents }), words);
    await refused(
      await handMade({ contents: { files: { [wallet]: "00" } } }),
      /wallet\.json is missing from it/,
    );
  });

  it("is of a file with any file a transfer never holds", async () => {
    for (const p of [
      "src/server.js",
      "app-data/util/x.json",
      `${SETTINGS}/no-such-settings.json`,
      `${CACHE}/.DS_Store`,
    ])
      await refused(
        await handMade({ files: { [p]: "{}" } }),
        /which this LP Ranger version does not carry/,
      );
  });

  it("is of a file whose list of the secrets it leaves out is missing, or names what is none", async () => {
    for (const leftOut of [undefined, "PRIVATE_KEY", ["PORT"], [5]])
      await refused(
        await handMade({ contents: { leftOut } }),
        /list of the secrets left out is missing, or names what is no secret/,
      );
  });

  it("is of a file with settings LP Ranger would not start on, naming each problem by its file", async () =>
    refused(
      await handMade({
        files: {
          ".env": "PORT=http\n",
          [`${SETTINGS}/bot-config.json`]: '{"global":{"nope":1}}',
          [`${CACHE}/lp-position-accounting-ledgers/x.json`]: "{}",
        },
      }),
      /does not start on the settings in it[^]*PORT in \.env[^]*bot-config\.json → global\.nope[^]* {2}- app-data\/scan-cache\/lp-position-accounting-ledgers\/x\.json/,
    ));
});

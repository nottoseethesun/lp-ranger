"use strict";

/**
 * @file util/test/settings-and-caches-transfer-parts.test.js
 * @description What the settings and caches transfer tool is built of
 *   (util/end-user/settings-and-caches-transfer/): the tarball and what it
 *   refuses, what is carried of `.env`, which files a transfer may hold,
 *   the check of a transfer's settings, and the files' replacement. Then
 *   the two commands as an operator starts them, each a process of its own
 *   in a made-up installation's folder, where LP Ranger's modules name the
 *   files they keep.
 *
 *   What each command does and refuses is tested in
 *   util/test/settings-and-caches-transfer.test.js.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const dotenv = require("dotenv");
const { packTar } = require("modern-tar");

const {
  packed,
  unpacked,
} = require("../end-user/settings-and-caches-transfer/tarball");
const {
  isCarriedPath,
  carriedEnv,
  checkSettings,
  replaceFiles,
} = require("../end-user/settings-and-caches-transfer/installation");
const {
  NOW,
  SETTINGS,
  CACHE,
  CARRIED_A,
  FILES_A,
  CARRIED_B,
  OTHERS_B,
  FILES_B,
  install,
  snapshot,
  toolFiles,
  exportedA,
} = require("./_settings-and-caches-installs");

const REPO = path.resolve(__dirname, "..", "..");
const HOW = { folder: "one-folder", at: NOW, xz: "xz" };

describe("the tarball", () => {
  it("gives back each file whole, an empty one and one with a long name too", async () => {
    const files = [
      { path: "empty.json", bytes: Buffer.alloc(0) },
      { path: "a/b/bytes", bytes: Buffer.from([0, 255, 10, 13, 128]) },
      { path: `a/${"n".repeat(230)}.json`, bytes: Buffer.from("long") },
    ];
    const got = await unpacked(await packed(files, HOW), { xz: "xz" });
    assert.deepEqual(
      [...got].map(([p, bytes]) => ({ path: p, bytes })),
      files,
    );
  });

  it("opens with tar -xf into one folder, named as the file is, for its owner alone, each file dated when it was exported", async () => {
    const file = await exportedA();
    const where = install();
    const { status, stderr } = spawnSync("tar", ["-xf", file, "-C", where], {
      encoding: "utf8",
    });
    assert.equal(status, 0, stderr);
    const folder = path.basename(file, ".tar.xz");
    assert.deepEqual(fs.readdirSync(where), [folder]);
    const { "contents.json": says, ...held } = snapshot(
      path.join(where, folder),
    );
    assert.equal(JSON.parse(says).madeAt, NOW.toISOString());
    assert.deepEqual(held, CARRIED_A);
    for (const p of fs.readdirSync(where, { recursive: true })) {
      const stat = fs.statSync(path.join(where, p));
      assert.equal(stat.mode & 0o777, stat.isDirectory() ? 0o700 : 0o600, p);
      if (stat.isFile()) assert.deepEqual(stat.mtime, NOW, p);
    }
  });

  it("is compressed at xz's strongest, whose dictionary is 64 MiB", async () => {
    const { stdout } = spawnSync(
      "xz",
      ["--list", "--verbose", "--verbose", await exportedA()],
      { encoding: "utf8" },
    );
    assert.match(stdout, /dict=64MiB/);
  });

  it("needs the program xz, and says how to install it when there is none", async () => {
    const xz = path.join(install(), "no-xz-here");
    for (const work of [
      () => packed([], { ...HOW, xz }),
      () => unpacked(Buffer.from("x"), { xz }),
    ])
      await assert.rejects(work, /xz is not installed.*brew install xz/);
  });

  it("says in the program's own words why it did not compress", async () => {
    // Node itself stands in for an xz that refuses what it is asked.
    await assert.rejects(
      () => packed([], { ...HOW, xz: process.execPath }),
      /xz did not compress it: .*bad option/s,
    );
  });

  it("is refused once it has unpacked to more than it may", async () => {
    const files = [{ path: "big", bytes: Buffer.alloc(3_000_000) }];
    const tarball = await packed(files, HOW);
    assert.ok(tarball.length < 10_000, "it is small until it is unpacked");
    await assert.rejects(
      () => unpacked(tarball, { xz: "xz", most: 1024 * 1024 }),
      /unpack to more than 1\.0 MB/,
    );
  });

  it("ends xz as soon as it has given more than the tarball may hold", async () => {
    // A stand-in for xz: it gives 64 MB, then notes that it got to the end.
    const folder = install();
    const xz = path.join(folder, "xz");
    const end = path.join(folder, "got-to-the-end");
    const code = `#!${process.execPath}
      const fs = require("fs");
      for (let n = 0; n < 1024; n++) fs.writeSync(1, Buffer.alloc(65536));
      fs.writeFileSync(${JSON.stringify(end)}, "");`;
    fs.writeFileSync(xz, code, { mode: 0o700 });
    await assert.rejects(
      () => unpacked(Buffer.from("x"), { xz, most: 1024 * 1024 }),
      /unpack to more than 1\.0 MB/,
    );
    assert.ok(!fs.existsSync(end));
  });

  it("is refused when it holds anything but files, each once, in one folder", async () => {
    const entry = (name, more = {}) => ({
      header: { name, type: "file", size: 1, mtime: NOW, ...more },
      body: more.type === undefined ? "x" : undefined,
    });
    for (const entries of [
      [entry("f/a"), entry("g/b")],
      [entry("f/a"), entry("f/a")],
      [entry("no-folder")],
      [entry("f/a"), entry("f/b", { type: "symlink", size: 0, linkname: "/" })],
      [entry("f/a"), entry("f/b", { type: "link", size: 0, linkname: "f/a" })],
    ]) {
      const tarball = spawnSync("xz", ["--stdout"], {
        input: await packTar(entries),
      }).stdout;
      await assert.rejects(
        () => unpacked(tarball, { xz: "xz" }),
        /which no transfer does/,
        JSON.stringify(entries.map((e) => e.header)),
      );
    }
  });
});

describe("what a transfer carries of .env", () => {
  it("reads back to the same values, whatever a value holds", () => {
    const text = [
      "PORT=5601 # a note",
      "LOG_FILE='/data/my logs/it#1.json'",
      `HOST="it's"`,
      'RPC_URL=`say "it\'s"`',
      "VERBOSE: true",
      "DRY_RUN=",
    ].join("\n");
    const { DRY_RUN, ...set } = dotenv.parse(text);
    assert.equal(DRY_RUN, "", "a blank variable sets nothing");
    assert.deepEqual(dotenv.parse(carriedEnv(text).text), set);
  });

  it("is nothing of a file that sets only secrets", () => {
    assert.deepEqual(carriedEnv("PRIVATE_KEY=0xab\nMORALIS_API_KEY=k\n"), {
      text: "",
      leftOut: ["PRIVATE_KEY", "MORALIS_API_KEY"],
    });
  });

  it("is refused when no quotes can hold a value", () => {
    assert.throws(
      () => carriedEnv("LOG_FILE=a'b`c\"d\n"),
      /\.env sets LOG_FILE to a value no quotes can hold/,
    );
  });
});

describe("the files a transfer may hold", () => {
  it("are the ones an installation keeps, and no other path", () => {
    for (const p of Object.keys(CARRIED_A)) assert.ok(isCarriedPath(p), p);
    for (const p of [
      "",
      "/etc/passwd",
      "../.env",
      "app-data/../.env",
      `${SETTINGS}/../../src/server.js`,
      `${SETTINGS}/README.md`,
      `${SETTINGS}/`,
      `${CACHE}/../x.json`,
      `${CACHE}/deeper/x.json`,
      "contents.json",
      "__proto__",
    ])
      assert.ok(!isCarriedPath(p), p);
  });
});

describe("the check of a transfer's settings", () => {
  it("works in a temporary folder that it removes, and never writes the wallet or the api keys there", (t) => {
    const temp = install();
    t.mock.method(os, "tmpdir", () => temp);
    const write = t.mock.method(fs, "writeFileSync");
    const files = Object.entries(CARRIED_A).map(([p, text]) => ({
      path: p,
      bytes: Buffer.from(text),
    }));
    const { reports } = checkSettings(files, path.join(temp, "none"), {});
    assert.deepEqual(reports, []);
    const wrote = write.mock.calls.map((c) => path.basename(c.arguments[0]));
    assert.ok(wrote.includes("bot-config.json"));
    assert.ok(!wrote.includes("wallet.json"));
    assert.ok(!wrote.includes("api-keys.json"));
    assert.deepEqual(fs.readdirSync(temp), []);
  });
});

describe("putting files in the place of others", () => {
  it("changes nothing, and leaves no part of a file, when the disk fills up as it writes", (t) => {
    const root = install({ "a.json": "old", "b.json": "old" });
    const incoming = ["a.json", "b.json"].map((name) => ({
      place: path.join(root, name),
      bytes: Buffer.from("new"),
    }));
    const write = fs.writeFileSync;
    t.mock.method(fs, "writeFileSync", (file, bytes, options) => {
      const full = path.basename(file).startsWith(".b.json");
      write(file, full ? bytes.subarray(0, 1) : bytes, options);
      if (full) throw new Error("ENOSPC: no space left on device, write");
    });
    assert.throws(
      () => replaceFiles(incoming, []),
      /^Error: Nothing was changed: ENOSPC/,
    );
    assert.deepEqual(snapshot(root), { "a.json": "old", "b.json": "old" });
  });

  it("says it stopped part way when a file cannot take its place, and leaves none beside its place", () => {
    const root = install({ "a.json": "old", "folder/in-the-way": "x" });
    const incoming = ["a.json", "folder", "b.json"].map((name) => ({
      place: path.join(root, name),
      bytes: Buffer.from("new"),
    }));
    assert.throws(() => replaceFiles(incoming, []), /stopped part way/);
    assert.deepEqual(snapshot(root), {
      "a.json": "new",
      "folder/in-the-way": "x",
    });
  });

  it("names an old file it cannot delete, and deletes the rest", () => {
    const root = install({ "gone.json": "old", "folder/kept": "x" });
    const at = (name) => path.join(root, name);
    const left = replaceFiles([], [at("folder"), at("gone.json")]);
    assert.equal(left.length, 1);
    assert.ok(left[0].startsWith(`${at("folder")} (`));
    assert.deepEqual(snapshot(root), { "folder/kept": "x" });
  });
});

describe("the commands as an operator starts them", () => {
  /** Start node in an installation's folder, no test's environment set. */
  const start = (root, args, input = "") =>
    spawnSync(process.execPath, args, {
      cwd: root,
      env: { PATH: process.env.PATH },
      input,
      encoding: "utf8",
    });
  const TOOL = path.join(REPO, "util/end-user/settings-and-caches-transfer");

  it("carry one installation's settings and caches to another, whose own .env has no say in it", () => {
    const a = install(FILES_A);
    const b = install(FILES_B);
    const exported = start(a, [TOOL, "export"]);
    assert.equal(exported.status, 0, exported.stderr);
    const [file] = toolFiles(a);
    const imported = start(b, [TOOL, "import", file], "y\n");
    assert.equal(imported.status, 0, imported.stderr);
    assert.deepEqual(snapshot(b), { ...CARRIED_A, ...OTHERS_B });
    /*-
     *  Moved first, as its name holds the second it was made in, and the
     *  tool refuses to write over it from a second run within that second.
     */
    const saved = path.join(install(), "saved.tar.xz");
    fs.renameSync(toolFiles(b)[0], saved);
    const back = start(b, [TOOL, "import", saved], "y\n");
    assert.equal(back.status, 0, back.stderr);
    assert.deepEqual(snapshot(b), { ...CARRIED_B, ...OTHERS_B });
  });

  it("carry each file LP Ranger keeps from the place LP Ranger keeps it", () => {
    const root = install();
    const code = `
      const from = (m) => require(${JSON.stringify(`${REPO}/src/`)} + m);
      const key = "pulsechain-0x${"1".repeat(40)}-0x${"3".repeat(40)}-1";
      const kept = {
        wallet: from("lib/wallet-manager").walletFilePath(),
        keys: from("lib/api-key-store").apiKeysPath(),
        settings: from("lib/bot-config-v2").botConfigPath(),
        records: from("lib/util/position-records").positionRecordsPath(),
        counts: from("bot/pool-daily-counts-file").poolDailyCountsPath(),
        log: from("lib/config").rebalanceLogPath(),
        cache: from("lib/scan-cache-dir").scanCachePath("x.json"),
        ledger: from("lib/lp-position-accounting-ledger-files").ledgerPath(key),
      };
      require("fs").writeFileSync("kept.json", JSON.stringify(kept));`;
    const { status, stderr } = start(root, ["-e", code]);
    assert.equal(status, 0, stderr);
    const kept = JSON.parse(fs.readFileSync(path.join(root, "kept.json")));
    for (const [what, file] of Object.entries(kept)) {
      const p = path.relative(fs.realpathSync(root), path.resolve(root, file));
      assert.ok(isCarriedPath(p.split(path.sep).join("/")), `${what}: ${p}`);
    }
  });

  it("print their help and change nothing", () => {
    const root = install(FILES_B);
    for (const args of [["--help"], ["import", "--help"]]) {
      const { status, stdout } = start(root, [TOOL, ...args]);
      assert.equal(status, 0);
      assert.match(stdout, /Usage: settings-and-caches-transfer/);
    }
    assert.equal(start(root, [TOOL, "import"]).status, 1);
    assert.deepEqual(snapshot(root), FILES_B);
  });
});

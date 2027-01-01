"use strict";

/**
 * @file util/test/blockchain-scan-cache-transfer.test.js
 * @description The blockchain scan cache transfer tool
 *   (util/end-user/blockchain-scan-cache-transfer/). An export writes what
 *   `npm run clear-blockchain-scan-cache` removes, with each position's
 *   records a scan builds, to one transfer file in the tool's own folder.
 *   An import into an installation of the same version first checks the
 *   version, then that LP Ranger is stopped, then that the file is whole;
 *   it asks whether to clear the installation's blockchain scan cache and
 *   whether to overwrite what is in the way, Enter being no and a no
 *   changing nothing; then it puts the transfer file's in place of what it
 *   cleared.
 *
 *   Each installation is a temp folder of the test's own, its scan cache
 *   folder inside and its settings and records beside each other, so no
 *   test reads or writes the operator's. A running LP Ranger, the version
 *   and the answers to the questions are stand-ins.
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const { main } = require("../end-user/blockchain-scan-cache-transfer");
const {
  SCAN_BUILT_RECORD_KEYS,
  isCachePath,
  openTransferFile,
  readTransferContents,
  packTransferFile,
} = require("../end-user/blockchain-scan-cache-transfer/transfer-file");
const {
  TOOL_FOLDER,
} = require("../end-user/blockchain-scan-cache-transfer/transfer");
const { RECORD_POSITION_KEYS } = require("../../src/lib/bot-config-keys");
const { positionRecordsPath } = require("../../src/lib/util/position-records");
const {
  LEDGERS_FOLDER,
} = require("../../src/lib/lp-position-accounting-ledger-names");

const VERSION = { commit: "1a2b3c4d", tag: null };
const OTHER_VERSION = { commit: "5e6f7a8b", tag: "0.9.13" };
const NOW = new Date("2026-12-05T21:04:33.000Z");
const K = "pulsechain-0xW-0xC-100";
const K2 = "pulsechain-0xW-0xC-200";
const NOTHING_RUNS = () => ({ server: null, bot: null, unknown: [] });
const LEDGER_A = `${LEDGERS_FOLDER}/lp-position-accounting-ledger_${K}.json`;
const LEDGER_B = `${LEDGERS_FOLDER}/lp-position-accounting-ledger_${K2}.json`;

/** The installation that has the data. */
const FILES_A = {
  "historical-price-cache.json": JSON.stringify({ a: { priceUsd: 1.5 } }),
  "event-cache-pulse-a.json": JSON.stringify({ lastBlock: 10, events: [] }),
  [LEDGER_A]: JSON.stringify({ entries: [] }),
};
const RECORDS_A = {
  [K]: {
    hodlBaseline: { entryValue: 10, hodlAmount0: 1, hodlAmount1: 2 },
    compoundedAmount0: 5,
    compoundHistory: [
      { amount0Deposited: "10", amount1Deposited: "20", txHash: "0xa" },
    ],
    lastCompoundAt: "2026-12-01T00:00:00.000Z",
    failedMoveGas: [{ at: "2026-12-01T00:00:00.000Z", wei: "1", usd: 0.01 }],
  },
};

/** The installation the data goes to, with data of its own. */
const FILES_B = {
  "historical-price-cache.json": JSON.stringify({ b: { priceUsd: 9 } }),
  "only-here.json": "{}",
  [LEDGER_B]: "{}",
};
const RECORDS_B = {
  [K]: {
    hodlBaseline: { entryValue: 99, hodlAmount0: 9, hodlAmount1: 9 },
    compoundHistory: [
      { amount0Deposited: "1", amount1Deposited: "2", txHash: "0xb" },
    ],
    lastCompoundAt: "2026-11-01T00:00:00.000Z",
    failedMoveGas: [{ at: "2026-11-01T00:00:00.000Z", wei: "7", usd: 0.07 }],
  },
  [K2]: { compoundedAmount1: 3, lastCompoundAt: "2026-10-01T00:00:00.000Z" },
};
const SETTINGS_B = { [K]: { status: "running", slippagePctToken0: 0.75 } };

let made = [];

afterEach(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
  made = [];
});

/** An installation in a temp folder: its scan cache files and records. */
function install({ files = {}, records = {}, settings = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scan-cache-transfer-"));
  made.push(root);
  const scanDir = path.join(root, "app-data", "scan-cache");
  const configDir = path.join(root, "config");
  fs.mkdirSync(configDir, { recursive: true });
  for (const [p, text] of Object.entries(files)) {
    const file = path.join(scanDir, ...p.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  fs.writeFileSync(
    path.join(configDir, "bot-config.json"),
    JSON.stringify({ global: {}, positions: settings }),
  );
  if (Object.keys(records).length > 0)
    fs.writeFileSync(
      positionRecordsPath(configDir),
      JSON.stringify({ positions: records }),
    );
  return { root, scanDir, configDir };
}

/** Every file under a folder, by its path in it, with its text. */
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(root, p)] = fs.readFileSync(p, "utf8");
    }
  };
  walk(root);
  return out;
}

/** The scan cache files of an installation, by their path in the folder. */
function scanFiles(where) {
  const all = snapshot(where.scanDir);
  return Object.fromEntries(
    Object.entries(all).map(([p, t]) => [p.split(path.sep).join("/"), t]),
  );
}

/** An installation's records. */
function recordsOf(where) {
  return JSON.parse(fs.readFileSync(positionRecordsPath(where.configDir)))
    .positions;
}

/** A run of the tool on an installation: its stand-ins and what it said. */
function runOn(where, { answers = [], version = VERSION, running } = {}) {
  const said = [];
  const asked = [];
  const queue = [...answers];
  const seams = {
    ...where,
    version,
    running: running ?? NOTHING_RUNS,
    now: () => NOW,
    ask: async (question) => {
      asked.push(question);
      return queue.length > 0 ? queue.shift() : "";
    },
    say: (line) => said.push(line),
    warn: (line) => said.push(line),
    write: (text) => said.push(text),
    writeError: (text) => said.push(text),
  };
  return { seams, said, asked, text: () => said.join("\n") };
}

/** Export from an installation; the transfer file it wrote, if one. */
async function exportFrom(where, opts) {
  const run = runOn(where, opts);
  const code = await main(["export"], run.seams);
  const folder = path.join(where.root, TOOL_FOLDER);
  const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
  const file = names.length === 1 ? path.join(folder, names[0]) : null;
  return { ...run, code, names, file };
}

/** Import a transfer file into an installation. */
async function importInto(where, file, opts) {
  const run = runOn(where, opts);
  const code = await main(["import", file], run.seams);
  return { ...run, code };
}

/** A transfer file packed by hand, for the damaged files. */
function handMade(where, content) {
  const file = path.join(where.root, "hand-made.json.gz");
  fs.writeFileSync(
    file,
    packTransferFile({
      madeBy: VERSION,
      madeAt: NOW.toISOString(),
      files: [],
      records: {},
      ...content,
    }),
  );
  return file;
}

describe("an export", () => {
  it("writes one transfer file in the tool's own folder: every file the clear removes, and each position's records a scan builds", async () => {
    const a = install({ files: FILES_A, records: RECORDS_A });
    const before = snapshot(a.root);
    const run = await exportFrom(a);
    assert.equal(run.code, 0, run.text());
    assert.deepEqual(run.names, [
      "blockchain-scan-cache-1a2b3c4d-2026-12-05T21-04-33Z.json.gz",
    ]);
    const opened = openTransferFile(fs.readFileSync(run.file));
    assert.deepEqual(opened.madeBy, VERSION);
    const { files, records } = readTransferContents(opened);
    assert.deepEqual(
      Object.fromEntries(files.map((f) => [f.path, f.bytes.toString()])),
      FILES_A,
    );
    const { lastCompoundAt, failedMoveGas, ...scanBuilt } = RECORDS_A[K];
    assert.ok(lastCompoundAt && failedMoveGas);
    assert.deepEqual(records, { [K]: scanBuilt });
    const after = snapshot(a.root);
    delete after[path.relative(a.root, run.file)];
    assert.deepEqual(after, before, "the installation is left as it was");
  });

  it("leaves out a file LP Ranger never wrote, which an import would refuse the whole transfer over", async () => {
    /*-
     *  A Mac leaves .DS_Store in every folder its Finder has shown, the
     *  scan cache folder among them. An import takes no such name, so an
     *  export that carried one could be imported nowhere.
     */
    const a = install({
      files: {
        ...FILES_A,
        ".DS_Store": "a Mac's",
        [`${LEDGERS_FOLDER}/.DS_Store`]: "a Mac's",
      },
    });
    const { file } = await exportFrom(a);
    const b = install();
    const run = await importInto(b, file);
    assert.equal(run.code, 0, run.text());
    assert.deepEqual(scanFiles(b), FILES_A);
  });

  it("says there is nothing to export, and writes nothing, when the installation has no scan cache", async () => {
    const run = await exportFrom(install());
    assert.equal(run.code, 1);
    assert.match(run.text(), /Nothing to export/);
    assert.deepEqual(run.names, []);
  });

  it("is refused while LP Ranger runs here, and writes nothing", async () => {
    const run = await exportFrom(install({ files: FILES_A }), {
      running: () => ({ server: 123, bot: null, unknown: [] }),
    });
    assert.equal(run.code, 1);
    assert.match(run.text(), /PID 123.*must be stopped first/s);
    assert.match(run.text(), /npm run gentle-stop/);
    assert.deepEqual(run.names, []);
  });

  it("is refused when this installation's version cannot be told", async () => {
    const run = await exportFrom(install({ files: FILES_A }), {
      version: { commit: "unknown", tag: null },
    });
    assert.equal(run.code, 1);
    assert.match(run.text(), /version cannot be told/);
    assert.deepEqual(run.names, []);
  });
});

describe("an import into an installation of the same version", () => {
  it("clears its blockchain scan cache and puts the transfer file's in its place, keeping its settings and the records only the bot records live", async () => {
    const { file } = await exportFrom(
      install({ files: FILES_A, records: RECORDS_A }),
    );
    const b = install({
      files: FILES_B,
      records: RECORDS_B,
      settings: SETTINGS_B,
    });
    const run = await importInto(b, file, { answers: ["y", "y"] });
    assert.equal(run.code, 0, run.text());
    assert.deepEqual(scanFiles(b), FILES_A);
    const records = recordsOf(b);
    assert.deepEqual(records[K], {
      ...RECORDS_A[K],
      lastCompoundAt: RECORDS_B[K].lastCompoundAt,
      failedMoveGas: RECORDS_B[K].failedMoveGas,
    });
    assert.deepEqual(records[K2], {
      lastCompoundAt: "2026-10-01T00:00:00.000Z",
    });
    const settings = JSON.parse(
      fs.readFileSync(path.join(b.configDir, "bot-config.json")),
    ).positions;
    assert.equal(settings[K].status, "running");
    assert.equal(settings[K].slippagePctToken0, 0.75);
    const backup = path.join(b.configDir, "position-records.backup.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(backup)).positions, RECORDS_B);
    assert.match(run.text(), /position-records\.backup\.json/);
  });

  it("asks first whether to clear, naming what goes, then whether to overwrite what is in the way, naming it", async () => {
    const { file } = await exportFrom(
      install({ files: FILES_A, records: RECORDS_A }),
    );
    const b = install({ files: FILES_B, records: RECORDS_B });
    const run = await importInto(b, file, { answers: ["y", "y"] });
    assert.equal(run.asked.length, 2);
    assert.match(run.asked[0], /3 file\(s\) in app-data\/scan-cache\//);
    assert.match(run.asked[0], /scan-derived values of 2 position\(s\)/);
    assert.match(run.asked[0], /\[y\/N\] $/);
    assert.match(run.asked[1], /compound history of 1 position\(s\): NFT #100/);
    assert.match(run.asked[1], /\[y\/N\] $/);
  });

  for (const [which, answers] of [
    ["the first question", [""]],
    ["the second question", ["y", ""]],
  ])
    it(`ends with nothing changed when ${which} is answered with Enter, and says it is exiting`, async () => {
      const { file } = await exportFrom(
        install({ files: FILES_A, records: RECORDS_A }),
      );
      const b = install({ files: FILES_B, records: RECORDS_B });
      const before = snapshot(b.root);
      const run = await importInto(b, file, { answers });
      assert.equal(run.code, 1);
      assert.equal(run.asked.length, answers.length);
      assert.match(run.text(), /Exiting now\. Nothing was changed\./);
      assert.deepEqual(snapshot(b.root), before);
    });

  it("takes only y or yes as yes", async () => {
    const { file } = await exportFrom(install({ files: FILES_A }));
    for (const answer of ["n", "no", "ok", "Y es"]) {
      const b = install({ files: FILES_B });
      const run = await importInto(b, file, { answers: [answer] });
      assert.equal(run.code, 1, answer);
    }
    const b = install({ files: FILES_B });
    const run = await importInto(b, file, { answers: [" YES "] });
    assert.equal(run.code, 0);
  });

  it("asks nothing about what is in the way when nothing is", async () => {
    const { file } = await exportFrom(
      install({ files: FILES_A, records: RECORDS_A }),
    );
    const b = install({
      files: FILES_B,
      records: { [K]: { compoundHistory: RECORDS_A[K].compoundHistory } },
    });
    const run = await importInto(b, file, { answers: ["y"] });
    assert.equal(run.code, 0, run.text());
    assert.equal(run.asked.length, 1);
  });

  it("asks nothing of an installation with nothing to clear or overwrite", async () => {
    const { file } = await exportFrom(
      install({ files: FILES_A, records: RECORDS_A }),
    );
    const b = install();
    const run = await importInto(b, file);
    assert.equal(run.code, 0, run.text());
    assert.equal(run.asked.length, 0);
    assert.deepEqual(scanFiles(b), FILES_A);
  });

  it("knows the version by its commit, however git shortened it", async () => {
    /*-
     *  Git shortens a commit's hash by how large the repository is, so one
     *  commit has fewer characters in a shallow clone than in a whole one.
     */
    const { file } = await exportFrom(install({ files: FILES_A }));
    for (const commit of ["1a2b3c4", "1a2b3c4d5"]) {
      const b = install();
      const run = await importInto(b, file, { version: { commit, tag: null } });
      assert.equal(run.code, 0, run.text());
      assert.deepEqual(scanFiles(b), FILES_A);
    }
  });
});

describe("an import that is refused", () => {
  it("refuses a file another version wrote at its first check, before it looks for a running LP Ranger or asks anything", async () => {
    const { file } = await exportFrom(install({ files: FILES_A }));
    const b = install({ files: FILES_B });
    const before = snapshot(b.root);
    let looked = false;
    const run = await importInto(b, file, {
      version: OTHER_VERSION,
      running: () => {
        looked = true;
        return { server: 1, bot: null, unknown: [] };
      },
    });
    assert.equal(run.code, 1);
    assert.match(run.text(), /commit 1a2b3c4d/);
    assert.match(run.text(), /0\.9\.13 \(commit 5e6f7a8b\)/);
    assert.match(run.text(), /same version/);
    assert.equal(looked, false);
    assert.equal(run.asked.length, 0);
    assert.deepEqual(snapshot(b.root), before);
  });

  for (const [who, running, words] of [
    [
      "the server",
      { server: 123, bot: null, unknown: [] },
      /PID 123.*npm run gentle-stop/s,
    ],
    [
      "the headless bot",
      { server: null, bot: 456, unknown: [] },
      /PID 456.*kill -USR2 456/s,
    ],
    [
      "a process it cannot tell",
      { server: null, bot: null, unknown: ["PID 789 (tmp/lp-ranger.pid)"] },
      /PID 789.*may be LP Ranger/s,
    ],
  ])
    it(`refuses while ${who} runs here, saying it must be stopped first`, async () => {
      const { file } = await exportFrom(install({ files: FILES_A }));
      const b = install({ files: FILES_B });
      const before = snapshot(b.root);
      const run = await importInto(b, file, { running: () => running });
      assert.equal(run.code, 1);
      assert.match(run.text(), words);
      assert.match(run.text(), /stopped first/);
      assert.equal(run.asked.length, 0);
      assert.deepEqual(snapshot(b.root), before);
    });

  it("refuses a file that is not a transfer file", async () => {
    const b = install({ files: FILES_B });
    const file = path.join(b.root, "not-one.json.gz");
    fs.writeFileSync(file, "plain text");
    const run = await importInto(b, file);
    assert.equal(run.code, 1);
    assert.match(run.text(), /not a transfer file/);
  });

  it("refuses when this installation's version cannot be told, saying what records it", async () => {
    const { file } = await exportFrom(install({ files: FILES_A }));
    const b = install({ files: FILES_B });
    const run = await importInto(b, file, {
      version: { commit: "unknown", tag: null },
    });
    assert.equal(run.code, 1);
    assert.match(run.text(), /version cannot be told\. npm run build records/);
    assert.equal(run.asked.length, 0);
    assert.deepEqual(scanFiles(b), FILES_B);
  });

  it("refuses a file that names no LP Ranger version", async () => {
    const b = install({ files: FILES_B });
    const run = await importInto(b, handMade(b, { madeBy: { tag: null } }));
    assert.equal(run.code, 1);
    assert.match(run.text(), /names no LP Ranger version/);
    assert.equal(run.asked.length, 0);
    assert.deepEqual(scanFiles(b), FILES_B);
  });

  it("refuses a cache file whose bytes do not match their checksum", async () => {
    const { file } = await exportFrom(install({ files: FILES_A }));
    const body = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
    body.files[0].base64 = Buffer.from("changed").toString("base64");
    fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(body)));
    const b = install({ files: FILES_B });
    const before = snapshot(b.root);
    const run = await importInto(b, file, { answers: ["y", "y"] });
    assert.equal(run.code, 1);
    assert.match(run.text(), /does not match its checksum/);
    assert.deepEqual(snapshot(b.root), before);
  });

  for (const bad of [
    "../escape.json",
    "a/b.json",
    `${LEDGERS_FOLDER}/../x.json`,
    LEDGERS_FOLDER,
  ])
    it(`refuses a cache file that would be written outside the scan cache folder: ${bad}`, async () => {
      const b = install({ files: FILES_B });
      const before = snapshot(b.root);
      const file = handMade(b, {
        files: [{ path: bad, bytes: Buffer.from("{}") }],
      });
      before[path.relative(b.root, file)] = fs.readFileSync(file, "utf8");
      const run = await importInto(b, file, { answers: ["y", "y"] });
      assert.equal(run.code, 1);
      assert.match(run.text(), /is not a file of the scan cache folder/);
      assert.deepEqual(snapshot(b.root), before);
    });

  it("refuses records no scan builds, and records LP Ranger's start-up check refuses", async () => {
    for (const [records, words] of [
      [
        { [K]: { lastCompoundAt: "2026-12-01T00:00:00.000Z" } },
        /lastCompoundAt.*no scan builds/,
      ],
      [
        { [K]: { hodlBaseline: "not a baseline" } },
        /its records: .*hodlBaseline/,
      ],
      [
        { "not-a-key": { compoundedAmount0: 1 } },
        /its records: .*not a position's key/,
      ],
    ]) {
      const b = install({ files: FILES_B });
      const run = await importInto(b, handMade(b, { records }), {
        answers: ["y", "y"],
      });
      assert.equal(run.code, 1, JSON.stringify(records));
      assert.match(run.text(), words);
      assert.deepEqual(scanFiles(b), FILES_B);
    }
  });
});

describe("what the transfer carries", () => {
  it("is every record LP Ranger keeps that a scan builds, and none the bot alone records live", () => {
    /*-
     *  A record LP Ranger keeps is either built by a scan, and carried, or
     *  recorded live by the running bot alone, and left with its
     *  installation. A record added to RECORD_POSITION_KEYS fails this
     *  test until it is put in one or the other.
     */
    const liveOnly = ["lastCompoundAt", "failedMoveGas"];
    assert.deepEqual(
      [...SCAN_BUILT_RECORD_KEYS, ...liveOnly].sort(),
      [...RECORD_POSITION_KEYS].sort(),
    );
  });

  it("takes the scan cache folder's files and the ledgers' folder's, and no other path", () => {
    for (const ok of [
      "historical-price-cache.json",
      "event-cache-pulse-a.json",
      LEDGER_A,
    ])
      assert.equal(isCachePath(ok), true, ok);
    for (const bad of [
      "",
      ".",
      "..",
      "../x",
      "/x",
      "a/b",
      `${LEDGERS_FOLDER}/a/b`,
      `${LEDGERS_FOLDER}/..`,
      LEDGERS_FOLDER,
      ".hidden",
      "a\\b",
      null,
      7,
    ])
      assert.equal(isCachePath(bad), false, String(bad));
  });
});

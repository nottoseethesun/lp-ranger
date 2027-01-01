"use strict";

/**
 * @file util/test/_settings-and-caches-installs.js
 * @description What the tests of the settings and caches transfer tool
 *   (util/end-user/settings-and-caches-transfer/) share: two made-up
 *   installations, A, whose settings and caches are exported, and B, which
 *   takes them; and a run of the tool on one of them.
 *
 *   Each installation is a temp folder of the test process's own, laid out
 *   as an installation is, so no test reads or writes the operator's. A
 *   running LP Ranger, the version, the environment, the time and the
 *   answer to the question are stand-ins. The program `xz` is the real
 *   one.
 */

const fs = require("node:fs");
const path = require("node:path");

const {
  main,
  TOOL_FOLDER,
} = require("../end-user/settings-and-caches-transfer");
const {
  FILE_KIND,
  CONTENTS_FILE,
  openTransfer,
  readTransfer,
} = require("../end-user/settings-and-caches-transfer/transfer-file");
const { packed } = require("../end-user/settings-and-caches-transfer/tarball");
const { sha256 } = require("../end-user/_helpers");
const {
  LEDGERS_FOLDER,
  ledgerFileName,
} = require("../../src/lib/lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../../src/lib/lp-position-accounting-ledger-schema");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");

const VERSION = { commit: "1a2b3c4d", tag: null };
const NOW = new Date("2026-12-31T21:04:33.000Z");
const NOTHING_RUNS = () => ({ server: null, bot: null, unknown: [] });

const WALLET_A = `0x${"1".repeat(40)}`;
const WALLET_B = `0x${"2".repeat(40)}`;
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const COIN = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const KEY_A = `pulsechain-${WALLET_A}-${MANAGER}-101`;
const KEY_B = `pulsechain-${WALLET_B}-${MANAGER}-202`;

const SETTINGS = "app-config/user-configurable";
const CACHE = "app-data/scan-cache";

/** The secrets in A's `.env`, made up, and one in a comment of it. */
const SECRETS_A = {
  PRIVATE_KEY: `0x${"ab".repeat(32)}`,
  WALLET_PASSWORD: "made up words",
  comment: "0xdeadbeefdeadbeef",
};

/** A wallet file, its encrypted part made up. */
const walletText = (address) =>
  JSON.stringify({ address, source: "key", encrypted: { saltHex: "00" } });

/** A ledger LP Ranger's start-up check passes. */
const ledgerText = JSON.stringify({
  schemaVersion: LEDGER_SCHEMA_VERSION,
  lastBlock: 500,
  pool: {
    address: `0x${"3".repeat(40)}`,
    token0: COIN,
    token1: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39",
    fee: 10000,
  },
  entries: [
    {
      kind: "fromPosition",
      block: 100,
      txHash: `0x${"cd".repeat(32)}`,
      coin: COIN,
      amount: "1000",
      tokenId: "101",
    },
  ],
});

/** What a transfer carries of A, by path. */
const CARRIED_A = {
  [`${SETTINGS}/wallet.json`]: walletText(WALLET_A),
  [`${SETTINGS}/api-keys.json`]: '{"moralis":{"ciphertextHex":"00"}}',
  [`${SETTINGS}/bot-config.json`]: JSON.stringify({
    global: {},
    positions: { [KEY_A]: { status: "running" } },
  }),
  [`${SETTINGS}/bot-config.backup.json`]: '{"global":{},"positions":{}}',
  [`${SETTINGS}/logging.json`]: '{"path":"logs/other.log"}',
  "app-data/position-records.json": JSON.stringify({
    positions: { [KEY_A]: { compoundedAmount0: 5 } },
  }),
  "app-data/position-records.backup.json": '{"positions":{}}',
  "app-data/pool-daily-counts.json": '{"day":"2026-12-31","counts":{}}',
  "app-data/rebalance_log.json": '[{"from":"a"}]',
  [`${CACHE}/historical-price-cache.json`]: '{"a":{"priceUsd":1.5}}',
  [`${CACHE}/${LEDGERS_FOLDER}/${ledgerFileName(KEY_A)}`]: ledgerText,
  ".env": "PORT=5601\nDRY_RUN=true\nLOG_FILE=./app-data/rebalance_log.json\n",
};

/** A, with what no transfer carries: secrets, a comment, a Mac's file. */
const FILES_A = {
  ...CARRIED_A,
  ".env": [
    `# PRIVATE_KEY=${SECRETS_A.comment}`,
    "PORT=5601",
    "export DRY_RUN=true # while I try it",
    "LOG_FILE=./app-data/rebalance_log.json",
    `PRIVATE_KEY=${SECRETS_A.PRIVATE_KEY}`,
    `WALLET_PASSWORD="${SECRETS_A.WALLET_PASSWORD}"`,
    "MORALIS_API_KEY=",
    "",
  ].join("\n"),
  [`${CACHE}/.DS_Store`]: "a Mac's",
};

/**
 * What a transfer carries of B, its rebalance log by where B keeps it. The
 * last save of its wallet was cut short, so LP Ranger reads the wallet
 * from the copy the save wrote first.
 */
const CARRIED_B = {
  [`${SETTINGS}/wallet.json`]: "{ cut sho",
  [`${SETTINGS}/wallet.json.tmp`]: walletText(WALLET_B),
  [`${SETTINGS}/bot-config.json`]: JSON.stringify({
    global: {},
    positions: { [KEY_B]: { status: "running" } },
  }),
  [`${SETTINGS}/chains.json`]: "{}",
  "app-data/old-place/log.json": '[{"from":"b"}]',
  [`${CACHE}/only-in-b.json`]: "{}",
  ".env": "PORT=5999\nLOG_FILE=./app-data/old-place/log.json\n",
};

/** What is in B's folder and no import's to touch. */
const OTHERS_B = {
  [`${SETTINGS}/my-notes.txt`]: "mine",
  "app-data/rebalance_log.by-hand.json": "[]",
  "app-data/util/bookkeeping/report.csv": "a,b",
  "logs/lp-ranger.log": "started",
};

/** B, with a secret of its own. */
const FILES_B = {
  ...CARRIED_B,
  ...OTHERS_B,
  ".env": `${CARRIED_B[".env"]}PRIVATE_KEY=0x${"ef".repeat(32)}\n`,
};

/**
 * An installation in a temp folder.
 * @param {Record<string, string>} [files]  Text by path in it.
 * @returns {string}  Its folder.
 */
function install(files = {}) {
  const root = makeTestTempFolder("settings-transfer");
  for (const [p, text] of Object.entries(files)) {
    const file = path.join(root, ...p.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

/** Every file under a folder, text by path in it, the tool's own left out. */
function snapshot(root) {
  const own = TOOL_FOLDER.split(path.sep).join("/");
  return Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .map((file) => [
        path.relative(root, file).split(path.sep).join("/"),
        fs.readFileSync(file, "utf8"),
      ])
      .filter(([p]) => !p.startsWith(`${own}/`)),
  );
}

/** The files the tool has written in an installation, by their paths. */
function toolFiles(root) {
  const folder = path.join(root, TOOL_FOLDER);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).map((name) => path.join(folder, name));
}

/**
 * Run the tool on an installation.
 * @param {string} root
 * @param {string[]} argv
 * @param {object} [o]  Stand-ins over the usual ones, and `answer`, what
 *   the operator types.
 * @returns {Promise<{code: number, text: string, asked: string[]}>}
 */
async function run(root, argv, { answer = "", ...seams } = {}) {
  const said = [];
  const asked = [];
  const note = (text) => said.push(text);
  const code = await main(argv, {
    root,
    version: VERSION,
    running: NOTHING_RUNS,
    env: {},
    now: () => NOW,
    ask: async (question) => {
      asked.push(question);
      return answer;
    },
    say: note,
    warn: note,
    write: note,
    writeError: note,
    ...seams,
  });
  return { code, text: said.join("\n"), asked };
}

/** Export A, and answer the file's path. */
async function exportedA(files = FILES_A) {
  const root = install(files);
  await run(root, ["export"]);
  return toolFiles(root)[0];
}

/** What a transfer file carries, text by path, and what it leaves out. */
async function carriedIn(file) {
  const opened = await openTransfer(fs.readFileSync(file), { xz: "xz" });
  const { files, leftOut } = readTransfer(opened);
  return {
    contents: opened.contents,
    files: Object.fromEntries(files.map((f) => [f.path, f.bytes.toString()])),
    leftOut,
  };
}

/**
 * A transfer file made by hand, for the damaged ones.
 * @param {object} o
 * @param {Record<string, string>} [o.files]  Text by path.
 * @param {object} [o.contents]  Over what its contents.json says.
 * @returns {Promise<string>}  Its path.
 */
async function handMade({ files = {}, contents = {} } = {}) {
  const list = Object.entries(files).map(([p, text]) => ({
    path: p,
    bytes: Buffer.from(text),
  }));
  const says = {
    kind: FILE_KIND,
    madeBy: VERSION,
    madeAt: NOW.toISOString(),
    leftOut: [],
    files: Object.fromEntries(list.map((f) => [f.path, sha256(f.bytes)])),
    ...contents,
  };
  const file = path.join(install(), "hand-made.tar.xz");
  const bytes = Buffer.from(JSON.stringify(says));
  fs.writeFileSync(
    file,
    await packed([{ path: CONTENTS_FILE, bytes }, ...list], {
      folder: "hand-made",
      at: NOW,
      xz: "xz",
    }),
  );
  return file;
}

module.exports = {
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
};

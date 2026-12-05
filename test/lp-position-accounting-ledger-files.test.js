"use strict";

/**
 * @file test/lp-position-accounting-ledger-files.test.js
 * @description The LP Position Accounting Ledgers' files: their names,
 *   what one holds, and every read, write, rename and delete
 *   (src/lib/lp-position-accounting-ledger-names.js,
 *   src/lib/lp-position-accounting-ledger-schema.js,
 *   src/lib/lp-position-accounting-ledger-files.js, and the writes and
 *   the rename, which only the bot makes,
 *   src/bot/lp-position-accounting-ledger-writes.js).
 *
 *   Each managed position keeps a ledger of every transfer of a group of
 *   coins into or out of its coins in the wallet, as a JSON file named
 *   for the position. The figures LP Ranger shows are worked out from
 *   the ledgers, so a damaged one must be named in full, down to the
 *   entry and the field, and a write must never leave half a file.
 *
 *   Every folder here is the test's own (`makeTestTempFolder`), handed
 *   to each call, so nothing reaches the operator's ledgers however the
 *   file is run.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { scanCacheDir } = require("../src/lib/scan-cache-dir");
const { _setSinkForTests } = require("../src/lib/log");
const { handleFileProblemsWith } = require("../src/lib/file-problem");
const {
  LEDGERS_FOLDER,
  LEDGER_FILE_PREFIX,
  ledgerFileName,
  positionKeyOfLedgerFile,
} = require("../src/lib/lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
  ENTRY_KINDS,
  coinsCameIn,
  ledgerContentProblems,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  ledgersDir,
  ledgerPath,
  ledgerProblems,
  ledgerKeys,
  readLedger,
  deleteLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  emptyLedger,
  writeLedger,
  renameLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
/** A position's key, and the key a rebalance then gives it. */
const KEY = `pulsechain-${WALLET}-${MANAGER}-157149`;
const NEXT_KEY = `pulsechain-${WALLET}-${MANAGER}-157150`;
const OTHER_KEY = `pulsechain-${WALLET}-${MANAGER}-200001`;

/** Two coins, in their EIP-55 form. */
const COIN_A = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const COIN_B = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const TX = "0x" + "ab".repeat(32);
/** The position's pool, as its ledger keeps it. */
const POOL = Object.freeze({
  address: "0x3333333333333333333333333333333333333333",
  token0: COIN_A,
  token1: COIN_B,
  fee: 10000,
});

/** An entry of a kind, with what that kind also holds. */
function entry(kind, over = {}) {
  const also = {
    fromPosition: { tokenId: "157149" },
    intoPosition: { tokenId: "157149" },
    fromDeposit: { depositTxHash: TX, depositBlock: 90 },
    fromAnotherPosition: { position: OTHER_KEY },
    toAnotherPosition: { position: OTHER_KEY },
  };
  return {
    kind,
    block: 100,
    txHash: TX,
    coin: COIN_A,
    amount: "1000",
    ...(also[kind] ?? {}),
    ...over,
  };
}

/** A ledger: its liquidity removed, a swap, and the mint that followed. */
function ledger() {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    lastBlock: 300,
    pool: { ...POOL },
    entries: [
      entry("fromPosition", { block: 100, amount: "1000" }),
      entry("swappedAway", { block: 110, amount: "400" }),
      entry("swappedFor", { block: 110, coin: COIN_B, amount: "390" }),
      entry("intoPosition", { block: 120, amount: "600", tokenId: "157150" }),
      entry("intoPosition", {
        block: 120,
        coin: COIN_B,
        amount: "390",
        tokenId: "157150",
      }),
    ],
  };
}

describe("a ledger file's name", () => {
  it("is the prefix, the position's key and .json", () => {
    assert.equal(ledgerFileName(KEY), `${LEDGER_FILE_PREFIX}${KEY}.json`);
    assert.equal(LEDGER_FILE_PREFIX, "lp-position-accounting-ledger_");
  });

  it("gives the position's key back", () => {
    assert.equal(positionKeyOfLedgerFile(ledgerFileName(KEY)), KEY);
    // A chain's name may hold a dash of its own.
    const testnet = `pulsechain-testnet-${WALLET}-${MANAGER}-9`;
    assert.equal(positionKeyOfLedgerFile(ledgerFileName(testnet)), testnet);
  });

  it("is refused for anything but a position's key", () => {
    for (const notAKey of ["", "157149", `${WALLET}-${MANAGER}-157149`, null])
      assert.throws(() => ledgerFileName(notAKey), /chain-wallet-contract-NFT/);
  });

  it("is no ledger's name without the prefix, the .json or a position's key", () => {
    for (const name of [
      `${KEY}.json`,
      // As long as the prefix, and not it.
      `${"x".repeat(LEDGER_FILE_PREFIX.length)}${KEY}.json`,
      `${LEDGER_FILE_PREFIX}${KEY}`,
      `${LEDGER_FILE_PREFIX}not-a-key.json`,
      `${LEDGER_FILE_PREFIX}${KEY}.json.tmp`,
      "event-cache-pulse.json",
      7,
    ])
      assert.equal(positionKeyOfLedgerFile(name), null, String(name));
  });
});

describe("the ledgers' folder", () => {
  it("is a folder of its own inside the scan cache folder", () => {
    assert.equal(LEDGERS_FOLDER, "lp-position-accounting-ledgers");
    assert.equal(path.basename(ledgersDir()), LEDGERS_FOLDER);
    assert.equal(path.dirname(ledgersDir()), scanCacheDir());
  });

  it("holds each position's file by its name", () => {
    const dir = makeTestTempFolder("ledger-path");
    assert.equal(ledgerPath(KEY, dir), path.join(dir, ledgerFileName(KEY)));
  });
});

describe("what a ledger holds", () => {
  it("passes an empty ledger and one with every kind of entry", () => {
    assert.deepEqual(ledgerContentProblems("L", emptyLedger(50, POOL)), []);
    const all = {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      lastBlock: 900,
      pool: POOL,
      entries: [
        entry("foundInWallet", { amount: "5000" }),
        entry("fromPosition"),
        entry("fromDeposit", { usd: 12.5 }),
        entry("fromDeposit"),
        entry("fromAnotherPosition", { usd: 0 }),
        entry("swappedFor"),
        entry("swappedAway"),
        entry("toAnotherPosition", { usd: 3 }),
        entry("intoPosition"),
        entry("goneFromWallet"),
      ],
    };
    assert.deepEqual(ledgerContentProblems("L", all), []);
    // Every kind the schema knows is in that ledger.
    assert.deepEqual(
      [...new Set(all.entries.map((e) => e.kind))].sort(),
      Object.keys(ENTRY_KINDS).sort(),
    );
  });

  it("says which way each kind's coins went", () => {
    const cameIn = Object.keys(ENTRY_KINDS).filter((kind) =>
      coinsCameIn({ kind }),
    );
    assert.deepEqual(cameIn.sort(), [
      "foundInWallet",
      "fromAnotherPosition",
      "fromDeposit",
      "fromPosition",
      "swappedFor",
    ]);
  });

  it("names a damaged field with its entry, what it must be and what it is", () => {
    const damaged = ledger();
    damaged.entries[1].amount = "0";
    damaged.entries[2].coin = COIN_B.toLowerCase();
    damaged.entries[3].txHash = "0x12";
    damaged.entries[4].block = -1;
    assert.deepEqual(ledgerContentProblems("L.json", damaged), [
      'L.json → entries[1].amount must be a whole number above 0 written in digits, in the coin\'s smallest unit; it is "0"',
      `L.json → entries[2].coin must be an EIP-55 address; it is "${COIN_B.toLowerCase()}"`,
      'L.json → entries[3].txHash must be a transaction\'s hash, which is 0x and 64 hex digits; it is "0x12"',
      "L.json → entries[4].block must be a block number; it is -1",
    ]);
  });

  it("names a missing key, a key it does not take, and an entry that is none", () => {
    const damaged = ledger();
    delete damaged.entries[0].tokenId;
    damaged.entries[1].tokenId = "157149";
    damaged.entries[2] = 7;
    damaged.entries[3].kind = "bought";
    damaged.note = "mine";
    assert.deepEqual(ledgerContentProblems("L.json", damaged), [
      "L.json → note is not part of an LP Position Accounting Ledger",
      "L.json → entries[0].tokenId is missing",
      "L.json → entries[1].tokenId is not part of an LP Position Accounting Ledger",
      "L.json → entries[2] must be an entry: one transfer of a group of coins, as a group of keys; it is 7",
      `L.json → entries[3].kind must be one of ${Object.keys(ENTRY_KINDS).join(", ")}; it is "bought"`,
    ]);
  });

  it("takes a dollar value only where coins came from a deposit or moved between positions", () => {
    for (const kind of Object.keys(ENTRY_KINDS)) {
      const priced = { ...emptyLedger(200, POOL), entries: [] };
      // Coins in first, so that no kind takes out more than is held.
      priced.entries.push(entry("foundInWallet", { amount: "9000" }));
      priced.entries.push(entry(kind, { usd: 4 }));
      const problems = ledgerContentProblems("L", priced);
      const takesIt = ENTRY_KINDS[kind].priced === true;
      assert.equal(problems.length, takesIt ? 0 : 1, kind);
      if (!takesIt) assert.match(problems[0], /entries\[1\]\.usd is not part/);
    }
    const negative = { ...emptyLedger(200, POOL), entries: [] };
    negative.entries.push(entry("fromDeposit", { usd: -1 }));
    assert.deepEqual(ledgerContentProblems("L", negative), [
      "L → entries[0].usd must be a number of dollars, at least 0; it is -1",
    ]);
  });

  it("refuses another layout, a ledger that is no group, and a missing part", () => {
    // Layout 1, before the ledger kept its position's pool.
    assert.deepEqual(
      ledgerContentProblems("L", { ...emptyLedger(5, POOL), schemaVersion: 1 }),
      [
        "L → schemaVersion must be 2, the number of the ledger's layout; it is 1",
      ],
    );
    assert.match(ledgerContentProblems("L", [])[0], /^L must be a ledger: /);
    assert.deepEqual(
      ledgerContentProblems("L", { schemaVersion: 2, entries: [] }),
      ["L → lastBlock is missing", "L → pool is missing"],
    );
  });

  it("takes a mark to be built again only as true", () => {
    assert.deepEqual(
      ledgerContentProblems("L", { ...ledger(), rebuildRequested: true }),
      [],
    );
    assert.deepEqual(
      ledgerContentProblems("L.json", { ...ledger(), rebuildRequested: false }),
      [
        "L.json → rebuildRequested must be true, which marks the ledger to be built again from the blockchain; it is false",
      ],
    );
  });

  it("names a damaged part of the position's pool", () => {
    const damaged = ledger();
    damaged.pool.token1 = COIN_B.toLowerCase();
    damaged.pool.fee = 0.3;
    delete damaged.pool.address;
    damaged.pool.tickSpacing = 200;
    assert.deepEqual(ledgerContentProblems("L.json", damaged), [
      "L.json → pool.address is missing",
      "L.json → pool.tickSpacing is not part of an LP Position Accounting Ledger",
      `L.json → pool.token1 must be an EIP-55 address; it is "${COIN_B.toLowerCase()}"`,
      "L.json → pool.fee must be a pool's fee in millionths of what is swapped, a whole number from 0 to 16777215; it is 0.3",
    ]);
  });

  it("holds its entries in block order, none past its last block", () => {
    const outOfOrder = ledger();
    outOfOrder.entries[1].block = 90;
    outOfOrder.entries[2].block = 90;
    outOfOrder.lastBlock = 115;
    assert.deepEqual(ledgerContentProblems("L", outOfOrder), [
      "L → entries[1].block must be at least 100, the block of the entry before it; it is 90",
      "L → entries[2].block must be at least 100, the block of the entry before it; it is 90",
      "L → entries[3].block must be at most 115, the ledger's lastBlock; it is 120",
      "L → entries[4].block must be at most 115, the ledger's lastBlock; it is 120",
    ]);
  });

  it("never takes out more of a coin than it holds, coin by coin", () => {
    const short = ledger();
    // 1,000 came in and 400 were swapped away: 600 are left, not 601.
    short.entries[3].amount = "601";
    assert.deepEqual(ledgerContentProblems("L", short), [
      `L → entries[3].amount takes out more of ${COIN_A} than the entries before it hold: they hold 600, and it takes 601`,
    ]);
    // The other coin is counted apart, and each coin is named once.
    const both = ledger();
    both.entries[4].amount = "391";
    both.entries.push(entry("goneFromWallet", { block: 130, coin: COIN_B }));
    assert.deepEqual(ledgerContentProblems("L", both), [
      `L → entries[4].amount takes out more of ${COIN_B} than the entries before it hold: they hold 390, and it takes 391`,
    ]);
  });
});

describe("a ledger's file", () => {
  let dir;
  let told;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-files");
    told = [];
    handleFileProblemsWith((words) => told.push(words));
    restoreLog = _setSinkForTests({ error: () => {} });
  });

  afterEach(() => {
    handleFileProblemsWith(null);
    restoreLog();
  });

  it("is written whole and read back as it was", () => {
    assert.equal(writeLedger(KEY, ledger(), dir), true);
    assert.deepEqual(fs.readdirSync(dir), [ledgerFileName(KEY)]);
    assert.deepEqual(readLedger(KEY, dir), ledger());
    assert.deepEqual(told, []);
  });

  it("stays as it was, with nothing beside it, when the disk fills half-way through a write", () => {
    /*-
     *  The ledger is written through the app's one writer of a whole
     *  file (`replaceJsonFile`, src/lib/shared-json-file.js), which
     *  writes into a folder of its own beside the file and renames the
     *  result over it. Here that writer runs on a disk that takes half
     *  the text and then is full. The module that writes a ledger is
     *  loaded again so that it takes the writer as it stands for this
     *  case.
     */
    const WRITER = require.resolve("../src/lib/shared-json-file");
    const FILES =
      require.resolve("../src/bot/lp-position-accounting-ledger-writes");
    const real = require(WRITER);
    const halfWritten = [];
    const fullDisk = {
      ...fs,
      writeFileSync: (file, text, encoding) => {
        fs.writeFileSync(file, text.slice(0, text.length / 2), encoding);
        halfWritten.push(file);
        throw Object.assign(new Error("ENOSPC: no space left on device"), {
          code: "ENOSPC",
        });
      },
    };
    writeLedger(KEY, ledger(), dir);
    require.cache[WRITER].exports = {
      ...real,
      replaceJsonFile: (file, data) =>
        real.replaceJsonFile(file, data, { fsModule: fullDisk }),
    };
    delete require.cache[FILES];
    try {
      const onFullDisk = require(FILES);
      const longer = ledger();
      longer.entries.push(entry("foundInWallet", { block: 200 }));
      assert.equal(onFullDisk.writeLedger(KEY, longer, dir), false);
    } finally {
      require.cache[WRITER].exports = real;
      delete require.cache[FILES];
    }
    assert.equal(halfWritten.length, 1, "the write was begun, and cut short");
    assert.deepEqual(readLedger(KEY, dir), ledger());
    assert.deepEqual(fs.readdirSync(dir), [ledgerFileName(KEY)]);
    assert.equal(told.length, 1);
    assert.match(told[0], /could not write to .*: the disk is full/);
  });

  it("is not written when it does not hold what a ledger holds, and the file stays as it was", () => {
    writeLedger(KEY, ledger(), dir);
    const damaged = ledger();
    damaged.entries[0].amount = "many";
    assert.equal(writeLedger(KEY, damaged, dir), false);
    assert.deepEqual(readLedger(KEY, dir), ledger());
    assert.equal(told.length, 1);
    assert.match(
      told[0],
      /could not write to .*lp-position-accounting-ledger_/,
    );
    assert.match(told[0], /it is not what LP Ranger writes there/);
    assert.match(
      told[0],
      /entries\[0\]\.amount must be a whole number above 0/,
    );
  });

  it("is null, with nothing told, for a position that has none yet", () => {
    assert.equal(readLedger(KEY, dir), null);
    assert.deepEqual(told, []);
  });

  it("is told as a file failure when it is not JSON or not a ledger", () => {
    fs.writeFileSync(ledgerPath(KEY, dir), "{ nope");
    assert.equal(readLedger(KEY, dir), null);
    assert.match(told[0], /could not read .*: it is not valid JSON/);
    fs.writeFileSync(ledgerPath(KEY, dir), JSON.stringify({ entries: 3 }));
    assert.equal(readLedger(KEY, dir), null);
    assert.match(told[1], /it is not what LP Ranger writes there/);
    assert.match(told[1], /entries must be a list of entries; it is 3/);
    assert.equal(told.length, 2);
  });

  it("follows its position to the key a rebalance gives it", () => {
    writeLedger(KEY, ledger(), dir);
    assert.equal(renameLedger(KEY, NEXT_KEY, dir), true);
    assert.deepEqual(fs.readdirSync(dir), [ledgerFileName(NEXT_KEY)]);
    assert.deepEqual(readLedger(NEXT_KEY, dir), ledger());
    assert.equal(readLedger(KEY, dir), null);
    assert.deepEqual(told, []);
  });

  it("has nothing to rename for a position with no ledger", () => {
    assert.equal(renameLedger(KEY, NEXT_KEY, dir), false);
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.deepEqual(told, []);
  });

  it("is deleted for its scan to build again, and deleting none is no failure", () => {
    writeLedger(KEY, ledger(), dir);
    assert.equal(deleteLedger(KEY, dir), true);
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(deleteLedger(KEY, dir), false);
    assert.deepEqual(told, []);
  });

  it("lists the positions that have one, whatever else the folder holds", () => {
    writeLedger(KEY, ledger(), dir);
    writeLedger(OTHER_KEY, emptyLedger(9, POOL), dir);
    fs.writeFileSync(path.join(dir, "notes.txt"), "mine");
    assert.deepEqual(ledgerKeys(dir).sort(), [KEY, OTHER_KEY].sort());
    assert.deepEqual(ledgerKeys(path.join(dir, "not-there")), []);
    assert.deepEqual(told, []);
  });

  it("is told as a file failure when it cannot take its new name, and keeps its old one", () => {
    writeLedger(KEY, ledger(), dir);
    // A folder is where the file of the new name should go.
    fs.mkdirSync(ledgerPath(NEXT_KEY, dir));
    assert.equal(renameLedger(KEY, NEXT_KEY, dir), false);
    assert.deepEqual(readLedger(KEY, dir), ledger());
    assert.equal(told.length, 1);
    assert.match(
      told[0],
      /could not write to .*, the new name of .*157149\.json/,
    );
  });

  it("is told as a file failure when it cannot be deleted", () => {
    // A folder is where the ledger's file should be.
    fs.mkdirSync(ledgerPath(KEY, dir));
    assert.equal(deleteLedger(KEY, dir), false);
    assert.equal(told.length, 1);
    assert.match(told[0], /could not delete .*157149\.json/);
  });

  it("lists no position, and tells the failure, when the folder cannot be listed", () => {
    // A file is where the ledgers' folder should be.
    const notAFolder = path.join(dir, "ledgers");
    fs.writeFileSync(notAFolder, "");
    assert.deepEqual(ledgerKeys(notAFolder), []);
    assert.equal(told.length, 1);
    assert.match(told[0], /could not read .*ledgers: /);
  });
});

describe("every problem in the ledgers' folder", () => {
  /** A path as the report names it: from the working folder. */
  const shown = (p) => path.relative(process.cwd(), p);

  it("is none for good ledgers, an empty folder, or no folder yet", () => {
    const dir = makeTestTempFolder("ledger-problems-none");
    assert.deepEqual(ledgerProblems(path.join(dir, "not-there")), []);
    assert.deepEqual(ledgerProblems(dir), []);
    fs.writeFileSync(ledgerPath(KEY, dir), JSON.stringify(ledger()));
    fs.writeFileSync(
      ledgerPath(OTHER_KEY, dir),
      JSON.stringify(emptyLedger(4, POOL)),
    );
    assert.deepEqual(ledgerProblems(dir), []);
  });

  it("names the folder itself when it cannot be listed", () => {
    // A file is where the ledgers' folder should be.
    const notAFolder = path.join(
      makeTestTempFolder("ledger-problems-no-folder"),
      "ledgers",
    );
    fs.writeFileSync(notAFolder, "");
    const problems = ledgerProblems(notAFolder);
    assert.equal(problems.length, 1);
    assert.ok(
      problems[0].startsWith(`${shown(notAFolder)} cannot be read: ENOTDIR`),
      problems[0],
    );
  });

  it("names every damaged file, each with its path, its entry and its field", () => {
    const dir = makeTestTempFolder("ledger-problems");
    const damaged = ledger();
    damaged.entries[4].amount = "12.5";
    fs.writeFileSync(ledgerPath(KEY, dir), JSON.stringify(damaged));
    fs.writeFileSync(ledgerPath(OTHER_KEY, dir), "{ nope");
    fs.writeFileSync(ledgerPath(NEXT_KEY, dir), JSON.stringify(ledger()));
    const problems = ledgerProblems(dir);
    assert.equal(problems.length, 2);
    assert.ok(
      problems.includes(
        `${shown(ledgerPath(KEY, dir))} → entries[4].amount must be a whole number above 0 written in digits, in the coin's smallest unit; it is "12.5"`,
      ),
      problems.join("\n"),
    );
    const notJson = problems.find((p) => p.includes("is not valid JSON"));
    assert.ok(notJson.startsWith(`${shown(ledgerPath(OTHER_KEY, dir))} is`));
  });

  it("names a file or a folder there that is no ledger", () => {
    const dir = makeTestTempFolder("ledger-problems-strays");
    fs.writeFileSync(path.join(dir, "notes.json"), "{}");
    fs.mkdirSync(path.join(dir, "old"));
    const problems = ledgerProblems(dir).sort();
    assert.deepEqual(problems, [
      `${shown(path.join(dir, "notes.json"))} is neither an LP Position Accounting Ledger nor a wallet's deposits that wait: a ledger's file is named lp-position-accounting-ledger_<chain>-<wallet>-<contract>-<NFT id>.json, and a wallet's deposits that wait lp-position-accounting-waiting-deposits_<chain>-<wallet>.json`,
      `${shown(path.join(dir, "old"))} is not a file: the ledgers' folder holds the positions' ledgers and the wallets' deposits that wait, each a file, and nothing else`,
    ]);
  });

  it("passes over the folder a write cut short leaves beside a ledger", () => {
    const dir = makeTestTempFolder("ledger-problems-left-over");
    fs.mkdirSync(path.join(dir, `.${ledgerFileName(KEY)}-Ab12Cd`));
    assert.deepEqual(ledgerProblems(dir), []);
  });
});

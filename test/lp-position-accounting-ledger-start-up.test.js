"use strict";

/**
 * @file test/lp-position-accounting-ledger-start-up.test.js
 * @description A start refused over a damaged LP Position Accounting
 *   Ledger.
 *
 *   The server and the headless bot check every setting and every ledger
 *   before they read any (`refuseToStartOnBadSettings`,
 *   src/lib/settings-check.js; test/settings-checked-first.test.js shows
 *   the call comes before anything else starts). The figures LP Ranger
 *   shows are worked out from the ledgers, so it does not start on one it
 *   cannot trust: it prints every problem of every ledger at once, each
 *   with its file, its entry, its field, what that must be and what it
 *   is, says what to do, and exits with status 1.
 *
 *   The install is one of its own, in a temp folder: the shipped settings
 *   are the real ones, the ledgers are fixtures, and the process's own
 *   environment is replaced by an empty one.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const {
  refuseToStartOnBadSettings,
  startUpReports,
  ledgersReport,
} = require("../src/lib/settings-check");
const {
  ledgerFileName,
} = require("../src/lib/lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const KEY_A = `pulsechain-${WALLET}-${MANAGER}-157149`;
const KEY_B = `pulsechain-${WALLET}-${MANAGER}-200001`;
const COIN = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const TX = "0x" + "cd".repeat(32);

/** What the refusal ends its list of ledger problems with. */
const WAY_OUT =
  "A ledger is worked out from the blockchain. Delete each file named, " +
  "and LP Ranger builds it again at its next scan.";

/** A ledger of one entry, coins that came out of the position, as text. */
function ledgerText(over = {}) {
  return JSON.stringify({
    schemaVersion: LEDGER_SCHEMA_VERSION,
    lastBlock: 500,
    pool: {
      address: "0x3333333333333333333333333333333333333333",
      token0: COIN,
      token1: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39",
      fee: 10000,
    },
    entries: [
      {
        kind: "fromPosition",
        block: 100,
        txHash: TX,
        coin: COIN,
        amount: "1000",
        tokenId: "157149",
        ...over,
      },
    ],
  });
}

/**
 * An install of its own, with the ledger files given (text by file name)
 * and the operator's copies of settings files given (text by file name).
 * Answers where to read it from, as `refuseToStartOnBadSettings` takes it.
 */
function install({ ledgers = {}, copies = {} } = {}) {
  const dir = makeTestTempFolder("ledger-start-up");
  const userDir = path.join(dir, "user-configurable");
  fs.mkdirSync(userDir);
  for (const [name, text] of Object.entries(copies))
    fs.writeFileSync(path.join(userDir, name), text);
  const ledgersDir = path.join(dir, "lp-position-accounting-ledgers");
  fs.mkdirSync(ledgersDir);
  for (const [name, text] of Object.entries(ledgers))
    fs.writeFileSync(path.join(ledgersDir, name), text);
  return {
    userDir,
    envFile: path.join(dir, ".env"),
    botConfigFile: path.join(userDir, "bot-config.json"),
    recordsFile: path.join(dir, "position-records.json"),
    env: {},
    ledgersDir,
  };
}

/** Start on an install: what was printed, and each exit status. */
function start(where) {
  const printed = [];
  const exits = [];
  refuseToStartOnBadSettings({
    print: (words) => printed.push(words),
    exit: (code) => exits.push(code),
    where,
  });
  return { printed, exits };
}

/** A file as the report names it: its path from the working folder. */
const shown = (file) => path.relative(process.cwd(), file);

/** The words Node's own parser gives for text that is not JSON. */
function parserWords(text) {
  try {
    JSON.parse(text);
  } catch (err) {
    return err.message;
  }
  return null;
}

describe("a start with LP Position Accounting Ledgers", () => {
  it("goes on when every ledger is one, and when there is none", () => {
    for (const ledgers of [
      {},
      {
        [ledgerFileName(KEY_A)]: ledgerText(),
        [ledgerFileName(KEY_B)]: ledgerText({ tokenId: "200001" }),
      },
    ]) {
      const { printed, exits } = start(install({ ledgers }));
      assert.deepEqual(printed, []);
      assert.deepEqual(exits, []);
    }
  });

  it("goes on when the install has no ledgers' folder yet", () => {
    const where = install();
    fs.rmdirSync(where.ledgersDir);
    const { printed, exits } = start(where);
    assert.deepEqual(printed, []);
    assert.deepEqual(exits, []);
  });

  it("is refused over a damaged ledger: every problem at once, what to do, and exit status 1", () => {
    const notJson = "{ nope";
    // The report lists the files as Node lists a folder: by name.
    const where = install({
      ledgers: {
        [ledgerFileName(KEY_A)]: ledgerText({
          coin: COIN.toLowerCase(),
          amount: "0",
        }),
        [ledgerFileName(KEY_B)]: notJson,
        "notes.json": "{}",
      },
    });
    const a = shown(path.join(where.ledgersDir, ledgerFileName(KEY_A)));
    const b = shown(path.join(where.ledgersDir, ledgerFileName(KEY_B)));
    const notes = shown(path.join(where.ledgersDir, "notes.json"));

    const { printed, exits } = start(where);

    assert.deepEqual(printed, [
      "[config] LP Ranger cannot start. Found 4 problems in the LP Position Accounting Ledgers:\n" +
        `  - ${a} → entries[0].coin must be an EIP-55 address; it is "${COIN.toLowerCase()}"\n` +
        `  - ${a} → entries[0].amount must be a whole number above 0 written in digits, in the coin's smallest unit; it is "0"\n` +
        `  - ${b} is not valid JSON: ${parserWords(notJson)}\n` +
        `  - ${notes} is neither an LP Position Accounting Ledger nor a wallet's deposits that wait: a ledger's file is named lp-position-accounting-ledger_<chain>-<wallet>-<contract>-<NFT id>.json, and a wallet's deposits that wait lp-position-accounting-waiting-deposits_<chain>-<wallet>.json\n` +
        `${WAY_OUT} Then start it again.`,
    ]);
    assert.deepEqual(exits, [1]);
  });

  it("is refused once, the settings' problems first and the ledgers' after them", () => {
    const notJson = "{ nope";
    const where = install({
      copies: { "chains.json": notJson },
      ledgers: { [ledgerFileName(KEY_A)]: ledgerText({ block: 501 }) },
    });
    const copy = shown(path.join(where.userDir, "chains.json"));
    const a = shown(path.join(where.ledgersDir, ledgerFileName(KEY_A)));

    const { printed, exits } = start(where);

    assert.deepEqual(printed, [
      "[config] LP Ranger cannot start. Found 1 problem in the settings:\n" +
        `  - ${copy} is not valid JSON: ${parserWords(notJson)}\n` +
        "Correct each one, or remove the setting to use its default.\n" +
        "Found 1 problem in the LP Position Accounting Ledgers:\n" +
        `  - ${a} → entries[0].block must be at most 500, the ledger's lastBlock; it is 501\n` +
        `${WAY_OUT} Then start it again.`,
    ]);
    assert.deepEqual(exits, [1]);
  });
});

describe("the reports a start prints", () => {
  it("are none for an install with nothing wrong", () => {
    assert.deepEqual(startUpReports(install()), []);
  });

  it("are the ledgers' alone when only a ledger is damaged", () => {
    const where = install({
      ledgers: { [ledgerFileName(KEY_A)]: ledgerText({ kind: "bought" }) },
    });
    const reports = startUpReports(where);
    assert.equal(reports.length, 1);
    assert.match(
      reports[0],
      /^Found 1 problem in the LP Position Accounting Ledgers:\n {2}- .* → entries\[0\]\.kind must be one of fromPosition, /,
    );
  });

  it("count the ledgers' problems, and end with the way out", () => {
    assert.equal(
      ledgersReport(["one", "two"]),
      "Found 2 problems in the LP Position Accounting Ledgers:\n" +
        "  - one\n" +
        "  - two\n" +
        WAY_OUT,
    );
  });
});

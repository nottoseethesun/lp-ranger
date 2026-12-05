"use strict";

/**
 * @file test/lp-position-accounting-waiting-deposits.test.js
 * @description A wallet's file of deposits that wait, kept beside its
 *   positions' LP Position Accounting Ledgers
 *   (src/bot/lp-position-accounting-waiting-deposits.js, with its name
 *   and its check in src/lib/lp-position-accounting-ledger-names.js,
 *   src/lib/lp-position-accounting-ledger-schema.js and
 *   src/lib/lp-position-accounting-ledger-files.js).
 *
 *   A deposit to the wallet is in no ledger until a position's
 *   transaction uses it. The deposits no position has used yet are kept
 *   in one file for the wallet, so the next scan knows them. The file is
 *   named for the chain and the wallet, written whole through the same
 *   writer as a ledger, held to a layout of its own on every read and
 *   write, and checked at startup with the ledgers. An entry a ledger
 *   makes from a deposit names that deposit.
 *
 *   Every folder here is the test's own (`makeTestTempFolder`).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { handleFileProblemsWith } = require("../src/lib/file-problem");
const { refuseToStartOnBadSettings } = require("../src/lib/settings-check");
const {
  WAITING_FILE_PREFIX,
  walletOfWaitingFile,
  ledgerFileName,
} = require("../src/lib/lp-position-accounting-ledger-names");
const {
  LEDGER_SCHEMA_VERSION,
  ledgerContentProblems,
  waitingContentProblems,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  ledgerProblems,
  ledgerKeys,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  waitingFileName,
  waitingPath,
  waitingDeposits,
  waitingWallets,
  readWaitingDeposits,
  writeWaitingDeposits,
  receivedDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const KEY = `pulsechain-${WALLET}-${MANAGER}-157149`;
const COIN = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const TX = "0x" + "ab".repeat(32);

/** A deposit that waits: 1,000 of the coin, from block 100. */
const deposit = (over = {}) => ({
  coin: COIN,
  amount: "1000",
  txHash: TX,
  block: 100,
  ...over,
});

describe("the name of a wallet's file of deposits that wait", () => {
  it("is its prefix, the chain, the wallet and .json", () => {
    assert.equal(
      WAITING_FILE_PREFIX,
      "lp-position-accounting-waiting-deposits_",
    );
    assert.equal(
      waitingFileName("pulsechain", WALLET),
      `${WAITING_FILE_PREFIX}pulsechain-${WALLET}.json`,
    );
  });

  it("gives the chain and the wallet back, a chain with a dash of its own included", () => {
    for (const blockchain of ["pulsechain", "pulsechain-testnet"])
      assert.deepEqual(
        walletOfWaitingFile(waitingFileName(blockchain, WALLET)),
        { blockchain, wallet: WALLET },
      );
  });

  it("is refused for anything but a chain's name and a wallet's address", () => {
    for (const [blockchain, wallet] of [
      ["", WALLET],
      ["pulsechain", "0x1234"],
      ["pulsechain", null],
      // A chain's name holds no address: that is a pool's or a position's key.
      [`pulsechain-${MANAGER}`, WALLET],
    ])
      assert.throws(
        () => waitingFileName(blockchain, wallet),
        /named for a chain and a wallet's address/,
      );
  });

  it("is no such file's name without the prefix, the .json, a chain or a wallet", () => {
    const good = waitingFileName("pulsechain", WALLET);
    for (const name of [
      good.slice(WAITING_FILE_PREFIX.length),
      `${"x".repeat(WAITING_FILE_PREFIX.length)}pulsechain-${WALLET}.json`,
      good.slice(0, -".json".length),
      // An ending as long as .json, and not it.
      `${good.slice(0, -".json".length)}.text`,
      `${WAITING_FILE_PREFIX}${WALLET}.json`,
      `${WAITING_FILE_PREFIX}pulsechain-0x1234.json`,
      `${WAITING_FILE_PREFIX}pulsechain.json`,
      // A position's ledger is no wallet's file, and the other way round.
      ledgerFileName(KEY),
      7,
    ])
      assert.equal(walletOfWaitingFile(name), null, String(name));
    assert.deepEqual(ledgerKeys(makeTestTempFolder("waiting-no-key")), []);
  });
});

describe("what a wallet's file of deposits that wait holds", () => {
  it("passes none, and deposits in block order with or without a dollar value", () => {
    assert.deepEqual(waitingContentProblems("W", waitingDeposits(50)), []);
    assert.deepEqual(
      waitingContentProblems(
        "W",
        waitingDeposits(300, [
          deposit({ usd: 12.5 }),
          deposit({ block: 100 }),
          deposit({ block: 250, usd: 0 }),
        ]),
      ),
      [],
    );
  });

  it("names a damaged field with its deposit, what it must be and what it is", () => {
    const damaged = waitingDeposits(300, [
      deposit({ amount: "0" }),
      deposit({ coin: COIN.toLowerCase(), usd: -1 }),
      deposit({ txHash: "0x12", note: "mine" }),
      7,
    ]);
    delete damaged.deposits[0].block;
    damaged.kept = true;
    assert.deepEqual(waitingContentProblems("W.json", damaged), [
      "W.json → kept is not part of a wallet's deposits that wait for a position to use them",
      "W.json → deposits[0].block is missing",
      'W.json → deposits[0].amount must be a whole number above 0 written in digits, in the coin\'s smallest unit; it is "0"',
      `W.json → deposits[1].coin must be an EIP-55 address; it is "${COIN.toLowerCase()}"`,
      "W.json → deposits[1].usd must be a number of dollars, at least 0; it is -1",
      "W.json → deposits[2].note is not part of a wallet's deposits that wait for a position to use them",
      'W.json → deposits[2].txHash must be a transaction\'s hash, which is 0x and 64 hex digits; it is "0x12"',
      "W.json → deposits[3] must be a deposit that waits: its coin, what is left of it, its transaction and its block, as a group of keys; it is 7",
    ]);
  });

  it("refuses another layout, a missing part, and a file that is no group", () => {
    // Layout 1, the ledgers' first, which the ledgers' files have left.
    assert.deepEqual(
      waitingContentProblems("W", { ...waitingDeposits(5), schemaVersion: 1 }),
      ["W → schemaVersion must be 2, the number of the layout; it is 1"],
    );
    assert.deepEqual(
      waitingContentProblems("W", { schemaVersion: 2, lastBlock: 5 }),
      ["W → deposits is missing", "W → received is missing"],
    );
    assert.match(
      waitingContentProblems("W", [])[0],
      /^W must be a wallet's deposits that wait: /,
    );
  });

  it("holds its deposits in block order, none past its last block", () => {
    const outOfOrder = waitingDeposits(150, [
      deposit({ block: 100 }),
      deposit({ block: 90 }),
      deposit({ block: 200 }),
    ]);
    assert.deepEqual(waitingContentProblems("W", outOfOrder), [
      "W → deposits[1].block must be at least 100, the block of the deposit before it; it is 90",
      "W → deposits[2].block must be at most 150, the file's lastBlock; it is 200",
    ]);
  });

  it("holds every deposit as it came in, in block order, none past its last block, with no dollar value", () => {
    const received = (over = {}) => ({
      coin: COIN,
      amount: "1000",
      txHash: TX,
      block: 100,
      ...over,
    });
    assert.deepEqual(
      waitingContentProblems(
        "W",
        waitingDeposits(150, [], [received(), received({ block: 120 })]),
      ),
      [],
    );
    assert.deepEqual(
      waitingContentProblems(
        "W",
        waitingDeposits(
          150,
          [],
          [received(), received({ block: 90 }), received({ block: 200 })],
        ),
      ),
      [
        "W → received[1].block must be at least 100, the block of the deposit before it; it is 90",
        "W → received[2].block must be at most 150, the file's lastBlock; it is 200",
      ],
    );
    assert.deepEqual(
      waitingContentProblems(
        "W",
        waitingDeposits(150, [], [received({ usd: 5 })]),
      ),
      [
        "W → received[0].usd is not part of a wallet's deposits that wait for a position to use them",
      ],
    );
  });
});

describe("an entry a ledger makes from a deposit", () => {
  const ledger = (entry) => ({
    schemaVersion: LEDGER_SCHEMA_VERSION,
    lastBlock: 300,
    pool: {
      address: "0x3333333333333333333333333333333333333333",
      token0: COIN,
      token1: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39",
      fee: 10000,
    },
    entries: [
      {
        kind: "fromDeposit",
        block: 200,
        txHash: TX,
        coin: COIN,
        amount: "1000",
        ...entry,
      },
    ],
  });

  it("names the deposit: its transaction and its block", () => {
    assert.deepEqual(
      ledgerContentProblems(
        "L",
        ledger({ depositTxHash: TX, depositBlock: 100, usd: 5 }),
      ),
      [],
    );
    assert.deepEqual(ledgerContentProblems("L", ledger({})), [
      "L → entries[0].depositTxHash is missing",
      "L → entries[0].depositBlock is missing",
    ]);
    assert.deepEqual(
      ledgerContentProblems(
        "L",
        ledger({ depositTxHash: "0x12", depositBlock: -1 }),
      ),
      [
        'L → entries[0].depositTxHash must be a transaction\'s hash, which is 0x and 64 hex digits; it is "0x12"',
        "L → entries[0].depositBlock must be a block number; it is -1",
      ],
    );
  });
});

describe("a wallet's file of deposits that wait", () => {
  let dir;
  let told;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("waiting-deposits");
    told = [];
    handleFileProblemsWith((words) => told.push(words));
    restoreLog = _setSinkForTests({ error: () => {} });
  });

  afterEach(() => {
    handleFileProblemsWith(null);
    restoreLog();
  });

  it("is written whole and read back as it was, beside the ledgers", () => {
    const waiting = waitingDeposits(300, [deposit({ usd: 12.5 })]);
    assert.equal(
      writeWaitingDeposits("pulsechain", WALLET, waiting, dir),
      true,
    );
    assert.deepEqual(fs.readdirSync(dir), [
      waitingFileName("pulsechain", WALLET),
    ]);
    assert.equal(
      waitingPath("pulsechain", WALLET, dir),
      path.join(dir, waitingFileName("pulsechain", WALLET)),
    );
    assert.deepEqual(readWaitingDeposits("pulsechain", WALLET, dir), waiting);
    assert.deepEqual(told, []);
  });

  it("is null, with nothing told, for a wallet that has none yet", () => {
    assert.equal(readWaitingDeposits("pulsechain", WALLET, dir), null);
    assert.deepEqual(told, []);
  });

  it("is not written when it does not hold what it must, and the file stays as it was", () => {
    const waiting = waitingDeposits(300, [deposit()]);
    writeWaitingDeposits("pulsechain", WALLET, waiting, dir);
    const damaged = waitingDeposits(300, [deposit({ amount: "many" })]);
    assert.equal(
      writeWaitingDeposits("pulsechain", WALLET, damaged, dir),
      false,
    );
    assert.deepEqual(readWaitingDeposits("pulsechain", WALLET, dir), waiting);
    assert.equal(told.length, 1);
    assert.match(told[0], /could not write to .*waiting-deposits_/);
    assert.match(
      told[0],
      /deposits\[0\]\.amount must be a whole number above 0/,
    );
  });

  it("is told as a file failure when it is not JSON or not what the file holds", () => {
    const file = waitingPath("pulsechain", WALLET, dir);
    fs.writeFileSync(file, "{ nope");
    assert.equal(readWaitingDeposits("pulsechain", WALLET, dir), null);
    assert.match(told[0], /could not read .*: it is not valid JSON/);
    fs.writeFileSync(file, JSON.stringify({ deposits: 3 }));
    assert.equal(readWaitingDeposits("pulsechain", WALLET, dir), null);
    assert.match(told[1], /deposits must be a list of deposits; it is 3/);
    assert.equal(told.length, 2);
  });

  it("gives the deposits a pool's two coins received after a block, one for each transaction, and how far it is built", () => {
    const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
    const OTHER = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";
    const tx = (n) => "0x" + String(n).padStart(64, "0");
    writeWaitingDeposits(
      "pulsechain",
      WALLET,
      waitingDeposits(
        300,
        [],
        [
          { coin: COIN, amount: "5", txHash: tx(1), block: 100 },
          // A coin of no position here: left out.
          { coin: OTHER, amount: "9", txHash: tx(2), block: 150 },
          // One transaction that brought both coins: one entry.
          { coin: HEX, amount: "7", txHash: tx(3), block: 200 },
          { coin: COIN, amount: "2", txHash: tx(3), block: 200 },
          { coin: COIN, amount: "4", txHash: tx(4), block: 290 },
        ],
      ),
      dir,
    );
    const pool = { token0: COIN, token1: HEX };
    // After block 100, to block 250; the wallet named in any case.
    assert.deepEqual(
      receivedDeposits(
        "pulsechain",
        WALLET.toUpperCase().replace("0X", "0x"),
        { ...pool, after: 100, through: 250 },
        dir,
      ),
      {
        builtTo: 300,
        deposits: [{ txHash: tx(3), block: 200, raw0: 2n, raw1: 7n }],
      },
    );
    // With no last block named: to the file's own.
    assert.deepEqual(
      receivedDeposits(
        "pulsechain",
        WALLET,
        { token0: HEX, token1: COIN, after: 0 },
        dir,
      ).deposits.map((d) => [d.block, d.raw0, d.raw1]),
      [
        [100, 0n, 5n],
        [200, 7n, 2n],
        [290, 0n, 4n],
      ],
    );
    // A wallet with no file yet.
    assert.equal(
      receivedDeposits(
        "pulsechain",
        "0x2222222222222222222222222222222222222222",
        { ...pool, after: 0 },
        dir,
      ),
      null,
    );
    assert.deepEqual(told, []);
  });

  it("is listed by its chain and wallet, among the ledgers and whatever else the folder holds", () => {
    const other = "0x2222222222222222222222222222222222222222";
    writeWaitingDeposits("pulsechain", WALLET, waitingDeposits(9), dir);
    writeWaitingDeposits("pulsechain-testnet", other, waitingDeposits(9), dir);
    fs.writeFileSync(path.join(dir, ledgerFileName(KEY)), "{}");
    fs.writeFileSync(path.join(dir, "notes.txt"), "");

    assert.deepEqual(waitingWallets(dir), [
      { blockchain: "pulsechain", wallet: WALLET },
      { blockchain: "pulsechain-testnet", wallet: other },
    ]);
    // A folder that is not there yet holds none, and that is no failure.
    assert.deepEqual(waitingWallets(path.join(dir, "not-made-yet")), []);
    assert.deepEqual(told, []);
  });
});

describe("the wallet's file, checked with the ledgers", () => {
  /** A path as the report names it: from the working folder. */
  const shown = (p) => path.relative(process.cwd(), p);

  it("is no problem in the ledgers' folder when it holds what it must", () => {
    const dir = makeTestTempFolder("waiting-problems-none");
    fs.writeFileSync(
      waitingPath("pulsechain", WALLET, dir),
      JSON.stringify(waitingDeposits(300, [deposit()])),
    );
    assert.deepEqual(ledgerProblems(dir), []);
  });

  it("is held to its own layout, not a ledger's", () => {
    const dir = makeTestTempFolder("waiting-problems");
    const file = waitingPath("pulsechain", WALLET, dir);
    // What a ledger holds is not what this file holds.
    fs.writeFileSync(
      file,
      JSON.stringify({ schemaVersion: 2, lastBlock: 5, entries: [] }),
    );
    assert.deepEqual(ledgerProblems(dir), [
      `${shown(file)} → deposits is missing`,
      `${shown(file)} → received is missing`,
      `${shown(file)} → entries is not part of a wallet's deposits that wait for a position to use them`,
    ]);
  });

  it("stops a start when it is damaged, named with its deposit and its field", () => {
    const dir = makeTestTempFolder("waiting-start-up");
    const userDir = path.join(dir, "user-configurable");
    const ledgersDir = path.join(dir, "ledgers");
    fs.mkdirSync(userDir);
    fs.mkdirSync(ledgersDir);
    const file = waitingPath("pulsechain", WALLET, ledgersDir);
    fs.writeFileSync(
      file,
      JSON.stringify(waitingDeposits(300, [deposit({ amount: "1.5" })])),
    );
    const printed = [];
    const exits = [];
    refuseToStartOnBadSettings({
      print: (words) => printed.push(words),
      exit: (code) => exits.push(code),
      where: {
        userDir,
        envFile: path.join(dir, ".env"),
        botConfigFile: path.join(userDir, "bot-config.json"),
        recordsFile: path.join(dir, "position-records.json"),
        env: {},
        ledgersDir,
      },
    });
    assert.deepEqual(exits, [1]);
    assert.equal(printed.length, 1);
    assert.ok(
      printed[0].includes(
        `  - ${shown(file)} → deposits[0].amount must be a whole number above 0 written in digits, in the coin's smallest unit; it is "1.5"`,
      ),
      printed[0],
    );
  });
});

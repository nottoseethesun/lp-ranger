"use strict";

/**
 * @file test/lp-position-accounting-ledger-build-files.test.js
 * @description What a build of a wallet's LP Position Accounting Ledgers
 *   does with the files it finds in the ledgers' folder
 *   (`buildWalletLedgers`, src/bot/lp-position-accounting-ledger-build.js).
 *
 *   The folder holds every wallet's ledgers, on every chain. A build
 *   reads and replaces its own wallet's files and no other's, also when
 *   it builds from the first mint and so deletes what the wallet had.
 *   And a file of the wallet's that is there and cannot be read stops
 *   the build, which leaves it as it is: LP Ranger never replaces a
 *   damaged ledger by itself.
 *
 *   The wallet has one position, WPLS/HEX, minted once. The chain is
 *   faked (test/helpers/ledger-chain.js), the position's records are
 *   written as its scans would (`buildWith`,
 *   test/helpers/ledger-build-fixtures.js), and every folder is the test's
 *   own (`makeTestTempFolder`).
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { format } = require("node:util");

const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { compositeKey } = require("../src/lib/bot-config-v2");
const {
  ledgerFileName,
} = require("../src/lib/lp-position-accounting-ledger-names");
const {
  ledgerPath,
  readLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  emptyLedger,
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  waitingFileName,
  waitingPath,
  waitingDeposits,
  writeWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");
const { fakeChain } = require("./helpers/ledger-chain");
const { forgetRecords, buildWith } = require("./helpers/ledger-build-fixtures");

const WALLET = "0x1111111111111111111111111111111111111111";
const OTHER_WALLET = "0x2222222222222222222222222222222222222222";
const OTHER_CONTRACT = "0x5555555555555555555555555555555555555555";
const OTHER_CHAIN = "pulsechain-testnet";
const POOL = "0x3333333333333333333333333333333333333333";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";

/** The key of the wallet's one position. */
const KEY = compositeKey(
  config.CHAIN_NAME,
  WALLET,
  config.POSITION_MANAGER,
  "101",
);

/** The wallet's one managed position, minted at block 60. */
const position = () => ({
  tokenId: "101",
  coins: [WPLS, HEX],
  pool: POOL,
  fee: 10000,
  firstMint: 60,
  rebalances: [],
});

/** A chain that holds the position's first mint, of 1,000 WPLS. */
function chainWithTheMint() {
  const chain = fakeChain(WALLET);
  chain.holds(WPLS, 1000);
  chain.tx(60, WALLET, [[WPLS, "out", 1000, POOL]]);
  return chain;
}

/** A ledger that is not the wallet's: built to block 5, with one entry. */
const notTheWallets = () => ({
  ...emptyLedger(5, { address: POOL, token0: WPLS, token1: HEX, fee: 10000 }),
  entries: [
    {
      kind: "foundInWallet",
      block: 3,
      txHash: "0x" + "cd".repeat(32),
      coin: WPLS,
      amount: "7",
    },
  ],
});

/** Write a ledger that is not the wallet's, and answer its file's path. */
function ledgerOf(chain, wallet, contract, dir) {
  const key = compositeKey(chain, wallet, contract, "900");
  writeLedger(key, notTheWallets(), dir);
  return ledgerPath(key, dir);
}

/** Write deposits that wait that are not the wallet's; their file's path. */
function waitingOf(chain, wallet, dir) {
  writeWaitingDeposits(chain, wallet, waitingDeposits(5), dir);
  return waitingPath(chain, wallet, dir);
}

/** Each kind of file in the folder that is not this wallet's. */
const NOT_THE_WALLETS = [
  [
    "another wallet's ledger",
    (dir) =>
      ledgerOf(config.CHAIN_NAME, OTHER_WALLET, config.POSITION_MANAGER, dir),
  ],
  [
    "the wallet's ledger on another chain",
    (dir) => ledgerOf(OTHER_CHAIN, WALLET, config.POSITION_MANAGER, dir),
  ],
  [
    "the wallet's ledger under another NFT contract",
    (dir) => ledgerOf(config.CHAIN_NAME, WALLET, OTHER_CONTRACT, dir),
  ],
  [
    "another wallet's deposits that wait",
    (dir) => waitingOf(config.CHAIN_NAME, OTHER_WALLET, dir),
  ],
  [
    "the wallet's deposits that wait on another chain",
    (dir) => waitingOf(OTHER_CHAIN, WALLET, dir),
  ],
];

describe("the files a build of a wallet's ledgers finds", () => {
  let dir;
  let logged;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-build-files");
    logged = [];
    // A log call hands its words and what fills them in apart.
    const keep = (...line) => logged.push(format(...line));
    restoreLog = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });

  afterEach(() => {
    restoreLog();
    forgetRecords();
  });

  /** Build the wallet's ledgers on a chain that holds the first mint. */
  const build = () => buildWith(chainWithTheMint(), [position()], { dir });

  for (const [what, write] of NOT_THE_WALLETS)
    it(`leaves ${what} as it was, and builds the wallet's own from the first mint`, async () => {
      const file = write(dir);
      const before = fs.readFileSync(file, "utf8");

      const r = await build();

      assert.equal(r.built, true, r.why);
      assert.equal(r.full, true);
      assert.equal(fs.readFileSync(file, "utf8"), before);
      assert.deepEqual(
        readLedger(KEY, dir).entries.map((e) => e.kind),
        ["foundInWallet", "intoPosition"],
      );
    });

  it("is not built while a ledger of the wallet's cannot be read, and leaves it as it is", async () => {
    fs.writeFileSync(ledgerPath(KEY, dir), "{ not json");

    const r = await build();

    assert.equal(r.built, false);
    assert.equal(r.why, `the ledger of ${KEY} cannot be read`);
    assert.deepEqual(fs.readdirSync(dir), [ledgerFileName(KEY)]);
    assert.equal(fs.readFileSync(ledgerPath(KEY, dir), "utf8"), "{ not json");
    assert.ok(
      logged.some((line) => line.includes("LP Ranger could not read")),
      logged.join("\n"),
    );
  });

  it("is not built while the wallet's deposits that wait cannot be read, and leaves them as they are", async () => {
    const file = waitingPath(config.CHAIN_NAME, WALLET, dir);
    fs.writeFileSync(file, "{ not json");

    const r = await build();

    assert.equal(r.built, false);
    assert.equal(r.why, "the wallet's deposits that wait cannot be read");
    assert.deepEqual(fs.readdirSync(dir), [
      waitingFileName(config.CHAIN_NAME, WALLET),
    ]);
    assert.equal(fs.readFileSync(file, "utf8"), "{ not json");
  });
});

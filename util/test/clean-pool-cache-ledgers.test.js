/**
 * @file util/test/clean-pool-cache-ledgers.test.js
 * @description
 * The step of `util/cache/clean-pool-cache.js` that deletes a pool's LP
 * Position Accounting Ledgers (util/cache/clean-pool-cache-ledgers.js).
 *
 * This step DELETES, so what it keeps is held as carefully as what it
 * removes: another pool's ledger, the same coins' ledger on another
 * chain or under another NFT contract, a ledger that holds no entry, a
 * ledger it cannot read, and the wallet's deposits that wait.
 *
 * Every case runs in a scratch folder
 * (helpers/clean-pool-cache-fixtures.js), never the scan-cache folder.
 */

"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getAddress } = require("ethers");

const { captureConsole } = require("./_capture");
const cpc = require("../cache/clean-pool-cache");
const { wipeLedgers } = require("../cache/clean-pool-cache-ledgers");
const { compositeKey } = require("../../src/lib/bot-config-v2");
const {
  LEDGERS_FOLDER,
  ledgerFileName,
} = require("../../src/lib/lp-position-accounting-ledger-names");
const {
  ledgerKeys,
} = require("../../src/lib/lp-position-accounting-ledger-files");
const {
  emptyLedger,
  writeLedger,
} = require("../../src/bot/lp-position-accounting-ledger-writes");
const {
  waitingPath,
  waitingDeposits,
  writeWaitingDeposits,
} = require("../../src/bot/lp-position-accounting-waiting-deposits");
const {
  POOL,
  FACTORY,
  TOKEN0,
  TOKEN1,
  FEE,
  REGISTRY,
  SCOPE,
  scratch,
  writeJson,
} = require("./helpers/clean-pool-cache-fixtures");

/** The pool as a ledger keeps it. */
const LEDGER_POOL = Object.freeze({
  address: getAddress(POOL.toLowerCase()),
  token0: getAddress(TOKEN0),
  token1: getAddress(TOKEN1),
  fee: FEE,
});

const WALLET_1 = "0x1111111111111111111111111111111111111111";
const WALLET_2 = "0x2222222222222222222222222222222222222222";
const OTHER_CONTRACT = "0x3333333333333333333333333333333333333333";
/** A coin the pool does not hold. */
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const NONE_FOUND = "  lp-position-accounting-ledger_*.json: no matching files";

/** A position's key: the pool's chain, wallet 1 and NFT contract, or `o`'s. */
const keyOf = (tokenId, o = {}) =>
  compositeKey(
    o.chain ?? SCOPE.blockchain,
    o.wallet ?? WALLET_1,
    (o.contract ?? FACTORY).toLowerCase(),
    tokenId,
  );

/** A ledger built to block 500 that holds one entry in each coin given. */
const ledgerOf = (...coins) => ({
  ...emptyLedger(500, LEDGER_POOL),
  entries: coins.map((coin, i) => ({
    kind: "foundInWallet",
    block: 100 + i,
    txHash: "0x" + "ab".repeat(32),
    coin,
    amount: "1000",
  })),
});

/** The ledgers' folder of a scratch scan-cache folder. */
const ledgersOf = (dir) => path.join(dir, LEDGERS_FOLDER);

test("wipeLedgers — deletes the ledger of every position in the pool, whatever its wallet, and no other", async () => {
  const dir = scratch();
  const folder = ledgersOf(dir);
  const inPool = keyOf("100");
  // A position that so far has moved only one of the pool's two coins.
  const inPoolOtherWallet = keyOf("200", { wallet: WALLET_2 });
  const otherPool = keyOf("300");
  const otherChain = keyOf("400", { chain: "pulsechain-testnet" });
  const otherContract = keyOf("500", { contract: OTHER_CONTRACT });
  const noEntry = keyOf("600");
  writeLedger(inPool, ledgerOf(TOKEN0, TOKEN1), folder);
  writeLedger(inPoolOtherWallet, ledgerOf(TOKEN0), folder);
  writeLedger(otherPool, ledgerOf(TOKEN0, WPLS), folder);
  writeLedger(otherChain, ledgerOf(TOKEN0, TOKEN1), folder);
  writeLedger(otherContract, ledgerOf(TOKEN0, TOKEN1), folder);
  writeLedger(noEntry, emptyLedger(500, LEDGER_POOL), folder);
  writeWaitingDeposits(
    SCOPE.blockchain,
    WALLET_1,
    waitingDeposits(500),
    folder,
  );

  const res = await captureConsole(() => wipeLedgers(SCOPE, dir));

  assert.equal(res.value, 2);
  assert.deepEqual(res.out, [
    `  ledger: deleted ${ledgerFileName(inPool)}`,
    `  ledger: deleted ${ledgerFileName(inPoolOtherWallet)}`,
  ]);
  assert.deepEqual(
    ledgerKeys(folder).sort(),
    [otherPool, otherChain, otherContract, noEntry].sort(),
  );
  // The rebuild that follows writes the wallet's deposits that wait again.
  assert.ok(fs.existsSync(waitingPath(SCOPE.blockchain, WALLET_1, folder)));
});

test("wipeLedgers — tells the pool's coins and the NFT contract in any letter case", async () => {
  const dir = scratch();
  const key = keyOf("100");
  writeLedger(key, ledgerOf(TOKEN0, TOKEN1), ledgersOf(dir));
  const scope = {
    ...SCOPE,
    factory: "0x" + FACTORY.slice(2).toUpperCase(),
    token0: TOKEN0.toLowerCase(),
    token1: "0x" + TOKEN1.slice(2).toUpperCase(),
  };

  const res = await captureConsole(() => wipeLedgers(scope, dir));

  assert.equal(res.value, 1);
  assert.deepEqual(ledgerKeys(ledgersOf(dir)), []);
});

test("wipeLedgers — leaves a ledger it cannot read, and says why", async () => {
  const dir = scratch();
  fs.mkdirSync(ledgersOf(dir));
  const file = path.join(ledgersOf(dir), ledgerFileName(keyOf("100")));
  fs.writeFileSync(file, "{ not json");

  const res = await captureConsole(() => wipeLedgers(SCOPE, dir));

  assert.equal(res.value, 0);
  assert.deepEqual(res.out, [NONE_FOUND]);
  assert.equal(fs.readFileSync(file, "utf8"), "{ not json");
  assert.match(res.err.join("\n"), /LP Ranger could not read [^\n]*-100\.json/);
});

test("wipeLedgers — finds nothing in an install that has no ledger yet", async () => {
  const res = await captureConsole(() => wipeLedgers(SCOPE, scratch()));
  assert.equal(res.value, 0);
  assert.deepEqual(res.out, [NONE_FOUND]);
});

/** A scratch install: a chains registry and one ledger of the pool. */
function install() {
  const dir = scratch();
  const key = keyOf("100");
  writeLedger(key, ledgerOf(TOKEN0, TOKEN1), ledgersOf(dir));
  return {
    file: path.join(ledgersOf(dir), ledgerFileName(key)),
    opts: {
      dir,
      chainsPath: writeJson(dir, "chains.json", REGISTRY),
      poolCreationPath: path.join(dir, "pcb.json"),
      geckoPath: path.join(dir, "gecko.json"),
      epochPath: path.join(dir, "epochs.json"),
      detailsPath: path.join(dir, "pair.json"),
      resolveTokens: async () => ({
        token0: TOKEN0,
        token1: TOKEN1,
        fee: FEE,
      }),
    },
  };
}

const ARGV = [
  "n",
  "s",
  POOL,
  "--chain",
  "pulsechain",
  "--nft-factory",
  FACTORY,
];

test("main — a full clean deletes the pool's ledgers and counts them", async () => {
  const f = install();

  const res = await captureConsole(() => cpc.main(ARGV, f.opts));

  const out = res.out.join("\n");
  assert.match(out, /across 7 surface\(s\)/);
  assert.match(out, /Removed 1 entry\(ies\)\/file\(s\)/);
  assert.equal(fs.existsSync(f.file), false);
});

test("main --preserve-pool-history — leaves the pool's ledgers", async () => {
  const f = install();

  const res = await captureConsole(() =>
    cpc.main([...ARGV, "--preserve-pool-history"], f.opts),
  );

  const out = res.out.join("\n");
  assert.match(out, /across 2 surface\(s\)/);
  assert.match(out, /Removed 0 entry\(ies\)\/file\(s\)/);
  assert.equal(fs.existsSync(f.file), true);
});

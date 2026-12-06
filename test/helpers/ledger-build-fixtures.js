"use strict";

/**
 * @file test/helpers/ledger-build-fixtures.js
 * @description The wallet the tests of the LP Position Accounting
 *   Ledgers' build share (test/lp-position-accounting-ledger-build*.test.js):
 *   its two managed positions, the chain of their transactions, what LP
 *   Ranger's scans recorded of each, and how a test builds and reads a
 *   ledger back.
 *
 *   Position A is WPLS/HEX and position B is WPLS/PLSX, in one wallet.
 *   The scenario is the one the user was shown: A's rebalance stops after
 *   its swap, B's stops after its removal, and A's is then run again and
 *   mints with the wallet's whole WPLS, B's included. The chain is faked
 *   (test/helpers/ledger-chain.js).
 *
 *   The build knows each managed position from what is recorded of it,
 *   never from a bot state. `buildWith` writes those records as the scans
 *   would before it builds: each pool's history in its event cache, read
 *   to the chain's head and holding the pool's address, in the test
 *   process's own scan-cache folder (src/lib/scan-cache-dir.js), which
 *   `forgetRecords` empties.
 */

const fs = require("node:fs");
const path = require("node:path");

const config = require("../../src/lib/config");
const { compositeKey } = require("../../src/lib/bot-config-v2");
const {
  coinsCameIn,
} = require("../../src/lib/lp-position-accounting-ledger-schema");
const {
  createCacheStore,
  eventCachePath,
} = require("../../src/lib/cache-store");
const { scanCacheDir } = require("../../src/lib/scan-cache-dir");
const { buildCacheKey } = require("../../src/bot/event-scanner");
const {
  buildWalletLedgers,
} = require("../../src/bot/lp-position-accounting-ledger-build");
const { fakeChain } = require("./ledger-chain");

const WALLET = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const POOL_A = "0x3333333333333333333333333333333333333333";
const POOL_B = "0x4444444444444444444444444444444444444444";
const ROUTER = "0x6666666666666666666666666666666666666666";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const PLSX = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";

/** Each coin's name, for what a ledger holds. */
const NAMES = new Map([
  [WPLS, "WPLS"],
  [HEX, "HEX"],
  [PLSX, "PLSX"],
]);

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) =>
  compositeKey(config.CHAIN_NAME, WALLET, config.POSITION_MANAGER, tokenId);

/**
 * A managed position as a test sets it up: its NFT now, its pool's two
 * coins, address and fee, its first mint's block, and its rebalances,
 * each `[oldTokenId, newTokenId, the block of its mint]`.
 */
const position = ({
  tokenId,
  coins,
  pool,
  fee,
  firstMint,
  rebalances = [],
}) => ({
  tokenId,
  coins,
  pool,
  fee,
  firstMint,
  rebalances,
});

/** Position A while its NFT is still 101, and once its rebalance made 102. */
const positionA = (rebalanced) =>
  position({
    tokenId: rebalanced ? "102" : "101",
    coins: [WPLS, HEX],
    pool: POOL_A,
    fee: 10000,
    firstMint: 60,
    rebalances: rebalanced ? [["101", "102", 201]] : [],
  });
/** Position B: its NFT is 201 throughout. */
const positionB = () =>
  position({
    tokenId: "201",
    coins: [WPLS, PLSX],
    pool: POOL_B,
    fee: 2500,
    firstMint: 70,
  });

/**
 * A position's pool's history as the event scanner caches it, read to a
 * block: each rebalance by its mint's transaction, the first NFT and its
 * mint, and the pool's address.
 */
function historyOf(chain, p, lastBlock) {
  const first = p.rebalances.length > 0 ? p.rebalances[0][0] : p.tokenId;
  return {
    events: p.rebalances.map(([oldTokenId, newTokenId, block]) => ({
      oldTokenId,
      newTokenId,
      blockNumber: block,
      txHash: chain.hashOf(block),
    })),
    lastBlock,
    poolAddress: p.pool,
    firstMintTokenId: first,
    firstMintBlockNumber: p.firstMint,
    ...(p.rebalances.length > 0
      ? { chainFirstTokenId: first, chainFirstMintBlock: p.firstMint }
      : {}),
    mintSchemaVersion: 2,
  };
}

/**
 * Write what the scans record of each position before its Lifetime scan:
 * its pool's history, read to `o.scannedTo` or else the chain's head. No
 * Lifetime figure is saved, as on a first start: a Lifetime scan works
 * them out only once the ledgers are built.
 */
async function writeRecords(chain, positions, o = {}) {
  for (const p of positions) {
    const pair = { token0: p.coins[0], token1: p.coins[1], fee: p.fee };
    const store = createCacheStore({
      filePath: eventCachePath(
        pair,
        config.CHAIN_NAME,
        config.POSITION_MANAGER,
        WALLET,
      ),
      defaultTtlMs: 3_600_000,
    });
    await store.set(
      buildCacheKey(
        WALLET,
        config.POSITION_MANAGER,
        pair.token0,
        pair.token1,
        pair.fee,
      ),
      historyOf(chain, p, o.scannedTo ?? chain.head()),
    );
  }
}

/**
 * Remove every record a test wrote to the scan-cache folder: the pools'
 * histories, and the wallet's moves the builds kept, so the next test's
 * chain is read afresh.
 */
function forgetRecords() {
  const dir = scanCacheDir();
  for (const name of fs.readdirSync(dir))
    if (name.startsWith("event-cache-") || name.startsWith("wallet-moves-"))
      fs.rmSync(path.join(dir, name), { force: true });
}

/**
 * Build the wallet's ledgers, its managed positions those given, after
 * writing their records as their scans would; the first is the position
 * whose scan pass it is, unless `o.own` names another.
 *
 * @param {object} chain  The faked chain.
 * @param {object[]} positions  The managed positions.
 * @param {object} [o]  `dir`, the ledgers' folder; `recordsDir`, the
 *   positions' records' folder (the ledgers' unless named); `provider`,
 *   in place of the chain's; `own`; `unrecorded`, positions whose records
 *   are not written; `scannedTo`; `managed`, what the build asks for the
 *   managed positions' keys, in place of the positions given.
 * @returns {Promise<object>}  The build's answer.
 */
async function buildWith(chain, positions, o = {}) {
  const unrecorded = o.unrecorded ?? [];
  await writeRecords(
    chain,
    positions.filter((p) => !unrecorded.includes(p)),
    o,
  );
  const own = o.own ?? positions[0];
  return buildWalletLedgers({
    managed: o.managed ?? (() => positions.map((p) => keyOf(p.tokenId))),
    own: {
      key: keyOf(own.tokenId),
      token0: own.coins[0],
      token1: own.coins[1],
      fee: own.fee,
      poolAddress: own.pool,
    },
    wallet: WALLET,
    provider: o.provider ?? chain.provider,
    ethersLib: chain.ethersLib,
    dir: o.dir,
    recordsDir: o.recordsDir ?? o.dir,
  });
}

/**
 * The chain up to both rebalances' stops: the wallet funded with 1,300
 * of WPLS and 300 of PLSX, each position's first mint, A's removal and
 * swap, and B's removal.
 */
function chainToTheStops() {
  const chain = fakeChain(WALLET);
  chain.holds(WPLS, 1300);
  chain.holds(PLSX, 300);
  chain.tx(60, WALLET, [[WPLS, "out", 1000, POOL_A]]);
  chain.tx(70, WALLET, [
    [WPLS, "out", 300, POOL_B],
    [PLSX, "out", 300, POOL_B],
  ]);
  chain.tx(100, WALLET, [[WPLS, "in", 1000, POOL_A]]);
  chain.tx(101, WALLET, [
    [WPLS, "out", 500, ROUTER],
    [HEX, "in", 490, ROUTER],
  ]);
  chain.tx(105, WALLET, [
    [WPLS, "in", 300, POOL_B],
    [PLSX, "in", 300, POOL_B],
  ]);
  return chain;
}

/** A's rebalance run again: its swap, and its mint of NFT 102. */
function runAgain(chain) {
  chain.tx(200, WALLET, [
    [WPLS, "out", 155, ROUTER],
    [HEX, "in", 152, ROUTER],
  ]);
  chain.tx(201, WALLET, [
    [WPLS, "out", 645, POOL_A],
    [HEX, "out", 642, POOL_A],
  ]);
}

/** What a ledger holds of each coin: `{WPLS: 500n}`. */
function holds(ledger) {
  const held = {};
  for (const e of ledger.entries) {
    const name = NAMES.get(e.coin);
    const amount = BigInt(e.amount);
    held[name] = (held[name] ?? 0n) + (coinsCameIn(e) ? amount : -amount);
  }
  for (const name of Object.keys(held))
    if (held[name] === 0n) delete held[name];
  return held;
}

/** An entry as the tests read one. */
const brief = (e) => [e.kind, e.block, NAMES.get(e.coin), Number(e.amount)];

module.exports = {
  WALLET,
  OWNER,
  POOL_A,
  POOL_B,
  ROUTER,
  WPLS,
  HEX,
  PLSX,
  keyOf,
  positionA,
  positionB,
  writeRecords,
  forgetRecords,
  buildWith,
  chainToTheStops,
  runAgain,
  holds,
  brief,
};

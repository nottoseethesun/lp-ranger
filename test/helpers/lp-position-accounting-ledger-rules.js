"use strict";

/**
 * @file test/helpers/lp-position-accounting-ledger-rules.js
 * @description What the tests of the LP Position Accounting Ledgers'
 *   rules share (src/bot/lp-position-accounting-ledger-rules.js): the
 *   coins, two positions of one wallet that share a coin, the wallet's
 *   transactions as the rules take them, and a run of the rules that
 *   holds every ledger it makes to what a ledger file must hold.
 *
 *   Position A is WPLS/HEX and position B is WPLS/PLSX. One unit of a
 *   coin is one dollar throughout, so the amounts read as the dollars of
 *   the examples the user was shown.
 */

const assert = require("node:assert/strict");
const { getAddress } = require("ethers");

const {
  ledgerEntriesFor,
} = require("../../src/bot/lp-position-accounting-ledger-rules");
const {
  LEDGER_SCHEMA_VERSION,
  coinsCameIn,
  ledgerContentProblems,
} = require("../../src/lib/lp-position-accounting-ledger-schema");

const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const PLSX = getAddress("0x95b303987a60c71504d99aa1b13b4da07b0790ab");
const DAI = getAddress("0xefd766ccb38eaf1dfd701853bfce31359239f305");

/** Each coin's name, for what a ledger holds. */
const COIN_NAMES = new Map([
  [WPLS, "WPLS"],
  [HEX, "HEX"],
  [PLSX, "PLSX"],
  [DAI, "DAI"],
]);

const WALLET = "0x1111111111111111111111111111111111111111";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";

/** The key of the wallet's position whose NFT has this id. */
const keyOf = (tokenId) => `pulsechain-${WALLET}-${MANAGER}-${tokenId}`;

/**
 * A position's NFTs as the rules take them: `[[tokenId, the block it was
 * minted in], …]`, oldest first.
 */
const nfts = (...minted) =>
  minted.map(([tokenId, fromBlock]) => ({ tokenId, fromBlock }));

/** Position A, WPLS/HEX: NFT 101, then 102 from its mint at block 201. */
const A = {
  key: keyOf(102),
  coins: [WPLS, HEX],
  nfts: nfts(["101", 1], ["102", 201]),
};
/** Position B, WPLS/PLSX: NFT 201, then 202 from its mint at block 107. */
const B = {
  key: keyOf(202),
  coins: [WPLS, PLSX],
  nfts: nfts(["201", 1], ["202", 107]),
};

/** A transaction's hash, made from its block. */
const hashAt = (block) => "0x" + String(block).padStart(64, "0");

/** A transaction at a block. */
const at = (block, tx) => ({ block, txHash: hashAt(block), ...tx });

/** `[[coin, amount], …]` as a transaction holds its coins. */
function pairs(coins) {
  return coins.map(([coin, amount]) => ({ coin, amount: BigInt(amount) }));
}

/** Coins out of an NFT: its liquidity removed, or its fees collected. */
const removal = (block, tokenId, coins) =>
  at(block, { kind: "fromPosition", tokenId, coins: pairs(coins) });

/** Coins into an NFT: a mint, or a compound's deposit. */
const mint = (block, tokenId, coins) =>
  at(block, { kind: "intoPosition", tokenId, coins: pairs(coins) });

/** A swap of one coin for another. */
const swap = (block, [soldCoin, sold], [boughtCoin, bought]) =>
  at(block, {
    kind: "swap",
    sold: { coin: soldCoin, amount: BigInt(sold) },
    bought: { coin: boughtCoin, amount: BigInt(bought) },
  });

/**
 * An entry a ledger held before the run: coins of WPLS that came out of
 * an NFT at block 10.
 */
const heldBefore = (tokenId, amount, coin = WPLS) => ({
  kind: "fromPosition",
  block: 10,
  txHash: hashAt(10),
  coin,
  amount: String(amount),
  tokenId,
});

/**
 * How an entry made from a deposit names it: the deposit's transaction
 * and its block.
 */
const depositAt = (block) => ({
  depositTxHash: hashAt(block),
  depositBlock: block,
});

/** One dollar a unit, at every block. */
const usdOf = (coin, amount) => Number(amount);

/**
 * What a ledger holds of each coin, from its entries: `{WPLS: 500n}`,
 * naming only the coins it holds some of.
 */
function holds(entries) {
  const held = {};
  for (const e of entries) {
    const name = COIN_NAMES.get(e.coin);
    const amount = BigInt(e.amount);
    held[name] = (held[name] ?? 0n) + (coinsCameIn(e) ? amount : -amount);
  }
  for (const name of Object.keys(held))
    if (held[name] === 0n) delete held[name];
  return held;
}

/** An entry as the tests read one: its kind, coin, amount, and the rest. */
function brief(e) {
  const { kind, block, coin, amount, txHash, ...rest } = e;
  assert.equal(txHash, hashAt(block), "the entry names its transaction");
  return [kind, block, coin, Number(amount), rest];
}

/** A pool a test's ledger names, for the check of what a file holds. */
const POOL = Object.freeze({
  address: "0x3333333333333333333333333333333333333333",
  token0: WPLS,
  token1: HEX,
  fee: 10000,
});

/**
 * The NFT a position holds where a run starts, as the build tells the
 * rules: the last its ledger's entries name; with none, the one minted
 * last by the run's first transaction. A position no longer managed is
 * told none, and is named by its key.
 *
 * @param {object} p  The position, with the NFTs a test names (`nfts`).
 * @param {object[]} entries  Its ledger's entries so far.
 * @param {number} start  The block of the run's first transaction.
 * @returns {string|undefined}
 */
function _nftAtStart(p, entries, start) {
  if (p.managed === false) return undefined;
  const named = entries.filter((e) => typeof e.tokenId === "string");
  if (named.length > 0) return named[named.length - 1].tokenId;
  let nft;
  for (const n of p.nfts ?? [])
    if (nft === undefined || n.fromBlock <= start) nft = n.tokenId;
  return nft;
}

/**
 * The run as the rules take it. A test names each position's NFTs, as
 * the build learns them from what the scans recorded; the rules take a
 * position by its key, each removal and mint naming its position, and
 * the NFT it holds where the run starts.
 *
 * @param {object} o  The run, its positions with `nfts`.
 * @returns {object}
 */
function _asRulesTakeIt(o) {
  const start = o.transactions.length > 0 ? o.transactions[0].block : 0;
  const positions = o.positions.map((p) => {
    const { nfts: _named, ...rest } = p;
    const nft = _nftAtStart(p, o.entries?.[p.key] ?? [], start);
    return nft === undefined ? rest : { ...rest, nft };
  });
  const ownerOf = (tokenId) =>
    o.positions.find((p) =>
      (p.nfts ?? []).some((n) => String(n.tokenId) === String(tokenId)),
    );
  const transactions = o.transactions.map((tx) => {
    if (tx.kind !== "fromPosition" && tx.kind !== "intoPosition") return tx;
    return { ...tx, position: ownerOf(tx.tokenId)?.key };
  });
  return { ...o, positions, transactions };
}

/**
 * Run the rules, and hold every ledger they make to what a ledger file
 * must hold: the layout, block order, and never more of a coin out than
 * in.
 */
function run(o) {
  const result = ledgerEntriesFor({ usdOf, ..._asRulesTakeIt(o) });
  for (const p of o.positions) {
    const entries = [...(o.entries?.[p.key] ?? []), ...result.entries[p.key]];
    const lastBlock = entries.reduce((max, e) => Math.max(max, e.block), 0);
    assert.deepEqual(
      ledgerContentProblems(p.key, {
        schemaVersion: LEDGER_SCHEMA_VERSION,
        lastBlock,
        pool: POOL,
        entries,
      }),
      [],
    );
  }
  return result;
}

module.exports = {
  WPLS,
  HEX,
  PLSX,
  DAI,
  keyOf,
  nfts,
  POOL,
  A,
  B,
  hashAt,
  at,
  removal,
  mint,
  swap,
  heldBefore,
  depositAt,
  holds,
  brief,
  run,
};

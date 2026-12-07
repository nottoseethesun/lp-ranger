"use strict";

/**
 * @file src/bot/wallet-moves-cache.js
 * @module wallet-moves-cache
 * @description
 * The wallet's moves, read from the blockchain once and kept in the scan
 * cache: every coin's and every NFT's transfers into and out of the
 * wallet, managed or not, and the wrapped native coin's wraps and unwraps
 * (`readWalletLogs`, src/bot/wallet-transfers.js), with the senders of the
 * transactions the LP Position Accounting Ledgers' build looked up, and
 * what the position manager paid in the wrapped native coin in the mints
 * it looked up (`nativePaid`: a mint made by hand can pay that side in
 * the native coin itself, which no move of the wallet's records). The
 * ledgers are built from them (src/bot/lp-position-accounting-ledger-build.js).
 * A file with no `nativePaid` starts it empty.
 *
 * What the blockchain recorded never changes, so a block read once is
 * never read again. The file records the blocks it covers, one unbroken
 * run; a build that asks for blocks past its end reads only those, and one
 * that asks for blocks before its start, as when a position older than
 * every other is first managed, reads only those. So a build from the
 * first mint, as Reload Current Position and a newly managed position
 * make, re-runs the rules over what is kept instead of reading the chain
 * again.
 *
 * A long read is kept as it goes: the file is written after each run of
 * `segmentStretches` stretches of blocks (50 unless a test names another),
 * so a read that fails, on a timeout or an endpoint's expired certificate,
 * loses only the run it was on, and the next build goes on from there.
 * Each stretch is retried as every chunked read is
 * (src/bot/get-logs-chunked.js).
 *
 * One file for each chain and wallet, shared by every position of the
 * wallet, in the scan cache's folder (src/lib/scan-cache-dir.js), its name
 * from the chain's cache tag and the wallet, and its key, which it holds,
 * from the chain and the wallet (`cacheKey`). It is written whole through a
 * copy, so a stop mid-write leaves the last copy whole. A file that
 * cannot be read is told as every file failure is
 * (src/lib/file-problem.js); a missing one is none, and starts empty.
 * `npm run clear-blockchain-scan-cache` removes it with the other scan
 * caches, and the scan cache transfer tool carries it.
 *
 * Every read of it and write to it runs under the wallet's ledger lock, in
 * the build, so no two builds meet in it.
 */

const fs = require("fs");
const { log } = require("../lib/log");
const { chainCacheTag, cacheKey } = require("../lib/cache-store");
const { scanCachePath } = require("../lib/scan-cache-dir");
const { replaceJsonFile } = require("../lib/shared-json-file");
const { tellFileProblem } = require("../lib/file-problem");
const { abbrAddr } = require("./logger");
const { _DEFAULT_CHUNK_SIZE } = require("./get-logs-chunked");
const {
  readWalletLogs,
  movesOf,
  sortByPlace,
  nativePaidIn,
} = require("./wallet-transfers");

/** Stretches of blocks read before what was read is written. */
const _SEGMENT_STRETCHES = 50;

/**
 * The file a wallet's moves are kept in.
 *
 * @param {string} chain  The chain's key in chains.json.
 * @param {string} wallet  The wallet.
 * @returns {string}  Its path in the scan cache's folder.
 * @throws {Error} When the chain has no usable cache tag.
 */
function walletMovesCachePath(chain, wallet) {
  const w = wallet.slice(2, 8).toLowerCase();
  return scanCachePath(`wallet-moves-cache-${chainCacheTag(chain)}-${w}.json`);
}

/** A move as the file holds it: its amount as a string. */
function _stored(m) {
  return { ...m, amount: String(m.amount) };
}

/** A move as the file held it, its amount a bigint again. */
function _restored(m) {
  return { ...m, amount: BigInt(m.amount) };
}

/** Whether a value is a whole number of a block. */
function _isBlock(v) {
  return Number.isInteger(v) && v >= 0;
}

/** Whether a value is a plain object: no array, and not null. */
function _isRecord(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * A transaction's payments as kept, each address's amount a bigint, or
 * null when what is kept is not that shape, so it is read again.
 *
 * @param {*} known  What is kept for the transaction.
 * @returns {Map<string, bigint>|null}
 */
function _keptPaid(known) {
  if (!_isRecord(known)) return null;
  const entries = Object.entries(known);
  if (!entries.every(([, a]) => typeof a === "string" && /^\d+$/.test(a)))
    return null;
  return new Map(entries.map(([to, a]) => [to, BigInt(a)]));
}

/**
 * The moves kept for a chain and wallet, or null for none: no file, a
 * file of another key, or one whose shape is not a kept run of blocks.
 *
 * @param {string} file  The file.
 * @param {string} key  The chain's and wallet's key.
 * @returns {object|null}  `{key, fromBlock, toBlock, transfers, nfts,
 *   wraps, senders, nativePaid}`, the moves' amounts as bigints.
 */
function _load(file, key) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    tellFileProblem({ doing: "read", file, err });
    return null;
  }
  const whole =
    data?.key === key &&
    _isBlock(data.fromBlock) &&
    Number.isInteger(data.toBlock) &&
    data.toBlock >= data.fromBlock - 1 &&
    Array.isArray(data.transfers) &&
    Array.isArray(data.nfts) &&
    Array.isArray(data.wraps) &&
    data.senders !== null &&
    typeof data.senders === "object";
  if (!whole) return null;
  return {
    key,
    fromBlock: data.fromBlock,
    toBlock: data.toBlock,
    transfers: data.transfers.map(_restored),
    nfts: data.nfts,
    wraps: data.wraps.map(_restored),
    senders: { ...data.senders },
    nativePaid: _isRecord(data.nativePaid) ? { ...data.nativePaid } : {},
  };
}

/**
 * Write what is kept, whole, through a copy. A failure is told, never
 * thrown: the moves stand in memory for this build, and the next one reads
 * them again.
 *
 * @param {string} file  The file.
 * @param {object} kept  What is kept.
 */
function _save(file, kept) {
  try {
    replaceJsonFile(file, {
      key: kept.key,
      fromBlock: kept.fromBlock,
      toBlock: kept.toBlock,
      transfers: kept.transfers.map(_stored),
      nfts: kept.nfts,
      wraps: kept.wraps.map(_stored),
      senders: kept.senders,
      nativePaid: kept.nativePaid,
    });
  } catch (err) {
    tellFileProblem({ doing: "write to", file, err });
  }
}

/**
 * Add a read run of blocks to what is kept, in chain order.
 *
 * @param {object} kept  What is kept.
 * @param {object} read  From `readWalletLogs`.
 */
function _absorb(kept, read) {
  kept.transfers = sortByPlace([...kept.transfers, ...read.transfers]);
  kept.nfts = sortByPlace([...kept.nfts, ...read.nfts]);
  kept.wraps = sortByPlace([...kept.wraps, ...read.wraps]);
}

/**
 * Read a range of blocks the file does not cover, a run at a time, from
 * the end nearest what is kept, so what is kept stays one unbroken run;
 * write the file after each run.
 *
 * @param {object} o  `openWalletMoves`' options.
 * @param {object} kept  What is kept.
 * @param {string} file  The file.
 * @param {number} from  First block to read.
 * @param {number} to  Last block to read.
 * @param {"forward"|"back"} way  After what is kept, or before it.
 */
async function _readRun(o, kept, file, from, to, way) {
  const chunk = o.chunkSize ?? _DEFAULT_CHUNK_SIZE;
  const span = (o.segmentStretches ?? _SEGMENT_STRETCHES) * chunk;
  const long = to - from + 1 > span;
  let next = way === "forward" ? from : to;
  while (way === "forward" ? next <= to : next >= from) {
    const a = way === "forward" ? next : Math.max(from, next - span + 1);
    const b = way === "forward" ? Math.min(to, next + span - 1) : next;
    const read = await readWalletLogs({ ...o, fromBlock: a, toBlock: b });
    _absorb(kept, read);
    if (way === "forward") kept.toBlock = b;
    else kept.fromBlock = a;
    _save(file, kept);
    if (long)
      log.info(
        "[ledgers] %s wallet %s: its moves are kept from block %d to block %d",
        o.chain,
        abbrAddr(o.wallet),
        kept.fromBlock,
        kept.toBlock,
      );
    next = way === "forward" ? b + 1 : a - 1;
  }
}

/**
 * Open the wallet's kept moves for a range of blocks, reading from the
 * chain only the blocks not kept yet.
 *
 * @param {object} o
 * @param {object} o.provider  ethers provider with `getLogs` and
 *   `getTransaction`.
 * @param {object} o.ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string} o.chain  The chain's key in chains.json.
 * @param {string} o.wallet  The wallet.
 * @param {number} o.fromBlock  First block wanted.
 * @param {number} o.toBlock  Last block wanted.
 * @param {string} [o.wrappedNativeAddress]  The wrapped native coin.
 * @param {string} [o.positionManager]  The position manager's address,
 *   whose payments in the wrapped native coin `nativePaidOf` reads.
 * @param {string} [o.label]  Names the reader in the scan's progress
 *   lines.
 * @param {string} [o.file]  The file; the install's unless a test names
 *   another.
 * @param {number} [o.chunkSize]  Blocks per query; the endpoints' cap
 *   unless a test names another.
 * @param {number} [o.segmentStretches]  Stretches read before the file is
 *   written; 50 unless a test names another.
 * @returns {Promise<{movesOf: (coins: string[]) => object[],
 *   sendersOf: (hashes: string[]) => Promise<Map<string, string>>,
 *   nativePaidOf: (needed: Array<{txHash: string, block: number}>) =>
 *   Promise<Map<string, Map<string, bigint>>>}>}  The moves of a set of
 *   coins in the range, by transaction (`movesOf`,
 *   src/bot/wallet-transfers.js); who sent some transactions; and what
 *   the position manager paid in the wrapped native coin in some, to each
 *   address. Each of the last two from what is kept, else asked of the
 *   chain and kept.
 */
async function openWalletMoves(o) {
  const file = o.file ?? walletMovesCachePath(o.chain, o.wallet);
  const key = cacheKey(o.chain, o.wallet);
  const kept = _load(file, key) ?? {
    key,
    fromBlock: o.fromBlock,
    toBlock: o.fromBlock - 1,
    transfers: [],
    nfts: [],
    wraps: [],
    senders: {},
    nativePaid: {},
  };
  if (o.fromBlock < kept.fromBlock)
    await _readRun(o, kept, file, o.fromBlock, kept.fromBlock - 1, "back");
  if (o.toBlock > kept.toBlock)
    await _readRun(o, kept, file, kept.toBlock + 1, o.toBlock, "forward");
  return {
    movesOf: (coins) =>
      movesOf(kept, coins, o.wrappedNativeAddress, o.fromBlock, o.toBlock),
    sendersOf: (hashes) => _sendersOf(o, kept, file, hashes),
    nativePaidOf: (needed) => _nativePaidOf(o, kept, file, needed),
  };
}

/**
 * What the position manager paid in the wrapped native coin in each of
 * some transactions, to each address: what is kept, else read from the
 * chain (`nativePaidIn`, src/bot/wallet-transfers.js) and kept, since what
 * a transaction paid never changes. A transaction that paid none is kept
 * as such, so it is not read again.
 *
 * @param {object} o  `openWalletMoves`' options.
 * @param {object} kept  What is kept.
 * @param {string} file  The file.
 * @param {Array<{txHash: string, block: number}>} needed  The
 *   transactions.
 * @returns {Promise<Map<string, Map<string, bigint>>>}  By the
 *   transaction's hash as named, what was paid to each address,
 *   lower-cased.
 * @throws {Error} When a read fails.
 */
async function _nativePaidOf(o, kept, file, needed) {
  const paid = new Map();
  const unread = [];
  for (const n of needed) {
    const known = _keptPaid(kept.nativePaid[n.txHash.toLowerCase()]);
    if (known === null) unread.push(n);
    else paid.set(n.txHash, known);
  }
  if (unread.length === 0) return paid;
  const read = await nativePaidIn({ ...o, needed: unread });
  for (const [hash, byTo] of read) {
    paid.set(hash, byTo);
    kept.nativePaid[hash.toLowerCase()] = Object.fromEntries(
      [...byTo].map(([to, amount]) => [to, String(amount)]),
    );
  }
  _save(file, kept);
  return paid;
}

/**
 * Who sent each of some transactions: what is kept, else the chain's
 * answer, which is then kept, since a sender never changes.
 *
 * @param {object} o  `openWalletMoves`' options.
 * @param {object} kept  What is kept.
 * @param {string} file  The file.
 * @param {string[]} hashes  The transactions.
 * @returns {Promise<Map<string, string>>}
 * @throws {Error} When a transaction's sender does not come back.
 */
async function _sendersOf(o, kept, file, hashes) {
  const senders = new Map();
  let asked = false;
  for (const hash of hashes) {
    const known = kept.senders[hash.toLowerCase()];
    if (typeof known === "string") {
      senders.set(hash, known);
      continue;
    }
    const tx = await o.provider.getTransaction(hash);
    if (typeof tx?.from !== "string")
      throw new Error(
        `no sender came back for transaction ${hash}, so whether it brought the wallet a deposit is not known`,
      );
    senders.set(hash, tx.from);
    kept.senders[hash.toLowerCase()] = tx.from;
    asked = true;
  }
  if (asked) _save(file, kept);
  return senders;
}

module.exports = { openWalletMoves, walletMovesCachePath };

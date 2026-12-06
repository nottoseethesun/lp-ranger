"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-positions.js
 * @module lp-position-accounting-ledger-positions
 * @description
 * A wallet's managed positions as the LP Position Accounting Ledgers'
 * build takes them (src/bot/lp-position-accounting-ledger-build.js), from
 * what is recorded of each: its own ledger, and what LP Ranger's scans
 * wrote of it. No position's bot state is read on another's behalf, so
 * what one position's ledger records does not hang on whether another has
 * started, been scanned, or rebalanced.
 *
 * The build needs four things of a position:
 *
 * - **its pool**: its two coins, as EIP-55 addresses, the form a ledger's
 *   entries hold, its fee, and the pool's address, which a removal's coins
 *   come from and a mint's go to. Every NFT of a position is in one pool,
 *   so its ledger keeps the pool once (`pool`). A position with no ledger
 *   yet has all of it from its pool's history, which the wallet's event
 *   caches hold and name in full (src/bot/pool-scanner.js): the pair and
 *   fee from the entry's key, and the pool's address, which the scan
 *   keeps with the history (src/bot/event-scanner.js). So every position
 *   is described once its first scan pass has read its pool's history,
 *   before any Lifetime figure, which needs the ledgers, is worked out.
 *   The position whose scan pass it is has all of it from that pass.
 * - **its mints**: each later NFT by the transaction that minted it, from
 *   its pool's history (`newTokenId`, `txHash`), and each compound's
 *   deposit by its transaction, from its records (`compoundHistory`). A
 *   transaction's coins into the pool go into the NFT its record names
 *   (src/bot/lp-position-accounting-ledger-transactions.js).
 * - **how far its pool's history is read** (`lastBlock`): a transaction in
 *   a block the scan has read, with no record, minted nothing.
 * - **the NFT it holds where the build starts**: the last its ledger
 *   names; for a build from the first mint, the first of its pool's
 *   history (`chainFirstTokenId`, the first link of its NFTs), whose mint
 *   is where that build starts, or, for one minted in another wallet and
 *   sent in, the block it arrived.
 *
 * A position none of that is recorded for cannot be described, and the
 * build waits for it: a ledger built without one of the wallet's positions
 * would count its coins as nobody's. That is a position whose history has
 * never been read, as a newly managed one is until its first scan pass,
 * and one whose history holds no first mint, as when its scan could not
 * read it. A build from the first mint also waits for a position with a
 * ledger whose pool's history is not recorded, as after Reload Current
 * Position clears it, since only that history names each NFT's mint.
 *
 * Pure: no files, no chain, no logging. The build hands in what reads the
 * records.
 */

const { getAddress } = require("ethers");
const { parseCompositeKey } = require("../lib/composite-key");
const { _buildChainOrder } = require("./lifetime-hodl");

/** A transaction's hash as the maps here hold it: lower-cased. */
const _lower = (hash) => String(hash).toLowerCase();

/**
 * The last NFT a ledger's entries name, or null when none names one.
 *
 * @param {{entries: object[]}|undefined} ledger  The position's ledger.
 * @returns {string|null}
 */
function _lastNftOf(ledger) {
  const named = (ledger?.entries ?? []).filter(
    (e) => typeof e.tokenId === "string",
  );
  return named.length > 0 ? named[named.length - 1].tokenId : null;
}

/**
 * The block a build from the first mint starts at for a position, from
 * its pool's history, or null when the history names none: the mint of
 * its first NFT. For a first NFT minted in another wallet and sent in, it
 * is the block the NFT arrived (`firstArrivalBlock`,
 * src/bot/event-scanner-mint-lookup.js): the wallet moved none of its
 * coins before it held it, and a build that started at the mint would
 * read the wallet's moves of every block between for nothing. A history
 * that records no arrival gives the mint.
 *
 * @param {object|null} history  The pool's cached history, or null.
 * @param {string} firstNft  The position's first NFT.
 * @returns {number|null}
 */
function _firstMintOf(history, firstNft) {
  const block =
    history?.chainFirstMintBlock ??
    (String(history?.firstMintTokenId) === firstNft
      ? (history.firstArrivalBlock ?? history.firstMintBlockNumber)
      : null);
  return Number.isInteger(block) && block > 0 ? block : null;
}

/**
 * What a pool's history records of a position whose NFT now is `tokenId`:
 * its NFTs' mints by transaction, its first NFT, the block a build from
 * the first mint starts at for it (`_firstMintOf`), and the last block the
 * pool's scan read.
 *
 * @param {object|null} history  The pool's cached history, or null.
 * @param {string} tokenId  The position's NFT now.
 * @returns {{mints: Map<string, string>, firstNft: string,
 *   firstMint: (number|null), scannedTo: number}}
 */
function _fromHistory(history, tokenId) {
  const events = Array.isArray(history?.events) ? history.events : [];
  const mints = new Map();
  for (const e of events)
    if (typeof e?.txHash === "string" && e.newTokenId !== undefined)
      mints.set(_lower(e.txHash), String(e.newTokenId));
  const firstNft = String(
    history?.chainFirstTokenId ?? _buildChainOrder(tokenId, events)[0],
  );
  return {
    mints,
    firstNft,
    firstMint: _firstMintOf(history, firstNft),
    scannedTo: Number.isInteger(history?.lastBlock) ? history.lastBlock : 0,
  };
}

/**
 * Whether a pool's history lists an NFT among the position's.
 *
 * @param {object} history  A pool's cached history.
 * @param {string} tokenId  The NFT.
 * @returns {boolean}
 */
function _lists(history, tokenId) {
  const ids = [history.chainFirstTokenId, history.firstMintTokenId];
  for (const e of Array.isArray(history.events) ? history.events : [])
    ids.push(e?.oldTokenId, e?.newTokenId);
  return ids.some((id) => id !== undefined && String(id) === tokenId);
}

/**
 * A position's pool, its pair, fee and address, or null while nothing
 * records it: from its ledger; for the position whose pass it is, from
 * that pass; else from its pool's history in the wallet's event caches.
 *
 * @param {string} key  The position's key.
 * @param {object} o  `ledgerPositionsOf`'s options.
 * @returns {{address: string, token0: string, token1: string,
 *   fee: number}|null}
 */
function _poolOf(key, o) {
  const ledger = o.ledgers.get(key);
  if (ledger !== undefined) return ledger.pool;
  let pair;
  let address;
  if (key === o.own.key) {
    pair = { token0: o.own.token0, token1: o.own.token1, fee: o.own.fee };
    address = o.own.poolAddress;
  } else {
    const tokenId = parseCompositeKey(key).tokenId;
    const found = o.read
      .walletHistories()
      .find((h) => _lists(h.history, tokenId));
    if (found === undefined) return null;
    pair = { token0: found.token0, token1: found.token1, fee: found.fee };
    address = found.history.poolAddress;
  }
  if (typeof address !== "string" || address === "") return null;
  return { address, ...pair };
}

/**
 * One position as the build takes it, or why it cannot be described yet.
 *
 * @param {string} key  The position's key.
 * @param {object} o  `ledgerPositionsOf`'s options.
 * @returns {{position: object}|{why: string}}
 */
function _describe(key, o) {
  const pool = _poolOf(key, o);
  if (pool === null) return { why: "its history has not been read yet" };
  const tokenId = parseCompositeKey(key).tokenId;
  const pair = { token0: pool.token0, token1: pool.token1, fee: pool.fee };
  const history = o.read.poolHistory(pair);
  /*-
   *  A build from the first mint needs every NFT's mint, and only the
   *  pool's history names them. Reload Current Position clears it until
   *  the position's scan reads it again.
   */
  if (o.full && history === null)
    return { why: "its history has not been read yet" };
  const recorded = _fromHistory(history, tokenId);
  const ledger = o.ledgers.get(key);
  const lastNft = _lastNftOf(ledger);
  const startsAt =
    ledger?.entries?.length > 0
      ? Math.min(ledger.entries[0].block, recorded.firstMint ?? Infinity)
      : recorded.firstMint;
  if (o.full && startsAt === null)
    return { why: "its history holds no first mint" };
  const mints = new Map(recorded.mints);
  for (const [hash, nft] of o.read.compounds(key)) mints.set(hash, nft);
  const coins = [getAddress(pool.token0), getAddress(pool.token1)];
  return {
    position: {
      key,
      coins,
      pool: pool.address,
      ledgerPool: {
        address: getAddress(pool.address),
        token0: coins[0],
        token1: coins[1],
        fee: Number(pool.fee),
      },
      nft: o.full || lastNft === null ? recorded.firstNft : lastNft,
      mints,
      scannedTo: recorded.scannedTo,
      startsAt,
    },
  };
}

/**
 * A wallet's managed positions as the build takes them, and those it
 * must wait for.
 *
 * @param {object} o
 * @param {string[]} o.keys  The managed positions' keys.
 * @param {Map<string, object>} o.ledgers  The wallet's ledgers, by key.
 * @param {{key: string, token0: string, token1: string, fee: number,
 *   poolAddress: string}} o.own  The position whose scan pass this is.
 * @param {boolean} o.full  Whether the build is from the first mint.
 * @param {object} o.read  What reads the records:
 *   `poolHistory({token0, token1, fee})`, a pool's cached history or null;
 *   `walletHistories()`, every cached history of the wallet with its
 *   pair, each holding its pool's address; `compounds(key)`, a position's compounds'
 *   deposits, the NFT each went into by its transaction's hash,
 *   lower-cased.
 * @returns {{positions: object[], unknown: Array<{key: string,
 *   why: string}>}}  Each position's `key`, `coins`, `pool` (its
 *   address), `ledgerPool` (as its ledger keeps it), `nft` (held where the
 *   build starts), `mints` (the NFT by transaction), `scannedTo` and
 *   `startsAt` (where a build from the first mint starts for it).
 */
function ledgerPositionsOf(o) {
  const positions = [];
  const unknown = [];
  for (const key of o.keys) {
    const d = _describe(key, o);
    if (d.position !== undefined) positions.push(d.position);
    else unknown.push({ key, why: d.why });
  }
  return { positions, unknown };
}

module.exports = { ledgerPositionsOf };

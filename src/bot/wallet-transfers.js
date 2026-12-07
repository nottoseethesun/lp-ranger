"use strict";

/**
 * @file src/bot/wallet-transfers.js
 * @module wallet-transfers
 * @description
 * Every move into and out of a wallet within a range of blocks, of every
 * coin and every NFT, managed or not (`readWalletLogs`), and the moves of
 * a set of coins grouped by transaction, in the order the blockchain made
 * them (`movesOf`): what the LP Position Accounting Ledgers are built
 * from (src/bot/lp-position-accounting-ledger-build.js), through the
 * wallet's moves kept in the scan cache (src/bot/wallet-moves-cache.js).
 *
 * A move is a `Transfer` event to or from the wallet, with the address
 * the coins came from or went to. One query for each direction asks for
 * the wallet alone, with no contract address, so it answers every coin
 * and every NFT at once: three requests for a stretch of blocks, whatever
 * the number of coins. An ERC-20 coin's `Transfer` has three topics and
 * its amount in its data; an NFT's (ERC-721) has its id as a fourth topic.
 * A log of neither shape, or with data that is no amount, as a token sent
 * unasked can emit, is left out rather than fail the read.
 *
 * The chain's native coin is held wrapped, and its wrapped form records a
 * wrap and an unwrap with events of their own, read in one query: a wrap
 * (`Deposit`) brings wrapped coins in, an unwrap (`Withdrawal`) takes them
 * out, and neither has another address. A wrapped coin that also emits a
 * `Transfer` for them, from or to the zero address, as some do and
 * Ethereum's WETH9 and PulseChain's WPLS do not, would count each twice;
 * so in a transaction with a wrap or an unwrap, the wrapped coin's
 * transfers from or to the zero address are left out.
 *
 * Every read is chunked to the endpoints' block-range cap
 * (src/bot/get-logs-chunked.js), and a failed read fails the whole
 * answer: transfers missing from a refused query would be read as coins
 * that never moved.
 *
 * Two more reads serve the ledgers: which NFT the position manager minted
 * to the wallet in a block (`nftsMintedIn`), for a transaction into a
 * managed position's pool that no record names yet; and what the position
 * manager paid in the wrapped native coin in a transaction (`nativePaidIn`),
 * for a mint whose pool's wrapped native coin the wallet sent none of,
 * since it may have paid that side in the native coin itself.
 */

const { scanChunked } = require("./get-logs-chunked");

/** The zero address, as a move names an address. */
const _ZERO = "0x0000000000000000000000000000000000000000";

/** The events read, by their signatures. */
const _TRANSFER = "Transfer(address,address,uint256)";
const _WRAP = "Deposit(address,uint256)";
const _UNWRAP = "Withdrawal(address,uint256)";

/**
 * A log's place in its block: its transaction's index and its own. An
 * endpoint that names neither leaves both at 0, the order they came in.
 *
 * @param {{transactionIndex?: number, index?: number}} l  A log.
 * @returns {{txIndex: number, logIndex: number}}
 */
function _placeOf(l) {
  return { txIndex: l.transactionIndex ?? 0, logIndex: l.index ?? 0 };
}

/**
 * An address as a move names it, from the 32-byte topic of a `Transfer`.
 *
 * @param {string} topic  The topic.
 * @returns {string}  The address, lower-cased.
 */
function _address(topic) {
  return `0x${topic.slice(-40)}`.toLowerCase();
}

/**
 * The amount a log's data holds, or null when it holds none.
 *
 * @param {*} data  The log's data.
 * @returns {bigint|null}
 */
function _amountOf(data) {
  return typeof data === "string" && /^0x[0-9a-fA-F]+$/.test(data)
    ? BigInt(data)
    : null;
}

/**
 * Sort moves by their place in the chain: block, transaction, log.
 *
 * @param {object[]} list  Moves, each with `block`, `txIndex`, `logIndex`.
 * @returns {object[]}  The same list, sorted.
 */
function sortByPlace(list) {
  return list.sort(
    (a, b) =>
      a.block - b.block || a.txIndex - b.txIndex || a.logIndex - b.logIndex,
  );
}

/**
 * Sort one direction's `Transfer` logs into coins' moves and NFTs' moves.
 *
 * @param {object[]} logs  The logs.
 * @param {"in"|"out"} dir  Into the wallet, or out of it.
 * @param {{transfers: object[], nfts: object[]}} out  Where they go.
 */
function _addTransferLogs(logs, dir, out) {
  for (const l of logs) {
    const base = {
      txHash: l.transactionHash,
      block: l.blockNumber,
      ..._placeOf(l),
      dir,
      other: _address(dir === "in" ? l.topics[1] : l.topics[2]),
    };
    if (l.topics.length === 4) {
      out.nfts.push({
        ...base,
        contract: l.address.toLowerCase(),
        tokenId: String(BigInt(l.topics[3])),
      });
      continue;
    }
    const amount = l.topics.length === 3 ? _amountOf(l.data) : null;
    if (amount !== null)
      out.transfers.push({ ...base, coin: l.address.toLowerCase(), amount });
  }
}

/**
 * Every move into and out of the wallet within a block range: each coin's
 * transfers and each NFT's, of any contract, and the wrapped native
 * coin's wraps and unwraps.
 *
 * @param {object} o
 * @param {object} o.provider  ethers provider with `getLogs`.
 * @param {object} o.ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string} o.wallet  The wallet.
 * @param {number} o.fromBlock  First block read.
 * @param {number} o.toBlock  Last block read.
 * @param {string} [o.wrappedNativeAddress]  The wrapped native coin, read
 *   for its wraps and unwraps; none given, none read.
 * @param {string} [o.label]  Names the reader in the scan's progress
 *   lines.
 * @param {number} [o.chunkSize]  Blocks per query; the endpoints' cap
 *   unless a test names another.
 * @returns {Promise<{transfers: object[], nfts: object[], wraps: object[]}>}
 *   Each with its transaction, block and place in the block, and its
 *   direction. A coin's transfer names its coin (`coin`), the address the
 *   coins came from or went to (`other`) and its amount; an NFT's names its
 *   contract, the other address and its id; a wrap or unwrap its amount.
 *   Addresses lower-cased, each list in chain order.
 */
async function readWalletLogs(o) {
  const out = { transfers: [], nfts: [], wraps: [] };
  if (o.fromBlock > o.toBlock) return out;
  const padded = o.ethersLib.zeroPadValue(o.wallet, 32);
  const transfer = o.ethersLib.id(_TRANSFER);
  const wrap = o.ethersLib.id(_WRAP);
  const label = o.label || "ledgers";
  const scan = (what, filter) =>
    scanChunked({
      provider: o.provider,
      fromBlock: o.fromBlock,
      toBlock: o.toBlock,
      chunkSize: o.chunkSize,
      label: `${label} ${what}`,
      query: (from, to) =>
        o.provider.getLogs({ ...filter, fromBlock: from, toBlock: to }),
    });
  const wrapped =
    typeof o.wrappedNativeAddress === "string" && o.wrappedNativeAddress !== ""
      ? o.wrappedNativeAddress
      : null;
  const [inLogs, outLogs, wrapLogs] = await Promise.all([
    scan("transfers-in", { topics: [transfer, null, padded] }),
    scan("transfers-out", { topics: [transfer, padded, null] }),
    wrapped === null
      ? []
      : scan("wraps and unwraps", {
          address: wrapped,
          topics: [[wrap, o.ethersLib.id(_UNWRAP)], padded],
        }),
  ]);
  _addTransferLogs(inLogs, "in", out);
  _addTransferLogs(outLogs, "out", out);
  for (const l of wrapLogs) {
    const amount = _amountOf(l.data);
    if (amount === null) continue;
    out.wraps.push({
      txHash: l.transactionHash,
      block: l.blockNumber,
      ..._placeOf(l),
      dir: l.topics[0].toLowerCase() === wrap.toLowerCase() ? "in" : "out",
      amount,
    });
  }
  sortByPlace(out.transfers);
  sortByPlace(out.nfts);
  sortByPlace(out.wraps);
  return out;
}

/**
 * The transaction a move belongs to, made the first time one of its
 * moves is met.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {{txHash: string, block: number, txIndex: number}} m  A move.
 * @returns {{txHash: string, block: number, txIndex: number,
 *   moves: object[]}}
 */
function _txOf(byTx, m) {
  if (!byTx.has(m.txHash))
    byTx.set(m.txHash, {
      txHash: m.txHash,
      block: m.block,
      txIndex: m.txIndex,
      moves: [],
    });
  return byTx.get(m.txHash);
}

/**
 * The wraps or unwraps of each transaction, summed when one transaction
 * makes more than one, each at the place of its first.
 *
 * @param {object[]} wraps  Wraps or unwraps, in chain order.
 * @returns {Map<string, {wad: bigint, block: number, txIndex: number,
 *   logIndex: number}>}  By the transaction's hash.
 */
function _sumByTx(wraps) {
  const m = new Map();
  for (const w of wraps) {
    const held = m.get(w.txHash);
    if (held !== undefined) held.wad += w.amount;
    else
      m.set(w.txHash, {
        wad: w.amount,
        block: w.block,
        txIndex: w.txIndex,
        logIndex: w.logIndex,
      });
  }
  return m;
}

/**
 * Add the wrapped native coin's wraps or unwraps to their transactions,
 * each in place of that coin's transfers from or to the zero address in
 * the same transaction.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {string} coin  The wrapped native coin.
 * @param {Map<string, object>} wraps  From `_sumByTx`.
 * @param {"in"|"out"} dir  In for wraps, out for unwraps.
 */
function _addWraps(byTx, coin, wraps, dir) {
  for (const [txHash, w] of wraps) {
    const tx = _txOf(byTx, { txHash, block: w.block, txIndex: w.txIndex });
    tx.moves = tx.moves.filter(
      (m) => !(m.coin === coin && m.dir === dir && m.other === _ZERO),
    );
    tx.moves.push({
      coin,
      dir,
      amount: w.wad,
      other: null,
      wrap: true,
      logIndex: w.logIndex,
    });
  }
}

/**
 * The wallet's moves of a set of coins within a block range, one entry
 * for each transaction, in chain order, from the moves `readWalletLogs`
 * gives (or the scan cache keeps).
 *
 * @param {{transfers: object[], wraps: object[]}} read  The wallet's moves.
 * @param {string[]} coins  The coins' contracts, each once.
 * @param {string} [wrappedNativeAddress]  The wrapped native coin, whose
 *   wraps and unwraps count when it is one of the coins.
 * @param {number} fromBlock  First block.
 * @param {number} toBlock  Last block.
 * @returns {Array<{txHash: string, block: number, txIndex: number,
 *   moves: Array<{coin: string, dir: "in"|"out", amount: bigint,
 *   other: (string|null), wrap: boolean, logIndex: number}>}>}  Each
 *   move names its coin as `coins` gave it, and the address the coins
 *   came from or went to, lower-cased; null for a wrap or an unwrap.
 */
function movesOf(read, coins, wrappedNativeAddress, fromBlock, toBlock) {
  const named = new Map(coins.map((c) => [c.toLowerCase(), c]));
  const within = (m) => m.block >= fromBlock && m.block <= toBlock;
  const byTx = new Map();
  for (const t of read.transfers) {
    const coin = named.get(t.coin);
    if (coin === undefined || !within(t)) continue;
    _txOf(byTx, t).moves.push({
      coin,
      dir: t.dir,
      amount: t.amount,
      other: t.other,
      wrap: false,
      logIndex: t.logIndex,
    });
  }
  const wrapped =
    typeof wrappedNativeAddress === "string"
      ? named.get(wrappedNativeAddress.toLowerCase())
      : undefined;
  if (wrapped !== undefined) {
    const of = (dir) =>
      _sumByTx(read.wraps.filter((w) => w.dir === dir && within(w)));
    _addWraps(byTx, wrapped, of("in"), "in");
    _addWraps(byTx, wrapped, of("out"), "out");
  }
  const txs = [...byTx.values()];
  for (const tx of txs) tx.moves.sort((a, b) => a.logIndex - b.logIndex);
  return txs.sort((a, b) => a.block - b.block || a.txIndex - b.txIndex);
}

/**
 * The wallet's moves of a set of coins within a block range, read from
 * the chain: `readWalletLogs`, then `movesOf`.
 *
 * @param {object} o  As `readWalletLogs` takes it, with `coins`, the
 *   coins' contracts, each once.
 * @returns {Promise<object[]>}  As `movesOf` gives them.
 */
async function walletMovesInWindow(o) {
  const read = await readWalletLogs(o);
  return movesOf(read, o.coins, o.wrappedNativeAddress, o.fromBlock, o.toBlock);
}

/**
 * The NFT the position manager minted to the wallet in each of some
 * transactions: its `Transfer` from the zero address to the wallet. One
 * read of the position manager's logs for each block, asked only for a
 * transaction whose coins went into a managed position's pool with no
 * record of the NFT they went into, in a block that pool's history scan
 * has not read yet (`nftReadsNeeded`,
 * src/bot/lp-position-accounting-ledger-transactions.js).
 *
 * @param {object} o
 * @param {object} o.provider  ethers provider with `getLogs`.
 * @param {object} o.ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string} o.wallet  The wallet.
 * @param {string} o.positionManager  The position manager's address.
 * @param {Array<{txHash: string, block: number}>} o.needed  The
 *   transactions.
 * @returns {Promise<Map<string, (string|null)>>}  The NFT's id by the
 *   transaction's hash, or null for a transaction that minted none.
 * @throws {Error} When a read fails, or a transaction minted more than
 *   one NFT to the wallet, so which one its coins went into is not known.
 */
async function nftsMintedIn(o) {
  const topics = [
    o.ethersLib.id(_TRANSFER),
    o.ethersLib.zeroPadValue(_ZERO, 32),
    o.ethersLib.zeroPadValue(o.wallet, 32),
  ];
  const minted = new Map();
  for (const block of new Set(o.needed.map((n) => n.block))) {
    const logs = await o.provider.getLogs({
      address: o.positionManager,
      fromBlock: block,
      toBlock: block,
      topics,
    });
    for (const l of logs) {
      const hash = l.transactionHash.toLowerCase();
      minted.set(hash, [
        ...(minted.get(hash) ?? []),
        String(BigInt(l.topics[3])),
      ]);
    }
  }
  const out = new Map();
  for (const { txHash } of o.needed) {
    const ids = minted.get(txHash.toLowerCase()) ?? [];
    if (ids.length > 1)
      throw new Error(
        `transaction ${txHash} minted ${ids.length} NFTs to the wallet, so which one its coins went into is not known`,
      );
    out.set(txHash, ids.length === 1 ? ids[0] : null);
  }
  return out;
}

/**
 * What the position manager paid in the chain's wrapped native coin in
 * each of some transactions, to each address. A mint made by hand can pay
 * the pool's wrapped native coin in the native coin itself, as the 9mm web
 * app does: the transaction carries the native coin, and the position
 * manager wraps it and pays the pool, so the wrapped coin's `Transfer`
 * comes from the position manager, and no move of the wallet's records it
 * (`nativePaidNeeded`,
 * src/bot/lp-position-accounting-ledger-transactions.js). What it hands
 * back unused leaves no event and is not counted. One read for each block
 * named: the wrapped coin's `Transfer` events from the position manager.
 *
 * @param {object} o
 * @param {object} o.provider  ethers provider with `getLogs`.
 * @param {object} o.ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string} o.positionManager  The position manager's address.
 * @param {string} o.wrappedNativeAddress  The chain's wrapped native coin.
 * @param {Array<{txHash: string, block: number}>} o.needed  The
 *   transactions.
 * @returns {Promise<Map<string, Map<string, bigint>>>}  By the
 *   transaction's hash as named, what was paid to each address,
 *   lower-cased; empty for a transaction that paid none.
 * @throws {Error} When a read fails.
 */
async function nativePaidIn(o) {
  const topics = [
    o.ethersLib.id(_TRANSFER),
    o.ethersLib.zeroPadValue(o.positionManager, 32),
  ];
  const paid = new Map();
  for (const block of new Set(o.needed.map((n) => n.block))) {
    const logs = await o.provider.getLogs({
      address: o.wrappedNativeAddress,
      fromBlock: block,
      toBlock: block,
      topics,
    });
    for (const l of logs) {
      const amount = _amountOf(l.data);
      if (amount === null || l.topics.length !== 3) continue;
      const hash = l.transactionHash.toLowerCase();
      const to = _address(l.topics[2]);
      const byTo = paid.get(hash) ?? new Map();
      byTo.set(to, (byTo.get(to) ?? 0n) + amount);
      paid.set(hash, byTo);
    }
  }
  const out = new Map();
  for (const { txHash } of o.needed)
    out.set(txHash, paid.get(txHash.toLowerCase()) ?? new Map());
  return out;
}

module.exports = {
  readWalletLogs,
  movesOf,
  sortByPlace,
  walletMovesInWindow,
  nftsMintedIn,
  nativePaidIn,
};

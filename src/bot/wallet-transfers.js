"use strict";

/**
 * @file src/bot/wallet-transfers.js
 * @module wallet-transfers
 * @description
 * Every move of a set of coins into and out of a wallet within a range of
 * blocks, grouped by transaction, in the order the blockchain made them:
 * what the LP Position Accounting Ledgers are built from
 * (src/bot/lp-position-accounting-ledger-build.js), in the Lifetime
 * scan's one read of the wallet's coin moves.
 *
 * A move is a coin's `Transfer` event to or from the wallet
 * (`scanTransfers`), with the address the coins came from or went to. The
 * chain's native coin is held wrapped, and its wrapped form records a
 * wrap and an unwrap with events of their own (`scanWraps`): a wrap
 * brings wrapped coins in, an unwrap takes them out, and neither has
 * another address. A wrapped coin that also emits a `Transfer` for them,
 * from or to the zero address, as some do and Ethereum's WETH9 and
 * PulseChain's WPLS do not, would count each twice; so in a transaction
 * with a wrap or an unwrap, the wrapped coin's transfers from or to the
 * zero address are left out.
 *
 * Every read is chunked to the endpoints' block-range cap
 * (src/bot/get-logs-chunked.js), and a failed read fails the whole
 * answer: transfers missing from a refused query would be read as coins
 * that never moved.
 *
 * One more read serves the ledgers: which NFT the position manager minted
 * to the wallet in a block (`nftsMintedIn`), for a transaction into a
 * managed position's pool that no record names yet.
 */

const { scanChunked } = require("./get-logs-chunked");

/** The zero address, as a move names an address. */
const _ZERO = "0x0000000000000000000000000000000000000000";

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
 * The wallet's transfers of one coin within a block range, in both
 * directions, each with its transaction and block, and its place in the
 * block: the transaction's index and the log's. A transfer in names the
 * address the coins came from (`from`), a transfer out the one they went
 * to (`to`), each as its 32-byte topic.
 *
 * @param {object} provider  ethers provider with `getLogs`.
 * @param {object} ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string} tokenAddr  The coin's contract.
 * @param {string} wallet  The wallet.
 * @param {number} fromBlock  First block read.
 * @param {number} toBlock  Last block read.
 * @param {string} label  Names the reader in the scan's progress lines.
 * @returns {Promise<Array<{txHash: string, block: number, amount: bigint,
 *   dir: "in"|"out", from?: string, to?: string, txIndex: number,
 *   logIndex: number}>>}
 */
async function scanTransfers(
  provider,
  ethersLib,
  tokenAddr,
  wallet,
  fromBlock,
  toBlock,
  label,
) {
  if (fromBlock > toBlock) return [];
  const padded = ethersLib.zeroPadValue(wallet, 32);
  const topic0 = ethersLib.id("Transfer(address,address,uint256)");
  /*-
   *  Both directions of every coin run at once, and more than one
   *  position scans at a time, so each progress line names its coin.
   */
  const [inLogs, outLogs] = await Promise.all([
    scanChunked({
      provider,
      fromBlock,
      toBlock,
      label: `${label} transfers-in for Token i.d. ${tokenAddr}`,
      query: (from, to) =>
        provider.getLogs({
          address: tokenAddr,
          fromBlock: from,
          toBlock: to,
          topics: [topic0, null, padded],
        }),
    }),
    scanChunked({
      provider,
      fromBlock,
      toBlock,
      label: `${label} transfers-out for Token i.d. ${tokenAddr}`,
      query: (from, to) =>
        provider.getLogs({
          address: tokenAddr,
          fromBlock: from,
          toBlock: to,
          topics: [topic0, padded, null],
        }),
    }),
  ]);
  const out = [];
  for (const l of inLogs)
    out.push({
      txHash: l.transactionHash,
      block: l.blockNumber,
      amount: BigInt(l.data),
      dir: "in",
      from: l.topics[1],
      ..._placeOf(l),
    });
  for (const l of outLogs)
    out.push({
      txHash: l.transactionHash,
      block: l.blockNumber,
      amount: BigInt(l.data),
      dir: "out",
      to: l.topics[2],
      ..._placeOf(l),
    });
  return out;
}

/*-
 *  Wraps of the chain's native coin.
 *
 *  An LP holds the wrapped form of the native coin (WPLS on PulseChain,
 *  as WETH is on Ethereum), never the native coin itself. So when the
 *  owner wraps native coins in the wallet, the wrapped coins that result
 *  are a deposit, and only one address per chain needs this treatment:
 *  `nativeWrappedToken` in chains.json.
 *
 *  The wrap is read from the wrapped coin's `Deposit(dst, wad)` event,
 *  not from a `Transfer`: PulseChain's WPLS, like Ethereum's WETH9,
 *  emits only the `Deposit` event when it wraps, and no `Transfer`. And
 *  a wrap bundled into a swap or a rebalance multicall would look, as a
 *  transfer, like coins coming back from the position. The event gives
 *  the exact amount wrapped, so a wrap that paid its gas from the
 *  wrapped side needs no tolerance either.
 */

/**
 * The wallet's wraps of the native coin within a block range, by
 * transaction: what each wrapped, summed when one transaction wraps more
 * than once, its block and its place in it. Asked for the `Withdrawal`
 * event instead, it answers the wallet's unwraps the same way.
 *
 * @param {object} provider  ethers provider with `getLogs`.
 * @param {object} ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string} wrappedAddr  The wrapped native coin's contract.
 * @param {string} wallet  The wallet.
 * @param {number} fromBlock  First block read.
 * @param {number} toBlock  Last block read.
 * @param {string} label  Names the reader in the scan's progress lines.
 * @param {"Deposit"|"Withdrawal"} [event]  The wrapped coin's event: a
 *   wrap's, or an unwrap's.
 * @returns {Promise<Map<string, {wad: bigint, block: number,
 *   txIndex: number, logIndex: number}>>}
 */
async function scanWraps(
  provider,
  ethersLib,
  wrappedAddr,
  wallet,
  fromBlock,
  toBlock,
  label,
  event = "Deposit",
) {
  if (fromBlock > toBlock) return new Map();
  const padded = ethersLib.zeroPadValue(wallet, 32);
  const topic0 = ethersLib.id(`${event}(address,uint256)`);
  const what = event === "Deposit" ? "wrap-deposits" : "unwraps";
  const logs = await scanChunked({
    provider,
    fromBlock,
    toBlock,
    label: `${label} ${what} for Token i.d. ${wrappedAddr}`,
    query: (from, to) =>
      provider.getLogs({
        address: wrappedAddr,
        fromBlock: from,
        toBlock: to,
        topics: [topic0, padded],
      }),
  });
  const m = new Map();
  for (const l of logs) {
    const held = m.get(l.transactionHash);
    const wad = BigInt(l.data) + (held ? held.wad : 0n);
    m.set(l.transactionHash, {
      wad,
      block: l.blockNumber,
      ...(held
        ? { txIndex: held.txIndex, logIndex: held.logIndex }
        : _placeOf(l)),
    });
  }
  return m;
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
 * Add one coin's transfers to their transactions.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {string} coin  The coin.
 * @param {object[]} transfers  From `scanTransfers`.
 */
function _addTransfers(byTx, coin, transfers) {
  for (const t of transfers)
    _txOf(byTx, t).moves.push({
      coin,
      dir: t.dir,
      amount: t.amount,
      other: _address(t.dir === "in" ? t.from : t.to),
      wrap: false,
      logIndex: t.logIndex,
    });
}

/**
 * Add the wrapped native coin's wraps or unwraps to their transactions,
 * each in place of that coin's transfers from or to the zero address in
 * the same transaction.
 *
 * @param {Map<string, object>} byTx  The transactions so far, by hash.
 * @param {string} coin  The wrapped native coin.
 * @param {Map<string, object>} wraps  From `scanWraps`.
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
 * for each transaction, in chain order.
 *
 * @param {object} o
 * @param {object} o.provider  ethers provider with `getLogs`.
 * @param {object} o.ethersLib  ethers, for `id` and `zeroPadValue`.
 * @param {string[]} o.coins  The coins' contracts, each once.
 * @param {string} o.wallet  The wallet.
 * @param {number} o.fromBlock  First block read.
 * @param {number} o.toBlock  Last block read.
 * @param {string} [o.wrappedNativeAddress]  The wrapped native coin, read
 *   for its wraps and unwraps when it is one of the coins.
 * @param {string} [o.label]  Names the reader in the scan's progress
 *   lines.
 * @returns {Promise<Array<{txHash: string, block: number, txIndex: number,
 *   moves: Array<{coin: string, dir: "in"|"out", amount: bigint,
 *   other: (string|null), wrap: boolean, logIndex: number}>}>>}  Each
 *   move names its coin as `o.coins` gave it, and the address the coins
 *   came from or went to, lower-cased; null for a wrap or an unwrap.
 */
async function walletMovesInWindow(o) {
  const label = o.label || "ledgers";
  const read = (coin) =>
    scanTransfers(
      o.provider,
      o.ethersLib,
      coin,
      o.wallet,
      o.fromBlock,
      o.toBlock,
      label,
    );
  const transfers = await Promise.all(o.coins.map(read));
  const byTx = new Map();
  o.coins.forEach((coin, i) => _addTransfers(byTx, coin, transfers[i]));
  const wrapped = o.coins.find(
    (coin) =>
      typeof o.wrappedNativeAddress === "string" &&
      coin.toLowerCase() === o.wrappedNativeAddress.toLowerCase(),
  );
  if (wrapped !== undefined) {
    const readWraps = (event) =>
      scanWraps(
        o.provider,
        o.ethersLib,
        wrapped,
        o.wallet,
        o.fromBlock,
        o.toBlock,
        label,
        event,
      );
    const [wraps, unwraps] = await Promise.all([
      readWraps("Deposit"),
      readWraps("Withdrawal"),
    ]);
    _addWraps(byTx, wrapped, wraps, "in");
    _addWraps(byTx, wrapped, unwraps, "out");
  }
  const txs = [...byTx.values()];
  for (const tx of txs) tx.moves.sort((a, b) => a.logIndex - b.logIndex);
  return txs.sort((a, b) => a.block - b.block || a.txIndex - b.txIndex);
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
    o.ethersLib.id("Transfer(address,address,uint256)"),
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

module.exports = { walletMovesInWindow, nftsMintedIn };

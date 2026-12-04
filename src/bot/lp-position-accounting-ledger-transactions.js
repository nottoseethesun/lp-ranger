"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-transactions.js
 * @module lp-position-accounting-ledger-transactions
 * @description
 * What each of the wallet's transactions was, as the LP Position
 * Accounting Ledgers' rules take it
 * (src/bot/lp-position-accounting-ledger-rules.js), told from the coins it
 * moved (src/bot/wallet-transfers.js).
 *
 * A transaction names no position and says nothing of its purpose. Its
 * shape does, and the address its coins came from or went to:
 *
 * - **A swap** takes one coin out of the wallet and brings another in,
 *   and moves no third. What each coin moved in all is counted, so a
 *   part of the coin sold that the swap sends back does not hide it.
 * - **Coins out of a position** come into the wallet from that
 *   position's pool: its liquidity removed, or its fees collected. The
 *   position manager pays out for some transactions made by hand; its
 *   coins are a position's when one managed position alone holds every
 *   coin it sent.
 * - **Coins into a position** go from the wallet to that position's
 *   pool: a mint, or a compound's deposit.
 * - **A deposit** is one coin that comes in from anywhere else, in a
 *   transaction that takes nothing out and that someone other than the
 *   wallet sent: the rule the deposit count holds to
 *   (src/bot/wallet-deposits.js). A wrap of the chain's native coin is a
 *   deposit too, of the wrapped coin, though the wallet sends it.
 * - **Anything else** that comes in arrived by hand, and anything else
 *   that goes out left by hand; an unwrap is coins that left.
 *
 * A swap is told first: the pool a position's own swap goes through
 * pays the wallet and is paid by it, as a removal and a mint are.
 *
 * The NFT a removal or a mint names is the one its position had at that
 * block. Whether a transaction was sent by the wallet is the one thing
 * its moves do not say; `sendersNeeded` names the transactions it
 * decides, and the caller reads those.
 *
 * Pure: no files, no chain, no logging.
 */

/** An address as a move names one: lower-cased. */
const _lower = (address) => String(address).toLowerCase();

/**
 * What a set of moves moved of each coin, in the order the coins first
 * appear.
 *
 * @param {Array<{coin: string, amount: bigint}>} moves
 * @returns {Array<{coin: string, amount: bigint}>}
 */
function _sums(moves) {
  const byCoin = new Map();
  for (const m of moves)
    byCoin.set(m.coin, (byCoin.get(m.coin) ?? 0n) + m.amount);
  return [...byCoin].map(([coin, amount]) => ({ coin, amount }));
}

/**
 * The NFT a position had at a block: the last one minted by then, or its
 * first when the block is before them all.
 *
 * @param {{nfts: Array<{tokenId: string, fromBlock: number}>}} pos  The
 *   position, its NFTs oldest first.
 * @param {number} block  The block.
 * @returns {string}
 */
function _nftAt(pos, block) {
  let tokenId = pos.nfts[0].tokenId;
  for (const nft of pos.nfts) if (nft.fromBlock <= block) tokenId = nft.tokenId;
  return String(tokenId);
}

/**
 * A swap, when the moves are one: they move two coins and no third, one
 * out of the wallet in all and the other in. Null for anything else. A
 * third coin, even one that comes in and goes out alike, is no part of a
 * swap: one position's removal and another's mint in one transaction
 * move a shared coin so.
 *
 * @param {object[]} moves  A transaction's moves, its wraps left out.
 * @returns {{sold: {coin: string, amount: bigint},
 *   bought: {coin: string, amount: bigint}}|null}
 */
function _swapOf(moves) {
  const net = new Map();
  for (const m of moves) {
    const by = m.dir === "in" ? m.amount : -m.amount;
    net.set(m.coin, (net.get(m.coin) ?? 0n) + by);
  }
  if (net.size !== 2) return null;
  const sold = [...net].filter(([, amount]) => amount < 0n);
  const bought = [...net].filter(([, amount]) => amount > 0n);
  if (sold.length !== 1 || bought.length !== 1) return null;
  return {
    sold: { coin: sold[0][0], amount: -sold[0][1] },
    bought: { coin: bought[0][0], amount: bought[0][1] },
  };
}

/**
 * The one managed position that holds every one of some coins, or null
 * when none does or more than one do.
 *
 * @param {string[]} coins  The coins.
 * @param {object[]} positions  The managed positions.
 * @returns {object|null}
 */
function _onlyHolderOf(coins, positions) {
  if (coins.length === 0) return null;
  const wanted = coins.map(_lower);
  const holders = positions.filter((p) =>
    wanted.every((coin) => p.coins.some((own) => _lower(own) === coin)),
  );
  return holders.length === 1 ? holders[0] : null;
}

/**
 * A transaction's moves, sorted: those that are a position's, by
 * position, and the rest.
 *
 * @param {object[]} moves  A transaction's moves, its wraps left out.
 * @param {object} ctx  From `_context`.
 * @returns {{own: Map<object, {ins: object[], outs: object[]}>,
 *   rest: object[]}}
 */
function _sorted(moves, ctx) {
  const fromManager = moves.filter(
    (m) => m.dir === "in" && m.other === ctx.manager,
  );
  const managersPosition = _onlyHolderOf(
    fromManager.map((m) => m.coin),
    ctx.positions,
  );
  const own = new Map();
  const rest = [];
  for (const m of moves) {
    const pos =
      ctx.byPool.get(m.other) ??
      (fromManager.includes(m) ? managersPosition : null);
    if (pos === null || pos === undefined) {
      rest.push(m);
      continue;
    }
    if (!own.has(pos)) own.set(pos, { ins: [], outs: [] });
    own.get(pos)[m.dir === "in" ? "ins" : "outs"].push(m);
  }
  return { own, rest };
}

/**
 * Whether a transaction's coins that came in from elsewhere are a
 * deposit if someone other than the wallet sent it: one coin, and
 * nothing out, with no position's coins moved.
 *
 * @param {object[]} moves  A transaction's moves, its wraps left out.
 * @param {object} ctx  From `_context`.
 * @returns {boolean}
 */
function _mayBeDeposit(moves, ctx) {
  if (moves.length === 0 || moves.some((m) => m.dir === "out")) return false;
  if (_swapOf(moves) !== null) return false;
  const { own, rest } = _sorted(moves, ctx);
  return own.size === 0 && _sums(rest).length === 1;
}

/**
 * What a transaction's moves were, its wraps left out: a swap, or each
 * position's removal and mint, then what came in from elsewhere and what
 * went out elsewhere.
 *
 * @param {object} tx  The transaction.
 * @param {object[]} moves  Its moves, its wraps left out.
 * @param {object} ctx  From `_context`.
 * @returns {object[]}  Each without its block and hash yet.
 */
function _kindsOf(tx, moves, ctx) {
  const swap = _swapOf(moves);
  if (swap !== null) return [{ kind: "swap", ...swap }];
  const { own, rest } = _sorted(moves, ctx);
  const out = [];
  for (const [pos, g] of own) {
    const tokenId = _nftAt(pos, tx.block);
    if (g.ins.length > 0)
      out.push({ kind: "fromPosition", tokenId, coins: _sums(g.ins) });
    if (g.outs.length > 0)
      out.push({ kind: "intoPosition", tokenId, coins: _sums(g.outs) });
  }
  const deposit = _mayBeDeposit(moves, ctx) && ctx.sentByAnother(tx.txHash);
  for (const c of _sums(rest.filter((m) => m.dir === "in")))
    out.push(deposit ? ctx.depositOf(tx, c) : { kind: "arrived", ...c });
  for (const c of _sums(rest.filter((m) => m.dir === "out")))
    out.push({ kind: "left", ...c });
  return out;
}

/**
 * What the transactions are told with: the managed positions by their
 * pools, the position manager, and what the caller read of the senders
 * and of the deposits' dollar values.
 *
 * @param {object} o  `ledgerTransactions`' options.
 * @returns {object}
 */
function _context(o) {
  const positions = o.positions.filter((p) => typeof p.pool === "string");
  const wallet = _lower(o.wallet);
  return {
    positions,
    byPool: new Map(positions.map((p) => [_lower(p.pool), p])),
    manager: _lower(o.positionManager),
    sentByAnother(txHash) {
      const sender = o.senders?.get(txHash);
      if (typeof sender !== "string")
        throw new Error(
          `the sender of transaction ${txHash} was not read, so whether it brought the wallet a deposit is not known`,
        );
      return _lower(sender) !== wallet;
    },
    depositOf: (tx, c) => ({
      kind: "deposit",
      ...c,
      usd: o.depositUsd?.get(_lower(tx.txHash)) ?? null,
    }),
  };
}

/**
 * The transactions whose sender decides what they were: those that
 * brought one coin in from elsewhere and took nothing out. One the
 * wallet sent itself is no deposit.
 *
 * @param {object} o  As for `ledgerTransactions`, without `senders`.
 * @returns {string[]}  Their hashes.
 */
function sendersNeeded(o) {
  const ctx = _context(o);
  return o.txs
    .filter((tx) =>
      _mayBeDeposit(
        tx.moves.filter((m) => !m.wrap),
        ctx,
      ),
    )
    .map((tx) => tx.txHash);
}

/**
 * The wallet's transactions as the ledgers' rules take them, in the
 * order given.
 *
 * @param {object} o
 * @param {object[]} o.txs  The wallet's transactions with their moves, in
 *   chain order, from `walletMovesInWindow`.
 * @param {Array<{coins: string[], pool?: string, nfts: Array<{tokenId:
 *   string, fromBlock: number}>}>} o.positions  The wallet's positions.
 *   One that names its pool's address is managed, and names its NFTs,
 *   oldest first; one that names none takes no transaction.
 * @param {string} o.positionManager  The position manager's address.
 * @param {string} o.wallet  The wallet's address.
 * @param {Map<string, string>} [o.senders]  Who sent each transaction
 *   `sendersNeeded` names, by its hash.
 * @param {Map<string, number>} [o.depositUsd]  The dollar value of a
 *   deposit at its own block's prices, by its transaction's hash,
 *   lower-cased, where one is known.
 * @returns {object[]}  Each with its `block`, `txHash` and `kind`, as
 *   `ledgerEntriesFor` takes them.
 * @throws {Error} When a transaction `sendersNeeded` names has no sender
 *   in `o.senders`.
 */
function ledgerTransactions(o) {
  const ctx = _context(o);
  const out = [];
  for (const tx of o.txs) {
    const at = { block: tx.block, txHash: tx.txHash };
    const wraps = tx.moves.filter((m) => m.wrap);
    const moves = tx.moves.filter((m) => !m.wrap);
    // A wrap is a deposit of the wrapped coin, whoever sent it.
    for (const c of _sums(wraps.filter((m) => m.dir === "in")))
      out.push({ ...at, ...ctx.depositOf(tx, c) });
    for (const kind of _kindsOf(tx, moves, ctx)) out.push({ ...at, ...kind });
    for (const c of _sums(wraps.filter((m) => m.dir === "out")))
      out.push({ ...at, kind: "left", ...c });
  }
  return out;
}

module.exports = { ledgerTransactions, sendersNeeded };

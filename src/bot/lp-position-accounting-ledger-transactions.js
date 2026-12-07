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
 *   pool: a mint, or a compound's deposit. A mint made by hand can pay
 *   the pool's wrapped native coin in the native coin itself, as the 9mm
 *   web app does: the position manager wraps what the transaction carried
 *   and pays the pool, and no move of the wallet's records it. That part
 *   is what the position manager paid the pool in the transaction
 *   (`nativePaidNeeded`), money put in by the transaction itself, and it
 *   goes into the NFT with the rest (`native`).
 * - **A deposit** is one coin that comes in from anywhere else, in a
 *   transaction that takes nothing out and that someone other than the
 *   wallet sent (`_mayBeDeposit`): the one deposit rule. What it finds
 *   waits in the wallet's file of deposits that wait until a position's
 *   move uses it. A wrap of the chain's native coin is a deposit too, of
 *   the wrapped coin, though the wallet sends it.
 * - **Anything else** that comes in arrived by hand, and anything else
 *   that goes out left by hand; an unwrap is coins that left.
 *
 * A swap is told first: the pool a position's own swap goes through
 * pays the wallet and is paid by it, as a removal and a mint are.
 *
 * **The NFT a transaction names** is found by the transaction itself, as
 * the transactions are told in chain order. Coins into a position's pool
 * go into the NFT the position's records name for that transaction: a
 * rebalance's mint, or a compound's deposit. With no such record, in a
 * block the pool's history scan has read, they go into the NFT the
 * position holds, since that scan found no mint there. Only in a block it
 * has not read yet, as when another position's rebalance is told before
 * its record is written, does the caller read which NFTs that block
 * minted to the wallet (`nftReadsNeeded`). Coins out of a position's pool
 * come out of the NFT it holds: the one its last mint went into.
 *
 * Three things a transaction's moves do not say, and the caller reads:
 * whether the wallet sent it (`sendersNeeded`), which NFT it minted,
 * where no record says, and what it paid a pool in the native coin
 * (`nativePaidNeeded`).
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
 * Whether a transaction's coins into a position's pool leave the NFT they
 * went into to a read of the block's mints: no record names it, and the
 * pool's history scan has not read the block.
 *
 * @param {object} pos  The position.
 * @param {{txHash: string, block: number}} tx  The transaction.
 * @returns {boolean}
 */
function _unrecorded(pos, tx) {
  return !pos.mints.has(_lower(tx.txHash)) && tx.block > pos.scannedTo;
}

/**
 * The NFT a transaction's coins into a position's pool went into: the one
 * the position's records name for it; else, in a block its pool's history
 * scan has read, the one it holds; else the one the read of the block's
 * mints found minted in it, and the one it holds when none was.
 *
 * @param {object} pos  The position.
 * @param {{txHash: string, block: number}} tx  The transaction.
 * @param {object} ctx  From `_context`.
 * @returns {string}
 * @throws {Error} When the block's mints were to be read and were not.
 */
function _intoNft(pos, tx, ctx) {
  const hash = _lower(tx.txHash);
  const named = pos.mints.get(hash);
  if (named !== undefined) return named;
  if (!_unrecorded(pos, tx)) return ctx.held.get(pos.key);
  if (!ctx.minted.has(hash))
    throw new Error(
      `the NFTs minted in transaction ${tx.txHash} were not read, so which NFT its coins went into is not known`,
    );
  return ctx.minted.get(hash) ?? ctx.held.get(pos.key);
}

/**
 * Whether a transaction's coins into a position's pool leave its wrapped
 * native coin to be paid in the native coin: the pool holds the wrapped
 * native coin, and none of the coins the wallet sent it is that coin.
 *
 * @param {object} pos  The position.
 * @param {object[]} outs  The transaction's moves out to the position's
 *   pool.
 * @param {object} ctx  From `_context`.
 * @returns {boolean}
 */
function _nativeSideOpen(pos, outs, ctx) {
  if (ctx.wrappedNative === null || outs.length === 0) return false;
  const holdsIt = pos.coins.some((c) => _lower(c) === ctx.wrappedNative);
  return holdsIt && !outs.some((m) => _lower(m.coin) === ctx.wrappedNative);
}

/**
 * A mint or a compound's deposit into a position: the coins the wallet
 * sent its pool, with the part paid in the native coin, which the
 * position manager wrapped and paid in (`native`), when there is one. The
 * position holds the NFT it names from then on.
 *
 * @param {object} pos  The position.
 * @param {object[]} outs  The transaction's moves out to the position's
 *   pool.
 * @param {object} tx  The transaction.
 * @param {object} ctx  From `_context`.
 * @returns {object}  The `intoPosition` kind, without its block and hash.
 */
function _mintOf(pos, outs, tx, ctx) {
  const tokenId = _intoNft(pos, tx, ctx);
  ctx.held.set(pos.key, tokenId);
  const native = _nativeSideOpen(pos, outs, ctx)
    ? ctx.nativePaidInto(tx, pos)
    : [];
  const mint = {
    kind: "intoPosition",
    position: pos.key,
    tokenId,
    coins: [..._sums(outs), ...native],
  };
  return native.length > 0 ? { ...mint, native } : mint;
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
    const position = pos.key;
    if (g.ins.length > 0)
      out.push({
        kind: "fromPosition",
        position,
        tokenId: ctx.held.get(position),
        coins: _sums(g.ins),
      });
    if (g.outs.length > 0) out.push(_mintOf(pos, g.outs, tx, ctx));
  }
  const deposit = _mayBeDeposit(moves, ctx) && ctx.sentByAnother(tx.txHash);
  for (const c of _sums(rest.filter((m) => m.dir === "in")))
    out.push(deposit ? ctx.depositOf(c) : { kind: "arrived", ...c });
  for (const c of _sums(rest.filter((m) => m.dir === "out")))
    out.push({ kind: "left", ...c });
  return out;
}

/**
 * The chain's wrapped native coin, lower-cased, or null for a chain that
 * names none.
 *
 * @param {object} o  `ledgerTransactions`' options.
 * @returns {string|null}
 */
function _wrappedNativeOf(o) {
  const coin = o.wrappedNative;
  return typeof coin === "string" && /^0x[0-9a-fA-F]{40}$/.test(coin)
    ? _lower(coin)
    : null;
}

/**
 * What the transactions are told with: the managed positions by their
 * pools, the NFT each holds as the transactions go, the position manager,
 * the chain's wrapped native coin, and what the caller read of the
 * senders, of the NFTs minted and of the native coin paid. A deposit
 * carries no dollar value: the entry of the position that uses it is
 * priced at its own block after the build
 * (src/bot/lp-position-accounting-ledger-prices.js).
 *
 * @param {object} o  `ledgerTransactions`' options.
 * @returns {object}
 */
function _context(o) {
  const positions = o.positions.filter((p) => typeof p.pool === "string");
  const wallet = _lower(o.wallet);
  const wrappedNative = _wrappedNativeOf(o);
  return {
    wrappedNative,
    nativePaidInto(tx, pos) {
      const paid = o.nativePaid?.get(tx.txHash);
      if (paid === undefined)
        throw new Error(
          `what transaction ${tx.txHash} paid its pool in the native coin was not read, so the coins it put into the position are not known`,
        );
      const amount = paid.get(_lower(pos.pool)) ?? 0n;
      if (amount <= 0n) return [];
      const coin = pos.coins.find((c) => _lower(c) === wrappedNative);
      return [{ coin, amount }];
    },
    positions,
    byPool: new Map(positions.map((p) => [_lower(p.pool), p])),
    held: new Map(positions.map((p) => [p.key, String(p.nft)])),
    minted: new Map(
      [...(o.minted ?? new Map())].map(([hash, nft]) => [_lower(hash), nft]),
    ),
    manager: _lower(o.positionManager),
    sentByAnother(txHash) {
      const sender = o.senders?.get(txHash);
      if (typeof sender !== "string")
        throw new Error(
          `the sender of transaction ${txHash} was not read, so whether it brought the wallet a deposit is not known`,
        );
      return _lower(sender) !== wallet;
    },
    depositOf: (c) => ({ kind: "deposit", ...c }),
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
 * The transactions whose block's mints decide which NFT their coins went
 * into: coins into a managed position's pool that no record of the
 * position names, in a block its pool's history scan has not read. The
 * caller reads which NFTs each block minted to the wallet.
 *
 * @param {object} o  As for `ledgerTransactions`, without `senders` and
 *   `minted`.
 * @returns {Array<{txHash: string, block: number}>}  Each once.
 */
function nftReadsNeeded(o) {
  const ctx = _context(o);
  const needed = new Map();
  for (const tx of o.txs) {
    const moves = tx.moves.filter((m) => !m.wrap);
    if (_swapOf(moves) !== null) continue;
    for (const [pos, g] of _sorted(moves, ctx).own)
      if (g.outs.length > 0 && _unrecorded(pos, tx))
        needed.set(tx.txHash, { txHash: tx.txHash, block: tx.block });
  }
  return [...needed.values()];
}

/**
 * The transactions whose payment in the native coin decides the coins
 * they put into a position: coins into a managed position's pool that
 * holds the wrapped native coin, none of them that coin. The caller reads
 * what the position manager paid each pool in each, from the wrapped
 * coin's transfers out of it in the transaction's block.
 *
 * @param {object} o  As for `ledgerTransactions`, without `senders`,
 *   `minted` and `nativePaid`.
 * @returns {Array<{txHash: string, block: number}>}  Each once.
 */
function nativePaidNeeded(o) {
  const ctx = _context(o);
  const needed = new Map();
  for (const tx of o.txs) {
    const moves = tx.moves.filter((m) => !m.wrap);
    if (_swapOf(moves) !== null) continue;
    for (const [pos, g] of _sorted(moves, ctx).own)
      if (_nativeSideOpen(pos, g.outs, ctx))
        needed.set(tx.txHash, { txHash: tx.txHash, block: tx.block });
  }
  return [...needed.values()];
}

/**
 * The wallet's transactions as the ledgers' rules take them, in the
 * order given.
 *
 * @param {object} o
 * @param {object[]} o.txs  The wallet's transactions with their moves, in
 *   chain order, from `walletMovesInWindow`.
 * @param {Array<{key: string, coins: string[], pool?: string, nft?: string,
 *   mints?: Map<string, string>, scannedTo?: number}>} o.positions  The
 *   wallet's positions. One that names its pool's address is managed, and
 *   names the NFT it holds where the transactions start (`nft`), the NFT
 *   each of its recorded transactions minted or went into, by the
 *   transaction's hash, lower-cased (`mints`), and the last block its
 *   pool's history scan has read (`scannedTo`). One that names no pool
 *   takes no transaction.
 * @param {string} o.positionManager  The position manager's address.
 * @param {string} o.wallet  The wallet's address.
 * @param {Map<string, string>} [o.senders]  Who sent each transaction
 *   `sendersNeeded` names, by its hash.
 * @param {Map<string, (string|null)>} [o.minted]  The NFT minted to the
 *   wallet in each transaction `nftReadsNeeded` names, by its hash, or
 *   null for one that minted none.
 * @param {string} [o.wrappedNative]  The chain's wrapped native coin; none
 *   for a chain that has none.
 * @param {Map<string, Map<string, bigint>>} [o.nativePaid]  What the
 *   position manager paid in the wrapped native coin in each transaction
 *   `nativePaidNeeded` names, by its hash, then by the address paid,
 *   lower-cased.
 * @returns {object[]}  Each with its `block`, `txHash` and `kind`, as
 *   `ledgerEntriesFor` takes them; a removal and a mint also name the
 *   position (`position`, its key) and the NFT (`tokenId`), and a mint
 *   that paid part of its coins in the native coin names that part
 *   (`native`), which its `coins` hold too.
 * @throws {Error} When a transaction `sendersNeeded` names has no sender
 *   in `o.senders`, one `nftReadsNeeded` names is missing from
 *   `o.minted`, or one `nativePaidNeeded` names is missing from
 *   `o.nativePaid`.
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
      out.push({ ...at, ...ctx.depositOf(c) });
    for (const kind of _kindsOf(tx, moves, ctx)) out.push({ ...at, ...kind });
    for (const c of _sums(wraps.filter((m) => m.dir === "out")))
      out.push({ ...at, kind: "left", ...c });
  }
  return out;
}

module.exports = {
  ledgerTransactions,
  sendersNeeded,
  nftReadsNeeded,
  nativePaidNeeded,
};

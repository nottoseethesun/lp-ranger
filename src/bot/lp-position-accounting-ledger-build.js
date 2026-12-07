"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-build.js
 * @module lp-position-accounting-ledger-build
 * @description
 * Bring a wallet's LP Position Accounting Ledgers up to the chain's head,
 * from the blockchain, as the first step of a scan pass's Lifetime scan
 * (src/bot/bot-recorder-lifetime.js), in every pass whose rebalance
 * history was read.
 *
 * A rebalance or a compound writes nothing to a ledger itself. The next
 * scan pass of any of the wallet's positions enters its moves, here,
 * before it works out the other figures. A pass follows a rebalance that
 * succeeds, and a poll asks for one while the position's ledger is behind
 * its last move or the wallet's balances (`ledgerFigures`,
 * src/bot/bot-pnl-updater.js). The build takes every move of the
 * positions' coins into and out of the wallet since the ledgers' last
 * block from the wallet's moves kept in the scan cache, which reads from
 * the chain only the blocks it does not hold yet
 * (src/bot/wallet-moves-cache.js), tells what each transaction was
 * (src/bot/lp-position-accounting-ledger-transactions.js), and adds the
 * entries the rules give (src/bot/lp-position-accounting-ledger-rules.js).
 *
 * **The positions are the wallet's managed positions**, every one saved
 * as managed on this chain and position manager, started yet or not. Each
 * is known from what is recorded of it, never from another position's bot
 * state: its ledger, and what LP Ranger's scans wrote of it
 * (src/bot/lp-position-accounting-ledger-positions.js). The NFT each
 * transaction names comes from those records, by the transaction; only a
 * transaction into a position's pool in a block its scan has not read
 * yet, as another position's rebalance can be, has its block's mints read
 * from the chain (`nftsMintedIn`). A mint into a pool of the wrapped native
 * coin that sent none of it from the wallet has what the position manager
 * paid the pool read, once, and kept with the wallet's moves
 * (`nativePaidOf`): a mint made by hand can pay that side in the native
 * coin itself. The headless bot with no saved managed position covers the
 * one position it runs.
 *
 * **A wallet's ledgers are built together, to one block.** One position's
 * transaction can change another's ledger, so every ledger of the wallet,
 * and the wallet's file of deposits that wait, hold the same last block,
 * and a build reads on from it. When they do not, or a managed position
 * has no ledger or a ledger marked to be built again (`rebuildRequested`),
 * the wallet's ledgers are built again from the earliest first mint among
 * its managed positions: when a position is first managed, at the very
 * first build, after Reload Current Position marks its position's ledger,
 * and when a position managed again finds its ledger marked. A position
 * that is no longer managed keeps its ledger through the builds that read
 * on, where its coins go on leaving it as other positions use them, and
 * the build marks it, since it can enter that position's own moves only
 * as coins moved by hand; a build from the first mint drops it, since
 * nothing says any more which transactions were its own. A build from the
 * first mint reads from the chain only the blocks the wallet's kept moves
 * do not hold, none once they hold the first mint, so it costs the rules'
 * run over the kept moves, not a read of the chain.
 *
 * **The coins in no ledger.** The deposits that wait are kept in the
 * wallet's file. The other coins in no ledger are not kept: they are
 * what the wallet holds beyond the ledgers and the deposits that wait.
 * The build reads the wallet's balance of each coin at the block it
 * builds to, and takes away what the transactions it read brought in,
 * which gives the balance where it starts. It keeps those balances in the
 * wallet's file (`balances`), so a poll can tell whether anything has
 * moved the coins since.
 *
 * **Prices.** Given a price source (`o.priceAt`), each entry of money put
 * into a position or taken out of it that has no dollar value yet is
 * priced after the build, under the same lock
 * (src/bot/lp-position-accounting-ledger-prices.js); and every such entry
 * of the ledger `o.repriceKey` names is priced again, past the price
 * cache, which Re-scan Prices and Reload Current Position ask for. A build
 * from the first mint writes every entry again; one that comes out the
 * same as an entry the ledger held keeps that entry's price
 * (`carryPrices`), so only what is new goes to the price services.
 *
 * **The one wait.** A managed position nothing records yet cannot be
 * described, and no ledger is built while there is one: a ledger built
 * without it would count its coins as nobody's. That is a newly managed
 * position until its first scan pass has read its history, and one whose
 * history holds no first mint, which Reload Current Position reads again.
 * The log names it.
 *
 * **The checked write.** One build runs at a time for a wallet. The files
 * are written only if they are as the build found them: in one step with
 * no read of the chain, they are read again and compared with what the
 * build read at its start. A rebalance renames its position's ledger
 * (src/bot/position-states.js) in one step too, and so does Reload
 * Current Position's mark (src/bot/reload-position.js), so either during
 * the build's reads of the chain makes it write nothing, and the next
 * scan pass does the work.
 *
 * Nothing here may stop the scan pass. A read of the chain that fails
 * drops the build with a warning, and the ledgers stand as they were for
 * the next pass. A ledger's file that cannot be read or written is told
 * as every file failure is, which stops LP Ranger
 * (src/lib/lp-position-accounting-ledger-files.js,
 * src/bot/lp-position-accounting-ledger-writes.js).
 */

const { Mutex } = require("async-mutex");
const config = require("../lib/config");
const { log } = require("../lib/log");
const { parseCompositeKey } = require("../lib/composite-key");
const {
  ledgersDir,
  ledgerKeys,
  readLedger,
  deleteLedger,
} = require("../lib/lp-position-accounting-ledger-files");
const { coinsCameIn } = require("../lib/lp-position-accounting-ledger-schema");
const { readPositionRecords } = require("../lib/util/position-records");
const { abbrAddr, emojiId } = require("./logger");
const {
  emptyLedger,
  writeLedger,
} = require("./lp-position-accounting-ledger-writes");
const {
  waitingDeposits,
  waitingWallets,
  readWaitingDeposits,
  writeWaitingDeposits,
} = require("./lp-position-accounting-waiting-deposits");
const { nftsMintedIn } = require("./wallet-transfers");
const { openWalletMoves } = require("./wallet-moves-cache");
const {
  ledgerTransactions,
  sendersNeeded,
  nftReadsNeeded,
  nativePaidNeeded,
} = require("./lp-position-accounting-ledger-transactions");
const { ledgerEntriesFor } = require("./lp-position-accounting-ledger-rules");
const {
  ledgerPositionsOf,
} = require("./lp-position-accounting-ledger-positions");
const { cachedPoolHistory, walletPoolHistories } = require("./pool-scanner");
const {
  priceLedgerEntries,
  carryPrices,
} = require("./lp-position-accounting-ledger-prices");

/** What a coin's contract is asked for the wallet's balance. */
const _BALANCE_ABI = ["function balanceOf(address) view returns (uint256)"];

/*- Each wallet's lock, by chain and address: one build at a time for it. */
const _locks = new Map();

/** An address as the maps here name one: lower-cased. */
const _lower = (address) => String(address).toLowerCase();

/**
 * The lock of a wallet's builds, made the first time one is asked for.
 *
 * @param {string} wallet  The wallet's address.
 * @returns {Mutex}
 */
function _lockOf(wallet) {
  const name = `${config.CHAIN_NAME}-${_lower(wallet)}`;
  if (!_locks.has(name)) _locks.set(name, new Mutex());
  return _locks.get(name);
}

/**
 * What the wallet's files hold: every ledger of the wallet, and its
 * deposits that wait.
 *
 * @param {{blockchain: string, wallet: string, contract: string}} named
 *   The chain, the wallet and the position manager, as the keys hold them.
 * @param {string} dir  The ledgers' folder.
 * @returns {{keys: string[], ledgers: Map<string, object>,
 *   waiting: (object|null)}}
 * @throws {Error} When a file that is there could not be read; it has
 *   been told as a file failure.
 */
function _readFiles(named, dir) {
  const keys = ledgerKeys(dir).filter((key) => {
    const p = parseCompositeKey(key);
    return (
      p.blockchain === named.blockchain &&
      p.wallet === named.wallet &&
      p.contract === named.contract
    );
  });
  const ledgers = new Map();
  for (const key of keys) {
    const ledger = readLedger(key, dir);
    if (ledger === null) throw new Error(`the ledger of ${key} cannot be read`);
    ledgers.set(key, ledger);
  }
  const hasWaiting = waitingWallets(dir).some(
    (w) => w.blockchain === named.blockchain && w.wallet === named.wallet,
  );
  const waiting = hasWaiting
    ? readWaitingDeposits(named.blockchain, named.wallet, dir)
    : null;
  if (hasWaiting && waiting === null)
    throw new Error("the wallet's deposits that wait cannot be read");
  return { keys, ledgers, waiting };
}

/**
 * Whether the wallet's files are built to one block, with a ledger for
 * every managed position and none of them marked to be built again, so a
 * build reads on from that block.
 *
 * @param {object} files  From `_readFiles`.
 * @param {string[]} keys  The managed positions' keys.
 * @returns {boolean}
 */
function _builtTogether(files, keys) {
  if (files.waiting === null) return false;
  const built = new Set([...files.ledgers.values()].map((l) => l.lastBlock));
  built.add(files.waiting.lastBlock);
  return (
    built.size === 1 &&
    keys.every(
      (key) =>
        files.ledgers.has(key) &&
        files.ledgers.get(key).rebuildRequested !== true,
    )
  );
}

/**
 * Whether the wallet's files are as they were: the same ledgers under the
 * same keys, and the same deposits that wait.
 *
 * @param {object} before  From `_readFiles`, at the build's start.
 * @param {object} now  From `_readFiles`, now.
 * @returns {boolean}
 */
function _unchanged(before, now) {
  if (before.keys.length !== now.keys.length) return false;
  for (const key of before.keys) {
    if (!now.ledgers.has(key)) return false;
    const was = JSON.stringify(before.ledgers.get(key));
    if (was !== JSON.stringify(now.ledgers.get(key))) return false;
  }
  return JSON.stringify(before.waiting) === JSON.stringify(now.waiting);
}

/**
 * The positions whose ledgers a build changes: the managed ones, and, for
 * a build that reads on, each position that is no longer managed and
 * still has a ledger, with its pool's coins.
 *
 * @param {object[]} positions  The managed positions.
 * @param {object} files  From `_readFiles`.
 * @param {boolean} full  Whether the build is from the first mint.
 * @returns {object[]}
 */
function _participants(positions, files, full) {
  if (full) return positions;
  const managed = new Set(positions.map((p) => p.key));
  const others = files.keys
    .filter((key) => !managed.has(key))
    .map((key) => {
      const pool = files.ledgers.get(key).pool;
      return {
        key,
        coins: [pool.token0, pool.token1],
        ledgerPool: pool,
        managed: false,
      };
    });
  return [...positions, ...others];
}

/**
 * The coins a set of positions holds, each once, in the form the first
 * position that holds it names it.
 *
 * @param {object[]} positions
 * @returns {string[]}
 */
function _coinsOf(positions) {
  const coins = new Map();
  for (const p of positions)
    for (const coin of p.coins)
      if (!coins.has(_lower(coin))) coins.set(_lower(coin), coin);
  return [...coins.values()];
}

/**
 * The wallet's balance of each coin at a block.
 *
 * @param {object} o  `buildWalletLedgers`' options.
 * @param {string[]} coins  The coins.
 * @param {number} block  The block.
 * @returns {Promise<Map<string, bigint>>}  By the coin's address,
 *   lower-cased.
 */
async function _balancesAt(o, coins, block) {
  const read = (coin) =>
    new o.ethersLib.Contract(coin, _BALANCE_ABI, o.provider).balanceOf(
      o.wallet,
      { blockTag: block },
    );
  const amounts = await Promise.all(coins.map(read));
  return new Map(coins.map((coin, i) => [_lower(coin), BigInt(amounts[i])]));
}

/**
 * The coins in no ledger that are no deposit, at the block a build starts
 * from: what the wallet held there beyond the ledgers and the deposits
 * that wait. What it held there is its balance at the block the build
 * reads to, less what the transactions read brought in.
 *
 * @param {string[]} coins  The coins.
 * @param {Map<string, bigint>} balances  From `_balancesAt`.
 * @param {object[]} txs  The transactions read, with their moves.
 * @param {object[][]} ledgers  Each ledger's entries so far.
 * @param {object[]} deposits  The deposits that wait.
 * @returns {Array<{coin: string, amount: bigint}>}
 */
function _looseAtStart(coins, balances, txs, ledgers, deposits) {
  const beyond = new Map(balances);
  const take = (coin, amount) =>
    beyond.set(_lower(coin), (beyond.get(_lower(coin)) ?? 0n) - amount);
  for (const tx of txs)
    for (const m of tx.moves)
      take(m.coin, m.dir === "in" ? m.amount : -m.amount);
  for (const entries of ledgers)
    for (const e of entries)
      take(e.coin, coinsCameIn(e) ? BigInt(e.amount) : -BigInt(e.amount));
  for (const d of deposits) take(d.coin, BigInt(d.amount));
  return coins
    .map((coin) => ({ coin, amount: beyond.get(_lower(coin)) ?? 0n }))
    .filter((c) => c.amount > 0n);
}

/**
 * A deposit that waits, as the wallet's file holds it.
 *
 * @param {object} d  From the rules' answer.
 * @returns {object}
 */
function _waitingRecord(d) {
  return {
    coin: d.coin,
    amount: String(d.amount),
    txHash: d.txHash,
    block: d.block,
  };
}

/**
 * The NFT each compound's deposit went into, by its transaction's hash,
 * lower-cased, from a position's records (`compoundHistory`).
 *
 * @param {object|undefined} records  The position's records.
 * @returns {Map<string, string>}
 */
function _compoundNfts(records) {
  const out = new Map();
  for (const c of Array.isArray(records?.compoundHistory)
    ? records.compoundHistory
    : [])
    if (typeof c?.txHash === "string" && typeof c.tokenId === "string")
      out.set(c.txHash.toLowerCase(), c.tokenId);
  return out;
}

/**
 * What reads the records the positions are described from.
 *
 * @param {object} o  `buildWalletLedgers`' options.
 * @returns {object}  As `ledgerPositionsOf` takes it.
 */
function _recordReaders(o) {
  let histories = null;
  let records = null;
  return {
    poolHistory: (pair) => cachedPoolHistory(pair, o.wallet),
    walletHistories: () => (histories ??= walletPoolHistories(o.wallet)),
    compounds: (key) =>
      _compoundNfts((records ??= readPositionRecords(o.recordsDir))[key]),
  };
}

/**
 * Write the wallet's files, if they are as the build found them: every
 * ledger under the key it was read by, then the deposits that wait, all
 * built to the same block, then the removal of the ledgers a build from
 * the first mint drops. In one step, with no read of the chain.
 *
 * A managed position's ledger is written unmarked. The ledger of one that
 * is no longer managed is marked to be built again (`rebuildRequested`):
 * the build entered its own moves, if it made any, as coins moved by
 * hand, so once it is managed again its ledger is built anew from the
 * blockchain.
 *
 * @param {object} b  What the build worked out: `named`, `files`, `full`,
 *   `participants`, `coins`, `result`, `balances` (the wallet's at
 *   `toBlock`), `toBlock` and `dir`.
 * @returns {boolean}  Whether it wrote; false when a file had changed.
 */
function _writeIfUnchanged(b) {
  if (!_unchanged(b.files, _readFiles(b.named, b.dir))) return false;
  for (const p of b.participants) {
    const before = b.full ? [] : b.files.ledgers.get(p.key).entries;
    const entries = [...before, ...b.result.entries[p.key]];
    writeLedger(
      p.key,
      {
        ...emptyLedger(b.toBlock, p.ledgerPool),
        ...(p.managed === false ? { rebuildRequested: true } : {}),
        entries: b.full
          ? carryPrices(b.files.ledgers.get(p.key)?.entries ?? [], entries)
          : entries,
      },
      b.dir,
    );
  }
  const waiting = b.result.waiting.deposits
    .map(_waitingRecord)
    .sort((x, y) => x.block - y.block);
  const balances = Object.fromEntries(
    b.coins.map((coin) => [coin, String(b.balances.get(_lower(coin)) ?? 0n)]),
  );
  writeWaitingDeposits(
    b.named.blockchain,
    b.named.wallet,
    waitingDeposits(b.toBlock, waiting, balances),
    b.dir,
  );
  const kept = new Set(b.participants.map((p) => p.key));
  for (const key of b.files.keys) if (!kept.has(key)) deleteLedger(key, b.dir);
  return true;
}

/**
 * Tell what the transactions were, and the entries the rules give.
 *
 * @param {object} o  `buildWalletLedgers`' options.
 * @param {object} w  The build so far: `files`, `full`, `participants`,
 *   `coins`, `txs`, `toBlock` and `moves` (the wallet's kept moves, which
 *   also know who sent each transaction, and what the position manager
 *   paid in the wrapped native coin in each mint looked up).
 * @returns {Promise<{result: object, balances: Map<string, bigint>}>}
 *   The rules' answer, and the wallet's balance of each coin at the block
 *   the build reads to.
 */
async function _entriesOf(o, w) {
  const told = {
    txs: w.txs,
    positions: w.participants,
    positionManager: config.POSITION_MANAGER,
    wallet: o.wallet,
    wrappedNative: config.CHAIN.nativeWrappedToken,
  };
  const senders = await w.moves.sendersOf(sendersNeeded(told));
  const nativePaid = await w.moves.nativePaidOf(nativePaidNeeded(told));
  const minted = await nftsMintedIn({
    provider: o.provider,
    ethersLib: o.ethersLib,
    wallet: o.wallet,
    positionManager: config.POSITION_MANAGER,
    needed: nftReadsNeeded(told),
  });
  const balances = await _balancesAt(o, w.coins, w.toBlock);
  const entries = {};
  for (const p of w.participants)
    entries[p.key] = w.full ? [] : w.files.ledgers.get(p.key).entries;
  const deposits = w.full ? [] : w.files.waiting.deposits;
  const transactions = ledgerTransactions({
    ...told,
    senders,
    minted,
    nativePaid,
  });
  const result = ledgerEntriesFor({
    positions: w.participants,
    entries,
    waiting: {
      deposits,
      loose: _looseAtStart(
        w.coins,
        balances,
        w.txs,
        Object.values(entries),
        deposits,
      ),
    },
    transactions,
  });
  return { result, balances };
}

/**
 * The build, uncaught. See `buildWalletLedgers`.
 *
 * @param {object} o  `buildWalletLedgers`' options.
 * @returns {Promise<object>}
 */
async function _build(o) {
  const named = parseCompositeKey(o.own.key);
  const listed = o.managed();
  const keys = listed.length > 0 ? listed : [o.own.key];
  const dir = o.dir ?? ledgersDir();
  const files = _readFiles(named, dir);
  const full = !_builtTogether(files, keys);
  const { positions, unknown } = ledgerPositionsOf({
    keys,
    ledgers: files.ledgers,
    own: o.own,
    full,
    read: _recordReaders(o),
  });
  if (unknown.length > 0) return { built: false, unknown };
  const toBlock = await o.provider.getBlockNumber();
  const fromBlock = full
    ? Math.min(...positions.map((p) => p.startsAt))
    : files.waiting.lastBlock + 1;
  if (fromBlock > toBlock) return { built: false, upToDate: true };

  const participants = _participants(positions, files, full);
  const coins = _coinsOf(participants);
  const moves = await openWalletMoves({
    provider: o.provider,
    ethersLib: o.ethersLib,
    chain: named.blockchain,
    wallet: o.wallet,
    fromBlock,
    toBlock,
    wrappedNativeAddress: config.CHAIN.nativeWrappedToken,
    positionManager: config.POSITION_MANAGER,
    label: "ledgers",
  });
  const txs = moves.movesOf(coins);
  const w = { files, full, participants, coins, txs, toBlock, moves };
  const { result, balances } = await _entriesOf(o, w);
  const wrote = _writeIfUnchanged({
    ...w,
    named,
    result,
    balances,
    dir,
  });
  if (!wrote) return { built: false, changed: true };
  return {
    built: true,
    full,
    fromBlock,
    toBlock,
    transactions: txs.length,
    added: Object.values(result.entries).reduce((n, e) => n + e.length, 0),
  };
}

/**
 * Say in the log why the ledgers were not built, when it is news.
 *
 * @param {string} who  The wallet, as the lines name it.
 * @param {object} r  The build's answer.
 */
function _logNotBuilt(who, r) {
  for (const u of r.unknown ?? []) {
    const tokenId = parseCompositeKey(u.key).tokenId;
    log.info(
      "[ledgers] %s: the LP Position Accounting Ledgers wait for NFT #%s %s: %s%s",
      who,
      tokenId,
      emojiId(tokenId),
      u.why,
      u.why.includes("no first mint")
        ? "; Reload Current Position reads its history again"
        : "; its first scan pass reads it",
    );
  }
  if (r.changed === true)
    log.info(
      "[ledgers] %s: a ledger changed while the LP Position Accounting Ledgers were being built, so nothing was written; the next scan pass builds them",
      who,
    );
}

/**
 * Bring a wallet's LP Position Accounting Ledgers up to the chain's head.
 *
 * Never throws. A build that fails is logged and answered as not built,
 * and the ledgers stand as they were until the next scan pass.
 *
 * @param {object} o
 * @param {() => string[]} o.managed  The keys of the positions saved as
 *   managed on this chain, position manager and wallet; empty for the
 *   headless bot with none saved, which covers `o.own` alone. Asked once
 *   the build holds the wallet's lock, just before it reads the files, so
 *   the two agree: a rebalance moves its position's key and renames its
 *   ledger in one step, and a list taken while the build waited could name
 *   the old key, whose ledger is gone, and set off a build from the first
 *   mint that deletes the renamed one.
 * @param {{key: string, token0: string, token1: string, fee: number,
 *   poolAddress: string}} o.own  The position whose scan pass this is: its
 *   key, its pool's pair and fee, and its pool's address.
 * @param {string} o.wallet  The wallet's address.
 * @param {object} o.provider  ethers provider with `getLogs`,
 *   `getTransaction` and `getBlockNumber`.
 * @param {object} o.ethersLib  ethers, for `id`, `zeroPadValue` and
 *   `Contract`.
 * @param {string} [o.dir]  The ledgers' folder; the install's unless a
 *   test names another.
 * @param {string} [o.recordsDir]  The folder of the positions' records;
 *   the install's unless a test names another.
 * @param {Function} [o.priceAt]  The price source for the entries that
 *   are money put in or taken out (`ledgerPriceAt`,
 *   src/bot/lp-position-accounting-ledger-prices.js). Given, each entry
 *   with no price yet is priced after the build, under the same lock.
 * @param {string|null} [o.repriceKey]  The position whose ledger is
 *   priced again in full after the build, past the price cache.
 * @returns {Promise<{built: boolean, full?: boolean, fromBlock?: number,
 *   toBlock?: number, transactions?: number, added?: number,
 *   unknown?: Array<{key: string, why: string}>, upToDate?: boolean,
 *   changed?: boolean, why?: string}>}  Whether the ledgers were built,
 *   and from where: `full` for a build from the first mint. Not built
 *   while a managed position cannot be described (`unknown`), when they
 *   are up to date already, when a file changed during the build
 *   (`changed`), or when it failed (`why`).
 */
async function buildWalletLedgers(o) {
  const who = `${config.CHAIN_NAME} wallet ${abbrAddr(o.wallet)}`;
  return _lockOf(o.wallet).runExclusive(async () => {
    try {
      const r = await _build(o);
      if (r.built)
        log.info(
          "[ledgers] %s: the LP Position Accounting Ledgers are built to block %d, from %s: %d transaction(s) read, %d entr%s added",
          who,
          r.toBlock,
          r.full
            ? `the first mint, block ${r.fromBlock}`
            : `block ${r.fromBlock}`,
          r.transactions,
          r.added,
          r.added === 1 ? "y" : "ies",
        );
      else _logNotBuilt(who, r);
      if (typeof o.priceAt === "function") {
        const named = parseCompositeKey(o.own.key);
        await priceLedgerEntries({
          blockchain: named.blockchain,
          wallet: named.wallet,
          dir: o.dir ?? ledgersDir(),
          provider: o.provider,
          ethersLib: o.ethersLib,
          priceAt: o.priceAt,
          repriceKey: o.repriceKey ?? null,
        });
      }
      return r;
    } catch (err) {
      log.warn(
        "[ledgers] %s: the LP Position Accounting Ledgers were not built, and stand as they were until the next scan: %s",
        who,
        err.message,
      );
      return { built: false, why: err.message };
    }
  });
}

module.exports = { buildWalletLedgers };

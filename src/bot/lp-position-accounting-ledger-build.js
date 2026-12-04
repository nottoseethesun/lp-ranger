"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-build.js
 * @module lp-position-accounting-ledger-build
 * @description
 * Bring a wallet's LP Position Accounting Ledgers up to the chain's head,
 * from the blockchain, at the end of a scan pass (src/bot/bot-recorder.js).
 *
 * A rebalance or a compound writes nothing to a ledger itself. The scan
 * that follows it does, here, as it works out the other figures: the
 * build reads every move of the positions' coins into and out of the
 * wallet since the ledgers' last block (src/bot/wallet-transfers.js),
 * tells what each transaction was
 * (src/bot/lp-position-accounting-ledger-transactions.js), and adds the
 * entries the rules give (src/bot/lp-position-accounting-ledger-rules.js).
 *
 * **A wallet's ledgers are built together, to one block.** One position's
 * transaction can change another's ledger, so every ledger of the wallet,
 * and the wallet's file of deposits that wait, hold the same last block,
 * and a build reads on from it. When they do not, or a running position
 * has no ledger, the wallet's files are deleted and built again from the
 * earliest first mint among its running positions: after Reload Current
 * Position deletes a position's ledger, when a position is first managed,
 * and at the very first build. A position that no longer runs keeps its
 * ledger through the builds that read on, where its coins go on leaving
 * it as other positions use them; a build from the first mint drops it,
 * since nothing says any more which transactions were its own.
 *
 * **The coins in no ledger.** The deposits that wait are kept in the
 * wallet's file. The other coins in no ledger are not kept: they are
 * what the wallet holds beyond the ledgers and the deposits that wait.
 * The build reads the wallet's balance of each coin at the block it
 * builds to, and takes away what the transactions it read brought in,
 * which gives the balance where it starts.
 *
 * **It waits for every running position's scan.** A position is
 * described from what its scan pass leaves on its bot state, and only
 * once its Lifetime scan is complete
 * (src/bot/lp-position-accounting-ledger-positions.js). While one of the
 * wallet's running positions is not, no ledger is built: a ledger built
 * without it would count its coins as nobody's, and one built from what
 * its state held before its scan would give it the wrong NFTs.
 *
 * One build runs at a time for a wallet. The files are written in one
 * step with no read of the chain in between, each ledger under its
 * position's key as it is then: a rebalance can give a position a new key
 * while the build reads the chain, and its ledger's file is renamed at
 * that moment (src/bot/position-states.js).
 *
 * Nothing here may stop the scan pass. A read of the chain that fails
 * drops the build with a warning, and the ledgers stand as they were for
 * the next pass. A ledger's file that cannot be read or written is told
 * as every file failure is, which stops LP Ranger
 * (src/lib/lp-position-accounting-ledger-files.js).
 */

const { Mutex } = require("async-mutex");
const config = require("../lib/config");
const { log } = require("../lib/log");
const { parseCompositeKey } = require("../lib/composite-key");
const {
  ledgersDir,
  emptyLedger,
  waitingDeposits,
  ledgerKeys,
  waitingWallets,
  readLedger,
  writeLedger,
  deleteLedger,
  readWaitingDeposits,
  writeWaitingDeposits,
  deleteWaitingDeposits,
} = require("../lib/lp-position-accounting-ledger-files");
const { coinsCameIn } = require("../lib/lp-position-accounting-ledger-schema");
const { abbrAddr } = require("./logger");
const { walletMovesInWindow } = require("./wallet-transfers");
const {
  ledgerTransactions,
  sendersNeeded,
} = require("./lp-position-accounting-ledger-transactions");
const { ledgerEntriesFor } = require("./lp-position-accounting-ledger-rules");
const {
  ledgerKeyOf,
  ledgerPositionsOf,
  depositUsdOf,
} = require("./lp-position-accounting-ledger-positions");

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
 * The coins a set of entries names, each once, in the order they first
 * appear.
 *
 * @param {object[]} entries  A ledger's entries.
 * @returns {string[]}
 */
function _coinsIn(entries) {
  return [...new Set(entries.map((e) => e.coin))];
}

/**
 * What the wallet's files hold: every ledger of the wallet, its deposits
 * that wait, and the block they are all built to; that block is null when
 * they must be built again from the first mint.
 *
 * @param {{blockchain: string, wallet: string, contract: string}} named
 *   The chain, the wallet and the position manager, as the keys hold them.
 * @param {object[]} positions  The running positions.
 * @param {string} dir  The ledgers' folder.
 * @returns {{keys: string[], ledgers: Map<string, object>,
 *   waiting: (object|null), lastBlock: (number|null)}}
 * @throws {Error} When a file that is there could not be read; it has
 *   been told as a file failure.
 */
function _readFiles(named, positions, dir) {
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
  const built = new Set([...ledgers.values()].map((l) => l.lastBlock));
  if (waiting !== null) built.add(waiting.lastBlock);
  const whole =
    waiting !== null &&
    built.size === 1 &&
    positions.every((p) => ledgers.has(p.key));
  return {
    keys,
    ledgers,
    waiting,
    lastBlock: whole ? waiting.lastBlock : null,
  };
}

/**
 * The positions whose ledgers a build changes: the running ones, and,
 * for a build that reads on, each position that no longer runs and still
 * has a ledger, with the coins its entries name.
 *
 * @param {object[]} positions  The running positions.
 * @param {object} files  From `_readFiles`.
 * @returns {object[]}
 */
function _participants(positions, files) {
  if (files.lastBlock === null) return positions;
  const running = new Set(positions.map((p) => p.key));
  const others = files.keys
    .filter((key) => !running.has(key))
    .map((key) => ({
      key,
      coins: _coinsIn(files.ledgers.get(key).entries),
      nfts: [],
      managed: false,
    }));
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
 * Who sent each of some transactions.
 *
 * @param {object} provider  ethers provider with `getTransaction`.
 * @param {string[]} hashes  The transactions.
 * @returns {Promise<Map<string, string>>}
 * @throws {Error} When a transaction's sender does not come back.
 */
async function _sendersOf(provider, hashes) {
  const senders = new Map();
  for (const hash of hashes) {
    const tx = await provider.getTransaction(hash);
    if (typeof tx?.from !== "string")
      throw new Error(
        `no sender came back for transaction ${hash}, so whether it brought the wallet a deposit is not known`,
      );
    senders.set(hash, tx.from);
  }
  return senders;
}

/**
 * A deposit that waits, as the wallet's file holds it.
 *
 * @param {object} d  From the rules' answer.
 * @returns {object}
 */
function _waitingRecord(d) {
  const record = {
    coin: d.coin,
    amount: String(d.amount),
    txHash: d.txHash,
    block: d.block,
  };
  if (typeof d.usd === "number") record.usd = d.usd;
  return record;
}

/**
 * Write the wallet's files, in one step: every ledger, each under its
 * position's key as it is now, and the deposits that wait, all built to
 * the same block. A build from the first mint deletes the wallet's files
 * first.
 *
 * @param {object} b  What the build worked out: `named`, `files`,
 *   `participants`, `result`, `toBlock`, `where` and `dir`.
 */
function _writeFiles(b) {
  const full = b.files.lastBlock === null;
  if (full) {
    for (const key of b.files.keys) deleteLedger(key, b.dir);
    deleteWaitingDeposits(b.named.blockchain, b.named.wallet, b.dir);
  }
  for (const p of b.participants) {
    const before = full ? [] : b.files.ledgers.get(p.key).entries;
    const key = p.state === undefined ? p.key : ledgerKeyOf(p.state, b.where);
    writeLedger(
      key,
      {
        ...emptyLedger(b.toBlock),
        entries: [...before, ...b.result.entries[p.key]],
      },
      b.dir,
    );
  }
  const waiting = b.result.waiting.deposits
    .map(_waitingRecord)
    .sort((x, y) => x.block - y.block);
  writeWaitingDeposits(
    b.named.blockchain,
    b.named.wallet,
    waitingDeposits(b.toBlock, waiting),
    b.dir,
  );
}

/**
 * The build, uncaught. See `buildWalletLedgers`.
 *
 * @param {object} o  `buildWalletLedgers`' options.
 * @returns {Promise<object>}
 */
async function _build(o) {
  const where = {
    chain: config.CHAIN_NAME,
    wallet: o.wallet,
    positionManager: config.POSITION_MANAGER,
  };
  const { positions, notReady } = ledgerPositionsOf(o.states, where);
  if (notReady > 0 || positions.length === 0)
    return { built: false, waitingFor: notReady };
  const dir = o.dir ?? ledgersDir();
  const named = parseCompositeKey(positions[0].key);
  const files = _readFiles(named, positions, dir);
  const toBlock = await o.provider.getBlockNumber();
  const full = files.lastBlock === null;
  const fromBlock = full
    ? Math.min(...positions.map((p) => p.firstMint))
    : files.lastBlock + 1;
  if (fromBlock > toBlock) return { built: false, upToDate: true };

  const participants = _participants(positions, files);
  const coins = _coinsOf(participants);
  const txs = await walletMovesInWindow({
    provider: o.provider,
    ethersLib: o.ethersLib,
    coins,
    wallet: o.wallet,
    fromBlock,
    toBlock,
    wrappedNativeAddress: config.CHAIN.nativeWrappedToken,
    label: "ledgers",
  });
  const balances = await _balancesAt(o, coins, toBlock);
  const told = {
    txs,
    positions: participants,
    positionManager: config.POSITION_MANAGER,
    wallet: o.wallet,
    depositUsd: depositUsdOf(o.states),
  };
  const senders = await _sendersOf(o.provider, sendersNeeded(told));
  const entries = {};
  for (const p of participants)
    entries[p.key] = full ? [] : files.ledgers.get(p.key).entries;
  const deposits = full ? [] : files.waiting.deposits;
  const result = ledgerEntriesFor({
    positions: participants,
    entries,
    waiting: {
      deposits: deposits.map((d) => ({ ...d, usd: d.usd ?? null })),
      loose: _looseAtStart(
        coins,
        balances,
        txs,
        Object.values(entries),
        deposits,
      ),
    },
    transactions: ledgerTransactions({ ...told, senders }),
  });
  _writeFiles({ named, files, participants, result, toBlock, where, dir });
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
 * Bring a wallet's LP Position Accounting Ledgers up to the chain's head.
 *
 * Never throws. A build that fails is logged and answered as not built,
 * and the ledgers stand as they were until the next scan pass.
 *
 * @param {object} o
 * @param {object[]} o.states  The bot states of the wallet's running
 *   positions.
 * @param {string} o.wallet  The wallet's address.
 * @param {object} o.provider  ethers provider with `getLogs`,
 *   `getTransaction` and `getBlockNumber`.
 * @param {object} o.ethersLib  ethers, for `id`, `zeroPadValue` and
 *   `Contract`.
 * @param {string} [o.dir]  The ledgers' folder; the install's unless a
 *   test names another.
 * @returns {Promise<{built: boolean, full?: boolean, fromBlock?: number,
 *   toBlock?: number, transactions?: number, added?: number,
 *   waitingFor?: number, upToDate?: boolean, why?: string}>}  Whether the
 *   ledgers were built, and from where: `full` for a build from the
 *   first mint. Not built while it waits for a running position's scan
 *   (`waitingFor`, how many), when they are up to date already, or when
 *   it failed (`why`).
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
      else if (r.waitingFor > 0)
        log.info(
          "[ledgers] %s: the LP Position Accounting Ledgers wait for the scan of %d more running position(s)",
          who,
          r.waitingFor,
        );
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

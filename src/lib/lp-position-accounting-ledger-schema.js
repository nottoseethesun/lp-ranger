"use strict";

/**
 * @file src/lib/lp-position-accounting-ledger-schema.js
 * @module lp-position-accounting-ledger-schema
 * @description
 * What an LP Position Accounting Ledger's file holds, as a JSON Schema,
 * and every problem with one that does not hold it.
 *
 * A ledger is one managed position's account of its coins in the wallet
 * (the user's design, 2026-12-03). A wallet's positions can share a coin,
 * as two pools that both contain WPLS do, and a rebalance or a compound
 * of one uses the wallet's whole balance, the other's coins included. So
 * each position keeps a list of entries, each one transfer of a group of
 * coins into or out of its own coins in the wallet, and what the position
 * holds there is the sum of them. There is no slot for each coin.
 *
 * A ledger file holds four things:
 *
 * - `schemaVersion`, the number of this layout;
 * - `lastBlock`, the last block the ledger was built to, where the next
 *   scan reads on from;
 * - `pool`, the position's pool: its `address`, its two coins (`token0`,
 *   `token1`) and its `fee`, written when the ledger is first built.
 *   Every NFT of a position is in that one pool, so it never changes, and
 *   the build knows the position from its ledger whether or not its bot
 *   loop has started;
 * - `entries`, in the order the blockchain made them.
 *
 * And one mark, only when it is set: `rebuildRequested`, true when the
 * ledger is to be built again from the blockchain. A build sets it on the
 * ledger of a position that is no longer managed, whose own moves it can
 * only enter as coins moved by hand, and Reload Current Position sets it
 * on the position it reloads. The next build that covers the position
 * builds the wallet's ledgers again from the first mint, and writes each
 * one whole and unmarked.
 *
 * Every entry names its `kind`, the `block` and transaction (`txHash`) it
 * is part of, the `coin` and the `amount`, in the coin's smallest unit and
 * written in digits, since such an amount is too large for a number. Its
 * kind says which way the coins went and what else it holds:
 *
 * | Kind                  | Coins | Written for                                   | Also holds          |
 * | --------------------- | ----- | --------------------------------------------- | ------------------- |
 * | `fromPosition`        | in    | its liquidity removed, its fees collected     | `tokenId`           |
 * | `intoPosition`        | out   | a mint, a compound's deposit                  | `tokenId`           |
 * | `swappedAway`         | out   | the coin a swap of its own sold               |                     |
 * | `swappedFor`          | in    | the coin a swap of its own bought             |                     |
 * | `fromDeposit`         | in    | a deposit that waited, used by it             | the deposit, `usd`  |
 * | `fromAnotherPosition` | in    | another position's coins, used by it          | `position`, `usd`   |
 * | `toAnotherPosition`   | out   | its coins, used by another position           | `position`, `usd`   |
 * | `foundInWallet`       | in    | coins in no ledger that it used or began with |                     |
 * | `goneFromWallet`      | out   | coins that left by no transaction of a move   |                     |
 *
 * `tokenId` is the NFT the coins came out of or went into, and `position`
 * the other position's key as it was at that block, with the NFT it had
 * then. An entry from a deposit names the deposit: its transaction
 * (`depositTxHash`) and its block (`depositBlock`). `usd` is the coins'
 * dollar value, left out while no price for it is known: at the
 * deposit's own block's prices for coins from a deposit, at the entry's
 * block's prices for coins moved between positions.
 *
 * A deposit waits in no ledger until a position's transaction uses it.
 * The deposits a wallet's positions have not used yet are kept in one
 * more file for the wallet, beside the ledgers, so the next scan knows
 * them: its layout's number, the last block it was built to, each deposit
 * that waits, with what is left of it, and every deposit the wallet
 * received, as it came in (`WAITING_SCHEMA`). A deposit a position used
 * is entered in its ledger only as the part it took, and a part that left
 * the wallet by hand is entered nowhere, so the deposits as they came in
 * are kept apart: the Lifetime scan and the deposit count take them from
 * there, and read none from the chain.
 *
 * The schema is strict in the way every schema here is: each group names
 * the keys it takes and refuses any other. Two rules a schema cannot say
 * are checked beside it: the entries are in block order, none past
 * `lastBlock`, and they never take out more of a coin than they hold.
 *
 * A problem is worded in full, for an operator to act on: the file, the
 * entry's place in the list, the field, what it must be and what it is,
 * as "… → entries[3].amount must be a whole number above 0 written in
 * digits, in the coin's smallest unit; it is "0"" (`problemsFromErrors`,
 * src/lib/settings-schema-parts.js).
 * The same check serves the start-up check, which refuses to start on a
 * damaged ledger (src/lib/settings-check.js), and every read and write of
 * a ledger while LP Ranger runs
 * (src/lib/lp-position-accounting-ledger-files.js,
 * src/bot/lp-position-accounting-ledger-writes.js).
 */

const { AJV } = require("./value-kinds");
const { K, problemsFromErrors } = require("./settings-schema-parts");

/** The number of this layout. A file of another layout is refused. */
const LEDGER_SCHEMA_VERSION = 2;

/** What a key the schema does not name is, in a ledger. */
const _NOT_PART = "is not part of an LP Position Accounting Ledger";

const _BLOCK = Object.freeze({
  type: "integer",
  minimum: 0,
  description: "a block number",
});

const _TX_HASH = Object.freeze({
  type: "string",
  pattern: "^0x[0-9a-fA-F]{64}$",
  description: "a transaction's hash, which is 0x and 64 hex digits",
});

const _AMOUNT = Object.freeze({
  type: "string",
  pattern: "^[1-9][0-9]*$",
  description:
    "a whole number above 0 written in digits, in the coin's smallest unit",
});

const _TOKEN_ID = Object.freeze({
  type: "string",
  pattern: "^[0-9]+$",
  description: "an NFT's id written in digits",
});

/** A pool's fee as the position manager names it: 10000 is 1%. */
const _FEE = Object.freeze({
  type: "integer",
  minimum: 0,
  maximum: 16777215,
  description:
    "a pool's fee in millionths of what is swapped, a whole number from 0 to 16777215",
});

/** The position's pool, as its ledger keeps it. */
const _POOL = Object.freeze({
  type: "object",
  description:
    "the position's pool: its address, its two coins and its fee, as a group of keys",
  properties: {
    address: K.address,
    token0: K.address,
    token1: K.address,
    fee: _FEE,
  },
  required: ["address", "token0", "token1", "fee"],
  additionalProperties: false,
});

/*-
 *  Each kind of entry: which way its coins went, the fields it holds
 *  beyond the ones every entry holds, and whether it may hold the coins'
 *  dollar value.
 */
const ENTRY_KINDS = Object.freeze({
  fromPosition: Object.freeze({ coins: "in", holds: { tokenId: _TOKEN_ID } }),
  intoPosition: Object.freeze({ coins: "out", holds: { tokenId: _TOKEN_ID } }),
  swappedAway: Object.freeze({ coins: "out", holds: {} }),
  swappedFor: Object.freeze({ coins: "in", holds: {} }),
  fromDeposit: Object.freeze({
    coins: "in",
    holds: { depositTxHash: _TX_HASH, depositBlock: _BLOCK },
    priced: true,
  }),
  fromAnotherPosition: Object.freeze({
    coins: "in",
    holds: { position: K.positionKey },
    priced: true,
  }),
  toAnotherPosition: Object.freeze({
    coins: "out",
    holds: { position: K.positionKey },
    priced: true,
  }),
  foundInWallet: Object.freeze({ coins: "in", holds: {} }),
  goneFromWallet: Object.freeze({ coins: "out", holds: {} }),
});

const _KIND_NAMES = Object.freeze(Object.keys(ENTRY_KINDS));

const _ENTRY = "an entry: one transfer of a group of coins, as a group of keys";

/**
 * One kind of entry's schema: the keys every entry holds, the kind's own,
 * and no others. Every key is required but `usd`.
 *
 * @param {string} name  The kind.
 * @returns {object}
 */
function _entryOf(name) {
  const kind = ENTRY_KINDS[name];
  const properties = {
    kind: { const: name, description: JSON.stringify(name) },
    block: _BLOCK,
    txHash: _TX_HASH,
    coin: K.address,
    amount: _AMOUNT,
    ...kind.holds,
  };
  const required = Object.keys(properties);
  if (kind.priced === true) properties.usd = K.usd;
  return {
    type: "object",
    description: _ENTRY,
    properties,
    required,
    additionalProperties: false,
  };
}

/** An entry: its kind picks the schema the rest of it is held to. */
const _ENTRY_SCHEMA = Object.freeze({
  type: "object",
  description: _ENTRY,
  required: ["kind"],
  properties: {
    kind: {
      enum: _KIND_NAMES,
      description: `one of ${_KIND_NAMES.join(", ")}`,
    },
  },
  allOf: _KIND_NAMES.map((name) => ({
    if: {
      type: "object",
      properties: { kind: { const: name } },
      required: ["kind"],
    },
    then: _entryOf(name),
  })),
});

/** A ledger file's JSON Schema (draft 2020-12). */
const LEDGER_SCHEMA = Object.freeze({
  type: "object",
  description:
    "a ledger: its layout's number, the last block it was built to, the position's pool, and its entries",
  properties: {
    schemaVersion: {
      const: LEDGER_SCHEMA_VERSION,
      description: `${LEDGER_SCHEMA_VERSION}, the number of the ledger's layout`,
    },
    lastBlock: _BLOCK,
    pool: _POOL,
    rebuildRequested: {
      const: true,
      description:
        "true, which marks the ledger to be built again from the blockchain",
    },
    entries: {
      type: "array",
      items: _ENTRY_SCHEMA,
      description: "a list of entries",
    },
  },
  required: ["schemaVersion", "lastBlock", "pool", "entries"],
  additionalProperties: false,
});

/** What a key the schema does not name is, in a wallet's waiting deposits. */
const _NOT_PART_OF_WAITING =
  "is not part of a wallet's deposits that wait for a position to use them";

/** A deposit that waits: its coin, what is left of it, and where it came from. */
const _WAITING_DEPOSIT = Object.freeze({
  type: "object",
  description:
    "a deposit that waits: its coin, what is left of it, its transaction and its block, as a group of keys",
  properties: {
    coin: K.address,
    amount: _AMOUNT,
    txHash: _TX_HASH,
    block: _BLOCK,
    usd: K.usd,
  },
  required: ["coin", "amount", "txHash", "block"],
  additionalProperties: false,
});

/** A deposit as it came in: its coin, its whole amount, and where from. */
const _RECEIVED_DEPOSIT = Object.freeze({
  type: "object",
  description:
    "a deposit as it came in: its coin, its whole amount, its transaction and its block, as a group of keys",
  properties: {
    coin: K.address,
    amount: _AMOUNT,
    txHash: _TX_HASH,
    block: _BLOCK,
  },
  required: ["coin", "amount", "txHash", "block"],
  additionalProperties: false,
});

/**
 * The JSON Schema (draft 2020-12) of a wallet's file of deposits that
 * wait. `usd` is what is left of the deposit's dollar value at its own
 * block's prices, left out while no price for it is known. `received` is
 * every deposit the wallet received, as it came in, from the first mint
 * the wallet's ledgers are built from.
 */
const WAITING_SCHEMA = Object.freeze({
  type: "object",
  description:
    "a wallet's deposits that wait: its layout's number, the last block it was built to, the deposits that wait, and every deposit as it came in",
  properties: {
    schemaVersion: {
      const: LEDGER_SCHEMA_VERSION,
      description: `${LEDGER_SCHEMA_VERSION}, the number of the layout`,
    },
    lastBlock: _BLOCK,
    deposits: {
      type: "array",
      items: _WAITING_DEPOSIT,
      description: "a list of deposits",
    },
    received: {
      type: "array",
      items: _RECEIVED_DEPOSIT,
      description: "a list of deposits as they came in",
    },
  },
  required: ["schemaVersion", "lastBlock", "deposits", "received"],
  additionalProperties: false,
});

/*-
 *  Each schema compiled, the first time a file of its kind is checked and
 *  kept from then on. Not as the module loads: a module's top level only
 *  declares.
 */
let _validate = null;
let _validateWaiting = null;

/**
 * Whether an entry's coins came into the position's coins in the wallet.
 *
 * @param {{kind: string}} entry  An entry the schema has passed.
 * @returns {boolean}  False for coins that went out.
 */
function coinsCameIn(entry) {
  return ENTRY_KINDS[entry.kind].coins === "in";
}

/**
 * Every problem with the order of a file's list: each one at or after the
 * block of the one before it, and none past the file's last block.
 *
 * @param {string} file  The file, as each line names it.
 * @param {{lastBlock: number}} value  A file's contents the schema has
 *   passed.
 * @param {{list: string, one: string, whose: string}} words  The list's
 *   key, what one of the list is, and whose last block it is, as a line
 *   words them.
 * @returns {string[]}
 */
function _orderProblems(file, value, { list, one, whose }) {
  const problems = [];
  let before = 0;
  value[list].forEach((item, i) => {
    if (item.block < before)
      problems.push(
        `${file} → ${list}[${i}].block must be at least ${before}, the block of the ${one} before it; it is ${item.block}`,
      );
    if (item.block > value.lastBlock)
      problems.push(
        `${file} → ${list}[${i}].block must be at most ${value.lastBlock}, ${whose} lastBlock; it is ${item.block}`,
      );
    before = Math.max(before, item.block);
  });
  return problems;
}

/** A ledger's entries, as a line about their order words them. */
const _ENTRIES = Object.freeze({
  list: "entries",
  one: "entry",
  whose: "the ledger's",
});

/** A wallet's waiting deposits, as a line about their order words them. */
const _DEPOSITS = Object.freeze({
  list: "deposits",
  one: "deposit",
  whose: "the file's",
});

/** A wallet's deposits as they came in, as a line about their order words them. */
const _RECEIVED = Object.freeze({
  list: "received",
  one: "deposit",
  whose: "the file's",
});

/**
 * Every place a ledger's entries take out more of a coin than they hold
 * by then: the first such entry for each coin.
 *
 * @param {string} file  The file, as each line names it.
 * @param {{entries: object[]}} ledger  A ledger the schema has passed.
 * @returns {string[]}
 */
function _balanceProblems(file, ledger) {
  const problems = [];
  const held = new Map();
  const short = new Set();
  ledger.entries.forEach((entry, i) => {
    const coin = entry.coin.toLowerCase();
    const amount = BigInt(entry.amount);
    const before = held.get(coin) ?? 0n;
    const after = coinsCameIn(entry) ? before + amount : before - amount;
    held.set(coin, after);
    if (after >= 0n || short.has(coin)) return;
    short.add(coin);
    problems.push(
      `${file} → entries[${i}].amount takes out more of ${entry.coin} than the entries before it hold: they hold ${before}, and it takes ${amount}`,
    );
  });
  return problems;
}

/**
 * Every problem with what a ledger file holds, each worded in full.
 *
 * @param {string} file  The file, as each line names it.
 * @param {*} value  What the file's JSON parsed to.
 * @returns {string[]}  Empty when it is a ledger.
 */
function ledgerContentProblems(file, value) {
  if (_validate === null) _validate = AJV.compile(LEDGER_SCHEMA);
  if (!_validate(value))
    return problemsFromErrors(file, _validate.errors, _NOT_PART);
  return [
    ..._orderProblems(file, value, _ENTRIES),
    ..._balanceProblems(file, value),
  ];
}

/**
 * Every problem with what a wallet's file of deposits that wait holds,
 * each worded in full.
 *
 * @param {string} file  The file, as each line names it.
 * @param {*} value  What the file's JSON parsed to.
 * @returns {string[]}  Empty when it holds what such a file holds.
 */
function waitingContentProblems(file, value) {
  if (_validateWaiting === null) _validateWaiting = AJV.compile(WAITING_SCHEMA);
  if (!_validateWaiting(value))
    return problemsFromErrors(
      file,
      _validateWaiting.errors,
      _NOT_PART_OF_WAITING,
    );
  return [
    ..._orderProblems(file, value, _DEPOSITS),
    ..._orderProblems(file, value, _RECEIVED),
  ];
}

module.exports = {
  LEDGER_SCHEMA_VERSION,
  LEDGER_SCHEMA,
  WAITING_SCHEMA,
  ENTRY_KINDS,
  coinsCameIn,
  ledgerContentProblems,
  waitingContentProblems,
};

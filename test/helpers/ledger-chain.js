"use strict";

/**
 * @file test/helpers/ledger-chain.js
 * @description A small faked chain for the tests of the LP Position
 *   Accounting Ledgers' reads: the transactions that moved coins into and
 *   out of one wallet, served as a node serves them.
 *
 *   A test adds transactions (`tx`), each a block, its sender, and its
 *   moves of coins. The chain keeps their `Transfer` logs, the wrapped
 *   native coin's `Deposit` and `Withdrawal` logs for a wrap and an
 *   unwrap, the position manager's `Transfer` of an NFT minted to the
 *   wallet (`mintNft`), its `Transfer` of the wrapped native coin it
 *   wrapped from a mint's native coin and paid the pool (`paidByManager`),
 *   each transaction's sender, and the wallet's
 *   balance of each coin after every block. `provider` answers `getLogs`,
 *   `getTransaction` and `getBlockNumber` from them, counting each
 *   request, and `ethersLib` is the slice of ethers the reads use: the
 *   real `id` and `zeroPadValue`, and a `Contract` whose `balanceOf`
 *   answers the wallet's balance as of a block, nothing for any other
 *   holder, and refuses to be built with no provider.
 */

const { id, zeroPadValue, toBeHex } = require("ethers");

const TRANSFER = id("Transfer(address,address,uint256)");
const WRAP = id("Deposit(address,uint256)");
const UNWRAP = id("Withdrawal(address,uint256)");

/** The zero address. */
const ZERO = "0x0000000000000000000000000000000000000000";

/** An address as a log's topic holds it. */
const pad = (address) => zeroPadValue(address, 32).toLowerCase();

/** An amount as a log's data holds it. */
const word = (amount) => "0x" + BigInt(amount).toString(16).padStart(64, "0");

/**
 * Whether a log's topics pass a filter's, as a node matches them: a null
 * slot passes any, and a slot that lists topics passes any of them.
 */
function _topicsMatch(topics, filter) {
  if (!filter) return true;
  return filter.every((f, i) =>
    f === null
      ? true
      : (Array.isArray(f) ? f : [f]).some(
          (one) => topics[i] === one.toLowerCase(),
        ),
  );
}

/**
 * Whether a log's contract passes a filter's address, as a node matches
 * it: none named passes any, and a list passes any it names.
 */
function _addressMatch(address, wanted) {
  if (wanted === undefined || wanted === null) return true;
  return (Array.isArray(wanted) ? wanted : [wanted]).some(
    (one) => one.toLowerCase() === address.toLowerCase(),
  );
}

/**
 * A faked chain for one wallet.
 *
 * @param {string} wallet  The wallet's address.
 * @returns {object}  `tx`, `holds`, `mintNft`, `paidByManager`, `hashOf`,
 *   `head`, `provider`, `ethersLib`, `requests` and `failNextRead`.
 */
function fakeChain(wallet) {
  const logs = [];
  const senders = new Map();
  /** The first transaction of each block, by the block. */
  const firstOfBlock = new Map();
  /** Each change to the wallet's balance of a coin: `[block, by]`. */
  const changes = new Map();
  const requests = { getLogs: 0, getTransaction: 0 };
  let head = 0;
  let made = 0;
  let failing = null;

  /**
   * The wallet's balance of a coin as of a block: every change up to it,
   * in whatever order the test added them.
   */
  function balanceAt(coin, block) {
    let balance = 0n;
    for (const [at, by] of changes.get(coin.toLowerCase()) ?? [])
      if (at <= block) balance += by;
    return balance;
  }

  /** Note a change in the wallet's balance of a coin at a block. */
  function change(coin, block, by) {
    const key = coin.toLowerCase();
    if (!changes.has(key)) changes.set(key, []);
    changes.get(key).push([block, by]);
  }

  /** One move's log, and its change to the wallet's balance. */
  function logOf(move, place) {
    const [coin, dir, amount, other] = move;
    const by =
      dir === "in" || dir === "wrap" ? BigInt(amount) : -BigInt(amount);
    change(coin, place.blockNumber, by);
    const topics = {
      in: () => [TRANSFER, pad(other), pad(wallet)],
      out: () => [TRANSFER, pad(wallet), pad(other)],
      wrap: () => [WRAP, pad(wallet)],
      unwrap: () => [UNWRAP, pad(wallet)],
    }[dir]();
    return { address: coin, topics, data: word(amount), ...place };
  }

  return {
    requests,

    /** The wallet's balance of a coin before any transaction. */
    holds(coin, amount) {
      change(coin, 0, BigInt(amount));
    },

    /**
     * A transaction: its block, who sent it, and its moves, each
     * `[coin, "in" | "out", amount, the other address]` or
     * `[coin, "wrap" | "unwrap", amount]`. Answers its hash.
     */
    tx(block, sender, moves, { txIndex = 0 } = {}) {
      const transactionHash = "0x" + String(++made).padStart(64, "0");
      senders.set(transactionHash, sender);
      if (!firstOfBlock.has(block)) firstOfBlock.set(block, transactionHash);
      head = Math.max(head, block);
      moves.forEach((move, index) =>
        logs.push(
          logOf(move, {
            blockNumber: block,
            transactionHash,
            transactionIndex: txIndex,
            index,
          }),
        ),
      );
      return transactionHash;
    },

    /**
     * The position manager's mint of an NFT to the wallet, in a
     * transaction the test added: its `Transfer` from the zero address,
     * the NFT's id in its last topic.
     */
    mintNft(transactionHash, block, tokenId, manager) {
      logs.push({
        address: manager,
        topics: [
          TRANSFER,
          pad(ZERO),
          pad(wallet),
          zeroPadValue(toBeHex(BigInt(tokenId)), 32),
        ],
        data: "0x",
        blockNumber: block,
        transactionHash,
        transactionIndex: 0,
        index: 99,
      });
    },

    /**
     * The position manager's payment of the wrapped native coin to an
     * address, in a transaction the test added, as a mint that paid that
     * coin in the native coin makes: the manager wrapped what the
     * transaction carried. No move of the wallet's, so its balance stays.
     */
    paidByManager(transactionHash, block, coin, manager, to, amount) {
      logs.push({
        address: coin,
        topics: [TRANSFER, pad(manager), pad(to)],
        data: word(amount),
        blockNumber: block,
        transactionHash,
        transactionIndex: 0,
        index: 98,
      });
    },

    /** The hash of the first transaction the test added at a block. */
    hashOf(block) {
      return firstOfBlock.get(block);
    },

    /** The chain's head: its last block with a transaction. */
    head() {
      return head;
    },

    /** Make the next read of logs fail, as a refused query does. */
    failNextRead(message = "query refused") {
      failing = message;
    },

    provider: {
      getBlockNumber: async () => head,
      async getLogs(filter) {
        requests.getLogs++;
        if (failing !== null) {
          const message = failing;
          failing = null;
          throw new Error(message);
        }
        return logs.filter(
          (l) =>
            _addressMatch(l.address, filter.address) &&
            l.blockNumber >= filter.fromBlock &&
            l.blockNumber <= filter.toBlock &&
            _topicsMatch(l.topics, filter.topics),
        );
      },
      async getTransaction(hash) {
        requests.getTransaction++;
        return senders.has(hash) ? { hash, from: senders.get(hash) } : null;
      },
    },

    ethersLib: {
      id,
      zeroPadValue,
      /*-
       *  As a node answers: the balance of the holder asked about, which
       *  for any address but the wallet is nothing here, and only for a
       *  contract built with a provider to read through.
       */
      Contract: class {
        constructor(address, _abi, provider) {
          if (typeof provider?.getBlockNumber !== "function")
            throw new Error("a contract needs a provider to read through");
          this._coin = address;
        }
        async balanceOf(holder, opts = {}) {
          if (String(holder).toLowerCase() !== wallet.toLowerCase()) return 0n;
          return balanceAt(this._coin, opts.blockTag ?? head);
        }
      },
    },
  };
}

module.exports = { fakeChain, ZERO };

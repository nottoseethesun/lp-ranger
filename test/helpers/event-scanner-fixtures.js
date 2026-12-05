"use strict";

/**
 * @file test/helpers/event-scanner-fixtures.js
 * @description What the event scanner's tests share
 *   (test/event-scanner.test.js, test/event-scanner-cache.test.js): a
 *   wallet and a position manager, a provider and an ethers stand-in that
 *   serve NFT `Transfer` events, a cache store kept in memory, and the
 *   scan's options. Pure: it loads no module of the app, so a test sets
 *   up its settings before it loads the scanner.
 */

const WALLET = "0xABCDEF0000000000000000000000000000000001";
const POS_MGR = "0x1234560000000000000000000000000000000099";
const ZERO = "0x0000000000000000000000000000000000000000";
const BASE_TS = 1_700_000_000;

/** A provider at a head block, each block's time `base` plus its number. */
function mkProvider(block = 1_000_000, base = BASE_TS) {
  return {
    getBlockNumber: async () => block,
    getBlock: async (n) => ({ timestamp: base + n }),
  };
}

/** An NFT `Transfer` event as ethers' `queryFilter` answers one. */
function mkEvent(from, to, tokenId, block, tx, idx = 0) {
  return {
    args: [from, to, { toString: () => tokenId }],
    blockNumber: block,
    transactionHash: tx,
    index: idx,
  };
}

/** An ethers stand-in whose position manager serves these transfers. */
function mkEthers(inEv = [], outEv = []) {
  return {
    Contract: class {
      constructor() {
        this.filters = {
          Transfer: (f, t) => ({ _from: f, _to: t, topics: [] }),
        };
        this.queryFilter = async (filter) =>
          filter._from === null ? inEv : outEv;
      }
    },
  };
}

/** An ethers stand-in that serves no transfer, noting each first block asked. */
function rangeRecordingEthers(ranges) {
  return {
    Contract: class {
      constructor() {
        this.filters = {
          Transfer: (f, t) => ({ _from: f, _to: t, topics: [] }),
        };
        this.queryFilter = async (_f, from) => {
          ranges.push(from);
          return [];
        };
      }
    },
  };
}

/** A cache store kept in memory, its map open to the test as `_store`. */
function mkCache() {
  const s = new Map();
  return {
    _store: s,
    async get(k) {
      return s.get(k) ?? null;
    },
    async set(k, v) {
      s.set(k, v);
    },
  };
}

/** The scan's options, with `extra` laid on. */
const scanOpts = (extra = {}) => ({
  positionManagerAddress: POS_MGR,
  walletAddress: WALLET,
  maxYears: 1,
  /*- Wide windows keep these fixtures to a handful of RPC calls.  This
   *  is a test-only override: shipped scans use getLogsChunkSize, which
   *  is sized to clear real endpoint caps. */
  chunkSize: 50_000,
  ...extra,
});

/** An NFT leaving the wallet, and one minted to it. */
const wOut = (id, block, tx) =>
  mkEvent(WALLET.toLowerCase(), ZERO, id, block, tx);
const wIn = (id, block, tx) =>
  mkEvent(ZERO, WALLET.toLowerCase(), id, block, tx);

module.exports = {
  WALLET,
  POS_MGR,
  ZERO,
  BASE_TS,
  mkProvider,
  mkEvent,
  mkEthers,
  rangeRecordingEthers,
  mkCache,
  scanOpts,
  wOut,
  wIn,
};

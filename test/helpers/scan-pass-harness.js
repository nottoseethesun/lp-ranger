"use strict";

/**
 * @file test/helpers/scan-pass-harness.js
 * @description One scan pass (`_scanAndReconstruct`, src/bot/bot-recorder.js)
 *   with its surroundings stood in for, shared by the tests that drive a
 *   whole pass (test/bot-recorder-scan-and-reconstruct.test.js,
 *   test/bot-recorder-scan-rebalance-figures.test.js).
 *
 *   The lifetime scan and its read are real. Around them: the shared
 *   lifetime harness (test/helpers/bot-recorder-lifetime-mocks.js), the
 *   event scan, which returns a fixed chain, a stand-in for epoch
 *   reconstruction that records what it was given, a recording batched
 *   read, a stand-in for the pool's event cache that records what is
 *   written to it, and a stand-in for the build of the wallet's LP
 *   Position Accounting Ledgers, the lifetime scan's first step, which
 *   records each build and answers that the ledgers are up to date (its
 *   own tests are test/lp-position-accounting-ledger-build*.test.js), and
 *   a stand-in for the read of the HODL baseline from the chain, which
 *   records each read and puts a baseline on the bot state as the real
 *   one does (src/bot/hodl-baseline.js).
 *
 *   What the stand-ins saw is kept on `run`, one object that every
 *   `load` empties and fills again, so a test file reads it by name.
 */

const Module = require("node:module");
const { emptyEvents } = require("../../src/bot/nft-events-batch");
const { collectTokenIds } = require("../../src/bot/bot-recorder-scan-helpers");
const {
  state,
  installMocks,
  makeBotState,
} = require("./bot-recorder-lifetime-mocks");

const POOL_FLOOR = 100;
/*-
 *  The wallet, as a position's key holds one: the pass names the
 *  position's ledger with it.
 */
const WALLET = "0x1111111111111111111111111111111111111111";
const SAVED = {
  compoundedAmount0: 12.5,
  compoundedAmount1: 40,
};

/*-
 *  The epoch cache's Lifetime results as a completed scan leaves them:
 *  the pool's address, and no addition another wallet paid for.
 */
const COUNTED = Object.freeze({ poolAddress: "0xPOOL", deposits: [] });

/**
 * The chain with its rebalance to #300 waiting for its Activity Log
 * figures, as a stop during an earlier pass's last step leaves it.
 */
function waitingChain() {
  const chain = scannedChain();
  chain[0].txHash = "0xR1";
  Object.assign(chain[1], { txHash: "0xR2", figuresDue: true });
  return chain;
}

/** #100 → #200 → #300, as the event scan finds it. */
function scannedChain() {
  return Object.assign(
    [
      {
        oldTokenId: "100",
        newTokenId: "200",
        blockNumber: 5_000,
        timestamp: 1,
      },
      {
        oldTokenId: "200",
        newTokenId: "300",
        blockNumber: 6_000,
        timestamp: 2,
      },
    ],
    { firstMintBlockNumber: 4_000 },
  );
}

/** What the stand-ins saw in the pass the last `load` made ready. */
const run = {};

/** The HODL baseline the stand-in for its read from the chain gives. */
const READ_BASELINE = Object.freeze({
  entryValue: 1177.33,
  hodlAmount0: 538689.3912,
  hodlAmount1: 1170888.7286,
  mintDate: "2026-11-22",
  mintTimestamp: 1795390315,
  mintGasWei: "0",
});

/**
 * Load `_scanAndReconstruct` with the pass's surroundings stubbed.
 *
 * @param {object} mode
 * @param {() => Array} [mode.found]  What the event scan finds.
 * @param {boolean} [mode.scanFails]  Whether the event scan throws.
 * @param {boolean} [mode.epochReads]  Whether reconstruction asks for the
 *   shared read, as it does when epochs are missing.
 * @param {Function} [mode.afterEpochs]  Runs as reconstruction finishes.
 * @param {number} [mode.failReads]  Batched reads to fail first.
 * @param {object} [mode.ledgers]  What the ledgers' build answers; that
 *   they are up to date unless named.
 */
function load(mode) {
  for (const key of Object.keys(run)) delete run[key];
  Object.assign(run, {
    reads: [],
    ownEpochReads: 0,
    epochCalls: [],
    epochEvents: null,
    epochError: null,
    cacheWrites: [],
    ledgerBuilds: [],
    baselineReads: [],
  });
  let failures = mode.failReads || 0;
  const stubs = {
    "./lp-position-accounting-ledger-build": {
      buildWalletLedgers: async (o) => {
        run.ledgerBuilds.push(o);
        return mode.ledgers ?? { upToDate: true };
      },
    },
    "./hodl-baseline": {
      initHodlBaseline: async (provider, ethersLib, pos, botState, update) => {
        run.baselineReads.push({
          provider,
          ethersLib,
          tokenId: pos.tokenId,
          botState,
          revaluedBefore: state.baselineRevalued,
        });
        botState.hodlBaseline = { ...READ_BASELINE };
        update({ hodlBaseline: botState.hodlBaseline });
      },
    },
    "./rebalancer-pools": {
      /*- With the coins' decimals, as the real pool state gives them and
       *  `position()` holds them: a full rescan that classifies compounds,
       *  as after Reload Current Position, checks them first. */
      getPoolState: async () => ({
        poolAddress: "0xPOOL",
        decimals0: 18,
        decimals1: 18,
      }),
    },
    "./pool-scanner": {
      scanPoolHistory: async (_p, _e, opts) => {
        if (mode.scanFails) throw new Error("simulated event scan failure");
        const found = (mode.found || scannedChain)();
        await opts.computeFromHistoricalPrices?.(found);
        return found;
      },
      updateCachedEvents: async (_p, _w, finished) => {
        run.cacheWrites.push(finished);
      },
    },
    "./epoch-reconstructor": {
      reconstructEpochs: async (o) => {
        run.epochCalls.push(o);
        /*-
         *  Without a shared read, the real reconstructor reads the
         *  closed NFTs' histories itself: counted, so a pass that reads
         *  twice shows it.
         */
        if (mode.epochReads && !o.readChainEvents) run.ownEpochReads += 1;
        if (mode.epochReads && o.readChainEvents) {
          try {
            run.epochEvents = await o.readChainEvents();
          } catch (err) {
            run.epochError = err;
          }
        }
        mode.afterEpochs?.();
        return 0;
      },
    },
    "./bot-recorder-scan-helpers": {
      collectTokenIds,
      fetchAllNftEvents: async (ids, fromBlock, _mintBlocks, opts) => {
        run.reads.push({ ids: [...ids], fromBlock, opts });
        if (failures > 0) {
          failures -= 1;
          throw new Error("simulated read failure");
        }
        return new Map([...ids].map((id) => [id, emptyEvents()]));
      },
    },
  };
  installMocks();
  /*-
   *  TEST-ONLY global swap: bot-recorder.js takes the pool reader, the
   *  pool scanner, the epoch reconstructor and its other helpers by
   *  `require` as it loads, and `_scanAndReconstruct` takes none of them
   *  as a parameter. This swap sits on top of the shared mocks' own
   *  (`installMocks`), and `restoreMocks` puts the original back after
   *  each test.
   */
  const harnessRequire = Module.prototype.require;
  Module.prototype.require = function (id) {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    return harnessRequire.apply(this, arguments);
  };
  const file = require.resolve("../../src/bot/bot-recorder");
  delete require.cache[file];
  try {
    return require(file)._scanAndReconstruct;
  } finally {
    delete require.cache[file];
  }
}

const position = () => ({
  tokenId: "300",
  token0: "0xA",
  token1: "0xB",
  fee: 3000,
  decimals0: 18,
  decimals1: 18,
  token0Symbol: "A",
  token1Symbol: "B",
});

/**
 * Run one pass; returns the bot's events array after it. State updates
 * land on `botState`, as the server's update callback applies them.
 *
 * @param {object} [o]
 * @param {object} [o.epochKey]  Absent when no P&L tracker could start.
 */
async function pass(scan, pos, botState, { epochKey = "epoch-key" } = {}) {
  const events = [];
  await scan(
    {},
    {},
    WALLET,
    pos,
    null,
    events,
    (patch) => Object.assign(botState, patch),
    null,
    null,
    botState,
    epochKey,
  );
  return events;
}

/** A bot state with nothing saved: every lifetime result is missing. */
function coldState() {
  state.cachedHodl = null;
  return makeBotState({});
}

/** A restart's state: every Lifetime figure saved, nothing to compute. */
function savedState() {
  state.cachedHodl = { ...COUNTED, deposits: [] };
  return makeBotState(SAVED);
}

module.exports = {
  POOL_FLOOR,
  WALLET,
  SAVED,
  COUNTED,
  READ_BASELINE,
  waitingChain,
  scannedChain,
  run,
  load,
  position,
  pass,
  coldState,
  savedState,
};

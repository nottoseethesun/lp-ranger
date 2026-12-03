"use strict";

/**
 * @file test/earlier-drain.test.js
 * @description What a rebalance that found its NFT already empty counts as
 *   collected: what that NFT gave back at its drain, read from the chain
 *   (src/bot/earlier-drain.js).
 *
 *   An earlier attempt drained the NFT and stopped, and the rebalance
 *   that later goes through reads the wallet in place of a drain. Left
 *   at that, the closing period's exit value is the wallet's whole
 *   balance of the two coins. The case here is made up, in the shape of
 *   one that happened: NFT #100001 was out of range and held one coin
 *   only; its drain gave back 300,000 of token0 and 80,000 of token1 in
 *   fees; the attempt swapped 120,500 of token0 away and stopped before
 *   its mint; and the wallet held 180,000 and 290,000,000 as the
 *   rebalance that minted #100002 began.
 *
 *   The module's reads of the chain are stood in for; nothing here
 *   reaches an endpoint.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const { _setSinkForTests } = require("../src/lib/log");
const { finalCollectOf } = require("../src/bot/position-history-scan-helpers");

const HELPERS = require.resolve("../src/bot/position-history-scan-helpers");
const EARLIER = require.resolve("../src/bot/earlier-drain");
const REBALANCER = require.resolve("../src/bot/rebalancer");
const RECORDER = require.resolve("../src/bot/bot-recorder");
const LOG = require.resolve("../src/bot/rebalance-log");
const TELEGRAM = require.resolve("../src/lib/telegram-notifications/telegram");
const PNL = require.resolve("../src/bot/bot-pnl-updater");
const CYCLE = require.resolve("../src/bot/bot-cycle");

const TOKEN0 = "0x" + "c0".repeat(20);
const TOKEN1 = "0x" + "c1".repeat(20);
/** One whole coin of each token, in its smallest unit. */
const ONE_0 = 10n ** 8n;
const ONE_1 = 10n ** 18n;

/** The mint of NFT #100001, its drain, and the mint of #100002. */
const OLD_MINT_BLOCK = 5000;
const DRAIN_BLOCK = 9000;
const NEW_MINT_BLOCK = 9400;
/** The pool's floor, where a read starts when no mint is named. */
const POOL_FLOOR = 4000;

/** What the NFT gave back at its drain, in each token's smallest unit. */
const GAVE_BACK = Object.freeze({
  amount0: 300_000n * ONE_0,
  amount1: 80_000n * ONE_1,
});

/** The wallet as the last rebalance began, in each token's smallest unit. */
const WALLET_AT_START = Object.freeze({
  amount0: 180_000n * ONE_0,
  amount1: 290_000_000n * ONE_1,
});

/** The two coins' prices at the mint: $600.06 gave back, $592.00 in the wallet. */
const PRICES = Object.freeze({ price0: 0.002, price1: 0.0000008 });

/**
 * The NFT's history as the chain gave it: two of its compounds' collects,
 * then the drain, whose Collect is the last.
 */
function nftHistory() {
  return {
    collectEvents: [
      {
        blockNumber: 6000,
        txHash: "0xc011ec7a",
        amount0: 400n * ONE_0,
        amount1: 1_000_000n * ONE_1,
      },
      {
        blockNumber: 8000,
        txHash: "0xc011ec7b",
        amount0: 900n * ONE_0,
        amount1: 950_000n * ONE_1,
      },
      { blockNumber: DRAIN_BLOCK, txHash: "0xd7a1", ...GAVE_BACK },
    ],
    dlEvents: [
      {
        blockNumber: DRAIN_BLOCK,
        txHash: "0xd7a1",
        amount0: 299_600n * ONE_0,
        amount1: 0n,
      },
    ],
  };
}

/** The position's rebalance events, which name #100001's mint block. */
const EVENTS = Object.freeze([
  { oldTokenId: "100000", newTokenId: "100001", blockNumber: OLD_MINT_BLOCK },
]);

/** The result of the rebalance that found #100001 empty and minted #100002. */
function emptiedResult() {
  const wallet = { amount0: 180000, amount1: 290000000 };
  return {
    success: true,
    oldTokenId: 100001n,
    newTokenId: 100002n,
    blockNumber: NEW_MINT_BLOCK,
    txHashes: ["0xswap", "0xmint"],
    token0: TOKEN0,
    token1: TOKEN1,
    decimals0: 8,
    decimals1: 18,
    amount0Collected: WALLET_AT_START.amount0,
    amount1Collected: WALLET_AT_START.amount1,
    amount0Minted: 158_000n * ONE_0,
    amount1Minted: 344_000_000n * ONE_1,
    gasCostWei: 0n,
    walletReadings: {
      beforeDrain: wallet,
      afterDrain: wallet,
      atStart: wallet,
      beforeMint: { amount0: 158000, amount1: 344000000 },
    },
  };
}

/**
 * Load a module with chosen exports of its dependencies replaced, then
 * put the real exports back, as test/rebalance-success-alert.test.js does.
 * The search's module is loaded fresh too, so it takes the stand-ins.
 */
function loadWith(target, stand) {
  const saved = {};
  for (const [p, over] of Object.entries(stand)) {
    const real = require(p);
    saved[p] = require.cache[p].exports;
    require.cache[p].exports = { ...real, ...over };
  }
  delete require.cache[EARLIER];
  delete require.cache[target];
  try {
    return require(target);
  } finally {
    for (const p of Object.keys(saved)) require.cache[p].exports = saved[p];
    delete require.cache[EARLIER];
    delete require.cache[target];
  }
}

/** Capture the log's lines, as an operator reads them, until `restore`. */
function captureLog() {
  const lines = [];
  const restore = _setSinkForTests({
    log: (...a) => lines.push(format(...a)),
    warn: (...a) => lines.push(format(...a)),
  });
  return { lines, restore };
}

/** Stand-ins for the two reads, recording what each was asked. */
function reads(over = {}) {
  const asked = { history: [], floor: [] };
  const stand = {
    scanCollectAndDrain: async (tokenId, _provider, from) => {
      asked.history.push({ tokenId, from });
      return nftHistory();
    },
    resolveScanFromBlock: async (_provider, _ethers, tokenId) => {
      asked.floor.push(tokenId);
      return POOL_FLOOR;
    },
    ...over,
  };
  return { asked, stand };
}

describe("a rebalance that found its NFT already empty", () => {
  it("counts the NFT's final Collect as collected, read from the NFT's own mint", async () => {
    const { asked, stand } = reads();
    const { applyEarlierDrain } = loadWith(EARLIER, { [HELPERS]: stand });
    const result = emptiedResult();
    const log = captureLog();
    try {
      await applyEarlierDrain(result, { events: EVENTS, ctx: "the pair" });
    } finally {
      log.restore();
    }
    assert.equal(result.amount0Collected, GAVE_BACK.amount0);
    assert.equal(result.amount1Collected, GAVE_BACK.amount1);
    assert.deepEqual(asked.history, [
      { tokenId: "100001", from: OLD_MINT_BLOCK },
    ]);
    // The events named the mint, so the pool's floor was not looked up.
    assert.deepEqual(asked.floor, []);
    const told = log.lines.filter((l) => l.includes("already empty"));
    assert.equal(told.length, 1);
    assert.match(told[0], /NFT #100001/);
    assert.match(told[0], /at block 9000/);
    assert.match(told[0], /gave back 300000 .* and 80000 /);
  });

  it("reads from the pool's floor when the events do not name the NFT's mint", async () => {
    const { asked, stand } = reads();
    const { applyEarlierDrain } = loadWith(EARLIER, { [HELPERS]: stand });
    const result = emptiedResult();
    const log = captureLog();
    try {
      await applyEarlierDrain(result, { events: undefined, ctx: "the pair" });
    } finally {
      log.restore();
    }
    assert.deepEqual(asked.floor, ["100001"]);
    assert.deepEqual(asked.history, [{ tokenId: "100001", from: POOL_FLOOR }]);
    assert.equal(result.amount0Collected, GAVE_BACK.amount0);
  });

  it("leaves the wallet's coins, and says so, when the history cannot be read", async () => {
    const { stand } = reads({ scanCollectAndDrain: async () => null });
    const { applyEarlierDrain } = loadWith(EARLIER, { [HELPERS]: stand });
    const result = emptiedResult();
    const log = captureLog();
    try {
      await applyEarlierDrain(result, { events: EVENTS, ctx: "the pair" });
    } finally {
      log.restore();
    }
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.equal(result.amount1Collected, WALLET_AT_START.amount1);
    const told = log.lines.filter((l) => l.includes("could not be read"));
    assert.equal(told.length, 1);
    assert.match(told[0], /NFT #100001/);
    assert.match(told[0], /Re-scan Prices/);
  });

  it("leaves them, and does not throw, when the floor's lookup fails", async () => {
    const { stand } = reads({
      resolveScanFromBlock: async () => {
        throw new Error("endpoint down");
      },
    });
    const { applyEarlierDrain } = loadWith(EARLIER, { [HELPERS]: stand });
    const result = emptiedResult();
    const log = captureLog();
    try {
      await applyEarlierDrain(result, { events: undefined, ctx: "the pair" });
    } finally {
      log.restore();
    }
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.ok(log.lines.some((l) => l.includes("endpoint down")));
  });
});

describe("a rebalance that drained its NFT itself", () => {
  it("is left as it is, and nothing is read for it", async () => {
    const unexpected = async () => {
      throw new Error("no read is due for a rebalance that drained");
    };
    const { applyEarlierDrain } = loadWith(EARLIER, {
      [HELPERS]: {
        scanCollectAndDrain: unexpected,
        resolveScanFromBlock: unexpected,
      },
    });
    const result = emptiedResult();
    delete result.walletReadings.atStart;
    const log = captureLog();
    try {
      await applyEarlierDrain(result, { events: EVENTS, ctx: "the pair" });
    } finally {
      log.restore();
    }
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.deepEqual(log.lines, []);
  });
});

describe("the step that records a rebalance", () => {
  /** The cycle's view of the position whose NFT was found empty. */
  function cycleDeps() {
    return {
      signer: { getAddress: async () => "0x" + "11".repeat(20) },
      address: "0x" + "11".repeat(20),
      position: {
        tokenId: "100001",
        token0: TOKEN0,
        token1: TOKEN1,
        fee: 10000,
        liquidity: "0",
        tickLower: -600,
        tickUpper: 600,
      },
      throttle: {
        recordRebalance() {},
        getState: () => ({ dailyCount: 1 }),
      },
      _botState: {},
      _rebalanceEvents: [...EVENTS],
      _getConfig: () => undefined,
      updateBotState: () => {},
    };
  }

  /** The cycle, with the rebalance, its records and the reads stood in for. */
  function loadCycle(stand, logged, residuals) {
    return loadWith(CYCLE, {
      [HELPERS]: stand,
      [REBALANCER]: { executeRebalance: async () => emptiedResult() },
      [LOG]: { appendLog: (result) => logged.push({ ...result }) },
      [RECORDER]: {
        _closePnlEpoch: async () => {},
        _recordResidual: (_deps, result) =>
          residuals.push(result.amount0Collected),
        _applyRebalanceResult: () => {},
      },
      [PNL]: { fetchTokenPrices: async () => ({ ...PRICES }) },
      [TELEGRAM]: { notify: () => {} },
    });
  }

  it("works the exit value out from what the NFT gave back, before anything is recorded", async () => {
    const logged = [];
    const residuals = [];
    const { stand } = reads();
    const { _executeAndRecord } = loadCycle(stand, logged, residuals);
    const log = captureLog();
    let out;
    try {
      out = await _executeAndRecord(cycleDeps(), {});
    } finally {
      log.restore();
    }
    assert.equal(out.rebalanced, true);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].amount0Collected, GAVE_BACK.amount0);
    assert.equal(logged[0].amount1Collected, GAVE_BACK.amount1);
    /*-
     *  300,000 at $0.002 and 80,000 at $0.0000008: what the NFT gave
     *  back. The wallet as the rebalance began was worth $592.00, which
     *  is what the exit value was before.
     */
    assert.equal(logged[0].exitValueUsd.toFixed(2), "600.06");
    // The wallet-leftover record is worked out from the same coins.
    assert.deepEqual(residuals, [GAVE_BACK.amount0]);
  });

  it("keeps the wallet's coins when the NFT's history cannot be read", async () => {
    const logged = [];
    const { stand } = reads({ scanCollectAndDrain: async () => null });
    const { _executeAndRecord } = loadCycle(stand, logged, []);
    const log = captureLog();
    try {
      await _executeAndRecord(cycleDeps(), {});
    } finally {
      log.restore();
    }
    assert.equal(logged[0].amount0Collected, WALLET_AT_START.amount0);
    assert.equal(logged[0].exitValueUsd.toFixed(2), "592.00");
  });
});

describe("an NFT's final Collect", () => {
  it("is the last of its Collects in chain order, the drain's", () => {
    const final = finalCollectOf(nftHistory());
    assert.equal(final.blockNumber, DRAIN_BLOCK);
    assert.equal(final.amount0, GAVE_BACK.amount0);
  });

  it("is undefined for a history that holds none", () => {
    const none = finalCollectOf({ collectEvents: [], dlEvents: [] });
    assert.equal(none, undefined);
  });
});

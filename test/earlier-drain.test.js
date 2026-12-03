"use strict";

/**
 * @file test/earlier-drain.test.js
 * @description What a rebalance that found its NFT already empty takes
 *   from the chain as soon as it has minted (src/bot/earlier-drain.js):
 *   what that NFT gave back at its drain, as the coins collected, and the
 *   wallet around that drain, for its Activity Log entry.
 *
 *   An earlier attempt drained the NFT and stopped, and the rebalance
 *   that later goes through reads the wallet in place of a drain. Left
 *   at that, the closing period's exit value is the wallet's whole
 *   balance of the two coins, and the entry's figures leave the earlier
 *   attempt's swaps out. The case here is made up, in the shape of one
 *   that happened: NFT #100001 was out of range and held token0 only;
 *   the wallet held 500 and 600,000 before its drain, which gave back
 *   300,000 of token0 and 80,000 of token1 in fees; the attempt swapped
 *   120,500 of token0 away and stopped before its mint; and the wallet
 *   held 180,000 and 290,000,000 as the rebalance that minted #100002
 *   began.
 *
 *   The module's reads of the chain are stood in for; nothing here
 *   reaches an endpoint.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const { _setSinkForTests } = require("../src/lib/log");
const { setTokenSymbol } = require("../src/lib/token-symbol-cache");
const { finalCollectOf } = require("../src/bot/position-history-scan-helpers");

const HELPERS = require.resolve("../src/bot/position-history-scan-helpers");
const WALLET_READS = require.resolve("../src/bot/liquidity-pair-details");
const EARLIER = require.resolve("../src/bot/earlier-drain");
const REBALANCER = require.resolve("../src/bot/rebalancer");
const RECORDER = require.resolve("../src/bot/bot-recorder");
const LOG = require.resolve("../src/bot/rebalance-log");
const TELEGRAM = require.resolve("../src/lib/telegram-notifications/telegram");
const PNL = require.resolve("../src/bot/bot-pnl-updater");
const CYCLE = require.resolve("../src/bot/bot-cycle");

const TOKEN0 = "0x" + "c0".repeat(20);
const TOKEN1 = "0x" + "c1".repeat(20);
const WALLET = "0x" + "11".repeat(20);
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

/** The wallet at the end of the block before the drain, and of the drain's. */
const WALLET_BY_BLOCK = Object.freeze({
  [DRAIN_BLOCK - 1]: { amount0: 500n * ONE_0, amount1: 600_000n * ONE_1 },
  [DRAIN_BLOCK]: { amount0: 300_500n * ONE_0, amount1: 680_000n * ONE_1 },
});

/** The wallet as the last rebalance began, in each token's smallest unit. */
const WALLET_AT_START = Object.freeze({
  amount0: 180_000n * ONE_0,
  amount1: 290_000_000n * ONE_1,
});
/** The same, and the wallet before the mint, in whole coins. */
const AT_START = Object.freeze({ amount0: 180000, amount1: 290000000 });
const BEFORE_MINT = Object.freeze({ amount0: 158000, amount1: 344000000 });

/** The two coins' prices at the mint: $600.06 gave back, $592.00 in the wallet. */
const PRICES = Object.freeze({ price0: 0.002, price1: 0.0000008 });

/**
 * The NFT's newest events as the read from the head down gives them. One
 * window held them all: two of its compounds' collects, then the drain,
 * whose Collect is the last.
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
  return {
    success: true,
    oldTokenId: 100001n,
    newTokenId: 100002n,
    blockNumber: NEW_MINT_BLOCK,
    txHashes: ["0xswap", "0xmint"],
    wallet: WALLET,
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
      beforeDrain: AT_START,
      afterDrain: AT_START,
      atStart: AT_START,
      beforeMint: BEFORE_MINT,
    },
  };
}

/** The readings such a result holds while no drain has been found. */
const AS_IT_BEGAN = Object.freeze({
  beforeDrain: AT_START,
  afterDrain: AT_START,
  atStart: AT_START,
  beforeMint: BEFORE_MINT,
});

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

/**
 * Stand-ins for the search's reads of the chain, recording what each was
 * asked: the NFT's newest events, the pool's floor, and the wallet at a
 * block. The read from the head down is tested on its own, against a
 * node (test/nft-events-newest.test.js).
 * @param {object} [over]  Reads to replace, by name.
 * @returns {{asked: object, stand: object}}  `stand` by module path.
 */
function reads(over = {}) {
  const asked = { history: [], floor: [], balances: [] };
  const all = {
    scanNewestCollectAndDrain: async (tokenId, _provider, from) => {
      asked.history.push({ tokenId, from });
      return nftHistory();
    },
    resolveScanFromBlock: async (_provider, _ethers, tokenId) => {
      asked.floor.push(tokenId);
      return POOL_FLOOR;
    },
    readBalanceUnitsAt: async ({ tokenAddress, wallet, blockTag }) => {
      asked.balances.push({ wallet, blockTag });
      const held = WALLET_BY_BLOCK[blockTag];
      return tokenAddress === TOKEN0 ? held.amount0 : held.amount1;
    },
    ...over,
  };
  const { readBalanceUnitsAt, ...helpers } = all;
  return {
    asked,
    stand: { [HELPERS]: helpers, [WALLET_READS]: { readBalanceUnitsAt } },
  };
}

/** Run the search on a result with the given stand-ins, and its log. */
async function searchBack(stand, result, events) {
  const { applyEarlierDrain } = loadWith(EARLIER, stand);
  const log = captureLog();
  try {
    await applyEarlierDrain(result, { events, ctx: "the pair" });
  } finally {
    log.restore();
  }
  return log.lines;
}

describe("a rebalance that found its NFT already empty", () => {
  it("counts the NFT's final Collect as collected, read from the NFT's own mint", async () => {
    const { asked, stand } = reads();
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, GAVE_BACK.amount0);
    assert.equal(result.amount1Collected, GAVE_BACK.amount1);
    assert.deepEqual(asked.history, [
      { tokenId: "100001", from: OLD_MINT_BLOCK },
    ]);
    // The events named the mint, so the pool's floor was not looked up.
    assert.deepEqual(asked.floor, []);
    const told = lines.filter((l) => l.includes("already empty"));
    assert.equal(told.length, 1);
    assert.match(told[0], /NFT #100001/);
    assert.match(told[0], /at block 9000/);
    // No symbol is cached for these tokens: each goes by its short address.
    assert.match(
      told[0],
      /gave back 300000 0xc0c0…0c0 and 80000 0xc1c1…1c1, which/,
    );
  });

  it("names each coin by its token's symbol when one is cached", async () => {
    const withSymbols = {
      ...emptiedResult(),
      token0: "0x" + "d0".repeat(20),
      token1: "0x" + "d1".repeat(20),
    };
    setTokenSymbol(withSymbols.token0, "AAA");
    setTokenSymbol(withSymbols.token1, "BBB");
    const { stand } = reads({
      scanNewestCollectAndDrain: async () => ({
        ...nftHistory(),
        dlEvents: [],
      }),
    });
    const lines = await searchBack(stand, withSymbols, EVENTS);
    const told = lines.filter((l) => l.includes("already empty"));
    assert.match(told[0], /gave back 300000 AAA and 80000 BBB, which/);
  });

  it("keeps the wallet around the drain, with the drain's block, for the entry's figures", async () => {
    const { asked, stand } = reads();
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.deepEqual(result.walletReadings, {
      beforeDrain: { amount0: 500, amount1: 600000 },
      afterDrain: { amount0: 300500, amount1: 680000 },
      atStart: AT_START,
      beforeMint: BEFORE_MINT,
      drainBlock: DRAIN_BLOCK,
    });
    // Each coin, at the end of the block before the drain and of its own.
    assert.deepEqual(
      asked.balances.map((b) => b.blockTag).sort(),
      [8999, 8999, 9000, 9000],
    );
    assert.ok(asked.balances.every((b) => b.wallet === WALLET));
    const told = lines.filter((l) => l.includes("its drain was at block"));
    assert.equal(told.length, 1);
    assert.match(told[0], /block 9000/);
    assert.match(
      told[0],
      /held 500 0xc0c0…0c0 and 600000 0xc1c1…1c1 before it/,
    );
  });

  it("reads from the pool's floor when the events do not name the NFT's mint", async () => {
    const { asked, stand } = reads();
    const result = emptiedResult();
    await searchBack(stand, result, undefined);
    assert.deepEqual(asked.floor, ["100001"]);
    assert.deepEqual(asked.history, [{ tokenId: "100001", from: POOL_FLOOR }]);
    assert.equal(result.amount0Collected, GAVE_BACK.amount0);
  });

  it("leaves the wallet's coins and readings, and says so, when the NFT has no Collect", async () => {
    const { asked, stand } = reads({
      scanNewestCollectAndDrain: async () => null,
    });
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.equal(result.amount1Collected, WALLET_AT_START.amount1);
    assert.deepEqual(result.walletReadings, AS_IT_BEGAN);
    assert.deepEqual(asked.balances, []);
    const told = lines.filter((l) => l.includes("could not be read"));
    assert.equal(told.length, 1);
    assert.match(told[0], /NFT #100001/);
    assert.match(told[0], /it has no Collect on the chain/);
    assert.match(told[0], /Re-scan Prices/);
  });

  it("leaves them, and says why, when the read of the NFT's events fails", async () => {
    const { asked, stand } = reads({
      scanNewestCollectAndDrain: async () => {
        throw new Error("rate limited");
      },
    });
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.deepEqual(result.walletReadings, AS_IT_BEGAN);
    assert.deepEqual(asked.balances, []);
    const told = lines.filter((l) => l.includes("could not be read"));
    assert.equal(told.length, 1);
    assert.match(told[0], /from the chain \(rate limited\)/);
  });

  it("leaves them, and does not throw, when what the read answers cannot be used", async () => {
    // Events with no Collect among them: the read answers null for that.
    const { stand } = reads({
      scanNewestCollectAndDrain: async () => ({
        collectEvents: [],
        dlEvents: [],
      }),
    });
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.equal(result.amount1Collected, WALLET_AT_START.amount1);
    assert.deepEqual(result.walletReadings, AS_IT_BEGAN);
    const told = lines.filter((l) => l.includes("earlier drain failed"));
    assert.equal(told.length, 1);
    assert.match(told[0], /NFT #100001/);
    assert.match(told[0], /What it had found by then stands/);
  });

  it("leaves them, and does not throw, when the floor's lookup fails", async () => {
    const { stand } = reads({
      resolveScanFromBlock: async () => {
        throw new Error("endpoint down");
      },
    });
    const result = emptiedResult();
    const lines = await searchBack(stand, result, undefined);
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.deepEqual(result.walletReadings, AS_IT_BEGAN);
    assert.ok(lines.some((l) => l.includes("endpoint down")));
  });

  it("still counts what the NFT gave back when its history shows no drain", async () => {
    const { asked, stand } = reads({
      scanNewestCollectAndDrain: async () => ({
        ...nftHistory(),
        dlEvents: [],
      }),
    });
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, GAVE_BACK.amount0);
    assert.deepEqual(result.walletReadings, AS_IT_BEGAN);
    assert.deepEqual(asked.balances, []);
    assert.equal(lines.filter((l) => l.includes("shows no drain")).length, 1);
  });

  it("still counts it, and keeps the wallet as it began, when the wallet around the drain cannot be read", async () => {
    const { stand } = reads({
      readBalanceUnitsAt: async () => {
        throw new Error("missing trie node");
      },
    });
    const result = emptiedResult();
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, GAVE_BACK.amount0);
    assert.deepEqual(result.walletReadings, AS_IT_BEGAN);
    const told = lines.filter((l) => l.includes("as of its drain"));
    assert.equal(told.length, 1);
    assert.match(told[0], /block 9000 could not be read \(missing trie node\)/);
  });
});

describe("a rebalance that drained its NFT itself", () => {
  it("is left as it is, and nothing is read for it", async () => {
    const unexpected = async () => {
      throw new Error("no read is due for a rebalance that drained");
    };
    const { stand } = reads({
      scanNewestCollectAndDrain: unexpected,
      resolveScanFromBlock: unexpected,
      readBalanceUnitsAt: unexpected,
    });
    const result = emptiedResult();
    delete result.walletReadings.atStart;
    const lines = await searchBack(stand, result, EVENTS);
    assert.equal(result.amount0Collected, WALLET_AT_START.amount0);
    assert.deepEqual(lines, []);
  });
});

describe("the step that records a rebalance", () => {
  /** The cycle's view of the position whose NFT was found empty. */
  function cycleDeps() {
    return {
      signer: { getAddress: async () => WALLET },
      address: WALLET,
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

  /** Run the cycle, with the rebalance and its records stood in for. */
  async function recordRebalance(stand) {
    const logged = [];
    const residuals = [];
    const { _executeAndRecord } = loadWith(CYCLE, {
      ...stand,
      [REBALANCER]: { executeRebalance: async () => emptiedResult() },
      [LOG]: { appendLog: (result) => logged.push(structuredClone(result)) },
      [RECORDER]: {
        _closePnlEpoch: async () => {},
        _recordResidual: (_deps, result) =>
          residuals.push(result.amount0Collected),
        _applyRebalanceResult: () => {},
      },
      [PNL]: { fetchTokenPrices: async () => ({ ...PRICES }) },
      [TELEGRAM]: { notify: () => {} },
    });
    const log = captureLog();
    let out;
    try {
      out = await _executeAndRecord(cycleDeps(), {});
    } finally {
      log.restore();
    }
    return { out, logged, residuals };
  }

  it("works the exit value out from what the NFT gave back, before its figures are recorded", async () => {
    const { asked, stand } = reads();
    const { out, logged, residuals } = await recordRebalance(stand);
    /*-
     *  The cycle hands the search the position's rebalance events, which
     *  name the old NFT's mint. Without them every read's floor would be
     *  the pool's.
     */
    assert.deepEqual(asked.history, [
      { tokenId: "100001", from: OLD_MINT_BLOCK },
    ]);
    assert.deepEqual(asked.floor, []);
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

  it("records the drain's readings, and leaves the Historical figure for the scan pass", async () => {
    const { out, logged } = await recordRebalance(reads().stand);
    assert.equal(logged[0].walletReadings.drainBlock, DRAIN_BLOCK);
    assert.deepEqual(logged[0].walletReadings.afterDrain, {
      amount0: 300500,
      amount1: 680000,
    });
    assert.deepEqual(logged[0].historical, { impermanentLossGainPct: null });
    assert.equal(logged[0].figuresDue, true);
    // The bot's own record of the event and the pool's event cache get the same.
    assert.equal(out.walletReadings.drainBlock, DRAIN_BLOCK);
    assert.deepEqual(out.historical, { impermanentLossGainPct: null });
  });

  it("keeps the wallet's coins, and stores the Historical figure at once, when the NFT's history cannot be read", async () => {
    const { stand } = reads({ scanNewestCollectAndDrain: async () => null });
    const { logged } = await recordRebalance(stand);
    assert.equal(logged[0].amount0Collected, WALLET_AT_START.amount0);
    assert.equal(logged[0].exitValueUsd.toFixed(2), "592.00");
    assert.deepEqual(logged[0].walletReadings, AS_IT_BEGAN);
    // $592.00 as it began and $591.20 before the mint: its own swaps' cost.
    const pct = logged[0].historical.impermanentLossGainPct;
    assert.ok(
      Math.abs(pct - ((591.2 - 592) / 591.2) * 100) < 1e-9,
      String(pct),
    );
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

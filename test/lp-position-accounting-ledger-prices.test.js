"use strict";

/**
 * @file test/lp-position-accounting-ledger-prices.test.js
 * @description The dollar value put on each entry of a wallet's LP
 *   Position Accounting Ledgers that is money put into a position or taken
 *   out of it (src/bot/lp-position-accounting-ledger-prices.js): each at
 *   its own block, by its ledger's pool, written only to a ledger that is
 *   as it was before the lookups, and asked about again while no price is
 *   known.
 *
 *   The prices and the decimals are stand-ins, so no price service and no
 *   chain is reached; the ledgers are real files in the test's own folder.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const {
  readLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  emptyLedger,
  writeLedger,
  markLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  priceLedgerEntries,
} = require("../src/bot/lp-position-accounting-ledger-prices");

const WALLET = "0x1111111111111111111111111111111111111111";
const OTHER_WALLET = "0x2222222222222222222222222222222222222222";
const MANAGER = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const KEY = `pulsechain-${WALLET}-${MANAGER}-157149`;
const OTHER_KEY = `pulsechain-${OTHER_WALLET}-${MANAGER}-161973`;
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const POOL = {
  address: "0x3333333333333333333333333333333333333333",
  token0: WPLS,
  token1: HEX,
  fee: 10000,
};
const TX = "0x" + "ab".repeat(32);

/** An entry of a kind, in a coin, at a block. */
const entry = (kind, coin, amount, block, also = {}) => ({
  kind,
  block,
  txHash: TX,
  coin,
  amount: String(amount),
  ...also,
});

/*-
 *  WPLS at 18 decimals, HEX at 8. One WPLS is $0.01 at block 100 and
 *  $0.02 at block 200; one HEX $0.005 at both. Block 300 has no price.
 */
const DECIMALS = { [WPLS.toLowerCase()]: 18, [HEX.toLowerCase()]: 8 };
const PRICES = {
  100: { price0: 0.01, price1: 0.005 },
  200: { price0: 0.02, price1: 0.005 },
  300: null,
};

/** The pass, over the test's folder, with the stand-ins. */
function pass(dir, over = {}) {
  return priceLedgerEntries({
    blockchain: "pulsechain",
    wallet: WALLET,
    dir,
    provider: {},
    ethersLib: {},
    priceAt: async (pool, block) => {
      assert.deepEqual(pool, POOL, "priced by the ledger's own pool");
      return PRICES[block];
    },
    decimalsOf: async (coin) => DECIMALS[coin.toLowerCase()],
    ...over,
  });
}

describe("the dollar value of money put into a position and taken out of it", () => {
  let dir;
  let restoreLog;

  beforeEach(() => {
    dir = makeTestTempFolder("ledger-prices");
    restoreLog = _setSinkForTests({ info: () => {}, warn: () => {} });
    writeLedger(
      KEY,
      {
        ...emptyLedger(300, POOL),
        entries: [
          entry("foundInWallet", WPLS, 600n * 10n ** 18n, 100),
          entry("intoPosition", WPLS, 600n * 10n ** 18n, 100, {
            tokenId: "157149",
          }),
          entry("fromPosition", HEX, 2n * 10n ** 8n, 200, {
            tokenId: "157149",
          }),
          entry("goneFromWallet", HEX, 2n * 10n ** 8n, 200),
          entry("fromDeposit", WPLS, 50n * 10n ** 18n, 300, {
            depositTxHash: TX,
            depositBlock: 250,
          }),
        ],
      },
      dir,
    );
  });

  afterEach(() => restoreLog());

  it("is put on each such entry at its own block, and on no other kind", async () => {
    const tally = await pass(dir);
    const { entries } = readLedger(KEY, dir);
    assert.equal(entries[0].usd, 6); // 600 WPLS at $0.01
    assert.equal("usd" in entries[1], false); // a mint is neither
    assert.equal("usd" in entries[2], false); // nor fees collected
    assert.equal(entries[3].usd, 0.01); // 2 HEX at $0.005
    // Block 300 has no price: asked about again at the next build.
    assert.equal("usd" in entries[4], false);
    assert.deepEqual(tally, { priced: 2, waiting: 1 });
  });

  it("prices an entry that had none, once a price is known, and leaves those priced", async () => {
    await pass(dir);
    const tally = await pass(dir, {
      priceAt: async (pool, block) =>
        block === 300 ? { price0: 0.04, price1: 0.005 } : assert.fail(block),
    });
    const { entries } = readLedger(KEY, dir);
    assert.equal(entries[4].usd, 2); // 50 WPLS at $0.04
    assert.equal(entries[0].usd, 6);
    assert.deepEqual(tally, { priced: 1, waiting: 0 });
  });

  it("prices again in full, past the cache, the ledger Re-scan Prices names, keeping a price no lookup replaces", async () => {
    await pass(dir);
    const asked = [];
    const tally = await pass(dir, {
      repriceKey: KEY,
      priceAt: async (pool, block, refresh) => {
        asked.push([block, refresh]);
        return block === 100 ? { price0: 0.02, price1: 0.005 } : null;
      },
    });
    const { entries } = readLedger(KEY, dir);
    assert.equal(entries[0].usd, 12); // 600 WPLS at the fresh $0.02
    assert.equal(entries[3].usd, 0.01); // no new price at block 200: kept
    assert.equal("usd" in entries[4], false); // still none at block 300
    assert.equal("usd" in entries[1], false); // a mint is never priced
    assert.deepEqual(asked, [
      [100, true],
      [200, true],
      [300, true],
    ]);
    assert.deepEqual(tally, { priced: 1, waiting: 1 });
  });

  it("prices only what has no price yet in a ledger Re-scan Prices does not name", async () => {
    await pass(dir);
    const asked = [];
    await pass(dir, {
      repriceKey: `pulsechain-${WALLET}-${MANAGER}-999`,
      priceAt: async (pool, block, refresh) => {
        asked.push([block, refresh]);
        return PRICES[block];
      },
    });
    assert.deepEqual(asked, [[300, false]]);
    assert.equal(readLedger(KEY, dir).entries[0].usd, 6);
  });

  it("writes nothing to a ledger that changed during the lookups, for the next build", async () => {
    const tally = await pass(dir, {
      priceAt: async (pool, block) => {
        markLedger(KEY, dir);
        return PRICES[block];
      },
    });
    const ledger = readLedger(KEY, dir);
    assert.equal(ledger.rebuildRequested, true);
    assert.ok(ledger.entries.every((e) => !("usd" in e)));
    assert.equal(tally.priced, 0);
  });

  it("leaves another wallet's ledgers, and a ledger marked to be built again", async () => {
    writeLedger(
      OTHER_KEY,
      {
        ...emptyLedger(300, POOL),
        entries: [entry("foundInWallet", WPLS, 10n ** 18n, 100)],
      },
      dir,
    );
    markLedger(KEY, dir);
    const tally = await pass(dir, {
      priceAt: async () => assert.fail("asked"),
    });
    assert.equal("usd" in readLedger(OTHER_KEY, dir).entries[0], false);
    assert.deepEqual(tally, { priced: 0, waiting: 0 });
  });

  it("never throws: a failed lookup leaves the entries unpriced", async () => {
    const tally = await pass(dir, {
      priceAt: async () => {
        throw new Error("price service down");
      },
    });
    assert.ok(readLedger(KEY, dir).entries.every((e) => !("usd" in e)));
    assert.equal(tally.priced, 0);
  });
});

/**
 * @file test/deposit-count.test.js
 * @description The deposit count (src/bot/deposit-count.js): the deposits the
 *   owner made to the wallet since the last count, counted before each
 *   rebalance and compound, and at every poll, from the wallet's LP
 *   Position Accounting Ledgers, which keep every deposit as it came in.
 *
 *   A move's count is the record: its deposits go into the pool's
 *   Lifetime results at their own blocks, each naming its transaction,
 *   with how far it counted, and are priced into Total Lifetime Deposit. A
 *   poll's count only brings the figures up to date between moves: it is
 *   held in memory, and the next move's count takes the same deposits
 *   again and records its own answer in its place. A count starts after
 *   the latest of the last count, the newest mint the results cover and
 *   the current NFT's mint, and never stops the move it runs for.
 *
 *   The count reads nothing from the chain. A poll that sees the wallet's
 *   coins rise past what the ledgers hold asks for a scan pass, whose
 *   Lifetime scan builds them, at every poll until its count covers the
 *   rise.
 *
 *   The wallet's file of deposits is real, written to this test process's
 *   own scan-cache folder (src/lib/scan-cache-dir.js); the chain's head,
 *   the epoch cache and the price services are stand-ins, so nothing here
 *   reads the network or writes the operator's caches.
 */

"use strict";

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("module");

const WALLET = "0x1111111111111111111111111111111111111111";
const T0 = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const T1 = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const OTHER = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";
/** A transaction's hash, from one hex digit. */
const hash = (d) => "0x" + d.repeat(64);
const TX = { old: hash("d"), a: hash("a"), b: hash("b"), c: hash("c") };

// The chain's head, as the poll's rise reads it; null makes the read fail.
let head = 500;
let lookups = 0;
// Set to make every price lookup fail, as a price service that is down.
let pricesDown = false;
// Runs at each price lookup, standing in for what else happens meanwhile.
let onLookup = () => {};
const writes = { lifetime: [], fresh: [] };

/*-
 *  The count reads the chain's head for a rise, and nothing else: any
 *  other read fails the case.
 */
const provider = {
  getBlockNumber: async () => {
    if (head === null) throw new Error("endpoint down");
    return head;
  },
  getLogs: () => assert.fail("the count read the chain's logs"),
  getTransaction: () => assert.fail("the count read a transaction"),
  getTransactionReceipt: () => assert.fail("the count read a receipt"),
};

const _origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "./send-transaction")
    return { getManagedReadProvider: () => provider };
  if (id === "./epoch-cache")
    return {
      getCachedLifetimeHodl: () => null,
      getCachedFreshDeposits: () => null,
      setCachedLifetimeHodl: (_k, v) =>
        writes.lifetime.push(JSON.parse(JSON.stringify(v))),
      setCachedFreshDeposits: (_k, v) =>
        writes.fresh.push(JSON.parse(JSON.stringify(v))),
    };
  // Each deposit's own block is priced at two dollars and three dollars.
  if (id === "./price-fetcher")
    return {
      fetchHistoricalPriceGecko: async () => {
        lookups += 1;
        onLookup();
        if (pricesDown) throw new Error("price service down");
        return { price0: 2, price1: 3 };
      },
      fetchTokenPriceUsd: async () => 0,
    };
  if (id === "./block-time-cache")
    return {
      getBlockTimestamp: async () => 1_700_000_000,
      flushBlockTimeCache: () => {},
    };
  if (id === "./rebalancer-pools")
    return { getPoolState: async () => ({ poolAddress: "0xPOOL" }) };
  return _origRequire.apply(this, arguments);
};
const {
  countDeposits,
  countDepositsOnRise,
} = require("../src/bot/deposit-count");
Module.prototype.require = _origRequire;

const config = require("../src/lib/config");
const {
  waitingDeposits,
  waitingPath,
  writeWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");

/** A deposit of `coin` the wallet received, as the wallet's file keeps it. */
function arrival(coin, amount, block, txHash) {
  return { coin, amount: String(amount), txHash, block };
}

/** The wallet's ledgers built to `builtTo`, holding these deposits. */
function ledgers(builtTo, received) {
  writeWaitingDeposits(
    config.CHAIN_NAME,
    WALLET,
    waitingDeposits(builtTo, [], received),
  );
}

/*-
 *  NFT #100, minted at block 210 by the rebalance from #50. Five of token0
 *  arrived at block 300 and six of token1 at 400; one more of token0 at
 *  block 200 went into the mint.
 */
const LOGS = [
  arrival(T0, 100, 200, TX.old),
  arrival(T0, 500, 300, TX.a),
  arrival(T1, 600, 400, TX.b),
];

/** The bot's deps for #100, with its Lifetime results as the scan left them. */
function deps(lifetime = {}) {
  const emitted = [];
  return {
    emitted,
    _botState: {
      lifetimeHodlAmounts: {
        amount0: 10,
        amount1: 20,
        raw0: "0",
        raw1: "0",
        lastBlock: 210,
        deposits: [
          { raw0: "1000", raw1: "2000", block: 10, kind: "fresh", usd: 80 },
        ],
        poolAddress: "0xPOOL",
        ...lifetime,
      },
      totalLifetimeDepositUsd: 80,
    },
    position: {
      tokenId: "100",
      token0: T0,
      token1: T1,
      fee: 3000,
      decimals0: 2,
      decimals1: 2,
    },
    address: WALLET,
    _rebalanceEvents: [
      { oldTokenId: "50", newTokenId: "100", blockNumber: 210 },
    ],
    _pnlTracker: { _epochKey: { wallet: WALLET } },
    updateBotState: (p) => emitted.push(p),
  };
}

beforeEach(() => {
  fs.rmSync(waitingPath(config.CHAIN_NAME, WALLET), { force: true });
  head = 500;
  lookups = 0;
  pricesDown = false;
  onLookup = () => {};
  writes.lifetime = [];
  writes.fresh = [];
});

describe("a move's count", () => {
  it("records each deposit since the current NFT's mint into the Lifetime results", async () => {
    ledgers(500, LOGS);
    const d = deps();
    const r = await countDeposits(d, "move");
    assert.deepEqual(r, { counted: true, added: true });
    const lt = d._botState.lifetimeHodlAmounts;
    assert.equal(lt.amount0, 15, "the five of token0 are put in");
    assert.equal(lt.amount1, 26, "the six of token1 are put in");
    assert.equal(lt.raw0, "500");
    assert.equal(lt.raw1, "600");
    assert.deepEqual(
      lt.deposits.slice(1).map((e) => [e.txHash, e.block, e.kind, e.usd]),
      [
        [TX.a, 300, "fresh", 10],
        [TX.b, 400, "fresh", 18],
      ],
      "each at its own block's price; the one before the mint is not counted",
    );
    assert.equal(lt.countedThrough, 500, "as far as the ledgers are built");
    assert.equal(d._botState.totalLifetimeDepositUsd, 108);
  });

  it("saves the record to both caches, with how far it counted, and again once priced", async () => {
    ledgers(500, LOGS);
    await countDeposits(deps(), "move");
    assert.equal(writes.lifetime.length, 2);
    assert.equal(writes.fresh.length, 2);
    for (const saved of writes.fresh) {
      assert.equal(saved.countedThrough, 500);
      assert.equal(saved.lastBlock, 210);
      assert.equal(saved.raw0, "500");
      assert.equal(saved.deposits.length, 3);
    }
    assert.deepEqual(
      writes.fresh[1].deposits.slice(1).map((e) => e.usd),
      [10, 18],
      "the second save carries the prices",
    );
  });

  it("starts after the last count, the newest mint covered, or the mint, whichever is latest", async () => {
    ledgers(500, LOGS);
    for (const lifetime of [{ countedThrough: 350 }, { lastBlock: 350 }]) {
      const d = deps(lifetime);
      await countDeposits(d, "move");
      assert.deepEqual(
        d._botState.lifetimeHodlAmounts.deposits.slice(1).map((e) => e.txHash),
        [TX.b],
      );
    }
    const later = deps();
    later._rebalanceEvents = [
      { oldTokenId: "50", newTokenId: "100", blockNumber: 350 },
    ];
    await countDeposits(later, "move");
    assert.deepEqual(
      later._botState.lifetimeHodlAmounts.deposits
        .slice(1)
        .map((e) => e.txHash),
      [TX.b],
      "the mint at 350",
    );
  });

  it("takes only the pool's two coins, a deposit of both in one transaction as one", async () => {
    ledgers(500, [
      arrival(OTHER, 999, 300, TX.a),
      arrival(T0, 500, 400, TX.b),
      arrival(T1, 600, 400, TX.b),
    ]);
    const d = deps();
    await countDeposits(d, "move");
    assert.deepEqual(
      d._botState.lifetimeHodlAmounts.deposits
        .slice(1)
        .map((e) => [e.txHash, e.raw0, e.raw1]),
      [[TX.b, "500", "600"]],
    );
  });

  it("records nothing new and still saves how far it counted when nothing arrived", async () => {
    ledgers(500, []);
    const d = deps();
    const r = await countDeposits(d, "move");
    assert.deepEqual(r, { counted: true, added: false });
    assert.equal(d._botState.lifetimeHodlAmounts.deposits.length, 1);
    assert.equal(d._botState.lifetimeHodlAmounts.countedThrough, 500);
    assert.equal(writes.fresh[0].countedThrough, 500);
  });
});

describe("a poll's count", () => {
  it("holds what it finds in memory, outside the Lifetime results", async () => {
    ledgers(500, LOGS);
    const d = deps();
    const r = await countDeposits(d, "poll");
    assert.deepEqual(r, { counted: true, added: true });
    assert.equal(d._botState.lifetimeHodlAmounts.deposits.length, 1);
    assert.equal(writes.lifetime.length + writes.fresh.length, 0, "no write");
    const held = d._botState._depositOverlay;
    assert.equal(held.through, 500);
    assert.deepEqual(
      held.entries.map((e) => [e.txHash, e.usd]),
      [
        [TX.a, 10],
        [TX.b, 18],
      ],
    );
  });

  it("goes on from where the last poll's ended", async () => {
    ledgers(500, LOGS);
    const d = deps();
    d._botState._depositOverlay = {
      through: 350,
      entries: [
        { raw0: "500", raw1: "0", block: 300, kind: "fresh", txHash: TX.a },
      ],
    };
    await countDeposits(d, "poll");
    assert.deepEqual(
      d._botState._depositOverlay.entries.map((e) => e.txHash),
      [TX.a, TX.b],
    );
  });

  it("is replaced by the next move's count, which keeps the prices it fetched", async () => {
    ledgers(500, LOGS);
    const d = deps();
    await countDeposits(d, "poll");
    assert.equal(lookups, 2);
    ledgers(600, [...LOGS, arrival(T0, 300, 550, TX.c)]);
    const r = await countDeposits(d, "move");
    assert.equal(d._botState._depositOverlay, null);
    assert.deepEqual(
      d._botState.lifetimeHodlAmounts.deposits.slice(1).map((e) => e.txHash),
      [TX.a, TX.b, TX.c],
      "the same deposits again, and the new one",
    );
    assert.equal(lookups, 3, "only the new deposit's price is looked up");
    assert.deepEqual(r, { counted: true, added: true });
  });

  it("leaves a move's count nothing to add when it had found everything", async () => {
    ledgers(500, LOGS);
    const d = deps();
    await countDeposits(d, "poll");
    const r = await countDeposits(d, "move");
    assert.deepEqual(r, { counted: true, added: false });
  });
});

describe("what changed while a count's deposits were priced", () => {
  it("a Lifetime scan finishing then finds them in the epoch cache", async () => {
    /*-
     *  A scan keeps the counts saved while it ran by reading the cache
     *  when it writes (`withLaterCounts`). Its write can land while this
     *  count's deposits are being priced, so they must be in the cache
     *  by then, not only in memory.
     */
    ledgers(500, LOGS);
    const inCache = [];
    onLookup = () => inCache.push(writes.fresh.at(-1)?.deposits.length);
    await countDeposits(deps(), "move");
    assert.deepEqual(inCache, [3, 3], "both lookups found all three saved");
  });

  it("a Reload that cleared the results then leaves them cleared", async () => {
    const d = deps();
    ledgers(500, LOGS);
    onLookup = () => {
      d._botState.lifetimeHodlAmounts = null;
    };
    assert.deepEqual(await countDeposits(d, "move"), {
      counted: false,
      added: false,
    });
    assert.equal(d._botState.lifetimeHodlAmounts, null);
    assert.equal(writes.lifetime.length, 1, "nothing written after the clear");
  });
});

describe("a price service that is down", () => {
  it("leaves a move's deposits recorded, unpriced", async () => {
    pricesDown = true;
    ledgers(500, LOGS);
    const d = deps();
    const r = await countDeposits(d, "move");
    assert.deepEqual(r, { counted: true, added: true });
    const lt = d._botState.lifetimeHodlAmounts;
    assert.deepEqual(
      lt.deposits.slice(1).map((e) => [e.txHash, e.usd]),
      [
        [TX.a, undefined],
        [TX.b, undefined],
      ],
    );
    assert.equal(lt.amount0, 15, "the coins count all the same");
    assert.equal(writes.fresh.length, 2, "saved, before the pricing and after");
  });

  it("leaves a poll's deposits held, unpriced", async () => {
    pricesDown = true;
    ledgers(500, LOGS);
    const d = deps();
    assert.equal((await countDeposits(d, "poll")).counted, true);
    assert.equal(d._botState._depositOverlay.entries.length, 2);
  });
});

describe("a count that cannot run", () => {
  it("waits while the Lifetime results do not exist yet", async () => {
    ledgers(500, LOGS);
    const d = deps();
    d._botState.lifetimeHodlAmounts = null;
    assert.deepEqual(await countDeposits(d, "move"), {
      counted: false,
      added: false,
    });
    assert.equal(writes.lifetime.length + writes.fresh.length, 0);
  });

  it("waits while the current NFT's mint block is unknown", async () => {
    ledgers(500, LOGS);
    const d = deps();
    d._rebalanceEvents = [];
    assert.equal((await countDeposits(d, "move")).counted, false);
    assert.equal(writes.lifetime.length + writes.fresh.length, 0);
  });

  it("waits while the wallet's ledgers are not built yet", async () => {
    const d = deps();
    const before = d._botState.lifetimeHodlAmounts;
    assert.deepEqual(await countDeposits(d, "move"), {
      counted: false,
      added: false,
    });
    assert.equal(d._botState.lifetimeHodlAmounts, before);
    assert.equal(writes.lifetime.length + writes.fresh.length, 0);
  });

  it("is answered as not counted when it fails, never thrown", async () => {
    ledgers(500, LOGS);
    const d = deps();
    // No wallet's address: the file cannot even be named.
    d.address = "not an address";
    assert.deepEqual(await countDeposits(d, "move"), {
      counted: false,
      added: false,
    });
    assert.equal(writes.lifetime.length + writes.fresh.length, 0);
  });
});

describe("a poll's count, and a rise in the wallet's coins", () => {
  const coins = (raw0, raw1) => ({ raw0, raw1 });

  /** Deps whose bot loop notes each scan pass asked for. */
  function withPasses() {
    const d = deps();
    const asked = [];
    d._botState._triggerScan = async () => asked.push("pass");
    return { d, asked };
  }

  it("asks for a scan pass at every poll until the ledgers hold the rise, and counts what they hold at each", async () => {
    ledgers(500, LOGS);
    const { d, asked } = withPasses();
    // The first poll sees the coins for the first time, at block 600.
    head = 600;
    await countDepositsOnRise(d, coins(500n, 600n));
    assert.deepEqual(d._botState._depositWalletSeen, {
      raw0: 500n,
      raw1: 600n,
      riseBlock: 600,
    });
    assert.equal(d._botState._depositOverlay.entries.length, 2);
    assert.equal(asked.length, 1, "the ledgers end at 500");
    // No rise, and the ledgers still end at 500: asked again.
    head = 610;
    await countDepositsOnRise(d, coins(400n, 600n));
    assert.equal(asked.length, 2);
    assert.equal(d._botState._depositWalletSeen.riseBlock, 600);
    // A pass built them to 650, with a deposit at 550: counted, and no ask.
    ledgers(650, [...LOGS, arrival(T1, 1, 550, TX.c)]);
    await countDepositsOnRise(d, coins(400n, 600n));
    assert.equal(asked.length, 2);
    assert.equal(d._botState._depositOverlay.entries.at(-1).txHash, TX.c);
    await countDepositsOnRise(d, coins(400n, 600n));
    assert.equal(asked.length, 2, "nothing past the ledgers to ask about");
    // A new rise, at block 700.
    head = 700;
    await countDepositsOnRise(d, coins(400n, 601n));
    assert.equal(d._botState._depositWalletSeen.riseBlock, 700);
    assert.equal(asked.length, 3);
  });

  it("sees a rise on the first poll after a move's count, even when the wallet fell", async () => {
    /*-
     *  The poll before the move saw 500 and 600. The move took most of
     *  those coins, and one of token0 may have arrived after its count:
     *  the wallet now holds less than that poll saw, and the ledgers are
     *  still asked to reach the head.
     */
    ledgers(500, LOGS);
    const { d, asked } = withPasses();
    await countDepositsOnRise(d, coins(500n, 600n));
    ledgers(650, LOGS);
    await countDepositsOnRise(d, coins(500n, 600n));
    asked.length = 0;
    await countDeposits(d, "move");
    head = 700;
    await countDepositsOnRise(d, coins(30n, 40n));
    assert.equal(d._botState._depositWalletSeen.riseBlock, 700);
    assert.equal(asked.length, 1);
  });

  it("keeps no reading when the chain's head cannot be read, so the next poll sees the rise again", async () => {
    ledgers(500, LOGS);
    const { d, asked } = withPasses();
    d._botState._depositWalletSeen = { raw0: 1n, raw1: 1n, riseBlock: 0 };
    head = null;
    assert.deepEqual(await countDepositsOnRise(d, coins(9n, 9n)), {
      counted: false,
      added: false,
    });
    assert.deepEqual(d._botState._depositWalletSeen, {
      raw0: 1n,
      raw1: 1n,
      riseBlock: 0,
    });
    assert.equal(asked.length, 0);
  });

  it("asks for no pass while the count cannot run, and keeps the rise for when it can", async () => {
    ledgers(500, LOGS);
    const { d, asked } = withPasses();
    const results = d._botState.lifetimeHodlAmounts;
    d._botState.lifetimeHodlAmounts = null;
    head = 600;
    await countDepositsOnRise(d, coins(9n, 9n));
    assert.equal(asked.length, 0);
    assert.equal(d._botState._depositWalletSeen.riseBlock, 600);
    d._botState.lifetimeHodlAmounts = results;
    await countDepositsOnRise(d, coins(9n, 9n));
    assert.equal(asked.length, 1, "the rise at 600 is past the ledgers' 500");
  });

  it("asks nothing before the bot loop can start a pass, and logs a pass that failed", async () => {
    ledgers(500, LOGS);
    const d = deps();
    head = 600;
    await countDepositsOnRise(d, coins(9n, 9n));
    assert.equal(d._botState._depositOverlay.entries.length, 2);
    let failed = false;
    d._botState._triggerScan = async () => {
      failed = true;
      throw new Error("the pass failed");
    };
    await countDepositsOnRise(d, coins(9n, 9n));
    assert.equal(failed, true, "asked, and the failure did not reach the poll");
  });
});

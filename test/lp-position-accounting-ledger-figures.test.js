"use strict";

/**
 * @file test/lp-position-accounting-ledger-figures.test.js
 * @description A managed position's figures at a poll, from its LP
 *   Position Accounting Ledger (`ledgerPollFigures`,
 *   src/bot/lp-position-accounting-ledger-figures.js): its Wallet Residual,
 *   the coins put into it less those taken out, Total Lifetime Deposit
 *   and Fees Left Over, from one read, so the two sides balance; and no
 *   figure at all while the ledger is behind the chain or the wallet, but
 *   Fees Left Over when the NFT's compounds left no fees.
 *
 *   The ledger and the wallet's file are written to a folder of the
 *   test's own, read back as a poll reads them. The coins have no
 *   decimals, so a coin is its smallest unit.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const config = require("../src/lib/config");
const { compositeKey } = require("../src/lib/bot-config-v2");
const {
  emptyLedger,
  writeLedger,
  markLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  waitingDeposits,
  writeWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");
const {
  ledgerPollFigures,
  ledgerReady,
  lastMoveBlock,
} = require("../src/bot/lp-position-accounting-ledger-figures");

const WALLET = "0x1111111111111111111111111111111111111111";
const POOL = "0x3333333333333333333333333333333333333333";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const TX = "0x" + "ab".repeat(32);
const DEPOSIT_TX = "0x" + "cd".repeat(32);
const TOKEN_ID = "7";
const OTHER = compositeKey(
  config.CHAIN_NAME,
  WALLET,
  config.POSITION_MANAGER,
  "8",
);
const KEY = compositeKey(
  config.CHAIN_NAME,
  WALLET,
  config.POSITION_MANAGER,
  TOKEN_ID,
);
const LAST_BLOCK = 1000;

/** An entry of a kind, in a coin, of an amount, with what else it holds. */
const entry = (kind, coin, amount, more = {}) => ({
  kind,
  block: 500,
  txHash: TX,
  coin,
  amount: String(amount),
  ...more,
});

/*-
 *  The position's first mint took 600 WPLS that were no position's and a
 *  400 HEX deposit; it collected 50 WPLS of fees; another position took 20
 *  WPLS of it; and the owner sent 5 WPLS of it out of the wallet. It holds
 *  25 WPLS: 600 - 600 + 50 - 20 - 5. Put in: 600 WPLS ($60) and 400 HEX
 *  ($40); taken out: 25 WPLS ($2 + $0.50).
 */
const ENTRIES = [
  entry("foundInWallet", WPLS, 600, { usd: 60 }),
  entry("fromDeposit", HEX, 400, {
    depositTxHash: DEPOSIT_TX,
    depositBlock: 400,
    usd: 40,
  }),
  entry("intoPosition", WPLS, 600, { tokenId: TOKEN_ID }),
  entry("intoPosition", HEX, 400, { tokenId: TOKEN_ID }),
  entry("fromPosition", WPLS, 50, { tokenId: TOKEN_ID }),
  entry("toAnotherPosition", WPLS, 20, { position: OTHER, usd: 2 }),
  entry("goneFromWallet", WPLS, 5, { usd: 0.5 }),
];

/** The wallet's whole balances at the ledgers' last block. */
const SAVED = { [WPLS]: "1000", [HEX]: "50" };

/** The answer while the ledger is not current, with no fees left. */
const NOT_CURRENT = { current: false, feesLeftUsd: 0 };

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-figures-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Write the position's ledger and the wallet's file. */
function writeFiles({ entries = ENTRIES, saved = SAVED, waitingTo } = {}) {
  const ledger = emptyLedger(LAST_BLOCK, {
    address: POOL,
    token0: WPLS,
    token1: HEX,
    fee: 10000,
  });
  ledger.entries = entries;
  assert.equal(writeLedger(KEY, ledger, dir), true, "the ledger is written");
  if (saved === null) return;
  const waiting = waitingDeposits(waitingTo ?? LAST_BLOCK, [], saved);
  assert.equal(
    writeWaitingDeposits(config.CHAIN_NAME, WALLET, waiting, dir),
    true,
    "the wallet's file is written",
  );
}

/** A poll's figures, with the wallet's balances and the bot state given. */
function poll({ balancesNow = { raw0: 1000n, raw1: 50n }, botState } = {}) {
  return ledgerPollFigures({
    wallet: WALLET,
    position: { tokenId: TOKEN_ID, token0: WPLS, token1: HEX },
    decimals0: 0,
    decimals1: 0,
    price0: 2,
    price1: 3,
    balancesNow,
    botState: botState ?? { rebalanceEvents: [{ blockNumber: 900 }] },
    dir,
  });
}

describe("a current ledger's figures", () => {
  it("give the Wallet Residual, the coins put in less those taken out, and their dollars", () => {
    writeFiles();
    assert.deepEqual(poll(), {
      current: true,
      residual: { amount0: 25, amount1: 0, usd0: 50, usd1: 0, usd: 50 },
      held: { amount0: 575, amount1: 400 },
      depositUsd: 97.5,
      usedFallback: false,
      feesLeftUsd: 0,
    });
  });

  it("add the liquidity another wallet added to the NFT, which never passed the wallet", () => {
    writeFiles();
    const addition = {
      raw0: "5",
      raw1: "1",
      block: 800,
      kind: "external",
      txHash: DEPOSIT_TX,
      tokenId: TOKEN_ID,
      usd: 9,
    };
    const f = poll({
      botState: {
        rebalanceEvents: [{ blockNumber: 900 }],
        // An entry that is no addition counts for nothing here: the ledger holds those coins.
        lifetimeHodlAmounts: {
          deposits: [
            { raw0: "600", raw1: "0", block: 10, kind: "fresh", usd: 60 },
            addition,
          ],
        },
      },
    });
    assert.deepEqual(f.held, { amount0: 580, amount1: 401 });
    assert.equal(f.depositUsd, 106.5);
    assert.equal(f.usedFallback, false);
    const fallback = poll({
      botState: {
        lifetimeHodlAmounts: { deposits: [{ ...addition, fallback: true }] },
      },
    });
    assert.equal(fallback.usedFallback, true);
  });

  it("give an NFT minted in another wallet and sent here its mint as the money put in, from a ledger with no entry", () => {
    /*-
     *  None of the mint's coins passed this wallet, so the position's
     *  ledger holds nothing; the Lifetime scan enters the mint as money
     *  another wallet put in, marked as the mint (src/bot/lifetime-hodl.js),
     *  which counts here like any other such addition.
     */
    writeFiles({ entries: [] });
    const f = poll({
      botState: {
        lifetimeHodlAmounts: {
          deposits: [
            {
              raw0: "600",
              raw1: "400",
              block: 10,
              kind: "external",
              txHash: DEPOSIT_TX,
              tokenId: TOKEN_ID,
              mint: true,
              usd: 100,
            },
          ],
        },
      },
    });
    assert.deepEqual(f, {
      current: true,
      residual: { amount0: 0, amount1: 0, usd0: 0, usd1: 0, usd: 0 },
      held: { amount0: 600, amount1: 400 },
      depositUsd: 100,
      usedFallback: false,
      feesLeftUsd: 0,
    });
  });

  it("give no Total Lifetime Deposit while an entry has no price yet, and the coins all the same", () => {
    const unpriced = ENTRIES.map((e) =>
      e.kind === "goneFromWallet" ? entry("goneFromWallet", WPLS, 5) : { ...e },
    );
    writeFiles({ entries: unpriced });
    const f = poll();
    assert.equal(f.current, true);
    assert.equal(f.depositUsd, null);
    assert.deepEqual(f.held, { amount0: 575, amount1: 400 });
    assert.equal(f.residual.amount0, 25);
  });
});

describe("a ledger that is not current gives no figure", () => {
  it("when the position has no ledger yet", () => {
    assert.deepEqual(poll(), NOT_CURRENT);
  });

  it("when the wallet has no file of its balances", () => {
    writeFiles({ saved: null });
    assert.deepEqual(poll(), NOT_CURRENT);
  });

  it("when the wallet's file and the ledger end at different blocks", () => {
    writeFiles({ waitingTo: LAST_BLOCK - 1 });
    assert.deepEqual(poll(), NOT_CURRENT);
  });

  it("when a coin moved since the ledgers' last block: a deposit, another position's move, or coins sent by hand", () => {
    writeFiles();
    assert.deepEqual(
      poll({ balancesNow: { raw0: 1001n, raw1: 50n } }),
      NOT_CURRENT,
    );
    assert.deepEqual(
      poll({ balancesNow: { raw0: 1000n, raw1: 49n } }),
      NOT_CURRENT,
    );
  });

  it("when the position's own last rebalance or compound is past the ledger's last block", () => {
    writeFiles();
    const rebalanced = { rebalanceEvents: [{ blockNumber: LAST_BLOCK + 1 }] };
    assert.deepEqual(poll({ botState: rebalanced }), NOT_CURRENT);
    const compounded = {
      rebalanceEvents: [{ blockNumber: 900 }],
      compoundHistory: [{ blockNumber: LAST_BLOCK + 5 }],
    };
    assert.deepEqual(poll({ botState: compounded }), NOT_CURRENT);
  });
});

describe("Fees Left Over", () => {
  /*- A compound of the NFT at block 450 left 30 WPLS and 4 HEX of its
   *  fees in the wallet; another NFT's compound left 99 of each. */
  const compounds = (block) => ({
    rebalanceEvents: [{ blockNumber: 300 }],
    compoundHistory: [
      {
        tokenId: TOKEN_ID,
        blockNumber: block,
        amount0FeesLeft: "30",
        amount1FeesLeft: "4",
      },
      {
        tokenId: "6",
        blockNumber: block,
        amount0FeesLeft: "99",
        amount1FeesLeft: "99",
      },
    ],
  });

  it("is the fees the NFT's compounds left, less what left the position since, at the poll's prices", () => {
    /*- Another position took 20 WPLS and the owner sent 5 out, both at
     *  block 500, after the compound: 5 WPLS ($10) and 4 HEX ($12) stay. */
    writeFiles();
    assert.equal(poll({ botState: compounds(450) }).feesLeftUsd, 22);
  });

  it("keeps the fees whole when the coins left before the compound", () => {
    writeFiles();
    assert.equal(poll({ botState: compounds(600) }).feesLeftUsd, 72);
  });

  it("is not known while the ledger is behind, when the compounds left fees", () => {
    writeFiles();
    const f = poll({
      botState: compounds(450),
      balancesNow: { raw0: 1001n, raw1: 50n },
    });
    assert.deepEqual(f, { current: false, feesLeftUsd: null });
  });
});

describe("whether the ledger can give the Lifetime figures as a scan ends", () => {
  /*- What sets `lifetimeScanComplete`, so the Sync badge, and what the
   *  30-minute rescan keeps trying for while it answers no. */
  const ready = (botState = { rebalanceEvents: [{ blockNumber: 900 }] }) =>
    ledgerReady({
      wallet: WALLET,
      position: { tokenId: TOKEN_ID, token0: WPLS, token1: HEX },
      botState,
      dir,
    });

  it("is yes for a ledger built past the last move, every money entry priced", () => {
    writeFiles();
    assert.equal(ready(), true);
  });

  it("does not compare the wallet's balances: each poll does that", () => {
    writeFiles({ saved: { [WPLS]: "1", [HEX]: "2" } });
    assert.equal(ready(), true);
  });

  it("is no while the position has no ledger yet", () => {
    assert.equal(ready(), false);
  });

  it("is no while the ledger is marked to be built again", () => {
    writeFiles();
    assert.equal(markLedger(KEY, dir), true);
    assert.equal(ready(), false);
  });

  it("is no while the ledger's last block is before the position's last move", () => {
    writeFiles();
    assert.equal(
      ready({ rebalanceEvents: [{ blockNumber: LAST_BLOCK + 1 }] }),
      false,
    );
  });

  it("is no while an entry of money put in or taken out has no price", () => {
    writeFiles({
      entries: ENTRIES.map((e) =>
        e.kind === "foundInWallet" ? entry("foundInWallet", WPLS, 600) : e,
      ),
    });
    assert.equal(ready(), false);
  });
});

describe("the position's last move", () => {
  it("is the latest block its rebalances and compounds name", () => {
    assert.equal(
      lastMoveBlock({
        rebalanceEvents: [{ blockNumber: 300 }, { blockNumber: 700 }],
        compoundHistory: [{ blockNumber: 650 }, { txHash: TX }],
      }),
      700,
    );
    assert.equal(
      lastMoveBlock({
        rebalanceEvents: [{ blockNumber: 300 }],
        compoundHistory: [{ blockNumber: 800 }],
      }),
      800,
    );
  });

  it("is none when no record names a block", () => {
    assert.equal(lastMoveBlock(undefined), null);
    assert.equal(
      lastMoveBlock({ rebalanceEvents: [], compoundHistory: [] }),
      null,
    );
  });
});

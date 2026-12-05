"use strict";

/**
 * @file test/bot-pnl-ledger-figures.test.js
 * @description A poll's read of the position's LP Position Accounting
 *   Ledger (`ledgerFigures`, src/bot/bot-pnl-updater.js): it reads the
 *   wallet's balances of the two coins, gives the ledger's figures while
 *   the ledger is current, and otherwise gives none and marks a scan pass
 *   as waiting, whose Lifetime scan builds the ledgers. The pass is never
 *   started during the check: running, it would hold back the check's
 *   rebalance or compound.
 *
 *   The ledgers' folder is the test process's own under `node --test`
 *   (src/lib/scan-cache-dir.js), and the install's otherwise, so the file
 *   refuses to run as a plain script: each case deletes that folder.
 */

if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run test/bot-pnl-ledger-figures.test.js with node --test: it would write the operator's LP Position Accounting Ledgers",
  );

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const config = require("../src/lib/config");
const { compositeKey } = require("../src/lib/bot-config-v2");
const {
  ledgersDir,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  emptyLedger,
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  waitingDeposits,
  writeWaitingDeposits,
} = require("../src/bot/lp-position-accounting-waiting-deposits");
const { ledgerFigures } = require("../src/bot/bot-pnl-updater");

const WALLET = "0x1111111111111111111111111111111111111111";
const POOL = "0x3333333333333333333333333333333333333333";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const TX = "0x" + "ab".repeat(32);
const LAST_BLOCK = 1000;

afterEach(() => {
  fs.rmSync(ledgersDir(), { recursive: true, force: true });
});

/** Write a ledger holding 30 WPLS for the NFT, and the wallet's file. */
function writeFiles(tokenId) {
  const ledger = emptyLedger(LAST_BLOCK, {
    address: POOL,
    token0: WPLS,
    token1: HEX,
    fee: 10000,
  });
  ledger.entries = [
    {
      kind: "foundInWallet",
      block: 500,
      txHash: TX,
      coin: WPLS,
      amount: "30",
      usd: 3,
    },
  ];
  const key = compositeKey(
    config.CHAIN_NAME,
    WALLET,
    config.POSITION_MANAGER,
    tokenId,
  );
  assert.equal(writeLedger(key, ledger, ledgersDir()), true);
  const waiting = waitingDeposits(LAST_BLOCK, [], {
    [WPLS]: "100",
    [HEX]: "0",
  });
  assert.equal(
    writeWaitingDeposits(config.CHAIN_NAME, WALLET, waiting, ledgersDir()),
    true,
  );
}

/** ethers, whose coins answer the wallet's balance of each. */
const ethersWith = (balanceOf) => ({
  Contract: function Contract(coin) {
    return { balanceOf: async () => balanceOf(coin) };
  },
});

const BALANCES = { [WPLS]: 100n, [HEX]: 0n };

/**
 * A poll's read for the NFT: its figures; whether it marked a scan pass
 * as waiting, for the bot loop to start when the check ends; and the
 * passes it started itself, which must be none.
 */
async function read({
  tokenId = "7",
  balanceOf,
  withScan = true,
  state = {},
} = {}) {
  const started = [];
  const deps = {
    signer: { getAddress: async () => WALLET },
    _botState: {
      rebalanceEvents: [{ blockNumber: 900 }],
      ...(withScan ? { _triggerScan: async () => started.push(tokenId) } : {}),
      ...state,
    },
  };
  const figures = await ledgerFigures(
    deps,
    ethersWith(balanceOf ?? ((coin) => BALANCES[coin])),
    null,
    { tokenId, token0: WPLS, token1: HEX },
    { decimals0: 0, decimals1: 0 },
    2,
    3,
  );
  assert.deepEqual(started, [], "no scan pass is started during the check");
  const asked = deps._botState._scanWaiting === true ? [tokenId] : [];
  return { figures, asked, deps };
}

describe("a poll's read of the position's ledger", () => {
  it("gives the ledger's figures while it is current, and asks for no scan pass", async () => {
    writeFiles("7");
    const { figures, asked } = await read();
    assert.equal(figures.current, true);
    assert.deepEqual(figures.residual, {
      amount0: 30,
      amount1: 0,
      usd0: 60,
      usd1: 0,
      usd: 60,
    });
    assert.equal(figures.depositUsd, 3);
    assert.deepEqual(asked, []);
  });

  it("gives no figure and asks for a scan pass while the position has no ledger", async () => {
    const { figures, asked } = await read({ tokenId: "9" });
    // No compound of the NFT left fees, so Fees Left Over is none all the same.
    assert.deepEqual(figures, { current: false, feesLeftUsd: 0 });
    assert.deepEqual(asked, ["9"]);
  });

  it("gives no figure and asks for a scan pass once a coin has moved since the ledgers' last block", async () => {
    writeFiles("7");
    const { figures, asked } = await read({
      balanceOf: (coin) => (coin === WPLS ? 101n : 0n),
    });
    assert.deepEqual(figures, { current: false, feesLeftUsd: 0 });
    assert.deepEqual(asked, ["7"]);
  });

  it("gives no figure and asks for a scan pass when the wallet's balances cannot be read", async () => {
    writeFiles("7");
    const { figures, asked, deps } = await read({
      balanceOf: () => {
        throw new Error("rpc down");
      },
    });
    assert.deepEqual(figures, { current: false });
    assert.deepEqual(asked, ["7"]);
    assert.equal(deps._walletPoolCoinsUsd, null, "nothing for the cleanup");
  });

  it("gives no figure, and asks nothing, before the bot loop can start a scan pass", async () => {
    const { figures } = await read({ tokenId: "9", withScan: false });
    assert.deepEqual(figures, { current: false, feesLeftUsd: 0 });
  });

  it("asks for no scan pass while one is running: the running pass is the same work", async () => {
    const { figures, asked } = await read({
      tokenId: "9",
      state: { _scanRunning: true },
    });
    assert.equal(figures.current, false);
    assert.deepEqual(asked, []);
  });

  it("asks for no scan pass after a pass that ended without the Lifetime figures ready: the 30-minute retry asks", async () => {
    /*- As on a first start, while the ledgers wait for a position not yet
     *  started: a pass after every check could not build them. Once a
     *  pass has left the figures ready, a ledger that falls behind is
     *  asked for at once again. */
    const waiting = await read({
      tokenId: "9",
      state: { lifetimeScanComplete: false },
    });
    assert.deepEqual(waiting.asked, []);
    const ready = await read({
      tokenId: "9",
      state: { lifetimeScanComplete: true },
    });
    assert.deepEqual(ready.asked, ["9"]);
  });

  it("keeps the wallet's whole balance of the two coins, at the poll's prices, for the cleanup, current ledger or not", async () => {
    // 100 WPLS at $2 and no HEX; read once, whoever's coins they are.
    const { deps } = await read({ tokenId: "9" });
    assert.equal(deps._walletPoolCoinsUsd, 200);
  });
});

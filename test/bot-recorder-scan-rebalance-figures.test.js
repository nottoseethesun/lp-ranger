"use strict";

/**
 * @file test/bot-recorder-scan-rebalance-figures.test.js
 * @description A scan pass and a Rebalance event waiting for its Activity
 *   Log figures, driven through the whole pass (`_scanAndReconstruct`,
 *   src/bot/bot-recorder.js).
 *
 *   The event needs no read of the NFT events: its figures come from the
 *   position's LP Position Accounting Ledger and from the old NFT's
 *   closed period in the epoch cache, so the pass prepares no read for
 *   it. At the pass's end the figures step finishes it once the ledger
 *   is built to its mint, and writes the finished record to the pool's
 *   event cache, the bot's own list of events and the next status answer
 *   (src/bot/bot-rebalance-figures.js; its own cases are in
 *   test/bot-rebalance-figures.test.js).
 *
 *   The pass's surroundings are stood in for by the shared harness
 *   (test/helpers/scan-pass-harness.js). The ledger is a real file, in
 *   the ledgers' folder of the test process's own scan-cache folder.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { format } = require("node:util");

/*-
 *  Refused outside the test runner, before the app loads: the pass reads
 *  the position's ledger from the folder the scan-cache folder holds, and
 *  a case here writes one there, which under `node --test` is this
 *  process's own and otherwise the install's.
 */
if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run test/bot-recorder-scan-rebalance-figures.test.js with node --test: it would write the operator's LP Position Accounting Ledgers",
  );

const { useRebalanceLog } = require("./helpers/rebalance-log");
const config = require("../src/lib/config");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { _setSinkForTests } = require("../src/lib/log");
const { compositeKey } = require("../src/lib/bot-config-v2");
const {
  deleteLedger,
} = require("../src/lib/lp-position-accounting-ledger-files");
const {
  writeLedger,
} = require("../src/bot/lp-position-accounting-ledger-writes");
const {
  WPLS,
  HEX,
  POOL: LEDGER_POOL,
  removal,
  mint,
  swap,
  run: rulesRun,
} = require("./helpers/lp-position-accounting-ledger-rules");
const {
  LEDGER_SCHEMA_VERSION,
} = require("../src/lib/lp-position-accounting-ledger-schema");
const {
  state,
  resetState,
  restoreMocks,
} = require("./helpers/bot-recorder-lifetime-mocks");
const {
  POOL_FLOOR,
  WALLET,
  waitingChain,
  run,
  load,
  position,
  pass,
  savedState,
} = require("./helpers/scan-pass-harness");

/*-
 *  The position's ledger, named for its NFT, #300, the one the waiting
 *  rebalance minted. Its coins are WPLS and HEX, both of 18 decimals, as
 *  `position()`'s are.
 */
const LEDGER_KEY = compositeKey(
  config.CHAIN_NAME,
  WALLET,
  config.POSITION_MANAGER,
  "300",
);
const E18 = 10n ** 18n;

/*-
 *  The ledger as the scan pass's build leaves it, built to #300's mint:
 *  #200 was minted with 1,000 of WPLS, its liquidity gave them back, half
 *  its WPLS was swapped for HEX, and the rest went into #300.
 */
function writeLedgerToTheMint() {
  const own = {
    key: LEDGER_KEY,
    coins: [WPLS, HEX],
    nfts: [
      { tokenId: "200", fromBlock: 5_000 },
      { tokenId: "300", fromBlock: 6_000 },
    ],
  };
  const { entries } = rulesRun({
    positions: [own],
    transactions: [
      mint(5_000, "200", [[WPLS, 1000n * E18]]),
      removal(5_990, "200", [[WPLS, 1000n * E18]]),
      swap(5_995, [WPLS, 500n * E18], [HEX, 490n * E18]),
      mint(6_000, "300", [
        [WPLS, 500n * E18],
        [HEX, 490n * E18],
      ]),
    ],
  });
  writeLedger(LEDGER_KEY, {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    lastBlock: 6_000,
    pool: LEDGER_POOL,
    entries: entries[LEDGER_KEY],
  });
}

describe("a rebalance waiting for its Activity Log figures", () => {
  let restoreLog;
  let restoreSink;
  let logged;
  beforeEach(() => {
    resetState();
    state.poolCreationBlock = POOL_FLOOR;
    /*-
     *  The figures look up this install's records of its rebalances in
     *  the rebalance log. A file that does not exist holds none, and
     *  the operator's own log is never read.
     */
    restoreLog = useRebalanceLog(
      path.join(os.tmpdir(), `no-rebalance-log-${process.pid}`),
    );
    logged = [];
    const keep = (...line) => logged.push(format(...line));
    restoreSink = _setSinkForTests({ log: keep, warn: keep, error: keep });
  });
  afterEach(() => {
    restoreSink();
    restoreLog();
    deleteLedger(LEDGER_KEY);
    restoreMocks();
  });

  it("has no read of the NFT events prepared for it by a pass with every Lifetime figure saved", async () => {
    /*-
     *  Its figures come from the position's ledger, not from the NFT
     *  events. The wallet here has no ledger, so the rebalance goes on
     *  waiting, for the pass that finds one built to its mint, and the
     *  log says so; the step did not fail.
     */
    const botState = savedState();
    const scan = load({ found: waitingChain });
    const events = await pass(scan, position(), botState);
    assert.equal(run.reads.length, 0, "the pass read the NFT events");
    assert.equal(botState._lifetimeResumeBuffer, null);
    const waiting = events.find((e) => e.txHash === "0xR2");
    assert.equal(waiting.figuresDue, true);
    assert.equal(run.cacheWrites.length, 0);
    assert.ok(
      logged.some((l) =>
        l.includes("1 Rebalance entry still waits for Activity Log figures"),
      ),
      logged.join("\n"),
    );
    assert.ok(!logged.some((l) => l.includes("not finished this pass")));
  });

  it("is finished by the pass from the position's ledger built to its mint, written to the event cache once, and published", async () => {
    /*-
     *  The whole road a waiting record takes through a pass: the step
     *  reads the position's ledger and this install's log, which holds
     *  the rebalance's prices; the finished record goes into the pool's
     *  event cache once, takes the waiting one's place in the bot's list,
     *  and reaches the dashboard as `rebalanceEvents`.
     */
    writeLedgerToTheMint();
    // #200's period, as the epoch rebuild leaves it: it gave back 1,000.
    state.cachedEpochs = {
      closedEpochs: [
        { tokenId: "200", drained: { raw0: String(1000n * E18), raw1: "0" } },
      ],
      liveEpoch: null,
    };
    const logFile = path.join(makeTestTempFolder("scan-pass-log"), "log.json");
    fs.writeFileSync(
      logFile,
      JSON.stringify([
        {
          chain: config.CHAIN_NAME,
          contract: config.POSITION_MANAGER,
          wallet: WALLET,
          newTokenId: "300",
          token0UsdPrice: 1,
          token1UsdPrice: 1,
          trigger: "out-of-range",
        },
      ]),
    );
    const restoreOwnLog = useRebalanceLog(logFile);
    const botState = savedState();
    let events;
    try {
      const scan = load({ found: waitingChain });
      events = await pass(
        scan,
        { ...position(), token0: WPLS, token1: HEX },
        botState,
      );
    } finally {
      restoreOwnLog();
    }

    const done = events.find((e) => e.txHash === "0xR2");
    assert.equal("figuresDue" in done, false, logged.join("\n"));
    assert.deepEqual(done.oldNftCoinsIn, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.oldNftCoinsOut, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.beforeRebalance, { amount0: 1000, amount1: 0 });
    assert.deepEqual(done.afterRebalance, { amount0: 500, amount1: 490 });
    assert.equal(done.leftBetweenTries, null);
    // $990 against the $1,000 #200 was minted with: -$10, -1%.
    assert.ok(Math.abs(done.historical.impermanentLossGainUsd + 10) < 1e-9);
    assert.ok(Math.abs(done.historical.impermanentLossGainPct + 1) < 1e-9);
    assert.equal(done.trigger, "out-of-range");
    assert.equal(run.cacheWrites.length, 1);
    assert.deepEqual([...run.cacheWrites[0].keys()], ["0xR2"]);
    assert.deepEqual(
      botState.rebalanceEvents.find((e) => e.txHash === "0xR2"),
      done,
    );
  });

  it("leaves reconstruction its own read", async () => {
    /*-
     *  The pass prepares no read for the rebalance, so reconstruction
     *  reads only the closed NFTs' histories, as it does on any pass
     *  whose lifetime scan reads nothing.
     */
    const scan = load({ epochReads: true, found: waitingChain });
    await pass(scan, position(), savedState());
    assert.strictEqual(run.epochCalls[0].readChainEvents, undefined);
    assert.equal(run.reads.length, 0);
    assert.equal(run.ownEpochReads, 1);
  });
});

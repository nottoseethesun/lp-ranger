"use strict";

/**
 * @file util/test/coins-in-transactions-on-wallet-key-and-days.test.js
 * @description
 * Tests for four things the wallet bookkeeping report settles before it
 * reads the chain (`util/bookkeeping/coins-in-transactions-on-wallet/`):
 * the lock on the cache of prices, which one run holds at a time; the
 * order the price services are asked in, read from LP Ranger's settings;
 * the saved api keys, opened by a stand-in so no case prompts; and the
 * last whole day, which cuts a range that reaches past it and refuses
 * one with no whole day. The run and its stand-ins are in `_wallet-report-run.js`;
 * each case names the moment the run happens, or takes its fixed one. No
 * case reads the install's own `app-data/` or reaches the network: the
 * lock is in the test process's own cache folder.
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

/*-
 *  Refused outside the test runner, before anything of the app loads.
 *  One case below writes bot-config.json and then deletes it. Under
 *  `node --test` that file is this process's own
 *  (src/lib/bot-config-v2.js); run as a plain script it would be the
 *  operator's, with its managed positions.
 */
if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run util/test/coins-in-transactions-on-wallet-key-and-days.test.js with node --test: it would write the operator's settings",
  );

const { cachePath } = require("../bookkeeping/usd-prices");
const { PRICE_CACHE_LOCK_FILE } = require("../bookkeeping/price-cache-lock");
const { openSavedKeys, noKeyNote } = require("../bookkeeping/saved-keys");
const { run, csvOf, readCsv, wroteCsv } = require("./_wallet-report-run");
const { botConfigPath } = require("../../src/lib/bot-config-v2");
const { readBotConfigDefaults } = require("../../src/lib/bot-config-defaults");
const {
  pastPriceOrder,
  _resetPriceOrderForTests,
} = require("../../src/bot/price-order");

const LOCK = cachePath(PRICE_CACHE_LOCK_FILE);

/** The ranking a past price is asked by, as the settings name it. */
const ORDER = "currentAndHistoricalPriceServiceOrder";

test("a run holds the lock on the cache of prices while it runs, and releases it", async () => {
  let holder = null;
  const { exitCode } = await run([], {
    unlock: async () => {
      holder = JSON.parse(fs.readFileSync(LOCK, "utf8"));
    },
  });
  assert.equal(exitCode, 0);
  assert.equal(holder.pid, process.pid, "held from before the keys are opened");
  assert.equal(fs.existsSync(LOCK), false);
});

test("a run stops while another run holds the lock, asking for no password", async () => {
  const other = { pid: 4242, takenAt: "2026-10-21T14:02:11.000Z" };
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  fs.writeFileSync(LOCK, JSON.stringify(other));
  try {
    let asked = false;
    const { err, exitCode, dir, chain } = await run([], {
      unlock: async () => {
        asked = true;
      },
    });
    assert.equal(exitCode, 1);
    assert.equal(asked, false);
    assert.equal(wroteCsv(dir), false);
    assert.equal(chain.asked.receipts, 0);
    assert.ok(
      err
        .at(-1)
        .startsWith(
          "Another run of the report holds the cache of prices: process " +
            "4242, since 2026-10-21T14:02:11.000Z. Run this one once it ends.",
        ),
      err.at(-1),
    );
    const kept = JSON.parse(fs.readFileSync(LOCK, "utf8"));
    assert.deepEqual(kept, other, "the other run's lock stays");
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
});

test("a run cut short while the password is asked for exits 1", async () => {
  let during = null;
  const { exitCode } = await run([], {
    unlock: async () => {
      during = process.exitCode;
    },
  });
  assert.equal(during, 1);
  assert.equal(exitCode, 0, "and 0 once the csv is written");
});

test("a run asks the price services in the order saved in LP Ranger's settings", async () => {
  /*-
   *  The settings file is the test process's own (bot-config-v2's test
   *  folder under `node --test`). The order is read before the keys are
   *  opened, so the stand-in that opens them sees it applied.
   */
  const saved = [...readBotConfigDefaults()[ORDER]].reverse();
  const settings = botConfigPath();
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(
    settings,
    JSON.stringify({ global: { [ORDER]: saved }, positions: {} }),
  );
  try {
    let applied = null;
    const { exitCode } = await run([], {
      unlock: async () => {
        applied = pastPriceOrder();
      },
    });
    assert.equal(exitCode, 0);
    assert.notDeepEqual(saved, readBotConfigDefaults()[ORDER]);
    assert.deepEqual(applied, saved);
  } finally {
    fs.rmSync(settings, { force: true });
    _resetPriceOrderForTests();
  }
});

test("the run stops when the password opens none of the saved keys, reading nothing", async () => {
  const unlock = async () => {
    throw Object.assign(new Error("That password opened no key."), {
      keyRefused: true,
    });
  };
  const { err, exitCode, dir, chain } = await run([], { unlock });
  assert.equal(exitCode, 1);
  assert.equal(wroteCsv(dir), false);
  assert.equal(chain.asked.receipts, 0);
  assert.equal(err.at(-1), "That password opened no key.");
  assert.equal(fs.existsSync(LOCK), false, "the lock is released");
});

test("a run with no api key saved asks for no password, says so, and writes its csv", async () => {
  /*-
   *  The report's own key step, not a stand-in: the key store is the
   *  test process's own file, which holds no key, so the step asks
   *  nothing. Only its prompt is replaced, by one that fails the case:
   *  the real one would wait on the terminal for ever.
   */
  const ask = async () => {
    throw new Error("a password was asked for");
  };
  const { out, exitCode, dir } = await run([], {
    unlock: () => openSavedKeys({ ask }),
  });
  assert.equal(exitCode, 0);
  assert.equal(wroteCsv(dir), true);
  const note = noKeyNote();
  assert.ok(out.includes(note), out.join("\n"));
});

test("a range reaching past the last whole day is cut there", async () => {
  /*-
   *  2026-10-20 06:00 UTC: 2026-10-19 is the last whole day in UTC, and
   *  2026-10-20 becomes whole when that day ends.
   */
  const { out, exitCode, dir } = await run(["--end-date", "2026-10-25"], {
    nowMs: Date.UTC(2026, 9, 20, 6),
  });
  assert.equal(exitCode, 0);
  assert.equal(
    out[0],
    "The report ends at 2026-10-19, the last whole day. 2026-10-20 " +
      "becomes whole at 2026-10-21 00:00:00 UTC, once the UTC day of its " +
      "last hour has ended.",
  );
  assert.equal(readCsv(csvOf(dir, "2026-10-19", "2026-10-19")).length, 9);
});

test("a range in a zone west of Greenwich waits for its last hour's UTC day", async () => {
  /*-
   *  2026-10-21 06:00 UTC is 01:00 on the 21st in Chicago: the 20th has
   *  ended there, but its last hours fall on the UTC 21st, which has not.
   */
  const { out, dir } = await run(
    ["--time-zone", "America/Chicago", "--end-date", "2026-10-20"],
    { nowMs: Date.UTC(2026, 9, 21, 6) },
  );
  assert.equal(
    out[0],
    "The report ends at 2026-10-19, the last whole day. 2026-10-20 " +
      "becomes whole at 2026-10-21 19:00:00 America/Chicago, once the UTC " +
      "day of its last hour has ended.",
  );
  assert.ok(
    readCsv(csvOf(dir, "2026-10-19", "2026-10-19", "America-Chicago")).length >
      0,
  );
});

test("a range with no whole day writes nothing, and asks for no password", async () => {
  let asked = false;
  const { err, exitCode, dir, chain } = await run([], {
    nowMs: Date.UTC(2026, 9, 19, 23),
    unlock: async () => {
      asked = true;
    },
  });
  assert.equal(exitCode, 1);
  assert.equal(asked, false);
  assert.equal(chain.asked.receipts, 0);
  assert.equal(wroteCsv(dir), false);
  assert.equal(
    err.at(-1),
    "No day of the range is whole yet, so no csv was written: 2026-10-19 " +
      "becomes whole at 2026-10-20 00:00:00 UTC, once the UTC day of its " +
      "last hour has ended.",
  );
});

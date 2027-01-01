# Testing

## No Mirroring

**Never copy-paste a SUT function into its test file.** A "mirror" or "in-test replica" — the pattern of re-expressing a browser/server function locally in the test to sidestep an import obstacle — is banned. Mirrors silently drift from the real code, so a green test says nothing about whether the SUT still works.

Smell: docstrings that say `Mirror of …`, `In-test replica`, or "mirror is small enough to keep in lockstep by inspection." If you're tempted to write those, stop.

**Correct pattern** — when a function is module-private and needs testing, **extract it as an exported pure decision** and drive the export directly:

- **Browser tests** (`test/dashboard-*.test.js` and any other test targeting `src/client/web/js/*.js`): use `require("global-jsdom/register")` at the top of the file, then `await import("../src/client/web/js/<module>.js")` inside a `before` hook, then assert against the real exports. Templates: `test/dashboard-throttle.test.js`, `test/dashboard-helpers.test.js`, `test/dashboard-idle.test.js`. Every test run passes `--no-experimental-webstorage` (`scripts/check.js` and the npm `test` scripts): Node 25 and later put a `localStorage` of their own on the global object, which reads as `undefined` without a storage file, and `global-jsdom` would leave it in place of jsdom's.
- **Node tests** (`src/bot/`, `src/server/`, `src/lib/`): direct `require("../src/<folder>/<module>.js")`. No import obstacle — mirrors have no excuse.

When the private helper's logic is entangled with I/O (DOM writes, network, module-singleton state), extract only the **pure decision** (accepts state as parameters, returns the intended action) and leave the I/O in the wrapper. See PRs #167–#172 for the extract-then-test pattern applied across ~30 dashboard helpers.

Runtime code changes done for testability must be behaviour-neutral under the bundled build — the wrapper still calls the same code path, it just routes the decision through an exported function.

## Test Runner

Node's built-in `node:test` runner. No chain runs under the tests: each fakes ethers and the rpc endpoints with stubs, and the price services and the aggregator with the helpers in `test/helpers/` (see "No outside service asked" below). Run with:

```bash
npm test                # node --test on test/, test/eslint-rules/, test/stylelint-rules/ and util/test/
npm run test:coverage   # with --experimental-test-coverage (Node 20+)
npm run test:watch      # watch mode
npm run check           # The gate: the build, then lint (JS+CSS) + tests + coverage (≥80%)
```

Each of them builds first (`npm run build`), so a test may read what the
build writes. `test/helpers/built-web-client.js` finds the latest build's
files in `src/client/web/dist/`.

Every run of a suite, `npm run check` and the npm `test` scripts alike, passes `--test-timeout=60000`. A test or hook still running after a minute fails, by name, and the rest of its file runs. The limit is per test, about six times the slowest today. It cannot end a test file that leaves a timer running, whose process never exits. In CI the check job's 20-minute cap does (`timeout-minutes` in `.github/workflows/ci.yml`); locally the gate waits until stopped.

## Optional Tests

A test that is time-consuming, or needs the developer at the keyboard, is
optional. It has an npm command of its own, and sits in
`util/test/optional/`, which no suite and no gate reaches. There is one,
and it is both:

```bash
npm run test:settings-and-caches-on-lxd
```

It carries this installation's own settings and caches to a fresh
installation in an lxd instance, with the commands an operator runs
(`util/end-user/settings-and-caches-transfer/`), and starts LP Ranger
there on them:

1. It builds, and exports here. LP Ranger must be stopped first, or the
   export refuses.
2. It makes the instance with a fresh installation in it, and imports the
   file there. Each imported file must be the same as here, byte for byte,
   and none that LP Ranger keeps may be missing.
3. It starts LP Ranger there and prints its dashboard's address. You open
   it and unlock the wallet with its password.
4. It waits until the wallet is unlocked and, when this installation
   manages positions, until LP Ranger manages one of them there. Then all
   has passed. You may look at the dashboard first; Enter ends the test.

It needs lxd, and an installation with a wallet. Your part aside, it takes
about half a minute, and longer the first time, when lxd downloads the
image.

The LP Ranger in the instance can send no transaction and no Telegram
alert. It runs as the gallery tool's copy does, in dry-run mode with
[the send block](../util/gallery-screenshots/engineering.md#the-send-block)
in place, without the Telegram keys and with auto-compound off. The
instance and the exported file are removed as the test ends, whether it
passed, failed or was stopped with Ctrl+C.

The rest of this page is about the suite's tests. This one reads the
operator's own files, and the LP Ranger in the instance asks the rpc
endpoints and the price services, as it does here.

## 95% Coverage Regions

The suite as a whole must keep at least 80% line coverage, and
`npm run check` enforces that. Some code is held higher: **95% of lines
and 95% of branches, in each file on its own**. A file in a region cannot
lean on the rest of the suite's average, because an untested path there
can cost an operator real money.

The 95% figure is not yet a gate in `npm run check`. Measure it as
described below whenever a file in a region changes.

### Swap and aggregator

Every swap a rebalance or a compound makes runs through these files:

| File | What it does |
| --- | --- |
| `src/bot/rebalancer-swap.js` | The ratio math, and the order swaps are tried in: aggregator, aggregator in chunks, V3 router |
| `src/bot/rebalancer-aggregator.js` | Quote, approve, send and confirm through the aggregator, with its retries and its cancel on timeout |
| `src/bot/aggregator-quote-request.js` | One quote request under its time limit, with the aggregator's reasons on a refusal |
| `src/bot/aggregator-nonce-settle.js` | Works out what mined once a swap's wait has run out |
| `src/bot/rebalancer-router.js` | The V3 router swap, in the position's own pool |
| `src/bot/rebalancer-swap-impact.js` | The price-impact check against the slippage setting, and the refusal of a quote that names no impact |
| `src/bot/rebalancer-correct.js` | Corrective swaps, after the main swap moves the tick |
| `src/bot/rebalancer-execute.js` | Swap and adjust: the range shift, the pre-mint check, the result |
| `src/bot/compounder-swap.js` | The compound's ratio-correcting swap |
| `src/bot/swap-gates.js` | The dust and gas checks in front of every swap |
| `src/bot/slippage-resolver.js` | Which slippage figure a swap uses |
| `src/bot/rebalancer-pools.js` | The shared ABIs and constants, the deadline and approvals (`_ensureAllowance`), the pool's state read with its retries, and liquidity removal |

Coverage, as `npm run check` reports it:

- **Lines.** 100% in every file.
- **Branches.** 100%, except one branch each in
  `rebalancer-aggregator.js` and `rebalancer-swap.js`, listed below.

A branch inside a block counts only once some test runs that block, so a
file's branch total can move by one between Node versions, or after a
test elsewhere starts entering the block. Re-measure rather than trust
the figures above.

The tests that hold them there:

- `aggregator-swap-paths.test.js`, `aggregator-swap-branches.test.js`,
  `aggregator-nonce-settlement.test.js`,
  `aggregator-router-fallback.test.js` and
  `aggregator-quote-impact.test.js` cover the aggregator. Their shared
  stage is `helpers/aggregator-harness.js`: scripted quotes served by a
  local http server, scripted receipts and chain state, around the real
  swap code.
- `rebalancer-router-branches.test.js` covers the V3 router.
- `rebalancer-correct.test.js` and `rebalancer-correct-branches.test.js`
  cover the corrective swaps.
- `rebalancer-execute-swap-adjust.test.js`, `compounder-swap.test.js`,
  `compute-desired-edges.test.js` and `swap-gates.test.js` cover the rest.

### Finding the branches a file misses

`npm run check` writes each file's line and branch percentages to
`test/report-artifacts/tests.tap`, but that table names only the missed
lines. The same run also writes an lcov report,
`test/report-artifacts/raw-data/lcov.info`, which names the missed
branches. Under a file's `SF:` line, each `BRDA:<line>,<block>,<branch>,<hits>`
with hits `0` is a branch no test took.

Take it from `npm run check` rather than from a test run of your own.
`npm run check` backs up the operator's settings and every scan cache
around its tests, as `npm run wipe-settings` does; a direct `node --test`
of the whole suite has neither protection.

### Branches still uncovered, and why

A branch no caller can reach is removed, together with any test that
existed only to reach it; it is not listed here. What is left is
reachable, from data the app does not control, but a test of it would
pin a meaningless input as if it were correct:

- **`rebalancer-aggregator.js`.** A quote with no calldata.
- **`rebalancer-swap.js`.** The in-range fallback's guard against
  reference amounts of zero, which only extreme ticks produce.

## Production File Protection

`scripts/check.js` automatically backs up all production cache and config files before tests run and restores them after (via try/finally — runs even if the test process exits non-zero).

### Protected files

**Operator runtime state (gitignored, protected by backup pass):**

- `app-config/user-configurable/bot-config.json` — the managed positions and their settings
- `app-config/user-configurable/bot-config.backup.json` — automatic snapshot
- `app-config/user-configurable/wallet.json` — encrypted wallet key
- `app-config/user-configurable/api-keys.json` — encrypted third-party API keys (Moralis, Telegram, etc.)
- `app-data/position-records.json` — each position's records: HODL baseline, compound history, gas, last compound time, failed moves' gas
- `app-data/rebalance_log.json` — historical rebalance event log
- `app-data/pool-daily-counts.json` — each pool's rebalances today, which keep Max Rebalances / Day across a restart

The `app-config/app-defaults-for-user-configurable/` subdir (including the tracked `api-keys.example.json` format template) is shipped repo content and is excluded from backup/delete. Each operator-state directory (`app-config/user-configurable/` and `app-data/`) is tracked via its own `README.md`; the gitignored contents are protected by the backup pass on the same "operator state" footing as `.env`.

**`app-data/scan-cache/` directory (`src/lib/scan-cache-dir.js`; under `node --test` each test process has its own instead):**

- `pnl-epochs-cache.json` — reconstructed P&L epochs (expensive to rebuild)
- `historical-price-cache.json` — historical token prices, from whichever price service gave each: GeckoTerminal, CoinGecko's own api with a key, DefiLlama or Moralis
- `block-time-cache.json` — block-number → timestamp cache
- `gecko-pool-cache.json` — GeckoTerminal pool base/quote orientation, and which pool a bare token's price is read from
- `event-cache-*.json` — per-pool rebalance event scan results
- `lp-position-cache-*.json` — LP position enumeration results
- `nft-mint-date-cache.json` — NFT mint timestamps
- `token-symbol-cache.json` — token symbol lookups
- `lp-position-accounting-ledgers/` — a folder of its own inside it: each position's LP Position Accounting Ledger, one file per position, and each wallet's deposits that wait, one file per wallet (`src/lib/lp-position-accounting-ledger-files.js`)

### How it works

1. Before tests: `backupProdFiles()` copies every file under the operator-state dirs (`app-config/user-configurable/`, `app-data/`, `app-data/scan-cache/` and the ledgers' folder inside it, each preserving its tracked `README.md`; a folder the install does not have yet is passed over, so the restore makes none) to a `mkdtempSync` directory, then `wipeRuntimeFiles()` deletes the originals so tests start from vanilla state
2. Tests run. None may create, change or delete a file in those folders: the gate reads them before and after the tests and fails the run on any change, a file written and put back included (its "Folders kept" row).
3. After tests (try/finally in `check.js`): `restoreProdFiles()` deletes any test-created files and copies the backed-up originals back into place

The backup is the safety net, not the way a test keeps clear of those files. Under `node --test` most of them are a test process's own already, and a test that needs a file of its choosing points it at a `makeTestTempFolder` folder itself; "Temp folders" below says which files, and how a test names one. A test never snapshots and restores an operator file.

### `logs/`

The backup pass covers `app-config/user-configurable/`, `app-data/`,
`app-data/scan-cache/` and the ledgers' folder inside it. It does
**not** cover `logs/`. The two files there are handled differently.

**`logs/error.log`.** Under `node --test` the error log is a file in a
temp folder of the test process's own (`src/lib/error-log.js`, made the
first time it is asked for). Some tests drive code that records a
failure in it: `test/bot-recorder-lifetime-catastrophic.test.js` writes a
scan failure for NFT #161973 that never happened, and it never reaches
the operator's error log. `npm run check` does not touch the operator's.

**`logs/lp-ranger.log`.** Nothing restores it after a test run.

That file is the operator's own log — `--log-file` opens it in append
mode, so it accumulates across runs and a delete is permanent. It is
gitignored, so its loss is reported nowhere and the suite still exits 0.

The path that reaches it is logging.json's `path`, the relative
`"logs/lp-ranger.log"` as shipped, which `bootLogFile`
(`src/lib/boot-log-file.js`) takes when `--log-file` names no path, and
which `resolveLogFilePath` (`src/lib/log-file.js`) resolves against
`process.cwd()`. Any test that boots the logger from the
repo root without supplying an explicit path therefore opens the live
file. Run such a test in a `mkdtempSync` working directory instead —
`loadMergedDefaults` resolves from `__dirname`, so moving cwd does not
disturb config reads. `test/boot-log-file.test.js` does this, and
asserts in an `after` hook that the file survived the suite.

### Adding new cache or config files

When adding a new disk-backed cache or config file:

1. If it's a scan cache → name its file with `scanCachePath` (`src/lib/scan-cache-dir.js`), which puts it in `app-data/scan-cache/`, or under `node --test` in the test process's own folder. Protected by the backup pass, and out of every test's reach.
2. If it's runtime state the operator chose (may include user secrets) → put it in `app-config/user-configurable/`; if it's state the bot records → in `app-data/`. Both folders are protected by the backup pass.
3. If it's a tracked shipped default → put it in `app-config/app-defaults-for-user-configurable/`. Excluded from the protection scan (it's committed to git). Operators override at the matching `app-config/user-configurable/<same-name>.json` (gitignored, protected by the backup pass). Every value in a file there is checked for type and range by `test/shipped-config-values.test.js`, against the file's JSON Schema in `src/lib/settings-file-rules.js` (`SETTINGS_FILE_SCHEMAS`), the one the startup check holds an install's own values to. A schema names every key its file takes and requires each, so a value added to a shipped file fails that test, naming it, until its schema names it; a file that holds no settings is named in `NOT_SETTINGS_FILES` instead. `npm run check` runs that test, `test/setting-bounds.test.js` and `test/shipped-env-example-values.test.js` before every other test (`configValueTests()` in `scripts/check.js`), so a wrong shipped value is reported as the cause before the failures it causes.
4. Document new files in this file under "Protected files".

### Vanilla state

Before tests run, `check.js` deletes all production config and cache files so the code starts from its own built-in defaults (`loadConfig()` returns `{global:{},positions:{}}` when no file exists). No duplicate fixture files are maintained — the defaults live in the code itself. After tests, production files are restored from backup.

### Test config files

Tests that need config files should either:

- Make a temp folder with `makeTestTempFolder` (see "Temp folders" below) and pass it as the `dir` parameter to `loadConfig(dir)` / `saveConfig(cfg, dir)`
- Or call them with no directory: under `node --test` that resolves to the test process's own temp folder, never the operator's `bot-config.json` (`_appConfigDir`, `src/lib/bot-config-v2.js`)

Default/vanilla config values come from `.env.example` and the shipped JSON files under `app-config/app-defaults-for-user-configurable/` in the repository.

### Temp folders

A test run leaves no folder behind. A test that needs a folder of its own takes one from `makeTestTempFolder(purpose)` (`src/lib/test-temp-folders.js`). It is made in the system's temp directory, named `lp-ranger-test-<purpose>-<pid>-<random>`, and removed when the test process exits, whether its tests passed or failed: one exit hook per process removes them all, so a file may make as many as it needs without Node's warning past ten exit hooks. The config folder above is one of these, and so are the records file's folder (`src/lib/util/position-records.js`), the rebalance log's (`src/lib/config.js`, when `LOG_FILE` names none), the error log's (`src/lib/error-log.js`), the scan-cache folder, with the LP Position Accounting Ledgers' folder inside it (`src/lib/lp-position-accounting-ledger-files.js`), today's rebalance counts' (`src/bot/pool-daily-counts-file.js`), the api-key store's folder (`src/lib/api-key-store.js`, when `API_KEYS_FILE_PATH` names no file) and the wallet's (`src/lib/wallet-manager.js`, when `WALLET_FILE_PATH` names none). A folder made any other way is removed by the test that made it, in a `finally` or an `after` hook.

This list is the one home of what keeps a test off the operator's files; the other docs point here. A test that needs a file of its choosing names it in the variable for it (`WALLET_FILE_PATH`, `API_KEYS_FILE_PATH`, `LOG_FILE`, each asked on every read and write; `useRebalanceLog` in `test/helpers/rebalance-log.js` sets the last), or passes a `dir` to `loadConfig` / `saveConfig` (above). Under `node --test` no `.env` is read either (`envFilePath`, `src/lib/env-settings.js`). These are not redirected: the folder of the operator's copies of the settings files (`LP_RANGER_USER_CONFIG_DIR`), which a test points at a folder of its own when it must not read them; `logs/lp-ranger.log`, which only a test that turns logging to a file on opens, from a working folder of its own (see "`logs/`" above); and `app-data/` as the bookkeeping report sees it (`util/bookkeeping/coins-in-transactions-on-wallet/`, a tool beside the app that reads the bot's records and caches and writes a csv of a wallet's coin moves), whose tests name a folder of their own in `appDataDir`. The redirects follow the runner's marker (`NODE_TEST_CONTEXT`), so a test file run as a plain script (`node test/x.test.js`) would reach the operator's files. The files that would write them refuse to run so: `test/_bot-loop-helpers.js`, which the suites that run the poll cycle load, `test/server.test.js` and `test/server-spa-fallback.test.js`; `test/plain-script-refusals.test.js` holds them to it.

A process stopped outright (Ctrl+C, kill -9) cannot remove its folders, so `npm run check` removes them before its tests start: each `lp-ranger-test-` folder whose process, named in the folder's name, is no longer running. A running process's folder is left alone, so a test run under way elsewhere keeps its files.

Why the system's temp directory and not the project's `tmp/`: anything left in the project's `tmp/` stays in the install. The system's temp directory is outside the install, and most systems clear it at boot. Why a folder per process and not one shared folder: the runner runs test files in parallel processes, which would overwrite one another's files.

### Settings moved off what ships

A test of a configured value runs on a value other than the shipped one. At the shipped value, code with that figure typed in passes too. There are three ways to move one, each set up before anything under `src/lib/` loads, since the loader reads its folders' paths as it loads:

- **An operator's override.** Write the file into a `makeTestTempFolder` folder and point `LP_RANGER_USER_CONFIG_DIR` at it. Most tests do this. `useQuickBoundedReads(purpose)` (`test/helpers/quick-bounded-reads.js`) does it for a test whose cases make a bounded read fail (`boundedRead`, `src/bot/bounded-read.js`: pool state, the re-open check's wallet read, the balance read after a swap, a pool's ticks). Called in the test's first lines, it writes such a file with one setting, a millisecond before the same endpoint is asked again, in place of the seconds that ship. A test that does not call it waits those seconds at each repeated attempt. To count a read's attempts at a figure other than the shipped one, a test hands the helper a second setting, `boundedReadAttemptsPerEndpoint`, and takes its expected count from that figure. The call returns the file's path, for a test that moves a setting between its cases.
- **`.env`.** Set the variable in `process.env`. Under `node --test` no `.env` file is read (`envFilePath`, `src/lib/env-settings.js`), so a test sees what it sets, and any variable the shell exports, which the gate passes on to the tests.
- **A copy of the shipped folder.** For what reads the shipped files alone, such as the User Manual's build, or a test of how a reader copes with a broken shipped file: `useShippedDefaultsCopy()` (`test/helpers/shipped-defaults-copy.js`) copies the folder and points `LP_RANGER_DEFAULTS_DIR` at the copy, and `changeShippedCopy` changes values in it. `useMovedHelpSettings()` (`test/helpers/help-settings-moved.js`) moves every value the help quotes. A test never writes the tracked file itself; `test/tests-leave-shipped-files-alone.test.js` fails one that does.

A test that checks the shipped values themselves, such as the manual on disk, reads the tracked files and moves nothing.

### No outside service asked

A test asks no service outside the machine. A result that depends on a third party fails when that party changes its answer, and the app's own budget of calls a minute to GeckoTerminal can make a test wait out a whole minute. Two stand-ins cover what the tests reach:

- **Prices.** A test that reaches a price lookup, through a poll, a rebalance, a compound or a swap gate, requires `test/helpers/price-stand-ins.js` before any module that reads a price (they are bot modules, in `src/bot/`) or loads one (the bot's interface, or `test/_bot-route-adapters.js`, which builds the server's routes over it; no server module loads a bot module), since those modules take the lookups when they load. A token's current price and the dust unit's then answer from a fixed table: the chain's wrapped native coin and the dust unit at steady prices, and every other token unpriced, unless the test gives it a price (`priceToken`).
- **The aggregator.** A test whose swap asks for a quote but is not about the aggregator's own handling starts a local aggregator (`startLocalAggregator`, `test/helpers/local-aggregator.js`) and points the chain's aggregator url at it. It refuses every quote, as the live aggregator refuses the fixtures' made-up tokens, or answers as a case scripts it. A test of the aggregator's own handling stages it with `test/helpers/aggregator-harness.js`.
- **A Manage's pool check.** The bot's Manage (`src/bot/position-lifecycle.js`) reads the position's pool from the chain and refuses the position when it cannot, so a test that drives a Manage past that check passes `poolReadStandIn()` (`test/helpers/pool-read-stand-in.js`) as its `ethersLib` and `readProvider`: each NFT open, alone in a pool of its own.
- **A pool's ticks.** The chart under Position Stats reads a pool's liquidity at every tick through Multicall3 (`src/bot/pool-ticks.js`). `madeUpPool` (`test/helpers/made-up-pool.js`) builds what a pool's contract holds from the positions a test puts in it, and `madeUpChain` is an endpoint that answers from it. The bot asks through the real ethers library, so the stand-in decodes real requests, and keeps each with its block and the size of its answer. **Keep a made-up pool's bitmap short.** ethers encodes and decodes every call on both sides, so one reading of a pool with a tick spacing of 1 (6,932 words) takes about two seconds alone and several times that inside the gate. One test reads such a pool, at the smallest answer the setting allows, where it is quickest. Every other test of a reading split across requests shares one reading, taken in a `before`, of a pool with a tick spacing of 10 (694 words). A test of the page takes the bot's own answer from such a pool (`chartAnswer`) and the dashboard's own page with a scripted server (`openChartPage`), both in `test/helpers/pool-chart-page.js`. jsdom lays nothing out, so that helper stands in for the size of the drawing and for `ResizeObserver`.

To find a test that still asks an outside service, run the gate with a preload that records every request leaving the machine (`NODE_OPTIONS="--require <preload>"`, subscribing to `undici:request:create`); `npm audit` is the only stage that should appear.

### A free port for every test that listens

A test that starts the server, or a child process that listens, takes its port from `freePort()` (`test/helpers/free-port.js`), never a fixed number, however high. The system hands out ports in the same range (32768–60999 on Linux) for outgoing connections, so a fixed port can be held by another program at that moment, and the test then fails with nothing wrong in the code.

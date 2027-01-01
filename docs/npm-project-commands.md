# LP Ranger — `npm` Project Commands

Every command defined in `package.json`, what it does, and what to type.

Companion to [`docs/engineering.md`](engineering.md), which covers how the
system works. This file covers how to drive it.

---

## Table of Contents

- [Passing Flags](#passing-flags)
- [Getting Help on Any Command](#getting-help-on-any-command)
- [Lifecycle Commands](#lifecycle-commands)
- [Developer Tools](#developer-tools)
- [End-User Tools](#end-user-tools)
- [Test](#test)
- [Commands That Are Usually Not Run Alone](#commands-that-are-usually-not-run-alone)
- [Command Notes](#command-notes)
  - [Before Running Any Lint or Test Command](#before-running-any-lint-or-test-command)
  - [Logging to a File](#logging-to-a-file)
  - [Stopping a Running Install](#stopping-a-running-install)
  - [Dependency Cycles](#dependency-cycles)
  - [Wallet and Scan-Cache Resets](#wallet-and-scan-cache-resets)
  - [Housekeeping](#housekeeping)

---

## Passing Flags

Run with `npm run <name>`; `start`, `test` and `stop` also work without
`run`. Flags go after a `--` separator:

```sh
npm run build-and-start -- --verbose
npm start -- --unlock-at-terminal
npm test -- --test-name-pattern="failover"
```

The `--` is what tells npm the rest belongs to the script rather than to
npm itself. Without it `npm run start --verbose` sets an npm config flag
and the server never sees it, and npm 12 stops at a flag it does not
know, such as `npm run start --unlock-at-terminal`, with `EUNKNOWNCONFIG`,
before the script runs.

---

## Getting Help on Any Command

The server, the headless bot, the commands that start them, and five
commands that delete or stop something take `--help` (or `-h`):
`npm run clean` (with `npm run dev-clean` and `npm run clean:log`, which
run the same script), `npm stop`, `npm run clear-blockchain-scan-cache`,
`npm run reset-wallet` and `npm run delete-all-caches-and-logs`. Each
prints its flag list and exits without starting anything:

```sh
npm run build-and-start -- --help
npm start -- --help
npm run bot -- --help
npm run debug -- --help
npm run debug-bot -- --help
npm run clean -- --help
npm stop -- --help
npm run clear-blockchain-scan-cache -- --help
npm run reset-wallet -- --help
npm run delete-all-caches-and-logs -- --help
```

Those five also refuse an argument they do not take, before they delete
or stop anything, so a mistyped flag never sets them to work.

The four commands of the two transfer tools,
`npm run export-blockchain-scan-cache`,
`npm run import-blockchain-scan-cache`,
`npm run export-settings-and-caches` and
`npm run import-settings-and-caches`, take `--help` too, and refuse an
argument they do not take ([End-User Tools](#end-user-tools)).

`--help` starts no server and no bot, writes nothing to the log file, and
prints no startup banner — so a help listing can never be mistaken for a
running process. `npm run dev -- --help` is the exception: it runs the
whole build first, then prints the help and waits for a file change,
since `node --watch` keeps running after the script exits. Stop it with
Ctrl+C.

Not every other command reads `--help`; one that does not ignores it and
does its work: `npm run gentle-stop -- --help` stops the server once
nothing is under way, and `npm run wipe-settings -- --help` moves your
settings aside.

The text comes from `src/server/server-cli-help.js` (the server's and
build-and-start's) and `src/bot/bot-cli-help.js` (the headless bot's),
which share the options and environment in `src/lib/cli-help.js`, so the
help output and the tables below describe the same flags. Those five
commands print their own, each from its script in `scripts/`.

---

## Lifecycle Commands

Starting and stopping a running install.

| Command | Flags | Description | Example |
| ------- | ----- | ----------- | ------- |
| `bot` | `--verbose`/`-v`, `--log-file [PATH]`, `--delete-pre-existing-log-file`, `--help`/`-h`, `--start-with-price-lookups-unpaused` | Headless bot, no dashboard. Requires `PRIVATE_KEY` in `.env` or an imported wallet. Price lookups start paused to conserve quota; the flag disables that for continuous P&L cache warming. The log flags: see [Logging to a File](#logging-to-a-file). | `npm run bot -- --log-file --delete-pre-existing-log-file` · `npm run bot -- --start-with-price-lookups-unpaused` · `npm run bot -- --help` |
| `clear-blockchain-scan-cache` | `--dry-run`, `--help`/`-h` | Delete every blockchain scan cache in `app-data/scan-cache/`, the LP Position Accounting Ledgers in it included. Refuses to run while the server is up. `--dry-run` lists what would go without deleting. See [Wallet and Scan-Cache Resets](#wallet-and-scan-cache-resets). | `npm run clear-blockchain-scan-cache -- --dry-run` |
| `delete-all-caches-and-logs` | `--help`/`-h` | Delete all of LP Ranger's caches and logs, once you type `YES`, and start nothing after: the way to clear them when you run the headless bot, which you then start again with `npm run bot`. A running LP Ranger is stopped first, the server and then the headless bot, each once nothing is under way. It deletes what `npm run build-and-start -- --delete-all-caches-and-logs` deletes, which then builds and starts the server. See [Wallet and Scan-Cache Resets](#wallet-and-scan-cache-resets). | `npm run delete-all-caches-and-logs` |
| `gentle-stop` | — | The recommended way to stop the server: asks it to stop once nothing is under way, then prints what it is still finishing until it exits. See [Stopping a Running Install](#stopping-a-running-install). | `npm run gentle-stop` |
| `start` | `--verbose`/`-v`, `--log-file [PATH]`, `--delete-pre-existing-log-file`, `--help`/`-h`, `--unlock-at-terminal` | Start the dashboard server and, once the wallet is unlocked, every position saved as managed. `--unlock-at-terminal` asks for the wallet password at the terminal as the server starts. The dashboard is still served and can unlock the wallet meanwhile; with no password from either, the server exits. Does not build first; a `prestart` hook verifies the artifacts exist. The log flags: see [Logging to a File](#logging-to-a-file). | `npm start -- --log-file --delete-pre-existing-log-file` · `npm start -- --verbose` · `npm start -- --help` |
| `stop` | `--help`/`-h` | Force-stop: reads `tmp/lp-ranger.pid` and sends SIGTERM, the same path as Ctrl+C. The server exits within three seconds, cutting off any rebalance or compound under way; prefer `npm run gentle-stop`. Falls back to an lsof-by-port lookup when there is no PID file, or its PID is no longer the server's. See [Stopping a Running Install](#stopping-a-running-install). | `npm stop` |

---

## Developer Tools

Building, running from source, debugging, inspecting the codebase, and
resetting local state.

| Command | Flags | Description | Example |
| ------- | ----- | ----------- | ------- |
| `api-doc` | — | Build the Scalar API reference from `docs/openapi.json` into `tmp/api-doc/`, then serve it at `http://localhost:5556`. A full build (`build`, or the start of `build-and-start`) writes it again too: with this running, reload the page after one to see the new reference. | `npm run api-doc` |
| `api-keys` | `set <service>`, `check-password`, `serve [--idle-minutes <n>]`, `ask <target> <path>`, `--help`/`-h` | The api-key tool (`util/dev/api-keys/`): list the api keys of the price services (DexTools, CoinGecko, Moralis), each saved or not, and ask for each one not saved, typed at a prompt that shows nothing and saved encrypted in the app's key file. `serve` opens the saved keys with the LP Ranger password and forwards requests to the services with them; `ask` sends one request through it. Every command and argument: [The Api-Key Tool — Commands](util/api-keys/commands.md). | `npm run api-keys` · `npm run api-keys -- set dextools` · `npm run api-keys -- serve` · `npm run api-keys -- --help` |
| `build` | — | Full build: the fonts, the version file, the API reference (`tmp/api-doc/`, which `api-doc` serves), the manual and disclosure content, the UI tokens, then the web client the server sends, written into `src/client/web/dist/`: the pages with their icons put in, the esbuild bundles (the dashboard's and the User Manual's), and every image, stylesheet, font and sound. Every file there but a page has the build's stamp in its name, such as `css/style.v<ms>.css`. The one file git tracks that it writes is the User Manual's page, where it keeps the shared help copy and the figures current. The last build's files stay until the next, for a page still open. | `npm run build` |
| `build-and-start` | `--verbose`/`-v`, `--log-file [PATH]`, `--delete-pre-existing-log-file`, `--delete-all-caches-and-logs`, `--help`/`-h` | Do a full `build`, then start the server, and while it runs build the front end again each time one of its files changes, as `build:watch` does. Reload the browser tab to see an edit to any page, the User Manual included, or to a script, stylesheet, image, text or layout setting. An edit to the server, the bot or a setting they read takes a restart, and one to the API reference the next full build. If the first build fails, no server starts. A later edit that does not build is reported in the terminal, and the last build stays in place. The usual command after pulling changes, and for working on the front end: [See Your Edits as You Work](../README.md#see-your-edits-as-you-work). The log flags: see [Logging to a File](#logging-to-a-file). `--delete-all-caches-and-logs`, build-and-start's own, first deletes all of LP Ranger's caches and logs: every scan cache, the figures worked out from the blockchain for each position, the rebalance log wherever `LOG_FILE`, or else `log.file` in `app-runtime.json`, puts it, outside the install folder too, and the diagnostic log and the error log inside the install folder. Today's rebalance counts are kept. It is the way back from a damaged one, such as a rebalance log LP Ranger stopped for, unable to read it. It says so first, that a running LP Ranger is stopped first, and that the rebuild from the blockchain can take several hours, and goes on only when you type `YES`; any other answer stops it, stopping and deleting nothing. Then it stops a running server as `npm run gentle-stop` does, and then a running headless bot the same way, by the signal SIGUSR2: each finishes a rebalance, compound or scan under way, then exits. Nothing is deleted until each has. The wallet, keys and settings are kept. Then the server starts, in place of a headless bot that ran: if you run the headless bot, use `npm run delete-all-caches-and-logs` instead, which deletes the same and starts nothing after. | `npm run build-and-start -- --log-file --delete-pre-existing-log-file` · `npm run build-and-start -- --log-file /tmp/burn-in.log` · `npm run build-and-start -- --delete-all-caches-and-logs` · `npm run build-and-start -- --help` |
| `build:watch` | — | Do a full `build`, then build the front end again each time one of its files changes, by esbuild's watch mode, until you stop it with Ctrl+C. `build-and-start` does the same while its server runs, so run this one beside a server started another way, such as `dev`, in a terminal of its own. Each build writes `src/client/web/dist/` under a new stamp, so a reloaded page loads the new files. The manual and disclosure content and the UI tokens are written again with it; the fonts, the version file and the API reference are not. An edit that does not build is reported there, and the last build stays in place. | `npm run build:watch` |
| `clean` | `--help`/`-h` | Full reset to fresh-clone state: wallet, bot config, API keys, position records, rebalance log, every scan cache in `app-data/scan-cache/`, logs and build artifacts. Rebuild before starting again. Any other argument is refused before anything is stopped or deleted. See [Wallet and Scan-Cache Resets](#wallet-and-scan-cache-resets). | `npm run clean` · `npm run clean -- --help` |
| `clean:log` | — | Empty the log-to-file output (`logs/lp-ranger.log`, or the `path` in `logging.json`) in place, if inside the install folder. Safe while the server runs. See [Housekeeping](#housekeeping). | `npm run clean:log` |
| `create-gallery-screenshots` | `start [--port <n>] [--image <name>]`, `shoot [--port <n>] [--main <nft>] [--charts <nfts>] [--only <names>] [--privacy-threshold <usd>] [--chrome <program>] [--wait-minutes <n>]`, `stop`, `--help`/`-h` | The gallery tool (`util/dev/gallery-screenshots/`): take the pictures of the dashboard that the Screenshot Gallery and the README show. `start` runs a copy of LP Ranger on your own settings in an lxd instance, a copy that can send no transaction and no Telegram alert, until Ctrl+C; you unlock its wallet in its own dashboard. `shoot`, from a second terminal, takes the pictures with a headless Chrome, Privacy Mode on, into `app-data/util/gallery-screenshots/shots/`. `stop` removes a copy that a closed terminal left. One copy runs at a time: `start` says when one is running already, and at which address. Every command and option: [The Gallery Tool — Commands](util/gallery-screenshots/commands.md). | `npm run create-gallery-screenshots -- start` · `npm run create-gallery-screenshots -- shoot --main 12345 --charts 23456,34567` · `npm run create-gallery-screenshots -- --help` |
| `debug` | `--verbose`/`-v`, `--log-file [PATH]`, `--delete-pre-existing-log-file`, `--help`/`-h` | Start the server under `node --inspect`. The log flags: see [Logging to a File](#logging-to-a-file). | `npm run debug` · `npm run debug -- --log-file --delete-pre-existing-log-file` · `npm run debug -- --help` |
| `debug-attach` | — | Attach a debugger to an already-running server and print the URL to visit. | `npm run debug-attach` |
| `debug-attach-bot` | — | The same for a running headless bot. | `npm run debug-attach-bot` |
| `debug-bot` | `--verbose`/`-v`, `--log-file [PATH]`, `--delete-pre-existing-log-file`, `--help`/`-h` | Start the headless bot under `node --inspect`. The log flags: see [Logging to a File](#logging-to-a-file). | `npm run debug-bot` · `npm run debug-bot -- --log-file --delete-pre-existing-log-file` · `npm run debug-bot -- --help` |
| `dev` | `--verbose`/`-v`, `--log-file [PATH]`, `--delete-pre-existing-log-file`, `--help`/`-h` | Build once, then start under `node --watch`, so the server restarts when you edit its code. It does not build again as you edit the front end: run `build:watch` beside it for that. Each restart is a fresh boot, so `--delete-pre-existing-log-file` clears the log again every time a file is saved — useful for reproducing one thing, unhelpful for watching a session. The log flags: see [Logging to a File](#logging-to-a-file). | `npm run dev -- --verbose` · `npm run dev -- --log-file --delete-pre-existing-log-file` · `npm run dev -- --help` |
| `dev-clean` | — | The same as `clean`, but keeps the price, block-time and Gecko caches, which cost API quota to rebuild. See [Wallet and Scan-Cache Resets](#wallet-and-scan-cache-resets). | `npm run dev-clean` |
| `format` | — | Prettier write pass over the tracked file set. | `npm run format` |
| `knip` | — | Dead-code report, for information: also lists unused exports, which are not gated (the dashboard's modules are reached through HTML `<script>` tags knip cannot trace, and `src/lib/` exports internals for tests). | `npm run knip` |
| `knip:files` | — | The gating dead-code check: fails on any file nothing reaches. `lint` and `check` run it. | `npm run knip:files` |
| `lint` | — | Linters only: ESLint, stylelint, html-validate, SVG policy, openapi-sync, markdownlint, Prettier across JS/JSON/YAML, actionlint, zizmor (an outside project's checker of the workflows for security problems, run from its official release by crypto-price-fetchers' `run-zizmor`, failing only on a finding of high severity), knip's unused files, and the walk that fails on a module under `src/` no part of the app loads (`scripts/check-unused-src-modules.js`). | `npm run lint` |
| `lint:fix` | — | ESLint, stylelint, markdownlint and Prettier (json and yaml only) with autofix, then html-validate and actionlint. It runs no svg check, openapi-sync, Prettier on js, knip or unused-module walk. | `npm run lint:fix` |
| `nuke` | — | Delete `node_modules` and `package-lock.json` for a clean reinstall. Run `npm install` afterwards. | `npm run nuke` |
| `reset-wallet` | `--help`/`-h` | Delete `wallet.json` (and its save's temp copy, `wallet.json.tmp`) and scrub `WALLET_PASSWORD` from `.env`. See [Wallet and Scan-Cache Resets](#wallet-and-scan-cache-resets). | `npm run reset-wallet` |
| `restore-settings` | — | Restore whatever `wipe-settings` backed up. | `npm run restore-settings` |
| `show-dependency-cycles` | — | madge circular-import report across the whole source tree. See [Dependency Cycles](#dependency-cycles). | `npm run show-dependency-cycles` |
| `show-gallery` | — | Serve a Pages-accurate preview of the screenshot gallery at `http://localhost:5557`. Architecture in [engineering.md § Previewing the Screenshot Gallery](engineering.md#previewing-the-screenshot-gallery). | `npm run show-gallery` |
| `view-report` | — | Open the PDF report produced by the last `check`. | `npm run view-report` |
| `wipe-settings` | — | Back up operator settings to `tmp/.settings-backup/`, and remove them, to simulate a fresh install. Never run it against a live server. | `npm run wipe-settings` |

---

## End-User Tools

Tools an operator runs on an installation, besides starting and stopping
it.

| Command | Flags | Description | Example |
| ------- | ----- | ----------- | ------- |
| `export-blockchain-scan-cache` | `--help`/`-h` | The blockchain scan cache transfer tool (`util/end-user/blockchain-scan-cache-transfer/`): write this installation's blockchain scan cache, what `clear-blockchain-scan-cache` removes with each position's records a scan builds, to one transfer file in `app-data/util/blockchain-scan-cache-transfer/`, for an installation of the same version. Refuses while LP Ranger runs. Every command and argument: [The Blockchain Scan Cache Transfer Tool — Commands](util/blockchain-scan-cache-transfer/commands.md). | `npm run export-blockchain-scan-cache` |
| `export-settings-and-caches` | `--help`/`-h` | The settings and caches transfer tool (`util/end-user/settings-and-caches-transfer/`): write this installation's wallet, api keys, settings, managed positions, records and blockchain scan cache to one file in `app-data/util/settings-and-caches-transfer/`, leaving out the secrets in `.env` and naming each. Refuses while LP Ranger runs. Every command and argument: [The Settings and Caches Transfer Tool — Commands](util/settings-and-caches-transfer/commands.md). | `npm run export-settings-and-caches` |
| `import-blockchain-scan-cache` | `<file>`, `--help`/`-h` | Put a transfer file's data in place of this installation's blockchain scan cache, once you answer `y` to clearing it and, when anything is in the way, to overwriting that; Enter answers no, and a no changes nothing. Refuses a file another LP Ranger version wrote, and refuses while LP Ranger runs. | `npm run import-blockchain-scan-cache -- <file>` |
| `import-settings-and-caches` | `<file>`, `--help`/`-h` | Put what `export-settings-and-caches` wrote in the place of everything this installation has of its own. First it names what goes, warns when another LP Ranger version wrote the file, and asks whether you are sure: `y` or `Y` goes ahead, and any other answer, Enter too, changes nothing. Then it saves this installation's own as a file of the same kind. Refuses while LP Ranger runs, and refuses settings LP Ranger would not start on. | `npm run import-settings-and-caches -- <file>` |

---

## Test

The gates. `check` runs all of them and is what must pass before a
commit. Read [Before Running Any Lint or Test
Command](#before-running-any-lint-or-test-command) first.

| Command | Flags | Description | Example |
| ------- | ----- | ----------- | ------- |
| `audit:deps` | — | `npm audit` at the `high` threshold, over the tree that **ships** (`--omit=dev`), then `audit:zizmor`. This npm audit is the gating one, and the narrower scope is deliberate: a dev-tool advisory is reached through glob patterns this repo writes, and can be unfixable upstream. See `docs/claude/CLAUDE-SECURITY.md` § "Advisories with no fix available". | `npm run audit:deps` |
| `audit:deps:all` | — | The same `npm audit` over the **whole** tree, development tooling included. Reports rather than gates; `npm run check` writes this full report to `test/report-artifacts/raw-data/npm-audit.json` on every run. | `npm run audit:deps:all` |
| `audit:secrets` | — | secretlint across the repo. | `npm run audit:secrets` |
| `audit:security` | — | The custom security lint rules. | `npm run audit:security` |
| `audit:zizmor` | — | `run-zizmor --check`: downloads every archive of the zizmor release crypto-price-fetchers pins and checks each, and the program in it, against the SHA-256 it pins, running nothing. `audit:deps` and `check` run it. | `npm run audit:zizmor` |
| `check` | — | The full gate: `build`, then every linter, the test suite, coverage and the audits, summarised in one table. What must pass before a commit. Checks nothing before the build is done, and nothing at all if it fails. Writes reports to `test/report-artifacts/`. Leaves the operator's `logs/error.log` alone: a test that records a failure writes a file of its own process's. Before its tests, removes any test folder a stopped run left in the system's temp directory. | `npm run check` |
| `format:check` | — | Prettier in check mode; fails rather than rewriting. | `npm run format:check` |
| `test` | any `node --test` flag | Build, then run the suite with a concurrency of 24. | `npm test -- --test-name-pattern="failover"` |
| `test:coverage` | — | Build, then the suite with V8 coverage collection. | `npm run test:coverage` |
| `test:settings-and-caches-on-lxd` | — | An optional test, which no other test command and no gate runs. Build, then carry this installation's own settings and caches to a fresh installation in an lxd instance, and start LP Ranger there on them. It asks you to unlock your wallet in the dashboard there. That LP Ranger can send no transaction. Stop LP Ranger before you run it. See [`docs/claude/CLAUDE-TESTING.md`, Optional Tests](claude/CLAUDE-TESTING.md#optional-tests). | `npm run test:settings-and-caches-on-lxd` |
| `test:util` | — | Only the `util/test/` suites, covering everything under `util/`. See [engineering.md § Diagnostic Utilities](engineering.md#diagnostic-utilities). | `npm run test:util` |
| `test:watch` | — | Build once, then re-run affected tests on file change. | `npm run test:watch` |

---

## Commands That Are Usually Not Run Alone

npm lifecycle hooks and helpers. These run automatically around the
command each is named for.

| Command | Flags | Description | Example |
| ------- | ----- | ----------- | ------- |
| `clean:reports` | — | Remove `test/report-artifacts/`. Invoked by all nine `pre*` hooks — `precheck`, `prelint`, `prelint:fix`, `pretest`, `pretest:coverage`, `pretest:watch` and the three `preaudit:*` — so every gate starts without stale reports. | `npm run clean:reports` |
| `copy-fonts` | — | Copy the self-hosted WOFF2 files from `node_modules` into `src/client/web/fonts/`. Also runs automatically via `postinstall`, and as the first step of `build`. | `npm run copy-fonts` |
| `postinstall` | — | Runs automatically after `npm install`; copies the fonts. | automatic |
| `precheck`, `prelint`, `prelint:fix`, `pretest`, `pretest:coverage`, `pretest:watch`, `preaudit:deps`, `preaudit:security`, `preaudit:secrets` | — | Run automatically before the command each is named for, and clear stale reports. The three `pretest` hooks then run `build`, and `prelint` writes the generated content the linters read, so each starts from a known state. `check` runs `build` itself. | automatic |
| `prepare` | — | Runs automatically after `npm install`; installs the husky hooks. | automatic |
| `prestart` | — | Runs automatically before `start`; verifies the build artifacts exist. | automatic |

---

## Command Notes

Detail the tables above cannot carry. Each heading is linked from the
matching table row.

### Before Running Any Lint or Test Command

**Caution — read before running any lint or test command.** While its
tests run, `npm run check` moves your own files out of
`app-config/user-configurable/`, `app-data/`, `app-data/scan-cache/` and
the LP Position Accounting Ledgers' folder inside it
(each folder's `README.md` stays) into a folder in the system's temp
directory, whose path it prints first (`[check] Operator files backed up
to … for the tests`), and copies them back once the tests end. A Ctrl+C
stops `npm run check` after the test run under way and puts the files
back before it exits. A harder stop (kill -9, a crash) leaves no chance
to: your files are then only in that printed folder, so copy them back
from it before you start LP Ranger, since a reboot can clear the system's
temp directory. **Always let checks finish before interrupting.**
`npm test` and the other test commands move none of your files: under the
test runner each test keeps to folders of its own
([`docs/claude/CLAUDE-TESTING.md`](claude/CLAUDE-TESTING.md#temp-folders)).

**Back up your real state out of tree first**, once per machine, before
your first run:

```sh
mkdir -p ../app-config-backup
cp -R ./app-config ../app-config-backup/
cp .env ../app-config-backup
```

If you ever end up with corrupted state after an interrupted run, restore
from `../app-config-backup/`. `npm run clean` is also available as a
nuclear option — it wipes runtime files entirely and triggers full-length
blockchain wallet scans on next start to rebuild caches.

`npm run test:util` runs ONLY the `util/test/` suites — the tests of
everything under `util/`, not just the diagnostic tools — for a fast
loop while working on one. Those suites also run as
part of plain `npm test` and `npm run check`, and count toward the 80%
coverage gate — `util/` is held to the same bar as `src/`.

Every command that runs a suite, `npm run check` included, fails a test
or hook still running after a minute, by name (`--test-timeout=60000`),
and goes on with the rest of its file.

### Logging to a File

`--log-file` copies the console to a file: with no path given,
`logs/lp-ranger.log`, or the `path` set in `logging.json`. The file is
opened in append mode, so every run adds to it.
`--delete-pre-existing-log-file` clears it first, so it holds this run
alone. That flag needs log-to-file to be on, by `--log-file` or by
`logging.json`; on its own it does nothing, so it cannot delete a log
this run will not replace.

### Stopping a Running Install

**Stop the server with `npm run gentle-stop`**, the recommended way: it
lets a rebalance, compound or blockchain scan under way finish first.
Ctrl+C and `npm stop` are force-stops.

**`npm run gentle-stop` waits.** It asks the server to stop once nothing
is under way (`POST /api/stop-when-all-clear`). The server holds that
stop: from the request on it starts nothing new, and once each
rebalance, compound and scan under way has finished, it sends the
shutdown alert and exits. The server decides, so no check can begin a
rebalance between an all-clear and the stop. The command sends the
request again every two seconds (`shutdown.gentleStopPollMs`); a repeat
changes nothing, and each answer says what the server is still
finishing, which the command prints when it changes and once a minute
while it does not. It returns once the server has exited. That can take
as long as a scan: minutes after a rebalance, about an hour for a
position read from scratch. A request the server does not answer, or
does not take, is sent again; with no server listening, the command
just exits.

**Once a stop begins, nothing new starts.** No position starts, a
Manage is refused, a check that was part way through when the stop came
starts no rebalance or compound, and Reload Current Position and Re-scan
Prices are refused. Stop Managing on one position keeps that position's
check from starting one too.

**The managed positions stay managed.** No stop, gentle or forced,
takes a position off the list of managed positions. Once the wallet is
unlocked, the next `npm start` brings each back under management, one
at a time across a poll interval, and the Sync badge reads Syncing
until it is done.

**A force-stop does not wait.** The server starts stopping every
position and exits within three seconds (`shutdown.exitTimeoutMs`),
whatever is under way. A rebalance cut off after the drain and before
the mint leaves the coins in the wallet. On the next start the bot finds
the position closed and stops managing it at once, before any position
starts; Manage on the closed position re-opens it from the wallet. A
transaction already sent
can still be mined after the server has gone. Mission Control shows what
is under way.

`npm stop` (alias `npm run stop`) shuts down without switching to the
server's terminal. It reads the server PID from `tmp/lp-ranger.pid`
(written on startup by `src/lib/pid-file.js`) and sends **SIGTERM** — the
same handler as Ctrl+C, so it stops all managed positions and closes the
HTTP server. It escalates to SIGKILL if the process is still there after
the server's exit timeout plus a margin (`exitTimeoutMs` plus
`stopKillMarginMs` in app-runtime.json, five seconds as shipped). Both
SIGINT and SIGTERM run the one `shutdown` handler in `src/server.js`, from
the moment the server is listening, before the wallet key is resolved
and the managed positions start.

The server removes its PID file whenever it exits on its own: a
shutdown, `POST /api/stop-when-all-clear`, or an uncaught error. A server killed
outright runs no code and leaves the file behind, and its PID may later
belong to another process. So `npm stop` signals the PID only while it
still runs `src/server.js`; otherwise it clears the file and falls back to an
lsof-by-port lookup, as it does when there is no PID file at all. That
lookup signals a listener only while it is this install's `src/server.js`,
so another program on the port is left alone.

**The headless bot** (`npm run bot`) serves no http, so
`npm run gentle-stop` and `npm stop` cannot reach it. Its gentle stop is
the signal SIGUSR2, sent to the PID in `tmp/lp-ranger-bot.pid`, which it
writes as it starts, once it takes the signal, and removes whenever it
exits on its own:

```sh
kill -USR2 "$(cat tmp/lp-ranger-bot.pid)"
```

It then stops as the server does for `npm run gentle-stop`: nothing new
starts, and it exits once each rebalance, compound and scan under way
has finished. It prints nothing back to the shell that sent the signal;
its own log says it is stopping. Ctrl+C or SIGTERM is its force-stop,
exiting within three seconds.

To delete every cache and log while you run the headless bot, use
`npm run delete-all-caches-and-logs`: once you type YES, it stops the
headless bot by this signal, deletes, and starts nothing after, so you
start it again with `npm run bot`.
`npm run build-and-start -- --delete-all-caches-and-logs` stops it the
same way, but then starts the server in its place.

### Dependency Cycles

`npm run show-dependency-cycles` is an optional diagnostic. It runs
[`madge`](https://github.com/pahen/madge) `--circular` across the `.js`
files in `src/` (the web client's `src/client/web/` included), `scripts/`,
`eslint-rules/`, `test/` and `util/`, and lists any circular module
imports. It is not wired into `npm run check` — surface it only when you
want it.

Why a CLI tool instead of an ESLint rule: the server-side code is
CommonJS (`require`/`module.exports`) because Node loads it directly with
no `"type": "module"` in `package.json`; the dashboard code under
`src/client/web/js/dashboard-*.js` is ESM (`import`/`export`) because esbuild bundles
it into one script for the browser. The standard ESLint cycle
rules (`import/no-cycle`, `import-x/no-cycle`) only reliably detect ESM
cycles — they cannot trace `require()` calls because `require` is a
runtime function call, not a static import. `madge` traverses both
`import` and `require` by walking the actual dependency graph, so it
catches cycles in both halves of the codebase. Dashboard `src/client/web/` ESM
cycles are also reported; cleaning those up is a separate nice-to-have
task.

### Wallet and Scan-Cache Resets

- `npm run reset-wallet` — Delete `app-config/user-configurable/wallet.json`
  and its save's temp copy, `wallet.json.tmp`, + clear
  `WALLET_PASSWORD` from `.env`. Forces a fresh wallet import via the
  dashboard on next start.
- `npm run clear-blockchain-scan-cache` — Empty `app-data/scan-cache/`,
  and delete the figures each position's records keep from a scan, in
  `app-data/position-records.json`: the compounded coins, the per-NFT gas
  and compound figures, and the HODL baseline. A record the file holds
  that LP Ranger does not keep goes too, which the start-up check
  refuses; the update asks for this command before an older install's
  first start (README, Step Ten). The previous values stay in
  `app-data/position-records.backup.json` until the next start. The
  records a scan cannot reproduce, such as when a position last
  compounded, are left alone, and so is the compound history. The folder
  holds derived scan results only — event
  scans, LP position enumeration, P&L epochs and the lifetime HODL
  amounts kept beside them, block timestamps, pool creation
  blocks, token symbols, fetched prices, and each position's LP
  Position Accounting Ledger in the folder
  `lp-position-accounting-ledgers/` inside it — all worked out again on
  the next start, from the blockchain and the price services. This is the
  command for testing scan behaviour from cold.
  Refuses while a server is running, because clearing the cache under a
  live process achieves nothing: it rewrites the files within seconds and
  keeps its in-memory copies regardless. `-- --dry-run` lists without
  deleting. Configuration, wallet and API keys are untouched.
- `npm run clean` — Returns the install to the state a fresh clone is
  in. Stops the server and **waits for it to exit**, runs `reset-wallet`,
  then deletes operator state (`bot-config.json`,
  `bot-config.backup.json`, `api-keys.json`, `position-records.json`,
  `position-records.backup.json`, `pool-daily-counts.json`,
  `rebalance_log.json`),
  every scan cache in `app-data/scan-cache/`, the log files `logging.json`
  names that lie inside the install folder, the build artifacts
  (`src/client/web/dist/`, `src/client/web/fonts/`, `src/client/web/css/ui-tokens.css`,
  `src/client/web/js/disclosure-content.js`, `tmp/api-doc/`) and
  `test/report-artifacts/`.
  It leaves `app-data/util/bookkeeping/`, where the bookkeeping tools
  keep their reports and the prices they fetched. The report's Moralis
  key is the app's own, in `api-keys.json`, so a clean deletes it.
  Run `npm run build` before `npm start` afterwards — the prestart guard
  names the missing files if you forget.
  Implemented in [`scripts/clean.js`](../scripts/clean.js), which
  delegates the cache to `clear-blockchain-scan-cache.js` rather than
  naming cache files itself. That script is the single definition of
  "the scan cache", so a cache added later is covered here without a
  second list to update.
  **Note:** browser localStorage is NOT cleared, and does not need to be
  for a cold scan — the browser holds display state only (last viewed
  position, privacy toggles, a copy of the rebalance-events list for
  instant paint). None of it makes the server
  skip a scan. Clear it via the Settings gear icon → "Clear Local Storage
  & Cookies" only when you actually want the browser-side preferences
  reset, accepting that per-position UI state goes with it. The wallet
  and API keys are kept on the server, so they are not affected.
- `npm run dev-clean` — The same run with three caches preserved for a
  faster development restart: the historical price cache
  (`historical-price-cache.json`), the block-time cache
  (`block-time-cache.json`) and the gecko-pool orientation cache
  (`gecko-pool-cache.json`), all in `app-data/scan-cache/`. The price and
  orientation caches cost price-service quota to refill, and the
  block-time cache one paced rpc request per block it holds. Logs are kept
  too. Same script, `--dev`.
- `npm run delete-all-caches-and-logs` — Delete all of LP Ranger's
  caches and logs, and start nothing after: the way to clear them when
  you run the headless bot. It deletes
  every blockchain scan cache, the figures LP Ranger worked out from the
  blockchain for each position, the rebalance log wherever it is, and
  the diagnostic log and the error log inside the install folder; the
  wallet, keys, settings and today's rebalance counts are kept. It says
  so first, and goes on only when you type `YES`. Then it stops a
  running server as `npm run gentle-stop` does, and then a running
  headless bot by the signal SIGUSR2, each once a rebalance, compound or
  scan under way has finished, and deletes nothing until each has
  exited. Start the headless bot again with `npm run bot`; it rebuilds
  the caches from the blockchain as it runs, which can take several
  hours. With the server,
  `npm run build-and-start -- --delete-all-caches-and-logs` deletes the
  same, then builds and starts the server, in place of a headless bot
  that ran. Both run
  [`scripts/delete-all-caches-and-logs.js`](../scripts/delete-all-caches-and-logs.js).

### Housekeeping

- `npm run clean:log` — Empty the log-to-file output at
  `logs/lp-ranger.log` (the file produced when the app is started
  with `--log-file` or with `enabled: true` in
  `app-config/app-defaults-for-user-configurable/logging.json`), or at
  the `path` your copy of `logging.json` sets. The file is emptied where
  it is, so a running server goes on writing into it: this is safe while
  the server runs. No-op when the file is absent, or when `logging.json`
  sets no `path`. A `path` outside the install folder is left alone, and
  the command says so. Use this to free disk space, to start a clean
  capture before a diagnostic session, or to scrub a log before sharing.
  The log is NOT automatically rotated — long-lived production tails
  should run this on a cron or external logrotate setup. `npm run clean`
  deletes this log, the error log at `errorLogPath`, and
  `npm run check`'s error log beside it, by the same rule.
- `npm run nuke` — Delete `node_modules` + `package-lock.json` for a clean
  reinstall. Run `npm install` afterwards.
- `npm run wipe-settings` — Back up all user settings/state (`.env`, every
  runtime file in `app-config/` and `app-data/`, every scan cache in
  `app-data/scan-cache/`, every LP Position Accounting Ledger in its
  folder inside it, `*.keyfile.json`) to `tmp/.settings-backup/` and
  remove them — simulates a fresh install. Also clear browser localStorage
  via Settings gear → "Clear Local Storage & Cookies" to complete the
  simulation.
- `npm run restore-settings` — Restore settings previously backed up by
  `wipe-settings`.
- `npm run view-report` — Open `test/report-artifacts/report.pdf` via
  `xdg-open` (Linux dev box).

---

## See Also

- [`docs/engineering.md`](engineering.md) — how the system works.
- [`docs/engineering.md` § Utilities](engineering.md#utilities) — the
  `node util/…` diagnostic, update and cache tools, which are not npm
  scripts.
- [`docs/util/bookkeeping-for-coins-in-transactions/commands.md`](util/bookkeeping-for-coins-in-transactions/commands.md)
  — the bookkeeping tools' commands, which are not npm scripts either.
- [`docs/configuration.md`](configuration.md) — every environment
  variable and JSON tunable.
- [`docs/claude/CLAUDE-CI.md`](claude/CLAUDE-CI.md) — the CI and merge
  protocol these gates feed.

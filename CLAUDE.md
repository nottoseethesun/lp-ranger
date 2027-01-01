# LP Ranger — Project Summary

## Purpose

Auto-rebalancing concentrated liquidity manager for 9mm Pro (Uniswap v3 fork) on PulseChain. **V3 positions only** — V2 positions are rejected with a clear error message. Manages **multiple LP positions simultaneously** across different pools from a single wallet, with per-position start/stop lifecycle (two states: `'running'` and `'stopped'`). All NFT positions for the same pool form a rebalance chain (old positions are drained, not burned). Position token type is **auto-detected**. Supports up to 300 NFT (ERC-721) and ERC-20/PRC-20 LP positions in the browser position store.

Security audit guide: [docs/claude/CLAUDE-SECURITY.md](docs/claude/CLAUDE-SECURITY.md)
CI and merge protocol: [docs/claude/CLAUDE-CI.md](docs/claude/CLAUDE-CI.md)
Code style and formatting: [docs/claude/CLAUDE-CODE-STYLE.md](docs/claude/CLAUDE-CODE-STYLE.md)
Best practices: [docs/claude/CLAUDE-BEST-PRACTICES.md](docs/claude/CLAUDE-BEST-PRACTICES.md)
Testing: [docs/claude/CLAUDE-TESTING.md](docs/claude/CLAUDE-TESTING.md)
Every npm command, its flags and an example: [docs/npm-project-commands.md](docs/npm-project-commands.md)
The bookkeeping tools in `util/bookkeeping/`, with their own user manual, commands and engineering reference: [docs/util/bookkeeping-for-coins-in-transactions/](docs/util/bookkeeping-for-coins-in-transactions/engineering.md)
The api-key tool in `util/dev/api-keys/` (`npm run api-keys`), which saves the price services' keys and lets a developer try a keyed api without holding the key: [docs/util/api-keys/](docs/util/api-keys/engineering.md)
The gallery tool in `util/dev/gallery-screenshots/` (`npm run create-gallery-screenshots`), which takes the Screenshot Gallery's pictures of the dashboard from a copy of LP Ranger that runs on lxd and can send no transaction: [docs/util/gallery-screenshots/](docs/util/gallery-screenshots/engineering.md)
The blockchain scan cache transfer tool in `util/end-user/blockchain-scan-cache-transfer/` (`npm run export-blockchain-scan-cache`, `npm run import-blockchain-scan-cache`), which carries what `npm run clear-blockchain-scan-cache` removes to another installation of the same version: [docs/util/blockchain-scan-cache-transfer/](docs/util/blockchain-scan-cache-transfer/engineering.md)
The settings and caches transfer tool in `util/end-user/settings-and-caches-transfer/` (`npm run export-settings-and-caches`, `npm run import-settings-and-caches`), which carries everything an installation keeps for its operator to another, in the place of that one's own: [docs/util/settings-and-caches-transfer/](docs/util/settings-and-caches-transfer/engineering.md)
Disclosure editing: [docs/claude/CLAUDE-DISCLOSURES.md](docs/claude/CLAUDE-DISCLOSURES.md)
Auditing the English of docs, help and JSDoc, the user's hand-off: [docs/claude/CLAUDE-ENGLISH-AUDIT.md](docs/claude/CLAUDE-ENGLISH-AUDIT.md)
Accumulated context — decisions, user preferences, open items: [docs/claude/memory/MEMORY.md](docs/claude/memory/MEMORY.md)

> **Counts in this file drift.** Every tally below — test totals, file counts — is point-in-time and goes stale with the next commit. Read them as scale, not fact, and re-derive before citing one: `npm run check` prints the live test total, and file tallies are whatever `ls` reports today. Numbers that are *not* drift, and that you should treat as authoritative: lint thresholds (complexity ≤ 17, max-lines ≤ 500), config defaults in the key-config table, and hard limits like the 300-position store cap.

---

## Stack

- **Runtime:** Node.js ≥ 24 (no framework)
- **HTTP server:** Node built-in `http` module (`src/server.js`) — dashboard + bot auto-start
- **Bot loop:** `src/bot/bot-loop.js` — shared rebalance logic (used by both src/server.js and src/bot.js)
- **Bot (headless):** `src/bot.js` — standalone bot without dashboard UI
- **Dashboard:** `src/client/web/index.html` + external CSS in `src/client/web/css/` (`style.css`, `9mm-pos-mgr.css`, `fonts.css`, generated `ui-tokens.css`) + 103 modular `dashboard-*.js` files in `src/client/web/js/` bundled by esbuild into one script; images in `src/client/web/images/`. The server sends `src/client/web/dist/`, which the build writes from these
- **Client-side routing:** Navigo (pushState) — bookmarkable URLs like `/<chain>/:wallet/:contract/:tokenId`
- **Charts:** d3-scale, d3-axis and d3-selection (^4.0.3, ^3.0.1, ^3.0.1), three of D3's own modules and not the whole `d3` package: the chart under Position Stats, Your Position in the Entire Pool
- **Build:** esbuild bundles dashboard JS + ethers.js + navigo + the three D3 modules from npm, and the User Manual's script on its own, then writes everything the server sends into `src/client/web/dist/`, every file but a page with the build's stamp in its own name (`css/style.v<ms>.css`), so no cache can go on serving an old copy; the stamp never goes into a file git tracks; fonts self-hosted via `@fontsource` (no CDN dependencies)
- **On-chain:** ethers.js v6 (^6.17.0), @uniswap/v3-sdk ~3.28.0 + jsbi (exact ratio math)
- **Concurrency:** async-mutex (rebalance lock for nonce-safe TX serialization across positions)
- **Settings validation:** Ajv, JSON Schema draft 2020-12, strict (every JSON settings file checked against its schema at startup)
- **Formatting:** Prettier, gated by `npm run lint` (which the husky
  pre-commit hook runs)
- **Linter:** ESLint v10 flat config (`eslint.config.js`) + stylelint (`stylelint-config-standard`)
- **Dead code:** knip (devDependency) for unused files; a madge walk from the app's entry points for a module under `src/` only tests load
- **Tests:** Node's built-in `node:test` runner. No chain runs under the tests: each fakes ethers and the rpc endpoints with stubs, and the price services and the aggregator with the helpers in `test/helpers/`
- **CI:** GitHub Actions (`.github/workflows/ci.yml`) — `npm run check`: build → lint → test (Node 24/26 matrix). No check runs before the build is done

---

## Directory Structure

The top-level layout. Every file, with what it holds, is listed in
[docs/claude/CLAUDE-DIRECTORY.md](docs/claude/CLAUDE-DIRECTORY.md): read it
to find where something lives, and add a new file to it.

```text
lp-ranger/
├── CLAUDE.md, README.md          # This summary; the README refers to docs/engineering.md for details
├── package.json                  # The npm scripts (docs/npm-project-commands.md)
├── .env.example                  # All config keys with defaults and comments
├── eslint.config.js, .stylelintrc.json, knip.json  # Lint and dead-code settings
├── .github/                      # CI (build → lint → test, Node 24/26 matrix) and the GitHub Pages site's spec
├── src/                          # All of the application's own logic
│   ├── server.js                 # Entry point: http server + bot auto-start
│   ├── bot.js                    # Entry point: headless bot, no dashboard UI
│   ├── telegram-send.js          # Entry point: one-shot Telegram sender the server starts at shutdown and at a file failure
│   ├── bot/                      # The bot's own modules; bot-interface.js is the one bot module the server loads
│   ├── server/                   # The server's own modules: routes and answers, CSRF and CORS, idle tracking
│   ├── lib/                      # What two or more of the bot, the server and the client use; lib/util/ is shared with the util/ tools
│   └── client/web/               # The web client: its pages, css/, images/, icons/, media/, fonts/ and js/, built into dist/, which the server sends
├── app-config/                   # Settings only: shipped defaults (app-defaults-for-user-configurable/, DO NOT EDIT) and the operator's own (user-configurable/)
├── app-data/                     # Per-install runtime data (gitignored): the rebalance log, position records, scan-cache/, the util/ tools' reports
├── scripts/                      # Build, check and operator scripts
├── util/                         # Stand-alone tools: bookkeeping, diagnostics, migration, dev/ for a developer's own (the api-key tool, the gallery tool), and end-user/ for an operator's (the two transfer tools)
├── test/                         # node:test suites; util/test/ holds the tools' tests
├── eslint-rules/, stylelint-rules/  # The custom lint rules
├── docs/                         # engineering.md, architecture.md and the other references; docs/claude/ holds these notes
└── tmp/                          # Disposable (gitignored): PID files, scratch output
```

**`npm run check` prints the live test total. ESLint + stylelint + Prettier: 0 errors, 0 warnings.**

---

## Key Config Keys (`.env` / `src/lib/config.js`)

| Key | Default | Notes |
| --- | ------- | ----- |
| `CHAIN_NAME` | `pulsechain` | Blockchain: `pulsechain` or `pulsechain-testnet` |
| `PORT` | `5555` | Dashboard server port |
| `HOST` | `127.0.0.1` | Bind address (localhost-only by default) |
| `PRIVATE_KEY` | — | Required for live bot (or import wallet via dashboard / CLI) |
| `WALLET_PASSWORD` | — | Auto-unlock encrypted wallet + API keys at startup (unattended opt-in — leaves plaintext in `.env`; see [CLAUDE-SECURITY.md § Wallet password persistence](docs/claude/CLAUDE-SECURITY.md#wallet-password-persistence)) |
| `DRY_RUN` | `false` | Read-only mode — no transactions sent |
| `RPC_URL` | `https://rpc.pulsechain.com` | First RPC in the failover list |
| `RPC_URL_FALLBACK` | `https://rpc.pulsechain.box` | Second RPC (free tier: 50 req / 10 s per IP) |
| `RPC_URL_FALLBACK_2` | — | Third RPC; none is shipped |
| `POSITION_ID` | — | NFT token ID; blank = full wallet scan |
| `REBALANCE_OOR_THRESHOLD_PCT` | `5` | % price must move beyond position boundary before rebalance triggers |
| `REBALANCE_TIMEOUT_MIN` | `180` | Minutes of continuous OOR before auto-rebalance (0 = disabled) |
| `TX_SPEEDUP_SEC` | `120` | Seconds before a pending TX is replaced at higher gas, 1–120000. The three settings that become timer delays (this, `TX_CANCEL_SEC` 1–172800, `CHECK_INTERVAL_SEC` 10–3600) are bounded by **`src/lib/timer-bounds.js`, which every road to them asks**: the shipped JSON with the operator's override, and `.env`. None is per position or saved from the dashboard. The general bound is the **lesser** of 1000× the default and 48 h: the lesser keeps clear of the 2147483 s a timer holds, while the greater would give `TX_CANCEL_SEC` 41 days, past which a timer fires at once. A setting with its own sensible range declares it, as the poll interval does; figures and ranges are in `setting-bounds.json` → `timers`. Out of range **throws** rather than falling back, since a silent replacement runs the bot on a schedule nobody chose. |
| `TX_CANCEL_SEC` | `3600` | Seconds before a stuck TX is cancelled via a zero-value self-transfer (60 min). Derived as `tx.deadlineSec × tx.cancelToDeadlineMultiple` in `app-runtime.json` |
| `CHECK_INTERVAL_SEC` | `300` | On-chain poll frequency. One global value (`checkIntervalSec` in `bot-config-defaults.json`, `.env` on top), never per position: the dashboard's idle and wake timing are built on it |
| `MIN_REBALANCE_INTERVAL_MIN` | `10` | |
| `MAX_REBALANCES_PER_DAY` | `5` | |
| `POSITION_MANAGER` | `0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2` | NonfungiblePositionManager (9mm Pro V3) |
| `FACTORY` | `0xe50DbDC88E87a2C92984d794bcF3D1d76f619C68` | V3 Factory (9mm Pro) |
| `SWAP_ROUTER` | `0x7bE8fbe502191bBBCb38b02f2d4fA0D628301bEA` | V3 SwapRouter (9mm Pro) |
| `AGGREGATOR_URL` | `https://swap.watergun.pro/api/aggregator/369` | Active chain's aggregator api (0x v1), chain path included; per chain in `chains.json` → `<chain>.aggregator.url`. Empty = no aggregator, V3 router only (the testnet); absent = startup error. The route's display name is `<chain>.aggregator.name`, the router's `<chain>.contracts.swapRouter.name`; neither has a fallback |

---

## npm Scripts

Full reference — every command, its flags, and a copy-pasteable example
(including `--help`) — in
[docs/npm-project-commands.md](docs/npm-project-commands.md). The most
used ones:

```bash
npm run build          # Full build: src/client/web/dist/, what the server sends, every file but a page with the build's stamp in its name (style.v<ms>.css); and the API reference
npm run build:watch    # Full build, then the front end again (the User Manual included, never the API reference) whenever one of its files changes: run it beside npm run dev
npm run copy-fonts     # Copy WOFF2 font files from node_modules to src/client/web/fonts/ (npm run build does it first)
npm start              # node src/server.js only (no build — run `npm run build` first)
npm run build-and-start # Full build, then the server, watching as build:watch does: a tab reload shows a front-end edit; a server or bot edit takes a restart
npm run build-and-start -- --delete-all-caches-and-logs  # First delete every cache and log, once you type YES (scripts/delete-all-caches-and-logs.js); a running LP Ranger is stopped first, once nothing is under way; then the server starts, in place of a headless bot that ran
npm run delete-all-caches-and-logs  # The same deletion, starting nothing after: the way when you run the headless bot (then npm run bot)
npm run dev            # build once + node --watch src/server.js
npm run bot            # node src/bot.js  (headless bot, no dashboard)
npm run gentle-stop    # RECOMMENDED stop: the server stops itself once no rebalance, compound or scan is under way (asked again every 2 s)
npm run stop           # (= npm stop) Force-stop: read tmp/lp-ranger.pid, send SIGTERM; a rebalance under way is cut off
npm run lint           # ESLint (JS) + stylelint (CSS) — 0 errors required
npm run lint:fix       # ESLint + stylelint auto-fix
npm test               # build, then node --test on test/, test/eslint-rules/, test/stylelint-rules/ and util/test/
npm run test:coverage  # with --experimental-test-coverage (Node 20+)
npm run test:watch     # watch mode
npm run check          # The gate: the build first, then lint (JS+CSS) + test + coverage + audits; no check before the build is done
npm run reset-wallet   # Delete app-config/user-configurable/wallet.json and its save's copy + clear WALLET_PASSWORD from .env
npm run clean          # Full reset to fresh-clone state: wallet, bot config, api keys, rebalance log,
                       # every scan cache in app-data/scan-cache/, logs, and build artifacts (rebuild before npm start)
npm run dev-clean      # Same, but keeps the price/block-time/gecko caches (they cost API quota)
npm run clear-blockchain-scan-cache  # Empty app-data/scan-cache/ (every blockchain scan cache); refuses if the server is running
npm run nuke           # Delete node_modules + package-lock.json for a clean reinstall
npm run wipe-settings  # Back up user settings to tmp/.settings-backup/ (fresh-install simulation)
npm run restore-settings # Restore settings backed up by wipe-settings
npm run api-doc        # Build the Scalar API reference, then serve it at http://localhost:5556 (API docs)
```

---

## Architecture Decisions

Each decision is written up in its area's file, as a paragraph that starts
with its title in bold. The titles are listed here, by area. **Read an
area's file before changing or explaining code in that area.** A new
decision goes into its area's file, and its title into this list. This file
is loaded whole into every session and must stay under Claude Code's limit
of 150,000 characters, so the detail lives in those files.

**[Starting, stopping, the wallet and a position's lifecycle](docs/claude/CLAUDE-ARCHITECTURE-LIFECYCLE.md):** Unified entry point · The bot's interface · Three ways to stop the server · What a stop does · Multi-position management · Position key format · Position lifecycle · The next launch's list · The start-up · Post-rebalance key migration · Wallet persistence · File failures stop LP Ranger

**[Rebalances, compounds and their transactions](docs/claude/CLAUDE-ARCHITECTURE-REBALANCE.md):** V3-only · Rebalance pipeline · DEX Aggregator swap (primary) · PulseChain gas price patch · TX speed-up + auto-cancel · SDK ratio math · Quote-based swap slippage · Slippage is two settings, one per token · Preserve tick spread · Range override toggle · Impermanent Loss Guard (ILG) · Tick containment · OOR threshold · OOR timeout · Rebalance lock · Throttling · Compounding · Throttle/doubling · Automatic Residual Cleanup · Rebalance diagnostic logs

**[The rpc endpoints, chain scans and caches](docs/claude/CLAUDE-ARCHITECTURE-RPC-AND-SCANS.md):** Unified RPC failover · Global RPC request pacing · Chunked log queries · Disk cache · Event scanner rate limiting · Per-NFT scan windows · Pool-age optimisation · Epoch cache (pool-keyed P&L) · Cache scoping pattern · Every other cache of chain data leads its keys with the chain · The wallet's moves are read once and kept · A pool's ticks are read at one block

**[P&L, prices, gas and deposits](docs/claude/CLAUDE-ARCHITECTURE-PNL-AND-PRICES.md):** USD pricing · Price services in the operator's order · The price services' api keys · DexTools, a price now with a key · P&L breakdown · Percent of $usd Value of Entire Pool · Gas tracking · Activity Log figures · Lifetime P&L · Impermanent loss/gain · Lifetime figures from the ledger · Fees Left Over and the Residual Above Threshold dialog · LP Position Accounting Ledgers · Idle-driven price-lookup pause · Balanced-band Telegram notification

**[Settings, their checks and their files](docs/claude/CLAUDE-ARCHITECTURE-SETTINGS.md):** Atomic config write · App-managed config layout · Dashboard values are checked on the server, not in the browser · Every setting is checked before the app starts · Bot config persistence (v2)

**[The dashboard](docs/claude/CLAUDE-ARCHITECTURE-DASHBOARD.md):** Dashboard defers to the bot on managed positions · CSS architecture · Date/time display · Dashboard modular JS · The build's stamp in file names · A full build and a watch · Shared state · Server → Dashboard data flow · History tables · Position switch consolidation · Stale figures after a switch · Wallet validation · FOUC prevention · Closed position viewing · User Manual · Sync indicator · Client-side URL routing · Price Services dialog · The chart of a position in its entire pool · The range bar's prices · Token logos and their fallbacks · The dashboard's least width

---

## Lint Rules

**ESLint** (`eslint:recommended` + custom):

- `complexity ≤ 17` (error)
- `max-lines ≤ 500` skipBlankLines skipComments (error)
- `eqeqeq always` + `no-var` + `prefer-const` + `strict global`
- `no-unused-vars` — `vars: 'all'` everywhere, the dashboard included; tests also ignore variables whose names start with `_`, and unused caught errors
- `no-restricted-syntax` — disallows `window.*` assignments
- `9mm/no-separate-contract-calls` — custom rule requiring atomic EVM method pairs (e.g. `decreaseLiquidity` + `collect`) to use `multicall`, not separate awaits. Configurable via `pairs` option. Source: `eslint-rules/no-separate-contract-calls.js`
- `n/no-missing-import` (dashboard ES modules) and `n/no-missing-require` (Node CommonJS) — fail lint when an `import`/`require` path can't be resolved. Without them, a renamed dashboard module's stale import passes lint, tests and CI and fails only at esbuild time. Wiring is guarded by `test/eslint-config-import-resolution.test.js`.
- `--max-warnings 0` treats warnings as errors
- No `eslint-disable` directives

**stylelint** (`stylelint-config-standard`, `.stylelintrc.json`):

- Standard CSS rules, with `selector-class-pattern` (every `9mm-pos-mgr-` class starts with a digit), `custom-property-pattern`, `no-descending-specificity` and five more rules turned off (`.stylelintrc.json`), and two added: `declaration-no-important` (no `!important`) and `comment-word-disallowed-list` (no `prettier-ignore`)
- `9mm/no-linebreak-after-escape` — custom rule rejecting a CSS character escape stranded at the end of a line. A wrapped `.\39` silently truncates the class name to `9` and turns the rest into a descendant type selector, so the rule stops applying with every gate still green. Fix by switching that selector to the six-digit `.\000039mm-pos-mgr-…` form. Source: `stylelint-rules/no-linebreak-after-escape.js`; background in docs/engineering.md § "CSS Class-Name Escapes"
- Runs on `src/client/web/css/*.css`

**html-validate** (`html-validate:recommended`, `.htmlvalidate.json`):

- Runs on `src/client/web/*.html`
- Two accessibility checks are on, and `test/html-lint-accessibility-checks.test.js` fails if either is turned off: `text-content` (a button with no words says what it is with `aria-label` or `aria-labelledby`) and `heading-level` (no level skipped, one level 1 heading a page; a page may start at level 2, as the dashboard's does with the Disclosure dialog's title). Detail in docs/engineering.md § "The Html Lint's Accessibility Checks"

**Dead code detection:** `knip`, configured by `knip.json` and **gated on unused FILES only** — `npm run knip:files` runs inside `npm run lint` and `npm run check`, so a file nothing reaches fails the build. The config exists to make that answer trustworthy: knip cannot see that `scripts/`, `util/` and `test/` hold entry points invoked from a shell rather than imported, so without declaring them it would call working CLI tools dead, and the dependencies they alone use unused. Unused **exports** are deliberately NOT gated: `src/client/web/js/dashboard-*.js` is reached through HTML `<script>` tags knip cannot trace, and `src/lib/` and `util/` export their internals on purpose so tests and other tools can compose them — an export nothing imports yet is a seam, not a defect. Run bare `npm run knip` to see those, as information. knip counts every test as an entry point, as it must, so a module only its own tests load passes it; a second gate, `scripts/check-unused-src-modules.js` (in `npm run lint` and `npm run check`), walks the dependencies with madge from the app's entry points alone (`knip.json`'s entries, `package.json`'s `main` and each file an npm script runs with `node`, every file under `test/` and `util/test/` left out) and fails on each `.js` file under `src/` the walk does not reach. A file the app starts by its path, as the server starts `src/telegram-send.js`, goes in `knip.json`'s entry list.

---

## Constraints to Maintain

- **NEVER put cache data in a configuration file.** Files under `app-config/` hold only what the operator chooses. What is read from the blockchain or a price service, or worked out from it, goes in `app-data/scan-cache/` (its path from `scanCachePath`, `src/lib/scan-cache-dir.js`); what the bot records about a position goes in `app-data/position-records.json` (`RECORD_POSITION_KEYS`); `tmp/` holds nothing worth keeping. `test/data-homes.test.js` fails the build otherwise.
- **Only a program's entry point runs anything when it is loaded**: the file the program starts from (`src/server.js`, `src/bot.js`, `src/telegram-send.js`, a script, a `util/` tool's `index.js`, `src/client/web/js/dashboard-init.js`). Every other file's top level only declares: imports, constants, functions, classes, exports. A value a library needs from the settings is read by a function the entry point calls (e.g. `readPriceSettings`, `src/bot/price-fetcher-gate.js`). Code that breaks this rule is changed one case at a time, when asked.
- **All of the application's own logic lives under `src/`**: its entry points directly in `src/` (`src/server.js`, `src/bot.js`, and `src/telegram-send.js`, the one-shot sender the server starts at shutdown and at a file failure, for their Telegram alerts), and every module they load in `src/bot/`, `src/server/` or `src/lib/`, or a folder below one. What is not the application lives outside: tests (`test/`, `util/test/`), build and operator scripts (`scripts/`), the stand-alone tools (`util/`), the lint rules (`eslint-rules/`, `stylelint-rules/`). The web client lives in `src/client/web/`: its pages, styles, icons, media and browser modules, each specific to it.
- **Separation of concerns between the bot and the server**: code specific to the bot is never in a `.js` module with code specific to the server. A bot module lives only in `src/bot/`, a server module only in `src/server/`, and `src/lib/` holds only what is specific to neither, nor to the web client: the settings and their checks, logging, generic infrastructure, and the formulas and data the web client bundles (`src/lib/coin-value.js`, `src/lib/range-check.js`, `src/lib/shared-help-content.json`). The server reaches the bot only through `src/bot/bot-interface.js`; a bot module loads nothing from `src/server/`, and `src/lib/` loads nothing from either. **Before anything goes into `src/lib/`, whatever in it only one of the bot, the server or the client uses is broken out into that one's folder**, a single function included: `saveApiKey` lives in `src/server/api-key-save.js`, not beside `openPriceServiceKeys` in `src/lib/price-service-keys.js`. A part used by one of the three and a `util/` tool may stay. The one exception is `src/lib/config.js`, which keeps every setting in one module though some only one part reads, so that every setting is in one place. `src/lib/util/` holds the shared helpers the `util/` tools also read the app's data through (`position-records.js`). A log line names its part: `[bot]` (or a bot subsystem tag) in `src/bot/`, `[server]` in `src/server/`, and in `src/lib/` a subsystem tag, never either (`test/log-prefix-by-part.test.js`). See "The bot's interface" under Architecture Decisions.
- Every `src/*.js`, `src/lib/`, `src/bot/`, `src/server/` and `src/client/web/js/dashboard-*.js` file ≤ 500 non-comment lines of code; lint holds tests, scripts and `util/` to it too
- No function with cyclomatic complexity > 17
- No `eslint-disable` directives for main lint rules; no `stylelint-disable` directives. Security lint rules (`9mm/no-number-from-bigint`, `9mm/no-secret-logging`, `security/detect-unsafe-regex`, `security/detect-non-literal-regexp`, `security/detect-possible-timing-attacks`) may use per-line `eslint-disable-next-line` with a documented `-- Safe: <reason>` comment; docs/security.md lists each exception in use
- Never exclude entire files from any lint pass — use per-line directives for specific exceptions
- No `window.*` property assignments
- Full JSDoc on every file and exported function
- All new code covered by tests in `test/`
- `npm run check` must pass clean before any commit
- EVM addresses use EIP-55 checksummed capitalization
- All dollar amounts denominated in USD
- V3 positions only — reject V2 with helpful error message

See [docs/claude/CLAUDE-BEST-PRACTICES.md](docs/claude/CLAUDE-BEST-PRACTICES.md) for coding, testing, formatting, UI, and workflow best practices.

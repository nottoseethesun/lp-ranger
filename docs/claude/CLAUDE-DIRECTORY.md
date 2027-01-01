# LP Ranger: directory structure

Part of the project summary, [CLAUDE.md](../../CLAUDE.md), which keeps only the
top-level layout. Every file is listed here with what it holds. File counts
drift: read one as scale, and re-derive it before citing it.

```text
9mm-manager/
├── .env.example                  # All config keys with defaults and comments
├── .github/workflows/ci.yml      # CI: build → lint → test (Node 24/26 matrix)
├── .github/pages-site.yml       # Declarative spec for the GitHub Pages site; read by scripts/build-pages-site.js
├── eslint.config.js              # ESLint v10 flat config, complexity ≤17, max-lines ≤500
├── package.json                  # Scripts: start, dev, bot, stop, lint, lint:fix, test, test:coverage, test:watch, check
├── src/server.js                 # http server + bot auto-start; its header describes the http surface (the engineering reference is docs/engineering.md)
├── src/bot.js                    # Headless bot wrapper (no dashboard UI)
├── src/telegram-send.js          # One-shot Telegram sender: the server starts it, detached, at shutdown and at a file failure, so the alert outlives the server's exit
├── scripts/check.js              # npm run check, the gate: the build first, then lint + test + coverage + audits; no check runs before the build is done, and none if it fails
├── scripts/check-openapi-sync.js # Gate (npm run lint + npm run check): docs/openapi.json still matches the routes and config keys the server actually exposes
├── scripts/check-unused-src-modules.js # Gate (npm run lint + npm run check): every module under src/ is loaded by some part of the app, a madge walk from its entry points with the tests left out
├── scripts/build.js              # The one definition of a build (npm run build): the fonts, the version and the API reference, then the front end; --watch (npm run build:watch), or called by build-and-start.js, builds the front end again whenever one of its files changes
├── scripts/build-and-start.js    # npm run build-and-start: a full build, then the server, with the front end built again as it changes for as long as the server runs
├── scripts/build-manual-content.js # Renders src/lib/shared-help-content.json into the User Manual's marked regions (single-sources help copy shared with the circle-i dialogs)
├── scripts/build-disclosure-content.js # Writes the dashboard's Disclosure text (js/disclosure-content.js, gitignored) from src/client/web/disclosure.html
├── scripts/build-info.js         # Records the version, commit and date for the dashboard and the server (both files gitignored)
├── scripts/copy-fonts.js         # Copies self-hosted WOFF2 fonts from node_modules to src/client/web/fonts/
├── scripts/lint-svg.js           # Strict XML + no-id-attributes validator for src/client/web/icons/*.svg (see docs/engineering.md § SVG Assets)
├── scripts/inline-svgs.js        # Build-time inliner: replaces a page's `data-svg=…` placeholders with `ui-*.svg` contents, as cache-bust.js writes the page
├── scripts/build-ui-tokens.js    # Build-time JSON→CSS bridge: writes src/client/web/css/ui-tokens.css (custom properties only) from ui-defaults_layout.json
├── scripts/build-bundles.js      # esbuild: one bundle per page, the dashboard's (js/bundle.js) and the User Manual's (js/manual-figures.js), then cache-bust.js writes src/client/web/dist/; the files made from others are made first; asked to watch, does all of it again whenever a front-end file changes (loaded by build.js)
├── scripts/_write-if-changed.js  # Writes a file the build makes only when its text differs, so a build never sets off a watch by itself
├── scripts/cache-bust.js         # Writes src/client/web/dist/, the web client the server sends: every file but a page under a name with the build's stamp in it, since the server lets a browser keep anything but HTML for a year; the pages last; the files of the build before kept until the next
├── scripts/delete-all-caches-and-logs.js # npm run delete-all-caches-and-logs, starting nothing after (the way when you run the headless bot), and what npm run build-and-start -- --delete-all-caches-and-logs runs first, as a process of its own (it loads .env, which build-and-start must not), passing --server-starts-after: every scan cache, the chain-derived position figures, the rebalance, diagnostic and error logs, once the operator types YES and a running LP Ranger has stopped (the server as npm run gentle-stop stops it, then a headless bot by SIGUSR2, each once nothing is under way); the flag, that argument and the exit status in scripts/_delete-all-flag.js
├── scripts/stop.js               # npm stop: SIGTERM to the PID in tmp/lp-ranger.pid, lsof-by-port fallback (force-stop: exits within 3 s, cutting off a rebalance under way)
├── scripts/gentle-stop.js        # npm run gentle-stop: asks the server to stop once nothing is under way (POST /api/stop-when-all-clear), every two seconds printing what it still waits for
├── scripts/reset-wallet.js       # Delete wallet file + scrub WALLET_PASSWORD from .env
├── scripts/import-wallet.js      # CLI wallet import (creates app-config/user-configurable/wallet.json without browser)
├── scripts/build-api-doc.js      # Writes the API reference into tmp/api-doc/ (docs/openapi.json, Scalar's bundle and the page that shows it): a step of every full build
├── scripts/api-doc.js            # Scalar API reference server (npm run api-doc → :5556): builds the reference, then serves it
├── scripts/build-pages-site.js  # Assembles the GitHub Pages site (gallery + help + disclosure); shared by pages.yml and show-gallery
├── scripts/show-gallery.js       # npm run show-gallery → local Pages-accurate Screenshot Gallery preview (:5557)
├── scripts/wipe-settings.js      # Back up user settings to tmp/.settings-backup/ (fresh-install sim)
├── scripts/restore-settings.js   # Restore settings backed up by wipe-settings.js
├── README.md                     # Concise — refers to docs/engineering.md for details
├── app-config/                   # The app's settings and the operator's choices, the wallet and keys included; the bot's records and caches are in app-data/ (see "The app-config Directory" in docs/engineering.md for the rules)
│   ├── app-defaults-for-user-configurable/  # Tracked, shipped defaults (overwritten on tarball upgrade — DO NOT EDIT)
│   │   ├── README.md             #     do-not-edit warning + override instructions
│   │   ├── chains.json           #     Per-blockchain tunables (aggregator url, cancel gas, wait timeout, quote time limit, retry count)
│   │   ├── bot-config-defaults.json  # Bot Settings defaults + lowGasThresholds / residualCleanup groups
│   │   ├── csrf.json             #     CSRF token TTL + refresh cadence
│   │   ├── dust-threshold.json   #     Inflation-resistant dust threshold + price-source tokens
│   │   ├── evm-rpc-response-codes.json  # Error-classifier substring lists
│   │   ├── logging.json          #     Log-to-file always-on toggle + path, error-log path
│   │   ├── lp-providers.json    #     LP-provider metadata keyed by <poolFactory>_<positionManager>
│   │   ├── price-services.json   #     Base url of each price service's api (DexTools, DexScreener, GeckoTerminal, CoinGecko by key type, DefiLlama, Moralis), and every figure a service is asked by (GeckoTerminal's calls a minute, the pace of each DexTools plan and of each type of CoinGecko key; how long a request to DexTools is given; the retry delays and the longest wait after a refusal; how far from a past moment a price may be)
│   │   ├── setting-bounds.json   #     The range each checked setting must fall in; never overridden
│   │   ├── ui-defaults_layout.json  #  Dashboard layout settings (dialog height), built into its CSS
│   │   ├── ui-defaults_non-layout_for-server-down-scenario.json  # The two dashboard settings needed while the server is unreachable; built into the page, never overridden
│   │   ├── ui-defaults_non-layout_for-server-up-scenario.json    # Every other dashboard setting, sent by the server (GET /api/ui-defaults), override applied, ranged
│   │   │                         #     The three: docs/engineering.md § "The Dashboard's Three Settings Files"
│   │   └── api-keys.example.json #     Tracked format template for the encrypted api-keys.json
│   └── user-configurable/        # Tracked dir, gitignored CONTENTS. Operator-specific runtime state.
│       ├── README.md             #   Tracked. Points operators at the override workflow.
│       ├── bot-config.json       #   Gitignored. Managed positions and per-position settings; the bot's records are in app-data/position-records.json
│       ├── bot-config.backup.json#   Gitignored. Automatic snapshot (config-stomp safety net), made by the headless bot's load as it starts and by the server once it holds its port (`backUpSettings`); a util/ tool that reads the price library's settings passes `skipBackups` (`readPriceSettings`), so it never replaces it
│       ├── wallet.json           #   Gitignored. AES-256-GCM encrypted wallet state
│       └── api-keys.json         #   Gitignored. AES-256-GCM encrypted third-party API keys (CoinGecko, with its type beside it in plain text; DexTools; Moralis; Telegram)
├── app-data/                     # Per-install runtime data (gitignored CONTENTS, tarball-excluded).
│   ├── README.md                 #   Tracked. Points operators at where runtime data lives.
│   ├── rebalance_log.json        #   Gitignored. JSON array of historical rebalance events.
│   ├── pool-daily-counts.json    #   Gitignored. Each pool's rebalances today (UTC), saved at every rebalance and taken back at a start beside the log's counts, the larger kept (src/bot/pool-daily-counts-file.js)
│   ├── position-records.json     #   Gitignored. Each position's records: HODL baseline, compounds, gas, last compound time, failed moves' gas (src/lib/util/position-records.js)
│   ├── scan-cache/               #   Gitignored. The scan caches (src/lib/scan-cache-dir.js): rebuilt from the chain if deleted, at about an hour per position
│   │   └── lp-position-accounting-ledgers/  # Gitignored. Each position's LP Position Accounting Ledger, lp-position-accounting-ledger_<the position's key>.json, and each wallet's deposits that wait for a position to use them, lp-position-accounting-waiting-deposits_<chain>-<wallet>.json (src/lib/lp-position-accounting-ledger-files.js)
│   ├── util/dev/api-keys/        #   Gitignored. session.json: how to reach the api-key tool's running forwarder (util/dev/api-keys, npm run api-keys): its port and access word, no key
│   ├── util/gallery-screenshots/ #   Gitignored. What the gallery tool keeps (util/dev/gallery-screenshots, npm run create-gallery-screenshots): copy/, the copy of LP Ranger it runs on lxd, the encrypted wallet file with it, removed as the run ends; copy-server.log, what the copy's server printed; chrome-profile/, its headless Chrome's profile; shots/, the pictures it took
│   ├── util/blockchain-scan-cache-transfer/ # Gitignored. The transfer files npm run export-blockchain-scan-cache writes (util/end-user/blockchain-scan-cache-transfer): what npm run clear-blockchain-scan-cache removes, with the records a scan builds, for npm run import-blockchain-scan-cache on an installation of the same version
│   ├── util/settings-and-caches-transfer/ # Gitignored. The .tar.xz files npm run export-settings-and-caches writes, and the ones npm run import-settings-and-caches saves before it replaces an installation's own (util/end-user/settings-and-caches-transfer): the wallet and api keys, encrypted; the settings; the records; the blockchain scan cache. Mode 0600; npm run clean keeps them
│   └── util/bookkeeping/         #   Gitignored. The csv reports util/bookkeeping/coins-in-transactions-on-wallet writes, and in scan-cache/ the prices it fetched, with the lock one run holds while it prices (util/bookkeeping/price-cache-lock.js); the app never reads them, and npm run clean keeps them. Its Moralis key is the app's own, in api-keys.json
├── eslint-rules/
│   └── no-separate-contract-calls.js  # Custom rule: require multicall for atomic EVM method pairs
├── stylelint-rules/
│   └── no-linebreak-after-escape.js  # Custom rule: reject a CSS escape stranded at a line end (see docs/engineering.md § "CSS Class-Name Escapes")
├── src/client/web/               # The web client's sources: its pages at the top, with css/, images/, js/, icons/, media/ and the self-hosted fonts beside them, each file by its plain name; the server sends dist/, which the build writes from them
│   ├── index.html                # Dashboard HTML (no inline JS or CSS)
│   ├── fonts/                    # WOFF2 font files (gitignored, copied from node_modules)
│   ├── icons/                    # All dashboard SVG icons — act-*.svg loaded via <img>, ui-*.svg inlined into dist/index.html at build time by scripts/inline-svgs.js. Validated by scripts/lint-svg.js. See docs/engineering.md § "SVG Assets"
│   ├── dist/                     # GENERATED (gitignored) — what the server sends, written by npm run build: the pages, and every other file with the build's stamp in its name (css/style.v<ms>.css, js/bundle.v<ms>.js, js/manual-figures.v<ms>.js for the User Manual), in the folders the sources have; the last two builds' files
│   ├── css/                      # The stylesheets the pages load, each named by its path here
│   │   ├── style.css             # Core dashboard styles (extracted from index.html)
│   │   ├── 9mm-pos-mgr.css       # Semantic utility classes, all prefixed `9mm-pos-mgr-`
│   │   ├── fonts.css             # Self-hosted @font-face declarations (Space Mono + Urbanist)
│   │   └── ui-tokens.css         # GENERATED (gitignored) — :root custom properties from ui-defaults_layout.json; e.g. --dialog-max-h
│   ├── images/                   # The images the pages and stylesheets use: the favicon, the logos, the drifting clouds, the Lone Star and the Mission Control crest; a chain's `logo` setting names a file here
│   └── js/                       # The dashboard's browser modules, bundled by esbuild into one script from js/dashboard-init.js, and the User Manual's script from js/dashboard-manual-figures.js
│       ├── dashboard-help-figures.js # This install's help figures, asked of GET /api/help-figures at startup; fills index.html's data-figure spans when they land
│       ├── dashboard-ask-server.js # Asks the server a startup question until it answers (the chain, the dashboard settings, the help figures)
│       ├── dashboard-asset-url.js # The url a script gives the browser for one of the app's own files (an icon, a sound, the chain's logo): the build's stamp in its name
│       ├── dashboard-figure-elements.js # Writes help figures into data-figure elements; shared by the dashboard and the served manual
│       ├── dashboard-manual-figures.js # Bundled on its own, as js/manual-figures.js, which the served User Manual loads to refill its figures with the install's own; the Pages copy drops it
│       ├── dashboard-chain-storage.js # The browser's per-chain localStorage copies; reads and writes nothing until the server names the chain
│       ├── dashboard-ui-settings.js # Dashboard settings the server sends (GET /api/ui-defaults), asked for after the chain, before polling; read only through uiSetting(key)
│       ├── ethers-adapter.js     # ES module adapter: re-exports ethers from npm
│       ├── dashboard-helpers.js  # Shared utilities: g(), act(), fmtMs(), fmtDateTime(), fmtCountdown(), botConfig
│       ├── dashboard-activity-figures.js # The Current and Historical figures under each Rebalance and Compound entry in the Activity Log, "(> 1 position per pool)" in their place for a Rebalance the server marked so, "(likely > 1 position per pool)" for one with a loss of more than 10,000%, and the record of the entries the log shows, so none is drawn twice
│       ├── dashboard-activity-filter.js # The Activity Log's "Current Pair Only" box: ticked, only the Rebalance and Compound entries of the pair on screen show; kept in the browser; the cap trims other pairs' entries first while ticked
│       ├── dashboard-wallet.js   # Wallet state, known-wallet registry, on-chain activity check
│       ├── dashboard-price-services.js # The Price Services dialog: the two rankings' drop-downs, built from the order the server sends; the three api keys, each with its field and switch; the one Save; the dot beside the menu item; the keys' check after an unlock; the first set-up, which opens the dialog from the wallet's and has what is entered kept until the wallet is confirmed
│       ├── dashboard-wallet-import.js # Wallet import flows (seed, private key), key reveal modal, wallet clear
│       ├── dashboard-wallet-change.js # Reloads a tab left on a wallet another tab replaced, at the start address, once the import has finished
│       ├── dashboard-unlock-button.js # The one writer of the Unlock Wallet button: locked (enabled), unlocked or no wallet (disabled), its tooltip saying which
│       ├── dashboard-import-buttons.js # The one writer of whether Wallet Setup's Import Wallet buttons may be used, from each status answer's `importWalletRefusal`, through their fieldsets
│       ├── dashboard-start-refusal.js # The LP Ranger cannot start dialog, shown once from a status answer's `startRefusal`, closing the Unlock dialog
│       ├── dashboard-app-notices.js # The ids of the notices about the app rather than a position, in one place: the code showing each and the stale-figures guard read them
│       ├── dashboard-positions.js # Position activation, browser modal, shared _activateCore helper
│       ├── dashboard-position-dialogs.js # The dialogs that belong to the position on screen; closed when another comes on screen
│       ├── dashboard-position-url-notice.js # A position's url opened in a browser with no saved positions: the page's start stops at one dialog, which every way out of leaves for the dashboard's start address
│       ├── dashboard-manage-check.js # Asks GET /api/is-position-managed on every position switch; the Manage button stays disabled until it answers
│       ├── dashboard-manage-refusal.js # The words for a Manage or re-open the server refuses under the one-position-per-pool rule: who holds the pool, what to do
│       ├── dashboard-positions-store.js # In-browser position store with localStorage persistence, rendering
│       ├── dashboard-unmanaged.js # One-shot detail fetch for unmanaged LP positions
│       ├── dashboard-throttle.js # Trigger config, throttle state/UI
│       ├── dashboard-answer-position.js # Whether a server answer names the position on screen; answers for another stay off it
│       ├── dashboard-stale-data.js # Whether the figures on screen may still be another position's; dashes them and disables the page until the server answers
│       ├── dashboard-rebalance-confirm.js # Manual-rebalance IL confirmation modal (replaces the deleted Rebalance-with-Range modal)
│       ├── dashboard-range-override.js # Bot Settings → Range "No Override" toggle: mode badge + sole owner of `disabled` across the section
│       ├── dashboard-compound.js # Compound button handlers, auto-compound toggle, threshold save; the Compound Now dialog that waits for a scan
│       ├── dashboard-scan-wait.js # A dialog waiting for its position's scan to end: the server's words beside a spinner, the confirm button back once a status answer says it has
│       ├── dashboard-data.js     # Polls /api/status, updates position stats, bot status, resetHistoryFlag
│       ├── dashboard-config-inputs.js # Bot Settings input population + the shipped-defaults cache (split from dashboard-data.js at the 500-line cap)
│       ├── dashboard-data-events.js # Per-position event log scanner: fires Activity entries + success sounds
│       ├── dashboard-data-status.js # Bot status display, alerts, modals, position context helpers
│       ├── dashboard-data-kpi.js # KPI calculation and display (price, range, fees, P&L)
│       ├── dashboard-data-kpi-lifetime.js # The Lifetime panel's Net P&L from its parts, none while one is not known (pure), and its Total Lifetime Deposit line
│       ├── dashboard-data-range.js # Position range visual rendering (bar, handles, price marker): where each mark is along the bar, said to the stylesheet in five properties, which places the three prices by them; `showRangePrice`, the one writer of the range bar's three prices, to two decimal places with every digit in the hover text, which leaves what each is in beside it
│       ├── dashboard-range-hint.js # The hover text of a part of the range bar on a card, at a click, a tap, Enter or the space bar on that part (its three prices, its two rebalance triggers), since a touch screen has no hover; closed by a second click, the card's close button, Escape or a click anywhere else; follows the part's hover text, and closes when the part is hidden
│       ├── dashboard-pool-chart.js # Your Position in the Entire Pool, the chart under Position Stats: when the bot is asked for it (once for each reading of the pool, one request at a time, none from a tab no one is at), which of its four parts shows (reading, could not be read, nothing to chart, the chart), and what it calls the two coins: the token lists' symbols, again once the lists are read
│       ├── dashboard-pool-chart-draw.js # Where that chart's bars, band, current price, price labels and two measuring lines go (`layoutPoolChart`, no page involved), and the drawing of them on index.html's own elements with d3-scale, d3-selection and d3-axis; groups the bars once more for the width there is (src/lib/fullest-bars.js)
│       ├── dashboard-pool-chart-details.js # The details of one bar of that chart: shown while pointed at, kept by a click or a tap, stepped through with the arrow keys, Home and End, closed by the card's close button or Escape; the tick's prices, the pool's coins and the position's own, with $usd worth and percents; kept on their tick when the chart is drawn again
│       ├── dashboard-data-deposit.js # Deposit and lifetime-days overrides, and the localStorage helpers they share
│       ├── dashboard-history.js  # Per-day P&L table (11/page) with its In/Out column, Rebalance Events (8/page, 5-year lookback)
│       ├── dashboard-router.js   # Client-side URL routing (Navigo pushState): /pulsechain/:wallet/:contract/:tokenId
│       ├── dashboard-events.js   # DOM event wiring: clicks, pagination, copy icons
│       ├── dashboard-events-manage.js # Privacy toggle, pool details modal, manage-position toggle
│       ├── dashboard-il-debug.js # IL/G debug popover: shows calculation inputs for current and lifetime IL
│       ├── dashboard-price-override.js # Manual token price override for positions where auto-detection fails
│       ├── dashboard-closed-pos.js # Closed-position history view: fetches and displays P&L for drained NFTs
│       ├── dashboard-sounds.js   # UI sound effects with master toggle (Settings) + localStorage persistence
│       ├── dashboard-token-logos.js # Token logos left of token names (Pool line, atop Position Stats), and what each price on the range bar is in (the second coin's logo and symbol, a slash, the first coin's), from the chain's token lists (chains.json → tokenList.urls, the list to prefer first, each read once per page load; a logo that does not load falls back on the next list's; lists and logos asked for with no referrer); a transparent placeholder where there is no logo, the dashboard's name for a coin where there is no symbol; `coinSymbol`, a coin's symbol for the range bar and for the chart under Position Stats
│       ├── dashboard-lp-providers.js # Client mirror of src/lib/lp-providers.js: fetched map; a position's provider from its own position manager and the chain
│       ├── dashboard-all-positions-stats.js # "All Stats" header button + the All Positions Stats sortable-table modal (Lifetime P&L / Profit / IL/G)
│       └── dashboard-init.js     # Bootstrap: populate wallets, start router, data polling, intervals
├── src/lib/                      # What two or more of the bot, the server and the client use, or a util/ tool beside one of them: the settings and their checks, logging, generic infrastructure, and the formulas the web client bundles; anything in it only one of the three uses is in that one's folder; new code runs nothing when loaded, while config.js and other older settings readers still read their files as they load (changed one case at a time, when asked); the entry points sit beside it in src/
│   ├── shared-help-content.json  # Canonical copy for help shown in BOTH the circle-i dialog and the User Manual — edit here, never in either; configured numbers are {{figure:name}} tokens; the bot reads it too (the Impermanent Loss Guard's alert)
│   ├── bot-config-v2.js          # V2 config: load/save app-config/user-configurable/bot-config.json (global + per-position), each position's records merged in from the records file
│   ├── test-temp-folders.js      # Temp folders a test process makes (its stand-in config and scan-cache folders included): removed when it exits; npm run check removes any a stopped run left
│   ├── composite-key.js          # Parse a position's composite key; dependency-free, shared with the util/ tools
│   ├── plain-object.js           # Whether a value is a plain object; dependency-free, shared with the dashboard
│   ├── details-show-closed.js    # Whether an unmanaged position's quick details show it closed (both amounts and the value zero); dependency-free, shared by the page, which then asks for no second phase, and the bot, which ends its read of a stopped position there
│   ├── http-error-reply.js       # What a service sent back with an http error, for its log line: read from a response (JSON, else text), one line cut to 500 characters, any key the request carried taken out; an ethers error's endpoint reply too; dependency-free, shared with the dashboard, the scripts and the util/ tools
│   ├── migrate-app-config.js     # Moves runtime files found at the project root into app-config/ and app-data/
│   ├── config.js                 # SINGLE SOURCE OF TRUTH for all config — reads .env
│   ├── cli-help.js               # The options and environment both entry points' --help text shares
│   ├── config-record-checks.js   # The shape each bot-kept record must have (hodlBaseline, compoundHistory…), held to it when the startup check reads app-data/position-records.json
│   ├── server-address.js         # Where the server listens (PORT, HOST): the app and the stop scripts read it one way, the scripts nothing else
│   ├── price-service-urls.js     # Each price service's base url, from price-services.json, checked: three read at load, every other when a request asks for it (`priceServiceBaseUrl`)
│   ├── price-service-rankings.js # The two rankings of the price services (those that give only a price now; those that give a price now and at a past moment): which services each ranks, and what a ranking must be, a list naming each once; loads nothing
│   ├── price-service-order.js    # Each ranking in force: the one saved in bot-config.json's global section, else the default in bot-config-defaults.json
│   ├── price-service-ids.js      # The names a chain's id at each price service is kept under (`priceServices` in chains.json and dust-threshold.json); loads nothing, shared with util/migration
│   ├── price-service-settings.js # A number, or a list of them, that price-services.json holds for the price services (`priceServiceNumber`, `priceServiceNumbers`), read when a request needs it and held to its range in setting-bounds.json
│   ├── price-service-keys.js     # The price services' api keys: which services take one, each key's switch (the saved choice, else the default), the one function that opens the saved keys, the switches applied first (`openPriceServiceKeys`, called by the server at the unlock and by the headless bot), and each service's check of its key
│   ├── coingecko-key.js          # The CoinGecko key: its two types (demo, paid), the address, header and pace of each, the one question LP Ranger puts to CoinGecko about a key (`askCoinGeckoAbout`, under the key checks' time limit, no redirect followed), and its answer about the key held
│   ├── dextools-key.js           # The DexTools key: its four plans and the pace of each, how a key's plan is found and held in memory, the turn every request to DexTools is sent in (`inDexToolsTurn`), and DexTools's answer about the key held
│   ├── setting-bounds.js         # Reads setting-bounds.json, the range each checked setting must fall in
│   ├── range-check.js            # The one rule for whether a value is in range; dependency-free, shared with the dashboard
│   ├── fullest-bars.js           # Which bars of a chart are drawn when it has more than can be shown: neighboring bars in groups of one size, each drawn as its fullest, no group across a break its caller names; dependency-free, the bot groups a pool's ticks by it and the dashboard groups the answer again for its width
│   ├── value-kinds.js            # The kinds of value a setting may hold ("a number above 0", "an EIP-55 address"…), each a JSON Schema checked by Ajv (`AJV`, its formats registered here); the settings files' schemas, bot-config.json's and the records check share them
│   ├── settings-check.js         # Every problem with an install's settings at once (JSON files + operator copies, .env, bot-config.json), and every problem with its LP Position Accounting Ledgers; the server and bot refuse to start on any; the validate-config-values-with-any-user-overrides diagnostic lists them
│   ├── settings-file-rules.js    # Each JSON settings file's JSON Schema, naming every key it takes and refusing any other; the values that must agree; the shipped-values test and the settings check share it
│   ├── settings-schema-parts.js  # The pieces those schemas are built from (groups, ranges from setting-bounds.json, timers, kinds), and the words a refusal uses, bot-config.json's included
│   ├── env-settings.js           # Every .env variable the app reads, its rule, and `readEnv`, the way the app reads each of them but three, which are read as their modules load (see "Every setting is checked before the app starts"); which `.env` file is read (`envFilePath`, none under `node --test`) and `loadEnvFile`; and taking a variable away: `unsetEnv` in memory, `removeEnvFileSettings` from a `.env` file by dotenv's own rule (Clear Wallet, `npm run reset-wallet`)
│   ├── bot-config-checks.js      # bot-config.json's JSON Schema, built from each setting's schema a save is held to (src/lib/config-bounds.js); the records file's check
│   ├── help-figures.js           # Every configured number and name the help quotes (the chain and its aggregator, and the default order of the price services with each one's place, included), from values the caller resolves; dependency-free, used by the server, the dashboard and the manual build
│   ├── aggregator-in-use.js      # Whether a chain has an aggregator (its url's base is non-empty), and its name; the one rule the swap, the routing badge and the help share
│   ├── ui-defaults.js            # Dashboard settings the server sends (GET /api/ui-defaults): server-up file + override, each held to its rule; read once and kept, the startup check having refused a value outside its rule; the server and the bot's wait for the dashboard read them
│   ├── cache-store.js            # JSON file-based disk cache with TTL, scoped filenames (blockchain/contract/wallet); lists a file's entries without changing it (`entries`); `walletScopeKey` begins every one of a wallet's event-cache names
│   ├── scan-cache-dir.js         # Where every scan cache lives: app-data/scan-cache/, or under node --test a folder of the test process's own
│   ├── lp-position-accounting-ledger-names.js   # An LP Position Accounting Ledger's file name (the prefix, the position's key, .json), the name of a wallet's file of deposits that wait (its prefix, the chain, the wallet, .json), and the ledgers' folder's name; loads only composite-key.js, so the scripts that delete or set aside the install's data can load it
│   ├── lp-position-accounting-ledger-schema.js  # What a ledger file holds, as a JSON Schema checked by Ajv: its layout's number, the last block it was built to, and its entries, each one transfer of a group of coins into or out of a position's coins in the wallet (nine kinds); the two rules a schema cannot state (block order, never more out than held); what a wallet's file of deposits that wait holds, the same way; every problem worded in full
│   ├── lp-position-accounting-ledger-files.js   # The ledgers' folder inside the scan-cache folder; every problem with every file in the folder, which the startup check and the settings diagnostic list; and the read and the delete of a ledger, which the bot and the per-pool cache tool both make. What only the bot does with the files is in src/bot/ (lp-position-accounting-ledger-writes.js, lp-position-accounting-waiting-deposits.js)
│   ├── key-store.js              # AES-256-GCM encrypted private key storage (PBKDF2-SHA512)
│   ├── wallet-manager.js         # Wallet import/clear + encrypted disk persistence
│   ├── lp-providers.js           # LP-provider composite-key lookup (poolFactory + positionManager → displayName + supportedChains); replaces the deleted src/lib/nft-providers.js
│   ├── file-problem.js           # The one place a caught file failure is told: the log ([files]), then the handler each program hands it as it starts, its stop; every failure told; a missing file no failure of a read, copy or delete unless it must be there
│   ├── stop-on-file-problem.js   # How a program stops at a file it cannot read or write: the alert (the server's, when it holds the Telegram keys and the Other Error alert is on), the server closed to requests first (its port kept until the exit), then each position stopped once its check has ended (a move under way finishes, no scan waited for), then exit 1; each program hands in its steps
│   ├── bigint-json.js            # How a BigInt is written into JSON: as its decimal text, every digit kept; the rebalance log and the server's answers
│   ├── build-stamp.js            # The build's stamp in a file's name (css/style.v<ms>.css): how scripts/cache-bust.js and dashboard-asset-url.js put it there, and the placeholder dashboard-asset-url.js puts in for the build to write over
│   ├── moralis-key.js            # The stored Moralis key: whether Moralis takes it (`pingMoralis`, one price of the chain's wrapped native token); util/bookkeeping checks it too, through `pingPriceServiceKey`
│   ├── pid-file.js               # Each program's PID file (the server's tmp/lp-ranger.pid, the headless bot's tmp/lp-ranger-bot.pid): written as it starts, removed whenever the process exits; read by npm stop, gentle-stop and npm run delete-all-caches-and-logs (and build-and-start's --delete-all-caches-and-logs)
│   ├── stop-when-all-clear.js    # The held stop, starting nothing new until each move and scan under way has finished: the server's from POST /api/stop-when-all-clear, the headless bot's from SIGUSR2; each program hands in its own steps
│   ├── shared-json-file.js       # A JSON file read as an object and replaced whole through a folder fs.mkdtempSync makes beside it: the price caches (which a util/ tool writes too), the P&L epoch cache, the scan caches cache-store.js keeps, the block-time cache, the token symbols, the NFT mint dates, the pool creation blocks, the LP position list, today's rebalance counts, each position's LP Position Accounting Ledger
│   └── util/                     # Shared helpers the util/ tools read the app's data through as well
│       └── position-records.js   # The records file, app-data/position-records.json: what the bot worked out or logged per position, kept apart from the settings; the settings load and the startup check read it, and four util/diagnostic tools
├── src/server/                   # The server's own modules, loaded by src/server.js: its routes and answers, CSRF and CORS, idle tracking, its version banner, its own Telegram parts (server-cli-help.js is loaded by npm run build-and-start too, and csrf-refusals.js is bundled by the dashboard); it reaches the bot only through src/bot/bot-interface.js; new code runs nothing when loaded, and code that does (the CSRF secret among it) is changed one case at a time, when asked
│   ├── wallet-change.js          # Tells every dashboard when the server's wallet was replaced (`walletJustChanged` in GET /api/status), so a tab on the old wallet reloads
│   ├── wallet-clear.js           # DELETE /api/wallet: Clear Wallet removes the wallet and its key (PRIVATE_KEY and WALLET_PASSWORD included, in memory and in .env) and halts every position, answering at once; refused (409) while the server, having refused to start, waits to exit, while a wallet import or the start-up runs, a rebalance or compound is under way or a position is starting, or an unlock, a Reveal Key or the launch's key step uses the wallet (src/server/wallet-in-use.js); `clearWalletRefusal` in GET /api/status
│   ├── csrf-refusals.js          # Each reason the server refuses a CSRF token; dependency-free, so the dashboard bundles the same list and retries each refusal once with a fresh token
│   ├── server-routes.js          # Route handler functions extracted from server.js
│   ├── position-state-routes.js  # GET /api/is-position-managed: yes/no from the state the status poll reports
│   ├── resolved-settings.js      # Settings an install runs on (shipped → override → .env): GET /api/bot-config-defaults and GET /api/help-figures
│   ├── build-info.js             # The version banner the server logs at startup: from build-info.json, which npm run build writes beside it (gitignored), else from git
│   ├── bot-result.js             # The one place a bot result's reason becomes an HTTP status (invalid 400, missing 404, refused 409, unavailable 503, failed 500); the answer keeps the bot's fields
│   ├── position-routes.js        # The routes about positions (Manage, Stop Managing, the re-open check, Rebalance Now, Compound Now, the wallet scan, Reload, Re-scan Prices, details, lifetime, history, the chart of a position in its entire pool): read the request, ask the bot, answer
│   ├── api-key-status.js         # GET /api/api-keys/status: the state of each price service's api key in one word (none, locked, disabled, valid, invalid, quota, unsupported, or unanswered when the service could not be asked), for the key dialog and the Settings menu's dot
│   ├── api-key-save.js           # POST /api/api-keys: saves a price service's api key, encrypted with the wallet's password; a CoinGecko key only once CoinGecko takes it, with the type found (`coinGeckoKeyTypeOf`), and a DexTools key only once one of its plans does; answers once the key is written and held
│   ├── key-switches.js           # Every price service key's switch as the bot applies it, by its setting, for the status answer (`keySwitchesIn`)
│   ├── dex-detail-page-url-generator.js # The Pool Details dialog's Dex Detail Page link, and the LP-provider map GET /api/lp-providers serves with each entry's link attached
│   ├── server-cli-help.js        # The server's --help text, and build-and-start's
│   └── telegram-notifications/   # The Telegram settings routes, the shutdown alert and the alert for a file failure; the Telegram modules the bot shares are in src/lib/telegram-notifications/
├── src/bot/                      # The bot's own modules: the engine (positions, rebalances, compounds, scans, P&L, the transaction and rpc pipeline, price lookups) and its interface, bot-interface.js, the one module the server loads and the one way both programs build the bot; new code runs nothing when loaded, and code that does (bot-banner.js announcing the bot on first require, among it) is changed one case at a time, when asked
│   ├── bot-loop.js               # Shared bot logic: startBotLoop, provider/signer setup, epoch cache restore
│   ├── bot-cycle.js              # Poll cycle, execution gates, config reload, private key resolution
│   ├── bot-cycle-gates.js        # The gates an automatic rebalance passes, in order; the Impermanent Loss Guard on fresh prices while lookups are paused
│   ├── price-moved-stop.js       # A rebalance the price outran before its mint: the position held for the owner at once, one message for the dashboard's yellow dialog and the Telegram alert
│   ├── bot-pnl-updater.js        # P&L snapshot computation (extracted from bot-loop for line-count)
│   ├── bot-recorder.js           # Epoch closing, history scanning, rebalance recording, HODL baseline; the scan pass, which ends by building the wallet's LP Position Accounting Ledgers
│   ├── rebalance-log.js          # Every read and write the bot and the server make of the rebalance log (the bookkeeping report in util/ reads it itself); no log yet is no error, any other failure is told as every file failure is (src/lib/file-problem.js), which stops LP Ranger, with the log's own three steps; never throws on a write, never writes over a log it could not read
│   ├── pool-daily-counts-file.js # Each pool's rebalances today, saved to app-data/pool-daily-counts.json at every rebalance and taken back at a start, so a restart counts a rebalance the rebalance log lost
│   ├── earlier-drain.js          # For a rebalance that found its NFT already empty, read from the chain once it has minted: what that NFT gave back at its drain, as the coins collected; read from the chain's head down, since it holds the rebalance lock
│   ├── bot-rebalance-figures.js  # End of a scan pass: finishes the Rebalance entries whose Activity Log figures wait for the position's LP Position Accounting Ledger to reach their mint, into the event cache
│   ├── shared-chain-read.js      # Whether a scan pass prepares one read of the chain's NFT events for reconstruction and the lifetime scan to share
│   ├── rebalance-activity-figures.js # A Rebalance entry's figures on its event record: the position's own coins before and after its swaps and those that left between two tries, from its ledger, and its impermanent loss or gain at the rebalance's prices; no figure, and the mark `moreThanOnePositionInPool`, for an entry from a pool that held more than one of the wallet's positions at once
│   ├── rebalance-ledger-coins.js # The coins a Rebalance entry's figures compare, read from the position's ledger: every try's swaps since coins last went into its NFT, a deposit's and another position's coins kept apart; and which NFTs were opened while the one before still held its coins; pure
│   ├── bot-provider.js           # RPC provider with automatic fallback and fee data patching
│   ├── pm-abi.js                 # Single source of truth for the NonfungiblePositionManager ABI
│   ├── position-manager.js       # Multi-position orchestrator: start/stop per position; records a position before its first poll; halts every position at once for a Clear or an import (`haltAll`), and names the positions still starting (`startingKeys`)
│   ├── app-phase.js              # Whether the app is starting its saved positions (with progress), importing a wallet, or stopping for good; every start, each request that would start one, and each that would take a key (an unlock, the launch's key step) asks; and whether an import holds every rebalance and compound (`movesHeld`), which each move asks right before it starts
│   ├── rebalance-lock.js         # Async mutex (via async-mutex) for nonce-safe TX serialization
│   ├── compounder.js             # Compound execution: collect fees → increaseLiquidity + historical detection
│   ├── compound-collect.js       # A compound's collect: what it brought in, from its own transaction's Collect event, capped at the wallet's rise
│   ├── compound-fees-on-chain.js # The fees a compound's deposit put back, for a compound whose record names none: its collect and its deposit from its NFT's events, its swap from the position's LP Position Accounting Ledger; a rebuild of the compound list keeps them on the entry
│   ├── swap-exchange.js          # What one swap transaction moved between the wallet and the market, from its receipt's Transfer logs; dependency-free
│   ├── current-lp-deposit.js     # What the Current panel's Initial Deposit for This LP adds to the NFT's minted coins: the wallet's coins its compounds took in beyond their fees, each at its compound's prices (recorded, else at its block, else today's, flagged), and the liquidity other wallets added to it after its mint, at the prices the deposit list gave it
│   ├── compound-activity-figures.js # A Compound entry's figures: the fees collected and their share of the position; what a rebuild of the compound list keeps
│   ├── compounded-coins.js       # What a compound counts as Fees Compounded: the fees its deposit put back, from the wallet's readings, never coins the wallet already held; those other coins, which the Current IL/G counts with the minted coins; and Fees Left Over: the fees its compounds left in the wallet, less what of them left the position since (`feesLeftOver`); pure
│   ├── nft-move-rules.js         # Which NFT event began a compound, its collect, with the order of two events on the chain and the comparison of two hashes; dependency-free, shared with util/bookkeeping
│   ├── rebalancer.js             # Core rebalance: remove liquidity → SDK ratio swap → mint (V3-only guard)
│   ├── rebalancer-aggregator.js  # Aggregator swap path (Watergun Aggregator on PulseChain) with cancel-and-requote + revert retry
│   ├── rebalancer-swap.js        # Swap orchestration: aggregator (primary) → V3 router (fallback)
│   ├── rebalancer-pools.js       # ABIs, constants, helpers, pool state, and liquidity removal
│   ├── manage-request-check.js   # What a Manage request must carry before anything starts (tokenId, own position manager, wallet, key)
│   ├── open-in-pool.js           # Whether the wallet holds an open position in a pool (last scan, confirmed on chain): a re-open there is refused
│   ├── scan-state.js             # Whether a scan is running on a position (`isAscanRunningOnThisPosition`), whether a coin move is under way on it (`isAcoinMoveUnderWayOnThisPosition`), and whether a scan may start (`isItOkayToStartAscan`): no move starts during a scan, no scan starts and no Reload or Re-scan Prices is taken until every move is cleared; dependency-free
│   ├── scan-refusal.js           # The words the server refuses a Rebalance Now, a Compound Now or a re-open retry with while a scan runs on the position; dependency-free
│   ├── event-scanner.js          # On-chain rebalance history via Transfer events (lookback: historyLookbackYears)
│   ├── event-scanner-cache.js    # The load of a pool's cached rebalance history, its pool's address with it, and where the next scan starts; a cache lacking `mintSchemaVersion` 2, or holding a rebalance with no block, is read again from the start
│   ├── event-scanner-mint-lookup.js # The pool's first mint for the event scanner: an NFT minted elsewhere and sent to the wallet included, with the block it came to the wallet (`firstArrivalBlock`), the first link of the chain, the mint a cached scan holds last
│   ├── history-lookback.js       # Where a history scan begins: historyLookbackYears at the chain's blockTimeSec, one answer for every scan
│   ├── pool-scanner.js           # Consolidated entry point for pool rebalance history scan with per-pool locking; reads a pool's cached history, and every one of a wallet's with its pair, without changing them (`cachedPoolHistory`, `walletPoolHistories`)
│   ├── pool-share.js             # How much of its pool a position is, from one read of the pool's balances of its two coins: a share of each coin, and of the whole pool's value at the prices Current Value is shown at (Percent of $usd Value of Entire Pool)
│   ├── bounded-read.js           # A read of the chain someone waits on, asked within the budget of attempts through the app's one retry loop (`retryRead`), on the endpoint the failover holds; a spent budget raises the caller's own error, or the last failure as it came when the caller names none
│   ├── pool-ticks.js             # One reading of where a pool's liquidity starts and stops, all at one block: the tick bitmap, then the net change at each tick in it, through Multicall3, split so no answer is larger than an endpoint sends; checked to add up before it is handed back; a bounded read
│   ├── pool-bars.js              # The bars of the chart under Position Stats from one such reading, no chain read: the pool's coins tick by tick with the position's own, the range holding `coveragePct` of the pool's worth, the chart's own range, the percent from each edge of the position to the pool's, at most `maxBars` bars
│   ├── pool-liquidity.js         # What the bot answers for that chart (`readPoolLiquidity`): the position named by the request, the pool from `getPoolState`, its ticks from one reading, the bars by the `poolLiquidityChart` settings; nothing read for a position with no liquidity
│   ├── price-fetcher.js          # USD pricing, with its caches: a token's price now, the dust unit's, a pool's two coins at a past moment; asks no price service itself
│   ├── price-order.js            # The order the running bot asks the price services in, for a price now and for a past price: the operator's two rankings, read at start and again on a save
│   ├── price-sources-current.js  # The services that give a price now (DexTools, DexScreener, CoinGecko, DefiLlama, Moralis) and the one list of them every current-price lookup walks, in the operator's order
│   ├── dextools-prices.js        # A token's price now from DexTools, asked only with a key, at the address and pace of the key's plan; a refusal rests the key, and a request DexTools does not answer rests DexTools itself
│   ├── price-sources-historical.js # A past price in three steps (the price at the minute, an estimate, the day's close), the services asked in the operator's order within each; for a pool's two coins and for one coin
│   ├── gecko-candles.js          # One candle of a pool, of one size, as of a past moment, from CoinGecko; used only when it is of the moment's own UTC day
│   ├── coingecko-request.js      # One request to CoinGecko, sent the one way: with the operator's key at CoinGecko's own api, at the key's pace, or with no key at GeckoTerminal; a request the key is refused for is sent again without it, a refusal that is the request's is answered as it comes, and a request with the key follows no redirect
│   ├── coingecko-listed-history.js # A listed coin's own hourly price nearest a past moment, from CoinGecko, asked only with a key: an estimate, taken when no service has the price at the minute
│   ├── price-key-rest.js         # The rest a price service's api key takes after its service refuses it (http 401, 403, 429): the backoff's first delay, doubling with each refusal in a row to its cap, ten seconds and two minutes as shipped, logged with the service's reply; the key to send a request with, or none while it rests
│   ├── defillama-prices.js       # DefiLlama's price of a coin now, with when its record is of, and the record it holds nearest a past moment; how far a record may be from the moment (price-services.json)
│   ├── historical-token-price.js # One token's price on a past day, kept by day: for gas, which belongs to no pool
│   ├── price-overrides.js        # The operator's token price overrides, applied to fetched prices: the panels' rule, which the Activity Log's figures share
│   ├── held-transaction.js       # Rebuilds a transaction an endpoint answered "already known" from the raw bytes on the error, so the bot waits on it
│   ├── coin-decimals.js          # A rebalance result's decimals, warning naming the NFT whenever 18 is assumed
│   ├── hodl-baseline.js          # HODL baseline init: deposited amounts from IncreaseLiquidity + GeckoTerminal for deposit auto-detect
│   ├── wallet-transfers.js       # Every move into and out of a wallet in a block window, of every coin and NFT, in three log queries that ask for the wallet alone (`readWalletLogs`); a set of coins' moves grouped by transaction in chain order, with the address each came from or went to, a wrap and an unwrap of the wrapped native coin as moves of their own (`movesOf`): what the LP Position Accounting Ledgers are built from; the NFT the position manager minted to the wallet in a block no record covers yet (`nftsMintedIn`); and what the position manager paid in the wrapped native coin in a transaction, for a mint that paid that side in PLS (`nativePaidIn`)
│   ├── wallet-moves-cache.js     # The wallet's moves read once and kept in the scan cache, one file per chain and wallet: an opening reads only the blocks past the kept end or before the kept start, a long read written 50 stretches at a time so a failure keeps what came before; the transactions' senders kept too, and the position manager's payments in the wrapped native coin in the mints looked up (`nativePaid`)
│   ├── lp-position-accounting-ledger-transactions.js # What each of the wallet's transactions was, told from the coins it moved and the address they came from or went to: a swap, coins out of a position, coins into one, a deposit, or coins that arrived or left by hand; pure
│   ├── lp-position-accounting-ledger-rules.js # Which ledger gets which coins: the entries a run of transactions makes. Coins out of a position go into its ledger; coins its transaction sends come from one owner at a time (its own ledger, a deposit that waits, the coins in no ledger, another position's ledger, the largest holder first); pure
│   ├── lp-position-accounting-ledger-positions.js # A wallet's managed positions as the ledgers' build takes them, from their records, never another position's bot state: the pool from its ledger, or from its pool's history in the wallet's event caches, address included; each mint and compound's NFT by transaction; how far its pool's scan read; the NFT it holds where the build starts; those nothing records yet, for the build to wait for; pure
│   ├── lp-position-accounting-ledger-build.js # Brings a wallet's ledgers, and its deposits that wait, up to the chain's head as the first step of a scan pass's Lifetime scan, for every position saved as managed: all built together to one block, read on from it, or built again from the earliest first mint when the files are not whole; waits while a managed position has no records yet; writes only if the files are as it found them; one build at a time per wallet; never stops the pass
│   ├── lp-position-accounting-ledger-writes.js # The writes of a ledger's file, which only the bot makes: a ledger written whole through shared-json-file.js once it passes its check, a ledger renamed when its position takes a new NFT's key, and a ledger marked to be built again (`markLedger`, Reload's request)
│   ├── lp-position-accounting-waiting-deposits.js # A wallet's file of deposits that wait, which only the bot keeps, with the wallet's balances at its last block: where it is, its read and write, through the ledgers' own reader and writer, and the balances saved (`savedBalances`)
│   ├── lp-position-accounting-ledger-sums.js # What a position's ledger adds up to, pure: what it holds in the wallet (its Wallet Residual), the money put into it and taken out of it, coin by coin and in dollars, the coins taken out entry by entry (`takenOutEntries`), and whether the ledger is current (built past its last move, with the wallet's balances as they were at its last block)
│   ├── lp-position-accounting-ledger-prices.js # Puts a dollar value on each ledger entry that is money put in or taken out, at its own block, by its ledger's pool, after each build under the same lock; a build from the first mint's entries keep the price of the same move before (`carryPrices`); written only to a ledger unchanged since before the lookups; an entry no service can price is asked about again at the next build
│   ├── lp-position-accounting-ledger-reads.js # What the Lifetime scan takes from the position's ledger in place of reading the chain: whether the wallet paid for an addition, and the wallet's swaps between two blocks; each answers only from a ledger built to the block asked about
│   ├── lp-position-accounting-ledger-figures.js # A managed position's figures at a poll from one read of its ledger: its Wallet Residual, the coins put in less those taken out (with the additions another wallet paid for), Total Lifetime Deposit and Fees Left Over, or none while the ledger is behind its last move or the wallet's balances, Fees Left Over aside when no fees were left (`ledgerPollFigures`); whether the ledger can give them as a Lifetime scan ends (`ledgerReady`)
│   ├── wallet-pool-coins.js      # The wallet's whole balance of a pool's two coins, read from the chain and valued in dollars: the poll reads it once, and the Automatic Residual Cleanup measures it and reads it again before it sends its rebalance
│   ├── residual-warning.js       # The Residual Above Threshold dialog: left due by a rebalance (`residualWarningDue`), published by the end of the next scan pass once the position's ledger reaches the mint, with the Wallet Residual through that block (`publishDueResidualWarning`)
│   ├── counted-deposits.js       # Helpers for the money put in that the figures read outside the ledger: the Lifetime scan's additions another wallet paid for, found by their entries and in the compound list; the coins a figure measures against with coins put in since added; an NFT's mint block; pure
│   ├── il-calculator.js          # Consolidated IL/G math: calcIlMultiplier, estimateLiveValue, computeHodlIL
│   ├── il-guard.js               # Impermanent Loss Guard: read-only pre-drain gate that rejects a rebalance when the position's IL/G against holding its NFT's minted coins is too deep
│   ├── position-drained.js       # Whether a position holds no liquidity (`isThisPositionDrained`), over the liquidity the poll reads from the chain: the Guard stands aside, and the drained-position checks ask it; dependency-free
│   ├── epoch-reconstructor.js    # Reconstructs historical P&L epochs from on-chain rebalance chain
│   ├── epoch-cache.js            # Disk cache for P&L epochs, keyed by pool identity (blockchain.contract.wallet.token0.token1.fee)
│   ├── throttle.js               # Timing enforcement: min interval, daily cap, doubling mode
│   ├── pnl-tracker.js            # Per-epoch and cumulative P&L accounting
│   ├── range-math.js             # Uniswap v3 tick/price math utilities (nearestUsableTick via @uniswap/v3-sdk, tick containment guard)
│   ├── range-override.js         # Sole decider of whether a position's saved Range settings apply (the "No Override" toggle); read by bot-cycle-opts + build-status-positions
│   ├── position-detector.js      # Auto-detect NFT vs ERC-20; enumerate up to 300 NFTs
│   ├── lp-position-cache.js      # Disk cache for LP position scan results, scoped by blockchain/contract/wallet
│   ├── spent-gas.js              # Gas an attempt paid, carried as `gasCostWei` on its result or error; records a failed move's in the open period
│   ├── position-history-apply.js # What a closed NFT's history takes from the rebalance log and scanned events, before any chain read
│   ├── position-history.js       # Historical data lookup for closed NFT positions (rebalance log, events, prices)
│   ├── position-details.js       # One-shot position detail computation for unmanaged positions with full lifetime P&L
│   ├── bot-private-key.js        # The bot's signing key: PRIVATE_KEY, else the encrypted wallet, unlocked by WALLET_PASSWORD or a prompt; hands the caller the password that opened the wallet, which the headless bot opens the price services' api keys with
│   ├── bot-interface.js          # The bot's interface, the one bot module the server loads: createBot builds the bot for both programs (its parts from buildBotParts: rpc providers, price-cache lifetimes, rebalance lock, position manager with today's per-pool counts) and returns its operations, the key it signs with taken through setPrivateKey, each refusal a reason, never an HTTP status
│   ├── position-states.js        # Each running position's bot state in memory: made, patched by its loop, its records saved, its key moved by a rebalance's new NFT, with its LP Position Accounting Ledger's file renamed to it; the positions saved as managed on a wallet (`managedKeysFor`), which the start-up and the ledgers' build share; and the status report's positions map
│   ├── position-lifecycle.js     # Manage (start a position's loop, or re-open a closed one), Stop Managing, the re-open check and the managed list
│   ├── stop-managing.js          # Stop Managing: stop the loop, take the position off the next launch's list, turn its auto-compound off
│   ├── can-reopen.js             # The re-open check: the wallet's two coins against the dust threshold, read within the budget of attempts (`boundedRead`); a coin with no USD price never makes the answer no
│   ├── auto-start.js             # The start-up: the positions saved as managed, started one at a time once the wallet unlocks, one active position per pool, a closed one taken off the list at once; the server and the headless bot both use it
│   ├── manual-moves.js           # Rebalance Now and Compound Now: the request for a move, made by the position's next poll, woken at once
│   ├── position-views.js         # An unmanaged position's details and lifetime figures, a closed position's history, and the chart of any position in its entire pool, read from the chain
│   ├── wallet-scan.js            # The wallet scan: the LP positions a wallet holds, from the LP position cache or the chain, their symbols, and the scan's progress
│   ├── reload-position.js        # Reload Current Position: wipe what the chain gave the position, mark its LP Position Accounting Ledger to be built again, then start its scan from the pool's creation
│   ├── rescan-prices.js          # Re-scan Prices: price again, at freshly fetched prices, the additions another wallet paid for and the HODL baseline's entry value, from coins it re-reads, and each amount of the position's ledger at its own block
│   ├── settings-save.js          # A settings save (POST /api/config): every refusal before the first change, then global keys, then the named position's
│   ├── status-report.js          # The bot's report of itself for GET /api/status: positions, gas, the wallet scan's progress, the route label, the managed list, the start-up's progress, whether a wallet import is under way, each pool's rebalances today, its wait for the dashboard
│   ├── managed-positions.js      # The positions listed as managed: those the manager holds, then those saved as running whose loop has not started
│   ├── under-way.js              # What is under way per position (a move, a scan), and the wait until no scan runs, for the held stop (the server's, and the headless bot's on SIGUSR2); why a Clear or an import is refused at once while a move is under way or a position is starting
│   ├── dashboard-has-polled.js   # How long the bot gives the dashboard to see a change (its poll interval × pollsBeforeAssumedSeen): the wait before a failed re-open's retire, before a one-shot signal clears, and before a server that refused to start exits
│   ├── position-answer-tag.js    # The fields naming the position an answer is about (positionKey, livePositionKey)
│   ├── logger.js                 # The bot's log helpers: an NFT's emoji id (emojiId), a short address (abbrAddr), the full context an entry-point line carries (logCtx), and a scan line's pair, NFT and emoji (scanLogCtx); src/lib/log.js does the coloring
│   └── bot-cli-help.js           # The headless bot's --help text
└── test/
    ├── bot-loop.test.js
    ├── bot-loop-pnl.test.js         # IL/PnL override, throttleState, gas deferral, pnlSnapshot, OOR timeout
    ├── bot-config-v2.test.js        # V2 config: load, save, migrate v1→v2, composite keys
    ├── hodl-baseline.test.js
    ├── config.test.js
    ├── rebalancer.test.js
    ├── rebalancer-mint.test.js      # mintPosition, balance-diff swapIfNeeded, _ensureAllowance, executeRebalance
    ├── rebalancer-failures.test.js   # Failure-mode tests: reverts, partial failures, malformed data
    ├── rebalancer-integration.test.js # Stateful simulation: balance tracking across remove→swap→mint
    ├── event-scanner.test.js
    ├── event-scanner-cache.test.js  # A pool's cached history: read on from its last block, read again from the start when it lacks `mintSchemaVersion` 2 or holds a rebalance with no block
    ├── event-scanner-first-arrival.test.js # The block a pool's oldest NFT came to the wallet: its mint for one minted here, its arrival for one sent in, kept with the history through a scan with nothing new
    ├── price-fetcher.test.js
    ├── throttle.test.js
    ├── pnl-tracker.test.js
    ├── range-math.test.js
    ├── range-math-fuzz.test.js       # Property-based fuzz tests (500 iterations × 10 properties)
    ├── il-calculator.test.js
    ├── position-detector.test.js
    ├── position-manager.test.js     # Multi-position orchestrator: start/stop, dedup guard, key migration
    ├── position-rangeW.test.js
    ├── server.test.js
    ├── server-routes.test.js        # Route handler functions
    ├── server-positions.test.js
    ├── server-scan.test.js          # LP position scan handlers
    ├── server-spa-fallback.test.js   # SPA catch-all: extensionless paths → index.html, file extensions → 404
    ├── bot.test.js
    ├── cache-store.test.js
    ├── lp-position-cache.test.js
    ├── disclaimer.test.js
    ├── fund-safety.test.js
    ├── key-store.test.js
    ├── key-migration.test.js        # Composite key migration on rebalance → new tokenId
    ├── rebalance-lock.test.js       # Async mutex: FIFO ordering, pending count, serialization
    ├── residual-cleanup-confirm.test.js # An Automatic Residual Cleanup reads the wallet again once its rebalance holds the lock: no rebalance when the coins are gone, the cleanup down and the lock free
    ├── residual-cleanup-poll.test.js # The same through a whole check (`pollCycle`): an armed cleanup with the pool's coins gone from the wallet sends no rebalance, and comes down
    ├── rebalance-residual-warning.test.js # The Residual Above Threshold warning: left due by the rebalance, published once the ledger reaches the mint, with the Wallet Residual through that block
    ├── gitignore.test.js             # Ensures .gitignore covers sensitive files (wallet.json, .env, etc.)
    ├── dependencies.test.js          # Every dependency from the npm registry by a range, crypto-price-fetchers from 2.2.0, none from git or a url (npm 12 refuses one); allowScripts' two entries
    ├── check-report-zizmor.test.js   # The gate's two zizmor rows: findings counted by their header lines, a failed run's last line shown, run-zizmor --check's one line
    ├── wallet-manager.test.js        # Wallet import/clear + encrypted disk persistence
    ├── token-symbols.test.js         # Guards against contract addresses leaking into display names
    ├── closed-position-history.test.js # Closed position data fetch + rendering
    ├── epoch-reconstructor.test.js   # Historical P&L epoch reconstruction from chain events
    ├── compounder.test.js           # Compound execution mocks, config keys, atomic write, P&L math
    ├── compound-cycle.test.js       # pollCycle compound gates, config defaults, P&L integration
    ├── compound-coverage.test.js    # Force/auto-compound trigger paths, state persistence, residuals
    ├── dry-run-compound.test.js     # Dry-run mode sends no compound, automatic or Compound Now: one whole poll for each, and the same poll outside a dry run, which sends one
    ├── manage-saves-managed-first.test.js # Manage saves the position as managed before the signer and the loop; a failed start's undo is saved, the slot stopped
    ├── bot-recorder-lifetime-ledgers-step.test.js # The Lifetime scan's first step builds the wallet's ledgers, every pass whose history was read; while they are not up to date it works out no figure, and keeps saved figures as they are
    ├── bot-recorder-scan-baseline.test.js # After Reload Current Position the scan pass reads the HODL baseline once, as a start does, before the Lifetime scan prices it afresh; no pass that finds one, or is not asked for fresh prices, reads it
    ├── lp-position-accounting-ledger-reads.test.js # What the Lifetime scan takes from the position's ledger: the payer of an addition, the wallet's swaps; each only from a ledger built to the block; and from a faked chain through the real build
    ├── lp-position-accounting-ledger-sums.test.js # What a ledger adds up to: its holdings, the money put in and taken out with their dollars (none while an entry is unpriced), and whether it is current
    ├── lp-position-accounting-ledger-figures.test.js # A poll's figures from one read of the position's ledger: Wallet Residual, coins put in less taken out with the additions another wallet paid for (the mint of an NFT minted there and sent here among them), Total Lifetime Deposit; none while behind its last move or the wallet; its last move's block
    ├── bot-pnl-ledger-figures.test.js # A poll reads the wallet's two balances and the ledger's figures, and asks for a scan pass while the ledger is behind or the balances cannot be read, none while a pass runs or after one that left the Lifetime figures not ready
    ├── stale-ledger-holds-no-move.test.js # A check that finds the ledger behind still makes its rebalance: the scan pass it asks for waits for the end of the check, and none is asked for after a pass that could not build the ledger
    ├── oor-timeout-alert-before-gates.test.js # The OOR Timeout alert goes out though the rebalance is then held: one whole poll for each thing that holds it (the wait between rebalances, the pool's daily cap, a pause, a scan under way, the Impermanent Loss Guard, dry run, gas that costs too much), and one where nothing does
    ├── dashboard-figures-not-known.test.js # A figure the server sends as null shows a dash and no percent or APR, on the panels, the P&L dialogs, the Residual Above Threshold dialog, the IL/G popover and the residual tips; the Total Lifetime Deposit line shows the deposit Net P&L uses
    ├── dashboard-activity-filter.test.js # The Activity Log's "Current Pair Only" box: its place left of the circle-i; ticked, only the pair on screen's Rebalance and Compound entries show, new ones too; kept across a reload; the cap trims other pairs' entries first; the history pass files an entry whose status names no pool key under the pool on screen
    ├── dashboard-activity-filter-switch.test.js # With the box ticked, the status answer after a switch to a position in another pool shows that pool's entries and hides the first's, through the page's own switch and poll
    ├── position-views-read-sync.test.js # The Sync badge of a stopped position the page reads: Syncing from the details' first request until the second ends or fails, or the first finds it closed; a running position's flag and a position with no saved slot untouched
    ├── details-show-closed.test.js # An unmanaged position's quick details show it closed when both amounts and the value are zero
    ├── http-error-reply.test.js  # An http error's reply for its log line: JSON or text, folded onto one line, cut short, any key taken out; an ethers error with the endpoint's reply
    ├── lifetime-figures-saved.test.js # When a restart finds the Lifetime figures saved and reads nothing, and when it reports the position ready: once its ledger can give them
    ├── lp-position-accounting-ledger-prices.test.js # Each entry of money put in or taken out priced at its own block by its ledger's pool, no other kind; priced later once a price is known; nothing written to a ledger that changed meanwhile; another wallet's and a marked ledger left
    ├── lp-position-accounting-ledger-build-records.test.js # The ledgers' build knows each managed position from its records: one not started is covered, a mint's NFT comes from its record or one read of its block, a position with no first mint is waited for
    ├── lp-position-accounting-ledger-build-kept-moves.test.js # A build from the first mint over the wallet's kept moves: none of the past blocks read again after Reload's mark, only the missing ones for a position older than the rest, the ledgers one read of the chain gives, prices kept for entries that come out the same
    ├── lp-position-accounting-ledger-native-paid.test.js # A mint paid partly in PLS: named for one read of what the position manager paid the pool, that part put into the mint and entered as money its own transaction put in, taking no other owner's coins; a Rebalance entry from the NFT reads the impermanent loss it crystallized; a full build reads the payment once and keeps it
    ├── wallet-moves-cache.test.js # The wallet's kept moves: read once, extended at either end with only the missing blocks, a failed read keeping the runs before it, senders asked once, the position manager's payments in a mint read once and kept, a file with no record of them kept, another key's file not used, a coin's moves as one read gives them
    ├── css-scrollbars.test.js # Every scrollbar in the electric blue: the thumb a darker shade of --accent at rest, --accent on hover and while dragged in Chromium and Safari; scrollbar-color only for Firefox; 3:1 contrast or more against each of the app's backgrounds
    ├── css-white-text.test.js    # White text: from one identifier whose value is a color's name and never a code, and never pure white in any stylesheet, page or script; which dollar amounts wear it, and their rule winning over a gain's green and a loss's red
    ├── css-gallery-captions.test.js # The Screenshot Gallery's captions take the page's text color, by an identifier one of its stylesheets defines, never falling to the browser's black
    ├── css-pool-chart-measures.test.js # The chart's two measuring lines and their labels: the lower line's label starts where its line starts and the upper line's ends where its line ends, each inside the chart and, side by side, in its own half; the second line under the first wherever the script says and in an item too narrow for two labels, never in a window of the dashboard's least width
    ├── css-pool-chart-legend.test.js # The chart's legend: a 1-pixel border in the gray of the legend's text around each color's key and none on the current price's line, the entire pool's fade on a layer inside its key so the border keeps its strength, and the keys named as labels
    ├── css-position-stats-layout.test.js # Where a long coin name goes in the Price Range Monitor: Position Stats' two columns each half of the panel whatever they hold, a coin's name one line cut with an ellipsis before its copy icon, a Pool Share label, a residual under its amount, and the second coin's share on a row of its own under the Token Composition bar
    ├── css-activity-log-entry.test.js # An entry of the Activity Log in a narrow panel: its title and detail keep a least width, the date's column goes to a row of its own under them at the right edge and no wider than the entry, and a line of figures breaks between its two figures
    ├── css-header-row.test.js    # The header's row of buttons and badges in a narrow window: it wraps in every layout, and the swap route and its circle-i are one item of it, as far apart as the row's own items
    ├── css-offset-row.test.js    # Bot Configuration's Position Offset row in a narrow window: its two coins get a line of their own before any name is cut, stay side by side on it and share its room equally, and a coin gives way in its name alone, cut with an ellipsis, its copy icon, field and percent sign keeping their size
    ├── dashboard-privacy-lifetime-and-breakdown.test.js # Privacy Mode's dollar blur on the Lifetime panel's four breakdown figures and on every figure of the two Net P&L Breakdown dialogs: above the threshold alone, a loss with its minus sign too, as a dialog opens, the dialogs' words left readable, and off again with the switch
    ├── css-pnl-breakdown-table.test.js # A dollar figure in the table of a Net P&L Breakdown dialog, Current or Lifetime: it stays on one line, in the last cell of its row, and the row's name goes on to a next line
    ├── css-pool-line.test.js     # The wallet strip's Pool line where it has less room than its two coins' names need: the pair has the room between "Pool:" and the Pool Details button and no more, its names give way, each cut with an ellipsis, its logos and slash keeping their size, and the button reaches down beside the Fee Tier line
    ├── css-disclosure-headings.test.js # The Disclosure's section headings are level 2 and keep their look, on the Disclosure's own page by sharing the rule of a level 3 heading and in the dashboard's dialog by a rule of their own; the About dialog's title is level 2 with its class's look
    ├── html-lint-accessibility-checks.test.js # The html lint's two accessibility checks are on (a button with no words, heading levels), each tried on a sample through the project's settings, and every page of the web client passes both
    ├── css-coin-colors.test.js   # The colors of the two coins in the Price Range Monitor, each written once as an identifier: a position's own two on its Token Composition bar and its bars in the chart, the second coin's alone on its range bar and both handles, the entire pool's two on the pool's bars, and the current price in the green of the in-range banner, over a dark stripe in the chart
    ├── css-popover-close.test.js # The close button of a small pop-over: at least 24 pixels each way, answering for 44 on a touch screen by a margin around itself, and taking the pointer in the chart's details, which let the pointer through; its ✕ a drawing in the button's exact middle, in both pop-overs, and hidden by the button's attribute
    ├── css-activity-log-height.test.js # The Activity Log's list fills its panel beside the Price Range Monitor with no height of its own, and has a set height in the very block that puts the two panels in one column
    ├── pool-share.test.js        # How much of its pool a position is, by coin and by value: from one read of the pool's balances, at the prices Current Value is shown at, for a managed position's poll and an unmanaged one's details
    ├── dashboard-pool-share.test.js # Percent of $usd Value of Entire Pool on the page: its place, its figure for a managed, an unmanaged and a closed position, its white, its help, and its Edit opening the Token Prices dialog
    ├── pool-ticks.test.js        # One reading of a pool's ticks, asked of a made-up chain through the real ethers library: the ticks and net changes it finds, all at one block, no answer larger than the setting allows, a reading that does not add up refused, a failed one asked again within the budget and no further
    ├── bounded-read.test.js      # A read asked within the budget of attempts: on the endpoint the failover holds, a failure asked again, the budget taken from the settings when a read is asked, a spent budget raising the caller's own error, or the last failure as it came when the caller names none; a read asked when the app's rpc endpoints were never started fails by name
    ├── can-reopen-token-balance.test.js # The re-open check run as the app runs it, with its own reader of a coin's balance, over a made-up chain through the real ethers library: the wallet's balance and the coin's decimals read from the chain, the coin valued at its price, dust on each side of the threshold, a refused balance or decimals asked again until the budget is spent, then answered as unavailable; the coin's symbol read from its contract when the request names none, `?` for a coin that cannot say it; and what the check answers for a coin with no USD price
    ├── fullest-bars.test.js      # Which bars are drawn when a chart has more than can be shown: groups of one size, each its fullest bar, none across a break; the module loads nothing
    ├── pool-bars.test.js         # The chart's bars and ranges from a reading of a made-up pool, each bar's coins worked out a second way from the pool's positions: the range of the entire pool, the chart's own range, the percent to each edge, and the grouping past `maxBars`
    ├── pool-liquidity.test.js    # What the bot answers for the chart, end to end over a made-up chain: the request's checks, the settings taken when asked, a failed read as the answer's reason, and the server's route (200, 400, 503)
    ├── dashboard-pool-chart.test.js # The chart on the page: first under Position Stats, set up from the dashboard's start, asked once for each reading, its four parts for a managed, an unmanaged and a closed position, across a switch and a failed read, and its help
    ├── dashboard-pool-chart-draw.test.js # Where the chart puts its bars, band, current price with the dark stripe under its dashes, price labels and measuring lines, for sizes the test names; the grouping for a narrow chart
    ├── dashboard-data-range.test.js # The three prices on the range bar: each written to two decimal places into its figure's own place with what it is in left beside it, said in full in its label's title, the two trigger lines' titles, where each mark is said to be along the bar, a full-range position and its "0" and "∞" row after a position with a range of its own, and that every writer goes through the one function
    ├── dashboard-range-hint.test.js # A click on a part of the range bar shows its hover text on a card: the five parts as buttons, the card's place in the page, what opens, moves and closes it, where the keyboard is left, and that it follows the part's hover text and closes when the part is hidden
    ├── css-range-bar-layout.test.js # The range bar's three rows in the stylesheets: each price centered on its mark and kept inside its place with no script measuring, the two ends' prices each in its own half, nothing with text cut off, the card's place by the part it is about, the room a trigger and a price answer for on a touch screen, and a full-range position's row hidden by its attribute
    ├── dashboard-token-logo-fallbacks.test.js # What a token's logo falls back on: the page reads every token list the chain names and keeps their order whichever answers first, a list that cannot be read or is not read within the server's time limit is passed over, an image asks for the next list's logo each time one does not load and then shows the placeholder, an address that did not load goes to the back of its token's line, and each list and logo is asked for with no referrer; under jsdom, through the dashboard's own painting too
    ├── token-list-setting.test.js # A chain's token lists as a setting, `tokenList.urls` in chains.json: a list of http or https addresses, none allowed, no more than setting-bounds.json's `tokenListUrlCount`, a bad entry named on its own, and one address outside a list or under another key refused
    ├── dashboard-pool-chart-names.test.js # What the chart calls the pool's two coins: a token list's symbols once the lists are read, in its legend, its prices' line, under its measuring lines and in open details; the dashboard's names before that, "Token 0" and "Token 1" for a coin with neither, and nothing changed for another position or with no chart on screen
    ├── dashboard-pool-chart-details.test.js # The details of one bar: pointing, a click, the card's close button, the keyboard, what the figures say and that each reads as a phrase, Privacy Mode, and what becomes of them when the chart is drawn again
    ├── dashboard-pool-chart-idle.test.js # In a tab no one is at the chart is not read again, and is at the first reading after someone comes back; `setTimeout` stood in for, so a file of its own
    ├── helpers/quick-bounded-reads.js # An operator's settings for one test process, in which a bounded read waits a millisecond before it asks the same endpoint again, for the tests whose cases make such a read fail; with any other setting the test moves for its whole run, such as the attempts for each endpoint at a figure other than the shipped one
    ├── helpers/made-up-pool.js   # A made-up pool from the positions a test puts in it, and a made-up chain that answers the bot's real, encoded requests from it (Multicall3 included), keeping each request's block and answer size
    ├── helpers/css-rules.js      # A stylesheet's text made plain, and from it a rule's declarations by its whole selector, one's value and its pixels, for the tests that read what a stylesheet lays out
    ├── helpers/pool-chart-page.js # The bot's own answer for the chart from a made-up pool, and the dashboard's own page with a scripted server, a stood-in drawing size and one managed and one closed position, for the four dashboard-pool-chart tests
    ├── helpers/dashboard-page.js # The dashboard opened as a browser opens it, for a test of how the page starts: index.html, a url, what the browser has saved and the page's own entry point, with a scripted server; one page for each test file
    ├── dashboard-position-url-first-visit.test.js # A position's url in a browser with no saved positions: the one dialog, its words, nothing started beneath it, and each way out loading the start address
    ├── dashboard-position-url-saved-list.test.js # The same url in a browser that has them: its position on screen, and no dialog
    ├── dashboard-position-url-no-wallet.test.js # The same url while LP Ranger holds no wallet: Wallet Setup, and the url out of the address bar
    ├── dashboard-position-url-notice.test.js # Which urls name a position, and what the dialog does when the wallet's status goes unanswered
    ├── dashboard-first-scan-sync-badge.test.js # The sync badge in a browser with no saved positions: Synced only once the page's own scan has filled the list
    ├── dialog-standard-buttons.test.js # Every dialog's Close and Cancel in the app's own button style
    ├── cache-bust.test.js        # Every file the build writes but a page has the build's stamp in its name, whatever its kind, and no page, stylesheet or script asks for one by its plain name; the last build's files kept until the next
    ├── build.test.js             # What a full build does and in what order, what a watch does again and what it never does, and a step that fails
    ├── build-and-start.test.js   # build-and-start builds in full and watches, then starts the server with the operator's flags, starts none when the build fails, and ends as the server ends
    ├── build-api-doc.test.js     # The API reference: what a build writes, a spec that is not valid JSON named, and the server that shows it
    ├── build-bundles.test.js     # Each build of the front end makes the files made from others first and writes the web client once, under a stamp of its own; a build that fails writes nothing; a watch builds again when any of its files changes
    ├── write-if-changed.test.js  # A file is written only when its text differs, and each script that makes a front-end file from another leaves an up-to-date one alone
    ├── web-page-files.test.js    # Every file a page or stylesheet loads is in the folder the server sends, by exactly the name asked for
    ├── dashboard-asset-url.test.js # Each icon and sound a dashboard script asks for has the stamp in its name, and the build wrote it by that name
    ├── server-file-caching.test.js # The running server's own headers: a page is never kept by a browser, any other file for a year
    ├── check-builds-first.test.js # npm run check builds before any other step and ends if the build fails; the CI job runs no check beside it; the npm test commands build first
    ├── helpers/built-web-client.js # The files the latest build wrote into src/client/web/dist/, for tests of what a browser is sent (the other helpers: CLAUDE-TESTING.md)
    ├── dashboard-activity-figures-format.test.js # How an Activity Log figure is written: a percent to the decimal places asked, dollars with a plain "$", the two as "-7.5%/-$71.20", each part's sign, a dash unless both parts are known
    ├── rebalance-more-than-one-position.test.js # A Rebalance entry from a pool that held more than one of the wallet's positions at once: which NFTs the ledger says were opened while the one before still held its coins, the mark and no figure on such an entry's record, and one walk of the ledger for all the entries a pass finishes
    ├── bot-rebalance-figures-more-than-one.test.js # The end of a scan pass for such an entry: its record finished with the mark everywhere it is kept, no price asked, and one log line naming the NFT opened and the one that still held its coins
    ├── dashboard-activity-figures-more-than-one.test.js # What such an entry shows in the Activity Log: "(> 1 position per pool)" under its label, in place of its line of figures, and the line of figures again when its record comes back without the mark
    ├── dashboard-activity-figures-likely-more-than-one.test.js # What a Rebalance entry with a loss of more than 10,000% shows in the Activity Log: "(likely > 1 position per pool)" in place of its line of figures, for its Current or its Historical percent, with its figures back when today's prices bring the percent within the limit; and that a gain keeps its figures, whatever its size
    ├── help-activity-log-no-figure-texts.test.js # The User Manual explains those two texts in the dashboard's own words, in one FAQ entry and under Missing figures, with the limit the dashboard uses: a loss of more than 10,000%, and none for a gain
    ├── knip-project-files.test.js # The files knip's unused-files check counts as the project's: every .js file but those under app-data/, where a tool may keep a whole copy of LP Ranger while it runs
    ├── eslint-rules/
    │   └── no-separate-contract-calls.test.js  # RuleTester cases for the custom multicall rule
    └── stylelint-rules/
        └── no-linebreak-after-escape.test.js   # Broken/safe escape cases + a sweep of the checked-in CSS
├── .stylelintrc.json                 # stylelint config (extends stylelint-config-standard)
└── tmp/                              # Disposable (gitignored): the server's and the headless bot's PID files, scratch output
```

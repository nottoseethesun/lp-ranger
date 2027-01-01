# LP Ranger — Engineering Reference

This is the canonical reference for runtime state, development tools, and the
check-report pipeline. It covers every on-disk file the app reads or writes,
every npm script, and the CI / reporting workflow.

**Configuration has its own reference:**
[`docs/configuration.md`](configuration.md) — every environment variable, the
layered defaults system, where each setting lives, and which settings are
deliberately not editable.

**Security has its own reference:** [`docs/security.md`](security.md) — what is
at stake, every control in effect, and the lint and test gates that keep each
one from silently regressing.

For a higher-level overview of how the bot and dashboard cooperate, see
[`docs/architecture.md`](architecture.md). The HTTP route surface is
documented interactively via Scalar — see the
[API Documentation](#api-documentation) section below for how to start it.
The execution entry point itself is described in the
[`src/server.js`](#srcserverjs) section below, which walks through the startup
sequence.

---

## Table of Contents

- [Terminology](#terminology)
- [Quick Start](#quick-start)
- [`npm` Project Commands](#npm-project-commands) → [`docs/npm-project-commands.md`](npm-project-commands.md)
- [Configuration](#configuration) → [`docs/configuration.md`](configuration.md)
- [Engineering Design](#engineering-design)
  - [System View](#system-view)
  - [Sequence View](#sequence-view)
- [USD Pricing](#usd-pricing)
- [Idle-Driven Price-Lookup Pause](#idle-driven-price-lookup-pause)
- [Idle-Suppressed Polling Sounds](#idle-suppressed-polling-sounds)
- [Impermanent Loss Guard](#impermanent-loss-guard)
- [Poll-Result Recovery Signal](#poll-result-recovery-signal)
- [Balanced-Band Telegram Notification](#balanced-band-telegram-notification)
- [Dust Threshold](#dust-threshold)
- [Lifetime History Lookback](#lifetime-history-lookback)
- [Rebalance Event Caches](#rebalance-event-caches)
  - [Where the Files Are](#where-the-files-are)
  - [What a File Holds](#what-a-file-holds)
  - [How a Scan Fills a File](#how-a-scan-fills-a-file)
  - [When a File Changes](#when-a-file-changes)
  - [What Reads the Files](#what-reads-the-files)
- [Lifetime Figures from the Ledger](#lifetime-figures-from-the-ledger)
- [LP Position Accounting Ledgers](#lp-position-accounting-ledgers)
  - [Where the Ledgers Are](#where-the-ledgers-are)
  - [What a Ledger File Holds](#what-a-ledger-file-holds)
  - [The Wallet's Deposits That Wait](#the-wallets-deposits-that-wait)
  - [Which Entries a Transaction Makes](#which-entries-a-transaction-makes)
  - [How the Ledgers Are Built](#how-the-ledgers-are-built)
  - [How a Ledger Is Read and Written](#how-a-ledger-is-read-and-written)
  - [The Check at Startup](#the-check-at-startup)
  - [What the npm Commands Do with the Ledgers](#what-the-npm-commands-do-with-the-ledgers)
- [Activity Log Figures](#activity-log-figures)
  - [Rebalance: Impermanent Loss/Gain](#rebalance-impermanent-lossgain)
  - [Compound: Gain/Loss for Position](#compound-gainloss-for-position)
  - [One Entry per Transaction](#one-entry-per-transaction)
  - [Limitations of the Figures](#limitations-of-the-figures)
- [Per-NFT Scan Windows](#per-nft-scan-windows)
  - [Cost](#cost)
  - [Batched chain reads](#batched-chain-reads)
    - [One read per pass](#one-read-per-pass)
  - [Call sites](#call-sites)
  - [The dashboard does not scan a position the bot owns](#the-dashboard-does-not-scan-a-position-the-bot-owns)
- [Client-Side URL Routing](#client-side-url-routing)
- [Shared Help Copy](#shared-help-copy)
- [Development Tools](#development-tools) → npm scripts in [`docs/npm-project-commands.md`](npm-project-commands.md)
  - [Previewing the Screenshot Gallery](#previewing-the-screenshot-gallery)
  - [Utilities](#utilities)
    - [Diagnostic Utilities](#diagnostic-utilities)
      - [Verifying a Reported USD Figure](#verifying-a-reported-usd-figure)
      - [Checking One RPC Endpoint](#checking-one-rpc-endpoint)
      - [Scenario-Reproduction Scripts](#scenario-reproduction-scripts)
    - [Update Utilities](#update-utilities)
    - [Cache Utilities](#cache-utilities)
    - [Bookkeeping Utilities](#bookkeeping-utilities) → [`util/bookkeeping-for-coins-in-transactions/`](util/bookkeeping-for-coins-in-transactions/engineering.md)
    - [Developer Utilities](#developer-utilities) → [`util/api-keys/`](util/api-keys/engineering.md), [`util/gallery-screenshots/`](util/gallery-screenshots/engineering.md)
    - [End-User Utilities](#end-user-utilities) → [`util/blockchain-scan-cache-transfer/`](util/blockchain-scan-cache-transfer/engineering.md), [`util/settings-and-caches-transfer/`](util/settings-and-caches-transfer/engineering.md)
- [The app-config Directory](#the-app-config-directory)
- [Bot Config Defaults](#bot-config-defaults)
- [Security](#security) → [`docs/security.md`](security.md)
- [Test](#test)
  - [A Test File That Fails as It Loads](#a-test-file-that-fails-as-it-loads)
- [Check Report Artifacts](#check-report-artifacts)
- [API Documentation](#api-documentation)
- [`src/server.js`](#srcserverjs)
- [Reading Configuration Values](#reading-configuration-values)
- [RPC Failover](#rpc-failover)
- [RPC Reachability at Startup](#rpc-reachability-at-startup)
- [How Scans Survive RPC Failures](#how-scans-survive-rpc-failures)
- [`getPoolState` Validation + RPC Retry](#getpoolstate-validation--rpc-retry)
- [The Chart of a Position in Its Entire Pool](#the-chart-of-a-position-in-its-entire-pool)
- [The Range Bar's Prices](#the-range-bars-prices)
- [The Dashboard's Least Width](#the-dashboards-least-width)
- [The Html Lint's Accessibility Checks](#the-html-lints-accessibility-checks)
- [Closed-position Re-open Flow](#closed-position-re-open-flow)
- [Error Log & Reload Current Position](#error-log--reload-current-position)
- [Dead Code Detection](#dead-code-detection)
- [SVG Assets](#svg-assets)
- [CSS Class-Name Escapes](#css-class-name-escapes)
- [Debugging](#debugging)
  - [Node Debugger (Inspector)](#node-debugger-inspector)
- [Dependency Management](#dependency-management)
  - [Philosophy](#philosophy)
  - [The Main Branch (Caret Ranges + Committed Lockfile)](#the-main-branch-caret-ranges--committed-lockfile)
  - [Overrides](#overrides)
  - [Production Releases](#production-releases)
    - [The Release Workflow](#the-release-workflow)
    - [What Ships in a Release Tarball](#what-ships-in-a-release-tarball)
    - [End-User Install Path](#end-user-install-path)
  - [Why This Is a Security Feature](#why-this-is-a-security-feature)
  - [Security Audits](#security-audits)
  - [npm 12](#npm-12)
  - [Lifecycle Script Controls](#lifecycle-script-controls)
  - [Node.js Engine Requirement](#nodejs-engine-requirement)
  - [Dependency Inventory](#dependency-inventory)

---

## Terminology

In this codebase an **epoch** is a P&L tracking period that spans one NFT
position's lifetime — from mint to drain (rebalance). Each rebalance closes
the current epoch and opens a new one for the freshly minted NFT. This is
unrelated to the blockchain meaning of "epoch" (a fixed group of blocks used
for consensus or validator rotation).

---

## Quick Start

1. Copy `.env.example` to `.env` and fill in your values.
2. On a clone, install npm 12, the npm LP Ranger is built with, over the
   npm Node comes with, once: `npm install --global npm@12`
   ([npm 12](#npm-12)).
3. `npm install`
4. `npm run build-and-start` — builds the dashboard, then starts it and
   the bot (if wallet key available). While it runs, an edit to the front
   end shows when you reload the browser tab ([The Build](#the-build)).
   On a clone, `npm start` alone refuses to start until `npm run build`
   has written the build (`scripts/check-build-artifacts.js`, its
   `prestart` step); a release tarball ships it built, so `npm start` is
   enough there.
5. `npm run bot` — headless bot only (no dashboard)

Every other command, with its flags and an example, is in
[`docs/npm-project-commands.md`](npm-project-commands.md). Any entry point
will also list its own flags: `npm start -- --help`.

---

## `npm` Project Commands

**Moved.** Every command defined in `package.json` — with its flags, a
description and a copy-pasteable example — now lives in
[`docs/npm-project-commands.md`](npm-project-commands.md).

Jump straight to what you need:

| You want to | Go to |
| ----------- | ----- |
| Start or stop an install | [Lifecycle Commands](npm-project-commands.md#lifecycle-commands) |
| Build, debug, or reset local state | [Developer Tools](npm-project-commands.md#developer-tools) |
| Run the gates before a commit | [Test](npm-project-commands.md#test) |
| See a command's flags | [Getting Help on Any Command](npm-project-commands.md#getting-help-on-any-command) |
| Know what `--` is for | [Passing Flags](npm-project-commands.md#passing-flags) |
| Understand a hook that runs on its own | [Commands That Are Usually Not Run Alone](npm-project-commands.md#commands-that-are-usually-not-run-alone) |

The `node util/…` tools are not npm scripts and are documented here, under
[Utilities](#utilities).

## Configuration

All configuration detail now lives in
[`docs/configuration.md`](configuration.md): every environment variable, the
layered defaults system, where each setting lives on disk, and which settings
are deliberately not editable.

Start with
[Configuration Precedence](configuration.md#configuration-precedence) — the
rule deciding which of the three layers wins is where most surprises come
from. Other entry points worth knowing:

- [Contract Addresses](configuration.md#contract-addresses) — why the Position
  Manager and Factory are not editable from the dashboard, and why changing
  them means a fresh install.
- [Where Other Configuration Lives](configuration.md#where-other-configuration-lives)
  — the map from a setting to the file that holds it.
- [The Server's Port](configuration.md#the-servers-port) — how to have the
  server listen on another port, and what a second copy of LP Ranger on
  the same machine needs.
- [RPC Request Pacing and Log Chunking](configuration.md#rpc-request-pacing-and-log-chunking)
  — the two settings that govern how the app talks to an RPC endpoint.

---

## Engineering Design

### System View

Read [`docs/architecture.md`](architecture.md) first. It sets out the two
halves — the backend bot and the web app — the HTTP API between them, the
rebalance and compound pipelines, and how P&L is tracked. This section
assumes that picture and names the pieces underneath it.

**Major functions.**

| Function | File | How it fits |
| --- | --- | --- |
| `startBotLoop` | `bot-loop.js` | One call per managed position. Builds or accepts a provider and signer, detects the position, restores cached P&L, polls once, starts the scheduler, fires the history scan. Returns `stop()`. |
| `pollCycle` | `bot-cycle.js` | One poll. Reads pool state, refreshes the position, updates P&L, considers a compound, checks range, runs the rebalance gates, executes. Everything downstream is called from here. |
| `executeRebalance` | `rebalancer.js` | Drains the old NFT, swaps to the ratio the new range needs, mints a new NFT. Takes no lock itself: its caller holds the rebalance lock from before the move starts until it is recorded (`_prepareRebalance` takes it, `_executeAndRecord` releases it, both in `bot-cycle.js`). |
| `executeCompound` | `compounder.js` | Collects unclaimed fees, swaps to the range's ratio, adds them back as liquidity. Same NFT, same range, no mint. |
| `detectPositionType` | `position-detector.js` | Enumerates the wallet's NFTs, up to 300, and returns the V3 positions it finds. The only discovery path; both the bot and the scan route use it. |
| `scanPoolHistory` | `pool-scanner.js` | Walks a pool's Transfer events to build the rebalance chain. Serialized per pool, so two positions in one pool cannot scan it twice. |
| `reconstructEpochs` | `epoch-reconstructor.js` | Turns that chain into P&L epochs with historical prices. Runs after the scan, never beside it. |
| `getPoolState` | `rebalancer-pools.js` | Resolves the pool from the Factory, reads `slot0` and tick spacing. The price read every poll and every rebalance starts from. |
| `getManagedReadProvider` | `send-transaction.js` | The shared read path. A Proxy that retries a failed call through the RPC failover list, without giving up. Returns itself for `provider` so ethers' `queryFilter` cannot escape the wrapper — see [Implementation detail: why the Proxy returns itself](#implementation-detail-why-the-proxy-returns-itself). The reads someone waits on skip it: pool state, the re-open check's wallet read, the balance read after a swap and the read of a pool's ticks are each asked through `boundedRead` (`bounded-read.js`), which runs the shared loop (`retryRead`, `rpc-read-retry.js`) over the endpoint `sendTx.getCurrentRPC()` selects and gives up when its budget of attempts is spent. The gas estimate and the reachability probe ask the providers directly. |
| `loadMergedDefaults` | `load-merged-defaults.js` | Shipped JSON deep-merged with the operator's override. Every shipped default enters the app here. |

**Major objects.** Each is created by a factory and held for the process
or the position's lifetime.

| Object | File | How it fits |
| --- | --- | --- |
| Position manager | `position-manager.js` | The one orchestrator. Starts and stops positions by composite key, owns the shared signer, and counts rebalances per pool. |
| Per-position bot state | `position-states.js` | The mutable record one loop writes and `GET /api/status` serves. The only channel from bot to dashboard. |
| P&L tracker | `pnl-tracker.js` | Closed epochs plus one live epoch. Persisted by pool identity, so it survives the rebalances that change tokenIds. |
| Throttle | `throttle.js` | Minimum interval, daily cap, doubling window. One per position, so a volatile pool cannot slow a quiet one. |
| Rebalance lock | `rebalance-lock.js` | One async mutex. One wallet means one nonce, so only one position may send at a time. |
| RPC request queue | `rpc-request-manager.js` | One FIFO queue. Every JSON-RPC request in the process leaves on its schedule, whichever provider issued it. |
| Shared signer | via `getSharedSigner` | One NonceManager for the wallet. Per-position signers would keep separate counters and collide. |

### Sequence View

Three situations, in the order an operator meets them: the first run on a
new install, everyday use once that is done, and what a restart looks
like afterwards.

#### The Syncing / Synced Badge

The badge is how an operator knows whether a position's figures can be
trusted, so it is worth being precise about what it claims.

**Synced** requires two things: the rebalance-history scan finished
**and** the lifetime scan ended with the position's LP Position
Accounting Ledger able to give its Lifetime figures (`ledgerReady`): the
ledger is there, is not marked to be built again, is built past the
position's last move, and has every entry of money put in or taken out
priced ([Lifetime Figures from the
Ledger](#lifetime-figures-from-the-ledger)). A scan that completed but
resolved nothing useful leaves the badge on **Syncing** rather than
reporting done — a figure that is wrong but confident is worse than one
visibly absent.

**It describes one position, not the install.** Each position carries its
own scan state. One reading Synced while another reads Syncing is normal,
and switching between them changes which state you are shown, not what
the app is doing.

**A browser with no saved positions waits for its own scan.** A browser
gets its list of the wallet's positions from its first scan of the
wallet. Until that scan is answered the badge reads Syncing (`isScanOut`,
`src/client/web/js/dashboard-positions-store.js`), even when the server
has finished a scan for another browser. So Synced also means that this
browser has the list, and can open a position's url
([Deep-Link Resolution Flow](#deep-link-resolution-flow)).

**Synced also means the state is on disk.** The bot saves each record a
scan reports as it reports it, into `app-data/position-records.json`
(`_persistPositionConfig`, `src/bot/position-states.js`), and the
ledgers' build writes each ledger as it builds it, so the flag is set
only once what the figures need is written. So a position showing
Synced is safe to shut down, best with `npm run gentle-stop`, which
waits out any rebalance, compound or scan under way. Ctrl+C and `npm stop`, which
share a shutdown handler, do not wait.

#### Start from Fresh Installation

Nothing is known yet — no wallet, no positions, no history — so this run
is the slow one. Everything after it is faster because of what this run
writes down.

The server starts in **dashboard-only mode**. It has no signing key, so
there is nothing to manage and nothing to poll. It waits for a browser.

You accept the disclosure and import or create a wallet. That unlocks any
stored API keys and asks what should be started; on a fresh install the
answer is nothing, because no position has been marked as managed.

The first scan is a **wallet scan**, and it is worth separating from the
chain-history scans that follow. It asks only "which LP positions does
this wallet hold?" — it enumerates them and resolves each pool's token
symbols. No position's history is touched. The result is cached against
the chain, contract and wallet. A later startup reads the cache and asks
the chain only whether any of the wallet's NFTs has moved since the block
the cache last read: a `Transfer` to or from the wallet, or an
`IncreaseLiquidity` or `DecreaseLiquidity` on a cached NFT
(`hasPositionActivitySince`, `src/bot/lp-position-cache.js`). With none,
the cache answers. With any, as after a rebalance or a compound, the
wallet is enumerated again.

You pick a position and click Manage. That starts a bot loop, and the
loop does the work in a deliberate order: a poll runs **first**, so the
dashboard shows live price, value and fees within seconds, and only then
does the history scan begin. Waiting for history before showing anything
would leave the operator staring at an empty dashboard for hours.

The history scan has four stages, and all four must finish before the
position reads Synced:

1. **The rebalance chain.** Walk the pool's transfer history to find
   every NFT this wallet has held in it. On a long-lived position that is
   a chain of a hundred or more.
2. **P&L epochs.** Turn that chain into one accounting period per NFT,
   priced at the blocks where each opened and closed.
3. **Per-NFT history.** Walk each NFT in the chain for its own deposits,
   fee collections and withdrawals. This is what compound totals, the
   HODL baseline and lifetime P&L are built from.
4. **The wallet's ledgers.** Read every move of the managed positions'
   coins into and out of the wallet, since the earliest first mint among
   them, into each position's LP Position Accounting Ledger, which
   lifetime P&L takes its deposits from
   ([How the Ledgers Are Built](#how-the-ledgers-are-built)).

Stage three reads every NFT in the chain for its own history, but in one
batched pass for the whole chain, not one walk per NFT
([Batched chain reads](#batched-chain-reads)): a 133-NFT chain measured
6.5 minutes. The first run is still the slow one, since the pool's
rebalance history is read from up to five years back as shipped, in
thousands of requests
([Lifetime History Lookback](#lifetime-history-lookback)); the figures
that appear afterwards are worth the wait, and nothing is lost if the
process is stopped part-way — see
[How Scans Survive RPC Failures](#how-scans-survive-rpc-failures).

#### Post-Initialization Operation

Once a position has been scanned, day-to-day use is polling and the two
actions a poll can take. Switching between positions is the other thing
an operator does constantly, and it behaves in a way worth understanding.

##### Switching positions

Which position you are looking at is a browser concern, not a server one,
and what a switch costs depends on whether the bot manages the position
you switch to. See
[Switching from a Managed Position to a Different Position That Is Unmanaged](#switching-from-a-managed-position-to-a-different-position-that-is-unmanaged).

##### What each poll does

Every position polls on its own timer, 300 seconds apart by default.
Each poll re-reads the pool price and the position's liquidity,
recomputes value, unclaimed fees and IL/G against the HODL baseline, and
checks whether any wallet residual is large enough to be worth sweeping
back in. Token prices are cached briefly, and are not fetched at all
once the dashboard has had no input, or the server no dashboard request,
for 15 minutes — those lookups are quota-limited and there is nobody
watching. A rebalance or compound fetches fresh prices regardless.

Then the price decides which of two things can happen.

**In range — compound.** If auto-compound is on and unclaimed fees have
grown past the configured threshold, the fees are collected and added
back to the same NFT. No new NFT, no change of range. The same check runs
while the price is out of range but still inside the OOR threshold, with
the OOR timeout not yet expired. A minimum spacing between compounds
stops small positions burning gas on dust.

**Out of range — rebalance.** A series of gates run first: recent
rebalance frequency, the pool's daily cap, the Impermanent Loss Guard,
and a gas check that defers the move if it would cost too much relative
to the position. A manual **Rebalance Now** skips every gate but the gas
check, and still counts against the daily cap.

Past the gates, the position is drained, the tokens swapped to the ratio
the new range needs, and a new NFT minted around the current price. Only
one position rebalances at a time, because they share a wallet and
therefore a transaction nonce. Every transaction is watched, sped up if
it stalls, and cancelled if it stays stuck, so a pending transaction
cannot block the bot indefinitely.

**In dry-run mode, neither.** With `DRY_RUN=true` the poll checks as
always, and where the move would come it writes a log line reading DRY
RUN and sends nothing. A Rebalance Now or a Compound Now is turned down
the same way, and is then over. A rebalance is stopped in
`gatesFromGuard` (`src/bot/bot-cycle-gates.js`), every compound in
`executeCompound` (`src/bot/bot-cycle-compound.js`).

**A rebalance that finds the NFT already empty.** An earlier attempt may
have drained the position and stopped before its mint: the price moved
after a swap, or a swap or the mint failed. The coins then wait in the
wallet and the NFT holds nothing. The rebalance that later goes through,
whether the bot's own retry, a Rebalance Now or Manage on the closed
position, drains nothing and works with the wallet's whole balance of
the two coins, as every rebalance does. What it records as collected is
not that balance but what the NFT gave back at its drain. As soon as it
has minted, it reads the old NFT's newest `Collect` events from the
chain and takes the NFT's final `Collect` (`applyEarlierDrain`,
`src/bot/earlier-drain.js`), the event a
rebuilt period takes its exit value from (`finalCollectOf`,
`src/bot/position-history-scan-helpers.js`). So the closing period's exit
value, the rebalance log's entry and the wallet-leftover record leave
out whatever else the wallet held and whatever the earlier attempt's
swaps did. The read runs under the rebalance lock, so every other
position's rebalance and compound waits for it, and so does the answer
to a Manage that re-opened the position. So it walks from the
chain's head down and stops at the first window of blocks that holds
a `Collect` (`scanNewestCollect`, over `fetchNewestNftEvents`,
`src/bot/nft-events-batch.js`): its cost is how long ago the NFT was
emptied, a request or two after a retry, not the NFT's age. Read oldest
first it would cover the NFT's whole life, and the pool's for a
re-opened position, whose rebalance runs before its first scan has
named any mint: for a pool two years old, minutes of requests. The read
never stops the rebalance. When it fails, the wallet's balance is
recorded as before and the log says so; Re-scan Prices then works the
exit value out again from the chain. The rebalance's Activity Log entry
needs nothing from this search: its figures come from the position's
ledger, which holds the earlier attempt's swaps with this rebalance's
own ([Activity Log Figures](#activity-log-figures)).

Afterwards the new NFT takes over the position's residuals and P&L
history, and gets a HODL baseline of its own, the coins it was minted
with (`updateHodlBaseline`); a rescan is flagged so the new mint is
picked up.

#### Re-start from Initialized Installation (Has Completed Blockchain Scan)

A restart after a completed scan is fast, and the reason is that almost
everything the slow run produced was written to disk.

**Managed positions come back on their own; unmanaged ones wait for a
browser.** Starting managed positions is the bot's own start-up, and
automatic.
Everything about an unmanaged position is browser-initiated and cannot
begin until someone opens the dashboard.

The server finds the stored wallet rather than starting empty. With a
wallet password configured (`WALLET_PASSWORD` in `.env`, or one typed at
the terminal when started with `--unlock-at-terminal`) it unlocks immediately;
otherwise it waits for the browser unlock and continues from there.
Either way, every decrypt finishes before anything starts: with the same
password it decrypts the stored api keys (Telegram's and the price
services') before the bot takes the key, so no position starts until that decrypt has ended,
and no alert the start-up sends is lost to one still under way. A failed
api-key decrypt is logged and the start goes on. A wallet import keeps
the same order.

Clear Wallet, the dashboard's ✕ Clear button and its Clear Wallet
dialog, removes the stored wallet from the server, its file included
(`DELETE /api/wallet`, `src/server/wallet-clear.js`). It also removes
the key. `PRIVATE_KEY` and
`WALLET_PASSWORD` are set to unset in memory and their lines removed
from `.env`. The session's wallet password is forgotten. The bot halts
every position at once, then forgets the key and the signer built from
it, as an import does to the old wallet (`forgetWallet`). The positions'
saved status is kept, so importing the same wallet again starts them
again.

A Clear waits for nothing and answers at once (refuse, never wait). It
is refused while a rebalance or
compound is under way or a position is starting, so no move is left
for it to wait for. A halted position's check that is still reading
the chain finishes on its own and starts no move: a move asks whether
its loop was halted right before it begins. A setting the environment
the server was started from set is logged, since the next start reads
it again. That holds even when `.env` also had a line for it: dotenv
leaves a variable already set as it is, so the environment's value was
the one in use (`setBeforeEnvFile`, `src/lib/env-settings.js`, notes
what the environment set before `.env` was first read). The Clear still
finishes, its answer names each in `warnings`, and the dashboard shows
them in the Wallet cleared: finish by hand dialog. A `.env` the Clear
cannot read or rewrite is a file failure, which stops LP Ranger (see
"File Failures"), its words naming the lines to remove by hand. The
server stops answering at once, so the Clear's answer is never sent, and
the dashboard shows Clear Wallet: no answer; the Clear's other steps
still run before the process exits. The lines go by dotenv's own rule (`removeEnvFileSettings`,
`src/lib/env-settings.js`): a quote left open runs on to the first
later line holding the same quote, when only spaces or a `#` comment
follow it there; otherwise the value is its first line alone, the
opening quote included. A link to
`.env` is followed, and the file is rewritten through a copy made with
its own mode.

A Clear is refused, answered 409 with the reason:

- while the server, having refused to start, waits to exit;
- while a wallet import or the start-up of the saved positions is under
  way, since the start-up would go on starting positions the Clear stops;
- while a rebalance or compound is under way, or a position is starting
  (`src/bot/under-way.js`). A rebalance counts from the moment it holds
  the rebalance lock, a Rebalance Now from the moment it is asked for,
  and a compound from the moment it holds the lock. Each counts until
  its last transaction is confirmed, the swaps that spread its leftover
  coins included, or until it fails or is turned down, as a Rebalance
  Now is in a dry run. A position's start counts because its first
  check runs, and can rebalance, before its loop can be halted;
- while the server is using the wallet. An unlock uses it from its
  first step. So does the launch's key step, the server's own unlock as
  it starts (`_tryResolveKey`), the `--unlock-at-terminal` prompt
  included. Each uses it until the bot holds the key and the start-up
  has begun, or until it ends without a key
  (`src/server/wallet-in-use.js`). The prompt holds it until it is
  answered, even after a dashboard unlock has taken the key; whatever
  is typed there is then ignored, so pressing Enter ends the wait.
  Reveal Key uses it while it decrypts. So no decrypt finds its wallet
  gone partway.

Every status answer carries the refusal as `clearWalletRefusal`, null
when a Clear would go through, and every tab disables Clear Wallet
meanwhile, the refusal its tooltip.

A wallet import (`POST /api/wallet`) is refused the same way while a
rebalance or compound is under way or a position is starting, and while
a stop, a start-up or another import is under way. Every status answer
carries that refusal as `importWalletRefusal`, and every tab disables
Wallet Setup's Import Wallet buttons meanwhile, the refusal their
tooltip. Once taken, the import holds every rebalance and compound from
its first step until it has halted the old wallet's positions
(`holdMoves`, `src/bot/app-phase.js`), since saving the new wallet takes
a moment in which a check could otherwise begin one. Meanwhile a
Rebalance Now or Compound Now is refused (409), naming the import:
accepted, it would mark a position the import halts, and a halted
position left marked as rebalancing would refuse every later Clear and
import until a restart (`src/bot/manual-moves.js`).

A new wallet makes an older one stale. A decrypt carries the address of the wallet it began with, and one an
import overtook is rejected once its key derivation ends (`revealWallet`,
`src/lib/wallet-manager.js`), never as a wrong password: the unlock and
Reveal Key answer 409 with `walletReplaced` set, which the dashboard
takes quietly, since the import goes on as normal; the launch's key
step stands aside. A page that loaded while the wallet was still locked
shows it unlocked once a status answer naming its wallet says, in
`walletUnlocked`, that the server holds a wallet and its key.

The server then starts each position whose saved status is **running**: the list
Manage adds to and Stop Managing removes from, which a stop of the app
leaves alone. Only the positions of the chain it runs and the wallet it
holds are started; one saved under another wallet or chain waits for
that wallet's or chain's own launch. With no wallet loaded, every
wallet's listed positions on this chain are taken, no owner is checked,
and each wallet keeps its own position in a pool, as a Manage keys it.
Before any starts, it reads every listed position's owner and pool, and
takes off the list each one that cannot be managed: its NFT was sold,
transferred or burned since the last run, it is closed, or another
listed position keeps its pool. A closed one comes off at once, with its
auto-compound off and the retire's Telegram alert sent, as the
drained-position retire leaves one after its wait. While the app runs,
that wait runs from the first check that finds the position drained with
no rebalance under way or asked for, and no retry coming of a rebalance
left mid-way. A later rebalance or retry holds the retire off, its time
still counted. That wait is the owner's time to rescue a rebalance that
stopped between its drain and its mint: by clicking Rebalance Now, or,
while mid-rebalance tries are left, by raising Slippage so the bot
retries the mint. That retry rests on
state the bot keeps only in memory, which a restart clears, so a start
has nothing to wait for.
LP Ranger manages one active position per pool, so each pool keeps the
first listed. One whose owner or pool could not be
read is not started, since nothing then shows its pool free; it stays on
the list for the next launch, as does one that merely fails to start.
The headless bot (`src/bot.js`) starts its listed positions through the
same start-up.

Positions start staggered rather than together. With the default poll
interval and two positions, the second waits 150 seconds. That spreads
both their polling and their scans instead of firing every request at
once. While the start-up runs, the dashboard's badge reads Syncing for
every position and the server refuses a Manage or a wallet import, since
either would start positions alongside the ones still waiting their
turn (`src/bot/app-phase.js`).

A wallet import is a Syncing state too. It stops every position, swaps
the wallet and the key the bot signs with, and ends with a start-up of
the new wallet's saved positions. From its first step until that
start-up has finished, `GET /api/status` reports `importingWallet`, the
badge reads Syncing, and the server refuses a Manage or a second import
(`beginWalletImport`, `src/bot/app-phase.js`). It refuses an unlock too,
and asks again after each of the unlock's two decrypts, the wallet's and
the api keys', since an import can begin during either; the launch's
key step stands aside the same way
(`refusalToTakeKey`). The key step does not come back afterwards. An
import can fail before it takes its own key, its wallet file not
written, about half a second in. That leaves the launch with no key, and
the operator unlocks from the dashboard. No start-up begins but the import's own
(`forImport`): an unlock's, begun during the import, would start the old
wallet's saved positions with the old wallet's key once the new wallet
was in. A Manage already past its
first check when the import begins waits on two things before its loop
starts: the pool check's chain reads, then the shared signer. After each,
it is checked again (`_lateRefusal`, `src/bot/position-lifecycle.js`),
and refused if an import has begun, or if the key it began with is no
longer the one held, as after an import that began and ended while it
waited. So no loop starts signing with the key of a wallet the import has
swapped out, and no such key is left behind for the new wallet's
positions.

Other dashboard tabs are told of the change. A tab still holding the
old wallet can do nothing right for
it, so it reloads. Once a wallet has replaced another, every
`GET /api/status` answer carries `walletJustChanged`, naming the new
wallet, until the next change (`src/server/wallet-change.js`, worked out
from the wallet each answer reports). The server remembers the wallet a
clear removed, so a clear followed by an import of another wallet counts
as a change. It keeps all this in memory, so a restart forgets the
change, and a wallet replaced while the server was stopped is no change
to it: a tab still open on the old wallet then stays on it until it is
reloaded by hand. An import made by generating a wallet counts the same
as one made from a key or a seed phrase. A tab reloads when it holds a
wallet other than the new one
(`src/client/web/js/dashboard-wallet-change.js`):

- only once `importingWallet` is false, so it never meets the new wallet
  before the server holds its key, which would show the unlock dialog;
- at the dashboard's start address, since its own address names the old
  wallet and would open the wallet dialog;
- never while it holds no wallet, so nothing typed into its dialog is
  lost;
- never for its own import. The server takes the new wallet before it
  answers the import, so a status answer naming it can come first; the
  tab making the import ignores it until it has taken in the answer.

The answer keeps the change, rather than sending it once, because a
browser slows the polls of a tab in the background, and such a tab would
miss a single answer. Kept, it reloads no tab twice: a reloaded tab takes
the server's wallet, and a tab opened since holds it already or, opened
at an address naming another wallet, holds none.

A reloaded tab is a page load like any other: it shows the Disclosure
first, and starts once it is accepted.

A tab the browser unloaded to save memory, and loads again as the
operator returns to it, runs no code at the change. It goes on as if it
had stayed open instead: a page the browser reloaded on its own, after
unloading the tab (`pageReloadedByBrowser`,
src/client/web/js/dashboard-idle.js), forgets the wallet its address
names and takes the server's. Any other address takes priority, however
the browser came to it: typed, from a bookmark or a link, or by Back or
Forward. The wallet dialog asks for its
wallet, and once that is imported the server holds it and the other
tabs follow.

Each position then runs the same sequence as a fresh one, with two
differences that account for the speed:

- **The scan does not block.** The first poll runs, the schedule starts,
  and any scanning happens in the background. The dashboard has numbers
  within seconds.
- **P&L history is restored rather than rebuilt**, because it is stored
  against the pool rather than the NFT. Every rebalance mints a new NFT;
  keying on the pool is what lets that history survive them.

The wallet scan is usually skipped too: the browser's request is
answered from the cache, unless one of the wallet's NFTs has moved since
the cache last read the chain, as a rebalance or a compound moves one
([Start from Fresh Installation](#start-from-fresh-installation)).

A scan can still run after a restart, for a reason unrelated to the
restart: new rebalances have happened since the last one, or a previous
scan did not finish. The rebalance-event scan picks up from the last
block it saved, so new rebalances cost only the blocks since then. It
saves only when it completes. An interrupted one starts over, and so
does a lifetime scan's chain read.

---

#### Switching from a Managed Position to a Different Position That Is Unmanaged

A managed position's history belongs to the bot, which keeps it current.
An unmanaged one has nobody working on it, so opening it is the first
time that work has been asked for and the bot starts from nothing.
That is the scan you see, and the Sync badge describes the position in
front of you rather than the install.

What is cached is a **pool's** history, not a position's, so the cost is
per new pool rather than per switch. Each pool is paid for once, which is
why switching feels slow at first and quick later. Managed positions keep
polling throughout, and the result survives a restart.

The page reads an unmanaged position in two requests: its quick details
(`POST /api/position/details`), then its pool's rebalance events and its
figures (`POST /api/position/lifetime`), at whose end the bot marks the
position synced. A position LP Ranger stopped managing keeps its saved
slot, and the status answer gives a stopped slot with no bot state a
terminal sync state (`buildStatusPositions`), so its badge does not stay
on Syncing for good. While the page reads one, the bot marks its bot
state not synced instead (`_markRead`, `src/bot/position-views.js`), from
the first request's start until the read ends: when the second request
ends or fails, or when the first finds the position closed
(`detailsShowClosed`, `src/lib/details-show-closed.js`, the page's own
test for asking no second request). So the badge reads Syncing while the
page reads a stopped position, and its Manage button, which waits for
Synced, becomes clickable when the read ends.

## USD Pricing

Every USD figure is a token amount times a token price. LP Ranger asks
outside price services for the price: a token's price now, and its price
at a past moment, such as the block of a deposit. It asks the services in
an order the operator chooses, and every price lookup in the app and its
tools follows that one order.

The lookups are in [`src/bot/price-fetcher.js`](../src/bot/price-fetcher.js)
and [`src/bot/historical-token-price.js`](../src/bot/historical-token-price.js).
The services, and the order each lookup asks them in, are in two modules:
[`src/bot/price-sources-current.js`](../src/bot/price-sources-current.js)
for a price now, and
[`src/bot/price-sources-historical.js`](../src/bot/price-sources-historical.js)
for a past price.

### The Order of the Price Services

The order is two settings. Each is a list of services, the first asked
first:

| Setting | The services it ranks | As shipped |
| --- | --- | --- |
| `currentOnlyPriceServiceOrder` | Those that give only a token's price now | `dextools`, `dexscreener` |
| `currentAndHistoricalPriceServiceOrder` | Those that give its price now and at a past moment | `coingecko`, `defillama`, `moralis` |

- A lookup of a price now asks the first list's services, then the
  second's.
- A lookup of a past price asks the second list's services alone, since
  the first's cannot answer.

Each list names every service of its group once: the order is the
operator's, the membership is not (`src/lib/price-service-rankings.js`).
The shipped lists are in `bot-config-defaults.json`. An operator chooses
their own in the dashboard, in Settings → Price Services, which saves
them in `bot-config.json` → `global` (`POST /api/config`). The bot
follows a saved list from the next lookup on
(`src/bot/price-order.js`). A list that repeats or omits a service stops
startup, and a save of one is refused (http 400). `GET /api/status`
publishes both lists as the bot applies them, and the dialog builds its
drop-downs from that answer: the page holds no copy of the services or
their order (`src/client/web/js/dashboard-price-services.js`).

Whether a service in a list is asked depends on the token's chain and on
the service's key:

- A service is asked only where it has an id for the token's chain. Each
  service names chains its own way, so a chain's entry in `chains.json`
  holds its id at each (`priceServices`), and `""` where the service does
  not cover the chain.
- DexTools is asked only while a key is stored and switched on, at the
  pace of the key's plan (`src/bot/dextools-prices.js`).
- CoinGecko is asked with no key through GeckoTerminal, its public api
  for the pools of decentralized exchanges. With the operator's api key
  stored and switched on, the same requests go to CoinGecko's own api,
  which allows more of them a minute.
- DefiLlama takes no key. It keeps a coin's price as records taken from
  time to time, minutes to hours apart, and each answer says when its
  record is of. LP Ranger decides from that what the record counts as
  (`src/bot/defillama-prices.js`); the next two sections say how.
- Moralis is asked only while a key is stored and switched on, in the
  dashboard's Price Services dialog (Settings → Price Services).
- A key its service has just refused is left unused for a time, as
  [The Price Services' Api Keys](#the-price-services-api-keys) says.

No other file asks a price service for a price. The checks of an api key
ask a service too, and so does the api-key tool's forwarder, and neither
answer is used as a price. A test reads the source of the app and its
tools and fails the build on a file that names a service's address, a
function that asks one, or a function that gives the order, unless the
test lists that file with its reason
(`test/price-lookups-one-order.test.js`).

### The Price Services' Api Keys

Three price services take an api key. DexTools and Moralis answer only
with one. CoinGecko answers without one, through GeckoTerminal. With one
it allows more requests a minute, and it gives a listed coin's own price
at a past moment (see [Historical Prices](#historical-prices)).

- **Where a key is kept.** Encrypted with the wallet's password in
  `app-config/user-configurable/api-keys.json`
  ([`src/lib/api-key-store.js`](../src/lib/api-key-store.js)), and held
  in memory once opened
  ([`src/lib/api-key-holder.js`](../src/lib/api-key-holder.js)). The
  dashboard's Price Services dialog saves any of the three, and so does
  `npm run api-keys` ([its manual](util/api-keys/user-manual.md)).
  The first set-up runs the same dialog: the wallet's set-up dialog
  opens it from a button on each of its tabs. No wallet exists then, so
  the server has no password to encrypt a key with. The dialog keeps
  what is entered and sends it once the wallet is confirmed, each key
  with the wallet's new password (`flushPendingPriceServices`,
  [`src/client/web/js/dashboard-price-services.js`](../src/client/web/js/dashboard-price-services.js)).
  `POST /api/api-keys` takes a key for any of the three, and refuses one
  for any other service. A save answers once the key is written and
  held: a 500 is a failure to write, and no service is asked about the
  key after the save.
- **A CoinGecko key's type.** CoinGecko gives a free Demo key and the
  keys of its paid plans. It takes each at an address and in a header of
  its own, and refuses a key sent to the other type's address. So the
  type is saved beside the key, in plain text: `coingeckoKeyType`, `demo`
  or `paid`. On a save through the server, CoinGecko is asked about the
  key as a Demo key and then as a paid plan's (`coinGeckoKeyTypeOf`,
  [`src/server/api-key-save.js`](../src/server/api-key-save.js)), each at
  LP Ranger's own address for that type (`askCoinGeckoAbout`,
  [`src/lib/coingecko-key.js`](../src/lib/coingecko-key.js)). A key it
  refuses as each is not saved. A type CoinGecko cannot be asked about
  is passed over for the next, so a paid plan's key is still found
  while CoinGecko's public api does not answer. When no type takes the
  key and one could not be asked about, the save answers 502 and asks
  for another try. Each type's address and pace are `coinGecko.demo` and
  `coinGecko.paid` in `price-services.json`.
- **A DexTools key's plan.** A DexTools key belongs to one of four
  plans: Trial, Standard, Advanced or Pro. Each plan is asked at an
  address of its own, the plan's name a part of it, and a key sent to
  another plan's address is refused. The key file keeps no plan, so
  LP Ranger finds it: it asks each plan's address about the key in turn,
  about a second apart, and the one that takes the key is the key's plan
  (`dexToolsPlanOf`,
  [`src/lib/dextools-key.js`](../src/lib/dextools-key.js)). The plan is
  held in memory with the key and found again after a restart: when the
  keys are opened, or at the first price lookup that needs it. A save
  through the server finds the plan first, and a key every plan's
  address refuses is not saved. When the plan held stops taking the key,
  as after a change of plan, the next check of the key finds the plan
  again.
- **Each key's switch.** `coingeckoEnabled`, `dextoolsEnabled` and
  `moralisEnabled` in `bot-config.json` → `global` say whether a stored
  key is used. A switch that is off means no request with that key.
- **One function opens the saved keys**: `openPriceServiceKeys`
  ([`src/lib/price-service-keys.js`](../src/lib/price-service-keys.js)).
  The server calls it at the wallet's unlock. The headless bot calls it
  when it unlocks the wallet with a password. So both price with the
  same keys. It applies every key's switch before it holds the first
  key, so a key switched off is never used, and it reads a key and its
  type from one read of the file. Each service is then asked about its
  key once (`checkPriceServiceKeys`), and the log names a key its
  service refuses. A headless bot run with `PRIVATE_KEY` has no
  password, so it opens no key and prices with the services that need
  none.
- **The server opens and saves the keys one at a time.** An unlock that
  opens the keys and a `POST /api/api-keys` that saves one each wait
  for the other to finish (`_keysLock`,
  [`src/server/server-routes.js`](../src/server/server-routes.js)).
  Otherwise an opening that read a key's entry before a save replaced
  it would hold the replaced key after the save.
- **A check of a key.** CoinGecko and Moralis are given
  `keyChecks.timeoutSec` to answer a check, 15 seconds as shipped, and
  DexTools `dexTools.requestTimeoutSec`. A key is called refused only
  for an answer that refuses it: http 400, 401 or 403. A service that
  cannot be reached, gives no answer in time, or answers with a failure
  of its own says nothing of the key, and the check throws.
- **No keyed request follows a redirect.** Each is sent with
  `redirect: "error"`: a redirect to another host would carry the key's
  header there.
- **A refused key rests.** A service refuses a key with http 401 or 403
  when it does not take the key, and with 429 when the key has had too
  many requests. CoinGecko also refuses one with http 400 and a code of
  its own for the key (`_codeIsTheKeys`,
  [`src/bot/coingecko-request.js`](../src/bot/coingecko-request.js)).
  The key is then left unused for ten seconds, and for
  twice as long after each further refusal in a row, two minutes at most
  ([`src/bot/price-key-rest.js`](../src/bot/price-key-rest.js)). The ten
  seconds are the first of `backoff.retryDelaysMs` in
  `price-services.json`, and the two minutes are `backoff.maxPenaltyMs`
  (see [Rate Limiting](#rate-limiting)). The
  lookup goes on with the other services meanwhile. The first answer
  that is not a refusal ends the rest. A request CoinGecko refuses the
  key for is sent again without the key at once, to GeckoTerminal, so
  the refusal costs no price.
- **Three refusals from CoinGecko are the request's, not the key's.**
  The key's plan does not include the request, the moment asked about
  is older than the plan's history, or a parameter of the request is
  wrong. Each is answered as "no price here", with no rest and no
  second request (`_refusalIsTheRequests`,
  [`src/bot/coingecko-request.js`](../src/bot/coingecko-request.js)).
- **CoinGecko gives an old moment an incorrect http error code.** Its
  own api and GeckoTerminal answer a moment older than the plan's
  history with http 401 (Unauthorized), which says a valid key is
  missing, and a message that begins "You can only access data from
  the past ". The key is valid. The code is put right to 403
  (Forbidden), the code for a request refused for what it asks
  (RFC 9110), and a log line names the incorrect code and the correct
  one (`_corrected`). The message alone makes the refusal the
  request's.
- **A request DexTools does not answer rests DexTools itself.** DexTools
  requests wait their turn one behind another (see
  [Rate Limiting](#rate-limiting)), so each lookup in line would
  otherwise wait out an unanswered request of its own. A request is
  given `dexTools.requestTimeoutSec` to answer, 30 seconds as shipped.
  After one that fails or gets no answer in that time, DexTools is not
  asked for ten seconds, and for twice as long after each further
  failure in a row, two minutes at most, by the same two settings. A
  request whose turn comes while DexTools or its key rests is not sent
  ([`src/bot/dextools-prices.js`](../src/bot/dextools-prices.js)).
- **The state of each key** is what `GET /api/api-keys/status` answers,
  one word for each service: `none`, `locked`, `disabled`, `valid`,
  `invalid`, `quota`, `unsupported` where the active chain leaves the
  key unused, or `unanswered` when the service could not be asked about
  the key. The dialog shows an unanswered key with no colour and no
  warning, since nothing was learned of it
  ([`src/server/api-key-status.js`](../src/server/api-key-status.js)).

A key is sent in a header, never in a url, and no log line holds one.

### Current Prices

`fetchTokenPriceUsd()` asks each service in that order and returns the
first price above zero, behind an in-memory cache (two minutes as
shipped). In the shipped order:

1. **DexTools**, asked only when a key is stored and switched on. It
   gives a token's price by the token's contract address
   (`dexToolsCurrent`, `src/bot/dextools-prices.js`). Its Trial plan
   allows 100,000 calls a month. Current prices take about 290 calls a
   day for each token while the dashboard is watched, so Trial covers
   about eleven tokens watched around the clock. Past a plan's calls
   DexTools refuses the key, the key rests, and the next service
   answers.
2. **DexScreener**: free, no key needed. It answers a token with every
   pair the token trades in, whichever side of the pair it is on, and a
   pair's price is its base token's. So LP Ranger reads only the pairs
   the token is the base of, and takes the one with the most liquidity
   (`_fetchDexScreener`, `src/bot/price-sources-current.js`). A token
   that is the base of no pair has no price from DexScreener, and it
   drops a token with no LP activity in 24 hours.
3. **CoinGecko**: with no key, through GeckoTerminal, which is free and
   rate-limited to 30 calls/min (see "Rate limiting" below). With the
   operator's key, the same request goes to CoinGecko's own api, at the
   key's pace.
4. **DefiLlama**: free, no key needed. Its price counts as a price now
   only while its record is no older than LP Ranger itself keeps a
   current price: two minutes for a token as shipped (`priceCacheTtlMs`),
   an hour for the dust unit, and four seconds inside a rebalance or
   compound (`moveCacheTtlMs`). An older one is passed over for the next
   service, and a log line says how old it is. Its records of PulseChain
   coins are minutes to hours old, and those of the gold tokens on
   Ethereum under a minute, so as shipped it serves the dust unit and
   seldom a PulseChain token.
5. **Moralis**, asked only when a key is stored and its switch is on in
   the dashboard's Price Services dialog. **The API key is free** (sign
   up at <https://moralis.com/>); paste it into that dialog and
   it's encrypted at rest in `app-config/user-configurable/api-keys.json`. Most reliable for
   meme tokens that the free aggregators drop.

   **Free-tier quota caveat:** the free plan has a daily compute quota.
   Very large position sets, repeated cache clears (`npm run clean`,
   `dev-clean`, or manually deleting `app-data/scan-cache/`), or several fresh wallet
   scans in a row can spend it in one session. Once it is spent, Moralis
   refuses the key until the quota resets, and prices come from the
   other services, which cover meme tokens less completely. Waiting or a
   paid plan are the only ways back to Moralis.

   Quota-exhaustion errors are parsed separately from invalid-key errors,
   so the dot beside the dashboard's Price Services menu item is
   **orange** while a key in use is out of calls, and **deep red** for a
   key its service refuses. One dot covers the three keys: red comes
   before orange and orange before green, and the dot's title says each
   key's state.

### Historical Prices

A historical lookup resolves a token's USD price at a past moment: the
block of a mint, a deposit or a compound. This is how the HODL baseline,
P&L epoch reconstruction, and closed-position history are populated. A
pool's two tokens are priced through `fetchHistoricalPriceGecko()`,
which asks every service that gives a past price, whatever its name
says. One token with no pool in hand, such as the native token gas is
paid in, is priced through `fetchHistoricalTokenPriceUsd()`.

LP Ranger knows the moment of the transaction, so it wants the price at
that minute, and takes a coarser one only when no service has it. A
lookup goes in four steps. Within a step it asks the services in the
operator's order, and stops at the first price above zero:

1. **The price at the minute.** CoinGecko gives the close of the pool's
   minute candle, which is the pool's last trade at or before the
   moment. DefiLlama gives the price record it holds nearest the moment,
   when that record is within a minute of it. Moralis gives the price at
   the block, when the caller has the block.
2. **An estimate near the moment**, only when no service has the first.
   CoinGecko gives the close of the pool's hour candle. Then, with a
   key, it gives the hourly price it keeps of a coin it lists, when one
   is within half an hour of the moment. DefiLlama gives the same
   record, when it is within six hours of the moment.
3. **The day's closing price**, only when no service has an estimate:
   the close of the pool's day candle.
4. **The last-known price**, only when no service has a price of the
   moment's day: the close of the pool's newest day candle before the
   moment, of the last day it traded. A pool's price moves only with a
   trade, so its last trade before the moment set the price it still
   held then, valued in dollars as of that day. A figure needs a price,
   as a Rebalance entry's in the Activity Log does, and this is the last
   one known. The day candle is asked for once per lookup, and the third
   step and this one read the same answer (`dayCandle`,
   [`src/bot/price-sources-historical.js`](../src/bot/price-sources-historical.js)).
   A pool that never traded before the moment gives no price; a
   position's first deposit then has Edit Initial Deposit.

A pool's candles are the same from GeckoTerminal, asked with no key, and
from CoinGecko's own api, asked with one.

An example, with a Moralis key stored and the shipped order. A deposit
made in a minute the pool traded in is priced from the pool's minute
candle, and no other service is asked. A deposit made before the pool's
first trade of that day has no minute candle of the day. DefiLlama's
nearest record is 13 minutes from the deposit, so it is no price at the
minute, and Moralis prices the deposit at its block. With no Moralis
key, the pool's hour candle prices it, or where the pool has none,
DefiLlama's record of 13 minutes away.

DefiLlama is asked once for a lookup: one request names every token it
is to price, and its answer serves both of its steps. The minute and
the six hours are `defiLlama.atTheMinuteSec` and
`defiLlama.estimateWithinSec` in `price-services.json`. Its record is
usually within minutes of the moment and its price within about half a
percent of GeckoTerminal's minute candle. Its history reaches back to
2023 for the main PulseChain coins, well past GeckoTerminal's 180 days,
and it prices most PulseChain coins.

CoinGecko keeps a price of its own for each coin it lists, worked out
across the coin's markets, one figure each hour. It gives that price by
the coin's contract address (`listedCoinPriceNear`,
[`src/bot/coingecko-listed-history.js`](../src/bot/coingecko-listed-history.js)).
It reaches further back than a pool's candles: two years on the Basic
plan, where the candles reach six months. LP Ranger asks for it only
with a CoinGecko key, since without one CoinGecko refuses after about
six such requests a minute. It asks only for a chain CoinGecko has a
platform id for (`priceServices.coinGeckoPlatform`). It takes the hourly
price nearest the moment, when that is no farther from the moment than
`coinGecko.listedPriceWithinSec` in `price-services.json` allows, half
an hour as shipped. An hourly price half an hour from the moment can be
a few percent from the pool's minute candle. A coin CoinGecko does not
list has no price here; most PulseChain coins are listed.

Each token of a pair takes the first price found for it, and a token
that has its price is not asked about again. A token no service prices
comes back 0, and each caller decides what that means.

Reading a pool's candles takes more than one request, because
GeckoTerminal's OHLCV endpoint requires a **pool address** and a
**pool-side token identifier** (`base` or `quote`), which don't always
match the Uniswap v3 `token0`/`token1` ordering:

- **Pool orientation cache** — on first lookup per pool, a one-shot GET to
  the GeckoTerminal pool-info endpoint records whether the pool's `base`
  side is `token0` (`normal`) or `token1` (`flipped`). Persisted to
  `app-data/scan-cache/gecko-pool-cache.json`. Without this cache, orientation mismatches
  would produce price ratios that are inverted by orders of magnitude.
- **Block-time cache** — block number → Unix timestamp lookups are cached
  in `app-data/scan-cache/block-time-cache.json` so historical API calls use the correct
  timestamps without re-querying the RPC for every position.
- **The finest candle of the moment's day** — GeckoTerminal keeps a
  pool's price as candles of a minute, an hour and a day, each listed
  under the Unix second it starts at. Asked for one candle with
  `before_timestamp` set to a moment, it answers with the newest candle
  that starts at or before that second. Each size is asked as of the
  block's own time (`readCandleAt`, `src/bot/gecko-candles.js`), the
  minute's candle at the first step, the hour's at the second and the
  day's at the third, and at those steps a candle is used only when it
  starts on the block's UTC day (`closeOfMomentsDay`):
  - The minute's candle is the pool's last trade before the block, so a
    pool that had traded that day answers in one request.
  - Where the pool had not yet traded that day, as at a mint made before
    its first swap, the minute's candle is an earlier day's and is not
    used. The hour's candle, and then the day's, also hold the trades
    that came after the block, so their closes are estimates.
  - A pool with no trade on that UTC day is priced at the fourth step
    from the day candle the third step read, an earlier day's: the
    last-known price (`lastKnownClose`). A pool with no trade before the
    block gives no price.
  - A size GeckoTerminal still refuses after the retries, answers with
    an error status, or that fails on the way is passed over like one
    that holds no candle, and the lookup goes on. A coarser price of the
    block's own day is taken before none at all, because with none a
    deposit is valued at today's price (`_currentPriceFallback`,
    `src/bot/bot-deposit.js`).

  All three sizes reach back the same 180 days on GeckoTerminal. With a
  key they reach as far as the key's plan does: six months on a Demo
  key and on the Basic plan.

Historical USD values (token prices, exit/entry amounts) are recorded in
`rebalance_log.json` at rebalance time so subsequent P&L lookups don't need
to re-query historical price APIs for events that have already occurred.

### Rate Limiting

The free GeckoTerminal API allows 30 calls/min. A centralized sliding-window
rate limiter (`geckoRateLimit()` in
[`src/bot/gecko-rate-limit.js`](../src/bot/gecko-rate-limit.js)) is applied to
**every** GeckoTerminal call, in the one function that sends them
(`coinGeckoPoolsRequest`,
[`src/bot/coingecko-request.js`](../src/bot/coingecko-request.js)), which
`gecko-candles.js`, `price-sources-current.js` and `gecko-pool-cache.js`
all call. So all callers (HODL baseline, epoch reconstruction,
position history, pool-orientation bootstraps) draw from a single budget:
`geckoTerminal.callsPerMinute` in `price-services.json`, 20 as shipped,
kept under GeckoTerminal's 30.
If the window is full the caller automatically waits until a slot opens:
until the oldest call in the window is a minute old, and
`rateWindow.slackMs` longer, 200 ms as shipped.

A price service refuses with http 429 when it has had enough. A request
that is retried then waits each of `backoff.retryDelaysMs` in turn, 10,
30 and 60 seconds as shipped, and is given up after the last. Every
other call to that service waits too, for a time that doubles with each
refusal in a row, up to `backoff.maxPenaltyMs`, two minutes as shipped
([`src/bot/price-source-backoff.js`](../src/bot/price-source-backoff.js)).
A refused api key, and DexTools after a request it does not answer, rest
by the same figures. None of them is written in code.

A request made with a CoinGecko key is counted against the key at
CoinGecko, not against GeckoTerminal's public budget. So those requests
have a window of their own (`coinGeckoKeyRateLimit()`), held to the pace
of the key's type in `price-services.json`:
`coinGecko.demo.callsPerMinute`, 80 as shipped, under a Demo key's 100;
or `coinGecko.paid.callsPerMinute`, 240 as shipped, under the Basic
plan's 300. An operator on a larger plan raises the paid figure in
their own copy of that file, in `app-config/user-configurable/`.

DexTools allows each plan so many requests a second and so many at one
time, so every request to it is sent in a turn (`inDexToolsTurn()` in
[`src/lib/dextools-key.js`](../src/lib/dextools-key.js)), a price's and
a key check's alike. No more turns are under way at once than the plan
allows, and each starts no sooner after the one before than the plan's
pace allows. The figures are `dexTools.plans` in `price-services.json`,
the pace set under each plan's own limit:

| Plan | DexTools allows | LP Ranger keeps to |
| --- | --- | --- |
| Trial | 1 a second, 1 at once | 0.9 a second, 1 at once |
| Standard | 2 a second, 2 at once | 1.8 a second, 2 at once |
| Advanced | 5 a second, 5 at once | 4.5 a second, 5 at once |
| Pro | 15 a second, 10 at once | 13.5 a second, 10 at once |

So with a Trial key a burst of lookups is answered one a second, each
waiting its turn. A turn ends only when its caller has read the answer,
so a refusal one request meets is known before the next in line is sent.
While a key's plan is not yet found, the slowest plan's figures are kept
to.

### In-Memory Cache

Current-price results are cached with a configurable TTL (default 120 s,
see `priceCacheTtlMs` below), keyed by the canonical `chain-token`
(`cacheKey` in `src/lib/cache-store.js`). Historical prices have their own
disk-backed cache in `app-data/scan-cache/historical-price-cache.json`, with no TTL since
a past price never changes. It is keyed by chain, token, and the block
(`@<block>`) or, for a caller without one, the UTC day
(`src/bot/price-cache.js`), so it survives restarts and serves every pool
that holds the token.

Each write of that cache, and of GeckoTerminal's pool cache
(`src/bot/gecko-pool-cache.js`), reads the file as it is at that moment. It
lays all of the process's entries over it, and replaces the file whole
(`src/lib/shared-json-file.js`). The text goes into a folder `fs.mkdtempSync`
makes beside the file, with a name no other process gets, and is then
renamed over the old file. So a write keeps every entry the file held
when it read it, which lets LP Ranger and a tool under `util/` that
prices through its library write the same cache at once. The
bookkeeping report keeps copies of its own, which one run at a time
writes, under a lock. A process stopped part way through a write leaves
the file as it was. An entry another process writes after that read and
before this write's rename is dropped from the file. It stays in that
process's memory, and its next write puts it back, so only a run's last
new entries can be lost; a later run fetches them again. The folder is
beside the file, not in the system's temporary folder, because a rename
cannot cross from one mounted filesystem to another.

---

## Idle-Driven Price-Lookup Pause

To stay under price-source quotas, `fetchTokenPriceUsd` and
`fetchDustUnitPriceUsd` are gated at the public API of
`src/bot/price-fetcher.js` whenever nobody needs them. `fetchHistoricalPriceGecko`
is never gated.

**Pause sources** (each but the move scope can pause on its own):

- **Server idle** — every `/api/*` request except `/health` resets the
  countdown; after 15 min without one the server pauses itself.
- **Browser idle** — `src/client/web/js/dashboard-idle.js` posts pause after 15 min
  of no input; the next activity (focus, a click, mouse movement, the
  wheel, a key, a touch or a pointer press) posts unpause through a
  handler throttled to once per 500 ms.
- **Move scope** — the exception to the pause, not a source of it. Every
  auto- and manual-triggered rebalance and compound first drops the
  cached prices of its position's two coins (`invalidatePriceCacheFor`),
  then runs inside `withFreshPricesAllowed(...)`. Inside it the pause
  flag is ignored, and a cached price is used only while it is younger
  than `moveCacheTtlMs` rather than `priceCacheTtlMs`; the prior state
  comes back on exit, success or thrown.
- **Headless `src/bot.js`** — starts paused by default; opt out with
  `--start-with-price-lookups-unpaused`.

`/api/*` traffic resets the server idle countdown but does NOT auto-unpause;
this prevents the 3-second `/api/status` polling loop from fighting the
browser-issued pause.

**Configuration** (in `app-config/user-configurable/bot-config.json` `global` section):

| Key | Default | Notes |
| --- | --- | --- |
| `priceCacheTtlMs` | `120000` | Current-price in-memory cache TTL (ms). |
| `dustUnitPriceCacheMultiplier` | `30` | Dust-unit-price TTL = `priceCacheTtlMs × multiplier`; runtime asserts integer multiple. |

**Two endpoints** (idempotent, no body required):

- `POST /api/pause-price-lookups` → `{ ok: true, paused: true }`
- `POST /api/unpause-price-lookups` → `{ ok: true, paused: false }`

**Operator quick-check.** Manually pause for diagnostics:

```bash
curl -X POST http://127.0.0.1:5555/api/pause-price-lookups \
     -H "x-csrf-token: $(curl -s http://127.0.0.1:5555/api/csrf-token | jq -r .token)"
```

When paused with an empty cache, `fetchTokenPriceUsd` returns `0` rather
than blocking, which the P&L snapshot tolerates. The gas-too-high gate
never sees a paused price: it runs inside the move scope, since a `0` or
a stale price would let an uneconomic rebalance pass it
(`_decideRebalance`, `src/bot/bot-cycle.js`).

---

## Idle-Suppressed Polling Sounds

The dashboard's master **Sounds** toggle (Settings popover) plays a jingle
on every detected rebalance / compound success, driven by the 3-second
status poll. While the user is logged out of the desktop or otherwise
idle, those events still accrue on the server side and surface on the
next poll after activity returns — without a gate, returning to a long-
untouched tab triggers a backlog of jingles in quick succession (observed
during burn-in).

`src/client/web/js/dashboard-sounds.js` `playSound()` reads `isBrowserPaused()` from
`src/client/web/js/dashboard-idle.js` and skips playback while the browser-side
idle flag is `true`. `playSoundAlways()` (About Easter Egg, LP/Ranger
title tune) is intentionally unaffected — those fire on explicit user
clicks, and any click is itself an activity event that flips
`_browserHasPaused` to `false` synchronously before the click handler
runs.

The browser idle flag is independent of the move-scope bypass
(`withFreshPricesAllowed`). That bypass lives entirely in the bot, in
`src/bot/price-fetcher-gate.js`, and never touches the browser, so an auto-
rebalance or compound that runs while the user is away leaves the
browser still paused and the gate suppresses the corresponding sound
until the user returns.

`isBrowserPaused` alone does not catch system-suspend or tab-discard:
when JS execution freezes the 3 s polling stops, the seen-maps stay
stale, and on wake the next poll fires sounds for every event the bot
recorded during sleep. `src/client/web/js/dashboard-idle.js` `_uiLastWokeUpAtMS`
advances inside `_onActivity` when an activity event (`focus` arriving
first) lands after a gap exceeding `PAUSE_AFTER_NO_INPUT_MS` (15 min);
the exported `isStaleForUiPurposes(eventMs)` consulted by
`checkRebalanceSound` and `checkCompoundSound` then filters any event
whose server timestamp predates that wake moment.

---

## Impermanent Loss Guard

A ceiling on how much impermanent loss a position may carry before the
bot stops rebalancing it, since a rebalance locks that loss in. Before
every **automatic** rebalance the guard compares the hypothetical
post-rebalance position against holding the coins the NFT currently
held was minted with, and those put into it since, valued at today's
prices, and rejects the
rebalance when the projection falls more than `impermanentLossGuardPct`
below holding. That comparison is the Current panel's IL/G for the NFT,
and the guard reads it rather than working it out again. Holding is
valued at today's prices, not at the minted coins' value on the mint
day, because a move both coins' dollar prices share is not impermanent
loss and a rebalance does not lock it in. Measured against the mint day,
the guard would block a position whose coins had both fallen though its
impermanent loss was small, and let a deep loss through inside a rise
both coins shared.

**Read-only by construction.** Both inputs come from the poll cycle's
figures — `snap.totalIL` and the minted coins and prices it was measured
with, `snap.ilInputs`, both from `_computeIL` (`src/bot/bot-pnl-il.js`)
inside `updatePnlAndStats` — so evaluating the guard sends no
transaction. Holding is `hodlValueUsd` (`src/bot/il-calculator.js`), the
same expression IL/G uses; the projection is holding plus `totalIL`. The
gate runs among the rebalance gates (`gatesFromGuard`,
`src/bot/bot-cycle-gates.js`), which return before `executeRebalance` is
called, so there is no path from a rejection to `decreaseLiquidity` or
`collect`. A rejected position is left exactly as it was found.
`test/il-guard-gate.test.js` drives the gate with a `deps` whose provider and
signer throw on any property access, so a future chain read here fails
the suite rather than shipping.

**Fresh prices.** While price lookups are paused (the dashboard idle or
closed, and under `npm run bot` unless it was started with
`--start-with-price-lookups-unpaused`), the poll's figures carry the
last prices fetched, of any age, and a rebalance is due because the
price has moved, so an old price makes the loss look smaller. Once every
gate before the guard has passed and the guard will measure, the figures
are worked out again with fresh prices (`snapForGuard`,
`src/bot/bot-cycle-gates.js`): one more price lookup per rebalance the bot is
about to make.

**An even comparison.** The guard compares the position as it was
minted against the same position rebalanced, and residual coins added
in would make the comparison uneven. So it counts no coin in the
wallet: neither a rebalance's
leftovers nor a deposit waiting there is on either side, and the guard
reads no LP Position Accounting Ledger. Coins put into the NFT after
its mint are in its LP value, so they count on the holding side too: the
wallet's coins a compound's deposit took in beyond its fees, from the
compound's record (`walletCoinsPutIn`, `src/bot/compounded-coins.js`).
Measured on the wallet's coins instead, a deposit left out of holding
would hide a loss of its own size, and one counted on both sides would
still shrink the loss as a share of holding.

**Slippage is excluded.** A rebalance moves the same dollars from one
tick range to another, so the projection is the position's present worth:
its LP value. The fees this NFT has compounded come off it, as they do
in IL/G: compounding raises the liquidity while holding stays at the
minted coins, so counting them would let earnings hide a loss.

**Two consequences.** First, the bot cannot clear a rejection itself.
The minted coins are reset by `updateHodlBaseline` only when a rebalance
mints a new NFT, and a rejected position cannot rebalance, so it cannot
mint. The block lifts at a retry check (below) that finds the position's
value back above the floor, or above a floor the operator has lowered by
raising the Guard's percentage. Second, it bites while the position is
idle: the guard only comes up when a rebalance was due, which usually
means the position is out of range and earning nothing.

**Skipped for manual rebalances.** Like every other gate in
`_checkRebalanceGates`, a user-forced **Rebalance Now** bypasses it — and
that path already shows its own impermanent-loss confirmation.

**Skipped for an empty position.** A rebalance whose mint fails after the
drain leaves the NFT empty and the coins in the wallet, and the bot
retries the mint as an automatic rebalance (`rebalanceFailedMidway`,
`src/bot/bot-loop.js`). The guard stands aside while the position holds no
liquidity (`isThisPositionDrained`, `src/bot/position-drained.js`),
before its backoff, so a wait left by an earlier
rejection holds no mint either. The rebalance passed the guard before it
drained, and the drain locked the loss in. Measured, the guard would read
the empty position as worth nothing, since it counts no coin in the
wallet, and turn the mint down with a 100% loss, leaving the coins idle;
with this NFT's compounded fees the projection came out below zero, which
it treated as no figure, so the outcome hung on whether the NFT had
compounded. `ilGuardWillMeasure` answers the same, so the poll takes no
fresh prices for it.

**Fails open.** A guard percentage outside its bounds, a projection that
cannot be computed, or minted coins the mint scan has not read yet all
allow the rebalance and log why. Freezing the bot because a figure has
not finished loading would do more harm than the case being guarded
against.

**Retry backoff.** After a rejection the position is left alone rather
than re-decided every poll: 4 h, then doubling on each consecutive
rejection — 8 h, 16 h, 32 h — held at one week, as shipped
(`ilGuardRetry`). While a wait runs the guard is not evaluated at all,
except that saving a position's Guard percentage lifts that position's
wait (`clearIlGuardWait`, called by `POST /api/config`), so the next poll
decides on the new value, the way a Slippage save frees a slippage
pause. The ladder resets the moment the guard lets a rebalance through,
and on such a save. Any rebalance that succeeds, a Rebalance Now
included, ends the block, wait and alert both (`endIlGuardBlock`): the
new NFT is measured against its own minted coins. The `ilGuardRejected` Telegram
alert rides the same timestamp, so a position blocked for a long stretch
reports on a widening interval instead of every `CHECK_INTERVAL_SEC`. The
backoff state (`_ilGuardRejectedAt`, `_ilGuardRejectCount`) is transient
per-position bot state, so a restart re-evaluates immediately.

**A rejection is not a rebalance.** `throttle.recordRebalance()` and
`_recordPoolRebalance()` both live in `_handleRebalanceSuccess`, reached
only after `executeRebalance` returns, so a rejected rebalance never
counts toward Max Rebalances / Day and never advances doubling mode.

**A rejection is not a recovery either.** An ILG rejection reports the
same result shape as a quiet poll while meaning the opposite, so the
recovery test must not read it as one. See
[Poll-Result Recovery Signal](#poll-result-recovery-signal).

**Reported on screen as well as by Telegram.** A rejection would
otherwise be invisible: the position sits out of range, nothing happens,
and no reason is given. `_publishBlocked` emits `ilGuardBlocked` on the
FALSE→TRUE transition and nulls it when the guard next lets the position
through, so the common path adds no per-poll churn to `/api/status`.
What travels is the composed message, not the raw figures —
`_ilGuardMessage` writes the wording once and both channels use it, the
Telegram alert with a manual link appended and
`_showIlGuardModal` rendering each blank-line block as a paragraph via
`textContent`. Two hand-kept copies of those sentences drifted the
moment either was copy-edited.

**Config.** `impermanentLossGuardPct` (default 15) is a `POSITION_KEYS`
entry: per position, settable in Bot Configuration → Execution, and shown
as a badge in Auto-Rebalance Settings. The default is deliberately tight,
because the two sides are not alike. Rebalancing crystallizes the loss:
the position is re-minted around the current price, so a paper loss a
recovery would have undone becomes permanent. Declining forgoes only fees
the position is largely not earning, since the guard is consulted only
when a rebalance was due. Fees are also the only thing that earns such a
loss back, and a low-volume pool may not produce them faster than the
position is held. Its range is in `setting-bounds.json`: the server
refuses a save outside it, putting the field back to the value last
accepted; the shipped file is held to it; and `evaluateIlGuard` applies
no guard to a figure outside it.

The shipped default layers env-over-JSON like every tunable around it
(see the `src/lib/config.js` header): shipped default, operator override,
then `IMPERMANENT_LOSS_GUARD_PCT` on top. That layer is what makes the
setting reachable on a headless install, where there is no Bot
Configuration panel to press Save in. `src/bot/il-guard.js` reads the same
`config.IMPERMANENT_LOSS_GUARD_PCT` export for its own fallback, so the
badge and the enforced threshold resolve through one expression.

The Bot Configuration input is not a third resolution path, despite prefilling
from `/api/bot-config-defaults`: `buildStatusPositions` spreads
`posDefaults` into every position payload, so the first `/api/status`
poll overwrites the box with the same `config.*` figure the badge and the
bot use. The endpoint value only paints the field in the moment before
position data arrives. Retry pacing is the bot's own
`ilGuardRetry` group (`baseMs`, `maxMs`), operator-tunable through the
layered defaults file only, like `residualCleanup`.

Note that `readConfigValue` returns `undefined` for a key never saved and
does **not** consult the layered defaults file — `src/bot/il-guard.js` applies
the shipped default itself, the way `bot-cycle-opts.js` does for slippage
and approval multiple. Without that the guard would be inert on every
position until the user pressed Save.

## Poll-Result Recovery Signal

When a rebalance fails, the position enters a degraded state: the error
is recorded and the dashboard shows the position as stuck. Nothing about
that state expires on its own. Something has to notice when the position
is healthy again, clear it, and tell the operator.

This section is how the app decides that a poll means **recovered**. The
decision is one predicate, and both ways of getting it wrong cost
something real:

- **Missing a recovery** leaves a working position flagged as broken,
  with its error still on screen.
- **Declaring one falsely** discards the error explaining why the
  position is stuck, and announces a still-blocked position as
  recovered.

### What recovery does

`_handleRecovery` in [`src/bot/bot-loop.js`](../src/bot/bot-loop.js) restores
normal operation in one step:

| Cleared or restored | Effect |
| ------------------- | ------ |
| `rebalanceError`, `rebalancePaused`, `rebalanceFailedMidway` | The dashboard stops showing the position as stuck |
| `firstFailureAt`, `midwayRetryCount` | The failure streak is forgotten, so the next failure starts a fresh one |
| `oorRecoveredMin` | Set to the minutes spent failing, which raises the **Position Recovered** modal; cleared once the dashboard has had time to see it, its poll interval times `pollsBeforeAssumedSeen` (`src/bot/dashboard-has-polled.js`): 7.5 seconds as shipped |

### When it can fire

Only when `firstFailureAt` is set — a position that was never failing
has nothing to recover from.

A `pollError` result is deliberately excluded. A pool-state RPC hiccup is
not a failed rebalance attempt, so counting it as one would fire a
spurious modal on the next healthy poll. That is most visible on
full-range positions, which can never actually go out of range and so
would otherwise announce a recovery they never needed.

### How it decides: assert the positive signal

`isRecoveryResult` tests for the thing that means recovery, rather than
enumerating the things that would block one:

```js
result.inRange === true &&
!botState.rebalanceFailedMidway &&
!botState.rebalancePaused
```

The alternative — "no rebalance, no error, no deferral" — looks
equivalent and is not. A poll can decline to rebalance for at least eight
distinct reasons, and most return a shape that names no reason at all:

| Result shape | Returned by |
| --- | --- |
| `{rebalanced: false}` | throttle, pool daily cap, dry run, aborted-and-drained short-circuit, drain timer |
| `{…, withinThreshold: true}` | out of range but inside the OOR threshold |
| `{…, priceVolatile: true}` | a rebalance the price outran, held for the owner |
| `{…, scanRunning: true}` | scan in progress |

A negative test reads every row above as a recovery. It would also need a
new clause each time a gate is added, and the failure mode of forgetting
one is silent.

### Why `inRange` can be trusted

`inRange` is set by `_checkRangeAndThreshold`
([`src/bot/bot-cycle.js`](../src/bot/bot-cycle.js)), which runs **before** every
execution gate. No blocked result can carry it, so asserting it needs no
clause per gate — the gates all run downstream.

The two `botState` clauses cover what `inRange` alone cannot: a position
back in range but still mid-recovery or swap-aborted. The second also
stops a paused-and-aborted position from clearing its own pause flag and
skipping its scheduled retire.

### One accepted cost

When a residual-cleanup rebalance sets `forceRebalance`, an in-range
position skips the `inRange` return for that poll, so a pending recovery
fires one cycle later.

### Where it is tested

`isRecoveryResult` is exported and driven directly by
`test/il-guard-gate.test.js`, one case per distinct result shape —
extracted from the `startBotLoop` closure for the same reason
`createBotPollScheduler` was.

---

## Balanced-Band Telegram Notification

Optional Telegram alert that fires when a managed position drifts into
the **USD-balanced band**: within 2.5 percentage points of an even split
as shipped (`token0_value / total ∈ [0.475, 0.525]`). A cue to rebalance
by hand where a 50/50 split is preferred. Edge-triggered: one alert per
FALSE→TRUE crossing, then a quiet period (30 minutes as shipped), so a
position wavering across the edge cannot spam the channel.

**Enable it.** Settings → Telegram → check **Position Balanced (±2.5% of
50/50)**; the label quotes the band in force. Default OFF. The checkbox
shows a warning and the computed price-fetch cadence.

**Cost.** When enabled, the notifier bypasses the
[Idle-Driven Price-Lookup Pause](#idle-driven-price-lookup-pause) so it
can detect band crossings even with the dashboard closed. This consumes
price-source quota continuously — operators using paid APIs (e.g.
Moralis) should ensure their plan tolerates the load.

**Configuration** (in `app-config/user-configurable/bot-config.json` `global` section,
falling back to `bot-config-defaults.json`):

| Key | Default | Notes |
| --- | --- | --- |
| `pricePauseExceptionPollWindowMultiple` | `10` | Multiplier on `CHECK_INTERVAL_SEC`. Effective fetch cadence = `CHECK_INTERVAL_SEC × multiplier` seconds. Default 10 → 50 min at the default 300 s poll. Higher = lighter load, slower band detection. Positive integer ≥ 1. |

The band and the quiet period are in `bot-config-defaults.json`, and an
override of either takes effect on restart:

| Key | Default | Notes |
| --- | --- | --- |
| `positionBalancedBandPct` | `2.5` | Percentage points either side of 50/50 that count as balanced. 0.1 to 25. The alert's header and the checkbox label quote it. |
| `positionBalancedCooldownMs` | `1800000` | Least time between two alerts for one position: 30 minutes. One minute to a day. |

**Notification payload.** The header lists the blockchain
(`CHAIN.displayName`), the LP provider's name (e.g. `"9mm v3"`), the two
token symbols (up to 22 characters each, the second line indented four
spaces) and the fee tier. The provider's name comes from
`app-config/app-defaults-for-user-configurable/lp-providers.json`, keyed
by the configured pool factory and position manager, the same map the
dashboard's NFT panel reads through `GET /api/lp-providers`. Range,
ticks, price and the ratio split are left out: the alert is about value
balance, not the range. The body shows each token's holding, by name,
with its USD value, the total, and, once the P&L snapshot exists,
unclaimed fees and lifetime P&L.

---

## Dust Threshold

Every "is this amount small enough to ignore?" decision in the rebalancer
routes through one utility: [`src/bot/dust.js`](../src/bot/dust.js). Callers never
hardcode a literal USD number — they `await isDust(usdAmount)` (or read
`getDustThresholdUsd()` for the live value). The primary consumer today is
the post-rebalance corrective-swap loop in
[`src/bot/rebalancer-correct.js`](../src/bot/rebalancer-correct.js), which stops
iterating once the remaining imbalance drops below threshold.

### Pegged to a Reference Asset, Not to USD

The threshold is denominated in abstract **units** of an inflation-resistant
reference asset (currently one troy ounce of gold, via PAXG with XAUT as a
fallback), not in USD directly:

```text
thresholdUsd = thresholdUnits × usdPerUnit(referenceAsset)
```

A USD-pegged guard would silently loosen as fiat inflates — a `$1` floor set
today would eventually stop catching real dust as token prices rose with
inflation, causing dust-loop bugs on volatile pools. Pegging to gold keeps
the threshold's *purchasing power* roughly constant instead, without any
manual re-tuning.

Default: `thresholdUnits = 1/4800 ≈ $0.70` at a gold price near $3,400/oz.
The shipped value lives in
[`app-config/app-defaults-for-user-configurable/dust-threshold.json`](../app-config/app-defaults-for-user-configurable/dust-threshold.json)
so operators can tune it without editing code. **To customize:**
copy that file to `app-config/user-configurable/dust-threshold.json`
and edit the copy. The same JSON lists the price-source tokens — to
switch reference assets (silver, a basket, etc.), swap the tokens in
the copy and pick a `thresholdUnits` consistent with the new asset's
price scale. Do NOT edit the file in
`app-defaults-for-user-configurable/` — tarball upgrades overwrite it.

### Live USD/unit Resolution

`fetchDustUnitPriceUsd()` in
[`src/bot/price-fetcher.js`](../src/bot/price-fetcher.js) walks the
`priceSourceTokens` list in order. Each token's price is asked as any
token's is: of the price services in the operator's order (see
[The Order of the Price Services](#the-order-of-the-price-services)), by
the ids the token's entry gives for its own chain (`priceServices`),
which need not be the chain LP Ranger runs on. The first price above
zero wins. Results are cached with a
dedicated TTL (`getDustUnitPriceCacheTtlMs`, `src/bot/price-fetcher-gate.js`)
so repeated `isDust()` calls during a single rebalance don't hammer the
price APIs.

### Fallbacks (Fail Loud, Fail Safe)

The guard is designed to never silently disable itself:

- A missing or malformed shipped `dust-threshold.json` stops the app as
  it loads: `dust.js` reads the file at module init, and the loader
  throws on an install error rather than guessing a threshold.
- So does a `thresholdUnits` or `fallbackThresholdUsd` that is not a
  number above 0, in the shipped file or the operator's copy: the
  message names the setting. A threshold that is text, zero or less
  would let no amount compare below it, so the guard would call nothing
  dust. The rule is the one the shipped-values test holds the file to
  (`src/lib/value-kinds.js`).
- If every price source returns zero, `getDustThresholdUsd()` falls back
  to the file's `fallbackThresholdUsd` ($1.00 as shipped) — a fixed floor
  rather than an open gate — and flags `usedFallback: true` so callers
  can log the condition.

Both prefer a closed door over an open one: with no network,
`isDust($0.50)` still returns `true`.

---

## Lifetime History Lookback

"Lifetime" P&L figures — total fees earned, every rebalance event, every
compound, cumulative impermanent loss/gain — are computed from the on-chain
history of the wallet's position NFTs. The question of **how far back to
scan** is answered by three layered bounds, resolved in order by
[`src/bot/event-scanner.js`](../src/bot/event-scanner.js):

1. **The lookback** (the outer bound)

   `historyLookbackYears` in `bot-config-defaults.json` (5 as shipped),
   turned into blocks at the active chain's `blockTimeSec` in
   `chains.json` by [`src/bot/history-lookback.js`](../src/bot/history-lookback.js):

   ```text
   BLOCKS_PER_YEAR = round((365.25 * 24 * 3600) / blockTimeSec)  (3,155,760 at 10 s)
   baseFrom        = max(0, currentBlock - years * BLOCKS_PER_YEAR)
   ```

   That is the oldest block a history scan touches. Every scan that walks
   back from the chain head asks the same module, so the rebalance scan
   and the closed-position reads agree on where a pool's history starts.
   History older than the lookback is not read; raise
   `historyLookbackYears` for a longer window.

2. **Pool-creation block** (tightens the window for young pools)

   Most pools are nowhere near five years old, so querying every chunk
   back to `baseFrom` would waste thousands of RPC calls on empty ranges.
   Before the chunk loop starts, `resolveFromBlock()` resolves the block
   the pool was deployed in, and that becomes the effective `fromBlock`:

   ```text
   effectiveFrom = max(baseFrom, poolCreationBlock)
   ```

   For a pool created six months ago, this collapses a 15.8 M-block scan
   down to ~1.6 M blocks — roughly a 10× speedup on a fresh install.

   **`findPoolCreationBlock()` binary-searches `eth_getCode`.** Contract
   code is account state, and state is addressable per block, so "does
   this pool exist at block N" is a single call and the lowest block
   answering yes is the deployment block. Over a 27.5 M-block chain that
   is 27 calls, a few seconds, and exact.

   Scanning the Factory's `PoolCreated` log cannot do this: those events
   are ordered by block, not by pool address, so finding one pool means
   reading every event until it appears — 900–1,100 chunked queries for a
   pool a few years old, each paced by the global RPC queue.

   The search needs **historical state**. A node that has pruned it
   answers with an error rather than an empty result, so it cannot
   produce a wrong block; the error reaches `getPoolCreationBlockCached`,
   which returns `0`, and the caller's `creationBlock > fromBlock` test
   discards it in favour of its own floor. That widens a scan rather than
   narrowing it, so an unanswerable lookup costs time and never events.

   The answer is cached permanently in
   `app-data/scan-cache/pool-creation-blocks-cache.json`, making it a once-per-pool cost
   paid only on a cold cache.

3. **Disk cache** (subsequent runs resume from the last scanned block)

   A scan stores what it found in the pool's event cache file, with
   `lastBlock`, the last block it read
   ([Rebalance Event Caches](#rebalance-event-caches)). The next scan
   starts at the block after it, so only blocks produced since the
   previous scan are queried. A 5-year first-time scan reads ~1,750
   chunks of 9,000 blocks, two queries each (the wallet's NFTs in, and
   out), so about 3,500 requests, each released by the global request
   queue (see
   [RPC Request Pacing and Log Chunking](configuration.md#rpc-request-pacing-and-log-chunking));
   a warm-cache rescan on the same wallet issues a handful.

   The cache is **not** invalidated on rebalance. A successful rebalance
   appends its own record to the file, sets `_needsFullRescan`
   (`src/bot/bot-recorder.js`) and starts the scan at once
   (`src/bot/bot-cycle.js`), running the event and lifetime scans together.
   The `lifetimeRescanTimer` in `src/bot/bot-loop.js`, every
   `poll.lifetimeRescanCheckMs` (30 minutes as shipped), retries a scan
   that did not finish. The request lives in memory, so a stop before
   the scan finishes drops it. A start needs nothing more for the
   Lifetime figures: its first pass builds the ledgers to the chain's
   head, and until the position's ledger is built past that rebalance
   the Sync badge stays on Syncing and the rescan timer tries again
   (`ledgerReady`, [Lifetime Figures from the
   Ledger](#lifetime-figures-from-the-ledger)).
   `clearPoolCache()` runs only from Reload Current Position
   (`src/bot/reload-position.js`, which the server's reload route asks
   for).

In short: **we start as far back as the lookback (five years as
shipped), but never before the pool itself was created, and never before
the last cached scan.** The three bounds compose, so the actual
`fromBlock` on any given call is
`max(now - lookback, poolCreationBlock, lastBlock + 1)`.

See also:

- [`src/bot/event-scanner.js`](../src/bot/event-scanner.js) — scanner entry point
  and cache integration
- [`src/bot/pool-scanner.js`](../src/bot/pool-scanner.js) — per-pool locking and
  scan orchestration
- [`src/bot/epoch-reconstructor.js`](../src/bot/epoch-reconstructor.js) — turns
  rebalance events into P&L epochs
- [`src/lib/cache-store.js`](../src/lib/cache-store.js) — disk cache with TTL

---

## Rebalance Event Caches

A rebalance event cache is LP Ranger's list of the rebalances in one
pool for one wallet: which NFT replaced which, and the transaction,
block and time at which the new NFT arrived. LP Ranger needs that list
for four things: the Rebalance Events table; the Per-Day P&L table's
periods, one per NFT; the floor of each NFT's own history scan, which is
its mint block ([Per-NFT Scan Windows](#per-nft-scan-windows)); and,
after a restart, the count of the position's rebalances since midnight
UTC, which the daily cap is checked against. The list comes from the
chain, and a pool's first scan reads up to five years of blocks as
shipped, in thousands of requests
([Lifetime History Lookback](#lifetime-history-lookback)). So the list
is kept on disk, and each later scan reads only the blocks since the one
before. A deleted file is rebuilt by the next scan, which pays that cost
again.

### Where the Files Are

Each file holds one wallet's list for one pool, in
`app-data/scan-cache/`, and is named:

```text
event-cache-<cacheTag>-<position manager>-<wallet>-<token0>-<token1>-<fee>.json
```

`cacheTag` is the chain's tag in `chains.json`, `pulse` on PulseChain.
The position manager and the wallet are cut to their first six hex
digits and the two coins to their first eight, all in lower case. The
fee tier is in millionths, so 2500 is 0.25%. For example,
`event-cache-pulse-cc05bf-111111-95b30398-a1077a29-2500.json` is the
PLSX/WPLS pool at 0.25% for a wallet whose address begins `0x111111`.
`eventCachePath` in `src/lib/cache-store.js` builds the name.

### What a File Holds

A file holds one entry, keyed by the same scope with whole, lower-case
addresses:

```text
rebalance:<wallet>:<position manager>:<token0>-<token1>-<fee>
```

The entry is `{ value, expiresAt }`. `expiresAt` is the moment the entry
lapses ([When a File Changes](#when-a-file-changes)), and `value` holds:

| Field                                                                 | What it holds                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events`                                                              | One record per rebalance, oldest first                                                                                                                                                                                                         |
| `lastBlock`                                                           | The last block the scans have read; the next scan starts at the block after it                                                                                                                                                                 |
| `poolAddress`                                                         | The pool's address, as the scan was given it, else as the cache held it. The LP Position Accounting Ledgers' build reads it here for a position with no ledger yet.                                                                            |
| `chainFirstTokenId`, `chainFirstMintBlock`, `chainFirstMintTimestamp` | The first NFT minted to the wallet in the pool, and its mint. No record names it as a replacement, so its mint is kept here. Per-Day P&L's first row opens at it.                                                                              |
| `firstMintTokenId`, `firstMintBlockNumber`, `firstMintTimestamp`      | The oldest NFT the wallet has held in the pool, minted to it or sent to it, and its mint. Lifetime Days counts from it, and no NFT's history scan starts before it.                                                                            |
| `firstArrivalBlock`                                                   | The block that NFT came to the wallet: its mint's block for one minted to it, the block it arrived for one sent to it. A position's LP Position Accounting Ledger starts there when it is the position's first NFT.                            |
| `mintSchemaVersion`                                                   | `2`. An entry without it is ignored, and the next scan reads the pool's history again.                                                                                                                                                         |

Each record in `events` holds `index`, its place in time order from 1;
`oldTokenId` and `newTokenId`; and the transaction that brought the new
NFT to the wallet, which for an LP Ranger rebalance is its mint, as
`txHash`, `blockNumber`, `timestamp` (Unix seconds) and `dateStr`.

A record this install added at its own rebalance
([When a File Changes](#when-a-file-changes)) differs in two ways. Its
`timestamp` is when the rebalance finished, not its block's time. And it
holds `swapSources`, the route the swap took, which the Rebalance Events
table shows as Routed Via. Its `blockNumber` is the one the rebalance
named. One that named none leaves a record with no block, which cannot
place its mint: the next scan finds it, says so in the log, and reads
the pool's history again from the chain, whose records all carry their
block (`loadCache`, `src/bot/event-scanner-cache.js`). A scan does not read the route from the
chain, so a file rebuilt by a scan has none, and Routed Via shows a dash for
those rebalances; `app-data/rebalance_log.json` still holds each route
([Show Swap Route Even If Only Blockchain Data Available](roadmap/nice-to-haves/project_route_via_chain_scan_gap.md)).

A record also holds its Activity Log entry's figures
([Activity Log Figures](#activity-log-figures)): `oldNftCoinsIn`,
`oldNftCoinsOut`, `beforeRebalance`, `afterRebalance`,
`leftBetweenTries` and `historical`. A record still
waiting for them carries `figuresDue: true`. A record with none of these
fields reads "Figures: Not Recorded" in the Activity Log. A record
finished with no figure because the pool held more than one of the
wallet's positions at once carries `moreThanOnePositionInPool: true`,
which no other record holds, and reads "(> 1 position per pool)".

### How a Scan Fills a File

`scanRebalanceHistory` (`src/bot/event-scanner.js`) fills a file, called
through `scanPoolHistory` (`src/bot/pool-scanner.js`). In order:

1. **One scan per pool.** `scanPoolHistory` takes the pool's lock, so a
   second caller waits until the first scan has finished. Different
   pools scan at the same time.
2. **Where to start.** The scan reads the entry. With one, it starts at
   the block after `lastBlock`. With none, or one that has lapsed or
   lacks `mintSchemaVersion` 2, it starts at the history floor
   ([Lifetime History Lookback](#lifetime-history-lookback)). When
   `lastBlock` is already the chain's head, there is nothing to read,
   and the entry's records are the answer.
3. **What it reads.** It reads the position manager's NFT `Transfer`
   events to and from the wallet, in spans of `getLogsChunkSize` blocks,
   and the time of each one's block.
4. **This pool only.** It asks the position manager for each NFT's coins
   and fee tier (`positions()`), and keeps the transfers of this pool's
   NFTs. An NFT whose pool cannot be read, such as a burned one, is
   dropped.
5. **Pairing.** It pairs the transfers into rebalances, two ways:
   - an NFT leaving the wallet and another arriving within
     `rebalancePairingWindowSec` (five minutes as shipped);
   - each remaining NFT minted to the wallet, with the one minted before
     it: the way LP Ranger rebalances, draining the old NFT and keeping
     it. The first such mint a scan reads is paired with the NFT minted
     last among those the entry already holds (`lastMintHeld`,
     `src/bot/event-scanner-mint-lookup.js`): the newest NFT its records
     name, or, while it holds no record, the first NFT minted to the
     wallet in the pool.
6. **Writing.** It merges the new records with the entry's, one per
   transaction, numbers them in time order, works out the first-mint
   fields, and writes the entry back with `lastBlock` set to the last
   block it read. When the blocks read hold no transfer of any of the
   wallet's NFTs, only `lastBlock` changes; and if the entry has no
   records either, nothing is written, so the next scan reads those
   blocks again.

A span the endpoint fails to answer is skipped, so the scan can finish.
`lastBlock` then stops just before the first span skipped, so the next
scan reads from there.

**A rebalance made outside this install**, by hand or by another
install, is recorded by the scan that reads its mint. A scan that starts
after `lastBlock` reads only the new blocks, so that mint's predecessor
is in the file and not among the transfers read; step 5 takes it from
the file. Rebalances this install makes add their record themselves
([When a File Changes](#when-a-file-changes)), before a scan reads
their blocks. The file then already names the mint the scan reads, so
the scan pairs that mint with the NFT before it and the pair, being the
record the file holds, is dropped when the two are merged by
transaction.

A scan is started when LP Ranger starts, when a position is taken under
management, after each rebalance this install makes, and by Re-scan
Prices and Reload Current Position; a request for a managed position's
lifetime figures starts one too (`positionLifetime`,
`src/bot/position-views.js`). So a rebalance made outside is listed at
the next of those for its pool, with no reload.

Reload Current Position clears the file, so the scan that follows reads
every mint from the floor. A pool needs it when its history holds both
ways of step 5, an NFT sent out and another arriving within the window,
and plain mints: such a history can pair a mint differently when read
whole than when read scan by scan. Read whole, an NFT that arrived by
the first way is not among the plain mints, so the next plain mint is
paired with the plain mint before that. Read scan by scan, it is paired
with the newest NFT the file names, which is the NFT it replaced. LP
Ranger never sends its old NFT out, so only a history made by other
tools has both.

The reload has two limits. It runs only for a managed position that has
finished syncing: its dialog says so otherwise and points to Manage,
and the server answers an unmanaged one 404. And it loses the route of
every rebalance this install added, so Routed Via shows a dash for
those rows ([What a File Holds](#what-a-file-holds)). The User Manual's
section "Rebalancing or Compounding Outside LP Ranger"
(`src/client/web/help-and-user-manual.html#outside-lp-ranger`) advises
operators to make their own moves from another wallet, and says what
LP Ranger does with those made from its own.

### When a File Changes

- **A successful rebalance adds its record** (`appendToPoolCache`,
  `src/bot/pool-scanner.js`, called from `src/bot/bot-loop.js`). It holds the
  pool's lock while it writes, so a scan under way cannot overwrite the
  record. It leaves `lastBlock` alone, so the scan the bot starts next
  reads the blocks up to the mint, keeping one record per transaction.
- **A scan pass finishes a record's Activity Log figures**
  (`updateCachedEvents`, `src/bot/pool-scanner.js`, called from
  `src/bot/bot-rebalance-figures.js`), under the same lock, changing only
  the records it finished.
- **Each write renews the entry.** An entry not written for
  `eventCacheTtlMs` (a year as shipped) lapses, and the next scan reads
  the pool's history again from the floor.
- **Clearing a file** makes the next scan read the pool's history again
  from the floor too. Reload Current Position, for a managed position,
  empties its pool's file (`clearPoolCache`, called from
  `src/bot/reload-position.js`);
  `node util/cache/clean-pool-cache.js` deletes one pool's files, for
  every wallet ([Cache Utilities](#cache-utilities)); and
  `npm run clear-blockchain-scan-cache` deletes every scan cache.

Apart from the file, a finished scan is held in memory and handed to
any caller asking for the same pool and wallet within `poolScanReuseMs`
(a minute as shipped).

### What Reads the Files

- **The bot**, for each managed position (`src/bot/bot-recorder.js`), and
  **the dashboard's view of an unmanaged position**
  (`src/bot/position-details.js`), both through `scanPoolHistory`.
- **The bookkeeping report**
  (`util/bookkeeping/coins-in-transactions-on-wallet`), which reads the
  files directly to list each rebalance
  ([Which Transactions It Lists](util/bookkeeping-for-coins-in-transactions/engineering.md#which-transactions-it-lists)).

---

## Lifetime Figures from the Ledger

The Lifetime figures that count a position's coins in the wallet, and
the money put into it, come from its LP Position Accounting Ledger
([LP Position Accounting Ledgers](#lp-position-accounting-ledgers)).
Each poll reads the ledger once (`ledgerFigures`,
`src/bot/bot-pnl-updater.js`, through `ledgerPollFigures`,
`src/bot/lp-position-accounting-ledger-figures.js`). That one read gives
both sides of the Lifetime IL/G:

- **The Wallet Residual (Pool)**: what the ledger holds of the pool's
  two coins, the sum of its entries, at the poll's prices. The residual
  amounts under Position Stats and their tips show it, and so do the
  Lifetime panel's line, Net P&L, Lifetime IL/G and Profit, the IL
  dialog and the all-positions table. A deposit still waiting in the
  wallet, and coins no position's move has used, are in no ledger, so
  no position counts them.
- **The holding side**: the coins put into the position less the coins
  taken out of it (`ledgerMoneyFlows`,
  `src/bot/lp-position-accounting-ledger-sums.js`), plus the liquidity
  another wallet added to its NFT, which never passes the wallet
  (**Additions the Lifetime scan counts**, below). Put in: a deposit
  the position used (`fromDeposit`), coins it took from another
  position (`fromAnotherPosition`), and coins in the wallet that were
  no position's when its move used them (`foundInWallet`). Taken out:
  coins another position took from it (`toAnotherPosition`), and coins
  of its own that left the wallet by hand (`goneFromWallet`).
- **Total Lifetime Deposit**: the dollars of the same entries, each at
  its own block's price, which the ledgers' build gives it, plus the
  additions' dollars. It shows none while any of them is unpriced.

Fees collected and swaps move coins inside the position, so they are
neither put in nor taken out. The first mint needs no case of its own:
its coins came into the ledger as one of the entries above. A coin two
positions share counts once. A rebalance that mints with another
position's coins enters them as `fromAnotherPosition` in its own ledger
and as `toAnotherPosition` in the other's, so the other's Wallet
Residual and money put in fall by those coins, and its own rise. No
position's figure reads another position's state.

**When the ledger is current.** A poll takes the figures from the
ledger only when it is up to date (`isLedgerCurrent`): its last block
is at or past the position's last move (`lastMoveBlock`, the newest
block among its rebalances and compounds), and the wallet's balances of
the two coins now equal those the build saved at that block
(`savedBalances`; [The Wallet's Deposits That
Wait](#the-wallets-deposits-that-wait)). The second test catches
another position's move, a deposit, or coins moved by hand since the
build. Otherwise each figure is null, which shows as a dash all the way
to the screen, never a guess, and the poll marks a scan pass as waiting
(`_scanWaiting`). The bot loop starts it when the poll ends
(`_startWaitingScan`, `src/bot/bot-loop.js`), after the poll has
decided its rebalance or compound: a pass started during the poll would
be running when that decision is made, and `checkStateGates`
(`src/bot/bot-cycle-gates.js`) holds a move back while a scan runs. A
poll marks none while a pass is running (`isAscanRunningOnThisPosition`,
`src/bot/scan-state.js`), since that pass is the same work, and none
after a pass that ended without the Lifetime figures ready
(`lifetimeScanComplete` false), as on a first start while the ledgers
wait for a position not yet started: a pass after every poll could not
build them, so the 30-minute retry asks instead
(`lifetimeRescanTimer`, `src/bot/bot-loop.js`). Once a pass has left
them ready, the first poll that finds the ledger behind again, after a
move, a deposit or coins moved by hand, asks at once. An unmanaged position has no ledger: its Wallet Residual,
its residual amounts and its Fees Left Over show a dash
(`src/bot/position-details-quick.js`, `src/bot/position-details.js`).

**When the Lifetime figures are ready.** A scan pass marks them
complete (`lifetimeScanComplete`) only when the position's ledger is
there, is not marked to be built again, is built past the position's
last move, and has every entry of money put in or taken out priced
(`ledgerReady`). Until then the Sync badge stays on Syncing, and the
rescan timer tries again (`lifetimeRescanTimer`, every
`poll.lifetimeRescanCheckMs`, 30 minutes as shipped).

**The Residual Above Threshold dialog.** A rebalance whose corrective
swaps could not bring the leftover coins under the dust threshold
([Dust Threshold](#dust-threshold)) leaves this dialog due on the
position's state (`_residualWarningDue`, `src/bot/bot-recorder-patch.js`):
the last imbalance, the threshold and the tries, the mint's block, and
the rebalance's prices. The end of the scan pass that follows publishes
it (`residualWarning`) once the position's ledger is built to that mint,
with the position's Wallet Residual through the mint's block at the
rebalance's prices (`publishDueResidualWarning`,
`src/bot/residual-warning.js`): the coins the Lifetime panel's Wallet
Residual (Pool) line counts for it. A pass whose ledger falls short
leaves it due for the next, as it does the rebalance's Activity Log
figures. So the dialog can show apart from the Range Width Adjusted
one, which the rebalance publishes at once. The dashboard shows each warning once, by its `at`,
and the bot takes it off the state once the dashboard has polled
(`guaranteedDashboardHasPolledMs`, `src/bot/dashboard-has-polled.js`). A
rebalance always sets the due warning, to its own or to none, so one
still due never outlives the next rebalance.

**The Current IL/G and the Guard** count no coin in the wallet
(`src/bot/bot-pnl-il.js`), so they read no ledger. A deposit moves them
only once a compound takes it into the NFT, through the compound's
record: its wallet's coins count with the NFT's minted coins
(`walletCoinsPutIn`, added by `plusDeposits`,
`src/bot/counted-deposits.js`), the same in the bot and in the unmanaged
details view, which reads the compound list the bot saved
(`savedWalletCoinsPutIn`, `src/bot/position-details-compound.js`). A
rebalance's Activity Log figure takes its coins from the ledger too,
which keeps a deposit its swaps or its mint used apart from the
position's own coins ([Activity Log Figures](#activity-log-figures)).

**A compound that sweeps a deposit in.** A compound whose ratio swap
fires offers its deposit the wallet's whole balance
(`_resolveDepositAmounts`, `src/bot/compounder.js`), so the deposit can take
in coins the wallet held before the collect: a deposit waiting there, a
rebalance's leftovers, the coins the first mint left. None is a fee.
Recorded as compounded, such coins would raise Fees Compounded by their
size, and the Lifetime IL/G, which takes Fees Compounded off the
position's side, would read a loss of the same size. (The Current IL/G
would not move: it counts as put in only what a compound took beyond
the fees it records.) The compound therefore records the fees apart
(`src/bot/compounded-coins.js`):
it reads the wallet before its collect (`collectFees`) and just before
its deposit, and, coin by coin, what the deposit took from the wallet's
earlier balance is the first reading less the wallet after the deposit;
the rest of the deposit is fees. Its record keeps them
(`amount0Compounded`, `amount1Compounded`) beside the whole deposit, and
every reading of an NFT's compounds counts them: the per-NFT coins the
bot reads back from the chain (`applyCurrentNftFigures`, matched to the
record by transaction), the rebuilt compound list, and the unmanaged
view. The lifetime running total (`recordCompound`) takes every fee the
compound collected instead (`feesCollected`), those it left in the
wallet included (**Fees the deposit could not take**, below), which is
what a rebuild of the compound list counts; it never takes the wallet's
coins the deposit took in. The rest of the deposit,
the wallet's coins it took in, counts with the NFT's minted coins in the
Current IL/G and the Guard (`walletCoinsPutIn`), since the position's
value now holds them.

**A compound with no such record**, such as one made outside LP Ranger,
has its fees worked out from what the Lifetime scan read instead
(`src/bot/compound-fees-on-chain.js`), when a rebuild of the compound
list meets it. Its collect is the `Collect` event just before its
deposit (`depositAndCollect`, the rule `collectBeforeDeposit` in
`src/bot/nft-move-rules.js`); its swap is each transaction between the
collect and the deposit in which the wallet sold one of the pool's coins
and bought the other, from the position's LP Position Accounting Ledger
(`walletSwaps`, `src/bot/lp-position-accounting-ledger-reads.js`); its
deposit is its `IncreaseLiquidity` event. The fee coins after the
swap are what the collect brought in, less what the swap sold of one
coin, plus what it bought of the other; of each coin the deposit put
back its fees first, up to those fee coins, and the rest came from the
wallet (`feeFieldsOf`, the rule `compoundFeeUnits` applies to the
bot's readings). A deposit with no collect before it put back no fees.
The compound list holds every addition to the NFT after its mint outside
a rebalance (`classifyCompounds`), so an addition another wallet paid
for is one of these: none of its coins came from the wallet, and the
readers that count only the wallet's coins leave it out once the pool's
deposit list names it (**The Current panel's deposit**, below). The
Current IL/G's holding side counts it, since the position's value holds
it.
The entry keeps the fields (`_feeFields` in
`src/bot/compound-activity-figures.js`, which keeps the bot's record of
them first, then an earlier rebuild's), so each compound is worked out
once, and every count reads them as it reads the bot's record
(`feeRecords`). A ledger not built to the deposit leaves the fees
unknown, so the compound counts its whole deposit until a later rebuild
works them out.
A scan pass rebuilds the list while the open NFT holds a compound whose
fees are not named (`namesNoFeesOn`, `rebuildCompounds` in
`lifetimeScanPlan`).

**Additions the Lifetime scan counts.** An addition of liquidity to a
position NFT, its mint included, is money put in only when another
wallet paid for it (`_additionsPutIn`, `src/bot/lifetime-hodl.js`).
One the wallet paid for took coins the position's ledger already
holds, as money put in or as its own leftovers and fees; so did a mint
the wallet made, a rebalance's included. A mint another wallet made,
as for an NFT minted in another wallet and sent here, brought coins
that never passed this wallet, so no ledger holds them: without its
entry such a position would have no money put in at all. Its entry
says it is the mint (`mint: true`), so the Current panel's deposit,
which starts from the coins the NFT was minted with, does not add it
again (**The Current panel's deposit**, below). The scan keeps each
addition another wallet paid for in the pool's deposit list
(`lifetimeHodlAmounts.deposits` in the epoch cache), the only entries
it holds. The position's LP Position Accounting Ledger decides: the
wallet paid when it holds the wallet's coins going into the pool in the
addition's transaction (an `intoPosition` entry, `walletPaid`,
`src/bot/lp-position-accounting-ledger-reads.js`), and another wallet
paid when it holds none, since the wallet's coins then never moved. LP
Ranger's own compounds pay from the wallet, so the scan does not ask
for one its compound list records as Auto or Manual. An entry without
that mark is judged by the ledger like any other addition.
An addition another wallet paid for counts all of it, as a deposit
entry of its own, at its own block and naming its transaction (`kind:
"external"`). An addition the ledger cannot judge, because it is not
built to its block or is marked to be built again, stops the scan,
which is tried again, rather than being counted on a guess. An addition
the wallet paid through another contract, which takes the coins from
the wallet and pays the pool itself, would read as another wallet's; LP
Ranger makes none. The scan works the additions out again after a
rebalance and at Reload Current Position (`recountAdditions`,
`lifetimeScanPlan`), and when none are saved, keeping only the price
each one was given; Re-scan Prices fetches their prices again
(`priceAdditions`, `src/bot/bot-hodl-scan.js`).

**Fees the deposit could not take.** A deposit takes only what fits the
range, so without the swap, or with one coin short after it, some fees
stay in the wallet. They are the fee coins the compound's own
transactions left it with, after the swap (`feeCoins`), less the fees the
deposit put back; the record keeps them (`amount0FeesLeft`,
`amount1FeesLeft`) and a rebuild of the list keeps them with the other
fee fields (`_feesKept`). Worked out from the coins as collected instead,
they would be wrong whenever the swap ran, which turns part of one coin
into the other. Without the fee coins none are recorded, since the
readings alone cannot tell fees from a deposit that landed meanwhile.

The Current panel shows them on its Fees Left Over line, from
`currentFeesLeftUsd`: the fees the current NFT's compounds left, less
what of those coins left the position since, to another position
(`toAnotherPosition`) or out of the wallet by hand (`goneFromWallet`),
never below zero (`feesLeftOver`, `src/bot/compounded-coins.js`, from the
poll's one read of the position's ledger, `ledgerPollFigures`). Coins
that left are taken from the fees first, since the wallet cannot tell
one of the position's coins from another. While the ledger is not
current the figure is not known and shows a dash, unless the NFT's
compounds left no fees at all; the Profit and Net P&L that add it show a
dash with it. An unmanaged position has no ledger, so its Fees Left Over
shows a dash and its Net P&L leaves them out. A managed position's
Profit adds them, since they are in neither fee line and the Current
IL/G counts no coin in the wallet, and so does its Net P&L, since they
are outside Current Value. A later compound can sweep them into the
position, which Current Value then holds, but Initial Deposit for This
LP then counts them among the wallet's coins that compound took (**The
Current panel's deposit**, below), so they still count once, and that
compound takes nothing off Fees Left Over. The Lifetime panel counts
them in Fees Compounded: a compound adds every fee it collected to the
lifetime total (`_feesForLifetimeTotal`, `src/bot/bot-cycle-compound.js`),
as a rebuild of the compound list counts every fee collected. The
Lifetime IL/G takes Fees Compounded off the position's side and credits
the position's Wallet Residual, which holds them, so the two cancel over
these fees, which count as fees, not as gain.

**The Current panel's deposit.** Initial Deposit for This LP, which the
Current panel's Net P&L subtracts, is the coins the NFT was minted with,
at its mint's prices, and the wallet's coins its compounds took in
beyond their fees, each at that compound's prices
(`src/bot/current-lp-deposit.js`). A compound whose swap runs deposits
the wallet's whole balance of the pool's two coins, so it can take in a
deposit the owner sent or a rebalance's leftovers; those coins were put
into the NFT after its mint, and left out of the deposit they would read
as the NFT's gain in Net P&L until the next rebalance. A compound's
prices are the ones the
bot recorded with it, else the price cache's at its block, as a rebuild
of the compound list prices it (`compoundPricesFor`; a rebuild keeps no
compound's prices), else today's, which flags the deposit as the mint's
own missing price does. A compound whose record does not tell its fees
apart adds nothing (`walletCoinsOf`). The deposit also counts the
liquidity another wallet added to the NFT: the Lifetime scan enters each
such addition in the pool's deposit list naming its NFT (`kind:
"external"`, `tokenId`, `_additionsPutIn`), and the Current panel adds
the current NFT's entries at the prices Total Lifetime Deposit gave them
(`addedByOthers`); an entry not priced yet adds nothing, as it adds
nothing there. Nor does the NFT's own mint when another wallet made it
(`mint: true`): its coins are the minted coins the deposit starts from. The compound list holds the same addition, and the
deposit leaves that entry out (`paidForByAnotherWallet`,
`src/bot/counted-deposits.js`), so the addition counts once. Such coins
never pass through the bot's wallet, so no ledger holds them, and the
scan works the deposit list out again only after a rebalance or a
Reload Current Position: until then the Lifetime panel
reads such an addition as a gain, a limit the User Manual's FAQ
states. So does the Current panel, unless a
rebuild of the compound list, such as Re-scan Prices asks for, has met
the addition since: its entry then counts among the coins the NFT's
compounds took in beyond their fees, at its own block's prices. The bot
publishes the
addition as `currentDepositAddedUsd`, with `currentDepositAddedFallback`
(`addedSinceMint`, `src/bot/bot-pnl-current-nft.js`); the unmanaged view
works it out from the compound list the bot saved and the pool's deposit
list in the epoch cache (`savedDepositAdded`), in its first step's Net
P&L and on its second step's snapshot. A deposit the operator types in
replaces the whole figure.

**A deposit that lands while the compound runs.** The owner's coins can
reach the wallet between the two readings, while the collect or the
swap confirms, where the readings cannot tell them from fees. Two
figures come from the compound's own transactions instead. What the
collect brought in is the amount its transaction reports collecting,
the position manager's `Collect` event, capped at the wallet's rise
across it, which a token keeping a fee on each transfer lands short of
(`src/bot/compound-collect.js`); so a deposit landing then is neither
offered to a deposit that takes only the fees nor counted in the
compound's Activity Log figure. And the fees are capped at the fee coins
as those transactions moved them (`feeCoins`, `compoundFeeUnits`): what
the collect brought in, less what the swap's own transactions sent of
the token sold, plus what they received of the token bought, read from
their receipts (`exchange`, `src/bot/rebalancer-swap-balance.js`, through
`exchangeInTx` in `src/bot/swap-exchange.js`). A
deposit the swap's whole-balance deposit sweeps in then counts once, as
the owner's money. A swap whose receipt could not be read leaves the
readings alone to decide.

---

## LP Position Accounting Ledgers

A wallet's positions can share a coin: two pools that both hold WPLS,
for one. A rebalance or a compound of one position uses the wallet's
whole balance of its pool's two coins, the other position's coins
included. So each managed position keeps a ledger: a list of every
transfer of a group of coins into or out of that position's own coins
in the wallet. What the position holds in the wallet is the sum of its
entries. There is no slot for each coin.

This section covers the ledgers' files, the rules that say which
entries a transaction makes, and the build that brings a wallet's
ledgers up to date from the blockchain as the first step of each scan
pass's Lifetime scan: the one read of the wallet's coin moves. The rest
of the bot reads none. A Rebalance entry in the Activity Log takes its
figures from the position's ledger ([Activity Log
Figures](#activity-log-figures)); the Lifetime scan takes who paid for
an addition, and a compound's swaps, from the ledgers
(`ledgerReadsFor`, `src/bot/lp-position-accounting-ledger-reads.js`);
and every poll takes the position's Wallet Residual, the holding side
of its Lifetime IL/G and its Total Lifetime Deposit from its ledger
([Lifetime Figures from the Ledger](#lifetime-figures-from-the-ledger)).

### Where the Ledgers Are

Each position has one file, in a folder of its own inside the
scan-cache folder, since a ledger is worked out from the blockchain.
Each wallet has one more file there, for its deposits that wait
([The Wallet's Deposits That Wait](#the-wallets-deposits-that-wait)):

```text
app-data/scan-cache/lp-position-accounting-ledgers/
  lp-position-accounting-ledger_<chain>-<wallet>-<position manager>-<NFT id>.json
  lp-position-accounting-waiting-deposits_<chain>-<wallet>.json
```

What follows a ledger's underscore is the position's key, the name the app
keeps every position under (`compositeKey`, `src/lib/bot-config-v2.js`).
The key ends in the NFT's id. A rebalance gives the position a new NFT,
so the file is renamed then (`renameLedger`). The file holds no copy of
the key: its name alone says whose it is. So the rename is one step of
the file system, and the name and the contents cannot come to disagree.
Naming a ledger for its position, not for its pool, leaves room for two
positions in one pool later.

The names are in `src/lib/lp-position-accounting-ledger-names.js`. The
folder, the check of every file in it, and the read and the delete of a
ledger are in `src/lib/lp-position-accounting-ledger-files.js`, shared
because the start-up check and two tools in `util/` come through them
as well as the bot. Only the bot writes and renames a ledger
(`src/bot/lp-position-accounting-ledger-writes.js`), and only the bot
keeps a wallet's file of deposits that wait
(`src/bot/lp-position-accounting-waiting-deposits.js`).
`test/data-homes.test.js` fails the build when another module spells
the folder or the file prefix, or builds a path into the folder.

### What a Ledger File Holds

| Key | Holds |
| --- | --- |
| `schemaVersion` | The number of the layout, `3`. A file of another layout is refused. |
| `lastBlock` | The last block the ledger was built to. The next scan reads on from there. |
| `pool` | The position's pool: its `address`, its two coins (`token0`, `token1`) and its `fee`. Every NFT of a position is in that one pool, so it is written once. |
| `rebuildRequested` | Only when set: `true`, the ledger is to be built again from the blockchain. A build sets it on the ledger of a position that is no longer managed; Reload Current Position sets it on the position it reloads. |
| `entries` | The entries, in the order the blockchain made them. |

Every entry holds its `kind`, the `block` and the transaction
(`txHash`) it is part of, the `coin` (an EIP-55 address) and the
`amount`. The amount is in the coin's smallest unit and written in
digits, since such an amount is too large for a JSON number. The kind
says which way the coins went and what else the entry holds:

| Kind | Coins | Written for | Also holds |
| --- | --- | --- | --- |
| `fromPosition` | in | Its liquidity removed; its fees collected | `tokenId` |
| `intoPosition` | out | A mint; a compound's deposit | `tokenId` |
| `swappedAway` | out | The coin a swap of its own sold | |
| `swappedFor` | in | The coin a swap of its own bought | |
| `fromDeposit` | in | A deposit that waited, used by it | `depositTxHash`, `depositBlock`, `usd` |
| `fromAnotherPosition` | in | Another position's coins, used by it | `position`, `usd` |
| `toAnotherPosition` | out | Its coins, used by another position | `position`, `usd` |
| `foundInWallet` | in | Coins in no ledger that it used or began with | `usd` |
| `goneFromWallet` | out | Coins that left by a transaction that is no part of a rebalance or compound | `usd` |

`tokenId` is the NFT the coins came out of or went into. `position` is
the other position's key with the NFT it held then. `depositTxHash` and
`depositBlock` name the deposit the coins came from: its transaction
and its block.

The last five kinds are the money put into the position and taken out
of it. `usd` is their dollar value at the entry's own block, the moment
the coins became or stopped being the position's, left out while no
price for it is known. The rules put no price on an entry: after each
build, under the same lock, the pass in
`src/bot/lp-position-accounting-ledger-prices.js` prices each entry of
those kinds that has none, by the ledger's pool, through the price
services in the operator's order, the price at the minute first. Its
lookups take time, so they are made outside the build's checked write,
and a ledger is written only if it is as it was before them. An entry no
service can price is asked about again at the next build. Re-scan
Prices and Reload Current Position name one position's ledger
(`repriceKey`): each of its entries of those kinds is priced again,
past the price cache, and its `usd` replaced only once a new price
arrives, so a lookup that answers nothing changes nothing.

The layout is a JSON Schema (draft 2020-12), compiled on the app's one
Ajv instance (`src/lib/lp-position-accounting-ledger-schema.js`). It is
strict as the settings' schemas are: each group names the keys it takes
and refuses any other. Two rules a schema cannot state are checked
beside it (`ledgerContentProblems`):

- the entries are in block order, and none is past `lastBlock`;
- the entries never take out more of a coin than they hold by then.

### The Wallet's Deposits That Wait

A deposit is coins sent to the wallet from outside it. It is no
position's until one of them uses it, so it is in no ledger. Each
wallet's deposits that wait are kept in one file beside its ledgers,
built to the same block as they are:

| Key | Holds |
| --- | --- |
| `schemaVersion` | The number of the layout, `3`, the ledgers' own. A file of another layout is refused. |
| `lastBlock` | The last block the file was built to: the same block as the wallet's ledgers. |
| `balances` | The wallet's balance of each coin of its positions at `lastBlock`, by the coin's address, in the coin's smallest unit. A poll compares it with the balances it reads: any move, deposit or transfer by hand since has changed one (`savedBalances`). |
| `deposits` | The deposits that wait, the oldest first. |

Each deposit that waits holds its `coin`, the `amount` of it that still
waits, and the transaction (`txHash`) and `block` it came in, with no
dollar value: an entry of a position that uses it is priced at its own
block. A transaction that uses part of a deposit leaves the rest in the file,
and one that uses all of it takes it out. The entry made for the
position then names the deposit (`fromDeposit`, above).

The layout is a JSON Schema as a ledger's is (`WAITING_SCHEMA`), with
one rule checked beside it (`waitingContentProblems`): the list is in
block order, and none of its deposits is past `lastBlock`.

The wallet's other coins in no ledger have no file. They are what the
wallet holds beyond its ledgers and its deposits that wait, and the
build works that out from the wallet's balance
([How the Ledgers Are Built](#how-the-ledgers-are-built)).

### Which Entries a Transaction Makes

A transaction names no position and says nothing of its purpose. Two
modules with no files, no chain and no logging in them say what it was
and whose coins it moved.

**What a transaction was** is told from the coins it moved and the
address they came from or went to (`ledgerTransactions`,
`src/bot/lp-position-accounting-ledger-transactions.js`):

- **A swap** takes one coin out of the wallet and brings another in,
  and moves no third. It is told first.
- **Coins out of a position** come into the wallet from that position's
  pool: its liquidity removed, or its fees collected.
- **Coins into a position** go from the wallet to that position's pool:
  a mint, or a compound's deposit. A mint made by hand can pay the
  pool's wrapped native coin in the native coin itself, as the 9mm web
  app does with PLS: the transaction carries the PLS, and the position
  manager wraps it and pays the pool, so no transfer of the wallet's
  records that side. When a mint sends a pool of the wrapped native coin
  none of it, the build reads what the position manager paid the pool in
  that transaction (`nativePaidNeeded`; `nativePaidIn`,
  `src/bot/wallet-transfers.js`), and that part goes into the NFT with
  the rest (`native`). It is money put in by the mint's own transaction:
  a `fromDeposit` entry naming that transaction as its deposit, entered
  before rule 2 covers the rest, so it takes no other owner's coins. PLS
  the position manager hands back unused is not counted. An addition
  paid wholly in PLS moves none of the wallet's coins, so it is in no
  ledger; the Lifetime results count it, as an addition another wallet
  paid for.
- **A deposit** is one coin that comes in from anywhere else, in a
  transaction that takes nothing out and that someone other than the
  wallet sent (`_mayBeDeposit`). It is the one deposit rule: what it
  finds waits in the wallet's file of deposits that wait until a
  position's move uses it (`fromDeposit`). Every rebalance and compound
  the bot makes, for any position, is a transaction the wallet sends,
  so another position's drain, fee collection or swap, paying in a coin
  this pool shares, is no deposit. A wrap of the chain's native coin is
  a deposit too, of the wrapped coin, though the wallet sends it.
- **Anything else** that comes in arrived by hand, and anything else
  that goes out left by hand. An unwrap is coins that left.

**Whose coins it moved** is told by five rules (`ledgerEntriesFor`,
`src/bot/lp-position-accounting-ledger-rules.js`):

1. Coins that come out of a position go into its ledger.
2. Coins a position's transaction sends out of the wallet are the coin
   a swap sells, a mint and a compound's deposit. They come from one
   owner at a time until the amount is covered:
   1. the position's own ledger;
   2. a deposit that waits, the oldest first;
   3. the coins in no ledger that are no deposit;
   4. another position's ledger, the largest holder of that coin first,
      and then the next.

   So as few ledgers as possible change.
3. Coins its swap buys go into its ledger.
4. A deposit waits in no ledger until rule 2 uses it.
5. Coins rule 2 takes from another position's ledger are entered in
   both: `toAnotherPosition` in the ledger that gave them, and
   `fromAnotherPosition` in the ledger that used them.

Four cases follow from those rules:

- **A swap names no position.** LP Ranger swaps only between a pool's
  own two coins, so a swap is the position's whose pool holds both. Two
  positions can hold the same two coins, in pools of different fees.
  The swap then goes with the mint or deposit that follows it, when no
  removal or collect comes first. Otherwise it goes with the position
  whose removal or collect came last with no mint or deposit of its own
  after it. A swap of two coins no managed position's pool holds is the
  owner's own: the coin sold left by hand, and the coin bought arrived
  by hand.
- **Coins the wallet held before a first mint** are in no ledger. The
  first mint takes what it needs of them (`foundInWallet`) and leaves
  the rest. So a wallet funded for two positions that share a coin
  funds each from the coins in no ledger, and neither takes the
  other's.
- **Coins that arrive by hand** are in no ledger until rule 2 uses
  them. **Coins that leave by hand** come out of the coins in no ledger
  first, then out of the deposits that wait, the oldest first, and last
  out of the ledgers, the largest holder's first (`goneFromWallet`;
  `_left`). So coins sent in and then swapped or sent on by hand, as to
  make a position LP Ranger does not manage, are the deposit's, and a
  managed position sharing the coin keeps its own.
- **A position that is no longer managed** keeps its ledger. It makes
  no move, so no swap is its own, and its coins go on leaving it as
  other positions use them.

### How the Ledgers Are Built

A rebalance or a compound writes nothing to a ledger itself. The next
scan pass of any of the wallet's positions enters its moves: the first
step of every pass's Lifetime scan builds the wallet's ledgers
(`_ledgersStep`, `src/bot/bot-recorder.js`, handed to
`_scanLifetimePoolData`, `src/bot/bot-recorder-lifetime.js`, calling
`buildWalletLedgers`, `src/bot/lp-position-accounting-ledger-build.js`).
It runs in every pass whose rebalance history was read, also when the
Lifetime figures are kept as saved, and the Rebalance entries' figures
are finished after it. The rest of the Lifetime scan works out no
figure while the ledgers are not up to date: it takes who paid for an
addition, and a compound's swaps, from them. A pass follows a rebalance
that succeeds, and a poll asks for one while the position's ledger is
not current ([Lifetime Figures from the
Ledger](#lifetime-figures-from-the-ledger)).

- **The positions are the wallet's managed positions**: every one saved
  as managed on this chain and position manager, started yet or not
  (`managedKeysFor`, `src/bot/position-states.js`, the filter the
  start-up applies too). The headless bot with none saved covers the one
  position it runs. No position is known from another's bot state, so
  what one position's ledger records does not hang on whether another
  has started, been scanned, or rebalanced.
- **Each position is known from its records**
  (`src/bot/lp-position-accounting-ledger-positions.js`). Its pool comes
  from its ledger's `pool`. A position with no ledger yet has its pair
  and fee from its pool's history, which the wallet's event caches name
  in full and list its NFTs in (`walletPoolHistories`,
  `src/bot/pool-scanner.js`), and its pool's address from the same
  history, where the scan keeps it (`scanRebalanceHistory`,
  `src/bot/event-scanner.js`); the position whose scan pass it is has
  all of it from that pass. So every position is known once its first
  scan pass has read its pool's history, before any Lifetime figure,
  which needs the ledgers, is worked out: on a first start, with no
  ledger and no Lifetime figure saved, the build waits only for the
  positions not yet started. Its pool's history also gives each rebalance's mint by its
  transaction, its first NFT and that NFT's mint, and the last block the
  pool's scan read. Its records give each compound's deposit by its
  transaction (`compoundHistory`).
- **The NFT a transaction names** comes from those records, by the
  transaction (`ledgerTransactions`,
  `src/bot/lp-position-accounting-ledger-transactions.js`). Coins into a
  position's pool go into the NFT its rebalance or compound record names
  for that transaction. With no record, in a block its pool's scan has
  read, they go into the NFT it holds, since that scan found no mint
  there. In a block that scan has not read yet, as another position's
  rebalance can be before its record is written, the build reads which
  NFT the position manager minted to the wallet in that one block
  (`nftsMintedIn`, `src/bot/wallet-transfers.js`). Coins out of a
  position's pool come out of the NFT it holds: the one its last mint
  went into.
- **A wallet's ledgers are built together, to one block.** One
  position's transaction can change another's ledger. So every ledger
  of the wallet, and its file of deposits that wait, is built to the
  chain's head as the build starts, and each holds that block as its
  `lastBlock`. The next build reads on from the block after it. When no
  block has passed, it does nothing.
- **What it reads.** Every transfer of the positions' coins into and
  out of the wallet in those blocks, and every wrap and unwrap of the
  chain's wrapped native coin, grouped by transaction (`movesOf`,
  `src/bot/wallet-transfers.js`), from the wallet's moves kept in the
  scan cache (**The wallet's kept moves**, below); the sender of each
  transaction that may be a deposit, kept there too; what the position
  manager paid in the wrapped native coin in each mint that sent a pool
  of that coin none of it, kept there too; the NFTs minted in a block no
  record covers yet; and the wallet's balance of each coin at the block
  it builds to. The balance, less what the transactions read
  brought in, less the ledgers and the deposits that wait, is the coins
  in no ledger where the build starts.
- **It builds from the first mint when the files are not whole.** That
  is when a managed position has no ledger, or a ledger marked to be
  built again (`rebuildRequested`), when the wallet has no file of
  deposits that wait, or when the files' last blocks differ. The
  wallet's ledgers are then built again from the earliest first mint
  among its managed positions, each written over its old file and
  unmarked. For a position whose first NFT was minted in another wallet
  and sent in, its first mint here is the block the NFT arrived
  (`firstArrivalBlock`, kept with the pool's history): the wallet moved
  none of its coins before it held the NFT. So it is at the first build, when a position is first
  managed, after Reload Current Position, when a position managed again
  finds its ledger marked, and after a write that was cut short between
  two files. It reads from the chain only the blocks the wallet's kept
  moves do not hold, none once they hold the first mint, and re-runs the
  rules over the rest; each entry that comes out the same as one the
  ledger held keeps that entry's price (`carryPrices`,
  `src/bot/lp-position-accounting-ledger-prices.js`), so only what is
  new goes to the price services.
- **The one wait.** A managed position nothing records yet cannot be
  described, and no ledger of the wallet is built while there is one: a
  ledger built without it would count its coins as nobody's. That is a
  newly managed position until its first scan pass has read its
  history, and one whose history holds no first mint, which Reload
  Current Position reads again. A build from the first mint also waits
  for a position whose pool's history is not recorded, as after Reload
  clears it, since only that history names each NFT's mint. The log
  names it. The Lifetime scans wait with it, as nothing displays until
  everything is loaded: a Lifetime scan with figures to work out works
  out none, logs that its figures wait for the wallet's ledgers, and
  leaves the Sync badge on Syncing, so the rescan timer runs it again
  (`poll.lifetimeRescanCheckMs`, 30 minutes as shipped). So at the first
  start after a position is first managed, or after every scan cache is
  deleted, a position whose pass runs before that position's first scan
  shows its Lifetime figures after its next pass.
- **A position that is no longer managed** keeps its ledger through the
  builds that read on, and the build marks it to be built again: its own
  moves, if it made any meanwhile, can only be entered as coins moved by
  hand. Once it is managed again, its ledger is built anew from the
  blockchain, so a rebalance it stopped half-way, then finished, counts
  both tries. A build from the first mint drops it, since nothing says
  any more which transactions were its own.
- **One build runs at a time for a wallet, and it writes only what it
  found.** Another position's pass that reaches its build meanwhile
  waits for it with its scan still running, so no rebalance or compound
  of that position starts until then (`src/bot/scan-state.js`). The
  files are written in one step, with no read of the chain in between,
  and only if they are as the build found them: each is read again and
  compared with what it read at its start. A rebalance's rename lands in
  one step too, so one during the build makes it write nothing, and the
  next scan pass does the work. The list of managed positions is asked
  for once the build holds the lock, just before it reads the files, so
  the two agree: a list taken while the build waited could name a key a
  rebalance has just moved, whose ledger is gone, and set off a build
  from the first mint that deletes the renamed one.

Two other steps change a ledger's file:

- **A rebalance** gives the position a new NFT and so a new key. The
  step that moves the position to that key renames its ledger
  (`updatePositionState`, `src/bot/position-states.js`).
- **Reload Current Position** marks the position's ledger to be built
  again (`markLedger`, from `_performReset`, `src/bot/reload-position.js`):
  a request, so nothing is cleared before its replacement exists. The
  scan it starts then builds every ledger of the wallet again from the
  first mint, over the wallet's kept moves, naming each entry's NFT from
  the pool's history it has just read again, and writes this one
  unmarked. A Rebalance entry's figures are never finished from a marked
  ledger.

Nothing in the build may stop a scan pass. A read of the chain that
fails drops the build with a warning, and the ledgers stand as they
were until the next pass. A file of the wallet's that is there and
cannot be read stops the build too, and is left as it is: it is told as
a file failure, and LP Ranger never replaces a damaged ledger by
itself.

**The wallet's kept moves** (`openWalletMoves`,
`src/bot/wallet-moves-cache.js`). What the blockchain recorded never
changes, so the wallet's moves are read once and kept in the scan cache,
in one file for each chain and wallet (`wallet-moves-cache-<cache
tag>-<wallet>.json`, its key from the chain and the wallet), shared by
every position of the wallet. The read asks for the wallet alone, of no
contract (`readWalletLogs`, `src/bot/wallet-transfers.js`): one query
for every transfer into it, one for every transfer out, and one for the
wrapped native coin's wraps and unwraps, so three log reads for each
stretch of blocks (`getLogsChunkSize`), whatever the number of coins. It
keeps every coin's moves and every NFT's, managed or not: a position
managed later finds its coins' moves already kept. An ERC-20 coin's
transfer has three topics and its amount in its data, an NFT's its id as
a fourth topic; a log of neither shape, or whose data is no amount, as a
token sent unasked can emit, is left out rather than fail the read.

The file records the one unbroken run of blocks it covers. A build that
asks for blocks past its end reads only those, and one that asks for
blocks before its start, as when a position older than every other is
first managed, reads only those. A long read is kept as it goes, 50
stretches at a time, so a read that fails, on a timeout or an
endpoint's expired certificate, loses only the run it was on, and the
next build goes on from there; each stretch is retried as every chunked
read is. The senders the build looks up are kept with the moves, since a sender never
changes, and so is what the position manager paid in the wrapped native
coin in each mint it looks up (`nativePaid`, by the transaction, then by
the address paid; empty for a mint that paid none), since that never
changes either. A file with no `nativePaid` starts it empty. A file of
another key is not used; one that cannot be read is
told as every file failure is. `npm run clear-blockchain-scan-cache`
removes it with the other scan caches, and the scan cache transfer tool
carries it.

So a build that reads on costs three log reads over the blocks since the
last build, one balance read for each coin, one read for the sender of
each transaction that may be a deposit and is not kept yet, one for each
block of a mint whose payment in the native coin is not kept yet, and
one for each block whose mints no record covers yet. A build from the first mint
costs the same once the kept moves hold the first mint: the rules re-run
over them, in seconds. Only the first read of the wallet's history, at
the very first build or after the scan cache is cleared, reads every
block from the earliest first mint, chunked as every log read is: three
log reads for each stretch, at the shipped request pace (one request
every `globalRPCRequestRateIntervalMS`, 222 ms).

A position whose pass runs a build, or waits for one, makes no
rebalance or compound for that long.

The log says what each build did:

```text
[ledgers] pulsechain wallet 0x1111…111: the LP Position Accounting Ledgers are built to block 26001200, from block 26001101: 2 transaction(s) read, 5 entries added
[ledgers] pulsechain wallet 0x1111…111: the LP Position Accounting Ledgers wait for NFT #157149 ⭐🌵🐎: its history has not been read yet; its first scan pass reads it
[ledgers] pulsechain wallet 0x1111…111: a ledger changed while the LP Position Accounting Ledgers were being built, so nothing was written; the next scan pass builds them
[ledgers] pulsechain wallet 0x1111…111: the LP Position Accounting Ledgers were not built, and stand as they were until the next scan: <the cause>
[ledgers] pulsechain wallet 0x1111…111: its moves are kept from block 26028850 to block 26478849
```

The last is written after each run of a read longer than one run, so a
first read of the wallet's history shows how far it has got.

### How a Ledger Is Read and Written

- **Write** (`writeLedger`). The ledger is checked first, and one that
  fails is not written. The file is then replaced whole through the
  app's one writer of a whole file (`replaceJsonFile`,
  `src/lib/shared-json-file.js`): the text goes into a new folder
  beside the file and is renamed over it. A write cut short, by a full
  disk or a killed process, leaves the ledger as it was.
- **Read** (`readLedger`). A position with no file has no ledger yet,
  which is no failure. A file that is there is held to the same check
  on every read.
- **Rename** (`renameLedger`), **mark** (`markLedger`) and **delete**
  (`deleteLedger`). A position with no file has nothing to rename, mark
  or delete. A mark reads and writes the ledger in one step, so a
  build's check of the files before it writes sees it whole or not at
  all.

A wallet's file of deposits that wait is read and written through the
same reader and writer, held to its own layout (`readWaitingDeposits`,
`writeWaitingDeposits`, `src/bot/lp-position-accounting-waiting-deposits.js`),
and a poll reads the balances it saved (`savedBalances`). A build from
the first mint writes it over whole, so nothing deletes it first.

A file that cannot be read, written, renamed or deleted, or that fails
its check, is a file failure ([File Failures](#file-failures)). It is
told in the log with its cause, and LP Ranger stops. Its figures are
worked out from the ledgers, and a figure from a damaged one would be
wrong with nothing to show it.

### The Check at Startup

The server and the headless bot check every ledger before they read
any setting, in the call that checks the settings
(`refuseToStartOnBadSettings`, `src/lib/settings-check.js`; step 2 of
[`src/server.js`](#srcserverjs)). Every file in the folder is checked,
a ledger by a ledger's layout and a wallet's deposits that wait by
theirs, and every problem is printed at once. Each line names the
file, the entry's place in the list, the field, what it must be and
what it is:

```text
[config] LP Ranger cannot start. Found 2 problems in the LP Position Accounting Ledgers:
  - app-data/scan-cache/lp-position-accounting-ledgers/lp-position-accounting-ledger_<key>.json → entries[3].amount must be a whole number above 0 written in digits, in the coin's smallest unit; it is "0"
  - app-data/scan-cache/lp-position-accounting-ledgers/notes.json is neither an LP Position Accounting Ledger nor a wallet's deposits that wait: a ledger's file is named lp-position-accounting-ledger_<chain>-<wallet>-<contract>-<NFT id>.json, and a wallet's deposits that wait lp-position-accounting-waiting-deposits_<chain>-<wallet>.json
A ledger is worked out from the blockchain. Delete each file named, and LP Ranger builds it again at its next scan. Then start it again.
```

Then the process exits with status 1. Nothing else has started by
then: no server listens and no position runs, so there is nothing to
wind down. A file in the folder whose name is neither kind's is a
problem, and so is a folder there. A folder whose name begins with a
dot is passed over: the writer makes one beside a file for the moment
of a write, and a killed process leaves it. No folder at all is no
problem.

When a setting is wrong too, the settings' problems are listed first
and the ledgers' after them, in the one refusal. LP Ranger does not
delete a damaged ledger itself. The operator does, having read what was
wrong.

`node util/diagnostic/validate-config-values-with-any-user-overrides.js`
gives the same verdict without starting anything
([Diagnostic Utilities](#diagnostic-utilities)).

### What the npm Commands Do with the Ledgers

The commands that delete the files of `app-data/scan-cache/`, or set
them aside, take a folder's files and not its subfolders. So each names
the ledgers' folder itself (`LEDGERS_FOLDER`).

| Command | What it does with the ledgers |
| --- | --- |
| `npm run clear-blockchain-scan-cache` | Deletes every file in the folder, each wallet's deposits that wait included, and the folder with its last file (`clearScanCache`) |
| `npm run clean`, `npm run dev-clean` | The same, through `clearScanCache`. `dev-clean` keeps three price caches and no ledger |
| `npm run delete-all-caches-and-logs`, `npm run build-and-start -- --delete-all-caches-and-logs` | The same, through `clearScanCache` |
| `npm run import-blockchain-scan-cache`, `npm run import-settings-and-caches` | Put a transfer file's ledgers in the place of the folder's own, which are deleted |
| `npm run wipe-settings`, `npm run restore-settings` | Move the folder's files aside with the other data, and back |
| `npm run check` | Copies the folder's files aside before its tests, and back after them |
| `npm run nuke`, `npm run reset-wallet` | Nothing: neither touches the scan caches |

`node util/cache/clean-pool-cache.js`, which is run with `node` and has
no npm script, deletes the ledgers of one pool's positions, for every
wallet ([Cache Utilities](#cache-utilities)). A ledger's file names its
position and not its pool, so the tool tells the pool from what the
ledger holds: it deletes a ledger of that chain and NFT contract that
holds an entry, and whose every entry is in one of the pool's two
coins. The scan that follows builds the wallet's ledgers again from the
first mint.

Under `node --test` the scan-cache folder is the test process's own
(`src/lib/scan-cache-dir.js`), so no test reads or writes the
operator's ledgers.

---

## Activity Log Figures

Each Rebalance and Compound entry in the Activity Log shows two figures
under its date, each a percent and a dollar amount, written
"-7.5%/-$71.20": the percent to one decimal place, leaving room for the
dollars, and a Rebalance's two parts with their sign
(`FIGURE_FORMAT`, `src/client/web/js/dashboard-activity-figures.js`):

- **Historical** is the figure at the prices of the moment the
  rebalance or compound happened. It is stored with the entry's record
  and not worked out again. A Compound's is stored as the compound
  succeeds. A Rebalance's is stored a few minutes later, at the end of
  the scan pass that follows it, when the position's ledger holds its
  swaps (see below).
- **Current** is the same figure at today's prices. The browser works
  it out from the coins stored with the record, on every status answer,
  using the prices the server sends for the position
  (`pnlSnapshot.ilInputs`, the operator's price overrides applied).

A Rebalance entry's label reads "Impermanent Loss (-)/Gain (+):", and
both parts of its figures carry their sign, "-" for a loss and "+" for
a gain. A Compound entry's reads "Gain/Loss for Position:". The dollars
show with a plain "$" rather than the panels' "$usd", for room. A part
that rounds to zero shows no sign. A figure shows only when both its
parts are known, and a dash otherwise (`fmtFigure`, `fmtPct`, `fmtUsd`,
`src/client/web/js/dashboard-activity-figures.js`). An entry
whose record holds none of these figures shows "Figures: Not Recorded". Nothing rebuilds it on its own. Reload Current Position
rebuilds the position's records, the Activity Log's among them, and
reloads the page once its scan has finished. Re-scan Prices rebuilds
the compound list, working out from the chain the figures of each
compound that had none, and writes each compound's amount at the
prices of the moment it runs. As the last step of each scan of the
position on screen, on the status answer that first says the scan has
finished, the dashboard takes that position's Rebalance and Compound
entries off the log (`removePositionActivityEntries`,
`src/client/web/js/dashboard-activity-figures.js`, by the position's `poolKey`) and
the history pass draws them again from the records the scan left
(`src/client/web/js/dashboard-populate-history.js`): the figures, a Compound's
amount and its "(historical $usd)" mark, as the scan left them. No
answer before that one changes such an entry.

The log finds a position's entries by its pool key, which the status
answer carries only from a managed position's second data load. The
first brings the position's saved records, as the bot starts it; the
second brings its pair, fee tier and pool key, once the bot has read it
from the blockchain. So neither the live event check
(`src/client/web/js/dashboard-data-events.js`) nor the history pass draws a
managed position's Rebalance or Compound entries before the second
(`canDrawPositionEntries`): each is drawn with its position line and
filed under its pool. The history pass's own gate, which waits for a
running position's scan, could not hold this alone: while the bot
starts a position, its loop is not yet running.

Both formulas are in `src/lib/coin-value.js`, which
the dashboard bundles, so the browser and the bot work the figures out
with one formula.

### Rebalance: Impermanent Loss/Gain

The figure is the impermanent loss or gain the rebalance crystallized.
While an NFT is open and the price moves inside its range, its coins
shift: it sells the coin that rises and buys the one that falls. The
rebalance empties it, and its swaps trade those coins into the new
NFT's mix, so the shift can no longer reverse. The figure compares the
position's coins as the new NFT is minted against its coins as the old
one was, with the old NFT's fees and any money put in or taken out left
aside, all at one set of prices (`crystallizedIl`,
`src/lib/coin-value.js`). It is worked out from two parts, neither of
which needs the fees told apart:

- **the old NFT's shift**: every coin its liquidity gave back
  (`oldNftCoinsOut`, its `DecreaseLiquidity` events summed) less every
  coin that went into it (`oldNftCoinsIn`, its mint and each addition
  after it). Fees leave an NFT by `Collect` alone, so they are in
  neither;
- **the swaps' effect**: the position's own coins as the rebalance's
  last swap ended (`afterRebalance`) less those as its first began
  (`beforeRebalance`), with the coins that left between two tries
  (`leftBetweenTries`) put back, since no swap turned them into the
  second basket.

The event record keeps all five pairs of whole coins:

| Figure | What it holds | Where it comes from |
| --- | --- | --- |
| `oldNftCoinsIn` | Every coin that went into the old NFT: its mint and each addition after it | The position's ledger, for its own transactions (`intoPosition`, `coinsIntoNft`, `src/bot/rebalance-ledger-coins.js`); the Lifetime results, for additions another wallet paid for, the mint of an NFT sent here among them (`src/bot/lifetime-hodl.js`) |
| `oldNftCoinsOut` | Every coin the old NFT's liquidity gave back, with no fees in it | The old NFT's closed period in the epoch cache (`drained`, `src/bot/epoch-reconstructor.js`), which the epoch rebuild of the same scan pass reads from its `DecreaseLiquidity` events |
| `beforeRebalance` | The position's own coins as its first swap began, with any that came out of the position again before its last swap | The position's ledger (`rebalanceCoinsFromLedger`) |
| `afterRebalance` | The same coins as its last swap ended | The position's ledger |
| `leftBetweenTries` | Own coins that left between the first swap and the last, to another position or by hand; null when none did | The position's ledger |

Nothing reads the chain for the figure: the ledger, the epoch cache and
the Lifetime results already hold what the scans read. A rebalance
mints with the wallet's whole balance of the pool's two coins, and that
balance can hold more than the position's own coins: a deposit that
waits, and, of a coin two positions hold, the other position's coins.
So the coins around the swaps come from the position's LP Position
Accounting Ledger, which holds the position's own coins and no other
([LP Position Accounting Ledgers](#lp-position-accounting-ledgers)).

**The window.** A rebalance's entries are those after the last time
coins went into the position's NFT before this mint, and before the mint
itself. A rebalance does not always go through in one try. An attempt
can empty the NFT, swap, and stop: the price moved, or a swap or the
mint failed. The rebalance that later goes through, the bot's or the
owner's by hand, swaps again before it mints. The window holds every one
of those swaps, however long ago and whoever made them, and no other
position's.

**The position's own coins** are everything its ledger holds as the
window's first swap begins. Three kinds of entry change them between
swaps:

- coins that come out of the position again (`fromPosition`) join them;
- coins a swap or the mint uses from a deposit, from another position or
  from the coins in no ledger (`fromDeposit`, `fromAnotherPosition`,
  `foundInWallet`) are no part of them. A swap sells the position's own
  coins first, and what it buys is divided by how much of the coin sold
  each part gave. So money put in from outside carries its own share of
  the swap's cost, and never reads as a gain;
- coins that leave (`toAnotherPosition`, `goneFromWallet`) leave both
  parts in proportion to what each holds of that coin. The own coins'
  part counts as `leftBetweenTries` when it falls between two swaps.
  Coins that leave before the first swap are not in `beforeRebalance`,
  and coins that leave after the last swap change nothing.

**The figure**, at one set of prices, is the value of `oldNftCoinsOut`
less the value of `oldNftCoinsIn`, plus the value of `afterRebalance`
less the value of `beforeRebalance` with the value of
`leftBetweenTries` put back. That is its dollars, and over the value of
`oldNftCoinsIn`, times 100, its percent. Negative is a loss. An NFT that
never shifted, rebalanced with no swap, comes to zero.

An example with a shift. An NFT minted with 100 of each coin shifted
while open to 80 of token0 and 125 of token1, which its removal gave
back. The swaps turned those into 101 and 99 for the new NFT. At $2 and
$3, the shift is +$35 and the swaps' effect -$36: a loss of $1, -0.2%
of the $500 minted. The new mint holds one more of token0 and one less
of token1 than the old one did.

An example over two tries, at one dollar a coin. Position A is
WPLS/HEX and position B is WPLS/PLSX, in one wallet:

1. A's NFT was minted with 1,000 of WPLS and gives back the same 1,000.
   A's first try sells 500 of them for 490 of HEX, and stops.
2. B's rebalance mints with the wallet's whole WPLS, A's 500 included.
3. A's second try sells 245 of HEX for 240 of WPLS, and mints.

`oldNftCoinsIn` and `oldNftCoinsOut` are both 1,000 of WPLS, so the
shift is nothing. `beforeRebalance` is 1,000 of WPLS,
`leftBetweenTries` is 500 of WPLS, and `afterRebalance` is 240 of WPLS
and 245 of HEX. The 500 that stayed became 485, so the figure is a loss
of $15, -1.5% of the $1,000 minted. The 500 that went to B is in
neither position's figure: it is money taken out of A and put into B.

**When the figures are written.** A rebalance stores no figure as it is
made: the ledger holds its swaps only once the scan that follows has
read them. So its record is marked `figuresDue: true`
(`src/bot/bot-cycle.js`). A rebalance the event scanner reads fresh from
the chain, after a Reload or on a position's first scan, carries the
same mark (`src/bot/event-scanner.js`). At the end of each scan pass,
after its Lifetime scan has built the wallet's ledgers, `finishPassRebalanceFigures`
(`src/bot/bot-rebalance-figures.js`) finishes every marked record whose
mint the position's ledger is built to, its `lastBlock` being at or past
the mint block, and whose old NFT has its closed period in the epoch
cache, which the epoch rebuild earlier in the same pass brings up to
date:

- the coins come from the ledger, the epoch cache and the Lifetime
  results, as above;
- the prices come from this install's `app-data/rebalance_log.json`,
  with the operator's price overrides applied (`applyPriceOverrides`,
  `src/bot/price-overrides.js`), else from the historical-price lookup
  at the mint block, which the epoch rebuild has usually cached already.
  The Historical figure is the formula at those prices
  (`src/bot/rebalance-activity-figures.js`).

The finished record goes into the pool's event cache
(`updateCachedEvents`, `src/bot/pool-scanner.js`), into the bot's list of
the position's events, and out with the next status answer.

**A record that stays marked.** The pass that follows a rebalance can
end with the position's ledger not yet built to the mint: its rebalance
history was not read, so no build ran, or its build failed on a read of
the chain, wrote nothing because a ledger changed while it ran, or
waited for a managed position with no records yet
([How the Ledgers Are Built](#how-the-ledgers-are-built)). The record
then stays marked, and the log says how many wait. So does a record
whose old NFT has no closed period in the epoch cache yet, as when the
epoch rebuild could not read that NFT's history; the log says so apart.
Only a pass of that position finishes its records, so the
timer that starts a position's scan again runs one while a record waits
(`rebalanceFiguresDue=true`, `_needsLifetimeRescan`,
`src/bot/bot-loop.js`; every `poll.lifetimeRescanCheckMs`, half an hour
as shipped). A price lookup that throws leaves the record marked for
the next pass too.

**A record finished with dashes.** A price that does not come back
finishes the record with its Historical figure null and its coins
stored, so its Current figure still shows. A ledger built past the mint
that holds no mint of the new NFT finishes it with every figure null,
and the log says so. So does an old NFT's period that does not hold the
coins its liquidity gave back, keeping the swaps' coins. The Activity Log shows a null figure as a dash.
Neither is asked for again on every pass. Reload Current Position reads
every event again and builds the wallet's ledgers again, so each record
is marked once more and worked out again from the new ledger.

**A record with no figure, for more than one position in the pool.**
LP Ranger keeps one open position in a pool: a rebalance empties its
NFT before it mints the next. The figure rests on that. It sets what
went into the old NFT against what came back, with the swaps' effect on
all of the position's own coins, so it says what a rebalance
crystallized only while those coins are in one NFT at a time. An owner
can open a second NFT in the same pool by hand while the first still
holds its coins. A figure for a rebalance with such an NFT would set a
swap of several NFTs' coins against what went into one of them. So none
is worked out. Its record is finished carrying
`moreThanOnePositionInPool: true`, with every figure null, and the
Activity Log shows "(> 1 position per pool)" under the entry's label,
in place of its line of figures.

A record carries it when its old NFT or its new NFT was opened while
the NFT before it still held its coins. The position's ledger says
which were (`nftsOpenedBesideAnother`,
`src/bot/rebalance-ledger-coins.js`). Where an NFT is emptied before
the next is opened, coins come out of the position (`fromPosition`)
between the last time coins went into the one and the first time they
go into the next. An NFT whose first coins follow the coins before them
with nothing out in between was opened beside the NFT those went into.
Take NFTs 101, 102 and 103, each opened beside the one before, then all
three emptied and NFT 104 minted, then NFT 104 emptied and NFT 105
minted. The entries 101 → 102, 102 → 103 and 103 → 104 read
"(> 1 position per pool)". The entry 104 → 105 has its figure.

The check reads the ledger alone: nothing from the chain, no price and
no closed period. It is made each time the bot tries to work out an
entry's figure: once for most entries, and again for an entry whose
figure could not be worked out at the first try. An entry the check
catches is finished at once. The ledger is walked at most once in a
pass, however many entries are checked, and not at all when no waiting
entry's mint is within the ledger. The log names
the NFT that was opened and the one that still held its coins. The bot
decides it, and the dashboard only shows it (`figuresView`,
`src/client/web/js/dashboard-activity-figures.js`).

The check tells an NFT opened beside another only by coins that did not
come out. Coins that came out of the position for another reason before
the second NFT was opened, as fees its owner collected by hand, read
the same as an emptied NFT, and that entry keeps its figure.

**A figure not shown, for a loss of more than 10,000%.** A Rebalance
entry whose Current or Historical percent is a loss of more than
10,000%, which is a percent below -10,000%, shows "(likely > 1 position
per pool)" under its label, in place of its line of figures. A loss
that size almost never comes from one rebalance of one position. Its
usual cause is a pool that held more than one of the wallet's positions
in a way the ledger check above does not read. That leaves a swap of
several NFTs' coins set against the little that went into one of them,
and what the swap cost, at the rebalance's own prices, is then many
times that little. A gain keeps its figure, whatever its size.

The dashboard decides it, each time it draws or refreshes an entry,
from the two percents it is about to show (`_rebalanceView`,
`src/client/web/js/dashboard-activity-figures.js`; the limit is
`LIKELY_MORE_THAN_ONE_LOSS_PCT`). The server takes no part: the record
keeps its figures as they were worked out, and holds no mark for this.
So the text shows for a record of any age, with no reload, and the
bot's log line for a finished entry still states the Historical figure.
A record that carries `moreThanOnePositionInPool: true` reads
"(> 1 position per pool)", whatever percent it holds.

Exactly -10,000% is within the limit. A figure that is not known is not
beyond it. The Current percent follows today's prices, so an entry near
the limit can change between its figures and the text as prices move.

**What a rebalance still reads of the wallet.** A rebalance reads the
wallet's balance of the two coins three times as it goes, before the
drain, after it and just before the mint, because its swaps and its
mint work with that balance (`walletReadings`,
`src/bot/rebalancer-execute.js`). The readings go into the rebalance log
as what LP Ranger read at the time. No figure is worked out from them.
A rebalance that found its NFT already empty also keeps the wallet as it
began (`atStart`). That is how the step that records it knows to put in
what the NFT gave back at its drain as the coins collected, for the
closing period's exit value (`applyEarlierDrain`,
`src/bot/earlier-drain.js`).

### Compound: Gain/Loss for Position

The figure is the fees the compound collected, as a share of the
position right after it, and their dollars. The fees and the deposit
are different coins:
the deposit takes only what fits the range, leaving the rest in the
wallet, and a ratio swap can sweep in coins that were already there.
Using the fees keeps a deposit the owner made from counting as a gain.

Within one NFT, at one set of prices, value is proportional to
liquidity. So the share is the fees' value times the liquidity the
deposit added, over the deposit's value times the NFT's liquidity after
the deposit, times 100, and no snapshot of the position is needed
(`src/bot/compound-activity-figures.js`). A compound records
`feesCollected`, in whole coins, `historical.percentGainForPosition`,
and the fees' dollars at its prices, `historical.feesUsd`, the moment it
succeeds (`recordCompound`, `src/bot/bot-cycle-compound.js`). A figure
it cannot work out is null, as is one without a price for each coin,
and the compound is recorded all the same. Current is `feesCollected`
at today's prices, over the position's value today and in dollars. A
record with no `feesUsd` has its Historical dollars from its fee coins
at the prices it holds beside them (`price0`, `price1`), which a record
the bot wrote as the compound happened keeps.

**A rebuild of the compound list** works the figures out for every
compound it finds. A rebuild runs on Reload Current Position, Re-scan
Prices, a position's first lifetime scan, and a reclassify request
(`_classifyAllCompounds`, `src/bot/bot-recorder-lifetime.js`). The collect
is the NFT's latest `Collect` within one span of `getLogsChunkSize`
blocks before the deposit, with no other deposit after it
(`collectBeforeDeposit`, `src/bot/nft-move-rules.js`). A deposit with no
such collect is the owner's own coins, and its figure is 0%. The
liquidity before the deposit is the running total of the NFT's events.
The prices are those at the deposit's block, through the historical-price
cache, which keeps each under its block (`compoundPricesFor`). The price
services are asked in the operator's order (see **Historical Prices**):
GeckoTerminal's minute candle for the deposit's moment and, with a
Moralis key stored, Moralis at that block. Two compounds on one day are
two lookups. A price lookup
that fails, or finds a price for only one coin, gives no figure. The
entry then keeps the figure it already held, from an earlier rebuild
(`_chainOrEarlier`), since Re-scan Prices reads past the price cache
and a failed lookup there is no reason to forget a figure. An entry
that held none stays null, and the next rebuild works it out again.

The rebuild keeps what the chain cannot supply. A compound the bot
recorded when it happened, trigger `auto` or `manual`, keeps its
trigger and figures, matched by transaction. A figure it recorded as
unknown, for want of a price at the time, is worked out from the chain
like any other, at the deposit's block, keeping the trigger; a lookup
that again answers nothing leaves it unknown. One the bot recorded after
the rebuild's chain read began stays in the list, since the read could
not have seen it. A compound found only on the chain gets trigger
`unknown`, and the Activity Log shows it with no marker.

A Compound entry's $usd amount (`usdValue`) is the deposited coins at
the prices of the moment its record is written. The bot's own record of
a compound keeps those prices (`price0`, `price1`), and the Activity Log
marks such an amount "(historical $usd)" (`src/client/web/js/dashboard-compound-log.js`).
A rebuild writes every entry's amount at the prices it is handed,
today's, with the operator's price overrides applied as the poll applies
them (`_readCurrentPrices`, `src/bot/bot-recorder-lifetime.js`), and without
prices (`_entryOf`), so its entries show no mark: a compound the bot
recorded loses its mark, and its amount is the rebuild's. When the scan
has no price for a coin, the amount it would write counts only the other
coin, so an entry keeps its amount and the prices it was worked out at,
mark and all (`_amountOf`). A compound recorded during the rebuild's
chain read is kept as recorded, mark and all.

Because the rebuild needs the old list, Reload Current Position and
`npm run clear-blockchain-scan-cache` leave `compoundHistory` in place
([POST /api/position/reload](#post-apipositionreload)).

### One Entry per Transaction

The dashboard keeps one record of the Rebalance and Compound entries
the Activity Log shows, keyed by kind and transaction hash
(`src/client/web/js/dashboard-activity-figures.js`). It is JavaScript state, never
read back from the page. `act()` (`src/client/web/js/dashboard-helpers.js`) draws
no entry the log already shows: the live-event check and the history
pass can both reach one rebalance or compound, and switching positions
runs the history pass again. The same record is how each status answer
brings Current up to date, and fills in an entry drawn while its
figures were due. Each entry in it also carries its position's
`poolKey`, which is how the end of a scan takes that position's entries
off before the history pass draws them again; an entry with no
transaction hash is kept under a key of its own, so it comes off too
rather than gaining a copy at each redraw. The log forgets an entry
when it trims it, and every entry when it is cleared.

A Rebalance entry names what started the rebalance, (Out of Range),
(Manual) or (Residual Cleanup), from its record's `trigger`, in the one
wording both paths draw it with (`src/client/web/js/dashboard-rebalance-log.js`).
The bot puts `trigger` on its own event list and on the pool's event
cache (`_buildEventEntry`, `src/bot/pool-scanner.js`), so the label survives
a page reload and a redraw. A rebuild of the event list from the chain
cannot know it; when the finishing step finishes such an event, it takes
`trigger` back from this install's rebalance log
(`loggedRebalanceFigures`, `src/bot/rebalance-activity-figures.js`), which
has kept it for every rebalance. A rebalance this install did not make
names nothing.

`util/bookkeeping` finds a compound's transactions on the chain for its
reports too, so the rule that pairs them, `collectBeforeDeposit`, is in
`src/bot/nft-move-rules.js`, which both use. The rule for a rebalance's
drain is the report's alone (`drainBefore`,
`util/bookkeeping/coins-in-transactions-on-wallet/chain.js`): a Rebalance
entry's figures come from the position's ledger, which needs no search
for the drain.

### Limitations of the Figures

- A swap of a position's two coins is taken as the position's own: its
  two coins name it
  ([Which Entries a Transaction Makes](#which-entries-a-transaction-makes)).
  So a swap of those two coins that you make by hand, between two of a
  rebalance's tries, counts in that rebalance's figure.
- An entry keeps the figures it was finished with until Reload Current
  Position works it out again from the ledger.

### Current Pair Only

The Activity Log's title row holds a "Current Pair Only" box, just left
of its circle-i (`src/client/web/js/dashboard-activity-filter.js`).
Ticked, the log shows only the Rebalance and Compound entries of the
pair of the position on screen, its two coins and fee tier, across its
whole chain of positions, so the losses its rebalances took and the
gains its compounds made read together. Every other entry hides:
another pair's, one about no pair (such as Dashboard Ready), and one
about the pair that is no rebalance or compound (such as a switch to
one of its positions). Unticked, every entry shows.

An entry's pair is the pool the log files it under to keep its figures
up to date (`activityEntriesOfPool`,
`src/client/web/js/dashboard-activity-figures.js`): the pool key its
position's status names, which the server sends with a managed
position's second data load (`attachPoolKeys`,
`src/bot/position-states.js`). The history pass draws only the position
on screen, so an entry it draws from a status that names no pool key, as
an unmanaged position's does when the browser's rebalance cache gives it
entries, is filed under the pool on screen (`_filedUnder`,
`src/client/web/js/dashboard-populate-history.js`). The pool on screen is
the one `_poolKeyOf` builds for the position (`dashboard-manage-ui.js`,
with `poolKey` from `src/lib/pool-key.js`, the server's own), and the
entry point hands it to the filter (`injectActivityPoolInView`,
`dashboard-init.js`): `act()` loads the filter, and the position store
loads `act()`, so the filter cannot load the store itself.

`act()` draws a new entry hidden when the box hides it
(`activityPairFilterHides`), and each status answer shows and hides the
whole log again (`applyActivityPairFilter`, called by
`updateDashboardFromStatus` in `src/client/web/js/dashboard-data.js`).
The log keeps every entry across a switch of position, and the live
event check draws every managed position's entries whichever is on
screen, so that answer is what brings the new pool's entries into view
after a switch. A hidden entry stays in the log and counts toward its
cap (`activityLogMaxEntries`); while the box is ticked, the cap trims
the oldest entry of another pair first (`activityEntryToTrim`), so the
pair on screen keeps its history, and its own oldest goes only when no
other is left. The browser keeps whether the box is ticked
(`9mm_activity_pair_only` in localStorage), so a reload shows the log as
it was left; the entry point ticks it as it starts
(`restoreActivityPairFilter`). An entry the box hides carries the
`hidden` attribute; `.ai[hidden]` in `src/client/web/css/style.css` puts
back the hiding that the entry's own `display` rule would override.

---

## Per-NFT Scan Windows

[Lifetime History Lookback](#lifetime-history-lookback) bounds the scan
for **rebalance events**, which are per *pool*. A second family of scans
is per *NFT*: the
`IncreaseLiquidity` / `Collect` / `DecreaseLiquidity` history behind
compound detection, HODL baselines and lifetime P&L. Those run once for
every NFT in a position's rebalance chain, so a long chain multiplies
whatever the per-NFT window costs.

Every such scan is floored at the NFT's own mint block, taken from the
rebalance events the caller already holds. **No extra RPC call is made
to derive it.** An NFT cannot emit any of those events before it
exists, so every block before its mint is a guaranteed-empty walk.

**There is no upper bound. Every scan runs to the chain head.**

An upper bound could only come from the app's inferred succession, and
that inference is not sound enough to bound a scan with. `pairTransfers`
reads consecutive mints as successive rebalances, which holds only when
every mint in the pool *is* a rebalance. A dust mint — a failed or
partial rebalance, or a manual action — is indistinguishable from a
real one in the Transfer log, so the NFT it appears to replace can still
be funded and drain later.

Bounding there truncates the scan, and the loss is silent in both
directions it can land:

- an NFT whose drain falls past the bound returns **zero** Collects, is
  reported as "incomplete data", and its epoch disappears from the
  Per-Day P&L table;
- an NFT that compounded mid-life returns the **compound's** Collect,
  which `_supplementExitFromChain` then reads as its exit value.

`src/bot/nft-mint-blocks.js` owns the floor rule:

| Function | Answers |
| --- | --- |
| `mintBlocksByTokenId(events)` | tokenId → mint block |
| `nftScanFrom(mints, id, sharedFloor)` | where one NFT's scan starts |
| `nftScanFromBlock({mintBlock, sharedFloor})` | the same, for a caller holding the block rather than the events |
| `chainScanFloor(events, poolFloor)` | the floor for the chain's oldest NFT |

Three rules within that module decide correctness:

- **A repeated id resolves to the *earliest* block.** A floor above an
  NFT's first event drops those events from the scan, and the caller
  reads the short result as "the event never fired". Erring wide costs
  only time.
- **`nftScanFrom` combines with `Math.max`, not by replacement.** The
  shared floor is the pool's floor: its creation block, or a later
  bound such as the chain's first mint. An NFT has no events before its
  own mint, and the scan reads nothing before the floor. So the later of
  the two is the one to use.
- **The chain's oldest NFT has no mint block in the events**, because it
  appears only as an `oldTokenId`. `chainScanFloor` supplies one: it
  raises the pool's creation block to `events.firstMintBlockNumber`, the
  chain's own first mint as resolved by the event scanner. No NFT in the
  chain predates that block. On a pool older than the wallet's first
  deposit this is the difference between that NFT's scan and every
  other's.

  That NFT also needs its own mint date, for the opening row of the
  Per-Day P&L table, and `_applyFirstMint` in `src/bot/position-history-apply.js`
  takes it off the events array rather than reading chain. Two fields
  can supply it, and both are gated on a token id:

  | Field | Records | Names the chain's first NFT |
  | --- | --- | --- |
  | `chainFirst*` | earliest arrival that was a **mint** | always |
  | `firstMint*` | earliest arrival of **any kind** | only when no NFT arrived by transfer |

  `resolveChainFirstMint` produces the first pair; it is pure, because a
  direct mint needs no follow-back — the arrival *is* the mint.
  `resolveFirstMintWithForeign` produces the second, for Lifetime Days,
  and follows a transferred-in NFT back to its true mint.

  The id gates are what keep the two apart. `pairTransfers` builds the
  chain from mints only, so an NFT that arrived by transfer is never a
  link in it — and on such a pool `firstMint*` names a different NFT
  entirely. Using its block would date the chain's first NFT from
  another NFT's mint. `chainFirst*` is preferred because its id always
  matches; `firstMint*` is the fallback for a cache that holds no
  `chainFirst*`, and a mismatch on both falls through to
  `supplementMintFromChain`.

### Cost

Every RPC request in the process is released by the global request queue
(see
[RPC Request Pacing and Log Chunking](configuration.md#rpc-request-pacing-and-log-chunking)),
so a scan's wall-clock time is its request count times the queue's
interval: 222 ms as shipped, about four and a half requests a second.
Chunk width is `getLogsChunkSize`, 9,000 blocks as shipped.

For a 132-rebalance chain in a pool created two years before the first
deposit, reading all three event types, as the lifetime scan does:

| Window | Chunks | ~133 NFTs |
| --- | --- | --- |
| pool creation → head, per NFT | 954 each | ~23 hours |
| NFT mint → head, per NFT | up to 168 each | hours |
| **chain's first mint → head, once** (what runs) | 168, shared by every NFT | minutes |

The batched read carries at most 100 ids per filter, so 133 NFTs take
two id groups. That makes 168 chunks × 3 event types × 2 groups, or about
1,000 requests. At the queue's rate, with nothing else in the queue, that
is nearly four minutes. Measured times are under
[One read per pass](#one-read-per-pass).

An upper bound would cut the per-NFT walk to one or two chunks per
retired NFT, but no sound upper bound exists — see above. Reading the
chain in one batch gets the same saving without one: each block is read
once for the whole chain, rather than once for every NFT minted before
it.

### Batched chain reads

Every read of a whole chain is one pass, not one pass per NFT. Two
places read a chain, both through `scanChainNftEvents`
(`src/bot/nft-events-batch.js`):

| Reader | Events | NFTs | Serves |
| --- | --- | --- | --- |
| `fetchAllNftEvents` (`src/bot/bot-recorder-scan-helpers.js`), prepared by `prepareLifetimeRead` | all three | the whole chain | the bot's lifetime scan — Fees Compounded, lifetime HODL, deposit — and epoch reconstruction in the same pass |
| `scanChainCollectAndDrain` (`src/bot/position-history-scan-helpers.js`) | `Collect`, `DecreaseLiquidity` | closed NFTs not already in the epoch resume buffer | epoch reconstruction, when nothing else in its pass reads the chain |

The unmanaged view's `_detectCurrentNftValues`
(`src/bot/position-details-compound.js`) is not a chain reader: it scans the
one NFT being looked at (see [Call sites](#call-sites)).

The filter OR-matches every token id in the chain — `tokenId` is the
first indexed parameter on all three events, and a topic slot accepts an
array. The request covers the union of the NFTs' windows, from the
lowest floor in the set to the head; the node does the filtering, so the
same logs come back in one response set rather than one per NFT. A
reader names the event types it uses (`eventNames`) and pays only for
those, since each type is a full pass over the union.

Moving token identity from the request to the response is what needs
care, and five rules carry it:

| Rule | Why |
| --- | --- |
| Logs are partitioned by `topics[1]`, not decoded first | Routing must not depend on the ABI being right about the unindexed fields |
| Each NFT's logs are re-floored to its own window | The union request starts below most NFTs' floors; without this the batch returns events a per-NFT scan excludes |
| Each NFT's logs are sorted into chain order | `classifyCompounds` reads an NFT's FIRST `IncreaseLiquidity` as the mint deposit, and the exit value is an NFT's LAST `Collect` |
| Every requested id gets an entry, and `eventsFor` throws for one that was not requested | A missing key would otherwise read as "no history" — a closed epoch with no fees |
| An entry carries only the event types fetched | A consumer reaching for a history nobody requested fails on `undefined` instead of reading `[]` as "never happened" |

The head is resolved once for the whole batch. The id list is split into
groups of 100, so no request carries more than 100 ids in its topic
array, however long the chain.

Each reader prepares its read before anything consumes it, from the same
inputs its consumers use:

- **Epoch reconstruction** gets its histories before building any
  epoch, for exactly the NFTs the loop will fetch — from the pass's
  shared read when there is one (below), otherwise from its own. Each
  NFT's slice reaches `getPositionHistory` as `collectAndDrain`.
  Omitting that option — the single closed-position history route —
  reads the one NFT on its own; `null` means the chain read was
  unusable, and is never replaced by a per-NFT read.
- **The unmanaged view** reads no chain. It shows no Lifetime panel and
  no Per-Day P&L, so it has nothing a whole-chain history would answer.
  `_detectCurrentNftValues` reads the one NFT being looked at, floored
  at that NFT's own mint block, for the Current panel's Fees Compounded
  and Gas; where those coins are already on disk, `savedNftCompoundedUsd`
  answers without any scan. The pool's Transfer scan still runs — it is
  what the Rebalance Events table is built from, and it is a different
  read from the per-NFT walk.

#### One read per pass

A scan pass can need the chain's history twice: epoch reconstruction
wants Collect and DecreaseLiquidity for the closed NFTs, and the
lifetime figures want all three event types for every NFT. The first is
a subset of the second, so when the lifetime read is going to be made
in that pass, reconstruction takes its histories out of it
(`collectAndDrainOf`) rather than making its own. A read shared this way
is made once however many consumers ask (`shareRead`). A Rebalance event
waiting for its Activity Log figures asks for none: its figures come
from the position's ledger
([Activity Log Figures](#activity-log-figures)).

- **The bot.** `_scanAndReconstruct` asks as soon as the event scan has
  found the chain (`prepareSharedRead`, `src/bot/shared-chain-read.js`).
  When the lifetime scan will read (`lifetimeScanPlan`), the pass
  prepares the read (`prepareLifetimeRead`,
  `src/bot/bot-recorder-lifetime.js`) and hands it to reconstruction; the
  lifetime scan then uses the same read. When the read runs, it looks up
  the pool's creation block and decides whether the resume buffer can
  still be trusted, and whether to use it at all: a read that runs while
  the plan finds no lifetime figures to work out uses none. The lifetime
  scan's success releases the buffer, and such a read can run after
  that, so one it refilled would stay held into a later scan.
- **The unmanaged view.** Nothing to share: it builds no epochs, because
  it renders no Per-Day P&L, and reads no chain.

Three rules keep the sharing sound:

| Rule | Why |
| --- | --- |
| Reconstruction shares only a read another step will want | Otherwise it pays for a third event type and the live NFT to save nothing; with nothing else reading, its own two-type read is cheaper |
| A shared read covers each NFT's whole history | Reconstruction values each closed NFT over its whole life. A lifetime read always starts from the pool's creation block, lifted to the chain's first mint. That holds even if every figure is saved after the read was prepared. `test/bot-recorder-lifetime-share.test.js` pins it for every state |
| The lifetime scan reuses the pass's read only for the chain it was prepared for (`chainSignature`: the live NFT, every NFT with its mint block, and the chain's first mint) | Reconstruction can run long enough for a manual rebalance to land. A read prepared before it describes a chain that no longer exists, so the scan reads afresh and logs why |

A batch succeeds or fails as a unit, and each reader decides what a
failure means:

- **Lifetime scan** — the resume buffer stores nothing from a failed
  read, and the retry asks for every NFT not already buffered.
- **Epoch reconstruction** — every NFT in the pass takes its history as
  unknown, the same answer a failed per-NFT read gives. An NFT whose
  exit value and fee the rebalance log already holds still builds; the
  rest are skipped, and the short history schedules another attempt.
- **A shared read** — the failure is not kept, so the next consumer in
  the pass or request makes its own attempt rather than inheriting it.

That is affordable because a chain costs minutes, and because transient
RPC failures are retried per request beneath the batch.

Measured reading every NFT in a chain for the lifetime scan, at the
default request pacing:

| Chain | Batched | One pass per NFT |
| --- | --- | --- |
| 40 NFTs | 3.6 min | 1 h 56 min |
| 133 NFTs | 6.5 min | 5 h 30 min |

`test/nft-events-batch.test.js` pins that a batched read returns, for
every id, what a per-NFT scan returns, and
`test/position-history-scan-chain.test.js` pins the same for each
closed NFT's Collect and DecreaseLiquidity history.

### Call sites

The two chain readers in the table above each hand the batch the
chain's mint blocks, so every NFT is floored at its own mint.

Three places read a single NFT, floored at that NFT's own mint:
`src/bot/bot-pnl-current-nft.js` and `_detectCurrentNftValues` in
`src/bot/position-details-compound.js` read the current NFT, and
`src/bot/position-history.js` reads a closed position looked at on its own.
The last takes its floor from `result.mintBlockNumber`, which
`supplementFromEvents` fills from the rebalance events before any scan
runs.

A fourth reads a single NFT's newest events only. A rebalance that found
its NFT already empty takes that NFT's final `Collect` from a read of
its newest `Collect` events
(`src/bot/earlier-drain.js`; see
[Sequence View](#sequence-view), "A rebalance that finds the NFT already
empty"). It has the same floor, the NFT's mint
when the position's rebalance events name it and the pool's floor
otherwise, and the same head. It walks the windows from the head down
and stops at the first that holds one (`fetchNewestNftEvents`,
`src/bot/nft-events-batch.js`), because it runs while the rebalance lock
is held and the event it wants is the newest. Its floor is reached
only for an NFT that has no `Collect`.

`test/nft-scan-floor-coverage.test.js` enforces this. It identifies a
per-NFT scan two ways — by helper name (`scanNftEvents`,
`detectCompoundsOnChain`, `scanCollectAndDrain`,
`scanNewestCollect`, and `scanChainNftEvents`,
`fetchChainNftEvents` and `fetchNewestNftEvents` in the batch module)
and by shape, where a
chunked scan whose `label` interpolates a `tokenId` is per-NFT whatever
the helper is called. The shape detector is what covers a helper the
list does not yet name. Each matched file must either require
`nft-mint-blocks.js` or hold an entry in the test's `EXEMPT` map giving
the reason. Each chain reader must also pass the chain's mint blocks to
the batch; an empty map would floor every NFT at the shared floor.

`src/bot/compounder.js` is exempt because it defines the single-NFT scan and
leaves the floor to its caller. Three files are exempt because they
search *for* a mint block and so cannot be bounded below by one:
`src/bot/event-scanner-mint-lookup.js`, which instead stops at the first
chunk that yields a hit, `src/bot/hodl-baseline.js` and
`src/bot/position-history-mint.js`.

### The dashboard does not scan a position the bot owns

The dashboard's unmanaged-details path computes the same per-NFT
history the bot computes for a position it manages. Running both is two
full passes over every NFT in the chain, so the dashboard suppresses its
fetch for a managed position.

`shouldSkipUnmanagedFetch()` in `src/client/web/js/dashboard-unmanaged.js` is the
decision, consulted from `flushPendingUnmanagedFetch()`. It takes two
inputs and suppresses only when **both** hold: a `/api/status` response
has landed, and that response reports the position as managed.

`hasPolled` is required because `isPositionManaged()` reads a Set that
is restored from `localStorage` on page load for instant badge render.
Before the first response arrives that Set is a carry-over from a
previous session, and the bot may have retired the position while
the page was closed. Suppressing on it would leave a genuinely
unmanaged position with nothing to populate its KPIs.

After the first response the value is authoritative. The status
answer's `managedPositions` (built by `src/bot/managed-positions.js` for
the bot's status report; `src/server/handle-api-status.js` sends it) is the union of live bot
loops **and** positions whose saved status is `running` but whose loop
has not started yet, so a position the bot is about to pick up already
reads as managed. This matters because the bot starts positions on a
stagger, and the fetch flush fires at wallet unlock.

---

## Client-Side URL Routing

The dashboard uses Navigo (pushState-based router, ~5 KB) for bookmarkable,
shareable URLs that reflect the active wallet and position.

### URL Structure

The first segment is the active chain's key in `chains.json`
(`activeChainId()`): `pulsechain` on PulseChain, `pulsechain-testnet` on
the testnet.

- `/` — Root (no state)
- `/<chain>/:wallet` — Wallet loaded, no position selected
- `/<chain>/:wallet/:contract/:tokenId` — Specific NFT position deep-link

Example:
`/pulsechain/0x1111111111111111111111111111111111111111/0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2/157149`

### SPA Catch-All

The server serves `index.html` for any extensionless GET path that doesn't
match a known API route or static file. Paths with file extensions (e.g.
`.js`, `.css`, `.woff2`) that don't match a real file return 404. This
allows Navigo to handle routing on the client side after page load.

### Deep-Link Resolution Flow

A position's url is looked up in the list of the wallet's positions that
the browser has saved. A new browser, a private window or one just after
Clear Local Storage & Cookies has none until its first scan of the wallet
is answered, and a url that names another wallet empties the list as the
page asks for that wallet (`clearAllPositionState`,
`src/client/web/js/dashboard-wallet.js`).
Opened with no list, at a position's url, the page starts nothing.
One dialog says that LP Ranger first needs to initialize itself, to wait
until the badge reads Synced, and then to open the url again. OK, Close
and Escape all load the dashboard at `/`. While the server holds no
wallet there is nothing to wait for: Wallet Setup opens instead, and the
url leaves the address bar.
([`src/client/web/js/dashboard-position-url-notice.js`](../src/client/web/js/dashboard-position-url-notice.js))

In a browser that has the list:

1. Navigo parses wallet, contract, tokenId from the URL path.
2. If the wallet matches the loaded wallet → search posStore for the tokenId
   → activate if found.
3. If the wallet is not yet loaded → store as a pending route target,
   resolved after wallet import or server restore.
4. If the position is not in the store → trigger `scanPositions()` and look
   again when it finishes. A scan asked for while one runs gets that
   scan's result, so the running scan is waited for, not raced.

### URL Updates

When the user selects a position or imports/clears a wallet, the URL bar is
updated via `router.navigate()` with `callHandler: false` (no page reload,
no re-triggering of route handlers). Addresses are written in EIP-55
checksum form, and an address a link brings in, in any case, is put in
that form as the route reads it (`_toChecksum`).

Source: [`src/client/web/js/dashboard-router.js`](../src/client/web/js/dashboard-router.js)

---

## Shared Help Copy

Some help text has to appear in two places at once: a circle-i dialog,
beside a setting in Bot Configuration or on a dashboard card, and the
corresponding section of the User Manual that GitHub Pages publishes. Written twice, the two drift on
the first copy-edit — and the Telegram alert links readers to the
published page, so a stale manual is what the operator reads when
something has already gone wrong.

[`src/lib/shared-help-content.json`](../src/lib/shared-help-content.json)
is the single source. Two consumers read it and neither holds its own
wording:

- [`src/client/web/js/param-help-content.js`](../src/client/web/js/param-help-content.js)
  imports it for the in-app dialog. The import needs the
  `with { type: "json" }` attribute — esbuild bundles a bare JSON import
  happily, but Node's native ESM loader, which the test suite uses to
  import the module directly, rejects it with
  `ERR_IMPORT_ATTRIBUTE_MISSING`.
- [`scripts/build-manual-content.js`](../scripts/build-manual-content.js)
  renders it into `src/client/web/help-and-user-manual.html` between per-entry
  marker comments, on every build of the front end
  ([The Build](#the-build)) and every `npm run lint`:

```html
<!-- HELP:inIlGuard:START -->
...generated, do not edit...
<!-- HELP:inIlGuard:END -->
```

An entry with a `manualHeading` renders as a whole section: an `<h2>`
whose id is its `manualAnchor`, then an `<h3>` and a paragraph for each
of its sections, as the Impermanent Loss Guard's (`inIlGuard`) does. An
entry without one renders as its sections alone, for part of a section
the manual writes by hand around the markers. The Activity Log's
"Historical and current prices" (`activityLogPrices`) is one: the
Activity Log's circle-i shows it after its own section.

The manual is rewritten in place rather than generated as a separate
artifact the way `build-disclosure-content.js` does, because it is a
hand-written document that the Pages build copies verbatim — the
rendered section has to live in the file itself. The build is
idempotent: run again with nothing changed, it leaves the file alone.

Two deliberate failure choices:

- A key in the JSON with no matching markers in the HTML is an **error**,
  not a silent skip. That combination means someone added shared copy
  expecting it in the manual, and it would never appear.
- Help entries are selected by **shape** — an object carrying a
  `sections` array — not by a naming convention. The file also holds
  `_comment` keys and `manualBaseUrl`, which a filter on names would
  sweep in and crash the build on.

`manualBaseUrl` plus an entry's `manualAnchor` is also where
[`src/bot/il-guard.js`](../src/bot/il-guard.js) builds the deep link its Telegram
alert carries, so the anchor exists in exactly one place. That read is
in a try of its own. A missing or malformed
`src/lib/shared-help-content.json` is told as every file failure is
(`src/lib/file-problem.js`), which stops LP Ranger once a rebalance or
compound under way has finished; an alert sent meanwhile carries no
link. Left uncaught, the same error would take `bot-cycle` down at once.

### Figures the help quotes

Help quoting a setting's default, range or timing reads the number the
install runs on rather than repeating it, so the copy follows the
setting whether a release or the operator changes it.
[`src/lib/help-figures.js`](../src/lib/help-figures.js) works out one table of
named figures, plain text worded for a sentence ("15", "4 hours",
"10m → 20m → 40m → 80m"), and the copy's worked examples, such as the
Impermanent Loss Guard's and the NEAR LIMIT badge's, so those stay true
when their values change. The chain and its aggregator are named the
same way, from chains.json, so no help names a chain or aggregator it
was written for. A chain with no aggregator is worded apart: the
dialogs branch on an empty `aggregatorName`, and the manual's prose,
which cannot, quotes `aggregatorInUse`, which reads "none" there.
Whether a chain has one is
[`src/lib/aggregator-in-use.js`](../src/lib/aggregator-in-use.js)'s answer,
the same one the swap and the "Route:" badge act on.

The order the price services are asked in is quoted the same way. The
table holds each of the two rankings as a list of names
(`currentOnlyPriceServices`, `currentAndHistoricalPriceServices`), and
the place each service is asked in, for a price now and for a past price
(`priceNowPlaceDextools`, `pastPricePlaceCoingecko` and the rest, each
named after its service). The manual's Price Service Priorities table is
built on them. They state the default order, as every figure states a
default: the shipped ranking, or the operator's copy of
`bot-config-defaults.json`. An order saved in the Price Services dialog
is in `bot-config.json`, and the dialog is where it shows.

[`src/server/resolved-settings.js`](../src/server/resolved-settings.js) resolves the
values on the server in the bot's order: the shipped file, the
operator's copy in `app-config/user-configurable/`, then `.env` (from
`src/lib/config.js`) where it can set one. Ranges come from the shipped
`setting-bounds.json` alone, since a range an override could widen would
bound nothing. The slippage confirmation tiers and the NEAR LIMIT
threshold are the values the server sends the page (see
[The Dashboard's Three Settings Files](#the-dashboards-three-settings-files)).
`GET /api/help-figures` returns the table with the Bot Configuration defaults
behind it, the same ones `GET /api/bot-config-defaults` returns, so the
inputs and their Default buttons agree with the help.

The figures reach the copy three ways:

- **Shared copy** in `shared-help-content.json` writes
  `{{figure:name}}`, which both consumers fill; the manual's build puts
  it inside a `<span data-figure="name">`.
- **The manual's own prose** wraps each figure in
  `<span data-figure="name">…</span>`. The manual build writes the
  shipped figures in, and the GitHub Pages copy keeps them. The copy the
  app serves loads the build's bundle of
  [`src/client/web/js/dashboard-manual-figures.js`](../src/client/web/js/dashboard-manual-figures.js),
  which rewrites the spans from `GET /api/help-figures`; the Pages build
  drops that tag.
- **The dashboard's static help** in `index.html` holds empty
  `<span data-figure="name"></span>` elements, filled by
  [`src/client/web/js/dashboard-help-figures.js`](../src/client/web/js/dashboard-help-figures.js)
  once the server answers. It asks at startup, again until answered,
  without holding startup up. A dialog builds its copy from the same
  table when it opens, and does not open before the answer. The Doubling
  Trigger Window label reads the defaults that came with it.

A name the table lacks stops the manual build, and a test checks every
name in the dashboard's markup.

---

## Development Tools

All dev tools are available via npm scripts — no `npx` needed.

**The npm scripts themselves are documented in
[`docs/npm-project-commands.md`](npm-project-commands.md)**, which is the
single place every command, flag and example lives:

| You want to | Go to |
| ----------- | ----- |
| Build, start, or stop | [Lifecycle Commands](npm-project-commands.md#lifecycle-commands) · [Stopping a Running Install](npm-project-commands.md#stopping-a-running-install) |
| See your edits in the browser as you make them | [See Your Edits as You Work](../README.md#see-your-edits-as-you-work), in the README |
| Lint, test, or run the full gate | [Test](npm-project-commands.md#test) |
| Know what a gate writes to before you Ctrl-C it | [Before Running Any Lint or Test Command](npm-project-commands.md#before-running-any-lint-or-test-command) |
| Reset a wallet or a scan cache | [Wallet and Scan-Cache Resets](npm-project-commands.md#wallet-and-scan-cache-resets) |
| Clear logs, node_modules, or settings | [Housekeeping](npm-project-commands.md#housekeeping) |
| Find circular imports | [Dependency Cycles](npm-project-commands.md#dependency-cycles) |
| See any command's flags | [Getting Help on Any Command](npm-project-commands.md#getting-help-on-any-command) |

What remains below is not an npm script: how the build works, the `util/`
tools, which are run directly with `node`, and the architecture behind the
Pages preview.

### The Build

[`scripts/build.js`](../scripts/build.js) is the one definition of a build.
Three commands run it:

| Command | What it builds |
| ------- | -------------- |
| `npm run build` | Everything, once: a full build. |
| `npm run build:watch` | Everything, then the front end again each time one of its files changes. |
| `npm run build-and-start` | The same as `build:watch`, with the server started once the full build is done. |

A full build does two things, in this order:

1. **What only a full build does**: it puts the fonts in place
   (`scripts/copy-fonts.js`), records the version
   (`scripts/build-info.js`), and builds the API reference
   (`scripts/build-api-doc.js`).
2. **The front end.** First come the files made from others: the User
   Manual's shared text and figures, the text of the dashboard's Disclosure
   dialog, and the stylesheet that holds the layout settings. Then
   `scripts/build-bundles.js` bundles the scripts, and
   `scripts/cache-bust.js` writes the folder the server sends,
   `src/client/web/dist/`.

**A watch does only the second part again.** It covers every file the front
end is made from: scripts, pages, stylesheets, images, icons, sounds, the
help text the User Manual and the dashboard share, and the layout settings,
the operator's own file included. Reload the browser tab to see the edit. A
watch does not build the API reference and does not restart the server. An
edit to `docs/openapi.json` waits for the next full build, and one to the
server, the bot or a setting they read waits for a restart.

**When something does not build**, the terminal says what. A full build ends
with an error, and `npm run build-and-start` starts no server. A watch
builds again once the fault is put right.

**A build makes the front end whole each time**, under a new stamp, rather
than only the file that changed. It takes well under a second. So a reloaded
page never mixes two builds.

**Two rules for a step that makes a file from others:**

- It runs in a process of its own. A process reads the settings once, so the
  build that is watching would never see an edited one.
- It writes its file only when the text differs
  ([`scripts/_write-if-changed.js`](../scripts/_write-if-changed.js)). A file
  written over counts as changed, whatever its text, so two watches running
  at once would set each other off without end.

### Previewing the Screenshot Gallery

```sh
npm run show-gallery
```

Serves the Screenshot Gallery at **<http://127.0.0.1:5557/screenshot-gallery.html>**
exactly as GitHub Pages will publish it. Independent of the dashboard
(port 5555) and the API reference (5556), so all three can run at once.

**Why a script is needed at all.** The gallery cannot be opened straight
off disk. Its three inputs live in three places — the page and CSS in
`src/client/web/`, the self-hosted fonts under `node_modules/@fontsource`, and
every screenshot in `docs/images/` — and the page references images as
`images/…`, which resolves next to the HTML rather than into `docs/`.
Opening `src/client/web/screenshot-gallery.html` in a browser therefore shows a
page with no images whatsoever.

[`scripts/build-pages-site.js`](../scripts/build-pages-site.js) assembles
those pieces into a target directory, rewriting the absolute CSS hrefs
(`/css/style.css`) to relative ones (`css/style.css`) and dropping the
manual's script, which asks the running app.
[`scripts/show-gallery.js`](../scripts/show-gallery.js) calls it with
`tmp/gallery-preview/` (gitignored) and serves the result. What you see
locally is what Pages will show — literally, because the deploy runs the
same builder.

It also lists any image the page references that is missing from
`docs/images/`, printed before the URL:

```text
[show-gallery] 2 referenced image(s) missing from docs/images:
  - dashboard-screenshot-bot-configuration.png
  - dashboard-screenshot-action-dialog-pool-details-3.png
```

A broken gallery is the exact failure this exists to catch, because the
page deploys publicly and nothing else validates that its `<img>` targets
resolve.

**One spec, one builder, two callers.** What gets published is declared
in [`.github/pages-site.yml`](../.github/pages-site.yml) — the pages,
each page's stylesheet, the shared absolute-to-relative href rewrites,
the assets copied beside the pages, each keeping its folder
(`webAssets`), the fonts, and the directory trees. Nothing in that list
is restated in JavaScript: `build-pages-site.js` parses the spec and
executes it, so there is exactly one place to add a page or an asset.

The deploy workflow calls the same builder:

```yaml
- name: Assemble site
  run: |
    npm ci --ignore-scripts
    npm run copy-fonts
    node scripts/build-pages-site.js _site
```

With one builder behind the local preview (`npm run show-gallery`) and
the deploy, the preview cannot drift from what deploys.
Only the two CI-only steps remain in YAML: `npm ci` and `copy-fonts`
populate `src/client/web/fonts/`, which the builder then copies. A preview must
not run those, because `npm ci` wipes and reinstalls `node_modules`.

`readSpec()` throws on a missing or malformed spec rather than falling
back to a default. A silent partial build would publish a site with pages
or assets quietly absent, which is worse than a failed deploy.

When changing the assembly, verify equivalence rather than trusting it:
assemble both ways into two directories and `diff -r` them. The failure
this catches is a page silently paired with the wrong stylesheet, which
renders without erroring and looks plausible until someone opens it.

The builder covers all three published pages — the gallery, the User
Manual, and the disclosure — so the preview surfaces breakage in any of
them, not just the gallery.

**Filenames mostly follow one pattern:**
`dashboard-screenshot-<section>-<subject>[-<n>].png`, where `<section>`
matches a gallery heading (`general`, `position-in-pool`,
`bot-configuration`, `action-dialog`, `settings-dialog`, `info-dialog`,
`responsive`), and `-<n>` numbers a subject's frames from 1. The
`general`, `position-in-pool` and `responsive` frames name no subject
(`dashboard-screenshot-general-1.png` to `-4`,
`dashboard-screenshot-position-in-pool-1.png` to `-5`,
`dashboard-screenshot-responsive-1.png` to `-8`, with no `-7`), and
`dashboard-screenshot-bot-configuration.png` names none either.

**Taking the pictures.** Every `general`, `position-in-pool`,
`bot-configuration`, `settings-dialog`, `info-dialog` and `responsive`
frame, and the Position Browser's, is taken with the gallery tool,
`npm run create-gallery-screenshots`
([`docs/util/gallery-screenshots/`](util/gallery-screenshots/user-manual.md)),
from a copy of LP Ranger that can send no transaction. Its shot list,
`util/dev/gallery-screenshots/shot-list.json`, holds each one's window
size and what it shows, and for a dialog what is clicked to open it.
The pictures of All Positions Stats and of Pool Details are taken by
hand.

### Utilities

`util/` holds non-standard, ad-hoc Node.js tools, organized by purpose.
Sibling to `scripts/` (standard ops like `clean` and `nuke`). Every
subdirectory ships with the project and is held to the same gates as
`src/`: linted by `npm run lint`, formatted by `npm run format:check`,
audited by `npm run audit:security` and `npm run audit:secrets`, and
tested by `npm test` / `npm run check` against the same 80% coverage
floor.

**One target list, shared by most gates.** `scripts/lint-targets.js`
names the files the format, security, secret and markdown passes cover
(`JS_TARGETS`, `SECURITY_TARGETS`, `SECRET_TARGETS` and
`MARKDOWN_TARGETS`), and `scripts/check.js` lints `JS_TARGETS` with
ESLint. The npm scripts read it through `scripts/format.js`,
`scripts/audit.js` and `scripts/markdownlint.js`, and the husky
pre-commit hook runs `npm run lint` rather than defining its own checks.
The exception is ESLint under `npm run lint` and `npm run lint:fix`:
each names its folders in `package.json`, and the two lists differ
(`lint:fix` leaves out `stylelint-rules/`). Separate lists drift: one
gate quietly checks fewer files than another, and a file no gate covers
looks verified. `test/lint-targets.test.js` fails if `scripts/check.js`,
`scripts/format.js` or `scripts/markdownlint.js` declares a list of its
own, or if `npm run lint`'s ESLint targets leave out `util/`.

**One file per utility, or a directory per utility.** A single-file
tool sits directly in its category directory (`util/diagnostic/
show-rebalance-chain.js`). The moment a tool needs a second file — because it
outgrew the 500-line cap, or because its pure logic wants isolating for
tests — it gets its own subdirectory named for the utility, with
`index.js` as the entry point so it still runs as `node
util/<category>/<utility>`. Never scatter a tool's parts as sibling
files with a shared name prefix. `verify-compound-usd/` is the
reference example: `index.js` (CLI, chain I/O, orchestration),
`render.js` (console output only) and `analysis.js` (pure math and
formatting, no I/O). `reconcile-hodl/` and `wallet-token-flow/` follow
the same shape without `analysis.js`: `index.js` (CLI, chain I/O,
orchestration) plus `render.js` (console output only) —
the split that makes a report layer assertable by capturing stdout
instead of leaving it dark. Tests do not move with the tool: every
`util/` test lives in `util/test/`, whatever category the tool belongs
to, since `npm run test:util` globs `util/test/*.test.js`.

**A tool writes only in its own folder.** A tool keeps what it writes in
`app-data/util/<tool>/`, and its caches in a `scan-cache/` folder there.
It never writes LP Ranger's own files, `app-data/scan-cache/` included,
even through an app library it loads: a running LP Ranger writes its
files in place, and a second process writing one can leave it cut short.
A secret the app also uses, such as an api key, has one home, the app's
key store, where a tool reads it and saves it. Two tools go past the
rule, on conditions that answer its reason: the imports of the two
transfer tools, which write what LP Ranger keeps, as is their purpose.
Each refuses while LP Ranger runs, and asks before it changes anything an
installation has of its own ([End-User Utilities](#end-user-utilities)).

#### Diagnostic Utilities

`util/diagnostic/` holds Node.js tools for investigating on-chain state
and bot data. End users run these when something looks wrong. All nine
take CLI args and write to stdout (redirect to `tmp/` for logs). Eight
are read-only; `rescan-pool-history.js` changes saved state, and asks
first.

**Arguments are parsed by `commander`, never by hand**, and every tool
answers `--help` and `-h`. A new tool is not finished until it does.
Declare the command once — name, description, each `.option()` with its
default — and Commander both parses it and renders the help from that
same declaration, so the two cannot disagree. Hand-rolled `argv`
scanning and hand-written `USAGE` strings are what this replaces: they
drift from the options they describe, and they miss cases a parser gets
free, such as an unknown flag or a missing option value.

What that buys, and what still needs care:

- **Help is handled for you**, printed to **stdout**, exiting **0**,
  and before any argument validation. That ordering matters: someone
  reaching for `--help` is by definition unsure of the arguments, so
  refusing them for a missing one answers the wrong question. An actual
  mistake goes to **stderr** and exits non-zero. Reversing the two
  breaks `tool --help | less`, which sees nothing on stdout, and any
  script reading the exit status.
- **Validate option values in the parser.** Pass a function as
  `.option()`'s third argument and throw `InvalidArgumentError` from it.
  Commander then names the offending option in the message and refuses
  before the tool does any work — where accepting it surfaces later as a
  failure deep in the run that never mentions the flag.
- **Lead the description with what the tool is for**, not with how to
  spell a flag. The reader at `--help` has usually forgotten the former.
  Use `.addHelpText("after", …)` for exit codes and anything that
  belongs below the option list.
- **Build the command in a function**, not at module scope, so a test
  can parse several argument lists without options accumulating between
  them.

All nine tools here parse this way.

- `inspect-pool.js` — Pretty-prints `app-config/user-configurable/bot-config.json`,
  with each position's records from `app-data/position-records.json`
  merged in, and `app-data/scan-cache/pnl-epochs-cache.json` for a position or pool
  fragment: status, hodlBaseline, the P&L snapshot's figures, and the
  additions another wallet paid for (`lifetimeHodlAmounts.deposits`).
- `show-rebalance-chain.js` — Walks position-manager `Transfer` events
  for a wallet over N years, listing every NFT mint/burn/move.
- `reconcile-hodl/` — Sums on-chain `IncreaseLiquidity` /
  `DecreaseLiquidity` / `Collect` across an NFT chain and compares to
  the cached HODL baseline. Run as `node util/diagnostic/reconcile-hodl`.
- `wallet-token-flow/` — Lists ERC-20 `Transfer` events for one or
  more tokens within a UTC date window, with net-flow summary. Run as
  `node util/diagnostic/wallet-token-flow`.
- `verify-compound-usd/` — Explains a reported liquidity-event USD
  figure. See [Verifying a Reported USD Figure](#verifying-a-reported-usd-figure).
- `check-rpc-health.js` — Asks one RPC endpoint whether it is healthy
  and prints seven checks: that it responds, that it is PulseChain,
  that it has a latest block and can describe it, that it is not still
  syncing, that the chain is advancing, and that its transaction pool
  answers. See [Checking One RPC Endpoint](#checking-one-rpc-endpoint).
- `rescan-pool-history.js` — Makes the next restart rebuild one managed
  position's lifetime compound and deposit history from the pool's
  creation block, for when those saved figures are wrong. The lifetime
  scan keeps a saved figure rather than recompute it, so the tool
  removes them from the position's records in
  `app-data/position-records.json`, and any left in `bot-config.json`
  (`--clear-hodl` also drops the
  pool's lifetime HODL amounts from `app-data/scan-cache/pnl-epochs-cache.json`). It
  prints what will change, asks y/N, and writes a timestamped backup of
  each file first. The running bot keeps its in-memory copy, so restart
  afterwards.
- `validate-config-values-with-any-user-overrides.js` — Checks every
  setting the install runs on and lists each problem: the JSON settings
  files with the operator's copies over them, `.env`, and
  `bot-config.json`. Its verdict is the server's and the bot's at
  startup, which refuse to start on any problem: both ask
  `src/lib/settings-check.js`, over the JSON Schemas the shipped-values test
  uses. It checks every LP Position Accounting Ledger too, as startup
  does ([The Check at Startup](#the-check-at-startup)).
  It reads files only, so it is safe while the server runs; run it from
  the install's folder. Exit status 0 when every setting and every
  ledger passes, 1 otherwise. See
  [Checking the Settings](configuration.md#checking-the-settings).
- `print-resolved-settings.js` — Prints the settings the install runs
  on: the `.env` variables LP Ranger reads, with the environment over
  them, then each JSON settings file by name, the operator's copy over
  the shipped one, as raw JSON. A secret is named as set, never shown.
  It reads them through `resolveSettings` in `src/lib/settings-check.js`,
  the reading the validator above checks. Reads files only; run it from
  the install's folder.

Audited under `npm run audit:security` and `npm run audit:secrets` —
same bar as `src/`. Tests live in **`util/test/`** — one directory for
everything under `util/`, mirroring the root `test/` for `src/`, so no
test reaches across a category boundary for a fixture or a double. They
run under plain `npm test` and `npm run check` (use `npm run test:util`
for a fast loop on all of them). A test that needs the developer is in
`util/test/optional/` and runs by a command of its own alone
([Optional Tests](claude/CLAUDE-TESTING.md#optional-tests)). Pure helpers
shared across tools live in
`util/diagnostic/_helpers.js` — `sleep`, `addrTopic`, `addrFromTopic`,
`fmtTs`, and `fetchTimestamps` (the throttled block-time lookup both
the chain walker and the token-flow scanner need; it lived in two
places until it was consolidated here); console/exit/provider doubles for
driving the CLIs live in `util/test/_capture.js`. Each
tool's CLI `main()` is gated behind `require.main === module` so
requiring it from a test does not start an RPC scan — and each tool
exports its internals (renderers, scan loops) so those are testable
rather than dark.

##### Verifying a Reported USD Figure

`verify-compound-usd/` answers one question: a USD number the bot
reported — a "Compounded $X in fees" Telegram alert, an Activity-Log
entry, a `compoundHistory` row — does not match what the NFT actually
earned. Which input was wrong?

The bot never reads a compound's USD value from a price feed alone. It
multiplies three independent inputs, in `src/bot/compounder.js`
`executeCompound`:

```text
usdValue = (amount0Deposited / 10^decimals0) × price0
         + (amount1Deposited / 10^decimals1) × price1
```

The amounts come from the `IncreaseLiquidity` event on the deposit TX,
the decimals from `poolState`, and the prices from
`deps._lastPrice0` / `_lastPrice1` — whatever
`src/bot/bot-pnl-updater.js` `_fetchWithOverrides` last resolved for the
position, which is either the live price cascade or a per-position
manual price override. Any one of the three can be wrong on its own,
and each failure leaves a different signature. The tool re-derives all
three from the chain and from live price sources, then reports which
one has to be wrong to produce the reported figure.

The Telegram alert reports the fees among that deposit: the record's
`amount0Compounded` and `amount1Compounded` at the same prices
(`src/bot/compounded-coins.js`). When the deposit also took in coins the
wallet already held, the alert names their value apart, and the
`usdValue` this tool checks is the whole deposit's, the Activity Log's
$usd amount.

The figure matters beyond the alert text. `recordCompound` in
`src/bot/bot-cycle-compound.js` adds every **fee** the same compound
collected to the position's `compoundedAmount0` / `compoundedAmount1`,
and those coins priced at the current poll are half of the fee earnings
the Lifetime panel's Profit adds (Current Fees plus Fees Compounded,
`src/client/web/js/dashboard-data-kpi.js`). Once a total is saved, zero
included, each compound adds to it, and the lifetime scan does not count
the coins again from the chain unless a rebuild of the compound list is
asked for (`lifetimeScanPlan`, `src/bot/bot-recorder-lifetime.js`). A
wrong coin amount therefore stays in the Lifetime figures until such a
rebuild replaces it; Re-scan Prices and Reload Current Position each
lead to one ([Compound: Gain/Loss for Position](#compound-gainloss-for-position)).
A wrong price does not stay there, since the coins are priced again at
every poll. It stays in the compound's Activity Log $usd amount until a
rebuild writes that amount again.

What the tool does:

1. Resolves the position — a composite key or unambiguous fragment
   from `app-config/user-configurable/bot-config.json`, or a bare
   `--token-id` when the config lives on another host.
2. Reads pool identity from chain via `positions(tokenId)`, then
   `decimals()` and `symbol()` on both tokens. Decimals always come
   from the contracts, never from config — a wrong cached decimal is
   one of the failure modes being tested for.
3. Scans a bounded block window (default 30 days) for that NFT's
   `IncreaseLiquidity`, `DecreaseLiquidity`, `Collect`, and mint
   (`Transfer` from the zero address) events.
4. Labels each `IncreaseLiquidity` as mint / compound / rebalance
   re-deposit by reusing the production classifier
   (`_filterRebalances` from `src/bot/compounder.js`), so the labels match
   the bot's own bookkeeping.
5. Prices every event at live USD, printing each price service the bot
   asks separately alongside the cascade result, in the order the bot
   asks them, so a single divergent provider is visible.
6. Compares against the recorded `compoundHistory` rows when the
   config is present.
7. Runs hypothesis checks on any gap.

Reading the hypothesis block:

- **implied price0 / price1** — the price one token would have needed,
  holding the other at its live value, to produce the reported figure.
  A ratio near `1.00x` clears that token; a large ratio names the bad
  input. A negative implied price means that token alone cannot
  explain the figure.
- **uniform price scale** — the factor both prices would need. Near a
  round number (`10x`, `100x`) this points at a decimals or unit
  mix-up rather than a price feed.
- **decimals shift** — the `(decimals0, decimals1)` pairs within ±4 of
  the chain's that reproduce the reported figure to within 5%, at most
  three, the closest first. A hit means the
  amounts were divided by the wrong power of ten. Cross-check against
  the decimals heal / override path in `src/bot/bot-recorder-decimals-heal.js`
  and the `decimalsOverride0` / `decimalsOverride1` /
  `decimalsOverrideForce0` / `decimalsOverrideForce1` config keys.

`compoundHistory` spans the whole rebalance chain, not one NFT. It is
stored per *position*, and a position's composite key follows the live
NFT across rebalances, so the array accumulates rows for every tokenId
the chain has ever had. Rows recorded against a sibling NFT are
reported as such, with the exact `--token-id` rerun command — not as
missing events, which would read as though the bot had invented
compounds that never happened.

When a `compoundHistory` row is available the diagnosis is exact,
because the row stores the `price0` / `price1` the bot actually used.
Three cases, in order:

- Recorded amounts differ from the chain's `IncreaseLiquidity` amounts
  → the bot recorded the wrong event. Rare.
- Recorded amounts match, and chain amounts × recorded prices
  reproduce the stored `usdValue` → the arithmetic was faithful, so the
  only possible fault is the recorded **prices** themselves. The tool
  says no more than that: live prices are today's, so it leaves the
  recorded prices to be judged by their ratios to the live ones. Check
  whether `priceOverride0` / `priceOverride1` / `priceOverrideForce`
  are set on the position, in its slot of
  `app-config/user-configurable/bot-config.json` (no diagnostic tool
  prints them); otherwise the live cascade returned a bad value and the
  per-source table says which provider to distrust.
- Recorded amounts match but the recorded prices do **not** reproduce
  the stored figure → the **decimals** were wrong. The tool then
  re-runs the decimals-shift search against the recorded prices, which
  removes price drift, and names up to three pairs that give the stored
  figure, the closest first.

Options:

| Option | Effect |
| ------ | ------ |
| `--token-id <id>` | Verify a bare NFT id. The config is still read when it is there, to find the position whose `compoundHistory` holds this NFT's rows, and a missing config is not an error, so it serves on a host that does not have the position's `bot-config.json`. |
| `--usd <amount>` | A reported figure to explain. Runs the hypothesis checks against every in-window event even when no config row is available. |
| `--days <n>` | Scan window in days (default 30). |
| `--from-block <n>` | Explicit window start; overrides `--days`. |
| `--moralis-key <key>` | Include Moralis among the price sources. Prefer the `MORALIS_API_KEY` environment variable — a key passed as an argument is visible in shell history and to `ps`. The key is never printed or logged. |
| `--help` | Usage summary. |

Examples:

```bash
# Explain a Telegram alert for a position in the local config:
node util/diagnostic/verify-compound-usd 162980 --usd 240.10

# Same NFT from a machine that does not have that position's config:
node util/diagnostic/verify-compound-usd --token-id 162980 \
     --usd 240.10 --days 7

# Include Moralis among the price sources:
MORALIS_API_KEY=… node util/diagnostic/verify-compound-usd 162980
```

Caveats:

- Live prices are *today's*. A figure reported days ago is compared
  against current prices, so a genuine market move shows up as a
  modest ratio. Investigate the large ones; a `1.2x` is probably drift.
- Moralis is asked only with an API key. Without one the tool reports
  it as having no key rather than as `$0`. DexScreener, GeckoTerminal
  and DefiLlama are keyless and usually bracket the true price well
  enough.
- DexTools is not asked. It answers only with a key, and the tool takes
  none for it.
- When the mint predates the scan window the tool says so and
  classifies conservatively: with no in-window mint, no
  `IncreaseLiquidity` is labelled `mint`. Widen with `--days`.
- Never scans from block 0 — the window is always bounded by `--days`
  or `--from-block`.

##### Checking One RPC Endpoint

`check-rpc-health.js` answers whether a single endpoint is serving. It
exists because the bot's own failure messages name endpoints without
proving anything about them: when the log says every endpoint failed,
the question "is that true?" needs an instrument that asks the endpoint
directly.

```bash
node util/diagnostic/check-rpc-health.js
node util/diagnostic/check-rpc-health.js --rpc-endpoint https://rpc.pulsechain.box
```

The default is `https://rpc.pulsechain.com`, the first endpoint in
`chains.json`; `--rpc-endpoint <url>` points it anywhere else. **One
endpoint per run** — each endpoint is a separate host, so a health
answer only ever applies to one of them. The endpoint under test is
printed above the table for that reason, and the start time below it, in
UTC and then local time, because the app logs in UTC and the point of a
run is usually to line it up against a log line.

Seven checks, each timed: `web3_clientVersion` for reachability,
`eth_chainId` + `net_version` against 369, `eth_blockNumber`,
`eth_getBlockByNumber` for block detail and age, `eth_syncing`, a
three-second wait then a second `eth_blockNumber` for progression, and
`txpool_status`. A failing check records its error and the run
continues, since which parts still work is more informative than
stopping at the first failure. Exit status is 0 only when all seven
pass, so it can gate a shell script.

The timings are worth reading, not just the verdicts. A first call on a
cold connection costs several hundred milliseconds for TLS setup where
steady state is under 200 ms — which is why a run of newly-built
providers overlaps the global request queue's release interval and a
warm one does not.

Unlike the other tools here it imports nothing from `src/lib/` — only
`_helpers`, `commander`, and the shipped `chains.json` and
`app-runtime.json`, read as data — so it reads no operator settings and
writes nothing, and is safe to run against a live install.
That is the whole point of it, and it is why the default endpoint is read
from the shipped `chains.json` here rather than from `config.RPC_URLS`.

##### Scenario-Reproduction Scripts

Companion shell scripts (also under `util/diagnostic/`) that
**deliberately mutate local state** to put the app into a specific
recovery path on demand, for testing that path. Each script backs the
original up to a timestamped copy in `tmp/` first and prints the exact
restore command.

- `inject-stuck-lifetime-state.sh` — Sets every pool entry in
  `app-data/scan-cache/pnl-epochs-cache.json` to
  `lifetimeHodlAmounts: null`, leaving the rest of the entry alone. On
  the next `npm start` that drives the lifetime-scan recovery path in
  `src/bot/bot-recorder-lifetime.js` and `src/bot/bot-loop.js` (see
  [Idle-Driven Price-Lookup Pause](#idle-driven-price-lookup-pause)
  for the surrounding price-lookup gating), which is what exercises the
  `lifetimeScanComplete` flag and the Syncing badge. A cache built by a
  normal run never has that shape, so the path is otherwise unreachable
  locally.
- `inject-short-epoch-history.sh` — Drops the last N closed epochs from
  every pool entry in `app-data/scan-cache/pnl-epochs-cache.json`, leaving the live epoch
  and the lifetime figures alone. On the next start the app still knows
  from the rebalance events how many closed positions the chain has, so
  its stored history is short: the state a reconstruction that gave up
  part-way leaves, which `isEpochHistoryComplete` detects. Entries with N
  epochs or fewer are skipped, since emptying them tests the cold start
  instead.

#### Update Utilities

`util/update/` holds tools that support the release-to-release upgrade
procedure documented in README.md &sect; Update.

- `migrate-app-state.js` &mdash; Step Six of that procedure: copy an
  existing install's operator state (`.env`, `app-config`, `app-data`,
  `tmp`) into a freshly extracted release. Run from inside the new
  install; it finds the old one by looking for a single sibling
  `lp-ranger-*` directory, or takes `--from <dir>` when there is more
  than one. `--dry-run` reports without writing.

  Copies are strictly no-clobber, so a release can change a shipped
  default without an old file silently overwriting it, and the old
  install is never modified &mdash; it remains a rollback.

  **Why not `cp -rn`.** `cp` is a Unix command, so a shell one-liner
  would send Windows operators to Git Bash for one step of an otherwise
  cross-platform procedure. Excluding `node_modules` from it also needs
  `shopt -s extglob`, which zsh &mdash; the macOS default shell &mdash;
  does not have, and which applies at parse time, so the enabling line
  and the copy cannot be joined with `;`.

  **Node built-ins only.** It runs before `npm ci` in the update
  procedure, so `node_modules` may not exist yet and this tool must not
  require anything from it. Its tests are in
  `util/test/migrate-app-state.test.js`, with every other `util/` test.

`util/migration/` brings the files Step Six copied up to date with the
new release, also in Step Six, straight after the copy (`node
./util/migration`). Each change a release makes to where a file lives or
what it holds is one step, a file of its own in a folder named for the
release it updates from (`from-0.9.9/`, `from-0.9.10/`, `from-0.9.12/`),
run in release order from the `STEPS` list in `util/migration/index.js`. Every
step prints what it changed and is safe to run again; `--dry-run`
reports without changing anything. The steps share two modules, beside
`index.js`: `settings-copies.js` for the operator's copies of the settings files,
which keeps each old file in `tmp/` before changing it, and
`env-file.js` for `.env`, which keeps each changed line as a comment and
makes no copy, since the file holds the private key. Like the copy, it
loads nothing from `node_modules`, since it too runs before `npm ci`:
Node's built-ins, and three of the app's own modules that load nothing
themselves (`src/lib/composite-key.js`, `src/lib/bot-config-keys.js`,
`src/lib/price-service-ids.js`).
Its tests are in `util/test/migration.test.js`,
`util/test/migration-099-settings.test.js`,
`util/test/migration-from-0.9.10.test.js`,
`util/test/migration-from-0.9.10-deposit-lists.test.js` and
`util/test/migration-from-0.9.12.test.js`.

#### Cache Utilities

`util/cache/` holds small Node.js scripts that operate on the
pool-address-keyed disk caches in `app-data/scan-cache/`.

- `clean-pool-cache.js` — Wipe every cached entry for one pool. Default
  behaviour is **scorched-earth**: removes pool-creation-blocks,
  gecko-pool, every matching event-cache file (one per wallet that has
  positions in the pool), matching P&L-epoch entries, and surgically
  filters every wallet's
  `lp-position-cache-*.json` so only entries matching this pool's
  (token0, token1, fee) are removed (other pools' entries in the same
  file are preserved; if the file's `positions[]` becomes empty after
  filtering, the file itself is deleted). It also deletes the LP
  Position Accounting Ledger of every position in the pool
  (`util/cache/clean-pool-cache-ledgers.js`): a ledger of that chain
  and NFT contract that holds an entry, and whose every entry is in one
  of the pool's two coins, whatever its wallet and the pool's fee
  ([LP Position Accounting Ledgers](#lp-position-accounting-ledgers)).
  Token0, token1, and fee are
  resolved via RPC (`pool.token0/1/fee()`). Caches that aren't
  pool-scoped (historical-price by token+block, nft-mint-date by
  tokenId, block-time by chain+block) are untouched.

  **`--chain` and `--nft-factory` are required** so the 5-dimensional
  pool scope (blockchain + nft-factory + token0 + token1 + fee) is
  matched exactly. Wallet is left open on every surface, and the fee on
  the ledgers' too, since a ledger names its coins and no pool. Find both in the in-app **Pool Details** dialog:
  blockchain is the subtitle beneath the title; nft-factory is the
  "NFT Contract" row. `--chain` accepts either the abbreviated key
  (e.g. `pulsechain`) or the full display name (e.g. `PulseChain`),
  case-insensitive. The set of valid chains comes from
  `app-config/app-defaults-for-user-configurable/chains.json`.

  Pass `--preserve-pool-history` to skip the event-cache, P&L-epochs and
  lp-position-cache surfaces and the ledgers — the lookup
  caches alone are cleared, no RPC needed. Use this when you want to verify a cold
  pool-creation-block resolver lookup without forcing a full event
  re-scan or losing accumulated P&L history. `--chain` and
  `--nft-factory` are still required in this mode for consistency.

  Run with `--help` for the full reference (every option, every
  combination, exit codes).

  Examples:

  ```bash
  # Full wipe (default — every pool-scoped surface, requires RPC):
  node util/cache/clean-pool-cache.js \
       0xE8FdBb02cdfbDb43807E33190Ebcea809316f2B9 \
       --chain pulsechain \
       --nft-factory 0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2

  # Lookup caches only (no RPC; preserves event cache + P&L epochs):
  node util/cache/clean-pool-cache.js \
       0xE8FdBb02cdfbDb43807E33190Ebcea809316f2B9 \
       --chain pulsechain \
       --nft-factory 0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2 \
       --preserve-pool-history

  # Full reference:
  node util/cache/clean-pool-cache.js --help
  ```

#### Bookkeeping Utilities

**In a folder of their own.** `util/bookkeeping/` holds two tools for
bookkeeping in coins, transaction by transaction: one reads a single
transaction, and one writes a csv of a wallet's rebalances and compounds
over a range of days, with each amount's value in USD. Their
documentation is in `docs/util/bookkeeping-for-coins-in-transactions/`:

| You want to | Go to |
| ----------- | ----- |
| Run a report and read its csv | [User Manual](util/bookkeeping-for-coins-in-transactions/user-manual.md) |
| See each tool's options and exit status | [Commands](util/bookkeeping-for-coins-in-transactions/commands.md) |
| Know how the tools work, module by module | [Engineering Reference](util/bookkeeping-for-coins-in-transactions/engineering.md) |
| Record a transaction by hand | [Step by Step](util/bookkeeping-for-coins-in-transactions/engineering.md#step-by-step) |

Their settings are LP Ranger's own, read through `src/lib/config.js`, so
`.env` and the operator's settings files apply to them as to the app.
They fail over to no other rpc endpoint, and for prices ask the
services LP Ranger asks for a past price, in its order: CoinGecko,
DefiLlama and, with its key, Moralis, and no fourth. The report needs
no api key. Where LP Ranger has a CoinGecko or a Moralis key saved, it
opens it with the wallet's password, typed at a prompt, and saves none.
They write only under `app-data/util/bookkeeping/`.

#### Developer Utilities

`util/dev/` holds tools for someone changing LP Ranger's code. It has
two.

The api-key tool (`util/dev/api-keys/`, run as `npm run api-keys`) is
this repo's command-line tool for the api keys of the price services
LP Ranger asks, DexTools, CoinGecko and Moralis. It lists and saves the
keys in the app's own key file, and it forwards a developer's requests
to a service with a saved key added, so the developer sees the service's
answer and never the key. Its documentation is in `docs/util/api-keys/`:

| You want to | Go to |
| ----------- | ----- |
| Save a key, or try a keyed api | [User Manual](util/api-keys/user-manual.md) |
| See each command's arguments and exit status | [Commands](util/api-keys/commands.md) |
| Know how the tool is built, and what its forwarder refuses | [Engineering Reference](util/api-keys/engineering.md) |

It writes only the app's key file and its own session file,
`app-data/util/dev/api-keys/session.json`.

The gallery tool (`util/dev/gallery-screenshots/`, run as
`npm run create-gallery-screenshots`) is this repo's command-line tool
for the pictures of the dashboard that the Screenshot Gallery and the
README show. It runs a copy of LP Ranger on the developer's own
settings in an lxd instance, a copy that can send no transaction and no
Telegram alert, and takes the pictures of that copy's dashboard with a
headless Chrome, Privacy Mode on, each at a set window size. Its
documentation is in `docs/util/gallery-screenshots/`:

| You want to | Go to |
| ----------- | ----- |
| Take the gallery's pictures | [User Manual](util/gallery-screenshots/user-manual.md) |
| See each command's options and exit status | [Commands](util/gallery-screenshots/commands.md) |
| Know how the tool is built, and what keeps its copy from sending | [Engineering Reference](util/gallery-screenshots/engineering.md) |

It writes only in its own folder, `app-data/util/gallery-screenshots/`,
and only reads LP Ranger's files.

#### End-User Utilities

`util/end-user/` holds tools an operator runs. It has two, which each
carry data from one installation to another by one file. What they share
is in `util/end-user/_helpers.js`.

**The settings and caches transfer tool**
(`util/end-user/settings-and-caches-transfer/`, run as
`npm run export-settings-and-caches` and
`npm run import-settings-and-caches`) carries everything an installation
keeps for its operator: the wallet, the api keys, the settings, the
managed positions, the records and the blockchain scan cache. They take
the place of what the other installation has. Its documentation is in
`docs/util/settings-and-caches-transfer/`:

| You want to | Go to |
| ----------- | ----- |
| Carry everything to another installation | [User Manual](util/settings-and-caches-transfer/user-manual.md) |
| See each command's argument and exit status | [Commands](util/settings-and-caches-transfer/commands.md) |
| Know how the tool is built, and what an import checks | [Engineering Reference](util/settings-and-caches-transfer/engineering.md) |

**The blockchain scan cache transfer tool**
(`util/end-user/blockchain-scan-cache-transfer/`, run as
`npm run export-blockchain-scan-cache` and
`npm run import-blockchain-scan-cache`) carries what
`npm run clear-blockchain-scan-cache` removes, with the records a scan
builds from it, to another installation of the same version, so the
other need not read it from the blockchain and the price services
again. Its documentation is in `docs/util/blockchain-scan-cache-transfer/`:

| You want to | Go to |
| ----------- | ----- |
| Carry the data to another installation | [User Manual](util/blockchain-scan-cache-transfer/user-manual.md) |
| See each command's argument and exit status | [Commands](util/blockchain-scan-cache-transfer/commands.md) |
| Know how the tool is built, and what an import checks | [Engineering Reference](util/blockchain-scan-cache-transfer/engineering.md) |

An export writes only its transfer file, in the tool's own folder under
`app-data/util/`. An import writes what LP Ranger keeps, past the rule
that a tool writes only in its own folder: it refuses while LP Ranger
runs, the server or the headless bot, and asks before it removes or
overwrites anything.

---

## The app-config Directory

**Read this before adding new config files.**

Every file the app reads or writes for its own configuration and runtime
state lives in two directories at the project root:

```text
lp-ranger/
├── app-config/
│   ├── app-defaults-for-user-configurable/  ← tracked, shipped defaults
│   │   ├── README.md         ← do-not-edit warning + override instructions
│   │   ├── app-runtime.json  ← app tunables not on the dashboard (server, shutdown, tx timing, compound spacing, log)
│   │   ├── chains.json       ← per-blockchain tunables (RPC, contracts, gas)
│   │   ├── bot-config-defaults.json  ← Bot Configuration defaults + nested groups
│   │   ├── csrf.json         ← CSRF token TTL + refresh cadence
│   │   ├── dust-threshold.json  ← universal dust threshold (gold-pegged)
│   │   ├── evm-rpc-response-codes.json  ← RPC error-classifier substrings
│   │   ├── logging.json      ← log-to-file toggle + path, error-log path
│   │   ├── lp-providers.json   ← LP-provider name keyed by <factory>_<positionManager> (EIP-55), with the chains each is verified on
│   │   ├── price-services.json ← each price service's base url, and the figures it is asked by
│   │   ├── setting-bounds.json ← the range each checked setting must fall in
│   │   ├── setting-labels.json ← names the Activity Log's "Setting Saved" lines use for config keys
│   │   ├── ui-defaults_layout.json  ← dashboard layout settings, built into its CSS
│   │   ├── ui-defaults_non-layout_for-server-down-scenario.json  ← dashboard settings built into the page
│   │   ├── ui-defaults_non-layout_for-server-up-scenario.json    ← dashboard settings the server sends
│   │   └── api-keys.example.json ← tracked format template (documentation)
│   └── user-configurable/    ← dir tracked (via README.md), CONTENTS gitignored
│       ├── README.md         ← survives tarball upgrade — operators drop
│       │                        same-named override files here; the runtime
│       │                        deep-merges them on top of the shipped
│       │                        defaults above (user wins)
│       ├── bot-config.json   ← runtime (gitignored) — managed positions
│       ├── bot-config.backup.json  ← runtime (gitignored) — auto snapshot (config-stomp safety net)
│       ├── wallet.json       ← runtime (gitignored) — encrypted wallet
│       └── api-keys.json     ← runtime (gitignored) — encrypted API keys
│                                (CoinGecko, DexTools, Moralis, Telegram
│                                bot token + chat ID)
└── app-data/                 ← per-install runtime data
    ├── README.md             ← tracked
    ├── rebalance_log.json    ← runtime (gitignored) — historical P&L events
    ├── position-records.json ← runtime (gitignored) — each position's records
    ├── scan-cache/           ← runtime (gitignored) — the scan caches
    │   └── lp-position-accounting-ledgers/  ← runtime (gitignored) — each position's LP Position Accounting Ledger, and each wallet's deposits that wait
    ├── util/blockchain-scan-cache-transfer/  ← runtime (gitignored) — the files that tool writes
    ├── util/settings-and-caches-transfer/    ← runtime (gitignored) — the files that tool writes, the encrypted wallet and api keys in each
    └── util/bookkeeping/     ← runtime (gitignored) — the bookkeeping reports, their prices in scan-cache/
```

One home for each kind of data:

- **`app-config/`** — only what the operator chooses: the settings, the
  managed positions, the encrypted wallet and api keys, and the shipped
  defaults with the operator's copies. **Never cache data.**
- **`app-data/position-records.json`** — what the bot worked out or
  recorded about each position (`src/lib/util/position-records.js`).
- **`app-data/scan-cache/`** — what was read from the blockchain or a
  price service; rebuilt if deleted, at about an hour per position, plus
  minutes for the wallet's coin moves, which the ledgers read once
  (`src/lib/scan-cache-dir.js`).
  Each position's LP Position Accounting Ledger is in a folder of its
  own inside it
  ([LP Position Accounting Ledgers](#lp-position-accounting-ledgers)).
- **`app-data/util/bookkeeping/`** — the csv reports the bookkeeping
  tools in `util/bookkeeping/` write, one per wallet, range of days and
  time zone, and in `scan-cache/` the prices they fetched. The
  bookkeeping tools write nothing else: the report reads the api keys
  the app keeps in `app-config/`, and saves none
  ([Bookkeeping Utilities](#bookkeeping-utilities)).
- **`app-data/util/settings-and-caches-transfer/`** and
  **`app-data/util/blockchain-scan-cache-transfer/`** — the files the two
  transfer tools write, each a copy of what an installation kept at the
  time ([End-User Utilities](#end-user-utilities)).
- **`tmp/`** — only what is disposable, such as the server's PID file.

`test/data-homes.test.js` fails the build when code puts data elsewhere.

### File Inventory

- **`app-defaults-for-user-configurable/chains.json`** — Tracked
  shipped default. Per-blockchain config: RPC endpoints, contract
  addresses (PositionManager, Factory, SwapRouter, Multicall3), gas
  multipliers, the
  aggregator (url, name, wait window, quote time limit, retry count), and
  each price service's id for the chain. Read once at
  module load by `src/lib/config.js` via the layered defaults+user-
  override loader. **To customize:** copy this file to
  `app-config/user-configurable/chains.json` and edit the copy
  (deep-merge — you only need to ship the keys you want to override).
  Do NOT edit the file in `app-defaults-for-user-configurable/` —
  tarball upgrades overwrite it.
- **`app-defaults-for-user-configurable/bot-config-defaults.json`** — Tracked. Default values
  for every user-editable Bot Configuration input, plus settings with no
  input and five nested groups (`throttleDoubling`, `lowGasThresholds`,
  `ilGuardRetry`, `residualCleanup`, `poolLiquidityChart`). See
  [Bot Config Defaults](#bot-config-defaults) for the keys behind the
  dashboard's inputs, some of the keys with none, and the five groups.
- **`app-defaults-for-user-configurable/dust-threshold.json`** —
  Tracked shipped default. Universal dust threshold (in abstract
  units of an inflation-resistant reference asset) plus the list of
  tokens used to fetch the live USD/unit price. Read once at module
  load by `src/bot/dust.js` via the layered defaults+user-override
  loader. See [Dust Threshold](#dust-threshold) for the strategy and
  rationale. **To customize** (tune the threshold or switch reference
  assets): copy this file to
  `app-config/user-configurable/dust-threshold.json` and edit the
  copy. Do NOT edit the file in `app-defaults-for-user-configurable/`
  — tarball upgrades overwrite it.
- **`app-defaults-for-user-configurable/price-services.json`** —
  Tracked shipped default. The base url of each price service's api
  (DexScreener, DexTools, GeckoTerminal, CoinGecko's two, DefiLlama,
  Moralis), version included where the url carries one, and every figure
  the services are asked by: the pace kept with each, the backoff from
  one that refuses, how far from a past moment a price may be, and the
  time a request or a key check is given to answer. Three urls are read
  once at module load by `src/lib/price-service-urls.js`: DexScreener's,
  GeckoTerminal's and Moralis's. Every other url is read when a request
  asks for it (`priceServiceBaseUrl`, in the same file), and so is every
  figure (`src/lib/price-service-settings.js`). Whether a service is asked
  on a chain is per chain instead: `chains.json` → `priceServices` gives
  the chain's id at each service, or `""` for a service that does not
  cover the chain, which is then not asked.
  `geckoTerminal.topPoolsConsidered`, read by `src/bot/gecko-pool-cache.js`,
  is how many of a token's pools are weighed when its historical price is
  looked up.
- **`app-defaults-for-user-configurable/setting-bounds.json`** —
  Tracked. The range every checked setting must fall in, at the setting's
  own path; `timers` holds the timer rule. Read through
  `src/lib/setting-bounds.js` by the save check (`src/lib/config-bounds.js`),
  the startup check (`src/lib/settings-check.js`, through
  `src/lib/settings-file-rules.js`), `src/lib/config.js` as it loads
  (through `src/lib/bot-config-defaults.js`, `src/lib/runtime-flags.js`
  and `src/lib/timer-bounds.js`), the dashboard settings' reader
  (`src/lib/ui-defaults.js`), the help figures' reader
  (`src/server/resolved-settings.js`), and the bot's own checks of a
  value it uses. The dashboard bundles it for the figures its
  help quotes and for its token-decimals check. **Not overridable:** a
  range an override could widen would bound nothing.
- **`app-defaults-for-user-configurable/api-keys.example.json`** —
  Tracked. Format template showing the structure of the encrypted
  `api-keys.json`. NOT a tunable, NOT a runtime file — pure
  documentation. Lives in the shipped-defaults directory because it
  ships with the app and documents the runtime sibling under
  `user-configurable/`.
- **`user-configurable/bot-config.json`** — Runtime, gitignored.
  Managed position lifecycle (`status: running/stopped`), per-position
  settings (thresholds, slippage, auto-compound config, initial deposit
  overrides), global bot settings. Read/written by `src/lib/bot-config-v2.js`
  via `loadConfig()` / `saveConfig()`. Atomic write (tmp + rename); every
  write is logged with the caller's stack for config-stomp debugging.
- **`app-data/position-records.json`** — Runtime, gitignored. Each
  position's records, what the bot worked out or logged about it (HODL
  baseline, compound history and coins, gas per NFT, last compound time,
  and the gas failed moves paid, which
  the P&L counts in each period and no rebuild can drop:
  `RECORD_POSITION_KEYS`), kept apart
  from the settings so a settings reset leaves the figures. Read and
  written with bot-config.json, which merges them into each position's
  slot in memory (`src/lib/util/position-records.js`); copied to
  `position-records.backup.json` on each `loadConfig` call that makes
  backups, as bot-config.json is.
- **`user-configurable/bot-config.backup.json`** — Runtime, gitignored.
  Automatic snapshot that bot-config-v2's `loadConfig` makes on each
  successful call, unless the caller passes `skipBackups`. The server
  and the bot call it twice as they start: their own load, then the
  price library's read of its three cache lifetimes
  (`readPriceSettings`, `src/bot/price-fetcher-gate.js`), when the
  bot's parts are built (`buildBotParts`, `src/bot/bot-interface.js`),
  never as the library loads. Nothing is saved between the two, so the
  snapshot holds the file as it was before that run saved anything. A tool under
  `util/` that needs the
  lifetimes passes `skipBackups`, so its read leaves the snapshot alone
  while LP Ranger runs.
  A safety net: if `bot-config.json` is ever accidentally truncated,
  copy this file back over it:

  ```sh
  cp app-config/user-configurable/bot-config.backup.json app-config/user-configurable/bot-config.json
  ```

  The save guard also logs `[config] REFUSING` when it detects that
  running positions would vanish; if you see that warning, use the
  backup.
- **`user-configurable/wallet.json`** — Runtime, gitignored. Encrypted
  wallet state (AES-256-GCM with PBKDF2-SHA512 key derivation from the
  user's password). Holds address, source (generated/seed/key),
  encrypted private key and mnemonic. Plaintext secrets are NEVER
  written to disk. Read/written by `src/lib/wallet-manager.js`. A save
  is all or nothing. The whole file goes to `wallet.json.tmp`, flushed
  to disk, and is given `wallet.json`'s file mode. Then it is renamed
  over `wallet.json`. So a save that fails or is cut short leaves the
  file as it was, and a mode the operator set stays. A crash or a faulty
  file system can leave `wallet.json` missing, empty or damaged beside
  a whole `wallet.json.tmp`. Then the wallet is read from that copy, and
  the programs that own the wallet (the server, once it holds its port,
  the headless bot and `scripts/import-wallet.js`) put the copy back as
  `wallet.json` as they start, with a warning in the log. They also
  remove a copy that holds no wallet, or one left beside a good
  `wallet.json`. A util tool only reads, but for
  `npm run import-settings-and-caches`, which puts the imported wallet's
  files in the place of both while LP Ranger is stopped
  ([End-User Utilities](#end-user-utilities)). `DELETE /api/wallet` and
  `npm run reset-wallet` remove both files. Under `node --test` the
  wallet file is in the test process's own temp folder, unless the
  `WALLET_FILE_PATH` environment variable names another. This entry is
  the one home of how the wallet file is saved and put back; the other
  docs point here.
- **`user-configurable/api-keys.json`** — Runtime, gitignored.
  Encrypted storage for third-party API keys (CoinGecko, DexTools,
  Moralis, Telegram bot token + chat ID), using the same wallet password
  and encryption scheme as `wallet.json`. Beside a CoinGecko key is its
  type in plain text (`coingeckoKeyType`, `demo` or `paid`), which says
  where CoinGecko takes the key. A DexTools key's plan is not kept
  here: LP Ranger finds it when the keys are opened. Read/written by
  `src/lib/api-key-store.js`.
  Under `node --test` it is a file in the test process's own temp
  folder, unless the `API_KEYS_FILE_PATH` environment variable names
  another.
- **`app-data/rebalance_log.json`** — Runtime, gitignored. JSON array
  of every rebalance event ever: timestamps, fees collected, gas cost,
  exit/entry USD values, token balances. Every read and write the bot
  and the server make of it is in `src/bot/rebalance-log.js` (the
  bookkeeping report in `util/` reads it with its own reader): appended
  to as each rebalance succeeds, read as the bot starts (each pool's
  rebalances today), by a scan pass that has Rebalance entries still
  waiting for their Activity Log figures, as after a rebalance or
  Reload Current Position (what it logged of each), and for
  closed-position P&L display (`src/bot/position-history.js`). There
  being no log yet is no error. Any other failed read or write is told
  as every file failure is, which stops LP Ranger (see "File
  Failures"). The words say whether reading or writing failed, why, and
  what to do about that cause, as for every file. Then they give three
  steps: restart LP Ranger (the server or headless
  bot, and the browser); use Settings → Reload Current Position; and,
  should the app still not work on restart, remove the log with all of
  LP Ranger's other caches and logs, by running
  `npm run build-and-start -- --delete-all-caches-and-logs`, or, for an
  operator who runs the headless bot, `npm run delete-all-caches-and-logs`
  and then `npm run bot`.

  Both commands run `scripts/delete-all-caches-and-logs.js`, in a
  process of its own. `npm run delete-all-caches-and-logs` runs it
  alone, and nothing starts after it, which makes it the way to clear
  the caches and logs when you run the headless bot.
  `npm run build-and-start -- --delete-all-caches-and-logs`
  runs it before the build, telling it the server starts after it
  (`--server-starts-after`, `scripts/_delete-all-flag.js`), then builds
  and starts the server, in place of a headless bot that ran; its
  warning then names the command that starts nothing after. It deletes every scan cache, the chain-derived figures in the
  position records (`clearScanDerivedConfig`), the rebalance log,
  wherever `LOG_FILE`, or else `log.file` in `app-runtime.json`, puts
  it, and the diagnostic log and the error log, each only inside the
  install folder; today's rebalance counts
  (`app-data/pool-daily-counts.json`) are kept. It says so first, that a
  running LP Ranger is stopped first, what starts after it, and that the
  rebuild can take several hours, and goes on only once the operator
  types `YES`; any other answer stops the run, stopping and deleting
  nothing. After the `YES` it stops each LP Ranger program
  running in the install, the server first and then the headless bot,
  each once nothing is under way: the server as `npm run gentle-stop`
  stops it, the headless bot by the signal SIGUSR2, which runs the same
  held stop (`src/lib/stop-when-all-clear.js`). Each is found by its PID
  file (`src/lib/pid-file.js`), believed only while the PID is still that
  program in this install (`scripts/_find-process.js`); one that cannot
  be told apart is not signalled, and nothing is deleted. It waits for
  each to exit, then deletes. Nothing repairs the log. The log is
  written in place, not through a copy, which would cost a large log
  time and disk wear: so a write a full
  disk cuts short leaves part of it, which no later read parses, and LP
  Ranger then stops again as it starts; the command the log's third step
  gives, `npm run build-and-start -- --delete-all-caches-and-logs`
  (`npm run delete-all-caches-and-logs` for the headless bot), removes
  it. A write never throws, so a rebalance's record-keeping finishes
  while LP Ranger stops, and a log that could not be read is never
  written over. Its
  path is `LOG_FILE` in `.env` when
  set, else `log.file` in `app-runtime.json`
  (`./app-data/rebalance_log.json` as shipped, an operator's copy
  applied). Under `node --test` it is a file in the test
  process's own temp folder, unless `LOG_FILE` names another. Lives
  outside `app-config/` because it's per-install runtime DATA, not
  config.
- **`app-data/pool-daily-counts.json`** — Runtime, gitignored. Each
  pool's rebalances today (UTC), by pool key, toward Max Rebalances /
  Day: saved at every rebalance and taken back as the bot starts, beside
  the counts read from the rebalance log, each pool keeping the larger
  (`src/bot/pool-daily-counts-file.js`). So a restart counts every
  rebalance made today whose count was saved, those missing from the
  rebalance log included: one whose log entry could not be written, and
  those in a log `npm run delete-all-caches-and-logs`, or
  `npm run build-and-start -- --delete-all-caches-and-logs`, removed. A
  log that cannot be read
  stops LP Ranger as it starts (see "File Failures"), so no start counts
  from one. A rebalance made while neither file could be written, as on
  a full disk, counts only until the next start. It holds one day: a
  file from an earlier day counts nothing. Small, it is replaced whole
  through a copy, so a write cut short leaves the last counts whole; a
  failed save is told as every file failure is, which stops LP Ranger.
  `npm run clean` deletes it; `npm run delete-all-caches-and-logs` and
  `npm run build-and-start -- --delete-all-caches-and-logs` keep it. Under
  `node --test` it is a file in the test process's own temp folder.

### File Failures

LP Ranger cannot go on without its files, so a file it cannot read or
write stops it: it sends the Telegram alert and simply exits, the
server stopping first, so it does not fail on a stopped bot.

Every file failure LP Ranger catches is told one way, through
`tellFileProblem` (`src/lib/file-problem.js`): a scan cache, the price
caches, the settings and their backups, the position records, the
rebalance log and today's rebalance counts, the wallet file and its
copy, the api keys, the PID file, the error and diagnostic logs, `.env`
(at the start, and in a Clear), a dashboard file the server serves, and
the shipped settings files. Each is told in the log, tagged `[files]`,
with the error, in words that say only what LP Ranger could not do to
which file ("could not read", "write to", "copy" or "delete"), and why,
from the error itself, never "permissions or disk full" where that is
not the case: a file error's code as Node
gives it (its permissions, a full or read-only disk, a folder where the
file should be, too many files open), JSON that does not parse, or text
that parses but is not what LP Ranger writes there; then what to do
about that cause. A JSON file that is not valid is a failure like any
other, and stops LP Ranger. The rebalance log adds its three steps, and
a Clear the lines of `.env` to remove by hand. A missing file is no failure of a read, a copy or a
delete, so a cache or a log not written yet tells nothing; a file LP
Ranger ships must be there, so missing it is told. Every failure is
told, the same one again included.

Each told failure is then handed to the program's stop
(`src/lib/stop-on-file-problem.js`), which acts on the first, once:

1. It says in the log that LP Ranger is stopping.
2. The server sends the Telegram alert for other errors, the failure's
   words and that LP Ranger is stopping, from a detached process
   (`notifyFileProblemBeforeExit`,
   `src/server/telegram-notifications/server-shutdown.js`), as the
   shutdown alert is sent, so it arrives though the server exits at
   once. It is sent only when the server holds the Telegram keys, which
   an unlock, the launch's key step or an import decrypts, and the Other
   Error alert is on, as shipped: otherwise the failure reaches the log
   alone. The headless bot sends none: the server, run unattended,
   sends every alert. A sender that cannot
   start is logged by its error's code alone, never with its arguments,
   which hold the bot token.
3. The server stops answering: it refuses every request and closes its
   open connections, so no request reaches a bot that is stopping, and
   an answer in flight, a Clear's included, is not sent. It keeps its
   port until the exit, so a second start fails on the port while this
   one finishes a move.
4. Nothing new starts (`markStopping`), and each position stops once its
   check has ended (`stopAll`), so a rebalance or compound under way
   finishes; the headless bot's single position, started outside the
   position manager, is waited for through its start. No scan is waited
   for, and nothing waits for a dashboard to read a dialog.
5. The process exits with status 1: at once when no bot is built yet,
   as at load, else once every position has stopped.

Each entry point hands the module its stop before it reads its first
file, the boot log's settings, and fills in the parts the stop acts on
as each is made: the alert once its module has loaded, the bot once
built, the server once made. Until a stop is handed in, as in a tool or
a test, a failure is logged alone. Until the process exits, the place
that met the failure carries on without the file: a cache reads as
empty, a write is not thrown, a settings reader goes on with its
fallback, and a rebalance's record-keeping finishes. Two of the files LP
Ranger reads and then writes back whole, the rebalance log and the P&L
epoch cache, are never written after a read of them failed, so a save
while LP Ranger stops cannot write over what could not be read. The
other caches written whole (historical prices, block times, token
symbols and the like) have no such guard: a save made while LP Ranger
stops replaces the file with what the process holds, and what is lost is
rebuilt from the blockchain and the price services.

The diagnostic log stops writing to its file at its own first failure
(`src/lib/log-file.js`), before telling it, so that failure's log line,
and every line after it, reach the terminal alone and the telling cannot
loop. A write racing the exit (`EBADF`) is no failure. One read tells
nothing: `readGlobalSetting` (`src/lib/bot-config-v2.js`) as
`src/lib/config.js` loads. The startup check runs before that load, and
refuses a file it cannot read; the same read for `GET /api/rpc-endpoints`, while
the server runs, tells. A wallet.json a save cut short left empty beside
a whole copy is no failure either: the copy recovers it
(`src/lib/wallet-manager.js`); with no copy to recover from, it is told.

A file a full disk or a crash cuts short could not be read at the next
start, which would then stop. So every scan cache is replaced whole
through a copy (`src/lib/shared-json-file.js`): written into a folder of
its own beside the file, then renamed over it, so a write cut short
leaves the last copy whole. The diagnostic log and the rebalance log are
written in place, a copy not being worth its cost for a log; a
rebalance log cut short is what
`npm run delete-all-caches-and-logs` and
`npm run build-and-start -- --delete-all-caches-and-logs` remove.

### The Dashboard's Three Settings Files

The dashboard's settings are split by when the page first needs each
one, and whether it can ask the server then. Each lives in one of three
files under `app-config/app-defaults-for-user-configurable/`.

| File | What it holds | How the page gets it | An operator's copy takes effect |
| ---- | ------------- | -------------------- | ------------------------------- |
| `ui-defaults_layout.json` | Layout: the dialog height. | Each build writes it into `src/client/web/css/ui-tokens.css` (`scripts/build-ui-tokens.js`). | After the next build and a page reload. While `npm run build-and-start` runs, saving the file builds. |
| `ui-defaults_non-layout_for-server-down-scenario.json` | The two settings the page uses while it cannot reach the server: how long it gives each startup question (`chainQueryTimeoutMs`), and how many unanswered questions turn the status pill to HALTED (`pollFailuresBeforeHalted`). | `npm run build` bundles the shipped copy into the page's script. | Never. |
| `ui-defaults_non-layout_for-server-up-scenario.json` | Every other dashboard setting, listed in [Configuration](configuration.md#dashboard-settings-the-server-sends). | The server sends it at `GET /api/ui-defaults`. | After a restart and a page reload. |

**Why the first two are built in.** A layout value that arrived after
the first paint would make the page jump. The server-down settings are
needed exactly when the server cannot be asked.

**How the server sends the rest.** `src/lib/ui-defaults.js` reads the
server-up file once, with the operator's copy on top, as each program
starts, right after the startup check (`src/server.js`, `src/bot.js`). An
on/off setting must be true or false. A setting the page turns into a
timer delay must meet the timer rule (`src/lib/timer-bounds.js`). Any other
must fall in its range in `setting-bounds.json`; the startup check
(`src/lib/settings-check.js`) refuses to start on one outside it. The
answer is kept for the life of the process, so the poll interval the
status answer repeats, the bot's wait for the dashboard to see a change
(`src/bot/dashboard-has-polled.js`, the interval times
`dashboard.pollsBeforeAssumedSeen`) and the figures the help quotes
(`src/server/resolved-settings.js`) are the values the page is sent.

**How the page uses them.** At startup the page asks the server for its
blockchain, then for these settings (`src/client/web/js/dashboard-ui-settings.js`),
and starts polling and its timers only once they arrive. Each request
that ends unanswered counts toward HALTED, as the blockchain's does.
Code reads a setting through `uiSetting(key)`, which refuses a read made
before the answer, naming the setting.

A few things can run before the answer. Each takes the cautious side
until it lands: privacy options blur wallet addresses and every USD
amount, sounds stay off, a copy icon keeps its tick, and the Activity
Log keeps every entry. A choice saved in the browser's Settings popover
always wins over a first-visit default.

**Where a new dashboard setting goes.** A layout value goes in the
layout file. A value needed while the server cannot be reached goes in
the server-down file. Anything else goes in the server-up file, with a
range in `setting-bounds.json` or a place under the timer rule, and the
page reads it through `uiSetting`.

### Rules for Where Future Config Files Should Live

1. **Shipped default for an operator-tunable value** (tracked, never
   rewritten by the app at runtime) →
   `app-config/app-defaults-for-user-configurable/<name>.json`.  Read
   via `src/lib/load-merged-defaults.js#loadMergedDefaults("<name>.json")`
   so per-install operator overrides at
   `app-config/user-configurable/<same-name>.json` are automatically
   layered on top (deep-merged; operator values win).  This is the
   ONLY way for new operator-tunable values to ship — direct edits to
   the file in `app-defaults-for-user-configurable/` are clobbered on
   every tarball upgrade.
2. **What the operator chooses that the app also writes** (a setting
   saved from the dashboard, the encrypted wallet or api keys) →
   `app-config/user-configurable/<name>.json`, whose contents git
   ignores (`app-config/user-configurable/*` in `.gitignore`).  Never
   `app-defaults-for-user-configurable/`: that folder holds only files
   the app never rewrites.
3. **What the bot records about a position** (a figure it worked out
   or logged) → a key in `RECORD_POSITION_KEYS`
   (`src/lib/bot-config-keys.js`), which `app-data/position-records.json`
   holds (`src/lib/util/position-records.js`).  Never a file under
   `app-config/`: `test/data-homes.test.js` fails the build.
4. **Format template** documenting a runtime file →
   `app-config/app-defaults-for-user-configurable/<name>.example.json`,
   beside the shipped defaults, as `api-keys.example.json` is (that
   folder is tracked whole), named in `NOT_SETTINGS_FILES`
   (`src/lib/settings-file-rules.js`) so the schema check passes it by.
5. **Scan cache** (can be deleted with no loss of data; rebuilt on
   demand from the blockchain or an API) →
   `app-data/scan-cache/<name>.json`, its path from `scanCachePath`
   (`src/lib/scan-cache-dir.js`).  DO NOT put caches in `app-config/` or
   `tmp/`.  A position's LP Position Accounting Ledger is the one file
   there with a folder of its own, its path from `ledgerPath`
   (`src/lib/lp-position-accounting-ledger-files.js`).

### Runtime Files Found at the Project Root

As the server, the headless bot and `scripts/import-wallet.js` load,
`migrateAppConfig()` (`src/lib/migrate-app-config.js`) looks at the
project root for runtime files that belong in `app-config/` or
`app-data/`. It moves
`.bot-config.json`, `.wallet.json` and `api-keys.json` into
`app-config/user-configurable/` (as `bot-config.json`, `wallet.json`
and `api-keys.json`), and `rebalance_log.json` into `app-data/`. It
deletes `.bot-config.backup.json` and `.bot-config.v1.json`, which
nothing reads. Running it again changes nothing:

- **No such file at the root** → does nothing, and creates no folder.
- **A root file, and none at its destination** → `fs.renameSync` it
  into place, logging each move.
- **Conflict** (a root file and the file at its destination both exist)
  → refuses that file, logs a warning, and leaves both untouched so the
  operator can resolve it by hand.
- **After a successful move** → later starts say nothing, since the
  root files are gone.

`fs.renameSync` is atomic within a single filesystem, so there is no window
where a file could be lost to an interrupted move.

### Test-Time Protection in scripts/check.js

`scripts/check.js` (which `npm run check` invokes) backs up every file
under the two operator-state directories — `app-config/user-configurable/`
and `app-data/`, with the scan caches in `app-data/scan-cache/` and the
LP Position Accounting Ledgers in their folder inside it — before
running tests, wipes them (preserving each
dir's tracked `README.md`), runs the full test suite, then restores the
originals in a `finally`, which an interrupt still reaches: SIGINT, SIGTERM and SIGHUP are caught until then. This prevents test-created fixtures from
ever clobbering live user state. The shipped-defaults directory
(`app-config/app-defaults-for-user-configurable/`, which holds the
tracked `api-keys.example.json` format template alongside the tunable
JSON defaults) is not touched at all — it's tracked repo content.

Under `node --test`, most of the operator's files a test could write are
files of the test process's own, and no `.env` is read. Which files,
those that are not redirected, and how a test names files of its
choosing are in docs/claude/CLAUDE-TESTING.md § "Temp folders". After the tests, the gate checks
that `app-config/user-configurable/`, `app-data/` and the shipped
settings folder hold exactly what they held before them, and fails the
run otherwise (the "Folders kept" row; `scripts/_folder-snapshot.js`).

---

## Bot Config Defaults

[`app-config/app-defaults-for-user-configurable/bot-config-defaults.json`](../app-config/app-defaults-for-user-configurable/bot-config-defaults.json)
holds the default values for every Bot Configuration input the dashboard
exposes, more keys with no input of their own, and nested groups. Where
a position has no value of its own, the bot reads this file, an
operator's copy on top, through `readBotConfigDefaults`. The dashboard
fetches the same defaults from `GET /api/bot-config-defaults`, with
`.env` on top ([`src/server/resolved-settings.js`](../src/server/resolved-settings.js)),
so its inputs, Default buttons and help show what the bot runs on. A
position's own values live in `app-config/user-configurable/bot-config.json`.

**Top-level keys with an input in the Bot Configuration panel:**

| Key | Default | Description |
| --- | --- | --- |
| `approvalMultiple` | `20` | ERC-20 approval multiplier for swap allowances |
| `rebalanceOutOfRangeThresholdPercent` | `5` | % move past the position boundary before a rebalance triggers |
| `rebalanceTimeoutMin` | `180` | Minutes continuously OOR before a rebalance is due; it still passes every gate an automatic rebalance passes, the throttle and the daily cap included (`0` = disabled) |
| `slippagePct` | `0.75` | The default for both Slippage rows (`slippagePctToken0`, `slippagePctToken1`): a token with no figure of its own uses it. Not saved per position |
| `minRebalanceIntervalMin` | `10` | Minimum gap between back-to-back rebalances on the same pool |
| `maxRebalancesPerDay` | `5` | Per-pool daily rebalance cap (UTC reset; every successful rebalance counts) |
| `offsetToken0Pct` | `50` | Position offset bias toward token0 (50 = balanced) |
| `impermanentLossGuardPct` | `15` | Most a position may have lost before the bot stops rebalancing it — see [Impermanent Loss Guard](#impermanent-loss-guard) |
| `gasFeePct` | `1` | A swap, in a rebalance or a compound, is skipped when its gas would cost more than this percent of its value. Its input is the Settings menu's Gas Fee Threshold dialog, not this panel |
| `rangeOverrideEnabled` | `false` | Bot Configuration → Range "No Override" toggle. `false` re-uses the position's existing on-chain range |
| `rebalanceRangeWidthPct` | `80` | Value the Price Range Extension row's "Default" button applies. Not auto-populated into the input |
| `fullRangeRebalanceEnabled` | `false` | Mint the next rebalance across the full tick range, for a position with no Full-Range choice saved, while its Range settings apply. `GET /api/status` publishes it for the checkbox (`fullRangeSetting`, [`src/bot/range-override.js`](../src/bot/range-override.js)) |

**Validation bounds.** None live here: every range is in
`setting-bounds.json`, at the setting's own key (see the file inventory
above).

**No Bot Configuration input.** These have no field in the panel.
Whether they can be changed at runtime at all depends on membership of
`GLOBAL_KEYS` in [`src/lib/bot-config-keys.js`](../src/lib/bot-config-keys.js): a key
in that list is accepted by `POST /api/config`, and one that is not can
only be changed by editing
`app-config/user-configurable/bot-config-defaults.json` (or, for
`checkIntervalSec`, `CHECK_INTERVAL_SEC` in `.env`) and restarting.

| Key | Default | Changed by | Description |
| --- | --- | --- | --- |
| `checkIntervalSec` | `300` | the JSON file or `CHECK_INTERVAL_SEC` in `.env`, then restart | Seconds between the bot's checks of every position. One global value, since the dashboard's idle and wake timing are built on it |
| `rebalanceGasDeferPct` | `0.5` | the JSON file, then restart | A rebalance waits when its gas would cost more than this percent of the position's value |
| `gasDeferRetrySec` | `3600` | the JSON file, then restart | How long a waiting rebalance waits before the bot looks again, in place of the poll interval |
| `moralisEnabled` | `true` | the Price Services dialog | Whether the stored Moralis key is used for price lookups. Separate from whether a key exists, so switching it off stops the calls without discarding the key — which is what an operator wants when a quota runs out. The control is disabled when no key is configured. This default, an operator's copy on top, decides until the switch is saved (`keyEnabledIn`, [`src/lib/price-service-keys.js`](../src/lib/price-service-keys.js)) |
| `coingeckoEnabled` | `true` | the Price Services dialog | Whether the stored CoinGecko key is used. Off, every CoinGecko request goes to GeckoTerminal with no key, and a listed coin's hourly price is not asked for. It changes nothing while no key is stored. Decided as `moralisEnabled` is, and applied from the next price lookup on |
| `dextoolsEnabled` | `true` | the Price Services dialog | Whether the stored DexTools key is used. Off, DexTools is not asked, and the next service in the order answers. It changes nothing while no key is stored. Decided as `moralisEnabled` is, and applied from the next price lookup on |
| `currentOnlyPriceServiceOrder` | `dextools`, `dexscreener` | the Price Services dialog | The order the price services that give only a token's price now are asked in, as a list naming each once — see [The Order of the Price Services](#the-order-of-the-price-services). Applied from the next price lookup on |
| `currentAndHistoricalPriceServiceOrder` | `coingecko`, `defillama`, `moralis` | the Price Services dialog | The order the price services that give a token's price now and at a past moment are asked in, as a list naming each once. Applied from the next price lookup on |
| `priceCacheTtlMs` | `120000` | `POST /api/config` | In-memory token-price cache TTL — see [Idle-Driven Price-Lookup Pause](#idle-driven-price-lookup-pause) |
| `dustUnitPriceCacheMultiplier` | `30` | `POST /api/config` | Dust-unit-price TTL as a multiple of `priceCacheTtlMs` |
| `moveCacheTtlMs` | `4000` | `POST /api/config` | Cache TTL for the fresh-price window around a rebalance or compound |
| `pricePauseExceptionPollWindowMultiple` | `10` | `POST /api/config` | Poll cycles between the balanced-band notifier's fresh-price probes. The dashboard reads it to label the resulting cadence next to the checkbox, but offers no field to set it |
| `getLogsChunkSize` | `9000` | the JSON file, then restart | Widest block span any `eth_getLogs` call may request, up to 10,000 — see [RPC Request Pacing and Log Chunking](configuration.md#rpc-request-pacing-and-log-chunking) |
| `globalRPCRequestRateIntervalMS` | `222` | the JSON file, then restart | Minimum milliseconds between any two JSON-RPC requests leaving the process, 5 to 2000; the low end only against a node of your own |

**`lowGasThresholds`** — drives Mission Control's gas badge,
`Gas Running Low` or `GAS CRITICAL — Top Up Now`, through
[`src/bot/gas-monitor.js`](../src/bot/gas-monitor.js).
Not exposed in the UI.

| Key | Default | Description |
| --- | --- | --- |
| `worstCaseGasFactor` | `91` | Worst-case rebalance gas in units of a 21k native send |
| `safetyMultiplier` | `3` | Headroom factor over the worst case |
| `standardSendGas` | `21000` | EVM constant for a no-calldata native transfer |

**`residualCleanup`** — drives the Automatic Residual Cleanup in
[`src/bot/bot-cycle-residual.js`](../src/bot/bot-cycle-residual.js). Not exposed
in the UI.

| Key | Default | Description |
| --- | --- | --- |
| `delayMs` | `600000` | Wait (ms) after a rebalance before the wallet's coins of the pool are measured |
| `thresholdPct` | `5` | Share (%) of the position and the wallet's coins of the pool together, held by those coins, above which a cleanup sweeps them in |

The cleanup sweeps as many of the wallet's coins of the pool as it can
into the position: a rebalance mints with every coin of the pool's two
in the wallet, whoever's it is. So it measures the wallet's whole
balance of the two coins, at the poll's prices, which the poll reads
once (`deps._walletPoolCoinsUsd`, `ledgerFigures`,
`src/bot/wallet-pool-coins.js`): the position's own leftovers, a deposit
still waiting, coins that are no position's, and coins another managed
position holds in the wallet. It reads no ledger, since it is no P&L
figure; the ledgers record whose coins its mint used, so every
position's figures stay right. Once its rebalance holds the lock, it
reads the wallet again, and sends no rebalance when the share has fallen
to the threshold meanwhile, or when the wallet cannot be read
(`confirmResidualCleanup`, then `cancelResidualCleanup`, from
`_executeAndRecord` in `src/bot/bot-cycle.js`); such a cleanup is not
counted as used.

**`ilGuardRetry`** — paces retries of a rebalance the Impermanent Loss
Guard has rejected, in [`src/bot/il-guard.js`](../src/bot/il-guard.js). Not
exposed in the UI. Each has a range in `setting-bounds.json`, a minute
to thirty days, so a mistyped value cannot turn the guard into a
per-poll retry.

| Key | Default | Description |
| --- | --- | --- |
| `baseMs` | `14400000` | First retry delay (4 h) |
| `maxMs` | `604800000` | Ceiling the doubling ladder holds at (7 days) |

**`throttleDoubling`** — the three numbers behind doubling mode, read by
[`src/bot/throttle.js`](../src/bot/throttle.js): how many rebalances in how wide
a window switch it on, and how long a quiet spell clears it. No input;
the dashboard's Doubling Trigger Window label shows the numbers in force.
Defaults and ranges are in [Configuration](configuration.md).

**`poolLiquidityChart`** — the chart under Position Stats, Your Position
in the Entire Pool, read by
[`src/bot/pool-liquidity.js`](../src/bot/pool-liquidity.js) each time a
chart is asked for. Not exposed in the UI; the chart's help quotes
`coveragePct`. See
[The Chart of a Position in Its Entire Pool](#the-chart-of-a-position-in-its-entire-pool).

| Key | Default | Description |
| --- | --- | --- |
| `coveragePct` | `99` | Percent of the pool's coins, by worth, between what the chart calls the edges of the entire pool; the rest is left off, half at each end |
| `maxBars` | `2000` | The most bars one answer holds; past it each bar stands for a group of ticks and shows the fullest |
| `answerBytesMaxPerRequest` | `100000` | The largest answer, in bytes, an rpc endpoint is asked for in one request of the read of a pool's ticks |

---

## Security

All security detail now lives in [`docs/security.md`](security.md): what is
at stake, the controls in effect across network, message, key-management,
crypto, validation, injection, filesystem, on-chain, supply-chain and
runtime layers, and the lint and test gates enforcing each one.

Entry points worth knowing:

- [Summary of Primary Controls](security.md#summary-of-primary-controls) —
  the short list, in plain language.
- [On-Chain / Transaction Security](security.md#on-chain--transaction-security)
  — nonce serialization, the TX recovery pipeline, slippage guards and swap
  gates.
- [Supply Chain & Dependencies](security.md#supply-chain--dependencies) — the
  pinning policy and what `npm audit` is allowed to fail on.
- [Code Review Controls](security.md#code-review-controls) — the rules a
  change has to pass before it can ship.

---

## Test

`npm run check` runs each test file of the suite in a process of its own,
many at once. How to write and run tests is in
[`docs/claude/CLAUDE-TESTING.md`](claude/CLAUDE-TESTING.md); this
section covers a failure that says nothing about the code under test.

The tests of the settings and caches transfer tool run two programs of
the computer's, `xz` and `tar`. Without `xz` they fail, saying how to
install it.

### A Test File That Fails as It Loads

Several test files copy the shipped settings folder,
`app-config/app-defaults-for-user-configurable/`, into a temp folder of
their own as they load, so they can change a setting without touching
the tracked file (`useShippedDefaultsCopy`,
`test/helpers/shipped-defaults-copy.js`): `test/lp-providers.test.js`,
`test/setting-labels.test.js`, `test/boot-log-file.test.js` and
`test/load-merged-defaults.test.js`, and through
`test/helpers/help-settings-moved.js` `test/help-figures.test.js` and
`test/param-help-figures.test.js`. The copy reads each file
the folder lists, one at a time. A file listed but gone before it is
read fails the copy, and with it the whole test file, before any of its
tests runs.

**What it looks like.** The gate's summary names one of those files
under Failures, with no failing test of its own: the file failed at
load. The test total is short by that file's tests. The error is ENOENT,
"no such file or directory", raised in `useShippedDefaultsCopy`. Run the
gate again: if it passes, the failure was this one, and the code under
test was never reached.

**What causes it.** Every test process reads the shipped folder, many
at the same time. A test that writes or removes a file there, even for
a moment, can fail another test's copy. Tests change a copy of their own
instead, and three things hold them to it.
`test/tests-leave-shipped-files-alone.test.js` fails any test whose
source writes into the folder, by a path built from the repo or from
the loader's own `DEFAULTS_DIR`. The gate itself checks, after the
tests, that the folder holds exactly what it held before them, and
fails the run naming each file created, removed or written, however
the test reached it (the "Folders kept" row; `scripts/_folder-snapshot.js`).
And the loader takes `LP_RANGER_DEFAULTS_DIR` and
`LP_RANGER_USER_CONFIG_DIR`, so a test can point it at folders of its
own before requiring it (`src/lib/load-merged-defaults.js`).

**If it fails again.** The helper prints a report before it throws. Under
`npm run check` it goes to `test/report-artifacts/tests.tap`, with the
failing file's other output; the gate's summary names only the file. It
begins `[shipped-defaults-copy] The copy of the shipped settings failed`.
Read it like this:

- **The error** names the file that failed, with both of its paths. A
  name `git ls-files app-config/app-defaults-for-user-configurable`
  does not list means something wrote that file into the folder while
  the tests ran. Search the tests for the name.
- **The copy's folder**: `GONE` means the copy's own temp folder was
  removed, not a shipped file. The folder is named for its process,
  so look for code that removes a test folder without first asking
  whether its process still runs, the question
  `removeLeftoverTestTempFolders` (`src/lib/test-temp-folders.js`)
  asks.
- **The shipped folder** lists what it held as the copy failed. A
  stranger in it is the writer's file, caught in the act.
- **Test folders** lists each LP Ranger test folder in the temp
  directory, with its process and whether that process still ran. A
  folder missing while its process ran was removed by someone else.

To catch a writer the report misses, watch the folder through one gate
run: a few lines of Node's `fs.watch` on the folder, logging each name
it reports with the time, show every file created or removed there. A
copy that retries on failure would hide the writer, and the writer can
fail other tests too, so find and fix the writer instead.

---

## Check Report Artifacts

`npm run check` (via `scripts/check.js`) runs the build, then lint +
tests + coverage + security audits, and writes a full set of report
artifacts to `test/report-artifacts/`. The whole directory is gitignored —
timings and machine-specific data are noisy and not worth committing.

Among the lint's tools is zizmor, an outside project's checker of GitHub
Actions workflows for security problems, such as an action named by a
tag its owner can move to other code. `run-zizmor`, a command of
crypto-price-fetchers, runs it from zizmor's official release, checked
against the SHA-256 crypto-price-fetchers pins, and only a finding of
high severity fails the gate. `run-zizmor --check`, among the security
audits, downloads every archive of that release and checks each, with
the program in it, running nothing.

### Layout

```text
test/report-artifacts/
├── report.pdf                Unified PDF of all results (pdfmake + Roboto)
├── config-values.tap         Raw TAP v14 from the shipped-config tests, run first
├── tests.tap                 Raw TAP v14 from `node --test`
├── text-reports/             Human-readable text outputs
│   ├── summary.txt               Overall overview (cli-table3, no ANSI)
│   ├── summary.md                Same overview, GitHub-flavored markdown
│   │                              (CI appends it to $GITHUB_STEP_SUMMARY)
│   ├── tests-summary.txt         Test rollup: slowest, failures, coverage
│   ├── eslint-timing.txt         ESLint TIMING=1 slowest-rules capture
│   ├── markdownlint.txt          markdownlint-cli2 stylish text output
│   ├── prettier-js.txt           prettier --check output for the js files
│   ├── prettier-json.txt         prettier --check output for the json files
│   ├── prettier-yaml.txt         prettier --check output for the yaml files
│   ├── actionlint.txt            github-actionlint output for the workflows
│   ├── zizmor.txt                run-zizmor --min-severity high output for
│   │                              the workflows
│   └── zizmor-check.txt          run-zizmor --check: whether zizmor's
│                                  release archives match their SHA-256
└── raw-data/                 Machine-readable tool outputs
    ├── eslint.json               eslint --format json-with-metadata
    ├── eslint-config.json        eslint --print-config, the rules in force
    ├── stylelint.json            stylelint --formatter json
    ├── stylelint-config.json     stylelint --print-config, the rules in force
    ├── html-validate.json        html-validate -f json
    ├── npm-audit.json            npm audit --json
    ├── security-lint.json        eslint -c eslint-security.config.js --format json
    ├── security-lint-config.json The security lint's rules in force (--print-config)
    ├── secretlint.json           secretlint --format json
    ├── lint-svg.json             scripts/lint-svg.js --json
    ├── knip.json                 knip's unused files, as json
    ├── unused-src-modules.json   scripts/check-unused-src-modules.js --json
    ├── openapi-sync.json         scripts/check-openapi-sync.js --json
    ├── lcov.info                 lcov coverage report of the test run
    ├── kept-folders.json         What the tests changed in the install's
    │                              folders, or why they were not compared
    └── exit-codes.json           Per-tool exit codes captured by check.js
```

### The shipped config values are tested first

The gate first runs the tests of the shipped config files,
`test/setting-bounds.test.js`, `test/shipped-config-values.test.js` and
`test/shipped-env-example-values.test.js` (`configValueTests()` in
`scripts/check.js`). A bad value breaks
whatever reads it, and the suite reports each breakage as its own
failure; run first, these tests name the cause in their own Config
values row, at the head of every failure list. The rest of the suite
runs either way.

### What's in the Summary / PDF

- Overall PASS / FAIL
- Per-check result row (pass/fail + one-line detail: error counts, rules
  loaded, files scanned, duration, coverage %)
- Slowest 5 ESLint rules (from `TIMING=1`)
- Slowest 5 tests (parsed from TAP per-test `duration_ms`)
- Test failures (name + count, up to 10)
- npm audit severity breakdown (critical / high / moderate / low / info)

### Workflow

1. `npm run check` runs `npm run build`, and checks nothing before the
   build is done, since the checks read what it writes. A build that
   fails ends the run there, with no report.
2. It then runs each tool and writes its raw output into
   `raw-data/`, the text-only captures (`eslint-timing.txt`,
   `markdownlint.txt`, the three `prettier-*.txt` files,
   `actionlint.txt`, `zizmor.txt` and `zizmor-check.txt`) into
   `text-reports/`, and the two TAP files at the
   top of `test/report-artifacts/`. Then it runs
   `scripts/check-report.js`, which parses everything, prints the
   terminal summary, and writes `text-reports/summary.txt`,
   `text-reports/summary.md`, `text-reports/tests-summary.txt`, and
   `report.pdf`.
3. `npm run view-report` opens the PDF (uses `xdg-open`; Linux dev box).
4. To re-render the summaries and PDF **without** re-running any tools
   (e.g. after tweaking `scripts/check-report-pdf.js`), just run
   `node scripts/check-report.js` — the aggregator reads the
   previously-captured `raw-data/` files and regenerates everything.
5. GitHub Actions (`.github/workflows/ci.yml`) runs `npm run check` on the
   Node 24/26 matrix, each job capped at 20 minutes against a hang no
   test's time limit can end, appends `text-reports/summary.md` to
   `$GITHUB_STEP_SUMMARY` so the rollup renders inline on every run page,
   and uploads the whole `test/report-artifacts/` directory as a
   downloadable workflow artifact (`check-report-node-<ver>`). Reviewers
   can read the summary without clicking anywhere, and download the PDF +
   raw data when they need to dig deeper.

### Adding a New Tool to the Report

1. Add the tool invocation to `scripts/check.js` with its JSON/TAP
   formatter flag, redirecting stdout into `raw-data/<tool>.json`.
2. Capture its exit code into `exit-codes.json` alongside the others.
3. Add a parser function to `scripts/check-report-parse.js`.
4. Wire it into `loadResults()` in `scripts/check-report.js` and add a
   row to `overviewRows`.
5. Add a section (or table row) to `scripts/check-report-pdf.js` if it
   deserves its own block in the PDF.

The aggregator never re-runs tools itself, and `check.js` never parses
JSON — keeping the two concerns separate means a broken PDF template
can't corrupt raw tool data, and a broken parser can't corrupt a
previously-good PDF.

---

## API Documentation

The authoritative reference for every HTTP route, request/response schema,
and status code the server exposes is the **OpenAPI 3.0 spec** in
[`docs/openapi.json`](openapi.json), rendered as an interactive explorer
by a lightweight local HTTP server that uses **[Scalar](https://scalar.com)**
(`@scalar/api-reference`) as the renderer. Scalar has a polished native
dark theme that matches the rest of LP Ranger's palette, plus interactive
"Try it out" support — it's a modern replacement for the old Swagger UI.
The brief ROUTES list in [`src/server.js`](../src/server.js)'s file-header is a
human-readable index, not the full spec.

### Starting the Local API Reference Server

```sh
npm run api-doc
```

This runs [`scripts/api-doc.js`](../scripts/api-doc.js), which builds the
reference, then starts a standalone HTTP server on
**<http://localhost:5556>**. The server is independent of the main
dashboard — you can run it alongside `npm start` (which uses port 5555)
without conflict.

How it works:

- [`scripts/build-api-doc.js`](../scripts/build-api-doc.js) writes three
  files into `tmp/api-doc/` (gitignored). `openapi.json` is
  `docs/openapi.json`. `scalar-standalone.js` is Scalar's standalone browser
  bundle, from `node_modules/@scalar/api-reference/dist/browser/`.
  `index.html` is a shim that loads it.
- The shim passes `data-url="/openapi.json"` and
  `data-configuration='{"darkMode":true,…}'` to Scalar's bootstrap
  `<script id="api-reference">` element.
- Every full build writes these files too ([The Build](#the-build)); a
  watch's builds do not. A spec that is not valid JSON fails the build,
  which names the file.
- The server reads the files from disk on every request. With it running,
  an edit to the spec shows after the next full build and a reload of the
  page.

The server is hand-written Node HTTP. It answers `/`, `/index.html`,
`/openapi.json` and `/scalar-standalone.js`. Everything else 404s.

Stop the server with `Ctrl-C`. There is no shared PID file or `npm run
stop` integration for it — it's a dev tool, not part of the bot's
runtime.

### Updating the Spec When the API Changes

The spec is a single hand-maintained file at
[`docs/openapi.json`](openapi.json). There's **no code generation** —
route handlers do not auto-publish their schemas — so any route change,
in `src/server.js` or any `src/server/` module that registers a route,
must be mirrored by hand into `openapi.json`.

Hand-maintenance drifts on its own, so
[`scripts/check-openapi-sync.js`](../scripts/check-openapi-sync.js) runs
as a gate in both `npm run lint` and `npm run check` — see step 7 below.
It is what makes step 8 enforceable rather than aspirational.

Typical workflow when you add, rename, or change an API route:

1. **Make the code change** in the appropriate route module, in
   `src/server/`, and its call-site in `src/server.js`. What the route
   asks of the bot goes through the bot's interface
   (`src/bot/bot-interface.js`), its work in a module under `src/bot/`
   that returns a result (CLAUDE.md, "The bot's interface"). Add/update
   the test in `test/server-*.test.js`.
2. **Open [`docs/openapi.json`](openapi.json)** and find (or add) the
   entry for the affected path under the top-level `paths` object. The
   file is organised by path first, then HTTP method:

   ```json
   "paths": {
     "/api/position/manage": {
       "post": { "tags": [...], "summary": "...", "requestBody": {...}, "responses": {...} },
       "delete": { ... }
     }
   }
   ```

3. **Update the fields that changed:**
   - `summary` and `description` — human-readable route purpose.
   - `tags` — one of the top-level tags declared in the `tags` array
     (`Status`, `Config`, `Wallet`, `Positions`, `Rebalance`,
     `Compound`, `System`, `UI`, `API Keys`, `Telegram`,
     `Price Lookups`). Add a new tag if the route doesn't fit any
     existing category, and declare it in that array — a tag used
     without a declaration still groups routes in the rendered page,
     but with no description, so the omission is invisible.
   - `requestBody.content.application/json.schema` — the JSON shape of
     the expected request body, either inline or as a `$ref` into
     `components.schemas`.
   - `responses` — at minimum a `200` (or `201`/`204`) success case and
     the error cases the handler actually returns (`400`, `401`, `404`,
     `409`, `500`). Each response's `content.application/json.schema`
     documents the return shape.
4. **Reuse component schemas where you can.** Common shapes live under
   `components.schemas` at the bottom of the file (positions, wallet
   status, etc.). Add new shared shapes there rather than inlining the
   same object in multiple routes.
5. **Verify the spec renders.** Either:
   - Start Scalar with `npm run api-doc` and open
     <http://localhost:5556> — every path should render in the sidebar
     under the correct tag. If it is running already, run `npm run build`
     and reload the page. Invalid spec structure surfaces as a Scalar
     runtime error in the browser console.
   - Or validate headlessly: `npm run build` will at least catch JSON
     syntax errors. For a full OpenAPI 3.0
     validation pass, paste the file into
     <https://editor.swagger.io> — it's browser-side and doesn't
     require installing anything.
6. **Click through the affected route in Scalar's "Try it out"
   panel** to confirm the request body, response codes, and
   content-types render as expected.
7. **Run `npm run check`.** Three gates cover the spec:

   - `prettier --check "**/*.json"` — formatting.
   - **`openapi-sync`** — its own row in the check summary, run from
     [`scripts/check-openapi-sync.js`](../scripts/check-openapi-sync.js)
     and also part of `npm run lint`, so the pre-commit hook catches
     drift before it reaches CI. It enforces that every registered
     route is documented, every documented route still exists, every
     key `POST /api/config` accepts appears in its schema (read from
     the real `SETTING_POSITION_KEYS` / `GLOBAL_KEYS` allowlists), every
     dashboard setting `GET /api/ui-defaults` sends appears in its
     response schema and no other (read from `UI_SETTING_KEYS` in
     `src/lib/ui-defaults.js`), every operation has a summary and at least
     one response, and every tag is both declared and used. On failure
     it names each mismatch.
   - [`test/openapi-coverage.test.js`](../test/openapi-coverage.test.js)
     — drives that same checker against mutated in-memory copies of the
     spec, so a rule that gets quietly dropped fails a test instead of
     silently passing everything.
8. **Commit the spec change in the same commit as the route change**
   — this keeps the spec and the implementation from drifting in
   reviewable diffs.

Two routes are matched on the url rather than by a `"METHOD /path"`
handler entry, so the checker's scan cannot see them: a closed
position's history (`GET /api/position/{tokenId}/history`), and the
csrf token (`GET /api/csrf-token`), which the csrf check answers before
the route table. They are listed by name in `DYNAMIC_ROUTES` at the top
of `scripts/check-openapi-sync.js`, and the check requires each to be in
the spec, as it does every other route. A third has to be added there
deliberately.

### Reference

- `info.title` / `info.version` — bump `info.version` when you ship a
  breaking API change.
- `servers[]` — the local dev server URL. Not exercised in production
  (there's no hosted instance), but the value matters for Scalar's
  "Try it out" feature: requests go to whatever URL is listed here.
- `components.schemas` — shared request/response shapes.
- `tags[]` — category labels that group routes in the UI sidebar. Add
  a new tag only when a route genuinely doesn't fit an existing one.

---

## `src/server.js`

`src/server.js` is the execution entry point for the dashboard+bot process
(`npm start` / `npm run build-and-start`). The headless-bot variant
(`npm run bot`) is a thin wrapper around the same internals; see
[`src/bot.js`](../src/bot.js) for that path.

What happens when the process starts, in order:

1. **`--help` / `-h` short-circuit.** If the flag is on `argv`,
   [`src/server/server-cli-help.js`](../src/server/server-cli-help.js)
   prints the usage text (its shared options and environment from
   [`src/lib/cli-help.js`](../src/lib/cli-help.js)) and the process
   exits with status 0 — nothing below runs.
2. **The stop on a file failure is set, the log file opens and every
   setting is checked.** Before the first file is read, the stop that a
   file failure starts is handed to `handleFileProblemsWith`
   (`createStopOnFileProblem`,
   [`src/lib/stop-on-file-problem.js`](../src/lib/stop-on-file-problem.js);
   see [File Failures](#file-failures)), so from here on a file LP Ranger
   cannot read or write stops the process. Then
   `bootLogFile()` ([`src/lib/boot-log-file.js`](../src/lib/boot-log-file.js))
   opens the log file when one is asked for, and
   `refuseToStartOnBadSettings()`
   ([`src/lib/settings-check.js`](../src/lib/settings-check.js)) names
   every setting that is wrong, and every problem with an LP Position
   Accounting Ledger
   ([The Check at Startup](#the-check-at-startup)), and stops the
   process if there is one.
   Right after it, the dashboard settings are read and kept for the life
   of the process (`readUiDefaults`, `src/lib/ui-defaults.js`), so an
   edit made while the server runs waits for the next start and its
   check. Every line goes through [`src/lib/log.js`](../src/lib/log.js), which
   colors bracketed prefixes like `[server]`, `[bot]`, `[rebalance]`.
3. **Core modules are required.** `http`, `fs`, `path`, then the app's
   own modules: `config` (env-var parsing), `walletManager`,
   `bot-config-v2`, `migrate-app-config`, the server's own modules in
   `src/server/`, and the bot's interface,
   [`src/bot/bot-interface.js`](../src/bot/bot-interface.js), the one
   bot module the server loads. Requiring `src/lib/config.js`
   also loads `app-config/app-defaults-for-user-configurable/chains.json` for the current
   `CHAIN_NAME`, and runs the startup checks that stop the process on a
   setting outside its range (see
   [Reading Configuration Values](#reading-configuration-values)).
4. **Runtime files at the project root are moved.** `migrateAppConfig()`
   moves each to its home: `.bot-config.json`,
   `.wallet.json` and `api-keys.json` into `app-config/user-configurable/`,
   `rebalance_log.json` into `app-data/`; it deletes
   `.bot-config.backup.json` and `.bot-config.v1.json`. Idempotent — a
   no-op once the root holds none. See
   [Runtime Files Found at the Project Root](#runtime-files-found-at-the-project-root).
5. **On-disk bot config is loaded.** `loadConfig()` reads
   `app-config/user-configurable/bot-config.json`. A successful load
   also writes the sibling
   `app-config/user-configurable/bot-config.backup.json` as a safety net.
6. **The bot is built.** `createBot()` puts the rpc endpoints into
   service, reads the price library's cache lifetimes, makes the single
   rebalance lock (async mutex) and position manager every bot loop in
   the process shares, and seeds today's per-pool rebalance counts from
   the rebalance log, raised to the counts saved apart from it
   (`app-data/pool-daily-counts.json`). Every route asks the bot for what it needs through
   the operations `createBot` returns. Then one line per saved position
   is logged, naming its NFT and its status, so config-stomp incidents
   are visible in the console at boot.
7. **The HTTP server is created.** `http.createServer(handleRequest)`
   builds the server object. `requestTimeout` is left at Node's own
   default: it bounds how long a client may take to **send** a request,
   not how long a handler may take to answer one, so raising it does
   nothing for a long-running scan and only weakens a slow-client
   guard.
8. **If run directly (`require.main === module`)**, the server first
   installs its error guard (`src/server/server-error-guard.js`: an
   uncaught rpc timeout, network or server error is logged, and any
   other ends the server) and reads the shutdown timings, then:
   1. `start()` calls `server.listen(PORT, HOST)` and logs the
      blockchain name, NFT factory, wallet address (or `(not loaded)`),
      dashboard URL, `/api/status` URL, port, and `/health` URL.
   2. As soon as it is listening, before it reads a request, it deletes
      the previous run's error log, puts the wallet's files right
      (`settleWalletFile`, src/lib/wallet-manager.js), and makes the
      safety copies of bot-config.json and the records file
      (`backUpSettings`, src/lib/bot-config-v2.js; it loaded both without
      them). A second start, which fails on the port, never gets this far, so it changes
      none of these files under the server already running. Then it writes `tmp/lp-ranger.pid` (removed
      by an `exit` hook on any exit the process makes itself; only a
      process killed outright leaves it) and installs the
      `SIGINT` and `SIGTERM` handler. Both come before the wallet key is
      resolved, which can wait on a prompt, so a signal during a slow
      start still shuts down cleanly. The handler marks the app
      stopping for good, so no position starts and no move begins
      after it (`_bot.markStopping()`, src/bot/app-phase.js), sends the
      shutdown alert, starts `_bot.stopAll()`, closes the HTTP server,
      and exits within `shutdown.exitTimeoutMs` (three seconds as
      shipped) whether or not a rebalance or compound has finished.
      `npm run gentle-stop` is the stop that waits for one, and for a
      scan under way.
   3. `_tryResolveKey()` (src/server/server-routes.js) tries to obtain
      the wallet private key — either from `PRIVATE_KEY` in `.env`, from a
      `WALLET_PASSWORD`-decrypted `app-config/user-configurable/wallet.json`, or,
      only when the server was started with `--unlock-at-terminal`, from a password
      typed at the terminal prompt.
      - On success: when the key came from a password, it first
        decrypts the stored api keys (Telegram's and the price
        services') with it, logging a failure and going on; then it hands the bot the key
        (`setPrivateKey`) and asks it to start the positions saved as
        managed
        (`startManagedPositions`), one bot loop per position whose v2
        config has `status: 'running'`, on
        this chain and in this wallet (src/bot/auto-start.js). The
        starts are staggered by the poll interval divided by the
        number of positions (150 seconds apart for two at the default
        300), so they don't all poll the RPC on the same tick. The
        start-up ends early once a stop begins.
      - If the wallet is locked and the server was not started with
        `--unlock-at-terminal`: logs
        `Wallet locked — unlock via dashboard to start bot.` and
        enters dashboard-only mode until the user unlocks via
        `POST /api/wallet/unlock`.
      - If no wallet exists and the server was not started with
        `--unlock-at-terminal`: logs `No wallet key — dashboard-only mode`.
      - With `--unlock-at-terminal` and no key, from neither the prompt
        nor a dashboard unlock while it waited, it logs an error and the
        process exits with status 1.
      - With a `PRIVATE_KEY` for another wallet than the one imported, it
        refuses to start (`_refuseLaunch`): it logs both wallets and
        what to do, ending "Then restart the server. The server is
        stopping now.", and every status answer carries that as
        `startRefusal`, which each open dashboard tab shows in its LP
        Ranger cannot start dialog, closing the Unlock dialog; a lock
        check answering later opens none. Nothing starts meanwhile, and
        a Clear Wallet and an unlock are refused, the answer saying that
        LP Ranger cannot start and is stopping. Once the tabs have had time
        to ask (the dashboard's poll interval, `dashboardPollIntervalMs`,
        times `pollsBeforeAssumedSeen`: 7.5 s as shipped), the process
        exits with status 1, without waiting for anyone to read the
        dialog.
      - It stands aside, taking no key and starting nothing, while a
        wallet import is under way, and once the bot holds a key, as
        when the dashboard was unlocked while the launch waited on the
        prompt or a decrypt. It asks before the wallet's decrypt, again
        after it, and again after the api keys'. A Clear Wallet is
        refused from its first step until the start-up it begins has
        finished, or until the step ends without one: the key step
        marks the wallet in use until the start-up has begun or the step
        has ended, and the start-up refuses a Clear until it ends. Standing aside at the
        `--unlock-at-terminal` prompt after a dashboard unlock, the step
        ends only once the prompt is answered; pressing Enter there ends
        it.
9. **If imported as a module (e.g. from a test)**: nothing in step 8
   runs. The caller controls `start()` / `stop()` lifecycle explicitly.

`handleRequest()` takes every request, in this order:

1. cors, then csrf (`src/server/server-cors.js`,
   `src/server/server-csrf.js`). The csrf check answers
   `GET /api/csrf-token` itself and refuses every request but a GET
   without a valid token; a browser's preflight (OPTIONS), which the
   cors check answers first, needs none. Each request under `/api/` then resets the
   server's idle countdown (`markActivity`, `src/server/server-pause.js`).
2. The route table, which maps method+path to a handler. Two small
   routes are answered in `src/server.js` itself: `GET /health` and
   `GET /api/wallet/status`. The rest are built in `src/server/`:
   [`server-routes.js`](../src/server/server-routes.js) (settings, api
   keys, wallet import and reveal, the held stop, and the Telegram
   routes from `telegram-notifications/server-telegram.js`),
   [`position-routes.js`](../src/server/position-routes.js),
   `position-state-routes.js`, `user-configurable-routes.js`,
   `server-pause.js`, `server-unlock.js`, `wallet-clear.js` and
   `handle-api-status.js`.
3. A closed position's history, `GET /api/position/:tokenId/history`,
   matched by the shape of its whole url (`historyTokenId`,
   `position-routes.js`), so one with a query string falls through to
   the page.
4. Any other GET: a static file from `src/client/web/`, or
   `index.html` for a client-side route (`_serveStaticOrSpa`).
5. Anything else: 405.

A route that needs the bot asks it through its interface, and a bot
operation's refusal becomes a status in
[`src/server/bot-result.js`](../src/server/bot-result.js). A route
answers some refusals itself. A malformed request gets 400: the
unlock's missing password, a malformed key asked of
`GET /api/is-position-managed`, and an api-key save missing its service
or key. A save with no password gets 400 too, the api keys' or the
Telegram bot token's and chat id's, when the server holds no wallet
password this session: none came with an unlock, the launch's key step
or an import. So does a Telegram save whose event choices are not valid, and a
Telegram test while no bot token and chat id are held this session. The
unlock answers a wrong password 401, and 404 when no wallet is loaded
in the server to unlock. The wallet's own steps answer 409:

- the import while the app may start nothing (a stop, a start-up or
  another import under way), and while a rebalance or compound is under
  way or a position is starting;
- the unlock while an import is under way, with `walletReplaced` set
  when the import began during its decrypt or made that decrypt stale,
  and while the server, having refused to start, waits to exit;
- Reveal Key when another wallet's import made its decrypt stale, with
  `walletReplaced` set;
- Clear Wallet while the server, having refused to start, waits to
  exit, while an import or
  the start-up is under way, while a rebalance or compound is under way
  or a position is starting, and while an unlock, a Reveal Key or the
  launch's key step uses the wallet.

An error a route in the route
table throws becomes 400, or 403 for a wrong password, in
`handleRequest`. The closed position's history is matched after the
table, outside that catch. An error it throws reaches the server's
error guard (`src/server/server-error-guard.js`), which ends the server
for any error but an rpc timeout, network or server error. The full
route surface, the csrf token included, is
covered by the OpenAPI spec (see [API Documentation](#api-documentation)
above).

---

## Reading Configuration Values

**Read a configured value through the reader that vets it, never through
the raw file.** Each shipped-defaults JSON has a reader beside it that
applies the per-key rules declared next to the values —
`readBotConfigDefaults()` for `bot-config-defaults.json`, and the
`parse*` helpers in `src/lib/runtime-flags.js` for `app-runtime.json` and
`.env`. `loadMergedDefaults()` is what those readers are built on, not
an alternative to them: it layers the operator's override over the
shipped file and stops there.

The difference only shows when a value is wrong, which is exactly when
it matters. `checkIntervalSec` must be 10 to 3600 seconds. Read raw, a
hand-edited `0` or `"soon"` travels on as a live setting; read through
its reader, it stops the app at startup, naming the setting.

Five rules follow.

**A value that becomes a `setTimeout` or `setInterval` delay is vetted
by `src/lib/timer-bounds.js`, and by nothing else.** One module, because
such a value arrives by more than one road: `.env`, and JSON files an
operator can override.
A second copy of the rule would drift, and the half that drifted would
be the half nobody tested. That file also carries the reasoning — in
short, a timer asked for more than about 24.8 days does not wait longer,
it fires after a millisecond, and `NaN` behaves the same way.

**Where the app cannot run on a wrong value, throw rather than fall
back.** `src/lib/config.js` does this for each timer setting it reads
(`TX_SPEEDUP_SEC`, `TX_CANCEL_SEC` and `CHECK_INTERVAL_SEC`, which `.env`
can set, `app-runtime.json`'s timers and the active chain's aggregator
timers), for the five Bot Configuration settings `.env` can set, for any setting
an operator's `bot-config-defaults.json` puts outside its
range, and for an unresolvable chain name; the startup check
(`src/lib/settings-check.js`) does it, earlier still, for every settings
file, `ui-defaults_non-layout_for-server-up-scenario.json` included. A value
quietly replaced by its default leaves the bot on a schedule, setting or
chain nobody chose, the last thing anyone would check. The throw comes
as `src/lib/config.js` loads, stopping the process before any position
starts, with a message naming the setting and the bound.

**Throw at a boundary a person writes to, never on a hot path.** This is
why `bot-config-defaults.js` has two readers.
`readBotConfigDefaultsStrict()` refuses every setting written outside
its range, judged by the timer rule for a timer and by
`setting-bounds.json` for the rest, group members and list entries
included, and names them in one message. It is called once, by
`src/lib/config.js`, at startup, and its answer is kept for the life of
the process. `readBotConfigDefaults()` is what everything else calls —
a poll cycle, a price lookup, the all-endpoints-down pause and
`GET /api/bot-config-defaults` among them — and it returns that kept
answer, so none of those callers reads the file, or can be made to
throw by it. An edit made while the bot runs is read at the next start,
and refused there if it is out of range, which is when the operator can
act on it. Where nothing has read the file yet, as in a test,
`readBotConfigDefaults()` reads it itself, and stands the shipped
default in place of a value outside its range rather than throwing.

**Where the app can carry on, answer rather than throw.** A bad value
arriving at `POST /api/config` gets a 400 naming the problem; the server
keeps serving and the dashboard can say what was wrong. This is why the
save check (`src/lib/config-bounds.js`) returns its refusal as a
sentence instead of throwing it: the route replies with that sentence,
and the startup check builds bot-config.json's schema from the same
rules (`src/lib/bot-config-checks.js`), so the two say the same thing
and neither restates the rule. No setting the dashboard saves is a
timer, so the timer rule (`src/lib/timer-bounds.js`) never reaches the
route.

That 400 carries an `invalidValueForKey` field naming the setting whose
value was refused, because the same route answers 400 for a second,
unrelated reason: a malformed request, most often one with no
`positionKey`, or one whose key names another chain. The dashboard
raises its dialog and restores the field only for the first. Both
refusals come before anything in the request is applied
(`src/bot/settings-save.js`), so a refused request leaves no trace.

**The browser does not decide whether a value is acceptable.**
`src/lib/config-bounds.js` is the only place that decision is made, for
every setting the dashboard lets an operator type into, and
`src/client/web/js/dashboard-config-save.js` is the only path a save takes. Adding
a settable key means adding its rule to the first and mapping the key
to its input id in the second; leave either out and the save fails with
nothing said and the refused value still on screen.

Each setting's rule is a JSON Schema, and the startup check builds
bot-config.json's schema from the same ones (`src/lib/bot-config-checks.js`),
so a value a save refuses stops startup, and one a save takes passes.
The Telegram alerts chosen work the same way: one schema
(`ALERT_CHOICES`, beside the alert list) for the Telegram route's save
and for the startup check.

The price-cache settings (`priceCacheTtlMs`,
`dustUnitPriceCacheMultiplier`, `moveCacheTtlMs` and
`pricePauseExceptionPollWindowMultiple`) have no dashboard field, but
`POST /api/config` saves them, so they are checked here too. The price
library reads the first three at its next start; the balanced-band
notifier reads `pricePauseExceptionPollWindowMultiple` at each poll, so
a saved value applies from the next one. `test/config-bounds.test.js`
fails for any key the route saves that has a range in
setting-bounds.json and no check here.

One module, rather than a rule per control, because rules kept per
control drift into different policies. One rewrites what was typed and
saves the rewrite, so the bot runs on a number nobody chose; another
refuses with no message, which reads as a broken Save button. And no
check in the browser binds a request that does not come from the form.

Bounds live with the check, not in the browser: every range is in
`setting-bounds.json`, read through `src/lib/setting-bounds.js` by this
module, the shipped-defaults reader and the timer rule, so no figure is
restated. No input carries a configured range: the only `min` and
`max` attributes in the page are a quantity's natural limits, zero for
an amount and 0 to 100 for a share.

Two values look like refusals but are not. **`null` clears a setting** —
the route deletes the key and the shipped default stands again — so the
checker passes it through untouched, and an empty field is sent as
`null` for exactly that reason. **Zero is a real setting** for several
keys: a price override of 0 means "no override" (every reader gates on
`> 0`), and an OOR timeout of 0 means "off". A floor above zero on
either would strand a setting the operator could set but never undo.

## RPC Failover

All TX-sending paths route through
[`src/bot/send-transaction.js`](../src/bot/send-transaction.js), which owns the
single active-endpoint selection over the ordered endpoint list:
`chains.json` → `rpc.urls`, with `.env` and the endpoints added in Bot
Configuration → Network on top ([RPC endpoints](configuration.md#rpc-endpoints)).
On `estimateGas` failure it probes the
remaining endpoints and commits only to one that answers; on success it
engages a sticky window, `rpcFailoverStickyMs` in
`bot-config-defaults.json` (one hour as shipped), so subsequent
broadcasts, receipts and
nonce lookups follow. The window self-heals — `getCurrentRPC()` returns
to the first endpoint once it lapses. Broadcast failover requires the
signer to be a `FailoverNonceManager`, which rebinds on change. No-op
on a single-endpoint chain.

**What moves selection is a failure rate, not one error.**
`decideIfCurrentRPCIsOutOfService` (`src/bot/rpc-out-of-service.js`) is the
single decider, and an endpoint is left only once it is failing more
than `rpcFailoverRatePercentage` of what it is asked inside the last
`rpcFailoverRateDurationMinutes`. Every RPC outcome in the process
reports to `noteRpcResult`, successes included, because a rate needs a
denominator — which is what lets the components that fail often and
legitimately say what they see instead of staying silent to avoid
retiring an endpoint for the whole process.

Outcomes are tallied per second rather than kept one by one, so the
store holds at most one small record per second per endpoint however
fast requests arrive: roughly a quarter of a megabyte at the paced
default, and the same at ten thousand requests a second with pacing
off. The window's edge therefore moves in whole seconds, which a
five-minute health judgement does not notice.

A rate takes time to cross. An endpoint that has been busy and healthy
and then dies is retried for about half the window before selection
moves — 676 requests over 150 seconds at the shipped defaults. Shorten
`rpcFailoverRateDurationMinutes` to converge sooner.

**Failover-eligible errors** are the endpoint's fault, not the
request's: `SERVER_ERROR`, `TIMEOUT`, `NETWORK_ERROR`, the
connection-level codes ethers passes through bare (`ECONNRESET`,
`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `ETIMEDOUT`, `EHOSTUNREACH`,
`ENETUNREACH`, `EPIPE`), any 5xx, and the 4xx answers that describe the
endpoint — 401, 403, 404, 408, 429. HTTP 400 and 413 are excluded
because both describe the request, and failing over on them walks the
whole list hiding a defect of ours.

**An HTTP 429 is waited out rather than moved off.** It says this
process is sending too fast, and moving carries the same rate to the
next endpoint. `_patchRequestPacing` (`src/bot/bot-provider.js`) retries on
the `rpcRetryOn429DelaysMs` schedule and leaves a per-endpoint penalty,
capped at `rpcMax429PenaltyMs`, that every later request to that
endpoint honours and any success clears.

**Every read in the process reaches the managed proxy.**
`getManagedReadProvider()` returns a Proxy that resolves selection on
each property access and retries a failover-eligible error on whichever
endpoint selection names at each attempt: the same one until its
failure rate moves selection on. `FailoverNonceManager` returns it from
`.provider` and routes
`.call()` through it, so the reads ethers takes from a signer — a
signer-bound contract's view functions, and `queryFilter` via
`runner.provider` — retry and report like any other. No reader keeps an
endpoint list of its own: `getPoolState`, the re-open check's wallet
read, the balance read after a swap and the read of a pool's ticks for
the chart under Position Stats are all asked through `boundedRead`
(`src/bot/bounded-read.js`). It hands the shared retry loop in
`src/bot/rpc-read-retry.js` the same selection and the same rate as any
other read, and one bounded budget of attempts, because a poll cycle, a
dialog, a rebalance and a chart are each waiting on an answer rather
than on an eventual one. What each read adds is its own work, and all
but one the error it raises when that budget is spent. The balance read
after a swap names none: its last failure comes back as it came.

## RPC Reachability at Startup

Before a position's loop begins, `ensureReachable()`
(`src/bot/send-transaction.js`) proves that at least one configured endpoint
answers. It calls `getBlockNumber` against each endpoint in the order of
the endpoint list ([RPC endpoints](configuration.md#rpc-endpoints)) and
stops at the first that replies. When that is not the first in the list,
the sticky failover
window is engaged, so reads and writes both start where the probe
succeeded instead of retrying the dead one on the first real call.

The probe is what puts an unreachable chain in the terminal at startup,
rather than leaving the operator to infer it from figures that never
arrive.

### What it prints

| Situation | Line |
| --- | --- |
| The first endpoint answers | `[bot] RPC:    <url>` |
| A later one answers | the failover banner naming the move, then `[bot] RPC:    <url> (fallback)` |
| An endpoint does not answer | `[bot] RPC unreachable (n of N): <url> — <error>` |
| Another one remains to try | `[bot] Falling back to <next url>` |
| None answered | `[bot] No RPC endpoint answered — tried all N, last was <url>. Check this machine's internet connection, then the endpoint list in Bot Settings → Network.` |
| …then, building the shared signer | `[pos-mgr] Making the shared signer all the same: the first read or send finds an endpoint through the failover` |

`ensureReachable` throws the last endpoint's error, which names a single
endpoint; the summary line says, in one sentence, that this machine
cannot reach the chain. The shared signer's build
(`getSharedSigner`, `src/bot/position-manager.js`) catches the throw and
makes the signer all the same: the signer and its nonce counter need no
endpoint until the first read or send, which the failover carries to one
that answers. So every position still signs through the one counter, and
the start-up starts no position without the shared signer
(`src/bot/auto-start.js`): one started without it would keep a nonce
counter of its own, and two counters for one wallet pick the same nonce.

### Startup is not the all-endpoints-down wait

Running out of endpoints during normal operation holds every JSON-RPC
request for `rpcAllEndpointsDownPauseMS` and prints the Road Sign Yellow
banner. Startup does neither, and the two are separate by construction:
the wait belongs to `failoverToNextRPC`, which the probe does not call —
it walks the list itself and commits only on success.

For the operator that means a start while no endpoint answers goes on:
nothing is held by the probe, and the first reads wait for an endpoint,
as any read does during an outage.

## How Scans Survive RPC Failures

A chunked log scan issues thousands of `eth_getLogs` requests, so over a
five-year range it will meet a failing endpoint. This section covers what
the app does about that: the retry that keeps a failure from costing
data, the two cases that can still leave blocks unread, and how those
blocks are picked up afterwards.

The short version: **an unhealthy endpoint costs time, not data.**

### A failed read is retried until it succeeds

Every read in the app goes through `getManagedReadProvider()`
(`src/bot/send-transaction.js`). When a read fails with an error that
indicates the endpoint rather than the request (the failover-eligible
errors listed under [RPC Failover](#rpc-failover)), it is tried again.
Each failure counts toward the endpoint's failure rate, and once that
rate crosses `rpcFailoverRatePercentage`, selection moves to the next
endpoint and the retries follow it. For a scan the loop
(`src/bot/rpc-read-retry.js`) has no exit condition: it keeps trying until
some endpoint serves the read.

Errors that say the *request* is at fault are not retried. An
`AbortError`, a block-range-cap rejection, and any other
non-failover-eligible error propagate on the first occurrence.

Two design choices follow from what a dropped read would cost.

**A scan never gives up.** (Reads someone is waiting on, such as
`getPoolState`, are bounded instead; see its section below.) A dropped
read is a dropped block window, and a
history short by one window is indistinguishable from a complete one at
every layer above it — the numbers still render, they are just wrong. A
stalled scan is the visible alternative: it appears in the log as
accumulating retry lines and resolves on its own when an endpoint
recovers. If an outage is long enough to matter, the operator sees it and
decides whether to wait or stop.

**There is no backoff.** Every provider is built by
`bot-provider.buildProvider`, which funnels each call through the global
pacing queue, so attempts are already spaced by
`globalRPCRequestRateIntervalMS` and the loop cannot spin. Adding a delay
here would be a second rate mechanism competing with the one that owns
the schedule.

#### Implementation detail: why the Proxy returns itself

`getManagedReadProvider()` is a Proxy whose `get` trap has three
branches, in this order:

```text
prop === "provider"         -> the proxy itself
typeof value !== "function" -> the active provider's value, raw
otherwise                   -> the method, wrapped in retry-on-failure
```

The active provider is re-resolved through `getCurrentRPC()` on every
access, so a failover between two calls takes effect on the next one
without anything holding a stale reference.

The first branch is what puts `queryFilter` — and therefore every log
scan — inside the retry at all:

```text
ethers contract.js  queryFilter -> getProvider(this.runner)
ethers contract.js  getProvider -> return value.provider || null
```

An ethers provider's own `.provider` is a getter returning itself, and is
therefore not a function, so without the first branch the second one
yields the raw provider and `getLogs` runs outside the wrapper. That
would exempt the event scanner, `scanNftEvents`, the HODL scan and the
pool-creation finder, on both the managed and unmanaged paths.
`test/send-transaction-read-failover.test.js` pins this with a real
`ethers.Contract` rather than a stub, since the behaviour under test is
how ethers resolves a contract runner.

### What can still leave blocks unread

Two cases, neither of them an endpoint being down.

The first is **interruption**: the process can be stopped by the
operator, a crash, or a restart while reads are still being retried, so
the work has simply not finished.

The second is a **non-endpoint error**. `_runWindow`
(`src/bot/get-logs-chunked.js`) rethrows an `AbortError` and a
block-range-cap rejection; under `bestEffort` it logs and skips anything
else that the retry did not treat as endpoint trouble.

Either way the scan does not fail — `bestEffort` records the window and
the scan returns success — so the recovery below is what keeps an unread
range from turning into a permanently short history.

### Resuming at the first unread block

The requirement is that the scan cache never claims coverage it does not
have. It records only the blocks it read without a break, so the next
scan resumes at the first unread block instead of stepping over it. Four
steps, one per layer:

| Step | Where | What it does |
| ---- | ----- | ------------ |
| 1 | `get-logs-chunked.js` | Under `bestEffort`, a failed window is logged and skipped, and `onWindowError(err, from, to)` fires for it |
| 2 | `event-scanner.js` | That callback keeps the **lowest** failed `from` as `firstGapFrom`, attached to the returned events |
| 3 | `event-scanner.js` | On persist, `_resolveLastBlock` returns `Math.max(scanFrom - 1, gap - 1)` instead of the chain head |
| 4 | `event-scanner.js` | The next scan starts at `cached.lastBlock + 1` — exactly the first unread block |

Two properties make this work. Both are easiest to see with numbers.

**The marker means "everything up to here was read without a break", not
"this is how far the scan got".** Suppose a scan starts at block
20,000,000, the chain head is 27,000,000, and the single window covering
24,000,000 to 24,008,999 is left unread while every other window
succeeds. The scan carries on to the head and caches every event it
found, including the ones above that window. It then records its marker
as 23,999,999 — one block below the unread range — rather than
27,000,000, because 24,000,000 onward is no longer backed by an unbroken
read.

Nothing is thrown away when that happens. The events already found above
the unread range stay in the cache; only the marker is rolled back. The
next scan therefore starts at 24,000,000 and reads to the head again, so
the range from 24,009,000 to 27,000,000 is read a second time. That costs
requests but cannot corrupt anything, because `mergeAndIndex` combines
the new results with the cached ones and drops any event whose `txHash`
it has already seen.

**The marker can never be pushed below where the scan began.** Continuing
the example: if a later scan resumes at 24,000,000 and its very first
window is left unread, the candidate marker would be 23,999,999 — but
that block was already covered and settled by the previous run. The
`Math.max(scanFrom - 1, …)` floor holds the marker at 23,999,999 rather
than letting it drag lower, so a failure near the start of one run cannot
re-open history an earlier run had finished with.

One limit is worth stating plainly. The marker guarantees that an unread
range is read by the *next* scan of that pool, but nothing schedules a
scan on account of an unread range alone. A pool that is never scanned
again keeps its marker parked where it is.

## `getPoolState` Validation + RPC Retry

`getPoolState` in `src/bot/rebalancer-pools.js` is the single entry point
for reading pool / token state from on-chain contracts (slot0, decimals,
tickSpacing, derived price). Because the value it returns flows into
every downstream P&L, IL, rebalance, and lifetime-deposit calculation,
a silent bad return from a flaky RPC call can poison every consumer
with `NaN` and never recover: a `decimals0` read as `undefined` makes
the lifetime deposit `$NaN`, and the "Syncing&hellip;" badge stays in a
rescan loop.

### Validation

Every successful RPC return is validated field-by-field before being
handed back. Each predicate covers **not-null + correct datatype +
value range**. Validation logic lives in `src/bot/pool-state-validate.js`
(error classes + predicates) so `rebalancer-pools.js` stays under the
500-line cap. Predicates:

- `poolAddress` &mdash; non-null 40-hex string AND not `ZeroAddress`
- `tickSpacing` &mdash; finite positive integer
- `tick` &mdash; any integer (signed int24)
- `decimals0` / `decimals1` &mdash; integer in `tokenDecimals`'s range
  in `setting-bounds.json`, `[0, 77]`: 77 is the most decimals for which
  one whole token (10 to that power) fits in a uint256
- `sqrtPriceX96` &mdash; coerces cleanly to BigInt `> 0n`
- `price` &mdash; finite number `> 0`

First failure throws `PoolStateInvalidError(field, value, rpcUrl)` so
the eventual user-facing modal can name exactly which field was bad
and which RPC produced it.

### Retry

`getPoolState` keeps no endpoint list, budget or delay of its own. It is
asked through `boundedRead` (`src/bot/bounded-read.js`), which runs the
shared loop in `src/bot/rpc-read-retry.js`: the loop asks
`sendTx.getCurrentRPC()` which endpoint is current and reports every
outcome to the same failure rate that decides when to leave one. A pool
read is therefore an ordinary participant in process-wide selection:
when it moves off a failing endpoint, everything else moves with it, and
its own successes and failures count toward that decision rather than
being spent privately.

What `boundedRead` adds to the shared loop is a **bound**. Reads whose
answer nobody is waiting on retry until some endpoint serves them; a pool
read has a poll cycle or a Manage click waiting, so it stops. The budget
is `sendTx.endpointCount()` × `boundedReadAttemptsPerEndpoint` (2 as
shipped) — four attempts on the two-endpoint mainnet — and
`endpointCount()` rather than `config.RPC_URLS.length` because
`setRpcUrls` can leave the two disagreeing. `boundedReadRetryDelayMs`
(3 s as shipped) waits before re-asking **the same** endpoint, and is
skipped when the next attempt lands on a different one, which has no
reason to wait. Both settings are in `bot-config-defaults.json`, and are
the budget of every read asked through `boundedRead`: this one, the
re-open check's wallet read, the balance read after a swap, and the read
of a pool's ticks for
[the chart under Position Stats](#the-chart-of-a-position-in-its-entire-pool).

**Every failure is retried, validation throws included** — the loop is
given `isFailoverable: () => true`. An endpoint answering with nonsense,
which is the case `pool-state-validate.js` exists for, is one another
endpoint may answer correctly, so a `PoolStateInvalidError` is treated as
that endpoint's fault rather than the pool's. Exhaustion raises
`PoolStateUnavailableError(attempts, cause)` carrying the most recent
cause, which the dashboard renders as `pool-info-unavailable` and
`bot-cycle.js` turns into a `pollError`.

Because it is the most frequent read in the bot, it is also the
best-informed witness to an endpoint's health, so it reports every
outcome. That is safe only because a rate decides and not a report: the
handful of failures one call can produce cannot retire an endpoint by
themselves.

### User-facing failure path

When `_tryInitPnlTracker` (`src/bot/bot-loop-detect.js`) sees a Pool*Error
from `getPoolState`, it **re-throws** (the catch otherwise swallows
everything and returns null). The throw propagates to Manage's start,
`_start` in `src/bot/position-lifecycle.js`, which:

1. Discriminates the error type (`_startFailure`) and returns the reason
   `unavailable` with `{ error: "pool-info-unavailable", message: err.message, tokenId }`,
   which the server answers as **`HTTP 503`** with that body
   (`src/server/bot-result.js`).
2. Runs the existing cleanup (drops the in-memory bot state, puts back
   the position's disk-config slot as it was before Manage saved it as
   managed, and saves that, clears its entry in the `_starting` map), so
   a subsequent Manage click starts from a clean slate.

The dashboard's `_handleManageFailure` in
`src/client/web/js/dashboard-events-manage.js` recognizes the
`pool-info-unavailable` code and renders the warning modal via the
existing `_createModal` template, injecting the raw `err.message` into
a 250&times;100 scrollable code block (`.9mm-pos-mgr-err-scroll`) via
`textContent` (not `innerHTML`) so any markup in the error message is
neutralized.

### Retry behaviour on subsequent Manage clicks

`getPoolState` is **never cached** (see the function's own JSDoc).
Each Manage click triggers a fresh full retry chain &mdash; if the
underlying RPC issue was transient and has cleared, the next click
succeeds; if the issue persists, the same modal appears. No app
restart is needed.

## The Chart of a Position in Its Entire Pool

The first item under Position Stats, Your Position in the Entire Pool,
is a bar chart of where the pool's coins are along its price scale. The
position on screen is drawn over it. This section says how the bot reads
a pool for the chart, what it answers, and how the page draws it.

### What the bot reads

A pool's price scale is divided into ticks. A position starts and stops
only at every `tickSpacing`-th tick. For each of those the pool keeps a
net change: how much the liquidity in use rises as the price crosses the
tick going up. Adding the net changes from the lowest tick gives the
liquidity between each tick and the next. The app's one formula for a
position's coins (`positionAmounts`, `src/bot/range-math.js`) turns that
liquidity into the coins each tick holds at the pool's current price.

`readPoolTicks` (`src/bot/pool-ticks.js`) takes one reading, in two
steps:

1. The pool's bitmap. It has one bit for each tick a position can start
   or stop at, set where one does. A pool with a tick spacing of 50 has
   140 words of 256 bits, and one with a spacing of 1 has 6,932.
2. The net change at each tick whose bit is set.

That is hundreds of small reads, so they go through Multicall3
(`chains.json` → `contracts.multicall3`), a contract that makes many
calls in one request and hands back every answer. An endpoint refuses to
send an answer above a size of its own. So the calls are split across as
many requests as keep each answer within
`poolLiquidityChart.answerBytesMaxPerRequest`: 100,000 bytes as shipped,
which holds 624 words of the bitmap, or 260 ticks.

The setting stops at 200,000 bytes, twice what ships. As ethers decodes
Multicall3's answer, it copies the rest of the answer for each call in
it. So an answer twice the size takes four times as long, and the bot
does nothing else meanwhile. On a desktop computer, 100,000 bytes of
bitmap words take about a twentieth of a second, 200,000 a fifth, and a
megabyte several seconds.

The first request also asks for the block it ran in, and for the pool's
tick, price and liquidity in use at that block. Every later request is
asked at that block, so the whole reading is of one moment.

A reading is checked before it is used. Every position adds at its start
what it takes away at its stop, so the net changes add up to zero. Added
up to the pool's current tick, they equal the liquidity the pool itself
says is in use. A reading that fails either check is thrown away and
read again.

### How the read is asked

The reading goes through the app's own rpc layer and adds nothing to it.
`boundedRead` (`src/bot/bounded-read.js`) hands the app's one retry loop
(`retryRead`, `src/bot/rpc-read-retry.js`) the wiring of a read someone
waits on:

- Each attempt runs on the endpoint the failover holds at that moment.
- Every request waits its turn in the global pacing queue.
- Each attempt's outcome counts toward that endpoint's failure rate.
- The budget of attempts is the one `getPoolState` has
  ([Retry](#retry)).

One attempt is the whole reading on one endpoint, since its requests
share a block. A spent budget raises `PoolTicksUnavailableError`.

The pool's address, tick spacing and decimals come from `getPoolState`,
the app's one reader of a pool's state. Its tick is not the one the bars
are worked out at: it is of an earlier block than the net changes.

No reading is kept. The page asks for a chart once for each reading the
bot has made of the pool for the position's other figures (below).

### What the bot answers

`poolBars` (`src/bot/pool-bars.js`) works the chart out from a reading,
with no read of the chain:

- **The bars.** One for each tick of the pool's spacing, with the pool's
  coins in that tick and, where the position covers it, the position's
  own. A pool holds only its second coin below its price and only its
  first above, and both in the tick the price is in.
- **The range of the entire pool.** A position over the full range holds
  a few coins at prices no one trades at, and a chart that reached them
  would show everything else as a sliver. So this range holds
  `poolLiquidityChart.coveragePct` of the pool's coins, 99 percent as
  shipped, and leaves the rest off, half at each end. Two coins cannot
  be added by count, so they are compared by what they are worth: the
  first coin at the pool's own price, in the second. The chart calls
  this range's two ends the edges of the entire pool.
- **The chart's own range.** That range, widened to the position's start
  and stop and to the tick the price is in, so all three are always on
  the chart. A side of the position at the lowest or highest tick a
  position can have does not widen it.
- **The percent to each edge** (`toEdgePct`). The price at the pool's
  edge over the price at the position's edge on that side, less one:
  below zero for a drop, above for an increase. A side of the position
  at the end of the price scale has none.
- **No more bars than `poolLiquidityChart.maxBars`**, 2,000 as shipped.
  In a pool with more ticks than that, neighboring ticks are grouped and
  each group is its fullest tick (`fullestBars`,
  `src/lib/fullest-bars.js`). The pool's fullest tick is then still a
  bar, at its own height. No group crosses the position's start or stop.

`readPoolLiquidity` (`src/bot/pool-liquidity.js`) puts the steps
together. `poolLiquidity` (`src/bot/position-views.js`) is the operation
the server asks, at `POST /api/position/pool-liquidity`. The request
names the position as a request for its details does, with where it
starts and stops and its liquidity, as the page holds them from the bot.

| Answer | When |
| --- | --- |
| `200` with the chart | The pool was read. |
| `200` with `position: null` | There is nothing to chart. The position holds no liquidity, as a closed one does, and the chain is not asked. Or its pool holds none at any tick. |
| `400` | The request does not name a position, or its ticks are not ones a position of that pool can have. |
| `503` | The pool's state or its ticks could not be read within the budget of attempts. |
| `500` | Any other failure. |

### How the page shows it

`src/client/web/js/dashboard-pool-chart.js` decides when to ask. Each of
the dashboard's own answers about the position on screen calls
`showPoolChart` with when the pool was read for it: a managed position's
status answer (`poolState.readAt`), an unmanaged position's details, and
a closed position's view. The bot is asked once for each such reading.
A managed position's chart is therefore read again at each of the bot's
checks (`CHECK_INTERVAL_SEC`), not at each status poll. While one
position stays on screen, the dashboard waits for one chart request's
answer before it sends the next. After a switch it asks for the new
position's chart at once, and throws away the earlier position's answer
when it comes. A tab no one is at keeps the chart it has, since a
chart nobody sees is worth no read of the chain: 15 minutes with no
input, the browser's idle state that pauses the price lookups too
([Idle-Driven Price-Lookup Pause](#idle-driven-price-lookup-pause)). A
position that comes on screen in such a tab is still read once.

The item shows one of four things: a line saying the pool is being read,
a line saying it could not be read, a line saying there is nothing to
chart, or the chart. A chart on screen stays while its pool is read
again. A change of the position on screen takes the chart away at once.

`dashboard-pool-chart-draw.js` draws with three D3 modules: `d3-scale`
for the one mapping from ticks to pixels, `d3-axis` for the prices under
the bars, and `d3-selection` for the elements.

- Across, a tick takes the same width anywhere on the chart, so a step
  of price is the same percent wherever it is.
- A bar is as high as the coins in it are worth, so the highest bar is
  the tick holding the most.
- The entire pool's bars are faded, and the position's own are drawn
  over them, to the same height scale, and never lower than three
  pixels.
- The pool and the position each have two colors, one for each coin, all
  four from the PulseChain logo. A position that is a small part of its
  pool then shows against it by its color. The table below gives them.
  The legend's keys and the keys of the coins in a bar's details take
  the same colors.
- In the legend, each color's key has a border one pixel wide in the gray
  of the legend's text (`--muted`). A key is a small square on the dark
  page, and a dark color, as the pool's indigo is, stands out from the
  page by its border. The border goes around the color, which stays the
  size it was. The entire pool's two colors are faded in a layer of
  their own inside the key, so the border stays at full strength. The
  current price's key is a dashed line and has no border.
- The legend names its keys as labels, each word with a capital: Entire
  Pool, Your Position, Current Price.
- The second coin's color is left of the current price and the first
  coin's right of it, for the pool and for the position.
- The current price is a dashed line in the green of the banner that
  says the price is in range (`--accent3`). Under the dashes is a dark
  stripe in the page's background color (`--bg`), a little wider than
  they are. The position's own bars are bright on both sides of the
  line, and without the stripe their colors show between two dashes and
  the line is hard to pick out.
- The bars touch: each ends where the next starts, as prices run on with
  no break between two ticks. A gap between two bars would be one of the
  page's pixels. That is less than one of the screen's in a browser
  zoomed out, and the screen then draws some of the gaps and not others.
- A screen has fewer pixels across than a pool can have ticks. The page
  then groups the answer's bars once more for its width, by the rule the
  bot grouped them by, and says so under the chart.

Each color is an identifier in `style.css`:

| Whose coin | Identifier | Color | What it colors |
| ---------- | ---------- | ----- | -------------- |
| The position's second coin | `--position-token1` | red (`#fb0009`) | The position's bars left of the current price |
| The position's first coin | `--position-token0` | cyan (`#00daf1`) | The position's bars right of the current price |
| The pool's second coin | `--pool-token1` | magenta (`#e311e8`) | The pool's bars left of the current price |
| The pool's first coin | `--pool-token0` | indigo (`#4618bb`) | The pool's bars right of the current price |

The position's two colors are also those of the two bars over the chart
in the Price Range Monitor, so a coin of the position has one color in
all three. The Token Composition bar shows each coin's share in that
coin's color. The bar of the position's price range is in one color
from end to end, its two handles too: the second coin's, since every
price along it is an amount of the second coin for one of the first. The
two bars do not take the pool's colors, since indigo is too dark against
the panel for bars that thin. The current price on the range bar, its
line and its figure, is in `--accent3`, as the chart's dashed line is.

[The Range Bar's Prices](#the-range-bars-prices) has the rest on that
bar.

The chart names the pool's two coins by their symbols, as "WPLS": beside
its legend's colors, in the line that says what its prices are in
("Price: WPLS per PLSX"), under its two measuring lines and in a bar's
details.

- The symbol is the first of the chain's token lists' that names the
  coin, found by the coin's contract address, as its logo is
  (`coinSymbol`, `dashboard-token-logos.js`; `chains.json` →
  `tokenList.urls`, in
  [The token lists](configuration.md#the-token-lists)).
- A coin no list names goes by the dashboard's own name for it,
  which is the coin's name on the chain, as "Wrapped Pulse".
- One over 12 characters is cut to 12 and ends in an ellipsis.
- A coin with neither is "Token 0" or "Token 1", by which of the pool's
  two it is.
- The token lists are read as the page starts, which may be after a chart
  is on screen. So the page names that chart's coins again once each list
  is read, or passed over at its time limit (`tokenListTimeoutMs`, six
  seconds as shipped), in its open details too (`renamePoolChartCoins`,
  `dashboard-pool-chart.js`).

Under the chart are two measuring lines, each from an edge of the
position to the edge of the entire pool on that side. Each is labeled
with the percent the first coin's $usd price would drop or increase to
get there, the second coin's price held where it is. A side of the
position at the end of the price scale has no line.

The label of the lower line starts where its line starts, and the label
of the upper line ends where its line ends. A label that would leave the
chart there stays inside it. The script gives each line where it starts
and how long it is, in percent of the chart's width (`--measure-from`
and `--measure-length`), and the stylesheet places the line and its
label by the two.

The two lines are side by side, each label keeping to its own half of
the chart, where a longer label goes on to a next line. In three cases
the second line is drawn under the first, and each label has the chart's
whole width:

- The position is wholly outside the pool's range, so the two lines
  would cross.
- The chart starts or ends at a current price outside both the pool's
  range and the position. A line then does not reach its own end of the
  chart, and its label could run into the other's.
- The item is under 440 pixels wide, as on a phone, where half the chart
  is too little for a label: a label's longest line is 24 characters,
  about 206 pixels. In a window 750 pixels wide, the least the dashboard
  must work in, the item is some 580 pixels wide, so the two lines are
  side by side there.

In an item under 600 pixels wide the drawing is 200 pixels high and not
260, and a bar's details are in a box of their own under the plot, where
they cover no bar.

`dashboard-pool-chart-details.js` shows the details of one bar: its
ticks and prices, the pool's coins in it with their $usd worth and their
percent of the pool, and the position's own with their $usd worth and
their percent of the tick. Pointing at a bar shows them, and a click or
a tap keeps them. The arrow keys, Home and End step from bar to bar. The
position's own amounts carry the marks Privacy Mode blurs.

Each figure reads as a phrase. A worth comes after its word, as "Worth
$usd 6.24", and a percent before what it is a part of, as "6.77% of the
pool" and "20.00% of this tick".

Details that are kept have a close button at their top right, the ✕ of
the app's standard Close in the small form made for a pop-over
(`.9mm-pos-mgr-popover-close`): 24 pixels each way, and answering for 44
on a touch screen. It closes them as Escape does, and either leaves the
keyboard with the chart. Details that only follow the pointer have no
button: they move away as the pointer goes for it, and close when the
pointer leaves.

The button's ✕ is a drawing (`.9mm-pos-mgr-popover-close-x`), not a
letter. A letter stands where its font puts it, each system draws ✕ from
a font of its own, and in a button this small it shows above or below
the middle. The drawing is a block of its own, which a button centers
both ways. Its lines take the button's color. The button has no display
of its own, so its `hidden` attribute hides it.

## The Range Bar's Prices

The bar of the position's price range, in the Price Range Monitor over
[the chart](#the-chart-of-a-position-in-its-entire-pool), shows three
prices: the current price over the bar, and the range's two ends under
it. Each is a figure followed by what it is in: the second coin's logo
and symbol, a slash, and the first coin's logo and symbol, as
"0.64 WPLS / PLSX".

- The figure has two decimal places (`rangeBarFigure`,
  `dashboard-data-range.js`). Two decimal places would leave a price
  under a tenth with one digit or none, so such a price shows its first
  two digits that are not zero, as 0.0046. A price of a trillion or more
  is written with an exponent, as 1.23e+12.
- The symbol is the one the chart uses, from the same `coinSymbol`, with
  the dashboard's own name for a coin no token list names. Here one over
  8 characters is cut to 8, since each has its logo beside it. A coin
  with neither is a question mark. A coin no list has a logo for has the
  transparent placeholder for its logo.
- A logo is sized in `em`, so it is as high as the text it is in and the
  line is no higher for it.
- Each label has two parts in the page: the figure (`#pmPrice`,
  `#rlLPrice`, `#rlRPrice`) and what the price is in (`#pmUnit`,
  `#rlLUnit`, `#rlRUnit`). `paintRangeUnits`
  (`dashboard-token-logos.js`) paints the second part when a position
  comes on screen, and again once the token lists are read. Every writer
  of a price goes through `showRangePrice` (`dashboard-data-range.js`),
  which writes the figure alone, so a new price leaves the second part
  where it is.
- The hover text of each label says the price in full, every digit, with
  the same two symbols and the slash. The hover texts of the two
  rebalance triggers name the two coins the same way.

### Where the Prices Go

The dashboard must work in a window 750 pixels wide. The bar is then
about 620 pixels wide, and each price is a figure, two logos and two
symbols. So the bar is three rows (`.range-visual`, a grid, in
`style.css`; what is in the rows is in `9mm-pos-mgr.css`):

1. The current price, across the bar's whole width.
2. The bar itself: the track, the position's range with its two
   handles, the two rebalance triggers and the current price's line.
3. The two ends' prices, each in its own half of the width, so the two
   never run into each other.

A price is centered on its mark where there is room. Where there is
not, it is moved just far enough to stay inside its place. No script
measures anything for this. The script tells the stylesheet where each
mark is, as a percent of the bar's width, in five properties on
`.range-visual`:

| Property | The mark |
| -------- | -------- |
| `--range-low` | The range's lower end |
| `--range-high` | The range's upper end |
| `--range-price` | The current price |
| `--range-trigger-low` | The rebalance trigger below the range |
| `--range-trigger-high` | The rebalance trigger above the range |

Each price is in a flex box with an empty box on each side of it
(`.9mm-pos-mgr-range-slot`). The two empty boxes take up the room that
centers the price on its mark, and only they give way when the price is
wider than that. A price too long for its place takes a second line,
and its row grows: a row of prices is as high as its text, and no price
is in a box that cuts off what leaves it.

- What a price is in goes to the next line whole when figure and coins
  do not fit on one line. Where even that is too wide, the line breaks
  between the two coins and nowhere else: each coin stays with its logo,
  and the slash with the coin before it.
- A current price past either end of what the bar shows keeps its
  figure at that end. Its line is cut off at the bar's end.
- For a full-range position the two ends and the two triggers are
  hidden, and the current price is in the middle. Under the bar a row
  shows 0 at its left end and ∞ at its right (`#fullRangeLabels`). The
  row is in the page for every position and shows for a full-range one
  alone, by its `hidden` attribute and nothing else: the script takes
  the attribute off and puts it back, and the stylesheet hides a row
  that has it.

### The Hover Texts at a Click

A touch screen has no hover. So each of the five parts of the bar that
carry a hover text is a button: the three prices and the two rebalance
triggers. A click or a tap on one shows its hover text on a small card
(`dashboard-range-hint.js`). So does Enter or the space bar, with the
keyboard on the part.

- The card is above the current price's figure for that part, and below
  the two ends' prices for the other four, so it never covers the bar.
  Across the bar it is placed as the prices are, from the same five
  properties.
- It closes at a second click on the same part, at its own close
  button, at Escape and at a click anywhere else. A click on another
  part moves it there. Closed by its button or by Escape, it leaves the
  keyboard with the part it was about.
- It shows the part's own hover text, and follows that text as the
  figures come in. It closes when its part is taken off the bar, as the
  ends and the triggers of a full-range position are.
- A trigger is a line three pixels wide, so it answers for a strip 25
  pixels wide around itself, and 45 on a touch screen, where each price
  answers for 44 pixels of height.

The dashboard's other hover texts still need a pointer held over them
([Show Every Hover Text at a Tap](roadmap/nice-to-haves/project_hover_text_on_tap.md)).

## The Dashboard's Least Width

The dashboard must work in a window 750 pixels wide: nothing is cut
off, runs into its neighbor or leaves its panel there. A panel then has
about 600 pixels for what it holds.
[The Range Bar's Prices](#the-range-bars-prices) says how the bar's
prices fit, and
[the chart's section](#the-chart-of-a-position-in-its-entire-pool) how
its measuring lines do. This section has the rest of what is laid out
for that width.

### A Long Coin Name

The dashboard's name for a coin is its name on the chain, which can be
some 30 characters with no space in it. The script cuts a name before
showing it: to 28 characters for a position LP Ranger manages
(`_activeTokenNames`, `dashboard-data-status.js`), and to 12 or 20 for
one it does not. A name of 28 characters is still wider than half of a
panel 600 pixels wide, so the stylesheet places it:

- Position Stats' two columns are each half of the panel, whatever they
  hold (`.stat-grid`, `repeat(2, minmax(0, 1fr))`, in `style.css`). A
  column of `1fr` alone cannot be narrower than its widest item. A long
  name would widen it, and the grid, with the chart that spans it,
  would leave the panel.
- A coin's name over its amount is one line, cut with an ellipsis
  (`.9mm-pos-mgr-stat-coin-name`). The copy icon keeps its place after
  it.
- A Pool Share label goes on to a next line between words, and a name
  too long for a line is cut with an ellipsis
  (`.9mm-pos-mgr-stat-share-label`).
- A coin's residual goes under its amount where the two do not fit side
  by side (`.9mm-pos-mgr-stat-val-row`).
- Under the Token Composition bar, the second coin's share goes to a row
  of its own where the two do not fit side by side. It stays at the
  right, under its end of the bar (`.comp-labels`).

The hover text of each of these labels gives the name in full.

### An Entry of the Activity Log

An entry is a row: its icon, its title and detail, and at the right a
column with its date and, for a Rebalance or a Compound, its figures
(`.ai`, `.ab` and `.9mm-pos-mgr-act-side`). The date is one line some
470 pixels wide, and an entry is about 580 pixels wide in a window of
750.

- The title and detail take the room the column leaves, and never less
  than 240 pixels, some 20 characters of the detail (`.ab`,
  `flex: 1 1 240px`).
- Where the entry has no room for both, the column goes to a row of its
  own under the title and detail, still at the entry's right edge. It is
  no wider than the entry.
- A line of figures too long for its row goes on to a next line between
  its two figures, never between a figure and its name
  (`.9mm-pos-mgr-act-fig`).

### The Header's Row

Under the logo the header has a row of six things: the button that opens
the Position Browser, All Stats, the swap route with its circle-i, the
sync badge and the bot's status (`.header-middle`, `style.css`). Side by
side they are about 1,090 pixels wide, more than a window of 750 has.

- The row wraps (`flex-wrap: wrap`). What does not fit goes to a line
  under the first, each item at its full width with its words on one
  line: two lines in a window under about 1,165 pixels wide, three in
  one of 750.
- The swap route and its circle-i are one item of the row
  (`.header-route`), so no line breaks between a route and the circle-i
  that explains it. Inside the item the two take the row's own gap.

`test/css-header-row.test.js` holds both.

### The Position Offset Row

In Bot Configuration, the Position Offset row has its label, then each
of the pool's two coins, then its two buttons
(`.9mm-pos-mgr-offset-row`, `9mm-pos-mgr.css`). A coin here is its name
with its copy icon, its percent field and its percent sign. The script
cuts a name to 20 characters for this row (`_tokenName`,
`dashboard-positions-store.js`). Two coins with such names are about
780 pixels side by side, and the row has about 560 in a window of 750.

- The row wraps (`flex-wrap: wrap`), and it counts the two coins at
  their full width (`.9mm-pos-mgr-offset-inputs`, `flex: 1 1 auto`). So
  the two coins get a line of their own, under the label and over the
  buttons, before any name is cut.
- The two coins stay side by side on one line. Where that line has less
  room than the two need, the two names give way, each cut with an
  ellipsis (`.9mm-pos-mgr-offset-name`). A copy icon, a field and a
  percent sign keep their size (`.9mm-pos-mgr-offset-coin`).
- The two coins share their line's room equally, and a coin takes no
  more than it needs (`repeat(2, minmax(0, max-content))`). So two long
  names are cut to one length, and a short name stays whole beside a
  long one.

Two names of the greatest length show whole in a window of about 970
pixels or more. At 750 pixels each shows about 9 of its characters
before the ellipsis.

`test/css-offset-row.test.js` holds these.

### The Pool Line

At the top of a position's bar in the wallet strip, the Pool line reads
"Pool:" and then the pair: each coin's logo and name, with a slash
between the two coins (`paintTokenPair`, `dashboard-token-logos.js`).
The Pool Details button is at the right end of the same line, and the
Fee Tier line is under it. The stylesheet shows a name up to 22
characters wide in the three-column view, a window over 1,980 pixels
wide, and up to 17 in the narrower one (`.9mm-pos-mgr-nft-bar-tok`,
`9mm-pos-mgr.css`). Two names of 17 characters are about 560 pixels
with their logos and the slash, and a window of 750 has about 370
between "Pool:" and the button.

- The line's row is a grid of three columns: "Pool:", the pair and the
  button (`.9mm-pos-mgr-nft-bar .9mm-pos-mgr-nft-row:first-child`,
  `max-content minmax(0, 1fr) max-content`). The pair has the room
  between the other two and no more, so a name gives way before it can
  reach the button.
- The pair is one line. Where it has less room than its two names need,
  the names give way, each cut with an ellipsis
  (`.9mm-pos-mgr-nft-pool-pair`). The logos and the slash keep their
  size. The two names share the room equally, and a name takes no more
  than it needs, so two long names are cut to one length, and a short
  name stays whole beside a long one.
- The button is taller than the Pool line. It stands at the row's top
  right and reaches down beside the Fee Tier line
  (`.9mm-pos-mgr-nft-detail-btn`, `grid-row: 1 / span 2`), so neither
  line is the taller for it.

The hover text of a name gives it in full. Two names too long for the
line each take the full 17 characters' width in a window of about 935
pixels or more, and about 10 characters' width at 750. In the
three-column view they each take the full 22 from about 2,060 pixels,
and 20 at 1,981.

`test/css-pool-line.test.js` holds these.

## The Html Lint's Accessibility Checks

`npm run lint` runs html-validate on every page in `src/client/web/`,
with the settings in `.htmlvalidate.json`. Two of its checks are there
for a reader who uses a screen reader:

- **A button with no words** (`text-content`). A button that shows only
  a drawing, or whose words a script writes once the page has loaded,
  says what it is another way. The Settings button has
  `aria-label="Settings"`. The button that opens the Position Browser
  has `aria-labelledby`, naming the count a script writes into it
  (`#headerPosLabel`), so its name is the count a reader sees.
- **Heading levels** (`heading-level`). A heading is one level under the
  heading it belongs to, and a page has one level 1 heading. A page may
  start at level 2 (`minInitialRank`), since the first heading in the
  dashboard's page is the title of the Disclosure dialog. The About
  dialog's title is a level 2 heading whose look is its class's. The
  Disclosure's sections are level 2, right under the title of the
  Disclosure's own page; `help.css` gives them there the look of a
  level 3 heading, and `style.css` their look in the dashboard's dialog,
  where the build puts the same text
  (`test/css-disclosure-headings.test.js`).

`test/html-lint-accessibility-checks.test.js` tries each check on a
sample through the project's settings, so turning one off fails a test,
and reads each page as the lint does.

## Closed-position Re-open Flow

When a position auto-retires (drained for at least
`retire.drainedAfterMs` in `app-runtime.json`, 30 minutes as shipped;
see `src/bot/bot-cycle-drain.js`), its `cfg.positions[key].status` flips to
`stopped`, the bot loop stops, and the NFT is left intact (not
burned). A position found closed as the app starts comes off the same
way, at once, before any loop starts (`src/bot/auto-start.js`). To
bring such a position back to life, the user clicks
**Manage** on its row in the dashboard. For closed positions, the
Manage button drives a guided three-step flow instead of starting the
bot loop directly:

1. **Wallet-token dust check.** Dashboard POSTs
   `/api/position/can-reopen` with the pair's two token addresses, and
   each token's symbol. Server looks up each token's current USD price,
   reads on-chain `balanceOf` + token decimals for each, compares each
   value to `getDustThresholdUsd()` from
   `src/bot/dust.js`, and returns `{ canReopen, balances, dustThresholdUsd }`.
   `canReopen` is true when at least one of the two tokens is above
   the dust threshold. For a token the request names no symbol for, the
   server reads the token contract's own `symbol`; a token that cannot
   say it is shown as `?`, and its balance is read all the same.

   Reads are asked through `boundedRead`, as `getPoolState` is
   ([Retry](#retry)): both tokens must read cleanly
   in a single attempt &mdash; partial failure (one token reads, the
   other throws) counts as a complete attempt failure to avoid mixing
   verified + unverified balances in the response. The budget is
   `boundedReadAttemptsPerEndpoint` attempts for each endpoint in
   service (2 as shipped), with `boundedReadRetryDelayMs` (3 s) before
   the same endpoint is asked again; on
   exhaustion the handler throws `WalletReadUnavailableError`,
   mapped to HTTP 503 + `{ error: "wallet-read-unavailable",
   message }`. The dashboard recognizes the code and shows a
   dedicated "try again in 10+ minutes" modal with the raw error in
   the scrollable code box.

   A token with no USD price cannot be valued. `fetchTokenPriceUsd`
   answers 0 for such a token, and at $0 it would read as dust whatever
   the wallet holds. A token that has a price and is above the
   threshold still makes `canReopen` true. `canReopen: false` is given
   only when both tokens have a price. Otherwise the answer is the same
   HTTP 503 + `wallet-read-unavailable`, with a `message` that names
   each token with no price; with no price for either token it is given
   before any balance is read. The prices are looked up once, before
   the balances and outside their retries: a price service that is down
   says nothing about an rpc endpoint.
2. **Intro modal.** If `canReopen`, dashboard shows a modal explaining
   that re-open requires a rebalance to seed liquidity from the
   wallet. Buttons: **OK** (the standard modal close &mdash; user can
   edit settings and re-click Manage) and **Re-open Position**
   (proceed).
3. **Atomic re-open.** The intro modal's **Re-open Position** button
   POSTs directly to `/api/position/manage` (NOT `/api/rebalance`,
   which requires a running bot loop) with
   `{ tokenId, contract, forceRebalance: true }`. Range width is not
   in the body: the rebalance takes the position's Range settings
   (Bot Configuration → Range) as any rebalance does. With No Override
   on, or no width saved, the rebalancer preserves the on-chain tick
   spread via `preserveRange()`. `liquidity` is deliberately omitted:
   the autoCompound-default branch of Manage's start (`_start` in
   `src/bot/position-lifecycle.js`) keys off
   `body.liquidity === "0"` and would persist
   `autoCompoundEnabled: false`, wrong for an actively-managed
   re-open. `_start` stamps `forceRebalance` on the fresh
   `posBotState` BEFORE starting the bot loop (via
   `_stampReopenFlags`), so the bot's first `pollCycle` sees the flag
   and `bot-cycle-drain.js`'s drain guard lets the rebalance pipeline
   run on the drained NFT in lieu of arming a new retire timer.
   If the position is ALREADY running (e.g. the user comes back to
   Manage after a prior re-open's swap aborted on slippage),
   Manage's "already running, skipping" short-circuit (`manage`) instead
   routes through `_stampReopenFlagsOnLive`, which stamps the flag
   onto the live posBotState AND clears
   `rebalancePaused` / `rebalanceFailedMidway` / `rebalanceError` so
   the next poll runs a fresh rebalance. Liquidity flips from 0 to
   positive; position is alive again.

   Only a closed position is re-opened this way. Manage reads the NFT's
   liquidity from the chain in its
   pool check; a running position's comes from its last poll. When the
   NFT still holds liquidity, as when an addition made outside LP Ranger
   has left the dashboard's list out of date, no flag is stamped: the
   position is managed as any other, its Bot Settings deciding when it
   rebalances, and the answer carries `reopenRebalanceSkipped` with words
   the dashboard shows in a "Managed Without a Re-open" dialog and the
   Activity Log, in place of a re-open.

   Re-open collects no per-rebalance width of its own: range width is a
   persistent Bot Configuration field, so the reopened position uses the
   same settings every other rebalance does.

When `!canReopen`, the dashboard shows a single-button modal listing
the current per-token wallet balances + the dust threshold so the
user knows exactly what they need to fund. No state change.

For a closed position **Rebalance is disabled** (a drained NFT has no
liquidity to remove), and **Manage is enabled** and routes through the
flow above. See `src/client/web/js/dashboard-data.js`
`_updateRebalanceButtons` and `src/client/web/js/dashboard-manage-ui.js`
(`computeManageUI`) for the button-state logic.

## Error Log & Reload Current Position

Together these are the escape hatch for one class of failure: a silent
`catch` in the bot that leaves saved state subtly wrong, typically the
first pool-wide lifetime scan aborting before anything reaches disk.
What it leaves looks plausible: with the first scan's compounds never
saved, Fees Compounded shows only the compounds made after it, which
can be a small part of the true total.

### logs/error.log

**Owner:** `src/lib/error-log.js` &mdash; `writeErrorLog(err, context)`.

**Location:** logging.json → `errorLogPath`, relative to the process CWD
unless absolute; as shipped, `logs/error.log`, beside the diagnostic
`lp-ranger.log` from `src/lib/log-file.js`. Auto-created on first append;
gitignored via the project-wide `*.log` rule. The Reload Current
Position dialog names the configured path (`errorLogPath` in
`GET /api/status`), and `npm run clean` deletes the file there when it
lies inside the install folder.

**Entry format:**

```text
<four blank lines>
[YYYY-MM-DDTHH:MM:SS.sssZ] <context line>
<err.stack>
```

The four-line gap is deliberate: it sets each incident apart, so none
is missed when the file is opened. The file holds only the current run's
failures (see Lifecycle below), so copy it before restarting if you mean
to report one.

**Scope: catastrophic failures only.** The current callers are
`_recordScanFailure` in `src/bot/bot-recorder-lifetime.js` and the
token-decimals heal (`_handleHealResult`) in
`src/bot/bot-recorder-decimals-heal.js`. Do NOT add `writeErrorLog()` calls
to routine `catch` blocks, retry handlers, or expected transient errors.
Every added surface dilutes the "unread error.log &rArr; nothing
catastrophic has happened" invariant that makes the file useful.

`writeErrorLog` never throws &mdash; a filesystem failure while
trying to record another failure returns `false` and the caller
proceeds; a broken log path must not cascade into another catastrophic
error.

**Lifecycle &mdash; deleted on startup, self-clearing on heal.** The file
holds only the CURRENT session's failures. `resetErrorLog()` &mdash; called
from the `require.main === module` startup guard in `src/server.js` and `src/bot.js`
&mdash; **deletes** `error.log` on every restart (no rotation, no archive),
logging a one-line confirmation to the console on success. Any problem still
current is re-logged by the scans on the next run; a problem since fixed
simply never re-appears. On top of that, `clearErrorLog(matchSubstring)` lets
a self-healing failure remove its own entries the instant it resolves: the
token-decimals heal writes a `[token-decimals] scope=<token0_token1_fee>`
entry when a token's decimals are unreadable on-chain and no manual override
is set, then clears every entry for that pool scope the moment the decimals
resolve (on-chain read succeeds, or the operator supplies a **Pool Details**
decimals override). A lifetime-scan failure has no such clear: its entry
stays after a later scan succeeds, a Reload Current Position included,
until the next start deletes the file. So a token-decimals entry never
outlives its fix, while a lifetime-scan entry can, until the next
restart.

### `_catastrophicScanError` bot-state flag

Set by `_recordScanFailure` on the position's bot state alongside the
`writeErrorLog` call:

```js
botState._catastrophicScanError = { message, at, tokenId, logPath };
```

Cleared by `_recordScanSuccess` on the next successful lifetime scan
&mdash; that's what dismisses the dashboard's red modal once the
Reload Current Position flow completes.

Flows through `/api/status` &rarr; per-position state &rarr;
`src/client/web/js/dashboard-alerts.js` `_showCatastrophicModal`, which paints a
red modal (`.9mm-pos-mgr-modal-danger`) directing the user to Settings
&rarr; Reload Current Position. Dedup is per-position-key; a dismiss
keeps the modal down until the bot clears the flag, at which point
it can fire again on a fresh failure.

### `POST /api/position/reload`

**Owner:** `src/bot/reload-position.js` &mdash;
`createReloadPosition(deps)`, which returns a result for the bot's
`reloadPosition` operation (src/bot/bot-interface.js). The route,
`"POST /api/position/reload"`, is in `src/server/position-routes.js`.

**Body:** `{ positionKey }`. CSRF-gated like every other write route.

**In-progress guard:** If the server holds a stop, or the target
position has a scan running (`isAscanRunningOnThisPosition`,
`src/bot/scan-state.js`) or a coin move under way
(`isAcoinMoveUnderWayOnThisPosition`, the same module), the handler
returns `409 Conflict` with `{ error, message }` describing why. The
three error codes are:

- `server-stopping` &mdash; `npm run gentle-stop` asked the server to
  stop (`POST /api/stop-when-all-clear`), and it waits for the scans
  running; one started now would be cut off, or hold the stop.
- `scan-in-progress` &mdash; a full lifetime scan is already running.
  Starting a second one is not queued because `_triggerScan` does
  nothing while a scan runs (`isAscanRunningOnThisPosition`), leaving the reload's state
  clears in place while the pre-existing scan writes stale results
  back to disk. User waits for the current scan to finish (up to
  `reloadMaxWaitMs`, a dashboard setting, four hours as shipped) and
  clicks Reload again.
- `coin-move-under-way` &mdash; a rebalance or compound of the position
  has started: a poll is deciding or making it, from its first gate,
  before it holds the rebalance lock and raises `rebalanceInProgress` or
  `compoundInProgress`, to its end; or a Rebalance Now or Compound Now
  waits to be made. The message, the user's words: "A coin move
  (rebalance or compound) for this position has already started. Try
  again once it's complete." Re-scan Prices answers the same.

Every 409 falls through to the same yellow retry modal on the client
(`_showReloadBusyModal` in `dashboard-reload-flow.js`), so all
"busy" outcomes look identical to the operator. The dashboard's
Reload button is also disabled by `paintReloadPositionButton`
whenever `rebalanceInProgress` or `compoundInProgress` is truthy on
the currently-viewed position; the button is NOT tied to a running
scan because a normal startup or post-rebalance scan should not
permanently disable the escape hatch.

**Steps on success:**

1. Cancel any in-flight event scan for the pool
   (`cancelPoolScan(token0, token1, fee, wallet)`).
2. Delete the following on-chain-derived keys from the position's
   disk config, then save via `saveConfig`:
   `compoundedAmount0`, `compoundedAmount1`,
   `nftCompoundedAmountsByTokenId`, `nftGasWeiByTokenId`, `hodlBaseline`,
   `lifetimeHodlAmounts`. The canonical list is
   `CHAIN_DERIVED_POSITION_KEYS` in `bot-config-keys.js`, shared with
   `npm run clear-blockchain-scan-cache`, which clears the same keys
   from every position. The compound list, `compoundHistory`, is not
   on it: the rebuild replaces the list whole, and takes from the old
   one what the chain cannot supply, each compound's trigger (Auto or
   Manual) and its Activity Log figures (see
   [Activity Log Figures](#activity-log-figures)). Clearing the
   compounded totals is what starts that rebuild.
3. Clear the pool's entry in the epoch cache
   (`_epochCache.clearCacheEntry(keyOpts)`). That drops its saved epochs
   and its Lifetime results (the deposit list of additions another
   wallet paid for), so the fresh scan works them out again.
4. Clear the pool's event cache file (`clearPoolCache(position, wallet)`),
   and mark the position's LP Position Accounting Ledger to be built
   again (`markLedger`). The scan this reload starts reads the pool's
   history again, then builds every ledger of the wallet again over the
   wallet's kept moves, reading from the chain only the blocks they do
   not hold, and writes this one unmarked: seconds, during which every
   other position whose pass waits for that build makes no rebalance or
   compound
   ([How the Ledgers Are Built](#how-the-ledgers-are-built)).
5. Reset the same fields on the live bot state and set
   `_needsFullRescan = true`, `_needsEpochRebuild = true`,
   `_catastrophicScanError = null`, `lifetimeScanComplete = false`,
   `rebalanceScanComplete = false`. See
   `_resetBotState` in `reload-position.js`.

   `_needsEpochRebuild` is what makes step 3 mean anything. Clearing
   the cache on disk is not enough on its own: the bot loop holds its
   epochs in memory, so without the flag the completeness guard in
   `reconstructEpochs` would see a full history and do nothing, and the
   next poll would write the untouched set back over the cleared file.
   The flag is consumed
   once by `_consumeRebuildRequest` (`src/bot/epoch-reconstructor.js`),
   which also drops the tracker's closed epochs so a rebuild that
   fails leaves nothing stale behind — the next scan then sees an
   incomplete history and retries on its own. Deliberately not
   `_needsFullRescan`, which every rebalance sets; reusing that would
   rebuild the whole chain from scratch after each one.
6. `state._triggerScan()` &mdash; called synchronously and deliberately
   not awaited. An async function's body runs to its first `await`
   synchronously with its caller, so the scan is running before the
   endpoint returns 200 and the rebalance/compound gates below engage
   before any later poll can land. Until every move of the position is
   cleared, the scan waits instead (`_scanWaiting`) and starts when the
   poll that clears the move ends. The returned promise is dropped so
   the HTTP response does not wait on a scan that runs for minutes to
   hours.

   Step 5 also clears the HODL baseline and asks for fresh prices
   (`_needsPriceRevalue`). The scan's pass, finding no baseline, reads it
   from the chain as a position's start does (`initHodlBaseline`), before
   its Lifetime scan prices it afresh (`_readsBaseline`,
   `src/bot/bot-recorder.js`); once the pass succeeds the request is
   cleared, so no later pass reads it. Without it the Current panel's
   APR, its dates and the position's age would show dashes, its IL/G
   would be blank, and the Impermanent Loss Guard would have nothing to
   measure against until the next start.
7. Respond `200 { ok: true, message: "Reload started", liveKey }`.

**Not called by any bot code path.** Reserved for the user's escape
hatch.

### Rebalance / compound suppression during the reload window

While a scan runs on a position, no rebalance or compound of that
position may start &mdash; one would race the state reconstruction and
re-corrupt the numbers the reload is trying to fix. A rebalance's own
scan request would be cleared by the scan running, leaving the
additions another wallet paid for uncounted until a later rebalance or
Reload, and a compound would be left out of Fees Compounded until the
next rebuild of the compound list. Instead of a bespoke `reloadInProgress` flag, the suppression
rides on the scan's own per-position flag, through the one rule for it
(`isAscanRunningOnThisPosition`, `src/bot/scan-state.js`):

- **Rebalance Now, Compound Now and a re-open retried with Manage** are
  refused at the server. `POST /api/rebalance` and `POST /api/compound`
  answer 409 with `scanInProgress: true` and the position's key, and the
  dialog the request came from waits for the scan to end, then offers
  its confirm button again (`src/client/web/js/dashboard-scan-wait.js`; Compound
  Now has its own dialog for this, which opens on the refusal).
  `POST /api/position/manage` with `forceRebalance: true` on a running
  position answers 409, asking for Manage again once the read finishes.
  The words are `scanRunningRefusal` (`src/bot/scan-refusal.js`).
- **Automatic rebalance**, the residual cleanup's included:
  `checkStateGates` in `src/bot/bot-cycle-gates.js` returns
  `{ rebalanced: false, scanRunning: true }`.
- **Auto-compound:** `checkCompound` in `src/bot/bot-cycle-compound.js`
  early-returns `false` when `!forced && isAscanRunningOnThisPosition(botSt)`.

The bot holds no Rebalance Now or Compound Now for a scan, so both gates
let one through: none is accepted while a scan runs, and the other way
round, no scan starts until every move of the position is cleared
(`isItOkayToStartAscan`, the negation of
`isAcoinMoveUnderWayOnThisPosition`, which Reload Current Position and
Re-scan Prices are refused on). None starts while a poll decides a rebalance or
compound, allowed or not (`duringMoveInitiation`, around each move path
in `src/bot/bot-cycle.js`), and none while a Rebalance Now or Compound Now
waits to be made (`forceRebalance`, `forceCompound`), however long it
waits, for gas, say. A scan asked for then waits (`_scanWaiting`), and
the bot loop starts it when the poll that clears the move ends
(`_startWaitingScan`). A waiting scan holds back no move: it waits for
the move, which goes first. Two flags are not a Rebalance Now: the
residual cleanup raises `forceRebalance` to pass the range check, and is
an automatic move, decided at each poll; and a dry run that turns a
Rebalance Now or a Compound Now down ends it (`gatesFromGuard`,
`_dryRunTurnsDown`), since left asked for it would hold the position's
scans until a restart.

Scans held back resolve to one. Each scan is the same whole operation,
so `_scanWaiting` is one flag however many are asked for, and a scan
asked for while one runs is not run again.

The invariant applies to every scan &mdash; not just reloads &mdash;
so a startup scan, a rebalance-triggered rescan, and a Reload
Current Position scan all get the same protection.

### Dashboard flow (`src/client/web/js/dashboard-reload-flow.js`)

`_reloadCurrentPosition`:

1. Read the active position from `_posStoreRef.getActive()`. Bail if
   nothing is active. No check of the in-progress flags: the server
   refuses while a coin move is under way, a window they cover only
   part of, and says so in its own words.
2. Show the blocking modal (`_showReloadBlockingModal`). Uses class
   `9mm-pos-mgr-blocking-overlay` (deliberately NOT `modal-overlay`)
   so the global Escape-key handler cannot dismiss it; the whole
   point is that the UI stays locked until the page reloads.
3. `POST /api/position/reload` with the composite key. On a non-OK
   response, remove the overlay and re-enable the button. A 409 with a
   message opens the yellow retry modal with the server's words
   (`_showReloadServerBusyModal`); any other failure `alert()`s the
   server's message (`body.message` when present, falling back to
   `body.error` or HTTP status).
4. Reset client-side caches (`resetHistoryFlag`, `clearHistory`,
   `resetLastFetchedId`) so the eventual page reload lands on a
   clean surface.
5. Poll `/api/status` every `dashboardPollIntervalMs` (3 s as shipped)
   via `_waitForReloadCompletion` until one of:
   - `lifetimeScanComplete === true` on the target position &rarr;
     `outcome = "complete"`.
   - `rebalanceInProgress` or `compoundInProgress` becomes truthy on
     the target position &rarr; `outcome = "raced"`. Each tick checks
     this before `lifetimeScanComplete`. The reload's scan was running
     before the endpoint answered 200 (step 6 of the route's steps
     above), and no move starts while it runs, so a move seen here began
     after that scan ended, before a tick saw `lifetimeScanComplete` true.
     The reset was done either way. The reload dismisses the blocking
     overlay and shows a yellow caution modal
     (`_showReloadRaceModal`) telling the user to wait for the
     operation to finish and click Reload again. No page reload.
   - A brand-new `_catastrophicScanError` with `at > startedAt` on
     the target position &rarr; `outcome = "failed-again"`. Falls
     through to the page reload so the user sees the fresh red modal.
   - `reloadMaxWaitMs` elapses (four hours as shipped) &rarr;
     `outcome = "timeout"`. Falls through anyway; the fresh page shows
     the Syncing badge, and the rescan check, every
     `poll.lifetimeRescanCheckMs` in `app-runtime.json` (30 minutes as
     shipped), takes over from there.
6. `window.location.reload()` for every outcome EXCEPT `raced`
   (which dismisses to the retry modal and leaves the tab alone).

`paintReloadPositionButton()`:

- Runs every poll from `dashboard-data.js`.
- Disables `#reloadPositionBtn` with a per-condition tooltip when the
  active position has `rebalanceInProgress` or `compoundInProgress`
  set on its bot state. Enables + restores the default tooltip
  otherwise.
- Same source flags as the Mission Control status badge, so the two
  surfaces always agree.

### `POST /api/position/rescan-prices`

The narrow counterpart to `POST /api/position/reload`. Every USD figure
is `amount x price`; the amounts come from chain and are reliable, but
`src/bot/price-source-cascade.js` accepts the first source returning any
positive number, with no plausibility check. One bad response therefore
lands in any stored dollar figure — and the lifetime scan deliberately
refuses to rebuild a figure disk already holds, so a bad one is
permanent until something asks for it to be rebuilt.

Reload asks for that, but re-walks the pool's whole Transfer history
(minutes to hours). This route sets `_needsPriceRevalue` on the bot
state and calls `_triggerScan`, so the existing lifetime scan re-values
immediately. `lifetimeScanPlan` reads the request and runs three steps
that a saved figure would otherwise skip, and the ledgers' build, the
Lifetime scan's first step, prices the position's ledger again:

| Figure | Rebuilt from |
| ------ | ------------ |
| Fees Compounded (`compoundedAmount0` / `compoundedAmount1`, `compoundHistory`, `nftCompoundedAmountsByTokenId`) | the chain's events — the coins, which carry no price |
| The additions another wallet paid for, in Total Lifetime Deposit (`lifetimeHodlAmounts.deposits`) | the saved additions, at the historical price for each one's own block |
| HODL baseline entry value (`hodlBaseline.entryValue`) | the saved mint amounts, at the historical price for the mint's block |
| The rest of Total Lifetime Deposit, the LP Position Accounting Ledger's entries of money put in or taken out (`usd`) | each entry's amount, at the historical price for its own block, read past the price cache (`repriceKey`, `priceLedgerEntries`) |

The token amounts behind all four are read from chain but never
re-derived from the pool's history, which is the cost advantage over
Reload. Without the request, the build prices only the ledger entries
that have no price yet, from the cache where it holds one; Reload
Current Position sets the same request, so the ledgers it has built
again are priced past the cache too.

Fees Compounded is the odd one in that table, because the row covers
two figures that answer to different rules. The KPI is the saved coins
priced wherever it is shown, so no stored price can make it wrong and
Re-scan Prices cannot improve it. The Compound Log's per-event dollars
are stored (`compoundHistory[].usdValue`), so they can be stale, and
this is the action that rewrites them — the same pass that reads the
chain values each event at the fresh prices. A position slot holding no
coins gets them from the same pass. The Activity Log figures of a
compound the bot recorded when it happened stay as they were; those of
one found only on the chain are worked out again, at prices read past
the cache ([Activity Log Figures](#activity-log-figures)).

**Nothing is deleted.** Each figure is overwritten only once its
replacement exists, and each step keeps the saved figure when its price
source answers with nothing. Only a scan that finishes clears the
request, so a scan that fails is retried on the next pass; the request
lives in memory, so a restart drops it and the figures stand as they
were.

Clearing a figure to make the guard rebuild it is the thing to avoid.
While it is missing another writer can fill it — `_bumpRebalanceFees`
credits a rebalance's fees into whatever is there — and the guard then
reads that partial number as settled, so it survives every later scan.

A price is remembered in two places, and a re-value has to read past
both:

- `app-data/scan-cache/historical-price-cache.json` keeps historical prices with no
  expiry. `fetchHistoricalPriceGecko` takes `refresh`, which skips the
  cached entry and overwrites it with whatever comes back.
- Each deposit entry memoizes the dollar figure it was last given, and
  `totalLifetimeDeposit` returns that figure without asking any source.
  It takes `refresh` for the same reason.

Current-price reads run inside `withFreshPricesAllowed` for the length
of the re-value, so neither the idle pause nor the price cache can
answer with the figure being replaced.

The rescan check, every `poll.lifetimeRescanCheckMs` (30 minutes as
shipped), also fires on an unanswered request
(`_needsLifetimeRescan`), since the route's own trigger can fail, and a
scan is the only thing that reads it. A scan clears only the requests it
carried in: one that arrives mid-scan describes a chain that scan never
read, so it waits for the next one.

Body: `{ positionKey }`.

Rejects with 404 `missing` a position with no bot state, as an
unmanaged one has, and with 409 `not-managed` one whose **disk config**
does not say `status: "running"` — `status` lives on the config, not the
bot-state object, and `src/bot/build-status-positions.js` merges the two for
the API response. Also rejects mid-rebalance, mid-compound, and while a
scan is already running.

Cost: one batched read of the chain's three event histories, from each
NFT's mint. On a long chain that is minutes; see
[One read per pass](#one-read-per-pass) for measured figures.

## Dead Code Detection

[Knip](https://knip.dev) is gated on **unused files only**:
`npm run knip:files` runs inside `npm run lint` and `npm run check`, so a
file nothing reaches fails the build. `knip.json` declares the entry
points knip cannot see for itself — `scripts/`, `util/` and `test/` hold
tools run from a shell, not imported — so that answer can be trusted.

Its `project` list, the files knip counts as the project's, leaves out
`app-data/`. That folder holds an install's data, none of it the
project's source, and a tool may keep a whole copy of LP Ranger there
while it runs, as the gallery tool does. knip, as of 5.88, reads
`.gitignore`'s `app-data/*` as naming the folder's own entries and
nothing below them, so without the list's own word it would call every
file of such a copy unused and `npm run lint` would fail
(`test/knip-project-files.test.js`).

Unused **exports** are deliberately not gated. `src/client/web/js/dashboard-*.js` is
reached through HTML that knip cannot trace, and `src/lib/` and `util/`
export their internals on purpose so tests and other tools can compose
them. Run bare `npm run knip` to see those, as information.

knip counts every test as an entry point, as it must, or it would call
the test helpers, and the packages only the tests use, unused. So a
module that only its own tests load passes it, though no part of the
app can ever run it. A second gate,
[`scripts/check-unused-src-modules.js`](../scripts/check-unused-src-modules.js),
runs inside `npm run lint` and `npm run check` (its row:
`unused-src-modules`). It walks the dependencies with madge from the
app's entry points alone: the files `knip.json`'s `entry` list names,
`package.json`'s `main`, and each file an npm script runs with `node`,
every file under `test/` and `util/test/` left out. It fails on each
`.js` file under `src/` that git tracks, or would track, and the walk
does not reach. A file the app starts by its path rather than loading
it, as the server starts `src/telegram-send.js`, goes in `knip.json`'s
`entry` list, where both gates find it. So does `src/bot.js`, though an
npm script runs it: knip, as of 5.88, tests an entry it takes from an
npm script against `.gitignore` by its full path, so in a clone kept
under a folder named `tmp` or `scratchpad`, both of which `.gitignore`
names, it would drop the entry and report the bot unused.

---

## SVG Assets

**Rule:** every SVG icon in the dashboard lives as a standalone `.svg`
file under `src/client/web/icons/`. No inline `<svg>` markup in HTML or JS.
Two categories exist because two different rendering shapes are needed;
the file-per-icon convention and the shared validation pipeline are
identical for both.

### Category 1 — Activity-Log icons (`act-*.svg`)

Prefix: `act-`. Loaded via **`<img>`**. Registered by path
(`icons/act-<name>.svg`) in the `ACT_ICONS` map in
`src/client/web/js/dashboard-helpers.js`. `assetUrl`
(`src/client/web/js/dashboard-asset-url.js`) puts the build's stamp in the
name the `<img>` asks for, `icons/act-<name>.v<stamp>.svg`.

**Why `<img>`.** These icons render once per Activity Log entry, so an
inline `<svg>` would put dozens of clones of the same markup in one
document, and every `id=""` inside it would be duplicated.
`<img>` renders each instance in its own document context, so ids stay
per-file and cannot collide.

**No `currentColor`.** `<img>`-loaded SVGs don't inherit the parent
page's `color`, so every stroke and fill in `act-*.svg` uses an
explicit hex value. Outline icons hard-code `stroke="#e0eaf4"` (the
resolved value of `--text` on the dark chip background); the two
colour icons hard-code their own: `act-acorn.svg` its whites and dark
green, `act-lasso.svg` its white and greys. Don't casually re-introduce `currentColor` on
these files — the log renders them via `<img>` and it won't cascade.

### Category 2 — UI icons (`ui-*.svg`)

Prefix: `ui-`. Inlined into the page **at build time** by
`scripts/inline-svgs.js`. Source `src/client/web/index.html` carries
`data-svg="…" data-w=".." data-h=".."` placeholder attributes; the
build reads each referenced file, sizes the root `<svg>` per the
data-attrs, and puts it in place of the attributes as it writes the page
into `src/client/web/dist/`, the folder the server sends
(`scripts/cache-bust.js`). Every build of the front end does so
([The Build](#the-build)). A placeholder that names an icon with no
file stops the build.

**Why inline (not `<img>`).** These icons live inside buttons and the
wallet strip where their stroke needs to cascade from the parent's
`color` — `stroke="currentColor"` (or, for `ui-wallet.svg`,
`stroke="var(--accent)"`) resolves against the enclosing
`.9mm-pos-mgr-icon-btn`, `.pos-browser-btn`, `.ws-reveal-btn`, or
`.modal-logo-icon` styles. That cascade only works if the SVG is
inline in the same DOM as its parent — `<img>` would isolate it.

**Why build-time (not runtime `fetch()` + DOMParser).** Runtime
injection would work, but adds an async load, a silent failure mode
(placeholder stays empty on parse error), and XML-parsing complexity
on the client. Build-time substitution has none of those failure modes
— what ships is what you see.

**Prefer files over inlining wherever the cascade requirement doesn't
force our hand.** Inlining defeats browser caching (the SVG bytes ride
along inside the no-cache HTML on every page load), while `<img
src="…">` icons are files of their own, which get the
`immutable, max-age=31536000` treatment and download once after each
build. The `act-*` category exists because that's the majority
of the app's icons — small, cacheable, isolated. `ui-*` is the
exception, not the pattern.

**No ids anywhere.** LP Ranger icons forbid `id=` attributes outright,
enforced by `scripts/lint-svg.js`. Both rendering shapes (`<img>` for
act-*, build-time inline for ui-*) work without ids, and forbidding
them removes an entire class of latent bugs where a `<use>` reference
silently picks the wrong element when the icon is cloned. Anything
that would have needed `<defs>` + `<use>` (e.g. drawing the same path
three times with different strokes for a layered rope effect) should
just inline the path three times instead. See `act-lasso.svg` for the
reference implementation.

**Placeholder shape.** A placeholder in HTML source looks like

```html
<span data-svg="icons/ui-gear.svg" data-w="27" data-h="27"></span>
```

The wrapping element (span / div / button — any tag that has
`data-svg`) keeps its `class` / `id` / other attributes; only the
`data-svg` / `data-w` / `data-h` attrs are stripped during inline.
`data-w` / `data-h` are optional; the inliner emits `width` / `height`
on the injected `<svg>` so the same file renders at multiple sizes
across the app (e.g. `ui-lock.svg` at 14 in the reveal-key button and
24 in the wallet-unlock modal).

### Adding a new icon

1. Create `src/client/web/icons/<prefix>-<name>.svg` (`act-` for log entries,
   `ui-` for HTML-embedded icons).
   - Root `<svg>` MUST have `xmlns="http://www.w3.org/2000/svg"` and a
     `viewBox`.
   - `act-*` files: no `currentColor` — hard-code every colour.
   - `ui-*` files: `currentColor` and `var(--…)` both work.
   - No `id=` attributes anywhere in the file.  Repeat shapes
     inline if you'd otherwise reach for `<defs>` + `<use>`.
2. Register it:
   - `act-*` → add `<name>: "icons/act-<name>.svg",` to the
     `ACT_ICONS` object in `src/client/web/js/dashboard-helpers.js`, then call
     `act(ACT_ICONS.<name>, …)` from a call site.
   - `ui-*` → put a `<span data-svg="icons/ui-<name>.svg" data-w=".." data-h="..">…</span>`
     placeholder into `src/client/web/index.html`.
3. Run `npm run check`.

### Validation

Enforced by `scripts/lint-svg.js`, which runs in **both**
`npm run lint` (so the pre-commit hook catches it) and `npm run check`
as the `lint-svg` gate (so CI catches it). Fails on: malformed XML,
missing root `<svg>`, missing `xmlns` / `viewBox`, or any `id=`
attribute anywhere in a file.

CI runs `npm run check` and nothing else, which is why the gate is in
both. The smoke test below does not cover these rules — an `id=` on a
referenced icon passes it — so the two are complementary, not
redundant.

A separate smoke test (`test/icons-files.test.js`) fails if:

- an `ACT_ICONS` entry has no matching file on disk,
- a `data-svg="icons/…"` placeholder in `index.html` has no matching
  file on disk, or
- a file under `src/client/web/icons/` isn't referenced from either registry.

Both checks run under `npm run check`.

`scripts/lint-svg.js` uses `@xmldom/xmldom` (devDependency) so
validation runs in pure Node — CI doesn't need `xmllint` installed.

---

## CSS Class-Name Escapes

Every utility class in `src/client/web/css/9mm-pos-mgr.css` starts with a digit, so
CSS requires that digit to be escaped: the class `9mm-pos-mgr-foo` is
written `.\39 mm-pos-mgr-foo`. The single space after `\39` is not a
descendant combinator — it is the escape's *terminator*, and
`mm-pos-mgr-foo` continues the very same identifier.

That makes the selector fragile in one specific way. If a formatter
wraps the line so it ends immediately after `\39`, the newline gets
consumed as the terminator instead. The identifier truncates to `9`,
the next line's indentation becomes a real descendant combinator, and

```css
.\39
  mm-pos-mgr-toggle-track::after
```

parses as `.9 mm-pos-mgr-toggle-track::after` — a selector matching
nothing. No gate catches it: stylelint passes, Prettier passes, the
tests pass, and the only symptom is the declaration not applying in the
browser. Because line width decides which rules break, a long rule can
stop applying while a short rule on the same component keeps working,
so the symptom presents as a behavioural defect rather than a formatting
one.

**The fix:** write the escape with six hex digits —
`.\000039mm-pos-mgr-foo`. Six digits is the maximum an escape can
consume, so the identifier continues on the same line with no
whitespace terminator to lose, and the selector survives any wrap.

**Lint enforcement:** the custom stylelint rule
[`9mm/no-linebreak-after-escape`](../stylelint-rules/no-linebreak-after-escape.js)
walks every selector and at-rule prelude and errors when a line break
directly follows a character escape. It deliberately flags only escapes
a wrap has *already* broken — the short-line `.\39 mm-pos-mgr-foo`
spelling is correct CSS and the stylesheet is full of it. So the
six-digit form is needed only where a selector would exceed Prettier's
`printWidth`, and the rule tells you exactly when that happens.

The upstream cause is a Prettier bug (present in 3.9.5). Its isolated
repro is kept outside this repository, in
`bug-reports-on-dependencies/prettier-css-hex-escape-linewrap/` beside
the repository's own folder, so a clone does not have it.

---

## Debugging

Server logs are printed to the terminal (stdout/stderr) with bracketed
prefixes like `[bot]`, `[server]`, `[rebalance]`, `[compound]`,
`[event-scanner]`. Use `--verbose` (`-v`) for additional per-cycle detail.

Browser console logs use the `[lp-ranger]` prefix with a colored log-type
signifier, e.g. `[lp-ranger] [scan]`, `[lp-ranger] [unmanaged]`.
High-frequency per-poll-cycle logs (`[poll]`, `[update]`, `[skip]`,
`[deposit]`) use `console.debug` and are hidden by default in Chrome
DevTools. To see them, open DevTools → Console → click the log-level
dropdown (defaults to "Default levels") and enable "Verbose".

### Node Debugger (Inspector)

For step-through debugging of `src/server.js` (dashboard + bot) or `src/bot.js`
(headless), use the `debug` / `debug-bot` npm scripts. Both launch the
Node inspector bound to `127.0.0.1:9229` &mdash; local-only by design.

| Script | Command | Use when |
| ------ | ------- | -------- |
| `npm run debug` | `node --inspect src/server.js` | Start a fresh dashboard + auto-started bot with the inspector pre-attached |
| `npm run debug-bot` | `node --inspect src/bot.js` | Start a fresh headless bot with the inspector pre-attached |
| `npm run debug-attach` | `node scripts/debug-attach.js` | Attach the inspector to an **already-running** dashboard server (no restart) |
| `npm run debug-attach-bot` | `node scripts/debug-attach-bot.js` | Attach the inspector to an **already-running** headless bot (no restart) |

`debug` / `debug-bot` use `--inspect` (not `--inspect-brk`) so the
process **starts running immediately** and you attach whenever.
`--inspect-brk` would freeze the bot loop until a debugger connects,
which is the wrong default on a Production box.

`debug-attach` / `debug-attach-bot` are the recovery / burn-in path:
they locate the running process (by listening port for the server, by
`pgrep` for the headless bot) and send `SIGUSR1`. Node treats that
signal as a request to start the V8 inspector on `127.0.0.1:9229`
&mdash; no restart, so a stuck-syncing state or in-flight rebalance is
preserved for inspection. Override the lookup with
`LP_RANGER_PID=<pid> npm run debug-attach` when multiple node
processes are running.

Both attach scripts share the heavy lifting via
`scripts/_debug-attach.js` (PID resolution, signal dispatch, connect
instructions); the leading underscore marks it as an internal helper.

#### Server vs bot: when each `debug-attach*` script applies

LP Ranger has two run modes that determine whether the bot is its own
OS process:

| Run mode | What's running | Which attach script applies |
| -------- | -------------- | --------------------------- |
| `npm start` | One Node process &mdash; `src/server.js` serves the dashboard AND auto-starts the bot **in the same V8 isolate** | `npm run debug-attach` (only). The single `src/server.js` target in `chrome://inspect` already exposes every bot module &mdash; set a breakpoint in `src/bot/bot-loop.js`, `src/bot/bot-cycle.js`, etc. on that target and it hits as the in-process bot polls. `debug-attach-bot` will correctly report "no node bot.js process via pgrep" because there is no separate bot process. |
| `npm run bot` | One Node process &mdash; `src/bot.js`, headless, no dashboard | `npm run debug-attach-bot` (only). |
| `npm start` AND `npm run bot` simultaneously (rare &mdash; two terminals) | Two Node processes that would both try to bind inspector port `9229` &mdash; the second one's inspector start fails silently and stays invisible in `chrome://inspect` | Start the bot with its own inspector port (`node --inspect-port=9230 src/bot.js`), then attach with `INSPECTOR_PORT=9230 npm run debug-attach-bot`, so the attach script prints that port. Only the attach scripts read `INSPECTOR_PORT`, from the environment or `.env`. |

#### Connecting from `chrome://inspect`

1. Run `npm run debug-attach` (server) or `npm run debug-attach-bot`
   (headless bot). The terminal prints the PID it signalled and the
   default WS endpoint `ws://127.0.0.1:9229`.
2. Open `chrome://inspect` in a local Chrome / Chromium tab.
3. Under **Remote Target**, the Node process should appear within a
   second or two. Click the blue **inspect** link below it. A
   dedicated DevTools window opens connected to the process, with full
   Sources / Console / Profiler / Memory access. If the target doesn't
   appear, click **Configure...** and confirm `localhost:9229` is in the
   discovery list.
4. **Sources** tab &rarr; navigate the project tree (`src/`,
   `src/client/web/`, etc.) and set breakpoints. They hit on the next code
   path that runs (e.g. the next poll cycle for bot code).

Stale entries in the **Target discovery settings** dialog (e.g. a
`localhost:9222` left over from a prior session) are harmless &mdash;
no live inspector is bound to them and they will show no targets
underneath. Remove them with the X next to each entry or ignore them.

#### Log timestamp prefix

The `src/lib/log.js` module exports an opt-in `log` object with `info` /
`warn` / `error` methods that prepend a UTC timestamp to every line
&mdash; `log.info("[bot] OOR but within 5% threshold")` emits
`[bot] [2026-06-16 20:32:02] OOR but within 5% threshold`. When the
first argument doesn't start with a `[tag]` prefix, the timestamp is
prepended bare. The browser-side dashboard ships an ES-module mirror
at `src/client/web/js/dashboard-log.js`.

The wrapper is **opt-in** &mdash; modules that want timestamped output
`require("./log")` and call `log.info(...)` instead of
`console.log(...)`. The global `console` object is **never modified**
(monkey-patching standard JS globals risks clashing with other
libraries and is a security concern). Existing `console.log` call
sites continue to work unchanged; migrate them to `log.info` as you
touch surrounding code.

#### Production debugging (Pi 5 over RealVNC)

Production runs with SSH disabled for security &mdash; all remote
access is via RealVNC. Debugging happens entirely inside the Pi's
RealVNC desktop session, with no port tunneling involved, and in a
Chrome or Chromium tab on that same machine.

1. In the Pi terminal: `npm run debug-attach` attaches to the running
   server with no restart. To start fresh instead, stop LP Ranger with
   `npm run gentle-stop`, which waits for any rebalance, compound or
   scan under way, then run `npm run debug`.
2. In the Pi's local Chromium: `chrome://inspect` → **inspect** under
   Remote Target.

The default `127.0.0.1` binding keeps the inspector unreachable from
the LAN. **Never** change the bind to `--inspect=0.0.0.0:...` &mdash;
that would let anyone on the network execute arbitrary code inside the
bot process, including signing transactions with the loaded wallet.

---

## Dependency Management

LP Ranger's npm dependencies are installed in three modes, which
differ in whether the committed lockfile binds the install.
Understanding which mode you're in matters because one of them
(production release) is a **security boundary** — end-users install
exactly the versions the committed lockfile records, which CI tested,
with zero resolution latitude.

| Mode | Command | `package.json` ranges | Lockfile used? | Audience |
| ---- | ------- | --------------------- | -------------- | -------- |
| Development (feature work on `main`) | `npm install` | Caret `^` (e.g. `"csrf": "^3.1.0"`) | Updated opportunistically | Contributors |
| CI (every PR and push) | `npm ci` | Caret `^` | Yes, exact | GitHub Actions matrix |
| Production release (user install) | `npm ci` | Caret `^`, as on `main` | Yes, exact: the committed lockfile, shipped in the tarball | End users |

### Philosophy

The `"dependencies"` block in `package.json` is intentionally small so
the review surface stays tractable. Every runtime dependency is
well-vetted:

- **Cryptography / tokens** — Node's built-in `crypto` module plus
  `csrf` (pillarjs, widely deployed behind Express).
- **EVM math** — `ethers` v6, `@uniswap/v3-sdk`, `jsbi`.
- **Concurrency** — `async-mutex`.
- **Config** — `dotenv`.
- **Validation** — `validator` (the rpc url check).
- **Command lines** — `commander` (the `util/` tools' arguments).
- **Tar files** — `modern-tar`, no dependencies of its own, for the one
  file the settings and caches transfer tool writes and reads
  (`util/end-user/settings-and-caches-transfer/tarball.js`).
- **Api keys** — `crypto-price-fetchers`, the owner's own package of the
  code his projects share: the key store
  the api-key tool calls (`util/dev/api-keys/`), the types and checks of
  a CoinGecko key (`src/lib/coingecko-key.js`), and the header of a
  request to DexTools with the function that holds one to a time limit
  (`src/lib/dextools-key.js`).
- **Formatting** — `numbro` (dashboard USD figures) and
  `telegram-escape` (Telegram's MarkdownV2).
- **Client-side routing** — `navigo` (~5 KB).
- **Charts** — `d3-scale`, `d3-axis` and `d3-selection`, three of D3's
  own modules, for the chart under Position Stats. The whole `d3` package
  is not installed.
- **Fonts** — `@fontsource/rye` (self-hosted, no CDN dependency).

Rolled-in-house crypto, lock, or EVM-math implementations are almost
always worse than the widely-deployed alternative, and a CVE in a
popular package is discovered and patched far faster than one in a
one-off module. When a direct dependency is genuinely small and
focused (a single function), we still prefer importing it over
copy-pasting, so dependency-bot updates apply.

### The Main Branch (Caret Ranges + Committed Lockfile)

During day-to-day development, `package.json` uses caret (`^`) ranges
for every entry but `@uniswap/v3-sdk`, whose tilde range (`~3.28.0`)
takes patch releases only. Caret ranges allow npm to pick any minor/patch version
compatible with the range at install time — so a contributor running
`npm install` on a fresh clone might get a slightly newer patch than
the last committed lockfile specifies.

The committed [`package-lock.json`](../package-lock.json) (lockfile
v3) pins the exact resolved graph that was tested at each commit.
**CI always uses `npm ci`**, never `npm install`, so every merge-gate
run installs the exact tree recorded in the lockfile. That's why the
three security-audit jobs, the pages build, and every matrix test job
install their packages with `npm ci`.

**Lockfile regeneration is mandatory during development:** The
lockfile exists so every developer and CI run shares an identical
dependency tree — but it must be **periodically deleted and
regenerated** (`rm package-lock.json && npm install`) to pick up
patched transitive dependencies. A stale lockfile pins old versions
even when the parent's caret range already accepts a newer release.
Most `npm audit` findings in transitive deps resolve with a lockfile
refresh alone, no code change or override needed. This regeneration
is a development-only practice — production installs always use
`npm ci` against the committed lockfile.

### Overrides

Overrides are a **last resort**. Before adding one, delete
`package-lock.json` and run `npm install` — if the patched version
satisfies the parent's declared caret range, the lockfile
regeneration alone resolves the issue and no override is needed.
Only add an override when the parent's range genuinely excludes the
fix (an exact pin, a range ceiling, or a dependency that needs to be
neutralized entirely).

The top-level `"overrides"` object in `package.json` holds these
entries:

| Override | Reason |
| -------- | ------ |
| `@uniswap/v3-staker: 1.0.2` | The parent (`@uniswap/v3-sdk`) declares an exact pin `"1.0.0"`, not a caret range. npm cannot resolve `1.0.2` without the override. No advisory — just a minor bugfix version. |
| `@uniswap/swap-router-contracts` → `hardhat-watcher` → `hardhat` and `chokidar`, both `npm:empty-npm-package@1.0.0` | Hardhat is a ~200 MB Solidity compiler toolchain required as a peer dep by `hardhat-watcher`, which is itself a transitive dep of the Uniswap SDK; `chokidar` is the watcher's file watcher, and carried the `braces` high advisories. LP Ranger never compiles Solidity or runs the watcher, so both are replaced with an empty stub and nothing downloads. |
| `adm-zip: ^0.6.0` | `github-actionlint`, a dev-time workflow linter, pins an older `adm-zip` with two high advisories (a crafted ZIP allocates 4 GB). No runtime exposure. |
| `@exodus/bytes` → `@noble/hashes: ^1.8.0` | jsdom's `@exodus/bytes` needs `^1.8.0`, while the hoisted copy is 1.3.2 from ethers, which made `npm ci` reject the lockfile. |
| `markdownlint-cli2` → `js-yaml: 5.2.2`, `smol-toml: ^1.8.0` | The linter exact-pins both, at versions with high advisories, so no lockfile regeneration can move them. |
| `@scalar/json-magic` → `undici: ^7.29.1` | The API reference's dependency exact-pins an `undici` with a high advisory; the override matches the version jsdom already resolves, so one copy serves both. |
| `ethers` → `ws: ^8.23.0` | `ethers` exact-pins `ws` 8.21.0, which has a high advisory (its automatic pong replies can exhaust memory), and no `ethers` release pins a later one. LP Ranger opens no WebSocket connection, so only loading `ethers` reaches `ws`. |

Each override decouples the dependency graph from upstream's own
review, so the rationale belongs inline in a commit message and in
this table. If you can remove an override by regenerating the
lockfile, do so — fewer overrides means fewer surprises.

### Production Releases

This is where the lockfile becomes a **security feature**.

#### The Release Workflow

`.github/workflows/release.yml` builds a release's assets. It runs
when a release is published on GitHub (`release: published`, however it
is published: `gh release create`, the api or the repository's web
page), and takes no input: the release's tag names the version. Its
steps:

1. **Check out the release's tag**, with `persist-credentials: false`,
   since the job pushes nothing to git.
2. **Set up Node.js 24**, then **`npm ci`**: exactly the tree the
   committed `package-lock.json` records.
3. **`npm run build`** — `src/client/web/dist/`, the web client the
   server sends: its pages, the dashboard's bundle and the User Manual's,
   and every other file they ask for. It builds the API reference too,
   into `tmp/`, which the tarball leaves out: `npm run api-doc` builds it
   again wherever it is run.
4. **Make the tarball**, `lp-ranger-<tag>.tar.gz`, of the checked-out
   tree, leaving out `.git`, `node_modules`, `tmp`, `.github`, `logs`,
   `app-data/scan-cache` and the operator's files
   (`app-config/user-configurable/*.json`, `app-data/*.json`), and its
   SHA-256 checksum beside it, `lp-ranger-<tag>.tar.gz.sha256`, for
   `sha256sum -c`.
5. **Upload both to the release** with `softprops/action-gh-release`,
   which replaces an asset of the same name, so publishing a release
   again replaces them.

Each third-party action is pinned to a full commit SHA. The workflow
runs no lint, test or audit of its own, and changes nothing in git: no
branch, commit or tag. A release is reproducible from its tag, since
`npm ci` installs exactly what that tag's lockfile records.

#### What Ships in a Release Tarball

A user who downloads `lp-ranger-X.Y.Z.tar.gz` gets the tree at the
release's tag, less what step 4 leaves out:

- `package.json`, with the ranges the tagged commit has: caret, and a
  tilde for `@uniswap/v3-sdk`.
- `package-lock.json`, the committed lockfile, which records the exact
  version and integrity hash of every package in the tree, transitive
  ones included.
- `src/client/web/dist/` — the web client the server sends, **prebuilt**,
  the dashboard's and the User Manual's bundles included, so the user's
  machine never runs esbuild on potentially compromised source.
- All `src/`, `docs/`, `test/`, the shipped settings, and the rest of
  the tracked tree.

#### End-User Install Path

The [`Install` section of `README.md`](../README.md) prescribes
exactly two commands:

```bash
npm ci                    # install exact pinned dependencies
npm start                 # launch (pre-built bundle ships with the release)
```

`npm ci`'s guarantee is strict: **it fails** if `package.json` and
`package-lock.json` disagree on any version; **it refuses** to write
to `package-lock.json`; **it deletes** any existing `node_modules`
before installing. The result is that two users on two different
machines who install the same tagged release get byte-identical
`node_modules` trees.

`npm install` (the loose cousin) is explicitly discouraged in the
production path: unlike `npm ci`, it may rewrite `package-lock.json`,
and anything it resolves afresh it resolves from `package.json`'s caret
ranges, which can pull a newer version the maintainer never tested.

### Why This Is a Security Feature

Three distinct supply-chain attack classes that pinning closes off:

- **Compromised newer version.** An attacker who publishes a
  malicious patch release of a legitimate package (the
  `event-stream` / `ua-parser-js` / `colors.js` pattern) cannot
  reach end-users, because the pinned version was resolved and
  tested before the malicious release existed.
- **Version confusion / typo-squatting transitives.** A transitive
  dep's maintainer rotating ownership (or a squatter sliding in on
  a version range boundary) cannot slip in at install time — the
  lockfile's integrity hashes are verified by `npm ci` before any
  code runs.
- **Reproducibility gap.** A maintainer who tested
  `package@1.2.3-resolved-at-t0` and a user who installs at `t1`
  with caret ranges can end up with `package@1.2.7` —
  quietly-introduced behavioral differences become supply-chain
  mysteries. Pinning eliminates the gap so the tested graph equals
  the installed graph.

Combined with `npm audit --audit-level=high --omit=dev`, which gates
every CI run and runs daily against the newest release
(`.github/workflows/security-audit-production.yml`; documented in
[Security § Supply Chain & Dependencies](security.md#supply-chain--dependencies)),
the end-user install is about as tight as npm's own tooling allows.

### Security Audits

`npm run check` gates on `npm audit --audit-level=high --omit=dev --json`,
and runs a second `npm audit --json`, devDependencies included and no
threshold, whose report it writes to
`test/report-artifacts/raw-data/npm-audit.json` (`scripts/check.js`). It
also gates on `run-zizmor --check`, the check of zizmor's release
([Check Report Artifacts](#check-report-artifacts)).
`npm run audit:deps` runs the gate's two checks alone and writes
nothing: `npm audit --audit-level=high --omit=dev`, then
`npm run audit:zizmor`, which runs `run-zizmor --check`. npm audit's
threshold is `high`, so a moderate advisory does not fail CI, and
`--omit=dev` keeps the gate to the tree that ships, so an advisory in a
devDependency does not fail it either. The full severity breakdown
(critical / high / moderate / low / info), devDependencies included,
appears in the check-report summary and PDF, so nothing below the gate
sits unnoticed for long. See
[Security § `npm audit`](security.md#npm-audit) for the detailed rationale on
the one currently-accepted ecosystem-wide advisory
(`elliptic` reachable transitively through `@uniswap/v3-sdk`).

The security audits run as three independent jobs in
`.github/workflows/security-audit.yml` (`audit:deps`,
`audit:security`, `audit:secrets`) so each one can be individually
required in branch protection.

### npm 12

LP Ranger is built with npm 12, whose defaults limit what an install
runs and fetches. It runs no dependency's install script unless
`allowScripts`, in `package.json`, allows it;
[Lifecycle Script Controls](#lifecycle-script-controls) says which
scripts it allows and refuses, and `npm install-scripts ls` lists each
installed package whose script `allowScripts` does not name. It fetches
no dependency from git or from a url (`allow-git` and `allow-remote` are
`none`), so every dependency comes from the npm registry, by a range of
versions; `test/dependencies.test.js` holds `package.json` and the
lockfile to that, and `allowScripts` to its two entries.
It also stops at a flag it does not know, given before `--`
([Passing Flags](npm-project-commands.md#passing-flags)).

npm 12 runs on Node 24 from 24.15, and on Node 26, as npm 12.0.0's
release notes say. Node 24 and 26 come with npm 11, so a clone installs
npm 12 over it once, as [Quick Start](#quick-start) does. Every job of
the workflows that runs npm, but the release workflow's, installs npm 12
before its first npm command, the major version `NPM_VERSION` names at
the workflow's top: right after setting up Node, or, in the Pages build
job, which runs the Node the runner image comes with, right after the
checkout. zizmor reports that step, of low severity, as a package
installed outside a lockfile (`adhoc-packages`); the lint fails only on
a finding of high severity. The release workflow installs with the npm
that its Node 24 comes with.

### Lifecycle Script Controls

`package.json` declares two lifecycle scripts:

- **`postinstall: node scripts/copy-fonts.js`** — copies self-hosted
  WOFF2 fonts from `node_modules/@fontsource/*` into `src/client/web/fonts/`
  so the dashboard serves them without a CDN dependency. Runs on
  both `npm install` and `npm ci`; `npm run build` starts with the same
  script, so a build after `npm run clean` has its fonts.
- **`prepare: husky`** — installs the git hooks configured under
  `.husky/`. The pre-commit hook runs `npm run lint` — the same command
  CI and `npm run check` gate on, rather than a parallel set of checks.
  This is developer tooling; end-user tarball installs run it
  harmlessly (no-op if `.husky/` is absent).

Two of the installed dependencies have an install script of their own,
and `allowScripts` names both ([npm 12](#npm-12)):

- **`esbuild`, allowed**, by name alone, so every version of it runs its
  script. The script makes sure the program esbuild runs for the
  computer's system is there. The program comes in a package of
  esbuild's own for each system, such as `@esbuild/linux-x64`; when that
  package is missing, the script installs it from the npm registry,
  checked against the SHA-256 that esbuild's `package.json` lists. Then,
  except on Windows, it links the program in place of the JavaScript
  stand-in that would otherwise start it, and checks the program's
  version. `npm run build` bundles the dashboard with esbuild.
- **`vue-demi`, refused.** `@scalar/api-reference`, the renderer behind
  `npm run api-doc`, brings three copies of it. Its script loads the
  installed Vue and copies vue-demi's build for that Vue's major version
  over vue-demi's own files, which are already the build for the Vue 3
  installed. `npm run api-doc` serves Scalar's prebuilt browser bundle,
  and nothing LP Ranger runs in Node loads vue-demi.

The GitHub Pages workflow installs with `npm ci --ignore-scripts`, so
no install script of any dependency runs: it needs
`node_modules/@fontsource/*` only as files for the site assembly,
which its own `npm run copy-fonts` then copies. The release workflow's
`npm ci` runs the lifecycle scripts, as a user's does.

### Node.js Engine Requirement

`"engines": { "node": ">=24.0.0" }` in `package.json` pins the
minimum runtime. CI runs the Node 24/26 matrix on every PR, and the
release workflow uses Node 24 specifically. End users who try to
install on an older Node are told so by `npm ci` before anything
downloads.

### Dependency Inventory

**Production runtime (`"dependencies"`)** — all vetted per the
Philosophy section above:

- `@fontsource/rye` — self-hosted display font for the disclaimer modal.
- `@uniswap/v3-periphery` — V3 reference contract ABIs.
- `@uniswap/v3-sdk` — exact 160-bit sqrtPrice math
  (`maxLiquidityForAmounts`, `SqrtPriceMath`).
- `ajv` — JSON Schema validation, which checks every settings file at
  startup (`src/lib/value-kinds.js`).
- `async-mutex` — rebalance lock.
- `commander` — argument parsing and `--help` for the `util/` tools.
- `crypto-price-fetchers` — the owner's package of shared code, from npm
  by a range of its versions from 2.2.0. Its key store
  (`crypto-price-fetchers/api-key-store`) asks for, checks, encrypts and
  reads api keys in LP Ranger's own key format; the api-key tool calls
  it, and the app takes a CoinGecko key's types and checks from it. The
  app sends a DexTools key in the header its DexTools client names
  (`crypto-price-fetchers/dex-prices/dextools`), and holds a request to
  DexTools to LP Ranger's own time limit with its time-limited fetch
  (`crypto-price-fetchers/lib/time-limited-fetch`). Its command
  `run-zizmor` runs zizmor on the workflows in `npm run lint` and
  `npm run check`, and checks zizmor's release in `npm run audit:zizmor`
  ([Check Report Artifacts](#check-report-artifacts)).
  It brings `lodash`, `zod`, `@solana/addresses`, `@solana/keys` and a
  `commander` of its own, beside the `ajv` and `ethers` LP Ranger takes
  too.
- `csrf` — CSRF token generation/verification (pillarjs).
- `d3-axis`, `d3-scale`, `d3-selection` — the chart under Position
  Stats, Your Position in the Entire Pool
  (`src/client/web/js/dashboard-pool-chart-draw.js`): the scale from
  ticks to pixels, the prices under the bars, and the elements drawn.
  `d3-scale` brings seven packages of the same author's with it:
  `d3-array`, `d3-color`, `d3-format`, `d3-interpolate`, `d3-time`,
  `d3-time-format` and `internmap`.
- `dotenv` — `.env` file loading.
- `ethers` — EVM math, address checksumming, transaction signing.
- `jsbi` — BigInt shim the Uniswap SDK requires for exact arithmetic.
- `modern-tar` — writes and reads a tar in memory, for the settings and
  caches transfer tool. It has no dependencies and no install script. The
  compression is the program `xz`, which the operator installs
  ([The Tarball](util/settings-and-caches-transfer/engineering.md#the-tarball)).
- `navigo` — client-side router for deep-link URLs.
- `numbro` — number formatting for the dashboard's USD figures.
- `telegram-escape` — escaping for Telegram's MarkdownV2 messages.
- `validator` — the rpc url check (`validator.isURL`).

**Development and CI (`"devDependencies"`)** — tooling only, not
shipped to users at runtime:

- `eslint` (v10), `@eslint/js`, `globals`, `eslint-config-prettier`,
  `eslint-plugin-security`, `eslint-plugin-no-secrets` — ESLint flat
  config in [`eslint.config.js`](../eslint.config.js).
- `stylelint` + `stylelint-config-standard` — CSS linter.
- `html-validate` — HTML linter for `src/client/web/*.html`.
- `markdownlint-cli2` — Markdown linter.
- `prettier` — formatter (integrated via `eslint-config-prettier`).
- `secretlint` + `@secretlint/secretlint-rule-preset-recommend` —
  secret-leakage scanner.
- `husky` — pre-commit hook runner; the hook runs `npm run lint`.
- `knip` — dead-code / unused-export detector.
- `esbuild` — browser bundler.
- `@scalar/api-reference` — Scalar OpenAPI renderer, which a full build
  copies into the API reference (`npm run api-doc` shows it).
- `cli-table3` + `pdfmake` — check-report terminal tables and PDF
  generation.
- `@fontsource/space-mono` + `@fontsource/urbanist` — additional
  self-hosted UI fonts (dev-dep so they're copied at install time
  via `postinstall`).
- `eslint-plugin-n` — fails lint on an `import` or `require` path that
  does not resolve.
- `@xmldom/xmldom` — XML parsing for `scripts/lint-svg.js`.
- `github-actionlint` — linter for `.github/workflows/*.yml`.
- `jsdom` + `global-jsdom` — a DOM for the dashboard modules' tests.
- `madge` — dependency-cycle finder, and the walk that finds a module
  under `src/` no part of the app loads
  (`scripts/check-unused-src-modules.js`).
- `yaml` — parses `.github/pages-site.yml` for the Pages builder.

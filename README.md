# LP Ranger - Ride the Wild West of Your LP Ranges

![LP Ranger banner: the name in Western-style lettering around a purple star, with "Auto-Rebalancer w/ P&L" beneath.](./assets/lp-ranger-readme-banner.png "LP Ranger Banner")

![In this atmospheric Tonalist Old West scene inspired by the famous American actor John Wayne's movie, "Red River", the hard-driving trail boss, showcasing traditional American grit and determination, races to halt a stampede and pull the vast herd back into a tight, controllable formation. Soft haze, muted tones, and determined motion dominate as riders work the flanks. The cattle and cowboys’ clothing glow in subdued PulseChain blues, purples, and magentas. The moment mirrors what LP Ranger does for concentrated liquidity: constantly watching the range, detecting when capital drifts outside the optimal price band, and automatically rebalancing it back into tight position so fees keep earning. Just as the boss rides the wild trail to protect and concentrate the herd, LP Ranger - self-hosted, self-custodial, free, and open-source from GitHub User nottoseethesun - rides the volatile ranges of PulseChain pools as an Auto-Rebalancer with In-Depth P&L Stats, focused on the Freedom to Transact and keeping liquidity where it earns.](./assets/lp-ranger-app_social-preview-for-github-project-config_2_large.jpg)

_In this atmospheric Tonalist Old West scene inspired by the famous American actor John Wayne's movie, "Red River", the hard-driving trail boss, showcasing traditional American grit and determination, races to halt a stampede and pull the vast herd back into a tight, controllable formation. Soft haze, muted tones, and determined motion dominate as riders work the flanks. The cattle and cowboys’ clothing glow in subdued PulseChain blues, purples, and magentas. The moment mirrors what LP Ranger does for concentrated liquidity: constantly watching the range, detecting when capital drifts outside the optimal price band, and automatically rebalancing it back into tight position so fees keep earning. Just as the boss rides the wild trail to protect and concentrate the herd, LP Ranger - self-hosted, self-custodial, free, and open-source from GitHub User nottoseethesun - rides the volatile ranges of PulseChain pools as an Auto-Rebalancer with In-Depth P&L Stats, focused on the Freedom to Transact and keeping liquidity where it earns._

[![Lint (JS+CSS+MD)](https://img.shields.io/github/actions/workflow/status/nottoseethesun/lp-ranger/ci.yml?branch=main&label=lint)](https://github.com/nottoseethesun/lp-ranger/actions/workflows/ci.yml)
[![Tests (Node 24/26)](https://img.shields.io/github/actions/workflow/status/nottoseethesun/lp-ranger/ci.yml?branch=main&label=tests)](https://github.com/nottoseethesun/lp-ranger/actions/workflows/ci.yml)
[![Security Audit](https://img.shields.io/github/actions/workflow/status/nottoseethesun/lp-ranger/security-audit.yml?branch=main&label=security)](https://github.com/nottoseethesun/lp-ranger/actions/workflows/security-audit.yml)

## Overview

LP Ranger keeps your coins concentrated around the current price point in on-blockchain liquidity pools, maximizing your earnings from fees, and shows you your key performance indicators such as Impermanent Loss/Gain and Profit.

LP Ranger is an on-chain, self-hosted, auto-rebalancing concentrated liquidity manager for crypto, dedicated to simplicity, for [9mm Pro](https://app.9mm.pro/)
(Uniswap v3 fork) on [PulseChain](https://pulsechain.com) (Ethereum w/o the Bug-eating). Manages multiple LP positions simultaneously across different pools from a single wallet, with complete P&L stats extending back up to five years per pool. Provides a unified global view of all your positions' performance in a sortable table.

With LP Ranger, you hold your own coins on your own wallet, at a wallet address on the blockchain: It is a completely self-custodial solution. You also run the software code (that makes up the LP Ranger application) yourself on your own machine: It is a completely self-hosted solution. Only basic computer skills, including just the very basic Terminal skills, are needed. The code is completely open-source and as such is free for you to completely inspect, use and modify ([License](#license)).

Looks back up to five years on your wallet to show you how you're doing with each liquidity pool.

_**With LP Ranger, you know where you're at.**_

_**Ride Your LP Ranges with the Trusty LP Ranger!**_

**V3 positions only** — V2 and V4 positions are not supported.

## Table of Contents

- [Overview](#overview)
- [Disclaimer](#disclaimer)
- [Screenshot](#screenshot)
- [Prerequisites](#prerequisites)
- [Install](#install)
- [Optional: Verify Download](#optional-verify-download)
- [Update](#update)
- [Uninstall](#uninstall)
- [Usage](#usage)
  - [User Manual](#user-manual)
- [Configure](#configure)
- [Lint & Test](#lint--test)
- [Private Key Security](#private-key-security)
- [Develop](#develop)
  - [See Your Edits as You Work](#see-your-edits-as-you-work)
  - [Claude Code Memory Setup](#claude-code-memory-setup)
  - [Architecture and Engineering References](#architecture-and-engineering-references)
- [License](#license)
- [Road Map](#road-map)
- [Donations](#donations)
- [Contributing](#contributing)

---

## Disclaimer

This software is provided "as is", without warranty of any kind. It has not
been formally audited and may contain bugs or vulnerabilities. Transactions
executed by LP Ranger are irreversible. Do not use this software with funds
you cannot afford to lose.

A full Disclosure &mdash; covering risk, venue relationships, conflicts of
interest, fees, MEV exposure, cybersecurity, and regulatory context &mdash;
is presented to the user on every app launch and is available at any time
via Settings &rarr; Disclosure. The rendered Disclosure is published at
[nottoseethesun.github.io/lp-ranger/disclosure.html](https://nottoseethesun.github.io/lp-ranger/disclosure.html);
its HTML source is maintained at `src/client/web/disclosure.html` in this repository.

---

## Screenshot

Here you can see LP Ranger really doing its job! The user has rebalanced too many times. That's because the user is the dev, and there isn't a complete toolchain on testnet, so he's doing the Only Way to Fly, "Testing in Production". But you can see the impact of that on Impermanent Loss/Gain.

![Dashboard Overview](docs/images/dashboard-screenshot-general-1.png)

For a full tour &mdash; configuration, P&L history, throttling, manual rebalance,
position browser, settings, lifetime net stats, Telegram options, in-app help,
and the responsive layout &mdash; see the
[**Screenshot Gallery**](https://nottoseethesun.github.io/lp-ranger/screenshot-gallery.html).

---

## Prerequisites

- Skills: Only very basic Terminal (a.k.a. "shell") skills, learnable in a few minutes.
- Machine: Any common computer; specifically, a 64-bit Intel, Apple, or ARM machine.
  - Known working light-weight computer: Raspberry Pi 5 (recommended configuration: with Heat Sink and Fan, 16GB RAM, and Ethernet cable Internet connection instead of Wi-Fi).
    - If using a lightweight machine such as a Raspberry Pi 5, avoid all unnecessary software, including any unnecessary browser extensions. You can install browser extensions if you need them, but simply disable them in the Web browser so that they don't soak up memory and CPU when you don't need to use them.
  - Machine must be kept secure: Up-to-date with updates, free of malware, and physically secure.
- Node.js 24+
  - For Linux (including for arm64 versions of Raspberry Pi), Mac, install:
    1. <https://brew.sh/>
    2. <https://formulae.brew.sh/formula/node#default>
  - If you can't find a Linux or Mac machine to use, then for Windows, install:
    1. <https://chocolatey.org/install>
    2. <https://community.chocolatey.org/packages/nodejs-lts>
- Web browser
- On the crypto wallet that you will be using with LP Ranger, there must be not more than one open liquidity position per liquidity pool. Starting with no liquidity positions is fine too. For more detail, see [this entry in the FAQ](https://nottoseethesun.github.io/lp-ranger/help-and-user-manual.html#one-position-per-pool).

---

## Install

> **Already running LP Ranger?** Skip this section and follow the [Update](#update) section instead &mdash; the update workflow preserves your wallet, managed positions, and any custom overrides while replacing only the shipped code and shipped defaults.

First meet the [Prerequisites](#prerequisites), above.

### Production

This is the install step for anyone who isn't doing dev work on LP Ranger. That's probably you. :)

First, download **both** assets of the latest official release from
[GitHub Releases](../../releases): the `.tar.gz` file, and its
`.tar.gz.sha256` companion.

_Strongly recommended:_ [verify the download](#optional-verify-download) against
that checksum before extracting. It takes seconds, and it is what tells you the
tarball arrived intact and unaltered before you run software that holds the keys
to your funds.

Second, on the commandline in your Terminal, do:

```bash
tar xvzf lp-ranger-*.tar.gz     # Recommended: Instead of the star, use the full version number
cd lp-ranger-[current-version-number]
npm ci                           # install exact pinned dependencies
# Security warnings are detailed here: https://github.com/nottoseethesun/lp-ranger/blob/main/docs/security.md#npm-audit
# The next step is optional, and not for standard set-ups.
#    Only use it if you have a specific custom set-up in mind.
#    Uncomment the line below for a custom set-up.
# cp .env.example .env             # edit with your values
npm start                        # dashboard + bot at http://localhost:5555
```

> Note: Production releases include `package-lock.json`, which names the exact
> version of every dependency. Always use `npm ci` (not `npm install`) to ensure
> you get the exact tested versions with no version drift.

Third, prepare your crypto wallet information per the instructions in the [Usage](#usage) section here.

Fourth, visit <http://localhost:5555> in your web browser, accept the disclosure, and
import or create your wallet. LP Ranger then lists the liquidity positions your wallet
holds, which takes a few minutes.

The first position you select will commence a synchronization process with the
blockchain. Allow about an hour for a position to sync, depending on how long ago the
liquidity pool was created and how many times the position has rebalanced.

Once the position you are currently on is sync'd, choose a position you want to be
automatically rebalanced (and optionally, auto-compounded), and click the "Manage" button
on it (top left). Clicking the "Manage" button brings a position under management for
active automatic rebalancing and compounding.

For this first session, plan for a one-and-done wait that is much shorter on every run
afterwards. Allow roughly an hour per position: a single position is usually ready inside
that, and 10 positions across 10 different liquidity pools, some of them years old, take
the better part of a day. You may just let it run and
come back later to check whether the "Syncing" badge at top right of the app has turned
green and says "Synced". That's when the app is ready to use.

### Development

```bash
git clone <repo-url>
cd lp-ranger
npm install --global npm@12      # npm 12, the npm LP Ranger is built with, once
npm install                      # allows version ranges for dev flexibility
cp .env.example .env             # edit with your values
npm run build-and-start          # builds, then starts the server
```

While it runs, an edit to the front end shows when you reload the browser tab: see [Develop](#develop).

---

## Optional: Verify Download

Catches a corrupt download or a tampered tarball before you trust the code on your machine.

After downloading both the `.tar.gz` and its `.sha256` sidecar into the same directory, run **one** of the following from that directory. Replace `[version]` with the actual release tag.

**Linux / macOS:**

```bash
sha256sum -c lp-ranger-[version].tar.gz.sha256
```

You should see `lp-ranger-[version].tar.gz: OK`. Any other output (especially `FAILED`) means do not proceed &mdash; delete both files and re-download.

**Windows (PowerShell):**

```powershell
$expected = (Get-Content lp-ranger-[version].tar.gz.sha256).Split(' ')[0]
$actual = (Get-FileHash lp-ranger-[version].tar.gz -Algorithm SHA256).Hash.ToLower()
if ($expected -eq $actual) { "OK" } else { "FAILED" }
```

You should see `OK`. If it prints `FAILED`, do not proceed &mdash; delete both files and re-download.

---

## Update

If you're installing LP Ranger for the very first time, follow the [Install](#install) section instead &mdash; this section is for upgrading an existing install to a newer release.

**Step One** &mdash; Check for an update. If you have the LP Ranger app currently running, from the Settings gear icon at top right, click the last item in the dropdown menu, "Check for Updates & About". Give it a couple seconds and check the updated text in the middle of the dialog that pops up on the app. If there's no update, you're done for now.

If the app is not running, open [GitHub Releases](../../releases) and compare the tag on the latest release against the version in your install directory's name &mdash; `lp-ranger-[current-version-number]`. If they match, you're done for now.

**Step Two** &mdash; Download the new release tarball into the directory that _holds_ your current install &mdash; the one containing the `lp-ranger-[current-version-number]/` directory, not inside it. Steps Three and Four run from there too.

If the app is running and the dialog showed an update, click its **Get the update** link to open the release page and download **both** of these into that directory: the file ending in `.tar.gz` (the large one &mdash; **not** "Source code"), and its `.tar.gz.sha256` companion. You need the second one for Step Three.

Otherwise fetch both from that same directory. Replace `[new-version]` with the release tag from [GitHub Releases](../../releases):

```bash
# run from the directory that holds lp-ranger-[current-version-number]/
curl -LO https://github.com/nottoseethesun/lp-ranger/releases/download/[new-version]/lp-ranger-[new-version].tar.gz
curl -LO https://github.com/nottoseethesun/lp-ranger/releases/download/[new-version]/lp-ranger-[new-version].tar.gz.sha256
```

**Step Three** &mdash; Verify the download against the checksum. Strongly recommended: it takes seconds, and it is what tells you the tarball arrived intact and unaltered before you run software that holds the keys to your funds. See [Verify Download](#optional-verify-download) for the commands (Linux/macOS and Windows PowerShell).

**Step Four** &mdash; Extract the new tarball with the same plain `tar xvzf` you used at install time, from that same directory. It creates a fresh `lp-ranger-[new-version]/` directory next to your existing install; nothing in the existing install is touched yet:

```bash
tar xvzf lp-ranger-[new-version].tar.gz
rm lp-ranger-[new-version].tar.gz lp-ranger-[new-version].tar.gz.sha256
```

**Step Five** &mdash; Stop the running bot, from another terminal:

```bash
cd lp-ranger-[current-version-number]
npm run gentle-stop
```

`npm run gentle-stop`, the recommended way to stop LP Ranger, asks the server to stop once nothing is under way: it starts nothing new, and exits once each rebalance, compound and blockchain scan under way has finished. Ctrl+C or `npm stop` stops it at once, even mid-rebalance or mid-compound.

If you run the headless bot (`npm run bot`) rather than the server, `npm run gentle-stop` cannot reach it, since it serves no web page to ask. Send it the signal it takes for the same stop, from the old install's directory:

```bash
kill -USR2 "$(cat tmp/lp-ranger-bot.pid)"
```

It starts nothing new, and exits once each rebalance, compound and blockchain scan under way has finished; its own log says it is stopping. Ctrl+C in its terminal stops it at once. See [Stopping a Running Install](docs/npm-project-commands.md#stopping-a-running-install).

**Step Six** &mdash; Carry your personal state forward from the old install into the new one. The script never overwrites anything the release ships, and never modifies the old install:

```bash
cd ../lp-ranger-[new-version]
node ./util/update/migrate-app-state.js
node ./util/migration
```

The first command copies `.env`, `app-config`, `app-data` and `tmp`, and prints what it copied. The second brings those files up to date with the new release, for example by moving a file to where the release keeps it, or by taking out a setting the release does not read, and prints each change.

**Step Seven** &mdash; Install dependencies for the new release, from that same new install directory:

```bash
npm ci
```

**Step Eight** &mdash; Start the bot. If you are updating from LP Ranger version 0.9.12 or earlier, do the first item of Step Ten before this: LP Ranger does not start until you do.

```bash
npm start
```

The dashboard remains at <http://localhost:5555>. Note that re-syncing takes roughly **an hour per position**, a little more for one with a long rebalance history behind it. As shipped, historical prices are asked first of a free, heavily rate-limited source. A CoinGecko API key, or a Moralis API key (free tier is enough) with Moralis asked first, keeps that time down: add keys and choose the order in the dashboard, under Settings → Price Services. You can just go away and come back later to check if the "Syncing" badge at top right of the app has turned green and says, "Synced". That's when the app is ready to use.

**Step Nine** &mdash; Once you've verified the new install is working correctly, remove the old version's directory to reclaim disk space.

**First, write down the version number in that directory's name** &mdash; the `[current-version-number]` part. Step Ten needs to know which version you updated _from_, and once the directory is deleted there is nowhere left to look it up.

```bash
cd ..
rm -rf lp-ranger-[current-version-number]
```

**Step Ten** &mdash; Post-update tasks. A few releases need a one-time action once you are running the new version. Compare the version you noted in Step Nine against the list below. If your old version is newer than everything listed here, you are done.

- **Updating from LP Ranger version 0.9.12 or earlier** &mdash; **required, before the first start in Step Eight:** clear the blockchain scan caches. This release works each position's figures out from files of its own, built from the blockchain, and keeps fewer records for each position. LP Ranger refuses to start while a record it does not keep is still in place, and names the record. Step Six carries the caches and the records forward, and nothing replaces them on its own.

  From your new install directory:

  ```bash
  npm run clear-blockchain-scan-cache
  npm start
  ```

  If you started LP Ranger first and it refused, run the same two commands. This item also covers the items below for 0.9.10 and 0.9.2.1, since the clearing replaces every cache they deal with: an install that old needs neither their Reload Current Position nor a second clearing. Your wallet, settings, managed positions and rebalance log are untouched. The first start then reads each position's history again, as a fresh install does, and reads the wallet's coin moves back to when the oldest managed position was opened, once, which takes minutes. Until both reads finish, the Sync badges read "Syncing", and LP Ranger makes no rebalance or compound on a position while its scan runs.

- **Updating from LP Ranger version 0.9.10 or earlier** &mdash; if Step Six's `node ./util/migration` asked you to click **Reload Current Position** on a position, do that once the bot is running. It asks this for a pool whose deposit list it could not take out, because no saved rebalance history names the position.

  Expect the first start to take a few extra minutes per position, while the "Syncing" badge shows. LP Ranger works out again, from the blockchain, each deposit list the migration took out, and the fees of each compound on a position's current NFT whose record names none.

- **Updating from LP Ranger version 0.9.2.1 or earlier** &mdash; clear the blockchain scan caches, so every figure is worked out again from the blockchain: Step Six carries the caches forward, and nothing replaces a cached figure on its own.

  Stop the bot first &mdash; the command refuses to run while a server is up &mdash; then, from your new install directory:

  ```bash
  npm run gentle-stop
  npm run clear-blockchain-scan-cache
  npm start
  ```

  Your wallet, settings, managed positions and rebalance log are untouched; only what a scan of the blockchain works out again goes: the scan caches, and the figures each position's records keep from a scan. Everything is then re-read from the blockchain, so expect the same re-sync wait as a fresh install &mdash; about an hour per position, less with a CoinGecko API key saved, or with a Moralis API key saved and Moralis asked first (Settings → Price Services). A clean install instead of an update achieves the same thing and needs none of this.

### Details

This sub-section is optional background on the update process above &mdash; you do not need any of it to complete an update.

The release tarball includes only the shipped code and the shipped defaults (under `app-config/app-defaults-for-user-configurable/`). It explicitly excludes every file that holds your personal state &mdash; `.env` plus everything under `app-config/user-configurable/` and `app-data/` &mdash; so those files are never in the tarball. The upgrade workflow uses a plain `tar xvzf` to extract the new release into its own versioned directory next to the old one, then carries your personal state forward with a no-clobber copy.

> For background on the layered shipped-defaults / per-install user-overrides design &mdash; what goes in `app-config/user-configurable/`, how the merge works, and the rules for where new config files belong &mdash; see [The app-config Directory](docs/engineering.md#the-app-config-directory) in the engineering reference.

What Step Six carries forward, and all it carries forward:

- `.env`
- `app-config/user-configurable/*` (your wallet, bot config, encrypted API keys, and any operator overrides; the new install ships only a tracked `README.md` there)
- `app-data/*` (your rebalance log, and the blockchain scan caches in `app-data/scan-cache/`; the new install ships only a tracked `README.md` there)
- `tmp/*` (`node ./util/migration` moves any scan cache found there into `app-data/scan-cache/`)

What it does NOT touch in the new install: the shipped code (`src/`, `scripts/`, `docs/`, etc.) and the shipped defaults under `app-config/app-defaults-for-user-configurable/`. It also skips `node_modules`, which Step Seven installs fresh from the new release's `package-lock.json`.

Because Step Six carried those files across, the new install starts where the old one left off: the wallet unlocks from the encrypted `wallet.json`, managed positions resume polling, and operator overrides still apply.

The new install checks every setting before it starts, the ones carried across included, and refuses to start while any is wrong, naming each one: a value of the wrong kind or outside its range, or a setting it does not read. To see that list without starting, run `node util/diagnostic/validate-config-values-with-any-user-overrides.js` from the new install's folder.

Step Six's `migrate-app-state` supports `--dry-run`, which reports what it would copy without writing anything. Run it with `--help` for the rest, including `--from` for when more than one old install sits alongside the new one.

---

## Uninstall

**Step One** — Open the LP Ranger dashboard in your web browser as usual
(e.g. `http://localhost:5555`).

**Step Two** — Stop the server:

```bash
cd lp-ranger-[current-version-number]
npm run gentle-stop
# Waits until no rebalance, compound or blockchain scan is under way, then stops the server.
# Ctrl+C or npm stop stops it at once, even mid-rebalance or mid-compound.
```

**Step Three** — Clear browser data:

&emsp;Click the **Settings** gear icon at top right in the LP Ranger app and click **"Clear Local Storage & Cookies"**.

**Step Four** — Remove the directory:

```bash
cd ..
rm -rf lp-ranger*
```

---

## Usage

1. Make sure that you've installed the app by following the instructions under [Install](#install).
2. Pick a wallet address that you own (it can be a new address that LP Ranger will generate for you later, if you want it to) and that you will use exclusively for LP Ranger activity (manual interactions with the dApps of supported DEX Pools, such as the 9mm Liquidity Manager, are okay as well).
   - This kind of wallet segregation is a security best-practice. Separately but as well, this will ensure that LP Ranger's Lifetime Net Profit and Lifetime Impermanent Loss/Gain (IL/G) numbers are correct.
3. Ensure that you either plan to use a brand new wallet address that LP Ranger will create for you if you so choose, or that you have either the Seed Phrase or Private Key of an existing wallet address if you plan to use an existing one.
4. On the wallet address that you will be using for LP Ranger, if you don't have any 9mm V3 Liquidity Positions on that wallet address, then create one or more at <https://app.9mm.pro/add>, making sure to use V3.
   - Next: If you used LP Manager to create your wallet, click on "Scan Wallet" on the LP Ranger App, in the LP Browser dialog. To reach the "Scan Wallet" button, first click the "Open Positions" button on the app, whose label starts with a count, such as "0 Open Positions" (in the three-column view, it's near top middle, and otherwise, it's on the left). Next, click the "Scan Wallet" button at top right of the dialog that pops up (that's the LP Position Browser, aka "LP Browser"). The scan process make take some time.
5. Visit <http://localhost:5555> in your web browser.
6. Now, continue on by proceeding with Step #2 under the "Getting Started & How to Use" section of the "LP Ranger User Manual" (open it with the "User Manual" button at top right in the app).

> **Note:** Selecting a position starts LP Ranger synchronizing it with the
> blockchain, which takes about an hour depending on how long ago the liquidity pool
> was created. The "Manage" button stays disabled until that position has synced.
>
> **Stopping LP Ranger:** run `npm run gentle-stop` from another terminal in the app directory. It asks the server to stop once nothing is under way, and prints what the server is still finishing. From that moment the server starts nothing new, and it exits once each rebalance, compound and blockchain scan under way has finished. Ctrl+C in the server's terminal, or `npm stop`, is a force-stop: the server exits within three seconds, cutting off any rebalance or compound under way, which can leave a position's coins in the wallet. (`npm stop` sends SIGTERM to the PID in `tmp/lp-ranger.pid`.) Every way stops all managed positions, closes the server and removes its PID file, and none takes a position off the list LP Ranger brings back under management at its next start.

### User Manual

**[View the full User Manual](https://nottoseethesun.github.io/lp-ranger/help-and-user-manual.html)**

---

## Configure

No special configuration is needed beyond what the app's user interface already guides you through. Read on only if you want to override one of the shipped operator-tunable defaults for your install.

Shipped defaults live under [`app-config/app-defaults-for-user-configurable/`](app-config/app-defaults-for-user-configurable/) (do not edit; tarball upgrades overwrite). To override, copy the file into [`app-config/user-configurable/`](app-config/user-configurable/) and edit your copy there. The app deep-merges your overrides on top of the shipped defaults, with your values winning. Two of the shipped files are never read from `user-configurable/`, and a copy of either stops startup: `setting-bounds.json`, the range each setting must fall in, and `ui-defaults_non-layout_for-server-down-scenario.json`, built into the page. Files under `user-configurable/` are gitignored and survive upgrades. Every value is checked at startup ([Checking the Settings](docs/configuration.md#checking-the-settings)).

For the full layout and rules for where new config files belong, see [The app-config Directory](docs/engineering.md#the-app-config-directory) in the engineering reference.

---

## Lint & Test

Important: while its tests run, `npm run check` moves the files in `app-config/user-configurable/` and `app-data/` (your wallet, settings, records and caches) into a folder in the system's temp directory, whose path it prints first, and puts them back when the tests end. Ctrl+C is safe; a harder stop, such as `kill -9`, leaves your files only in that folder, and you need to copy them back from there before you start LP Ranger ([details](docs/npm-project-commands.md#before-running-any-lint-or-test-command)).

```bash
npm run lint                 # ESLint — 0 errors, 0 warnings
npm test                     # Node.js built-in test runner
npm run check                # lint + test (matches CI)
```

---

## Private Key Security

The bot supports **encrypted at-rest key storage** as an alternative to placing
a raw private key in `.env`. Keys are encrypted with AES-256-GCM using a
password-derived key (PBKDF2-SHA-512, 600 000 iterations) and stored as a JSON
file on disk. The raw key is never written to disk unencrypted.

To use this, import your wallet in the dashboard, or from a terminal with
`node scripts/import-wallet.js`, and leave `PRIVATE_KEY` unset. LP Ranger keeps
the wallet in `app-config/user-configurable/wallet.json`. For best security,
leave `WALLET_PASSWORD` unset too: the dashboard then asks for the password in
your browser at each start, and `node src/server.js --unlock-at-terminal`
and the headless bot (`npm run bot`) ask in the terminal, so the password is never
saved to disk.

**WARNING:** If you lose your password, the encrypted key file **cannot** be
recovered. There is no password reset. You will need to re-enter your private
key or seed phrase to create a new encrypted file. Always keep a secure backup
of your private key or seed phrase independently.

See `src/lib/key-store.js` for details and `.env.example` for the template.

---

## Develop

### See Your Edits as You Work

One command does it for the front end:

```bash
npm run build-and-start      # builds, starts the server, and builds the front end again as you edit it
```

Save an edit, wait a second or two, and reload the browser tab. This works
for every part of the front end: the dashboard, the User Manual and the
other pages, with their scripts, stylesheets, images, icons and texts.

If an edit does not build, the terminal says why, and the page keeps loading
the last build that worked.

Two kinds of edit need more than a reload:

- **The server, the bot, or a setting they read.** Stop the server with
  `npm run gentle-stop` from another terminal, then run the command again. To
  have the server restart by itself as you edit its code, run `npm run dev`
  instead. That one builds only as it starts, so for the front end keep
  `npm run build:watch` running beside it, in a terminal of its own.
- **The API reference**, made from `docs/openapi.json`. Every full build
  writes it again: `npm run build`, or the start of `npm run build-and-start`.
  `npm run api-doc` builds it too, then shows it at <http://localhost:5556>.

### Claude Code Memory Setup

**Do this first on any new machine.** This repository carries its own Claude
Code memory — accumulated decisions, coding preferences, and open items — in
[`docs/claude/memory/`](docs/claude/memory/). It is **not** picked up
automatically, because Claude Code stores memory per-machine by default. Each
checkout has to be pointed at it once.

Add `autoMemoryDirectory` to `.claude/settings.local.json`, using the absolute
path to your checkout:

```json
{
  "autoMemoryDirectory": "/absolute/path/to/lp-ranger/docs/claude/memory"
}
```

That file is gitignored, so the setting stays machine-local. It **cannot** go
in the tracked `.claude/settings.json` — Claude Code ignores
`autoMemoryDirectory` from checked-in project settings by design.

Without this setting, Claude Code still works. It simply starts with an empty
memory in its default location
(`~/.claude/projects/<sanitized-path>/memory/`), and none of this project's
accumulated context is loaded.

Machine-local memories — infrastructure and remote-access details, wallet and
contract addresses, live position and P&L figures — live in
`docs/claude/memory/private/`. That directory is tracked but its contents are
gitignored, so they do not travel with a clone; a fresh machine starts without
them by design. Full layout and the rules for what may be published are in
[`docs/claude/memory/README.md`](docs/claude/memory/README.md).

### Architecture and Engineering References

For an overview of LP Ranger's architecture — how the bot and dashboard
interact, the rebalance pipeline, P&L tracking, and security model — see
**[`docs/architecture.md`](docs/architecture.md)**.

**For configuration** — every environment variable, where each setting lives
on disk, how the layered defaults resolve, and which settings are deliberately
not editable — see **[`docs/configuration.md`](docs/configuration.md)**.

**For security** — what is at stake, every control in effect, and the lint
and test gates enforcing each one — see
**[`docs/security.md`](docs/security.md)**.

**For engineering details** — development tools, the check-report pipeline,
and the rest of the internals — see
**[`docs/engineering.md`](docs/engineering.md)**. That is the authoritative
engineering reference for this project.

**For every `npm` command** — what it does, which flags it takes, and a
line you can copy — see
**[`docs/npm-project-commands.md`](docs/npm-project-commands.md)**. The
server, the headless bot, `npm run build-and-start`, `npm run clean`,
`npm stop`, `npm run clear-blockchain-scan-cache`, `npm run reset-wallet`,
`npm run delete-all-caches-and-logs`, `npm run export-blockchain-scan-cache`,
`npm run import-blockchain-scan-cache`, `npm run export-settings-and-caches`
and `npm run import-settings-and-caches` also answer `--help`, for
example `npm run build-and-start -- --help`.

**For bookkeeping** — a csv of every transaction behind your positions,
with the coins each moved and the gas it paid, valued in USD — see the
bookkeeping tools'
**[User Manual](docs/util/bookkeeping-for-coins-in-transactions/user-manual.md)**.
Their commands are in
[`commands.md`](docs/util/bookkeeping-for-coins-in-transactions/commands.md),
and how they work in
[`engineering.md`](docs/util/bookkeeping-for-coins-in-transactions/engineering.md).

**For another computer** — to carry everything LP Ranger keeps for you to
another installation, in the place of what that one has: your wallet, your
settings, your managed positions, your records and all it has read from
the blockchain — see the settings and caches transfer tool's
**[User Manual](docs/util/settings-and-caches-transfer/user-manual.md)**.
Its commands are in
[`commands.md`](docs/util/settings-and-caches-transfer/commands.md), and
how it works in
[`engineering.md`](docs/util/settings-and-caches-transfer/engineering.md).

**For a second installation** — to carry only what LP Ranger has read from
the blockchain and the price services to another installation of the same
version, so it need not read it all again — see the blockchain scan cache
transfer tool's
**[User Manual](docs/util/blockchain-scan-cache-transfer/user-manual.md)**.
Its commands are in
[`commands.md`](docs/util/blockchain-scan-cache-transfer/commands.md),
and how it works in
[`engineering.md`](docs/util/blockchain-scan-cache-transfer/engineering.md).

**For the Screenshot Gallery** — a tool takes the gallery's pictures,
and the picture in this README, anew:
`npm run create-gallery-screenshots` photographs a copy of LP Ranger
that runs on your own settings and can send no transaction. See
[Taking the Pictures](docs/util/gallery-screenshots/user-manual.md#taking-the-pictures)
in the gallery tool's
**[User Manual](docs/util/gallery-screenshots/user-manual.md)**. Its
commands are in
[`commands.md`](docs/util/gallery-screenshots/commands.md), and how it
works in
[`engineering.md`](docs/util/gallery-screenshots/engineering.md). The
gallery's files, their names and `npm run show-gallery`, which shows the
page as it will be published, are in
[Previewing the Screenshot Gallery](docs/engineering.md#previewing-the-screenshot-gallery).

---

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) for the
full text.

---

## Road Map

Have no expectation that these items will be done. They are presented for the purpose of future focus.

### Clean-ups

These are **internal code clean-ups**, not bugs. Nothing here changes what the app does — each item is structure the code would be better without: a duplicated routine, a tangle of imports, a name that carries two meanings. The app works correctly today, none of them block normal use, and funds are never at risk from any item on this list.

| Item                                                                                                                                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Split the Overloaded Rebalance-Paused Flag](docs/roadmap/clean-ups/project_split_rebalance_paused_flag.md)                         | One flag, `rebalancePaused`, marks a rebalance the bot will not try again by itself, and four cases set it: a swap refused for its price impact, a mid-rebalance recovery that failed four times, a failed re-open, and a rebalance the price outran. The dashboard shows all four alike. Behaviour is correct; the shared name makes accurate wording hard. Splitting it touches ~15 files and one `/api/status` field, so it wants its own PR.                                                                                                                                                                                                                                          |
| [Stop Hanging Properties on Arrays](docs/roadmap/clean-ups/project_no_properties_on_arrays.md)                                      | The event scanner attaches `firstMintBlockNumber` and `firstMintTimestamp` directly to the events array. Copying an array copies its entries, not properties stuck beside them, so `push(...)`, `slice` and `map` all drop them silently &mdash; which made a scan-speed fix a no-op on the bot's code path while working on the dashboard's. Patched at the one copy site and pinned by a test; the pattern remains. Return an object instead, and add a custom ESLint rule rejecting property assignment onto an array.                                                                                                                                                                 |
| [Dashboard Cycle Cleanup](docs/roadmap/clean-ups/project_dashboard_cycle_cleanup.md)                                                | Untangle the 34 circular imports in `src/client/web/js/dashboard-*.js` (surfaced by `npm run show-dependency-cycles`), then wire `madge --circular` into `npm run check` to block future cycles. Not a major issue — the esbuild bundle dedupes any duplication at build time and nothing breaks at runtime; this is a structural cleanup that would allow a cycle gate to be installed in CI.                                                                                                                                                                                                                                                                                            |
| [Remove Orphaned HTML Element IDs](docs/roadmap/clean-ups/project_orphan_html_ids.md)                                               | About 20 element IDs in the dashboard markup are referenced by no JavaScript or CSS &mdash; leftovers from removed features. Inert, but they mislead anyone reading the HTML. Best cleaned opportunistically, one cluster at a time, when a task already lands nearby; an automated lint was rejected as too false-positive-prone.                                                                                                                                                                                                                                                                                                                                                        |
| [Letter-First CSS Class Prefix](docs/roadmap/clean-ups/project_css_prefix_rename.md)                                                | Every CSS class starts with a digit (`9mm-pos-mgr-`), so every selector carries a character escape. A formatter once wrapped a line right after one, silently changing what the rule matched while every gate stayed green. Two guards now catch that; a letter-first prefix would remove the class of problem instead. Wide, mechanical sweep.                                                                                                                                                                                                                                                                                                                                           |
| [`startBotLoop` Lifecycle Test Scaffolding](docs/roadmap/clean-ups/project_bot_loop_test_scaffolding.md)                            | Build a test fixture for `startBotLoop`'s poll/stop lifecycle so behaviours that need a poll held mid-flight — the `stop()` race, for one — can be covered. Today only the extracted helpers (`pollCycle`, `resolvePrivateKey`, etc.) are covered.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [ESM Migration](docs/roadmap/clean-ups/project_esm_migration.md)                                                                    | Migrate the codebase from CommonJS `require` / `module.exports` to ESM `import` / `export`. Dedicated branch, big-bang change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [Clear Out Older Rule Violations](docs/roadmap/clean-ups/project_older_rule_violations.md)                                          | Code breaks three rules, most of it written before the rule it breaks. Test files swap globals without the `TEST-ONLY global swap:` label (68 of the 118 that swap one), some where a seam such as `log._setSinkForTests` exists. Eight runtime modules, `config.js` and `price-fetcher.js` among them, re-export names they import. Hundreds of checks test an element or an object for truthiness, as in `if (el)`, where the rule asks for an explicit check.                                                                                                                                                                                                                          |

### Nice to Have's

These are **polish and refinement ideas**, not bugs. The app works correctly today; each item below describes a small UX or developer-experience improvement that has been considered but deliberately deferred. None of them block normal use, and funds are never at risk from any item on this list.

| Item                                                                                                                                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Show Swap Route Even If Only Blockchain Data Available](docs/roadmap/nice-to-haves/project_route_via_chain_scan_gap.md)            | Chain-scanned rebalance events have no swap-source field, so "Routed Via" shows em-dash on fresh installs; recover from on-chain receipts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [Corrective-Swap Oscillation Guard](docs/roadmap/nice-to-haves/project_corrective_swap_oscillation.md)                              | Corrective-swap loop can overshoot then exhaust its round limit (`correctiveSwapMaxRounds`) on volatile paths, leaving small residuals above the dust threshold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [Mint Speed-Up Recompute](docs/roadmap/nice-to-haves/project_mint_speedup_recompute.md)                                             | On a stuck mint speedup, recompute amounts/min from a fresh pool snapshot so a delayed mint doesn't revert on stale slippage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [Log-to-File](docs/roadmap/nice-to-haves/project_log_to_file.md)                                                                    | A dashboard Settings toggle for logging to a file, which `--log-file` does from the command line, plus size-based rotation — rotate externally.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [Batch And Cache The Per-NFT History Walk](docs/roadmap/nice-to-haves/project_cache_per_nft_walk.md)                                | One batched pass reads a 133-NFT chain in about 1,000 queries; what is missing is a cache of it. The whole chain is read again after every rebalance, and at Re-scan Prices, Reload Current Position or a start that finds figures missing, though a closed NFT's history is settled, so a long chain pays the same minutes again each time. A restart with every figure saved already skips the read. Non-trivial because an NFT can be re-funded on 9mm outside LP Ranger, so entries need per-NFT resumption rather than a write-once.                                                                                                                                                 |
| [Derive Per-NFT Fees From One Scan Instead of Two](docs/roadmap/nice-to-haves/project_consolidate_fee_scans.md)                     | Per-NFT trading-fee totals are derived twice from one read of the same `Collect`/`DecreaseLiquidity` logs, into two stores (`pnl-epochs-cache.json` for the Per-Day table, `app-data/position-records.json` for the Lifetime panel). Both share one formula and agree; deriving them once would make future drift impossible by construction.                                                                                                                                                                                                                                                                                                                                             |
| [Merge Per-Topic Log Queries Into One Call Per Chunk](docs/roadmap/nice-to-haves/project_merge_per_topic_log_queries.md)            | Reading one NFT's history asks the blockchain the same question twice over the same block range — once per event type — and the compound scan asks three times. A log filter accepts a list of event types, so one request could carry all of them. Deferred on risk, not size: the partition step sits directly upstream of exit values and fee totals, where a subtly wrong match shows up as wrong money figures rather than an error.                                                                                                                                                                                                                                                 |
| [Rebuild Only the Missing Epoch, Not the Whole Chain](docs/roadmap/nice-to-haves/project_rebuild_only_missing_epoch.md)             | Every rebalance closes one position and so needs one new P&L entry — but a stored epoch does not record which NFT it came from, so the app can only compare counts and rebuild all of them. On a 132-rebalance chain that is 133 positions read to learn about one, and the disk cache is skipped entirely for being short by that one. Two routes: record the tokenId on each epoch (permanent, and also removes the partial-rebuild overwrite), or stop clearing the in-memory resume buffer on success (much smaller, but lost on restart and needs a check on baked-in fallback prices first). Deferred until a cold start is dependable.                                             |
| [Fan Reads Out Across RPC Endpoints](docs/roadmap/nice-to-haves/project_rpc_read_fan_out.md)                                        | All blockchain requests share one queue of 4.5 a second, but the two shipped endpoints are run by two operators who each police only their own door — so one endpoint's allowance is spent while the other sits idle. Fanning reads across both would finish a history rebuild in roughly half the time without asking either of them for more than it allows today. Writes would stay pinned to one endpoint, since a transaction that wanders mid-nonce is a bad day. Deferred until the app is solid — revisit no earlier than March 2027, as it changes the path every read in the process travels.                                                                                   |
| [Gas-Defer Retry Limit](docs/roadmap/nice-to-haves/project_gas_defer_retry_limit.md)                                                | Optional cap on the gas-defer retry loop so very small positions don't churn the log indefinitely. Not strictly required: the loop consumes no gas, and the user can always halt it via the LP Browser → Remove flow.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [Label Retry Rebalances in Notifications](docs/roadmap/nice-to-haves/project_retry_rebalance_notifications.md)                      | Telegram / Activity Log say "Rebalance Succeeded" for every rebalance regardless of whether it was the first or a follow-up retry (corrective swap, residual cleanup). Relabel non-initial rebalances as "Retry Rebalance Succeeded (reason)" so the user can tell course-correction from fresh work at a glance.                                                                                                                                                                                                                                                                                                                                                                         |
| [Throttle Rehydrate Restores Full State](docs/roadmap/nice-to-haves/project_throttle_rehydrate_full_state.md)                       | On bot restart, `throttle.rehydrate(count)` restores the daily count but not `rebTimestamps`, so volatility-doubling debounce doesn't recognise history until 3 new rebalances land within the window. Store + rehydrate the timestamps so doubling activates immediately across restarts.                                                                                                                                                                                                                                                                                                                                                                                                |
| [Range Width as a Fraction of Pool's Populated Liquidity Range](docs/roadmap/nice-to-haves/project_range_width_pool_populated.md)   | Add a per-position width option expressed as a percentage of the pool's currently-populated liquidity range, alongside the existing Price Range Extension (percentage of current price). More native to LP decision-making; requires querying the pool's tick bitmap to compute the denominator.                                                                                                                                                                                                                                                                                                                                                                                          |
| [Debug Scripts Print the Inspector URL](docs/roadmap/nice-to-haves/project_debug_scripts_print_url.md)                              | The four `npm run debug*` scripts start Node's debugger without plainly saying where to go next &mdash; the useful line is either mixed into startup output or buried in a block of alternatives. Print one clean `chrome://inspect` line instead, and move the alternatives to the engineering docs.                                                                                                                                                                                                                                                                                                                                                                                     |
| [Re-scan Prices and Reload for Unmanaged Positions](docs/roadmap/nice-to-haves/project_rescan_reload_for_unmanaged.md)              | Both actions refuse on an unmanaged position, and the dialogs now say why. The refusal is mechanical: each drives its work through a running bot loop, and the server resolves the position from that loop’s state, so without one the route answers 404. Little is actually at stake — an unmanaged position shows no Lifetime panel, and its Current panel is recomputed from chain each request — but a bad price in the shared caches is visible there with no way to correct it short of Manage → re-scan → stop.                                                                                                                                                                    |
| [Don't Let a Bookmarked Link Override a Pick Made During the Scan](docs/roadmap/nice-to-haves/project_deep_link_overrides_pick.md)  | A link to a position this browser has never stored starts a wallet scan, and a position picked during the scan is replaced by the linked one when it ends. The fix needs a signal only the operator's click produces: the dashboard rewrites the address bar itself when the wallet loads, so checking it would break such links.                                                                                                                                                                                                                                                                                                                                                         |
| [Merge the Two Historical-Price Lookups](docs/roadmap/nice-to-haves/project_merge_historical_price_fetches.md)                      | Reconstruction prices a pool's two tokens under a block-scoped cache key, while the gas lookup prices the native token under a day-scoped one. Same token, same moment, two entries that cannot see each other — so a pool holding the native token pays for it twice. Every figure is correct; the cost is duplicated calls against a rate-limited tier. Making the single-token lookup the primitive is surgery on `price-fetcher.js`, so it wants its own branch.                                                                                                                                                                                                                      |
| [Show a Locked Wallet After the Server Restarts](docs/roadmap/nice-to-haves/project_wallet_state_after_restart.md)                  | After a server restart without `WALLET_PASSWORD`, a page left open still treats the wallet as unlocked: Unlock Wallet stays disabled and Manage enabled. The status answer's `walletUnlocked` catches a page up when it turns true, not yet when it turns false. The server refuses a Manage it cannot carry out, and a reload shows the unlock dialog. The fix: show the wallet locked when `walletUnlocked` turns false.                                                                                                                                                                                                                                                                |
| [Retry the Start-Up's Owner Read on Another Endpoint](docs/roadmap/nice-to-haves/project_start_up_owner_read_retry.md)              | When the server starts, it asks the blockchain who owns each managed position's NFT. A rate limit or an endpoint that is down is already retried on the next endpoint, as the app's other reads are. Any other error, such as a call that fails without saying why, leaves the position on the managed list but not started until the next launch. Asking again during the same launch would start it then. Rare, and always resolved by the next restart.                                                                                                                                                                                                                                |
| [Bring the app-data Files Under JSON Schema](docs/roadmap/nice-to-haves/project_app_data_json_schema.md)                            | The settings files, `bot-config.json` and the LP Position Accounting Ledgers are checked against JSON Schemas at startup; the other files in `app-data/` are not. The records file is held to checks written in code, and the rebalance log and the other scan caches are read with no check of their shape. Give each one a schema built from the same kinds of value.                                                                                                                                                                                                                                                                                                                   |
| [Skip a Left Position's Lifetime Scan](docs/roadmap/nice-to-haves/project_skip_left_position_lifetime_scan.md)                      | Switching away from an unmanaged position while its figures load, to a managed or a closed one, still has the server work out its lifetime figures, which the dashboard then drops; skip that second request. A switch to another unmanaged position already skips it.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [Telegram and Moralis Keys in a PRIVATE_KEY Session](docs/roadmap/nice-to-haves/project_private_key_api_keys.md)                    | A server started with `PRIVATE_KEY` in `.env` is given no wallet password, so it decrypts none of the stored api keys, and the dashboard offers no unlock while the server holds a key: no Telegram alert is sent all session, DexTools and Moralis are not asked for a price, and CoinGecko is asked with no key. Give such a session a way to take the wallet's password from the dashboard, for the stored keys alone.                                                                                                                                                                                                                                                                 |
| [Read the Wallet's NFT Transfers and Each Mint Only Once](docs/roadmap/nice-to-haves/project_read_nft_transfers_and_mints_once.md)  | Two reads older than the LP Position Accounting Ledgers ask the blockchain again for facts LP Ranger already reads. Each managed pool's history scan reads every NFT that came into or left the wallet, then asks which pool each is in and keeps its own, so a wallet with two pools has the same moves read twice. A position's HODL baseline searches the pool's history for its NFT's mint and reads the mint's receipt, though the history scan finds the same mint and the Lifetime scan reads the coins it put in. Every figure is correct; the cost is time and the rpc endpoints' allowance. A clean-up for another branch.                                                      |
| [Make Sign-In Per Browser](docs/roadmap/nice-to-haves/project_per_browser_sign_in.md)                                               | The sign-in is the wallet's unlock, and the unlock is the server's: once one browser, the terminal or `WALLET_PASSWORD` gives the password, every browser that reaches the dashboard works it with no password of its own, and closing a browser signs no one out. Each browser would sign in for itself, with a session cookie the browser drops as it closes, as supe-ons does.                                                                                                                                                                                                                                                                                                         |
| [Show Every Hover Text at a Tap](docs/roadmap/nice-to-haves/project_hover_text_on_tap.md)                                           | Many of the dashboard's figures and labels carry a hover text: the figure in full, or a line on what it is. A phone or a tablet has no hover, so there those texts cannot be read. A tap or a click already shows the hover text of the three prices and the two rebalance triggers on the bar of a position's price range, on a small card beside it; do the same for every other hover text in the dashboard.                                                                                                                                                                                                                                                                           |

### Possible Major New Features

| Item                                                                                                   | Description                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Multi-Chain Support](docs/roadmap/major-features/project_major_features.md#multi-chain-support)       | Add 9mm on Ethereum first, then the other blockchains that 9mm supports.                                                                               |
| [LP Optimization Engine](docs/roadmap/major-features/project_major_features.md#lp-optimization-engine) | Integrate with an external service recommending optimal range width, rebalance timing, and fee tier from historical pool data and volatility analysis. |
| [X1 (Solana-Fork) Port](docs/roadmap/major-features/project_x1_transfer_plan.md)                       | Port LP Ranger to X1, a highly-modified Solana fork that keeps the unmodified SVM. Layered transfer plan and 5 blocker questions captured.             |

---

## Donations

If LP Ranger makes liquidity providing easier or more efficient for you and you'd like to support its continued development, donations are welcome at:

`0x52Cf7B0c566B3Bae5d42038dc357dbC9Ab4207D5`

Same address on any EVM-compatible chain. I actively monitor **PulseChain** and **Ethereum**; donations on other EVM chains (BSC, Polygon, Arbitrum, Base, etc.) are accepted and appreciated, but please be aware I check them infrequently.

Thank you for the support — it directly funds development time on LP Ranger.

---

## Contributing

Bug reports and ideas for new features and improvements are welcome. Use the [Discussions](https://github.com/nottoseethesun/lp-ranger/discussions) tab to discuss and ask questions, or if you have something very specific and are ready to supply logs, use the [Issues](https://github.com/nottoseethesun/lp-ranger/issues) tab.

Due to security being the highest priority, only contributions that have been formally audited for security can be considered for acceptance.

# The Blockchain Scan Cache Transfer Tool — User Manual

LP Ranger keeps what it reads from the blockchain and the price services
in its blockchain scan cache, so it need not read it again: each pool's
rebalance history, the wallet's positions, the coins' past prices, and
more. Reading it all again takes about an hour per position. Some of it
may not be there to read again: a price service can refuse a price older
than its plan reaches, as CoinGecko does with a pool's prices older than
180 days on many plans.

The blockchain scan cache transfer tool carries that data from one
LP Ranger installation to another of the same version, such as a second
computer, so the other installation starts with it:

- `npm run export-blockchain-scan-cache` writes it to one file, on the
  installation that has it;
- `npm run import-blockchain-scan-cache` puts that file's data in place
  of the other installation's own.

Every option of each command is in [`commands.md`](commands.md), and how
the tool is built is in [`engineering.md`](engineering.md).

## Contents

1. [Quick Start](#quick-start)
2. [What It Carries](#what-it-carries)
3. [Exporting](#exporting)
4. [Importing](#importing)
   - [The Checks](#the-checks)
   - [The Two Questions](#the-two-questions)
   - [What Happens Then](#what-happens-then)
5. [What the Tool Never Does](#what-the-tool-never-does)
6. [Troubleshooting](#troubleshooting)

## Quick Start

1. On the installation that has the data, open a terminal in LP Ranger's
   folder, stop LP Ranger, and export:

   ```sh
   npm run gentle-stop
   npm run export-blockchain-scan-cache
   ```

   It names the file it wrote, in
   `app-data/util/blockchain-scan-cache-transfer/`.

2. Copy that file to the other installation's computer, by any means: a
   USB drive, `scp`, a shared folder.
3. On the other installation, which must run the same LP Ranger version,
   stop LP Ranger and import the file, answering `y` to each question:

   ```sh
   npm run gentle-stop
   npm run import-blockchain-scan-cache -- ~/blockchain-scan-cache-1a2b3c4d-2026-12-05T21-04-33Z.json.gz
   ```

4. Start LP Ranger there as usual.

## What It Carries

The tool carries what `npm run clear-blockchain-scan-cache` removes, and
what a scan builds from it:

- every file in `app-data/scan-cache/`: each pool's rebalance history,
  the wallet's positions, the wallet's coin moves, the Per-Day P&L
  periods, the coins' past prices, block times, pool creation blocks,
  NFT mint dates and token symbols, and the LP Position Accounting
  Ledgers;
- each position's records worked out from the blockchain, in
  `app-data/position-records.json`: its HODL baseline, its compounded
  coins and the gas of each NFT;
- each position's compound history, which a scan builds.

It leaves where they are:

- the settings, the wallet and the api keys;
- the rebalance log;
- a position's last compound time and the gas its failed moves paid,
  which the bot records as they happen and no scan can find again;
- the bookkeeping tools' reports and their own price cache.

## Exporting

Stop LP Ranger first: the tool refuses while the server or the headless
bot runs. Then:

```sh
npm run export-blockchain-scan-cache
```

It writes one file in `app-data/util/blockchain-scan-cache-transfer/`,
named for the LP Ranger version that wrote it and the time, such as
`blockchain-scan-cache-1a2b3c4d-2026-12-05T21-04-33Z.json.gz`, and says
how many files and positions it holds. The installation is left as it
was.

The file holds no key and no password. It does name the wallet and its
positions, as the rest of `app-data/` does, so copy it only to an
installation of your own.

## Importing

Stop LP Ranger on the installation that takes the data. Then give the
tool the file's path:

```sh
npm run import-blockchain-scan-cache -- <the file's path>
```

### The Checks

The tool checks these, in this order, and stops at the first that fails,
saying why. Nothing is changed.

1. **That the file is one the export writes.**
2. **That the same LP Ranger version wrote it.** The two installations
   must run the same version, down to its commit. A cache's layout can
   change from one version to the next, and an update sometimes clears
   the caches for that reason, so data from another version could bring
   back what that update cleared. To carry data between two versions,
   bring both installations to the same version first, then export
   again.
3. **That LP Ranger is stopped here**, the server and the headless bot
   alike.
4. **That the file is whole**: each of its files matches the checksum
   the export took, each would be written inside the scan cache folder,
   and each position's records are ones a scan builds, of a shape
   LP Ranger takes when it starts.

### The Two Questions

Then the tool asks up to two questions, both before anything changes.
Enter answers no. A no ends the tool, which says
`Exiting now. Nothing was changed.`

1. **Clear this installation's blockchain scan cache?** It lists what
   goes: the files in `app-data/scan-cache/`, the LP Position Accounting
   Ledgers included, and the positions whose scan-derived values go from
   `app-data/position-records.json`, as `npm run
   clear-blockchain-scan-cache` would remove them. It is not asked when
   there is nothing to clear.
2. **Overwrite what is in the way?** It names each position here whose
   compound history the file's would replace. It is not asked when
   nothing is in the way: no position here has a compound history, or
   each is the same as the file's.

`y` or `yes`, in any case, answers yes. Any other answer is no.

### What Happens Then

The tool clears this installation's blockchain scan cache as
`npm run clear-blockchain-scan-cache` does, then writes the file's data
in its place. The records as they were before the import are kept in
`app-data/position-records.backup.json` until LP Ranger next starts.

Start LP Ranger as usual. It takes the data as its own, and reads from
the blockchain only what came after the other installation's last scan.

## What the Tool Never Does

- It never runs while LP Ranger runs on its installation.
- It never imports a file another LP Ranger version wrote.
- It never changes anything before each question it asks is answered
  yes.
- An import never writes anywhere `npm run clear-blockchain-scan-cache`
  does not: the scan cache folder, and the settings and records files
  with their backups, the settings left as they were. An export writes
  only its one file, in its own folder.
- It never changes a setting, the wallet, an api key or the rebalance
  log.

## Troubleshooting

**"… was written by LP Ranger …, and this installation runs …"** — The
two installations run different versions. Bring both to the same
version: update the older one, following the README's update steps.
Then export again, and import that file.

**"LP Ranger's server is running here"** — Stop it with
`npm run gentle-stop`, which waits for a rebalance, compound or scan
under way to finish, then run the tool again.

**"LP Ranger's headless bot is running here"** — Stop it with the
command the line gives, `kill -USR2` and its process id, which also
waits for what is under way, or with Ctrl+C in its terminal, which stops
it at once. Then run the tool again.

**"… may be LP Ranger, and this cannot tell"** — The tool found a
process id file in `tmp/` and could not read the list of processes to
check it. If LP Ranger is not running, delete the file the line names,
then run the tool again.

**"… cannot be imported: … does not match its checksum"**, or **"… not a
transfer file of this tool, or is damaged"** — The file was damaged on
its way, or is not one the export wrote. Copy it again, or export again.

**"Nothing to export"** — This installation has no blockchain scan cache
yet: nothing has been read to carry.

**"This installation's LP Ranger version cannot be told"** — Run
`npm run build`, which records the version, then run the tool again.

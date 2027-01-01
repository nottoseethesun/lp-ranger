# The Settings and Caches Transfer Tool — User Manual

The settings and caches transfer tool carries everything LP Ranger keeps
for you from one installation to another, such as one on a new computer.
The other installation then has your wallet, your managed positions, your
settings, your records and all that LP Ranger has read from the
blockchain, in the place of its own. So you set nothing up again, and
skip the wait of about an hour per position while LP Ranger reads each
position's history.

- `npm run export-settings-and-caches` writes it all to one file, on the
  installation that has it;
- `npm run import-settings-and-caches` puts what is in that file in the
  place of what the other installation has.

Use the same LP Ranger version on both installations when you can
([Between Two LP Ranger Versions](#between-two-lp-ranger-versions)). After
the import, run LP Ranger in only one of the two
([Run Only One of the Two](#run-only-one-of-the-two)).

To give another installation only what LP Ranger has read from the
blockchain and the price services, and leave its wallet and settings as
they are, use the
[blockchain scan cache transfer tool](../blockchain-scan-cache-transfer/user-manual.md)
instead.

Every option of each command is in [`commands.md`](commands.md), and how
the tool is built is in [`engineering.md`](engineering.md).

## Contents

1. [Before You Start](#before-you-start)
2. [Quick Start](#quick-start)
3. [What It Carries](#what-it-carries)
   - [What It Leaves Out](#what-it-leaves-out)
4. [Exporting](#exporting)
5. [Importing](#importing)
   - [The Checks](#the-checks)
   - [The Question](#the-question)
   - [Between Two LP Ranger Versions](#between-two-lp-ranger-versions)
   - [What Happens Then](#what-happens-then)
6. [After an Import](#after-an-import)
   - [Run Only One of the Two](#run-only-one-of-the-two)
   - [Set the Secrets in .env by Hand](#set-the-secrets-in-env-by-hand)
   - [Open the Dashboard at Its Start Address](#open-the-dashboard-at-its-start-address)
7. [Going Back](#going-back)
8. [Keeping the File Safe](#keeping-the-file-safe)
9. [What the Tool Never Does](#what-the-tool-never-does)
10. [Troubleshooting](#troubleshooting)

## Before You Start

- **The program `xz`, on both computers.** It compresses the file. Many
  Linux computers have it: `xz --version` prints its version when yours
  does. To install it on Linux or a Mac, type `brew install xz`, with
  Homebrew from the README's Prerequisites. For Windows it is at
  <https://tukaani.org/xz/>.
- **The same LP Ranger version on both, when you can.** On a new computer,
  install that version, as the README's Install section says. You need not
  start it, or set up a wallet there, before the import.
- **Your wallet password.** The wallet and the api keys stay encrypted
  with it, so it unlocks the other installation too.

## Quick Start

1. On the installation that has everything, open a terminal in
   LP Ranger's folder, stop LP Ranger, and export:

   ```sh
   npm run gentle-stop
   npm run export-settings-and-caches
   ```

   It names the file it wrote, in
   `app-data/util/settings-and-caches-transfer/`, and any secret it left
   out.

2. Copy that file to the other installation's computer, by a way only you
   can read: a USB drive, or `scp`.
3. On the other installation, stop LP Ranger if it runs, and import the
   file. It names what that installation loses; answer `y` to go on:

   ```sh
   npm run gentle-stop
   npm run import-settings-and-caches -- ~/settings-and-caches-1.2.3-2026-12-31T21-04-33Z.tar.xz
   ```

4. Set by hand, in that installation's `.env`, each secret the import
   names that you need there
   ([Set the Secrets in .env by Hand](#set-the-secrets-in-env-by-hand)).
5. Start LP Ranger there as usual, and leave it stopped on the first
   installation.
6. Delete the file from both computers, and from what you carried it on
   ([Keeping the File Safe](#keeping-the-file-safe)).

## What It Carries

- **The wallet**, still encrypted with the wallet password.
- **The saved api keys**, those of the price services and Telegram's bot
  token, still encrypted with the same password.
- **The settings**: what you set in the dashboard, with the list of the
  positions you manage; your own copies of the settings files, in
  `app-config/user-configurable/`; and `.env`, less its secrets.
- **The records**: what LP Ranger recorded about each position, such as
  the coins it compounded; how many times it rebalanced in each pool
  today; and the rebalance log, wherever your settings keep it.
- **The blockchain scan cache**: what `npm run clear-blockchain-scan-cache`
  would remove, the LP Position Accounting Ledgers among it.

### What It Leaves Out

- **The secrets in `.env`.** `PRIVATE_KEY`, `WALLET_PASSWORD` and
  `MORALIS_API_KEY` stand there as plain text, so none of them goes into
  the file. The export and the import both name each one that was left
  out, never showing its value.
- **The comments in `.env`**, since one may hold a key you took out of
  use.
- **What your browser keeps**, such as Privacy Mode.
- **The log files**, and the reports of the other tools, such as the
  bookkeeping report with its own price cache.
- **Any other file of yours** in LP Ranger's folder, such as a note or a
  backup you made by hand.

## Exporting

Stop LP Ranger first: the tool refuses while the server or the headless
bot runs. Then:

```sh
npm run export-settings-and-caches
```

It writes one file in `app-data/util/settings-and-caches-transfer/`. On
Linux and a Mac, only your own account on the computer can read it. The
file is named for the LP Ranger version that wrote it and the time, in
UTC, such as `settings-and-caches-1.2.3-2026-12-31T21-04-33Z.tar.xz`. The
tool then says what the file holds, your wallet by its address, names the
secrets it left out, and gives the command to type on the other
installation. The installation is left as it was.

It first checks your settings as LP Ranger does when it starts. When
LP Ranger would not start on them, it names each problem and writes
nothing, since no installation could use them.

## Importing

Stop LP Ranger on the installation that takes the file. Then give the
tool the file's path:

```sh
npm run import-settings-and-caches -- <the file's path>
```

### The Checks

The tool checks these, in this order, and stops at the first that fails,
saying why. Nothing is changed.

1. **That the file is one the export writes.**
2. **That LP Ranger is stopped here**, the server and the headless bot
   alike.
3. **That the file is whole**: each file in it matches the checksum the
   export took, and it holds nothing that this installation's export would
   not write.
4. **That LP Ranger would start on the settings in it**, here. It is the
   check LP Ranger makes each time it starts.
5. **That no other file is where the rebalance log goes.** Settings can
   keep that log anywhere on a computer. When a file that is not this
   installation's is at that place, the tool names it, for you to move.

### The Question

The tool then asks once, before anything changes: `Are you sure? [y/N]`.
Above the question it names:

- **What goes**: this installation's wallet by its address, its api keys,
  each settings file and record, and the size of its blockchain scan
  cache.
- **Each secret in this installation's `.env`.** Those are not saved
  anywhere, so write down any you have nowhere else before you answer.
- **The two LP Ranger versions, with a warning**, when another version
  wrote the file than the one this installation runs.

Type `y` or `Y` to go ahead. On any other answer, Enter too, the tool
says `Exiting now. Nothing was changed.` and ends.

With none of these to name, it asks nothing: on an installation that has
nothing of its own yet, such as one just installed, with a file from its
own version.

### Between Two LP Ranger Versions

What LP Ranger keeps, and how, can change from one version to the next.
The tool carries the files as they are and converts none of them. So when
another version wrote the file, older or newer, the warning says:

> If there are configuration format or cache format differences, the
> import will not work.

Some differences stop the import at one of its checks, and nothing is
changed. Others show only when LP Ranger next runs: then bring back what
was there ([Going Back](#going-back)). To be sure, bring both
installations to the same version first, with the README's update steps,
then export again.

A version goes by its release number, such as `1.2.3`. An installation
that is on no release, such as a developer's, goes by its git commit, such
as `1a2b3c4d`.

### What Happens Then

1. The tool saves this installation's own settings and caches as a file
   of the same kind, in `app-data/util/settings-and-caches-transfer/`. Its
   name starts with `settings-and-caches-before-import-`.
2. It puts each file of the transfer in its place. Every new one is on
   the disk before the first old one goes, so a full disk changes
   nothing.
3. It deletes the old files that no new one replaced, so nothing of the
   old wallet, settings or caches stays behind.

## After an Import

### Run Only One of the Two

Both installations now hold the same wallet and manage the same
positions. With both running, each would rebalance and compound every
position on its own, and their transactions would collide: a wallet
numbers its transactions in order, and two programs sending from it pick
the same number
([The Server's Port](../../configuration.md#the-servers-port)).

So leave LP Ranger stopped on the one you no longer use. If that computer
starts LP Ranger by itself, turn that off. Once the other installation
works, you can take the wallet out of the old one: run
`npm run reset-wallet` in its folder, and if its `.env` sets
`PRIVATE_KEY`, delete that line.

### Set the Secrets in .env by Hand

The import names each secret that stood in the first installation's
`.env`. Open `.env` in the other installation's folder and set each one
you need there, on a line of its own:

| Secret | You need it when |
| ------ | ---------------- |
| `WALLET_PASSWORD` | LP Ranger is to unlock the wallet by itself as it starts. Without it, you unlock the wallet in the dashboard. |
| `PRIVATE_KEY` | LP Ranger took its wallet from `.env`, not from the dashboard. The export then says `no wallet`. |
| `MORALIS_API_KEY` | You use the diagnostic tool `verify-compound-usd`. LP Ranger's own Moralis key is among the saved api keys, which the file carries. |

A secret that stood in this installation's own `.env` before the import
is gone from it, whichever wallet it was for.

### Open the Dashboard at Its Start Address

Start LP Ranger, then open the dashboard at its start address, such as
<http://localhost:5555>. The port comes with the settings, so use the one
the first installation had. A page left open from before the import, or a
bookmark of a position, can still name the old wallet.

Unlock the wallet with the password of the first installation. LP Ranger
then goes on where that one stopped, and reads from the blockchain only
what came after.

## Going Back

To bring back what an installation had before an import, import the file
that import saved, which it named:

```sh
npm run import-settings-and-caches -- app-data/util/settings-and-caches-transfer/settings-and-caches-before-import-1.2.3-2026-12-31T21-04-33Z.tar.xz
```

- Import it before you update LP Ranger. After an update, another version
  wrote it than the one that reads it
  ([Between Two LP Ranger Versions](#between-two-lp-ranger-versions)).
- The secrets that stood in that installation's `.env` are not in it.

`tar -xf` opens any file of this tool by hand, whatever version wrote it.
It has one folder in it, with each file at its place in LP Ranger's
folder.

## Keeping the File Safe

The file holds your wallet and your api keys, encrypted with your wallet
password, and names your positions. Someone who has both the file and the
password has your wallet. So:

- **Copy it only to an installation of your own.**
- **Delete it when you are done with it**, on both computers and on what
  you carried it on. Nothing else does: `npm run clean`,
  `npm run reset-wallet` and the dashboard's ✕ Clear all leave the files in
  `app-data/util/settings-and-caches-transfer/` where they are, the ones
  an import saved too. A new wallet password does not reach them: each
  still opens with the password you had when it was written.
- **Import only a file you exported yourself.** Its checksums find a file
  damaged on its way, not one changed on purpose. Whoever can change it
  can change the settings in it, such as the rpc endpoint LP Ranger asks
  or the contract it swaps through.

## What the Tool Never Does

- It never runs while LP Ranger runs on its installation.
- It never converts a file from one LP Ranger version's format to
  another's.
- It never changes an installation that has anything of its own before
  you answer `y`.
- It never asks for the wallet password, and never opens the wallet or an
  api key.
- It never puts a secret of `.env` in a file, and never shows one.
- It never changes or removes any other file of yours in LP Ranger's
  folder. The one folder it empties whole is `app-data/scan-cache/`, as
  `npm run clear-blockchain-scan-cache` does.

## Troubleshooting

**"the program xz is not installed, or not on PATH"** — Install it, as
[Before You Start](#before-you-start) says, then run the tool again.

**"The file is from LP Ranger …, and this installation runs LP Ranger …"**
— Two versions wrote and read the file. Above the question it is a
warning. Below a line that says the file cannot be imported, it may be the
reason. Bring both installations to the same version: update the older
one, with the README's update steps. Then export again, and import that
file.

**"LP Ranger's server is running here"** — Stop it with
`npm run gentle-stop`, which waits for a rebalance, compound or scan
under way to finish, then run the tool again.

**"LP Ranger's headless bot is running here"** — Stop it with the command
the line gives, `kill -USR2` and its process id, which also waits for
what is under way, or with Ctrl+C in its terminal, which stops it at
once. Then run the tool again.

**"… may be LP Ranger, and this cannot tell"** — The tool found a process
id file in `tmp/` and could not read the list of processes to check it.
If LP Ranger is not running, delete the file the line names, then run the
tool again.

**"… cannot be imported: it is not a .tar.xz file, or it is damaged"**,
**"… does not match its checksum"**, or another word on what is wrong
inside the file — The file was damaged on its way, or is not one the
export wrote. Copy it again, or export again.

**"LP Ranger does not start on the settings in it"** — The lines after it
name each problem. An export refuses such settings, so look for one of
three causes:

- Another LP Ranger version wrote the file, and the last line names both:
  bring both installations to the same version.
- A variable set on this computer, such as `PORT`, goes over the file's
  own setting: take it out.
- The file was saved by an import, from an installation that did not
  start: open it with `tar -xf`.

**"… keep the rebalance log at …, and a file that is not this
installation's is there"** — Move or rename the file the line names, then
run the tool again.

**"Nothing was changed: …"** — A new file could not be written, as on a
full disk. The installation is as it was. Put right what the line names,
then run the tool again. When it names a folder this computer does not
have, the settings in the file keep the rebalance log there: change
`LOG_FILE`, or `log.file` in `app-runtime.json`, on the first
installation, then export again.

**"The import stopped part way"** — Some files are the new ones and some
the old. Put right what the line names, then import the same file again.
The file with this installation's own settings and caches was saved
before, and the tool named it.

**"Could not delete …"** — The file is from before the import. Delete it
yourself before you start LP Ranger.

**"Nothing to export"** — This installation has no settings, records or
blockchain scan cache of its own yet.

**"an LP Ranger version that cannot be told"** — Run `npm run build`, which
records the version, on the installation it speaks of: the one that wrote
the file, or this one. Then export or import again.

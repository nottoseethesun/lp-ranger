# The Settings and Caches Transfer Tool — Engineering Reference

How the settings and caches transfer tool is built: its files, what it
carries and how that is defined, the transfer file, LP Ranger's versions,
an import step by step, and its tests.

The tool carries everything an installation of LP Ranger keeps for its
operator to another installation, in the place of what that one has.
Using it is covered in [`user-manual.md`](user-manual.md), and every
command in [`commands.md`](commands.md).

## Contents

- [Where It Lives](#where-it-lives)
- [What It Carries](#what-it-carries)
  - [The .env File](#the-env-file)
  - [The Rebalance Log](#the-rebalance-log)
- [The Transfer File](#the-transfer-file)
  - [The Tarball](#the-tarball)
  - [The Checks of Its Contents](#the-checks-of-its-contents)
- [LP Ranger's Versions](#lp-rangers-versions)
- [The Start-Up Checks](#the-start-up-checks)
- [An Import, Step by Step](#an-import-step-by-step)
  - [Putting the Files in Place](#putting-the-files-in-place)
- [Writing Outside Its Own Folder](#writing-outside-its-own-folder)
- [Tests](#tests)

## Where It Lives

The tool is one of the `util/` tools, in a folder of its own under
`util/end-user/`, the tools an operator runs. Its commands are
`npm run export-settings-and-caches` and
`npm run import-settings-and-caches`, or
`node util/end-user/settings-and-caches-transfer export` and `import`:

| File | What it holds |
| ---- | ------------- |
| `index.js` | The entry point: the commands, declared with `commander`; an import's checks in their order; the one question; the save of an installation's own before an import; and every line the tool prints. |
| `installation.js` | An installation's settings and caches as files: which paths a transfer may hold, what an export reads, the start-up checks on a transfer's settings, and the files' replacement. |
| `transfer-file.js` | The transfer file: what it says about itself, how it is packed and opened, and the checks of its contents. |
| `tarball.js` | A `.tar.xz` file, packed and unpacked whole, in memory. |

What it shares with the
[blockchain scan cache transfer tool](../blockchain-scan-cache-transfer/engineering.md)
is in `util/end-user/_helpers.js`: the refusal while LP Ranger runs, with
its words; whether two versions are of one commit; how a given file is
read and a new one written; and what every command works with, which a
test replaces.

Its tests are in three files of `util/test/`, which share the made-up
installations of `_settings-and-caches-installs.js`:

| File | What it tests |
| ---- | ------------- |
| `settings-and-caches-transfer.test.js` | The two commands: what each does, asks and refuses. |
| `settings-and-caches-transfer-versions.test.js` | What the tool makes of LP Ranger's versions. |
| `settings-and-caches-transfer-parts.test.js` | The parts the commands are built of, and the commands as an operator starts them. |

## What It Carries

One list says what a transfer carries and what an import removes
(`readInstallation`), so nothing of an installation's own is removed
that was not saved first. Each part of it comes from where LP Ranger
defines it:

- **The wallet**: `wallet.json`, and `wallet.json.tmp`, the copy a save
  writes first, from which LP Ranger reads the wallet when the file is
  missing or damaged.
- **What LP Ranger itself keeps**, as `npm run clean` names it
  (`STATE_FILES`, scripts/clean.js): `bot-config.json`, `api-keys.json`,
  `position-records.json`, `pool-daily-counts.json` and the two backups.
- **The operator's copies of the settings files** LP Ranger ships: each
  name of `SETTINGS_FILE_SCHEMAS` (src/lib/settings-file-rules.js) the
  start-up check lets an operator override (`isOverridable`,
  src/lib/settings-check.js).
- **The blockchain scan cache**, each file `clearScanCache` names
  (scripts/clear-blockchain-scan-cache.js), read with the cache tool's own
  `readCacheFiles`. A file there LP Ranger never wrote, such as a Mac's
  `.DS_Store`, is not carried. An import removes it with the rest.
- **The `.env` file** and **the rebalance log**, each by a rule of its
  own, below.

Every other file stays where it is, whether the operator's own, a log, or
what another tool wrote under `app-data/util/`.

The tool reads the one layout every installation has. The path variables
of `.env`, such as `WALLET_FILE_PATH`, move a file for the tests and are
left unset in an installation
([File Paths and Diagnostics](../../configuration.md#file-paths-and-diagnostics)),
so the tool follows none of them but `LOG_FILE`.

### The .env File

`carriedEnv` writes a new `.env` from what `dotenv` reads of the old one:
a line for each variable that is set. It leaves out:

- **each secret**, a variable `ENV_SETTINGS` marks as one
  (src/lib/env-settings.js), since it stands there unencrypted. Its name
  goes on the transfer's `leftOut` list, which the export and the import
  both print;
- **every comment**, since one may hold a key taken out of use;
- **a variable set to nothing**, which sets nothing.

A value with a space, a `#` or a quote is put in the first of `'`, `` ` ``
and `"` it does not hold, so `dotenv` reads back the same value. A value
that holds all three is refused.

### The Rebalance Log

Settings can keep the log anywhere, by `LOG_FILE` or `log.file` in
`app-runtime.json`. A transfer names it `app-data/rebalance_log.json`
wherever it came from, and an import puts it where the transfer's own
settings say (`checkSettings` finds the place). It is the one file an
import may write outside the installation's folder. So it is the one that
can meet a file that is not the installation's own, and `inTheWay` stops
the import then, unless that file is the same, byte for byte.

## The Transfer File

It is a `.tar.xz` file with one folder in it, named as the file is. The
folder is laid out as an installation: each file is at the place an
installation keeps it. One more file, `contents.json`, says what the rest
is:

| Field | What it holds |
| ----- | ------------- |
| `kind` | `lp-ranger-settings-and-caches`, which tells it from any other file. |
| `madeBy` | The commit of the version that wrote it, and its release tag when it has one. |
| `madeAt` | When, as an ISO time. |
| `leftOut` | The names of the secrets in `.env` that were left out. |
| `files` | Each file's sha256, by its path. |

An export and an import's save of the installation's own make the same
file (`_writeTransfer`). Only its owner may read it, and a file made in
the same second is never written over, since it may hold the only copy of
a wallet.

### The Tarball

`modern-tar` writes and reads the tar in memory: a folder for each folder
in it, mode 0700, and each file, mode 0600, all with the time of the
export. The tar names no user of the computer.

`xz` compresses it, run as a program of its own with the bytes on its
input and its output, so the tool writes nothing unpacked to the disk:

| | Arguments |
| --- | --- |
| Packing | `-9 --extreme --threads=1 --stdout` |
| Unpacking | `--decompress --format=xz --stdout` |

- `-9 --extreme` is its strongest. A cache of a few megabytes takes about
  a second.
- One thread makes the smallest file, and the same one however many
  processors the computer has.
- Of the formats `tar` opens by itself, `xz` makes a large transfer the
  smallest. Node has no `xz` of its own.

The program is started by its name, with those arguments and no shell, so
nothing from a file or the command line reaches a command. Unpacking ends
it once it has given more than `MAX_UNPACKED_BYTES`, 512 MiB, so a small
file made to unpack to a vast one is refused.

Anything in the tar but folders and files is refused, such as a link. So
is a file outside the one folder, and one given twice.

### The Checks of Its Contents

Opening a file takes two steps: `openTransfer` finds that it is a
transfer file, and `readTransfer` checks the rest. So an import knows
which version wrote the file by the time a check fails, and can name it.

- **Every file must be one a transfer may hold** (`isCarriedPath`). No
  other path is ever written, so none climbs out of the installation.
- **The files and the list must match**: each listed file is there, with
  its sha256, and none is there that the list does not name.
- **`leftOut` must name secrets only.**

The checksums are in the file they check. They find damage on the way,
not a change made on purpose, which is why the user manual says to import
only a file you exported yourself
([Keeping the File Safe](user-manual.md#keeping-the-file-safe)).

## LP Ranger's Versions

A version goes by its release's number, which is the release's git tag,
or, on no release, by its git commit (`versionId`, transfer-file.js). Both
come from `getBuildInfo` (src/server/build-info.js). Two versions are the
same when they have one number, or one commit (`sameVersion`), told as the
[blockchain scan cache transfer tool](../blockchain-scan-cache-transfer/engineering.md#the-same-version)
tells it.

A file the same version wrote is imported with no word of it. One from
another version, or with either version unknown, is imported too, once
the operator has answered the question with this warning in it, the
owner's words:

> If there are configuration format or cache format differences, the
> import will not work.

There is no backwards compatibility, by the owner's decision: no code of
the tool reads, converts or accepts another version's format. Every file
meets the same checks. They find a difference in which files there are,
in the settings, in each position's records and in the LP Position
Accounting Ledgers, and the line that refuses such a file names both
versions. They look into no other file, so a difference in another
cache's format is not found.

The blockchain scan cache transfer tool has a rule of its own: it refuses
another version's file.

## The Start-Up Checks

A transfer's settings pass the check LP Ranger makes each time it starts
(`startUpReports`, src/lib/settings-check.js), so an import cannot leave
an installation that refuses to start. `checkSettings` writes them to a
temporary folder only its owner may open, points the check at it, and
removes the folder whatever happens. The wallet and the api keys are
never written there: the check reads neither. An export makes the same
check first, since no import could take settings that fail it.

The environment the tool was started from goes over `.env` there, as it
does for LP Ranger. This installation's own `.env` must not: modules the
tool loads put it into the process, and its values would stand over those
of the file being read. So `_environment` (index.js) keeps only what was
set before `.env` was read (`setBeforeEnvFile`).

## An Import, Step by Step

1. **Read and open the file.** One that cannot be read, or is not a
   transfer file, ends the tool.
2. **LP Ranger running** (`runningPrograms`,
   scripts/delete-all-caches-and-logs.js): the server, the headless bot,
   or a process that cannot be told apart from one.
3. **The file's contents**, as
   [The Checks of Its Contents](#the-checks-of-its-contents) says.
4. **The start-up checks** on its settings.
5. **A file in the way** of the rebalance log (`inTheWay`).
6. **The question**, `Are you sure? [y/N]` (`askTerminal`, the deletion
   script's, which answers nothing for an input that ends). Every check
   comes before it, so no operator answers it only to be refused. Above it
   stand everything that goes, with each secret of this installation's
   `.env`, which no file will hold, and the warning on another version's
   file. Only `y` or `Y` goes on. With none of these to name, it is not
   asked.
7. **The save** of this installation's own, as a transfer file. It is made
   even when those settings fail the start-up checks, and the tool then
   says that an import refuses that file and `tar -xf` opens it. A save
   that fails ends the import with nothing changed.
8. **The replacement** (`replaceFiles`).

### Putting the Files in Place

1. Each new file is written beside its place, as `.<its name>.importing`,
   flushed to the disk, with the mode of the file it replaces, or 0600
   when it replaces none. One that cannot be written removes them all, and
   nothing was changed.
2. Each is renamed over its place. A rename that fails stops the import
   part way, and the line says so; the same import run again finishes it.
3. Each old file none replaced is deleted. One that cannot be is named,
   and the rest still go.

## Writing Outside Its Own Folder

A tool under `util/` writes only in its own folder under `app-data/util/`
([`docs/engineering.md`, Utilities](../../engineering.md#utilities)). An
import writes an installation's settings, records and caches, which is its
purpose. The exception is allowed on the two conditions the blockchain
scan cache transfer tool's import has: the tool refuses while LP Ranger
runs, the server or the headless bot, so no running program writes the
same files; and it asks before it changes anything the installation has of
its own. An export writes only its transfer file, in
`app-data/util/settings-and-caches-transfer/`.

## Tests

The tests work on made-up installations in temp folders, with stand-ins
for a running LP Ranger, the version, the environment and the answers.
They run the programs `xz` and `tar`, so the computer needs both.

- **An export** holds every file LP Ranger keeps and no other, leaves the
  secrets and comments of `.env` out of the file and off the screen, finds
  the rebalance log wherever the settings keep it, and leaves the
  installation as it was. One that cannot be imported is never written.
- **An import** puts exactly those files in the place of an installation's
  own, every other file untouched; asks once, anything but `y` or `Y`
  being no; and first saves what was there as a file whose import brings
  it back.
- **The versions**: an export names its own, by number or by commit. An
  import says nothing of a file the same version wrote, however git
  shortened the commit. For any other, it warns, naming both versions,
  goes ahead on a `y`, and changes nothing on another answer.
- **The refusals** each leave every file as it was, and come before the
  question: the server, the headless bot, or a process that cannot be told
  apart, running; a file cut short, altered, made by another tool, or
  holding anything a transfer never does; settings LP Ranger would not
  start on, with both versions named when they differ; another file where
  the log goes. A full disk, which shows only as the files are written,
  changes nothing either.
- **The tarball** opens with `tar`, is packed at `xz`'s strongest, and is
  refused when it holds a link, a second folder or a file given twice, or
  unpacks to too much.
- **The commands as an operator starts them** run as programs of their own
  in an installation's folder, whose `.env` has no say in the check of the
  file's settings.
- **LP Ranger's own modules**, started in a made-up installation, name the
  files they keep, and each must be one a transfer may hold. A file moved
  to a place the tool does not know fails the test.

One more test is optional, since it needs the developer:
`npm run test:settings-and-caches-on-lxd`
(`util/test/optional/settings-and-caches-on-lxd.test.js`). It carries a
real installation's settings and caches to a fresh installation in an lxd
instance and starts LP Ranger there on them, with the wallet unlocked by
its own password. What it does and needs is in
[Optional Tests](../../claude/CLAUDE-TESTING.md#optional-tests).

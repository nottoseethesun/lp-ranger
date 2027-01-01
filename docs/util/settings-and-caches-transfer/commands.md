# The Settings and Caches Transfer Tool — Commands

Every command of the settings and caches transfer tool, what it does, and
what to type.

The tool carries everything LP Ranger keeps for its operator from one
installation to another. Companion to
[`user-manual.md`](user-manual.md), which covers using it, and to
[`engineering.md`](engineering.md), which covers how it is built. This
file covers how to drive it.

---

## Table of Contents

- [Running a Command](#running-a-command)
- [Getting Help on Any Command](#getting-help-on-any-command)
- [The Commands](#the-commands)
- [Arguments](#arguments)
- [Exit Status](#exit-status)
- [Command Notes](#command-notes)
  - [What Goes to Which Stream](#what-goes-to-which-stream)
  - [The Files It Writes](#the-files-it-writes)
  - [LP Ranger Must Be Stopped](#lp-ranger-must-be-stopped)
  - [The Program xz](#the-program-xz)

---

## Running a Command

Run the tool from LP Ranger's folder. Each command has an npm script of
its own; the import's argument goes after a `--` separator, which tells
npm that the rest belongs to the tool:

```sh
npm run export-settings-and-caches
npm run import-settings-and-caches -- ~/settings-and-caches-1.2.3-2026-12-31T21-04-33Z.tar.xz
```

`node util/end-user/settings-and-caches-transfer` runs the same program
without npm, and takes the command directly:
`node util/end-user/settings-and-caches-transfer import <file>`.

## Getting Help on Any Command

The tool and each command answer `--help` and `-h`, print their help to
the output stream, and end with exit status 0:

```sh
npm run export-settings-and-caches -- --help
npm run import-settings-and-caches -- --help
```

## The Commands

| Command | What it does | Example |
| ------- | ------------ | ------- |
| `export` | Writes this installation's wallet, api keys, settings, records and blockchain scan cache to one transfer file in `app-data/util/settings-and-caches-transfer/`, leaving out the secrets in `.env` and naming each. | `npm run export-settings-and-caches` |
| `import <file>` | Checks the file, asks once whether you are sure, saves this installation's own settings and caches as a file of the same kind, then puts the file's in their place. | `npm run import-settings-and-caches -- <file>` |

## Arguments

| Command | Argument | Values | Meaning |
| ------- | -------- | ------ | ------- |
| `import` | `<file>` | A path | The transfer file an export wrote, or one an import saved before it replaced an installation's own, on this computer. |

Neither command takes an option but `--help`. Any other argument is
refused before anything is read or written.

## Exit Status

| Status | When |
| ------ | ---- |
| `0` | The export or the import was done, or help was printed. |
| `1` | It was not: LP Ranger runs on this installation, the file is not a whole transfer file, LP Ranger would not start on the settings, another file is where the rebalance log goes, the question was not answered `y` or `Y`, there was nothing to export, a file could not be written, `xz` is not installed, or an argument was wrong. |

An import that could not delete one of the old files names it, and still
ends with status 0.

## Command Notes

### What Goes to Which Stream

A program has two streams to a terminal: its output, and its error
stream, which a pipe (`|`) does not carry on.

- What the tool did, what a file holds, the question with all it names,
  and `Exiting now. Nothing was changed.` go to the output stream.
- Why the tool stopped without doing its work goes to the error stream,
  and so does an old file an import could not delete.

### The Files It Writes

Every file is in the tool's own folder,
`app-data/util/settings-and-caches-transfer/`, named for the LP Ranger
version that wrote it and the time in UTC. The version is the release's
number, or the git commit on an installation that is on no release:

| Written by | Name |
| ---------- | ---- |
| `export` | `settings-and-caches-<version>-<date>T<hh-mm-ss>Z.tar.xz` |
| `import`, before it replaces anything | `settings-and-caches-before-import-<version>-<date>T<hh-mm-ss>Z.tar.xz` |

Git ignores them, as it does all of `app-data/`. An import reads the file
it is given from any path, and changes nothing in it. Each holds the
wallet and the api keys, encrypted: delete one you no longer need
([Keeping the File Safe](user-manual.md#keeping-the-file-safe)).

### LP Ranger Must Be Stopped

Both commands refuse while LP Ranger runs on their installation: the
server, found by `tmp/lp-ranger.pid`, or the headless bot, found by
`tmp/lp-ranger-bot.pid`, each believed only while its process is still
this installation's LP Ranger. The line says how to stop it:
`npm run gentle-stop` for the server, `kill -USR2` and its process id
for the headless bot.

### The Program xz

Both commands run `xz`, found on `PATH`, to compress and to unpack.
Without it, each says how to install it and changes nothing
([Before You Start](user-manual.md#before-you-start)).

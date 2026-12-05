# The Blockchain Scan Cache Transfer Tool — Commands

Every command of the blockchain scan cache transfer tool, what it does,
and what to type.

The tool carries LP Ranger's blockchain scan cache from one installation
to another of the same version. Companion to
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
  - [The Transfer File](#the-transfer-file)
  - [LP Ranger Must Be Stopped](#lp-ranger-must-be-stopped)

---

## Running a Command

Run the tool from LP Ranger's folder. Each command has an npm script of
its own; the import's argument goes after a `--` separator, which tells
npm that the rest belongs to the tool:

```sh
npm run export-blockchain-scan-cache
npm run import-blockchain-scan-cache -- ~/blockchain-scan-cache-1a2b3c4d-2026-12-05T21-04-33Z.json.gz
```

`node util/end-user/blockchain-scan-cache-transfer` runs the same
program without npm, and takes the command directly:
`node util/end-user/blockchain-scan-cache-transfer import <file>`.

## Getting Help on Any Command

The tool and each command answer `--help` and `-h`, print their help to
the output stream, and end with exit status 0:

```sh
npm run export-blockchain-scan-cache -- --help
npm run import-blockchain-scan-cache -- --help
```

## The Commands

| Command | What it does | Example |
| ------- | ------------ | ------- |
| `export` | Writes this installation's blockchain scan cache, and each position's records a scan builds, to one transfer file in `app-data/util/blockchain-scan-cache-transfer/`. | `npm run export-blockchain-scan-cache` |
| `import <file>` | Checks the file, asks whether to clear this installation's blockchain scan cache and whether to overwrite what is in the way, then clears it as `npm run clear-blockchain-scan-cache` does and puts the file's data in its place. | `npm run import-blockchain-scan-cache -- <file>` |

## Arguments

| Command | Argument | Values | Meaning |
| ------- | -------- | ------ | ------- |
| `import` | `<file>` | A path | The transfer file an export wrote, on this computer. |

Neither command takes an option but `--help`. Any other argument is
refused before anything is read or written.

## Exit Status

| Status | When |
| ------ | ---- |
| `0` | The export or the import was done, or help was printed. |
| `1` | It was not: LP Ranger runs on this installation, the file was written by another LP Ranger version, the file is not a whole transfer file, a question was answered no, there was nothing to export, this installation's version cannot be told, or an argument was wrong. |

## Command Notes

### What Goes to Which Stream

A program has two streams to a terminal: its output, and its error
stream, which a pipe (`|`) does not carry on.

- What the tool did, what a file holds, the questions, and
  `Exiting now. Nothing was changed.` go to the output stream.
- Why the tool stopped without doing its work goes to the error stream:
  LP Ranger running, another version, a file that cannot be read or is
  not whole, nothing to export.

### The Transfer File

An export writes one file in the tool's own folder,
`app-data/util/blockchain-scan-cache-transfer/`, named for the commit of
the LP Ranger version that wrote it and the time in UTC:
`blockchain-scan-cache-<commit>-<date>T<hh-mm-ss>Z.json.gz`. Git ignores
it, as it does all of `app-data/`. An import reads the file from any
path, and changes nothing in it.

### LP Ranger Must Be Stopped

Both commands refuse while LP Ranger runs on their installation: the
server, found by `tmp/lp-ranger.pid`, or the headless bot, found by
`tmp/lp-ranger-bot.pid`, each believed only while its process is still
this installation's LP Ranger. The line says how to stop it:
`npm run gentle-stop` for the server, `kill -USR2` and its process id
for the headless bot.

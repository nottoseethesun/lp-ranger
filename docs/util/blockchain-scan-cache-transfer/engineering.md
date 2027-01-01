# The Blockchain Scan Cache Transfer Tool — Engineering Reference

How the blockchain scan cache transfer tool is built: its files, what it
carries and how that is defined, the transfer file, the version rule, an
import step by step, and its tests.

The tool carries LP Ranger's blockchain scan cache from one installation
to another of the same version, so the other need not read it from the
blockchain and the price services again. Using it is covered in
[`user-manual.md`](user-manual.md), and every command in
[`commands.md`](commands.md).

## Contents

- [Where It Lives](#where-it-lives)
- [What It Carries](#what-it-carries)
- [The Transfer File](#the-transfer-file)
- [The Same Version](#the-same-version)
- [An Import, Step by Step](#an-import-step-by-step)
- [Writing Outside Its Own Folder](#writing-outside-its-own-folder)
- [Tests](#tests)

## Where It Lives

The tool is one of the `util/` tools, in a folder of its own under
`util/end-user/`, the tools an operator runs. Its commands are
`npm run export-blockchain-scan-cache` and
`npm run import-blockchain-scan-cache`, or
`node util/end-user/blockchain-scan-cache-transfer export` and `import`:

| File | What it holds |
| ---- | ------------- |
| `index.js` | The entry point: the commands, declared with `commander`; the checks in their order, the version rule among them; and the two questions. |
| `transfer.js` | The work on an installation's files: what an export reads and the file it writes, what an import would clear and overwrite, and the import itself. |
| `transfer-file.js` | The transfer file: how it is packed, how it is opened, and the checks of its contents; which records it carries. |

What it shares with the
[settings and caches transfer tool](../settings-and-caches-transfer/engineering.md)
is in `util/end-user/_helpers.js`: the refusal while LP Ranger runs, with
its words; whether two versions are of one commit; how a given file is
read and a new one written; and what every command works with, which a
test replaces: the installation's folder and version, how a running
LP Ranger is found, how a question is asked, where lines go. That tool
also reads the scan cache folder as this one does (`readCacheFiles`,
transfer.js).

Its tests are in `util/test/blockchain-scan-cache-transfer.test.js`.

## What It Carries

What the tool carries is what `npm run clear-blockchain-scan-cache`
removes, and what a scan builds from it. Each part is read from where
LP Ranger defines it, never from a list kept in the tool:

- **The scan cache folder's files.** `clearScanCache` with `dryRun`
  names every file the command would remove: each file of
  `app-data/scan-cache/` and of the LP Position Accounting Ledgers'
  folder inside it (scripts/clear-blockchain-scan-cache.js). An export
  reads those an import takes (`readCacheFiles`), so a file LP Ranger
  never wrote, such as a Mac's `.DS_Store`, stays out of the transfer
  file. An import clears them all with the same function.
- **The records a scan builds** (`SCAN_BUILT_RECORD_KEYS`): the
  chain-derived records the command removes
  (`CHAIN_DERIVED_POSITION_KEYS`) that LP Ranger keeps
  (`RECORD_POSITION_KEYS`, src/lib/bot-config-keys.js), and
  `compoundHistory`, which a scan rebuilds whole and the command leaves.
  The other two records LP Ranger keeps, `lastCompoundAt` and
  `failedMoveGas`, are recorded by the running bot as they happen, and
  stay with their installation. A test fails when a record is added to
  `RECORD_POSITION_KEYS` until it is put on one side or the other.

The rebalance log is not carried. It is the bot's own record of what it
did, which no scan reproduces; a Rebalance entry's Activity Log figures
are kept on its event record in the scan cache, and travel with it.

## The Transfer File

The file is JSON, gzipped with Node's own `zlib`:

| Field | What it holds |
| ----- | ------------- |
| `kind` | `lp-ranger-blockchain-scan-cache`, which tells it from any other file. |
| `madeBy` | The commit of the version that wrote it, and its release tag when it has one. |
| `madeAt` | When, as an ISO time. |
| `files` | Each cache file: its path in the scan cache folder, with `/` between a folder and a name; its bytes, in base64; and their sha256. |
| `records` | Each position's records a scan builds, by position key. |

gzip's own check of the compressed bytes finds a file damaged on its way
between the installations. Opening a file takes two steps, so the
version can be checked first: `openTransferFile` finds that it is one;
`readTransferContents` checks the rest.

- **A path must stay inside the scan cache folder** (`isCachePath`): a
  bare name, or the ledgers' folder, a slash and a bare name. A bare name
  starts with a letter or a digit and holds only letters, digits, `.`,
  `_` and `-`, so no path climbs out of a folder or names one. A bare
  name that is the ledgers' folder's own is refused, so the folder can
  be made. A path given twice is refused.
- **Each file's bytes must match their sha256.**
- **The records must be ones a scan builds**, and pass the check
  LP Ranger makes of its records file at startup
  (`positionRecordsProblems`, src/lib/bot-config-checks.js), so an
  import cannot leave the installation unable to start.

## The Same Version

Two installations run the same version when they have the same commit,
known on both (`sameCommit`, `util/end-user/_helpers.js`). The commit is
the one LP Ranger reports at startup (`getBuildInfo`,
src/server/build-info.js): the one baked in by `npm run build`, which a
release carries, else git's. Git shortens a commit's hash by how large
the repository is, so one commit has fewer characters in a shallow clone
than in a whole one: two are the same when one starts with the other. A
development checkout counts as its commit, whatever it holds that is not
committed.

The rule is strict because a cache's layout can change between versions,
and an update clears the caches when it does (README, the update steps).
A transfer between versions would bring back what that update cleared.
The version is the import's first check of what it read; an export with
no version that can be told is refused, since no import could take its
file.

## An Import, Step by Step

1. **Read and open the file.** One that cannot be read, or is not a
   transfer file, ends the tool.
2. **The version** (`_sameVersionAsHere`, index.js). Another version
   ends the tool, naming both.
3. **LP Ranger running** (`runningPrograms`,
   scripts/delete-all-caches-and-logs.js): the server and the headless
   bot, each found by its PID file and believed only while that PID is
   still this installation's program. A process that cannot be told
   apart from one is refused as one.
4. **The file's contents**, as [The Transfer File](#the-transfer-file)
   says.
5. **The plan** (`planImport`), worked out without writing anything:
   what `clearScanCache` would remove, and how many positions have a
   chain-derived record, counted from the records file, since the
   command's own count loads the config, and that load copies the
   settings and records files to their backups; and what is in the way,
   each record the transfer carries of a kind the clear leaves that this
   installation holds for the same position with another value.
6. **The two questions** (`askTerminal`, the deletion script's, which
   answers nothing for an input that ends). The first is asked when
   there is anything to clear, the second when anything is in the way.
   Only `y` or `yes`, in any case, is yes.
7. **The import** (`applyImport`): `clearScanCache`, then
   `clearScanDerivedConfig`, whose load first copies the records file to
   `position-records.backup.json`; then each cache file, written whole,
   to a file beside it and renamed over it; then each position's
   records, laid over what the clear left of its slot, and the records
   file written whole.

## Writing Outside Its Own Folder

A tool under `util/` writes only in its own folder under `app-data/util/`
([`docs/engineering.md`, Utilities](../../engineering.md#utilities)). An
import writes into
`app-data/scan-cache/` and the records file, which is its purpose. The
exception is allowed on two conditions, both kept in `index.js`: the
tool refuses while LP Ranger runs, the server or the headless bot, so no
running program writes the same files; and it asks its questions before
it changes anything. An export writes only its transfer file, in
`app-data/util/blockchain-scan-cache-transfer/`.

## Tests

`util/test/blockchain-scan-cache-transfer.test.js` works in temp folders
of its own, one per installation, with stand-ins for a running
LP Ranger, the version and the answers:

- an export holds every file the clear removes, but for one LP Ranger
  never wrote, and each position's records a scan builds, and leaves the
  installation as it was; one with nothing to export, one while
  LP Ranger runs, and one whose version cannot be told write nothing;
- an import replaces the scan cache and the scan-built records, keeping
  the settings and the records only the bot records live, with the
  records as they were in the backup, and knows its own version's file
  however git shortened the commit;
- the questions, what each names, Enter or any answer but yes changing
  nothing, and each asked only when it has something to ask;
- the refusals: another version, before a running LP Ranger is looked
  for or anything is asked, and a version that cannot be told, the
  file's or the installation's; the server, the headless bot, or a process
  that cannot be told apart, running; a file that is not a transfer
  file, a checksum that does not match, a path outside the scan cache
  folder, a record no scan builds, and records the start-up check
  refuses;
- that every record LP Ranger keeps is either carried or recorded live
  only, and the paths `isCachePath` takes.

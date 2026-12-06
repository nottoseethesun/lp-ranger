/**
 * @file src/lib/migrate-app-config.js
 * @module migrateAppConfig
 * @description
 * Moves runtime files found at the project root (`.bot-config.json`,
 * `.wallet.json`, `api-keys.json`, `rebalance_log.json`) to their homes,
 * and deletes `.bot-config.backup.json` and `.bot-config.v1.json` there.
 *
 * Target layout (see "The app-config Directory" in docs/engineering.md
 * for the full explanation): per-operator runtime state lives under
 * `app-config/user-configurable/`; the rebalance log lives under
 * `app-data/`, the scan caches under `app-data/scan-cache/`; shipped
 * defaults live in `app-config/app-defaults-for-user-configurable/`.
 *
 * This module's `migrateAppConfig()` function is idempotent and safe:
 *
 *  - No such file at the root: does nothing at all and returns
 *    `{ moved: 0, skipped: 0, dropped: 0 }`.  Each source file is tested
 *    first, so a missing one skips before the `mkdirSync` for its
 *    destination — no directory is created on this path, and none needs
 *    to be, since the destination directories are tracked.
 *
 *  - A root file, and none at its destination: `fs.renameSync`s each
 *    file to its home, logs each move, returns
 *    `{ moved: N, skipped: 0, dropped: 0 }`.
 *
 *  - Conflict (a root file AND its destination exist): refuses to touch
 *    that file, logs a warning, returns `{ moved, skipped: >0, dropped }`.
 *    It never overwrites — the operator resolves it by hand.
 *
 *  - Drop list (`.bot-config.backup.json`, `.bot-config.v1.json`): a root
 *    copy is unlinked.  The backup snapshot is written again on the next
 *    config load; nothing reads the other.
 *
 * It does not move an `app-config/.bot-config.json` into
 * `app-config/user-configurable/`.
 *
 * `fs.renameSync` is atomic within a single filesystem, so there is no
 * partial-move window where a file could be lost.
 */

"use strict";

const { log } = require("./log");
const fs = require("fs");
const path = require("path");

/*- Files we migrate from the project root.  Destinations are expressed
 *  relative to the project base; `app-config/user-configurable/...` and
 *  `app-data/...` are the only two destination roots. */
const _MIGRATIONS = [
  {
    src: ".bot-config.json",
    dest: path.join("app-config", "user-configurable", "bot-config.json"),
  },
  {
    src: ".wallet.json",
    dest: path.join("app-config", "user-configurable", "wallet.json"),
  },
  {
    src: "api-keys.json",
    dest: path.join("app-config", "user-configurable", "api-keys.json"),
  },
  {
    src: "rebalance_log.json",
    dest: path.join("app-data", "rebalance_log.json"),
  },
];

/*- Root files with no destination, unlinked.
 *  `.bot-config.backup.json` is written again on the next config load;
 *  nothing reads `.bot-config.v1.json`. */
const _DROP = [".bot-config.backup.json", ".bot-config.v1.json"];

/**
 * Move runtime files found at the project root into their homes.
 * Idempotent.
 *
 * Iterates over the known file names. For each entry in `_MIGRATIONS`:
 *
 *  - If the source does not exist → skip.
 *  - If the source exists and the destination does not → make the
 *    destination's folder if it is missing, then `renameSync` the file.
 *  - If both exist → log a warning and leave both files in place.
 *
 * For each entry in `_DROP`: if the file exists, unlink it.
 *
 * Prints `[migrate]` log lines for every action so the operator can see
 * exactly what happened during a server or bot restart.
 *
 * @param {string} [cwd=process.cwd()]  Base directory (overridable for tests).
 * @returns {{ moved: number, skipped: number, dropped: number }}  Migration summary.
 */
function migrateAppConfig(cwd) {
  const base = cwd || process.cwd();

  let moved = 0;
  let skipped = 0;
  let dropped = 0;

  for (const m of _MIGRATIONS) {
    const src = path.join(base, m.src);
    const dest = path.join(base, m.dest);
    if (!fs.existsSync(src)) continue;
    if (fs.existsSync(dest)) {
      log.warn(
        "[migrate] REFUSING %s — both root and %s exist; leaving root file in place for manual inspection",
        m.src,
        m.dest,
      );
      skipped++;
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(src, dest);
    log.info("[migrate] moved %s → %s", m.src, m.dest);
    moved++;
  }

  for (const f of _DROP) {
    const src = path.join(base, f);
    if (!fs.existsSync(src)) continue;
    fs.unlinkSync(src);
    log.info("[migrate] deleted %s from the project root", f);
    dropped++;
  }

  return { moved, skipped, dropped };
}

module.exports = { migrateAppConfig, _MIGRATIONS, _DROP };

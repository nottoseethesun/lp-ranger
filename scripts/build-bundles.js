/**
 * @file scripts/build-bundles.js
 * @description Bundles the browser's scripts with esbuild, one bundle per
 *   page, then writes the web client the server sends: the last part of a
 *   build (scripts/build.js).
 *
 *   The two bundles are the dashboard's (`src/client/web/js/dashboard-init.js`)
 *   and the User Manual's
 *   (`src/client/web/js/dashboard-manual-figures.js`). The server lets a
 *   browser keep any script for a year, so a page must load each of its
 *   scripts by a name new to the build. A module a page loaded on its own
 *   would bring imports whose names no build changes; one bundle per page
 *   puts every module behind one stamped name. esbuild writes nothing
 *   itself: `writeWebClient` (scripts/cache-bust.js) writes both bundles,
 *   the pages and every file they ask for, under one stamp, into
 *   `src/client/web/dist/`.
 *
 *   Some front-end files are made from others, as the User Manual's shared
 *   text is, so they are made again before each build. Asked to watch, it
 *   builds again whenever a file the front end is made from changes, and a
 *   reloaded tab shows the edit, whichever file it was made to.
 */

"use strict";

const path = require("path");
const esbuild = require("esbuild");
const { LAYOUT_FILES } = require("./build-ui-tokens");
const {
  SOURCE,
  sourceFiles,
  sourceFolders,
  writeWebClient,
} = require("./cache-bust");

/** Each bundle by its name, with the module it starts from. */
const BUNDLES = {
  bundle: path.join(SOURCE, "js", "dashboard-init.js"),
  "manual-figures": path.join(SOURCE, "js", "dashboard-manual-figures.js"),
};

/** The dashboard's first module, which no import names. */
const DASHBOARD_ENTRY = /[\\/]dashboard-init\.js$/;

const OPTIONS = {
  entryPoints: BUNDLES,
  outdir: "js",
  write: false,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  logLevel: "info",
};

/**
 * What esbuild is to watch besides the scripts it bundles: the other
 * sources, which the server sends only as a build copies them; their
 * folders, where a file can be added; and the files the layout settings
 * are read from. esbuild finds every other file by itself, the help's
 * shared text included, since a script it bundles imports it.
 * @returns {{watchFiles: string[], watchDirs: string[]}}
 */
function _alsoWatched() {
  const inSource = (entry) => path.join(SOURCE, entry);
  return {
    watchFiles: [...sourceFiles().map(inSource), ...LAYOUT_FILES],
    watchDirs: sourceFolders().map(inSource),
  };
}

/**
 * The esbuild plugin that makes each build the whole web client's. Before
 * the bundles are built, it makes the front-end files that are made from
 * others. Once they are built, it writes the web client, by a new stamp.
 * A build that fails, at either end or between, writes nothing, and leaves
 * the last one in place. esbuild reports what went wrong as the build's
 * error, and when watching goes on watching.
 * @param {() => Promise<void>} generate  Makes the generated files.
 * @param {Function} write  Writes the web client, given the stamp and the
 *   scripts.
 * @returns {object}
 */
function _wholeWebClient(generate, write) {
  return {
    name: "whole-web-client",
    setup(build) {
      /*-
       *  The step that failed has said why in the terminal. Given to esbuild
       *  as text, its error adds one line there; thrown, it would add this
       *  code and a stack trace, and hide the reason.
       */
      build.onStart(async () => {
        try {
          await generate();
          return null;
        } catch (err) {
          return { errors: [{ text: err.message }] };
        }
      });
      build.onResolve({ filter: DASHBOARD_ENTRY }, (entry) => ({
        path: entry.path,
        ..._alsoWatched(),
      }));
      build.onEnd((result) => {
        if (result.errors.length > 0) return;
        const scripts = result.outputFiles.map((file) => [
          `js/${path.basename(file.path)}`,
          file.text,
        ]);
        write(Date.now(), Object.fromEntries(scripts));
      });
    },
  };
}

/**
 * Build the web client once, or keep building it as its sources change.
 * @param {boolean} watch  Whether to go on watching after the first build.
 * @param {() => Promise<void>} generate  Makes the front-end files that are
 *   made from others; run before each build.
 * @param {object} [bundler]  esbuild, unless a test passes its own.
 * @param {Function} [write]  Writes the web client; `writeWebClient`
 *   unless a test passes its own.
 * @returns {Promise<boolean>}  Settles once the first build has ended, with
 *   whether it was written. A single build that fails rejects instead;
 *   watching goes on, to build once the fault is put right.
 */
async function buildBundles(
  watch,
  generate,
  bundler = esbuild,
  write = writeWebClient,
) {
  const first = Promise.withResolvers();
  /*-
   *  After the writer, so that it sees what the writer threw. Only the
   *  first build settles the promise.
   */
  const tellFirst = {
    name: "tell-first-build",
    setup: (build) =>
      build.onEnd((result) => first.resolve(result.errors.length === 0)),
  };
  const plugins = [_wholeWebClient(generate, write), tellFirst];
  if (watch) await (await bundler.context({ ...OPTIONS, plugins })).watch();
  else await bundler.build({ ...OPTIONS, plugins });
  return first.promise;
}

module.exports = { buildBundles };

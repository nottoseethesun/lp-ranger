"use strict";

/**
 * @file src/lib/build-stamp.js
 * @description The build's stamp in the name of a file of the web client.
 *   The server lets a browser keep any file but a page for a year, so each
 *   build gives every other file a new name: `css/style.css` is written,
 *   and asked for, as `css/style.v<stamp>.css`. The stamp is the build's
 *   time, in milliseconds.
 *
 *   The build names the files, and puts those names in the pages and the
 *   stylesheets (`scripts/cache-bust.js`). A name a script holds is worked
 *   out in the browser (`src/client/web/js/dashboard-asset-url.js`), with
 *   the stamp the build wrote over `STAMP_PLACE` in the script. Both take
 *   the format from here.
 */

/** What a script's source holds where its build's stamp goes. */
const STAMP_PLACE = "__BUILD_STAMP__";

/**
 * A file's name with a build's stamp in it, before the extension.
 * @param {string} file  The file's plain name, or a path or url ending
 *   in it.
 * @param {number|string} stamp
 * @returns {string}
 */
function addStamp(file, stamp) {
  return file.replace(/(?=\.[^./]+$)/, `.v${stamp}`);
}

/**
 * The stamp a file's name carries.
 * @param {string} file  The file's name, or a path or url ending in it.
 * @returns {number|null} Null when the name carries none.
 */
function stampOf(file) {
  const found = /\.v(\d+)\.[^./]+$/.exec(file);
  return found === null ? null : Number(found[1]);
}

module.exports = { STAMP_PLACE, addStamp, stampOf };

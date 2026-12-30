"use strict";

/**
 * @file scripts/_write-if-changed.js
 * @description Writes a file the build makes, unless it already holds the
 *   same text. `npm run build-and-start` and `npm run build:watch` build
 *   again when a front-end file changes, and a file written over counts as
 *   changed even when its text is the same. Each build makes these files
 *   again, so two watches at once would otherwise set each other off
 *   without end, and `npm run lint`, which makes them too, would set off a
 *   build each time. The leading underscore marks a helper, not a command.
 */

const fs = require("fs");

/**
 * Write `text` to `file`, unless that is what it holds.
 * @param {string} file
 * @param {string} text
 * @returns {boolean} Whether the file was written.
 */
function writeIfChanged(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text)
    return false;
  fs.writeFileSync(file, text);
  return true;
}

module.exports = { writeIfChanged };

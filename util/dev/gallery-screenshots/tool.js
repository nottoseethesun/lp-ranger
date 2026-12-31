"use strict";

/**
 * @file util/dev/gallery-screenshots/tool.js
 * @description
 * The gallery tool's own command and folder, which its other files name
 * in what they print and in where they write.
 */

const path = require("node:path");

/** How the tool is run. */
const TOOL_COMMAND = "npm run create-gallery-screenshots";

/** The tool's folder, from the checkout's root. It writes nowhere else. */
const TOOL_FOLDER = path.join("app-data", "util", "gallery-screenshots");

module.exports = { TOOL_COMMAND, TOOL_FOLDER };

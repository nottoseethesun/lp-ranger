/**
 * @file scripts/build-api-doc.js
 * @description Builds the API reference, where a developer reads and tries
 *   the server's HTTP routes: a step of every full build (scripts/build.js),
 *   and the first thing `npm run api-doc` does (scripts/api-doc.js), which
 *   then serves what this writes.
 *
 *   It writes three files into `tmp/api-doc/`: the spec, from
 *   `docs/openapi.json`; the script that shows it, Scalar's standalone
 *   bundle from `@scalar/api-reference`; and the page that loads both. A
 *   spec that is not valid JSON fails the build, which names the file.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { log } = require("../src/lib/log");

const ROOT = path.join(__dirname, "..");

/** Where the reference is written. Gitignored, like the rest of tmp/. */
const OUT_DIR = path.join(ROOT, "tmp", "api-doc");

const SPEC = path.join(ROOT, "docs", "openapi.json");

// Scalar's package.json has an `exports` field that deliberately doesn't
// expose internal paths, so `require.resolve('@scalar/api-reference/package.json')`
// fails with ERR_PACKAGE_PATH_NOT_EXPORTED. Use a direct filesystem path
// from the project root instead — the standalone bundle lives at a stable
// well-known path inside the package.
const SCALAR_JS = path.join(
  ROOT,
  "node_modules",
  "@scalar",
  "api-reference",
  "dist",
  "browser",
  "standalone.js",
);

// Scalar's standalone bundle registers a <script id="api-reference"> hook
// that initialises the viewer when the bundle loads. `data-url` points at
// the OpenAPI spec; `data-configuration` carries runtime options as JSON.
// `theme: 'purple'` is Scalar's default dark palette — the `darkMode: true`
// flag forces dark even on light-mode OSes.
const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>LP Ranger API Reference</title>
  </head>
  <body>
    <script
      id="api-reference"
      data-url="/openapi.json"
      data-configuration='{"darkMode":true,"hideDarkModeToggle":false}'
    ></script>
    <script src="/scalar-standalone.js"></script>
  </body>
</html>`;

/**
 * Write the API reference.
 * @param {string} [outDir]  The folder to write.
 * @param {string} [specFile]  The spec it shows.
 */
function buildApiDoc(outDir = OUT_DIR, specFile = SPEC) {
  const spec = fs.readFileSync(specFile, "utf8");
  try {
    JSON.parse(spec);
  } catch (err) {
    throw new Error(`${path.relative(ROOT, specFile)}: ${err.message}`, {
      cause: err,
    });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "openapi.json"), spec);
  fs.copyFileSync(SCALAR_JS, path.join(outDir, "scalar-standalone.js"));
  fs.writeFileSync(path.join(outDir, "index.html"), INDEX_HTML);
}

if (require.main === module) {
  try {
    buildApiDoc();
    log.info(
      "[build-api-doc] API reference written to %s; npm run api-doc shows it",
      path.relative(ROOT, OUT_DIR),
    );
  } catch (err) {
    log.error("[build-api-doc] %s", err.message);
    process.exit(1);
  }
}

module.exports = { OUT_DIR, buildApiDoc };

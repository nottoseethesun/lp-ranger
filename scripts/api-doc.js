/**
 * @file scripts/api-doc.js
 * @description Local API reference server for LP Ranger.
 *   Builds the reference (scripts/build-api-doc.js), then serves it: the
 *   OpenAPI spec at `/openapi.json`, and the page that renders it with
 *   Scalar. Scalar has a native dark theme that matches the rest of LP
 *   Ranger's palette out of the box. Start with: `npm run api-doc`.
 *
 *   Each request reads the built files, so once a full build has written
 *   them again, reloading the page shows the new reference.
 *
 *   Port 5556, chosen to stay clear of the dashboard's 5555 so both can
 *   run at once.
 */

"use strict";

const { log } = require("../src/lib/log");
const { once } = require("events");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { OUT_DIR, buildApiDoc } = require("./build-api-doc");

const PORT = 5556;

const HTML = "text/html; charset=utf-8";

/** Each path the server answers, with the built file it sends and its type. */
const ROUTES = {
  "/": ["index.html", HTML],
  "/index.html": ["index.html", HTML],
  "/openapi.json": ["openapi.json", "application/json; charset=utf-8"],
  "/scalar-standalone.js": [
    "scalar-standalone.js",
    "application/javascript; charset=utf-8",
  ],
};

/**
 * Build the reference, then serve it, to this computer alone.
 * @param {number} port
 * @param {string} [dir]  The folder it is built into.
 * @returns {Promise<http.Server>}  The server, once it is listening.
 */
async function serveApiDoc(port, dir = OUT_DIR) {
  buildApiDoc(dir);
  const server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (!Object.hasOwn(ROUTES, url)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const [file, type] = ROUTES[url];
    res.writeHead(200, { "Content-Type": type });
    fs.createReadStream(path.join(dir, file)).pipe(res);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

if (require.main === module)
  serveApiDoc(PORT)
    .then(() => log.info(`LP Ranger API Reference: http://localhost:${PORT}`))
    .catch((err) => {
      log.error("[api-doc] %s", err.message);
      process.exit(1);
    });

module.exports = { serveApiDoc };

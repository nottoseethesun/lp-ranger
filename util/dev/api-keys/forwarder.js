"use strict";

/**
 * @file util/dev/api-keys/forwarder.js
 * @description
 * Sends a request on to a price service with the service's api key
 * added, so a developer, or a program working for one, can see what the
 * service answers to a keyed request without ever holding the key.
 *
 * The forwarder is a small http server on this machine alone
 * (127.0.0.1). It holds the opened keys in its own memory. A request to
 * it names a target, then a path: `/dextools/standard/v2/blockchain`.
 * The forwarder finds the target (./key-services.js), puts the path
 * after the target's address, adds the key in the target's header, asks
 * the service, and gives back the status and the body it answered with.
 * The key goes only in a header, so no url it prints holds one.
 *
 * It sends on little, on purpose:
 *
 * - only a read (`GET`), so nothing at a service can be changed through
 *   it;
 * - only to a target it knows, and only below that target's address, so
 *   a key reaches no other host;
 * - only for a request that carries the access word made as it started,
 *   which the session file hands to its owner (./session-file.js). A web
 *   page open in a browser on this machine can send a request to a local
 *   port, but cannot read that file.
 *
 * It ends by itself after a spell with no request, and the keys go with
 * the process. The tool's `serve` command (./index.js) starts it.
 */

const http = require("http");
const crypto = require("crypto");
const { replyForLog } = require("../../../src/lib/http-error-reply");

/** The header a request carries the access word in. */
const ACCESS_HEADER = "x-api-keys-access";

/** The forwarder listens on this machine alone. */
const FORWARDER_HOST = "127.0.0.1";

/** The headers of a service's answer that are passed back. */
const _PASSED_BACK = Object.freeze(["content-type", "retry-after"]);

/**
 * Answer a request with a status and a JSON body of the forwarder's own.
 *
 * @param {http.ServerResponse} res
 * @param {number} status
 * @param {string} error  What was wrong, for the body.
 */
function _refuse(res, status, error) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error }));
}

/**
 * Whether a request carries the access word, compared in a time that
 * does not depend on where two words differ.
 *
 * @param {http.IncomingMessage} req
 * @param {string} accessWord  The word made as the forwarder started.
 * @returns {boolean}
 */
function _hasAccess(req, accessWord) {
  const given = req.headers[ACCESS_HEADER];
  if (typeof given !== "string") return false;
  const sent = Buffer.from(given);
  const made = Buffer.from(accessWord);
  return sent.length === made.length && crypto.timingSafeEqual(sent, made);
}

/**
 * Split a request's url into the target it names and the rest: the path
 * below the target, with its query.
 *
 * @param {string} url  Such as "/dextools/standard/v2/blockchain?sort=name".
 * @returns {{name: string, rest: string}}  For that url, "dextools" and
 *   "/standard/v2/blockchain?sort=name".
 */
function _split(url) {
  const end = url.indexOf("/", 1);
  const query = url.indexOf("?");
  const cut = end === -1 || (query !== -1 && query < end) ? query : end;
  return cut === -1
    ? { name: url.slice(1), rest: "" }
    : { name: url.slice(1, cut), rest: url.slice(cut) };
}

/**
 * The url a request is sent on to: the target's address, then the rest
 * of the request's own. A path that climbs out of the target's address
 * ("..") gives none, so a key is sent nowhere but below it.
 *
 * @param {{base: string}} target
 * @param {string} rest  The path below the target, with its query.
 * @returns {URL|null}
 */
function _upstreamUrl(target, rest) {
  let url;
  try {
    url = new URL(`${target.base}${rest}`);
  } catch {
    return null;
  }
  const below = url.href === target.base || url.href.startsWith(target.base);
  const next = url.href.charAt(target.base.length);
  return below && (next === "" || next === "/" || next === "?") ? url : null;
}

/**
 * Send one request on, and answer it with what the service answered.
 *
 * @param {object} o  The forwarder's parts (`startForwarder`), with the
 *   access word.
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @returns {Promise<void>}
 */
async function _forward(o, req, res) {
  if (req.method !== "GET")
    return _refuse(res, 405, "Only a read (GET) is sent on.");
  if (!_hasAccess(req, o.accessWord))
    return _refuse(
      res,
      403,
      `Send the session's access word in the ${ACCESS_HEADER} header.`,
    );
  const { name, rest } = _split(req.url);
  if (!Object.hasOwn(o.targets, name))
    return _refuse(
      res,
      404,
      `No target is named ${JSON.stringify(name)}; the targets are ${Object.keys(o.targets).join(", ")}.`,
    );
  const target = o.targets[name];
  if (!o.keys.has(target.service))
    return _refuse(res, 409, `No ${target.service} api key is saved.`);
  const url = _upstreamUrl(target, rest);
  if (url === null)
    return _refuse(res, 400, "That path does not stay below the target.");
  const upstream = await o.fetch(url, {
    method: "GET",
    headers: {
      accept: "application/json",
      [target.header]: o.keys.get(target.service),
    },
    redirect: "manual",
  });
  const body = await upstream.text();
  const headers = {};
  for (const header of _PASSED_BACK) {
    const value = upstream.headers.get(header);
    if (value !== null) headers[header] = value;
  }
  res.writeHead(upstream.status, headers);
  res.end(body);
  /*- An error's reply is told too, the key taken out of it
   *  (src/lib/http-error-reply.js). */
  const said = upstream.ok
    ? ""
    : `, its reply: ${replyForLog(body, [o.keys.get(target.service)])}`;
  o.say(`GET ${name}${rest} → ${upstream.status}${said}`);
}

/**
 * Start a forwarder.
 *
 * @param {object} o
 * @param {Map<string, string>} o.keys  The opened keys, by service.
 * @param {Object<string, {service: string, base: string, header: string}>} o.targets
 *   Where requests may be sent on to, by name (./key-services.js).
 * @param {number} o.idleMs  How long it runs with no request before it
 *   ends.
 * @param {Function} o.fetch  Asks a service; `fetch` unless a test gives
 *   a stand-in.
 * @param {(line: string) => void} o.say  Prints one line per request
 *   sent on.
 * @param {number} [o.port]  The port; any free one unless given.
 * @returns {Promise<{host: string, port: number, accessWord: string,
 *   close: (why: string) => void, ended: Promise<string>}>}
 *   The address and the port it listens on, the access word a request
 *   must carry, `close` to end it, and `ended`, which settles once it
 *   has, with why: "idle", or the word `close` was given.
 */
function startForwarder(o) {
  const parts = {
    ...o,
    accessWord: crypto.randomBytes(24).toString("hex"),
  };
  let idleTimer = null;
  let settleEnded;
  const ended = new Promise((resolve) => {
    settleEnded = resolve;
  });
  const server = http.createServer((req, res) => {
    restartIdleTimer();
    _forward(parts, req, res).catch((error) => {
      if (res.headersSent) res.end();
      else _refuse(res, 502, `The request was not sent on: ${error.message}`);
    });
  });
  const close = (why) => {
    clearTimeout(idleTimer);
    server.close(() => settleEnded(why));
    server.closeAllConnections();
  };
  function restartIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => close("idle"), o.idleMs);
  }
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port ?? 0, FORWARDER_HOST, () => {
      restartIdleTimer();
      const listening = server.address();
      resolve({
        host: listening.address,
        port: listening.port,
        accessWord: parts.accessWord,
        close,
        ended,
      });
    });
  });
}

module.exports = {
  ACCESS_HEADER,
  FORWARDER_HOST,
  startForwarder,
  _split,
  _upstreamUrl,
};

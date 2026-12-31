"use strict";

/**
 * @file util/dev/gallery-screenshots/chrome.js
 * @description
 * A headless Chrome for the gallery tool, worked over Chrome's DevTools
 * protocol through Node's own WebSocket.
 *
 * `launchChrome` starts Chrome with a profile folder of the tool's own,
 * made empty first, so nothing of the developer's browser is read or
 * changed. Chrome writes the port it listens on into that folder, and
 * the tool connects there. `openPage` opens one tab of a given size and
 * gives back what a picture needs of it: go to an address, run an
 * expression in the page, click with the mouse, and take a picture of
 * the window or of a part of what it shows.
 *
 * Every call to Chrome is a message with a number, and the answer
 * carries the same number (`Connection`).
 */

const fs = require("node:fs");
const path = require("node:path");

/**
 * What Chrome is started with, before the profile folder and the page.
 * The last four keep Chrome from fetching what no picture uses: its own
 * components, its default apps, the data of its background services and
 * the Optimization Guide's. On an empty profile folder Chrome fetches
 * well over a hundred megabytes of them otherwise, at every start.
 */
const CHROME_FLAGS = [
  "--headless=new",
  "--remote-debugging-port=0",
  "--no-first-run",
  "--no-default-browser-check",
  "--hide-scrollbars",
  "--mute-audio",
  "--disable-component-update",
  "--disable-default-apps",
  "--disable-background-networking",
  "--disable-features=OptimizationHints",
];

/** The file Chrome writes its port into, in its profile folder. */
const _PORT_FILE = "DevToolsActivePort";

/** How long Chrome is given to write its port, in milliseconds. */
const _START_WAIT_MS = 30000;

/** How often a wait looks again, in milliseconds. */
const _LOOK_EVERY_MS = 250;

/** What a call fails with once the connection to Chrome is closed. */
const CLOSED = "Chrome closed the connection.";

/**
 * Chrome's own address for the DevTools protocol, from the file it
 * writes: the port on the first line, the path on the second.
 *
 * @param {string} text  The file's text.
 * @returns {string|null} The address, or null while the file is not whole.
 */
function devToolsAddress(text) {
  const [port, browserPath] = text.split("\n").map((line) => line.trim());
  if (!/^[0-9]+$/.test(port ?? "") || !(browserPath ?? "").startsWith("/"))
    return null;
  return `ws://127.0.0.1:${port}${browserPath}`;
}

/**
 * One connection to Chrome: each call is sent with a number and settles
 * when the answer with that number comes.
 */
class Connection {
  /**
   * @param {WebSocket} socket  Open already.
   */
  constructor(socket) {
    this._socket = socket;
    this._nextId = 1;
    this._waiting = new Map();
    this._closed = false;
    socket.addEventListener("message", (event) => this._onMessage(event.data));
    socket.addEventListener("close", () => this._onClose());
  }

  /**
   * Settle the call a message answers. A message with no number is an
   * event of Chrome's, which the tool does not use.
   * @param {string} data
   */
  _onMessage(data) {
    const message = JSON.parse(data);
    const waiting = this._waiting.get(message.id);
    if (waiting === undefined) return;
    this._waiting.delete(message.id);
    if (message.error) waiting.reject(new Error(message.error.message));
    else waiting.resolve(message.result);
  }

  /** Fail every call still waiting, and every later one: Chrome has gone. */
  _onClose() {
    this._closed = true;
    for (const waiting of this._waiting.values())
      waiting.reject(new Error(CLOSED));
    this._waiting.clear();
  }

  /**
   * Call one method of the DevTools protocol.
   *
   * @param {string} method
   * @param {object} [params]
   * @param {string} [sessionId]  The tab's session, for a call to a tab.
   * @returns {Promise<object>} The method's result. It fails when the
   *   connection is closed, before the call or while it waits.
   */
  call(method, params = {}, sessionId = undefined) {
    if (this._closed) return Promise.reject(new Error(CLOSED));
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._waiting.set(id, { resolve, reject });
      this._socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  /** Close the connection. */
  close() {
    this._onClose();
    this._socket.close();
  }
}

/**
 * Connect to Chrome's DevTools address.
 *
 * @param {string} address
 * @param {typeof WebSocket} WebSocketClass
 * @returns {Promise<Connection>}
 */
function _connect(address, WebSocketClass) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocketClass(address);
    socket.addEventListener("open", () => resolve(new Connection(socket)));
    socket.addEventListener("error", () =>
      reject(new Error("Chrome's DevTools address did not answer.")),
    );
  });
}

/**
 * Start a headless Chrome on an empty profile folder and connect to it.
 *
 * @param {object} run  The tool's run (./index.js `_runOf`).
 * @param {object} with_
 * @param {string} with_.program     The Chrome to start.
 * @param {string} with_.profileDir  Its profile folder, emptied first.
 * @returns {Promise<{connection: Connection, close: () => void}>}
 * @throws {Error} When Chrome does not start, writes no port in time, or
 *   does not answer at its address. A Chrome that was started is stopped
 *   before the error is thrown.
 */
async function launchChrome(run, { program, profileDir }) {
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const args = [
    ...CHROME_FLAGS,
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ];
  const child = run.spawn(program, args, { stdio: "ignore" });
  let failure = null;
  child.once("error", (error) => {
    failure = new Error(`${program} could not be started: ${error.message}`);
  });
  child.once("exit", (code) => {
    failure = failure ?? new Error(`${program} ended early (code ${code}).`);
  });
  const portFile = path.join(profileDir, _PORT_FILE);
  const until = run.now() + _START_WAIT_MS;
  let address = null;
  while (address === null) {
    if (failure !== null) throw failure;
    if (run.now() >= until) {
      child.kill();
      throw new Error(`${program} did not say where it listens.`);
    }
    if (fs.existsSync(portFile))
      address = devToolsAddress(fs.readFileSync(portFile, "utf8"));
    if (address === null) await run.sleep(_LOOK_EVERY_MS);
  }
  let connection;
  try {
    connection = await _connect(address, run.WebSocket);
  } catch (error) {
    child.kill();
    throw error;
  }
  return {
    connection,
    close: () => {
      connection.close();
      child.kill();
    },
  };
}

/**
 * Run an expression in a tab and give back its value.
 *
 * @param {Connection} connection
 * @param {string} sessionId
 * @param {string} expression  JavaScript; a promise is waited for.
 * @returns {Promise<any>} The value, as JSON carries it.
 * @throws {Error} When the expression throws in the page.
 */
async function _evaluate(connection, sessionId, expression) {
  const answer = await connection.call(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (answer.exceptionDetails) {
    const thrown = answer.exceptionDetails.exception;
    const what = thrown?.description ?? answer.exceptionDetails.text;
    throw new Error(`In the page: ${what}`);
  }
  return answer.result.value;
}

/**
 * Open one tab of a given size.
 *
 * @param {Connection} connection
 * @param {object} with_
 * @param {number} with_.width   The window's width, in CSS pixels.
 * @param {number} with_.height  Its height.
 * @param {string} [with_.beforeLoad]  JavaScript run in each page before
 *   the page's own scripts.
 * @returns {Promise<object>} The tab: `goto` an address, `evaluate` an
 *   expression in the page, `clickAt` a point, take a `picture`, and
 *   `close`.
 */
async function openPage(connection, { width, height, beforeLoad }) {
  const { targetId } = await connection.call("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await connection.call("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const call = (method, params) => connection.call(method, params, sessionId);
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  if (beforeLoad !== undefined)
    await call("Page.addScriptToEvaluateOnNewDocument", { source: beforeLoad });
  return {
    goto: (url) => call("Page.navigate", { url }),
    evaluate: (expression) => _evaluate(connection, sessionId, expression),
    /**
     * Click with the mouse at a point of the window: move there, press
     * the left button and let it go, as a hand does.
     * @param {number} x  From the window's left edge, in CSS pixels.
     * @param {number} y  From its top edge.
     */
    clickAt: async (x, y) => {
      const press = { x, y, button: "left", clickCount: 1 };
      await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await call("Input.dispatchMouseEvent", {
        type: "mousePressed",
        ...press,
      });
      await call("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        ...press,
      });
    },
    /**
     * Take a picture: of the window as it is scrolled, or of one part of
     * what the window shows, given in the page's own coordinates.
     * @param {{x: number, y: number, width: number, height: number}} [part]
     * @returns {Promise<Buffer>} The png.
     */
    picture: async (part = undefined) => {
      const params = { format: "png" };
      if (part !== undefined) params.clip = { ...part, scale: 1 };
      const { data } = await call("Page.captureScreenshot", params);
      return Buffer.from(data, "base64");
    },
    close: () => connection.call("Target.closeTarget", { targetId }),
  };
}

module.exports = {
  CHROME_FLAGS,
  CLOSED,
  Connection,
  devToolsAddress,
  launchChrome,
  openPage,
};

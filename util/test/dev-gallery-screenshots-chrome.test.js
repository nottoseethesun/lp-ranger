"use strict";

/**
 * @file util/test/dev-gallery-screenshots-chrome.test.js
 * @description The gallery tool's hold on Chrome
 *   (util/dev/gallery-screenshots/chrome.js): the address Chrome writes,
 *   the numbered calls over one connection, the start of a headless
 *   Chrome on an empty profile folder, and what a tab is asked to do.
 *
 *   No Chrome runs here. The socket, the started program and the clock
 *   are stand-ins the test hands in, and the profile folder is one of the
 *   test's own.
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  CHROME_FLAGS,
  CLOSED,
  Connection,
  devToolsAddress,
  launchChrome,
  openPage,
} = require("../dev/gallery-screenshots/chrome");

/**
 * A stand-in for a WebSocket: it keeps what is sent, and the test makes
 * its events happen.
 *
 * @returns {object} With `sent`, `closed`, `emit` and `answer`.
 */
function fakeSocket() {
  const listeners = { open: [], message: [], close: [], error: [] };
  const socket = {
    sent: [],
    closed: 0,
    addEventListener: (type, listener) => listeners[type].push(listener),
    send: (text) => socket.sent.push(JSON.parse(text)),
    close: () => {
      socket.closed += 1;
    },
    emit: (type, event = {}) => {
      for (const listener of listeners[type]) listener(event);
    },
    answer: (message) =>
      socket.emit("message", { data: JSON.stringify(message) }),
  };
  return socket;
}

/**
 * A stand-in for the connection a tab is opened on: it keeps every call
 * and answers each from the test's table.
 *
 * @param {object} [answers]  By method: the result, or a function of the
 *   call's params giving it.
 * @returns {object} With `calls`.
 */
function fakeConnection(answers = {}) {
  const connection = {
    calls: [],
    call: async (method, params, sessionId) => {
      connection.calls.push({ method, params, sessionId });
      const answer = answers[method];
      return typeof answer === "function" ? answer(params) : (answer ?? {});
    },
  };
  return connection;
}

describe("gallery tool: the address Chrome writes", () => {
  it("is read from the port on the first line and the path on the second", () => {
    assert.equal(
      devToolsAddress("40123\n/devtools/browser/abc-123\n"),
      "ws://127.0.0.1:40123/devtools/browser/abc-123",
    );
  });

  it("is none while the file is not whole", () => {
    for (const text of ["", "40123", "40123\n", "port\n/devtools/browser/a"])
      assert.equal(devToolsAddress(text), null, JSON.stringify(text));
  });
});

describe("gallery tool: calls over one connection to Chrome", () => {
  it("are sent with a number each, and settled by the answer with it", async () => {
    const socket = fakeSocket();
    const connection = new Connection(socket);
    const first = connection.call("Page.enable", {}, "session-1");
    const second = connection.call("Page.navigate", { url: "about:blank" });
    assert.deepEqual(socket.sent, [
      { id: 1, method: "Page.enable", params: {}, sessionId: "session-1" },
      { id: 2, method: "Page.navigate", params: { url: "about:blank" } },
    ]);
    socket.answer({ id: 2, result: { frameId: "f" } });
    socket.answer({ id: 1, result: { done: true } });
    assert.deepEqual(await first, { done: true });
    assert.deepEqual(await second, { frameId: "f" });
  });

  it("fail with Chrome's own words when Chrome refuses one", async () => {
    const socket = fakeSocket();
    const call = new Connection(socket).call("No.suchMethod");
    socket.answer({
      id: 1,
      error: { message: "'No.suchMethod' wasn't found" },
    });
    await assert.rejects(call, /'No\.suchMethod' wasn't found/);
  });

  it("are not settled by an event of Chrome's, which has no number", async () => {
    const socket = fakeSocket();
    const call = new Connection(socket).call("Page.enable");
    socket.answer({ method: "Page.loadEventFired", params: {} });
    socket.answer({ id: 1, result: { late: true } });
    assert.deepEqual(await call, { late: true });
  });

  it("fail when Chrome closes the connection, those waiting and those after", async () => {
    const socket = fakeSocket();
    const connection = new Connection(socket);
    const waiting = connection.call("Page.enable");
    socket.emit("close");
    await assert.rejects(waiting, { message: CLOSED });
    await assert.rejects(connection.call("Page.enable"), { message: CLOSED });
    assert.equal(socket.sent.length, 1);
  });

  it("fail when the tool closes the connection, and the socket is closed", async () => {
    const socket = fakeSocket();
    const connection = new Connection(socket);
    const waiting = connection.call("Page.enable");
    connection.close();
    await assert.rejects(waiting, { message: CLOSED });
    await assert.rejects(connection.call("Page.enable"), { message: CLOSED });
    assert.equal(socket.closed, 1);
  });
});

describe("gallery tool: starting a headless Chrome", () => {
  let dir;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-chrome-"));
  });

  after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /**
   * The seams `launchChrome` takes, with a clock the waits move on.
   *
   * @param {object} with_
   * @param {(child: EventEmitter, sleeps: number) => void} with_.onSleep
   *   What happens at each wait.
   * @param {string} [with_.socketEvent]  The socket's first event.
   * @returns {object} The run, with `spawned`, `sockets` and `child`.
   */
  function runOf({ onSleep, socketEvent = "open" }) {
    let clock = 0;
    let sleeps = 0;
    const child = new EventEmitter();
    child.kills = 0;
    child.kill = () => {
      child.kills += 1;
    };
    const run = {
      child,
      spawned: [],
      sockets: [],
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        sleeps += 1;
        onSleep(child, sleeps);
      },
      spawn: (program, args, options) => {
        run.spawned.push({ program, args, options });
        return child;
      },
      WebSocket: function FakeWebSocket(address) {
        const socket = fakeSocket();
        socket.address = address;
        run.sockets.push(socket);
        setImmediate(() => socket.emit(socketEvent));
        return socket;
      },
    };
    return run;
  }

  /** Write the file Chrome writes its port into. */
  function writePort(profileDir, port) {
    fs.writeFileSync(
      path.join(profileDir, "DevToolsActivePort"),
      `${port}\n/devtools/browser/one\n`,
    );
  }

  it("empties the profile folder, starts Chrome there and connects", async () => {
    const profileDir = path.join(dir, "fresh");
    fs.mkdirSync(profileDir);
    writePort(profileDir, 11111);
    fs.writeFileSync(path.join(profileDir, "Cookies"), "left by a run before");
    const run = runOf({
      onSleep: (_child, sleeps) => {
        if (sleeps === 2) writePort(profileDir, 22222);
      },
    });
    const chrome = await launchChrome(run, { program: "chrome", profileDir });
    assert.deepEqual(run.spawned, [
      {
        program: "chrome",
        args: [...CHROME_FLAGS, `--user-data-dir=${profileDir}`, "about:blank"],
        options: { stdio: "ignore" },
      },
    ]);
    assert.equal(fs.existsSync(path.join(profileDir, "Cookies")), false);
    assert.equal(
      run.sockets[0].address,
      "ws://127.0.0.1:22222/devtools/browser/one",
    );
    chrome.close();
    assert.equal(run.sockets[0].closed, 1);
    assert.equal(run.child.kills, 1);
  });

  it("starts Chrome with what keeps it from fetching what no picture uses", async () => {
    const profileDir = path.join(dir, "quiet");
    const run = runOf({ onSleep: () => writePort(profileDir, 44444) });
    const chrome = await launchChrome(run, { program: "chrome", profileDir });
    chrome.close();
    for (const flag of [
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-background-networking",
      "--disable-features=OptimizationHints",
    ])
      assert.equal(run.spawned[0].args.includes(flag), true, flag);
  });

  it("says so when the program cannot be started", async () => {
    const run = runOf({
      onSleep: (child) => child.emit("error", new Error("spawn ENOENT")),
    });
    await assert.rejects(
      launchChrome(run, {
        program: "no-such-chrome",
        profileDir: path.join(dir, "unstarted"),
      }),
      /no-such-chrome could not be started: spawn ENOENT/,
    );
  });

  it("says so when Chrome ends before it listens", async () => {
    const run = runOf({ onSleep: (child) => child.emit("exit", 1) });
    await assert.rejects(
      launchChrome(run, {
        program: "chrome",
        profileDir: path.join(dir, "ended"),
      }),
      /chrome ended early \(code 1\)\./,
    );
  });

  it("stops Chrome and says so when it never writes where it listens", async () => {
    const run = runOf({ onSleep: () => {} });
    await assert.rejects(
      launchChrome(run, {
        program: "chrome",
        profileDir: path.join(dir, "silent"),
      }),
      /chrome did not say where it listens\./,
    );
    assert.equal(run.child.kills, 1);
  });

  it("stops Chrome and says so when its address does not answer", async () => {
    const profileDir = path.join(dir, "deaf");
    const run = runOf({
      onSleep: () => writePort(profileDir, 33333),
      socketEvent: "error",
    });
    await assert.rejects(
      launchChrome(run, { program: "chrome", profileDir }),
      /Chrome's DevTools address did not answer\./,
    );
    assert.equal(run.child.kills, 1);
  });
});

describe("gallery tool: a tab", () => {
  /** A connection that opens tab `t1` under session `s1`. */
  function connectionOf(answers = {}) {
    return fakeConnection({
      "Target.createTarget": { targetId: "t1" },
      "Target.attachToTarget": { sessionId: "s1" },
      ...answers,
    });
  }

  it("is opened at the size asked, with what runs before each page", async () => {
    const connection = connectionOf();
    await openPage(connection, {
      width: 1200,
      height: 900,
      beforeLoad: "mark()",
    });
    assert.deepEqual(connection.calls, [
      {
        method: "Target.createTarget",
        params: { url: "about:blank" },
        sessionId: undefined,
      },
      {
        method: "Target.attachToTarget",
        params: { targetId: "t1", flatten: true },
        sessionId: undefined,
      },
      { method: "Page.enable", params: undefined, sessionId: "s1" },
      { method: "Runtime.enable", params: undefined, sessionId: "s1" },
      {
        method: "Emulation.setDeviceMetricsOverride",
        params: {
          width: 1200,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        },
        sessionId: "s1",
      },
      {
        method: "Page.addScriptToEvaluateOnNewDocument",
        params: { source: "mark()" },
        sessionId: "s1",
      },
    ]);
  });

  it("is opened with nothing run before each page when none is given", async () => {
    const connection = connectionOf();
    await openPage(connection, { width: 800, height: 600 });
    const methods = connection.calls.map((call) => call.method);
    assert.equal(
      methods.includes("Page.addScriptToEvaluateOnNewDocument"),
      false,
    );
  });

  /** A tab, with only the calls made after it was opened. */
  async function tabOf(answers) {
    const connection = connectionOf(answers);
    const page = await openPage(connection, { width: 800, height: 600 });
    connection.calls.length = 0;
    return { connection, page };
  }

  it("goes to an address", async () => {
    const { connection, page } = await tabOf();
    await page.goto("http://127.0.0.1:5565/");
    assert.deepEqual(connection.calls, [
      {
        method: "Page.navigate",
        params: { url: "http://127.0.0.1:5565/" },
        sessionId: "s1",
      },
    ]);
  });

  it("gives the value of an expression run in the page, a promise waited for", async () => {
    const { connection, page } = await tabOf({
      "Runtime.evaluate": { result: { value: { ready: true } } },
    });
    assert.deepEqual(await page.evaluate("ask()"), { ready: true });
    assert.deepEqual(connection.calls[0].params, {
      expression: "ask()",
      awaitPromise: true,
      returnByValue: true,
    });
  });

  it("fails with the page's own error when the expression throws", async () => {
    const { page } = await tabOf({
      "Runtime.evaluate": {
        exceptionDetails: {
          text: "Uncaught",
          exception: { description: "TypeError: no such element" },
        },
      },
    });
    await assert.rejects(
      page.evaluate("ask()"),
      /In the page: TypeError: no such element/,
    );
  });

  it("clicks with the mouse: moved there, pressed and let go", async () => {
    const { connection, page } = await tabOf();
    await page.clickAt(300, 200);
    const press = { x: 300, y: 200, button: "left", clickCount: 1 };
    assert.deepEqual(
      connection.calls.map((call) => [
        call.method,
        call.params,
        call.sessionId,
      ]),
      [
        [
          "Input.dispatchMouseEvent",
          { type: "mouseMoved", x: 300, y: 200 },
          "s1",
        ],
        ["Input.dispatchMouseEvent", { type: "mousePressed", ...press }, "s1"],
        ["Input.dispatchMouseEvent", { type: "mouseReleased", ...press }, "s1"],
      ],
    );
  });

  it("takes a picture of the window", async () => {
    const png = Buffer.from("the window's picture");
    const { connection, page } = await tabOf({
      "Page.captureScreenshot": { data: png.toString("base64") },
    });
    assert.deepEqual(await page.picture(), png);
    assert.deepEqual(connection.calls[0].params, { format: "png" });
  });

  it("takes a picture of one part, at the page's own size", async () => {
    const { connection, page } = await tabOf({
      "Page.captureScreenshot": { data: "" },
    });
    await page.picture({ x: 10, y: 2000, width: 400, height: 300 });
    assert.deepEqual(connection.calls[0].params, {
      format: "png",
      clip: { x: 10, y: 2000, width: 400, height: 300, scale: 1 },
    });
  });

  it("is closed by its own id", async () => {
    const { connection, page } = await tabOf();
    await page.close();
    assert.deepEqual(connection.calls, [
      {
        method: "Target.closeTarget",
        params: { targetId: "t1" },
        sessionId: undefined,
      },
    ]);
  });
});

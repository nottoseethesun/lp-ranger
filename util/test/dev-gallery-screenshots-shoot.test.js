"use strict";

/**
 * @file util/test/dev-gallery-screenshots-shoot.test.js
 * @description The gallery tool's `shoot`
 *   (util/dev/gallery-screenshots/shoot.js), run from the tool's own
 *   entry, `main`, from the copy's status to the written pictures.
 *
 *   No copy, no Chrome and no server is started. The copy's status is
 *   what the test gives, Chrome is a stand-in that runs the tool's page
 *   functions from their own text in a stand-in dashboard
 *   (./_gallery-stand-in-chrome.js), the shot list is the test's own,
 *   and the clock is the test's. The positions and their addresses are
 *   made up.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { main } = require("../dev/gallery-screenshots/index");
const { CHROME_FLAGS } = require("../dev/gallery-screenshots/chrome");
const {
  PRIVACY_CHOICES,
  PRIVACY_THRESHOLD_KEY,
} = require("../dev/gallery-screenshots/page");
const {
  CHROME_PROFILE_FOLDER,
  SHOTS_FOLDER,
  whatCopyLacks,
} = require("../dev/gallery-screenshots/shoot");
const { element } = require("./_gallery-stand-in-page");
const { dashboardPage, standInChrome } = require("./_gallery-stand-in-chrome");

/** The copy's origin in these tests. */
const ORIGIN = "http://127.0.0.1:5601";

/** The dashboard's address of each of the copy's two positions. */
const ADDRESS = {
  101: `${ORIGIN}/chain-a/0xWallet/0xManager/101`,
  102: `${ORIGIN}/chain-a/0xWallet/0xManager/102`,
};

/** The copy's status once it is unlocked and its positions have started. */
const READY = {
  global: {
    walletUnlocked: true,
    startingManagedPositions: null,
    managedPositions: [
      { key: "chain-a-0xWallet-0xManager-101", tokenId: "101" },
      { key: "chain-a-0xWallet-0xManager-102", tokenId: 102 },
    ],
  },
};

/** The copy's status while its wallet is locked. */
const LOCKED = { global: { ...READY.global, walletUnlocked: false } };

/** A whole-window shot of the main position. */
const TOP = { name: "top", position: "main", width: 1000, height: 800 };

/** A shot of one part of the main position's page, scrolled to. */
const CARD = {
  name: "card",
  position: "main",
  width: 900,
  height: 700,
  scrollTo: "#card",
  part: "#card",
};

/** A shot that clicks a bar of a chart position and waits for its details. */
const POP = {
  name: "pop",
  position: "chart-1",
  width: 1000,
  height: 800,
  steps: [{ click: "#bar" }, { waitFor: "#pop" }],
};

/** A shot that changes a setting, and says what puts it back. */
const SWITCHED = {
  name: "switched",
  position: "main",
  width: 1000,
  height: 800,
  steps: [{ click: "#switch" }, { waitFor: ".entry", text: "Saved" }],
  after: [{ click: "#switch" }, { waitFor: ".entry", text: "Put back" }],
};

/** A shot of the foot of a box that holds more than it shows. */
const FOOT = {
  name: "foot",
  position: "main",
  width: 1000,
  height: 800,
  steps: [{ scrollToEnd: "#box" }],
  part: "#box",
};

/**
 * What the stand-in dashboard holds besides the position: a card, a bar
 * whose click shows its details, and a switch whose first click adds a
 * "Saved" entry and whose second adds a "Put back" one.
 *
 * @param {object} shown  A page of the stand-in dashboard.
 * @param {object} [parts]  Elements by selector, in place of those.
 */
function addParts(shown, parts = {}) {
  const entries = [];
  Object.assign(shown.bySelector, {
    "#card": [element({ box: [10, 120, 500, 300] })],
    "#bar": [element({ box: [100, 100, 20, 200] })],
    "#switch": [element({ box: [800, 40, 40, 20] })],
    ".entry": entries,
    ...parts,
  });
  shown.onClick = (x, y) => {
    if (x === 110 && y === 200) shown.bySelector["#pop"] = [element()];
    if (x === 820 && y === 50)
      entries.push(
        element({ text: entries.length === 0 ? "Saved" : "Put back" }),
      );
  };
}

/**
 * Everything one run of `shoot` is given, and what it did.
 *
 * @param {string} root  The checkout, a temp folder.
 * @param {object} [of]
 * @param {object[]} [of.shots]     The shot list.
 * @param {object[]} [of.statuses]  The copy's status at each ask, the
 *   last one from then on; null for a copy that does not answer.
 * @param {object} [of.parts]       Elements by selector, in place of the
 *   stand-in dashboard's own.
 * @param {string} [of.stopAt]      The address at which a stop signal
 *   comes, as a tab goes there.
 * @param {number} [of.stopAtSleep] The wait, counted from 1, during
 *   which a stop signal comes.
 * @param {boolean} [of.chromeFails]
 * @returns {object} With `seams`, for `main`.
 */
function runOf(root, of = {}) {
  const run = { printed: [], said: [], spawned: [], kills: 0, pages: [] };
  const statuses = of.statuses ?? [READY];
  let asks = 0;
  let clock = 0;
  let sleeps = 0;
  let stop = null;
  run.chrome = standInChrome((url) => {
    const tokenId = url.endsWith("/") ? null : url.split("/").at(-1);
    const shown = dashboardPage({ origin: ORIGIN, tokenId });
    addParts(shown, of.parts);
    run.pages.push(shown);
    if (url === of.stopAt) stop();
    return shown;
  });
  const shotListFile = path.join(root, "shots.json");
  const shots = of.shots ?? [TOP, CARD, POP, SWITCHED];
  fs.writeFileSync(shotListFile, JSON.stringify({ shots }));
  run.seams = {
    root,
    shotListFile,
    WebSocket: run.chrome.WebSocket,
    print: (line) => run.printed.push(line),
    say: (line) => run.said.push(line),
    write: (text) => run.printed.push(text),
    writeError: (text) => run.said.push(text),
    fetch: async (url) => {
      const status = statuses[Math.min(asks, statuses.length - 1)];
      asks += 1;
      assert.equal(url, `${ORIGIN}/api/status`);
      if (status === null) throw new Error("ECONNREFUSED");
      return { ok: true, json: async () => status };
    },
    spawn: (program, args) => {
      const child = new EventEmitter();
      child.kill = () => {
        run.kills += 1;
      };
      run.spawned.push({ program, args });
      if (of.chromeFails === true) {
        setImmediate(() => child.emit("error", new Error("ENOENT")));
        return child;
      }
      const dir = args.find((arg) => arg.startsWith("--user-data-dir="));
      const portFile = path.join(dir.split("=")[1], "DevToolsActivePort");
      fs.writeFileSync(portFile, "9222\n/devtools/browser/abc\n");
      return child;
    },
    sleep: (ms) =>
      new Promise((resolve) => {
        setImmediate(() => {
          clock += ms;
          sleeps += 1;
          if (sleeps === of.stopAtSleep) stop();
          resolve();
        });
      }),
    now: () => clock,
    onStopSignal: (onStop) => {
      stop = onStop;
    },
  };
  return run;
}

/** The arguments of a `shoot` of both positions on the test's port. */
const BOTH = ["shoot", "--port", "5601", "--main", "101", "--charts", "102"];

/** A written picture, as the stand-in Chrome made it. */
function pictureOf(root, name) {
  const file = path.join(
    root,
    SHOTS_FOLDER,
    `dashboard-screenshot-${name}.png`,
  );
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

describe("gallery tool: shoot", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-shoot-test-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("takes each picture of each position asked for, and says where", async () => {
    const run = runOf(root);
    assert.equal(await main(BOTH, run.seams), 0);
    assert.deepEqual(
      run.printed,
      ["top", "card", "switched", "pop"].map((name) =>
        path.join(SHOTS_FOLDER, `dashboard-screenshot-${name}.png`),
      ),
    );
    assert.equal(
      run.said.at(-1),
      "Took 4 pictures. Look at each before you publish it.",
    );
    assert.deepEqual(pictureOf(root, "top"), { of: ADDRESS[101], clip: null });
    assert.equal(pictureOf(root, "pop").of, ADDRESS[102]);
  });

  it("starts a Chrome of its own on a profile in the tool's folder", async () => {
    const run = runOf(root);
    await main([...BOTH, "--chrome", "a-chrome"], run.seams);
    assert.deepEqual(run.spawned, [
      {
        program: "a-chrome",
        args: [
          ...CHROME_FLAGS,
          `--user-data-dir=${path.join(root, CHROME_PROFILE_FOLDER)}`,
          "about:blank",
        ],
      },
    ]);
    assert.equal(
      run.chrome.address,
      "ws://127.0.0.1:9222/devtools/browser/abc",
    );
    assert.equal(run.chrome.closed, true);
    assert.ok(run.kills > 0);
  });

  it("loads the dashboard at its root first, then a tab for each picture", async () => {
    const run = runOf(root);
    await main(BOTH, run.seams);
    const tabs = run.chrome.tabs.map((tab) => [
      tab.width,
      tab.height,
      tab.went,
      tab.closed,
    ]);
    assert.deepEqual(tabs, [
      [1280, 900, [`${ORIGIN}/`], true],
      [1000, 800, [ADDRESS[101]], true],
      [900, 700, [ADDRESS[101]], true],
      [1000, 800, [ADDRESS[101]], true],
      [1000, 800, [ADDRESS[102]], true],
    ]);
  });

  it("accepts the Disclosure in every page, once it shows", async () => {
    const run = runOf(root);
    await main(BOTH, run.seams);
    assert.equal(run.pages.length, 5);
    assert.ok(run.pages.every((shown) => shown.accepted()));
  });

  it("has Privacy Mode saved in every page before the page's scripts", async () => {
    const run = runOf(root);
    await main(BOTH, run.seams);
    for (const shown of run.pages)
      assert.deepEqual(shown.page.saved, { ...PRIVACY_CHOICES });
  });

  it("saves the dollar threshold given in place of the install's own", async () => {
    const run = runOf(root, { shots: [TOP] });
    await main([...BOTH, "--privacy-threshold", "500"], run.seams);
    assert.deepEqual(run.pages[1].page.saved, {
      ...PRIVACY_CHOICES,
      [PRIVACY_THRESHOLD_KEY]: "500",
    });
  });

  it("scrolls to the page's top, or a gap above what a shot names", async () => {
    const run = runOf(root, { shots: [TOP, CARD] });
    await main(BOTH, run.seams);
    assert.deepEqual(run.pages[1].page.scrolledTo, [0, 0]);
    assert.deepEqual(run.pages[2].page.scrolledTo, [0, 100]);
  });

  it("takes a part of the page with a margin around it", async () => {
    const run = runOf(root, { shots: [CARD] });
    await main(BOTH, run.seams);
    assert.deepEqual(pictureOf(root, "card").clip, {
      x: 6,
      y: 116,
      width: 508,
      height: 308,
      scale: 1,
    });
    assert.equal(
      run.said.at(-1),
      "Took 1 picture. Look at each before you publish it.",
    );
  });

  it("clicks with the mouse at the middle of what a step names, then waits", async () => {
    const run = runOf(root, { shots: [POP] });
    assert.equal(await main(BOTH, run.seams), 0);
    const tab = run.chrome.tabs[1];
    assert.deepEqual(tab.clicks, [[110, 200]]);
    assert.deepEqual(tab.mouse, [
      "mouseMoved",
      "mousePressed",
      "mouseReleased",
    ]);
    assert.equal(tab.pictures.length, 1);
    assert.equal(run.pages[1].bySelector["#pop"].length, 1);
  });

  it("puts back what a shot's steps changed, after its picture", async () => {
    const run = runOf(root, { shots: [SWITCHED] });
    assert.equal(await main(BOTH, run.seams), 0);
    const tab = run.chrome.tabs[1];
    assert.deepEqual(tab.clicks, [
      [820, 50],
      [820, 50],
    ]);
    assert.deepEqual(
      run.pages[1].bySelector[".entry"].map((entry) => entry.textContent),
      ["Saved", "Put back"],
    );
  });

  it("puts it back when the picture fails after a step was done", async () => {
    const shot = { ...SWITCHED, part: "#gone" };
    const run = runOf(root, { shots: [shot] });
    assert.equal(await main(BOTH, run.seams), 1);
    assert.equal(run.said.at(-1), "switched: #gone is not shown in the page.");
    assert.equal(run.chrome.tabs[1].clicks.length, 2);
    assert.equal(run.chrome.tabs[1].closed, true);
  });

  it("puts nothing back when no step was done", async () => {
    const steps = [{ waitFor: "#never" }, ...SWITCHED.steps];
    const run = runOf(root, { shots: [{ ...SWITCHED, steps }] });
    assert.equal(await main(BOTH, run.seams), 1);
    assert.equal(run.said.at(-1), "Gave up waiting for #never to show.");
    assert.deepEqual(run.chrome.tabs[1].clicks, []);
  });

  it("says what there is to click when a step finds nothing", async () => {
    const run = runOf(root, { shots: [SWITCHED], parts: { "#switch": [] } });
    assert.equal(await main(BOTH, run.seams), 1);
    assert.equal(
      run.said.at(-1),
      "switched: nothing to click in the window at #switch.",
    );
    assert.deepEqual(run.chrome.tabs[1].clicks, []);
  });

  it("scrolls what a step names to its end, for a dialog's foot", async () => {
    const box = element({ box: [200, 100, 400, 300], holds: 900 });
    const run = runOf(root, { shots: [FOOT], parts: { "#box": [box] } });
    assert.equal(await main(BOTH, run.seams), 0);
    assert.deepEqual(box.scrolledTo, { top: 900, behavior: "instant" });
    assert.equal(run.chrome.tabs[1].pictures.length, 1);
  });

  it("says what there is to scroll when a step finds no more to show", async () => {
    const box = element({ box: [200, 100, 400, 300] });
    const run = runOf(root, { shots: [FOOT], parts: { "#box": [box] } });
    assert.equal(await main(BOTH, run.seams), 1);
    assert.equal(
      run.said.at(-1),
      "foot: nothing to scroll to its end at #box.",
    );
    assert.deepEqual(run.chrome.tabs[1].pictures, []);
  });

  it("takes only the pictures named", async () => {
    const run = runOf(root);
    assert.equal(await main([...BOTH, "--only", "card, pop"], run.seams), 0);
    assert.deepEqual(fs.readdirSync(path.join(root, SHOTS_FOLDER)).sort(), [
      "dashboard-screenshot-card.png",
      "dashboard-screenshot-pop.png",
    ]);
  });

  it("says which pictures it left out for want of their position", async () => {
    const run = runOf(root);
    const argv = ["shoot", "--port", "5601", "--main", "101"];
    assert.equal(await main(argv, run.seams), 0);
    assert.deepEqual(run.said.slice(-2), [
      "Took 3 pictures. Look at each before you publish it.",
      "Left out, their position not given: pop",
    ]);
  });
});

describe("gallery tool: what shoot waits for", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-shoot-test-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("is the wallet's unlock, then the start of the managed positions", async () => {
    const starting = { done: 1, total: 2 };
    const statuses = [
      LOCKED,
      LOCKED,
      { global: { ...READY.global, startingManagedPositions: starting } },
      READY,
    ];
    const run = runOf(root, { shots: [TOP], statuses });
    assert.equal(await main(BOTH, run.seams), 0);
    assert.deepEqual(run.said.slice(0, 2), [
      `  waiting for the wallet's unlock, in a browser at ${ORIGIN} ...`,
      "  waiting for the copy to start its managed positions (1 of 2 started) ...",
    ]);
  });

  it("says what a status lacks", () => {
    assert.equal(whatCopyLacks(null, ORIGIN), "the copy to answer");
    assert.equal(whatCopyLacks(READY, ORIGIN), "");
    const unset = { global: { ...READY.global } };
    delete unset.global.startingManagedPositions;
    assert.equal(whatCopyLacks(unset, ORIGIN), "");
  });

  it("gives up once the time it was given is over", async () => {
    const run = runOf(root, { statuses: [LOCKED] });
    const argv = [...BOTH, "--wait-minutes", "1"];
    assert.equal(await main(argv, run.seams), 1);
    assert.equal(
      run.said.at(-1),
      `Gave up waiting for the wallet's unlock, in a browser at ${ORIGIN}.`,
    );
    assert.deepEqual(run.spawned, []);
  });

  it("is said once for each page, not at each look", async () => {
    const run = runOf(root, { shots: [TOP] });
    await main(BOTH, run.seams);
    const waits = run.said.filter((line) => line.startsWith("  waiting for"));
    assert.deepEqual(waits, [
      "  waiting for the dashboard's page ...",
      "  waiting for the dashboard's page ...",
    ]);
  });
});

describe("gallery tool: what ends shoot early", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-shoot-test-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Run `shoot` and give what it said last, having failed. */
  async function failed(argv, of) {
    const run = runOf(root, of);
    assert.equal(await main(argv, run.seams), 1);
    return { last: run.said.at(-1), run };
  }

  it("is a copy that does not answer", async () => {
    const { last, run } = await failed(BOTH, { statuses: [null] });
    assert.equal(
      last,
      `No copy answers at ${ORIGIN}. Start it first, in a terminal of ` +
        "its own: npm run create-gallery-screenshots -- start",
    );
    assert.deepEqual(run.spawned, []);
  });

  it("is a position the copy does not manage", async () => {
    const argv = ["shoot", "--port", "5601", "--main", "999"];
    const { last, run } = await failed(argv);
    assert.equal(
      last,
      "The copy manages no position with NFT #999. It manages: #101, #102",
    );
    assert.deepEqual(run.spawned, []);
  });

  it("is no position given", async () => {
    const { last } = await failed(["shoot", "--port", "5601"]);
    assert.equal(
      last,
      "No picture to take: say which positions with --main and --charts.",
    );
  });

  it("is a picture's name the list does not hold", async () => {
    const { last } = await failed([...BOTH, "--only", "nope"]);
    assert.equal(
      last,
      'No picture is named "nope". The names: top, card, pop, switched',
    );
  });

  it("is a shot list that is not as it must be", async () => {
    const shots = [{ ...TOP, width: 10 }];
    const { last, run } = await failed(BOTH, { shots });
    assert.ok(last.includes("is not as it must be"));
    assert.deepEqual(run.spawned, []);
  });

  it("is a Chrome that cannot be started", async () => {
    const argv = [...BOTH, "--chrome", "a-chrome"];
    const { last } = await failed(argv, { chromeFails: true });
    assert.equal(last, "a-chrome could not be started: ENOENT");
  });

  it("is nothing to scroll to", async () => {
    const shots = [{ ...TOP, scrollTo: "#gone" }];
    const { last, run } = await failed(BOTH, { shots });
    assert.equal(last, "top: nothing to scroll to at #gone.");
    assert.equal(run.chrome.tabs[1].closed, true);
  });

  it("is a part the window does not show whole", async () => {
    const parts = { "#card": [element({ box: [10, 700, 500, 300] })] };
    const { last } = await failed(BOTH, { shots: [CARD], parts });
    assert.equal(
      last,
      "card: #card is not whole in a window of 900 by 700. Scroll to it, " +
        "or give the shot a larger window.",
    );
  });

  it("is a thing waited for that never shows", async () => {
    const shots = [{ ...POP, steps: [{ waitFor: "#never" }] }];
    const { last } = await failed(BOTH, { shots });
    assert.equal(last, "Gave up waiting for #never to show.");
  });

  it("is a stop signal, which keeps the pictures taken until then", async () => {
    const { last, run } = await failed(BOTH, {
      shots: [TOP, POP],
      stopAt: ADDRESS[102],
    });
    assert.equal(last, "Stopped before all was taken.");
    assert.deepEqual(fs.readdirSync(path.join(root, SHOTS_FOLDER)), [
      "dashboard-screenshot-top.png",
    ]);
    assert.equal(run.chrome.closed, true);
    assert.ok(run.kills > 0);
  });

  it("is a stop signal while it waits for a page, said in one line", async () => {
    const { run } = await failed(BOTH, { shots: [TOP], stopAtSleep: 1 });
    assert.deepEqual(run.said, [
      "  waiting for the dashboard's page ...",
      "Stopped before all was taken.",
    ]);
    assert.equal(run.chrome.closed, true);
  });
});

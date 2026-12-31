"use strict";

/**
 * @file util/test/dev-gallery-screenshots-shots.test.js
 * @description The gallery tool's shot list
 *   (util/dev/gallery-screenshots/shots.js and shot-list.json): the list
 *   that ships is as a shot list must be, names only what the dashboard
 *   and the Screenshot Gallery hold, and a list that is not so is
 *   refused; and the positions a developer asks for are found among the
 *   copy's, and the pictures grouped by them.
 *
 *   Every wallet, position manager and NFT id here is made up.
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  CHART_POSITIONS,
  MAIN,
  PICTURE_PREFIX,
  positionAddress,
  positionsAsked,
  readShotList,
  shotsByPosition,
} = require("../dev/gallery-screenshots/shots");

/** The web client's folder. */
const WEB = path.join(__dirname, "..", "..", "src", "client", "web");

/** A shot as the list holds one, with nothing optional. */
const PLAIN_SHOT = Object.freeze({
  name: "top",
  position: MAIN,
  width: 1000,
  height: 800,
});

/** The copy's managed positions, as its status gives them. */
const MANAGED = Object.freeze([
  { key: "pulsechain-0xWallet-0xManager-101", tokenId: 101 },
  { key: "pulsechain-0xWallet-0xManager-202", tokenId: "202" },
  { key: "pulsechain-0xWallet-0xManager-303", tokenId: 303 },
]);

/** Every selector a shot names, with the steps' ones. */
function selectorsOf(shot) {
  const steps = [...(shot.steps ?? []), ...(shot.after ?? [])];
  return [
    shot.scrollTo,
    shot.part,
    ...steps.map((step) => step.click ?? step.waitFor ?? step.scrollToEnd),
  ].filter((selector) => selector !== undefined);
}

/** Every match of a pattern's first group in the texts. */
function allOf(pattern, texts) {
  return texts.flatMap((text) =>
    [...text.matchAll(pattern)].map((match) => match[1]),
  );
}

describe("gallery tool: the shot list that ships", () => {
  const shots = readShotList();
  const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const scriptsDir = path.join(WEB, "js");
  const scripts = fs
    .readdirSync(scriptsDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(scriptsDir, name), "utf8"))
    .join("\n");
  const selectors = shots.flatMap(selectorsOf);

  it("holds pictures of the main position and of every chart position", () => {
    const positions = new Set(shots.map((shot) => shot.position));
    assert.deepEqual([...positions].sort(), [MAIN, ...CHART_POSITIONS].sort());
  });

  it("names only ids the dashboard's page holds", () => {
    const ids = new Set(allOf(/#([A-Za-z][\w-]*)/g, selectors));
    assert.ok(ids.size > 0);
    const absent = [...ids].filter((id) => !html.includes(`id="${id}"`));
    assert.deepEqual(absent, []);
  });

  it("names only classes the dashboard's page holds or its scripts set", () => {
    const named = new Set([
      ...allOf(/\[class~="([^"]+)"\]/g, selectors),
      ...allOf(/(?<![\w-])\.([A-Za-z][\w-]*)/g, selectors),
    ]);
    assert.ok(named.size > 0);
    const inPage = new Set(
      allOf(/class="([^"]*)"/g, [html]).flatMap((list) => list.split(/\s+/)),
    );
    const absent = [...named].filter(
      (name) => !inPage.has(name) && !scripts.includes(`"${name}"`),
    );
    assert.deepEqual(absent, []);
  });

  it("names only starts of ids the dashboard's scripts build ids from", () => {
    const starts = new Set(allOf(/\[id\^="([^"]+)"\]/g, selectors));
    assert.ok(starts.size > 0);
    const absent = [...starts].filter(
      (start) => !scripts.includes(`"${start}"`),
    );
    assert.deepEqual(absent, []);
  });

  it("names only data attributes the dashboard's page holds", () => {
    const named = new Set(allOf(/\[(data-[\w-]+="[^"]+")\]/g, selectors));
    assert.ok(named.size > 0);
    const absent = [...named].filter((attribute) => !html.includes(attribute));
    assert.deepEqual(absent, []);
  });

  it("waits only for words the dashboard writes", () => {
    const words = shots
      .flatMap((shot) => [...(shot.steps ?? []), ...(shot.after ?? [])])
      .map((step) => step.text)
      .filter((text) => text !== undefined);
    const absent = words.filter((text) => !scripts.includes(text));
    assert.deepEqual(absent, []);
  });

  it("takes only pictures the Screenshot Gallery shows", () => {
    const gallery = fs.readFileSync(
      path.join(WEB, "screenshot-gallery.html"),
      "utf8",
    );
    const absent = shots
      .map((shot) => `images/${PICTURE_PREFIX}${shot.name}.png`)
      .filter((file) => !gallery.includes(`src="${file}"`));
    assert.deepEqual(absent, []);
  });
});

describe("gallery tool: a shot list that is not as it must be", () => {
  let dir;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-shots-"));
  });

  after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Read a list of these shots from a file of the test's own. */
  function read(shots) {
    const file = path.join(dir, "shot-list.json");
    fs.writeFileSync(file, JSON.stringify({ shots }));
    return readShotList(file);
  }

  it("is read when every shot is whole", () => {
    const shot = {
      ...PLAIN_SHOT,
      scrollTo: "#row",
      part: "#row",
      steps: [
        { click: "#switch" },
        { waitFor: "#log", text: "Saved" },
        { scrollToEnd: "#log" },
      ],
      after: [{ click: "#switch" }],
    };
    assert.deepEqual(read([shot]), [shot]);
  });

  it("is refused with no shot in it", () => {
    assert.throws(() => read([]), /is not as it must be/);
  });

  it("is refused for a shot with no name, position or size", () => {
    for (const key of Object.keys(PLAIN_SHOT)) {
      const shot = { ...PLAIN_SHOT };
      delete shot[key];
      assert.throws(() => read([shot]), /is not as it must be/, key);
    }
  });

  it("is refused for a key it does not know", () => {
    assert.throws(
      () => read([{ ...PLAIN_SHOT, zoom: 2 }]),
      /must NOT have additional properties/,
    );
  });

  it("is refused for a position that is none of the list's", () => {
    assert.throws(
      () => read([{ ...PLAIN_SHOT, position: "chart-9" }]),
      /is not as it must be/,
    );
  });

  it("is refused for a name that is no file name's part", () => {
    for (const name of ["Top", "top shot", "top_shot", "-top", ""])
      assert.throws(
        () => read([{ ...PLAIN_SHOT, name }]),
        /is not as it must be/,
        name,
      );
  });

  it("is refused for a window too small or too large", () => {
    for (const size of [{ width: 319 }, { height: 4001 }, { width: 800.5 }])
      assert.throws(
        () => read([{ ...PLAIN_SHOT, ...size }]),
        /is not as it must be/,
        JSON.stringify(size),
      );
  });

  it("is refused for a step that is not one click, wait or scroll", () => {
    const steps = [
      [{}],
      [{ tap: "#a" }],
      [{ click: "#a", waitFor: "#b" }],
      [{ click: "#a", text: "words" }],
      [{ waitFor: "" }],
      [{ scrollToEnd: "" }],
      [{ scrollToEnd: "#a", click: "#b" }],
      [{ scrollToEnd: "#a", text: "words" }],
      [],
    ];
    for (const of_ of steps)
      assert.throws(
        () => read([{ ...PLAIN_SHOT, steps: of_ }]),
        /is not as it must be/,
        JSON.stringify(of_),
      );
  });

  it("is refused for what is done after a picture with no step before", () => {
    assert.throws(
      () => read([{ ...PLAIN_SHOT, after: [{ click: "#switch" }] }]),
      /must have property steps when property after is present/,
    );
  });

  it("is refused for a picture named twice", () => {
    assert.throws(
      () => read([PLAIN_SHOT, { ...PLAIN_SHOT, width: 500 }]),
      /names "top" twice/,
    );
  });
});

describe("gallery tool: a position's address in the dashboard", () => {
  it("is the key's four parts as a path", () => {
    assert.equal(
      positionAddress("pulsechain-0xWallet-0xManager-101"),
      "/pulsechain/0xWallet/0xManager/101",
    );
  });

  it("keeps a chain's name whole when the name holds dashes", () => {
    assert.equal(
      positionAddress("pulsechain-testnet-0xWallet-0xManager-101"),
      "/pulsechain-testnet/0xWallet/0xManager/101",
    );
  });
});

describe("gallery tool: the positions asked for", () => {
  it("are found among the copy's, each under its name in the list", () => {
    const found = positionsAsked(
      { main: "202", charts: ["303", "101"] },
      MANAGED,
    );
    assert.deepEqual(
      [...found],
      [
        [MAIN, { key: MANAGED[1].key, tokenId: "202" }],
        [CHART_POSITIONS[0], { key: MANAGED[2].key, tokenId: "303" }],
        [CHART_POSITIONS[1], { key: MANAGED[0].key, tokenId: "101" }],
      ],
    );
  });

  it("are none when none is asked for", () => {
    assert.equal(positionsAsked({}, MANAGED).size, 0);
  });

  it("may be the same position as the main one and as a chart", () => {
    const found = positionsAsked({ main: "101", charts: ["101"] }, MANAGED);
    assert.equal(found.get(MAIN).key, found.get(CHART_POSITIONS[0]).key);
  });

  it("are refused when one is not managed, naming those that are", () => {
    assert.throws(
      () => positionsAsked({ main: "999" }, MANAGED),
      /manages no position with NFT #999\. It manages: #101, #202, #303/,
    );
  });

  it("are refused beyond the count of chart positions", () => {
    const most = CHART_POSITIONS.length;
    const charts = Array.from({ length: most + 1 }, () => "101");
    assert.throws(
      () => positionsAsked({ charts }, MANAGED),
      (error) => error.message.includes(`at most ${most} positions`),
    );
  });
});

describe("gallery tool: the pictures to take", () => {
  const shots = [
    { ...PLAIN_SHOT, name: "top" },
    { ...PLAIN_SHOT, name: "chart-a", position: CHART_POSITIONS[0] },
    { ...PLAIN_SHOT, name: "foot" },
    { ...PLAIN_SHOT, name: "chart-b", position: CHART_POSITIONS[1] },
  ];
  const main = { key: MANAGED[0].key, tokenId: "101" };
  const chart = { key: MANAGED[1].key, tokenId: "202" };

  /** The pictures' names, group by group. */
  function names({ groups }) {
    return groups.map((group) => group.shots.map((shot) => shot.name));
  }

  it("are grouped by position, in the order of the list", () => {
    const positions = new Map([
      [MAIN, main],
      [CHART_POSITIONS[0], chart],
    ]);
    const taken = shotsByPosition(shots, undefined, positions);
    assert.deepEqual(names(taken), [["top", "foot"], ["chart-a"]]);
    assert.deepEqual(
      taken.groups.map((group) => group.position),
      [main, chart],
    );
    assert.deepEqual(taken.leftOut, ["chart-b"]);
  });

  it("are only those asked for by name", () => {
    const positions = new Map([[MAIN, main]]);
    const taken = shotsByPosition(shots, ["foot"], positions);
    assert.deepEqual(names(taken), [["foot"]]);
    assert.deepEqual(taken.leftOut, []);
  });

  it("leave out, by name, a picture whose position was not given", () => {
    const taken = shotsByPosition(shots, ["top", "chart-a"], new Map());
    assert.deepEqual(taken.groups, []);
    assert.deepEqual(taken.leftOut, ["top", "chart-a"]);
  });

  it("are refused for a name the list does not hold", () => {
    assert.throws(
      () => shotsByPosition(shots, ["top", "middle"], new Map()),
      /No picture is named "middle"\. The names: top, chart-a, foot, chart-b/,
    );
  });
});

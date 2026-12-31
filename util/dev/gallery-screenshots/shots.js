"use strict";

/**
 * @file util/dev/gallery-screenshots/shots.js
 * @description
 * The gallery tool's shot list: which pictures there are, and which of
 * the copy's positions each is taken of.
 *
 * The list is `shot-list.json`, beside this file. A shot names its
 * picture, the window's size, and the position it shows: `main`, the
 * one position every picture of the dashboard shows, or one of the five
 * whose chart of the position in its pool is shown. Which NFT each of
 * those is the developer says at the command line, since a position is
 * the developer's own and is named in no file of the tool. A shot may
 * also say where the page is scrolled to, which part of the page the
 * picture is, and what is done first (`steps`): a click, a wait for
 * what the click shows, as for a dialog, and a scroll to the foot of a
 * dialog that is longer than its box. A shot whose steps change a
 * setting says in `after` what puts it back, so that the copy is left
 * as it was found and any picture can be taken again.
 *
 * `readShotList` reads and checks the list. `positionsAsked` finds the
 * positions among those the copy manages, and `shotsByPosition` gives
 * the pictures to take, grouped by position, since one page shows one
 * position at a time.
 */

const fs = require("node:fs");
const path = require("node:path");
const Ajv2020 = require("ajv/dist/2020");

/** The shot list. */
const SHOT_LIST_FILE = path.join(__dirname, "shot-list.json");

/** What a picture's file name starts with, as the gallery's pictures do. */
const PICTURE_PREFIX = "dashboard-screenshot-";

/** The position every picture of the dashboard shows. */
const MAIN = "main";

/** The positions whose chart of the position in its pool is shown. */
const CHART_POSITIONS = Object.freeze([
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
]);

/** A selector, as the page takes one. */
const _SELECTOR = Object.freeze({ type: "string", minLength: 1 });

/** A step that clicks an element. */
const _CLICK_STEP_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["click"],
  properties: { click: _SELECTOR },
});

/**
 * A step that waits for an element until it shows, and with `text`,
 * until one such element holds those words.
 */
const _WAIT_STEP_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["waitFor"],
  properties: {
    waitFor: _SELECTOR,
    text: { type: "string", minLength: 1 },
  },
});

/**
 * A step that scrolls an element to the end of what it holds, as for
 * the foot of a dialog that is longer than its box.
 */
const _SCROLL_STEP_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["scrollToEnd"],
  properties: { scrollToEnd: _SELECTOR },
});

/** One thing done before or after a picture. */
const _STEP_SCHEMA = Object.freeze({
  oneOf: [_CLICK_STEP_SCHEMA, _WAIT_STEP_SCHEMA, _SCROLL_STEP_SCHEMA],
});

/** Steps, in the order they are done. */
const _STEPS_SCHEMA = Object.freeze({
  type: "array",
  minItems: 1,
  items: _STEP_SCHEMA,
});

/** One shot. */
const _SHOT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["name", "position", "width", "height"],
  properties: {
    name: { type: "string", pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" },
    position: { enum: [MAIN, ...CHART_POSITIONS] },
    width: { type: "integer", minimum: 320, maximum: 4000 },
    height: { type: "integer", minimum: 320, maximum: 4000 },
    scrollTo: _SELECTOR,
    steps: _STEPS_SCHEMA,
    part: _SELECTOR,
    after: _STEPS_SCHEMA,
  },
  dependentRequired: { after: ["steps"] },
});

/** The shot list's file. */
const _SHOT_LIST_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["shots"],
  properties: {
    _comment: { type: "string" },
    shots: { type: "array", minItems: 1, items: _SHOT_SCHEMA },
  },
});

/**
 * Read the shot list and check it.
 *
 * @param {string} [file]  The list.
 * @returns {object[]} The shots, in the list's order.
 * @throws {Error} When the file is not JSON, is not as a shot list must
 *   be, or names a picture twice.
 */
function readShotList(file = SHOT_LIST_FILE) {
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const isAsItMustBe = ajv.compile(_SHOT_LIST_SCHEMA);
  if (!isAsItMustBe(list))
    throw new Error(
      `The shot list ${file} is not as it must be: ` +
        ajv.errorsText(isAsItMustBe.errors, { dataVar: "the list" }),
    );
  const names = list.shots.map((shot) => shot.name);
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  if (twice !== undefined)
    throw new Error(`The shot list ${file} names "${twice}" twice.`);
  return list.shots;
}

/**
 * The dashboard's address of a position, from the key the server knows
 * it by: the chain, the wallet, the position manager and the NFT id,
 * parted by dashes. A chain's name may hold dashes of its own, so the
 * last three parts are taken from the end.
 *
 * @param {string} key  As `pulsechain-0xWallet-0xManager-12345`.
 * @returns {string} As `/pulsechain/0xWallet/0xManager/12345`.
 */
function positionAddress(key) {
  const parts = key.split("-");
  const tokenId = parts.pop();
  const manager = parts.pop();
  const wallet = parts.pop();
  return `/${parts.join("-")}/${wallet}/${manager}/${tokenId}`;
}

/**
 * Find the positions the developer asked for among those the copy
 * manages.
 *
 * @param {object} asked
 * @param {string} [asked.main]      The main position's NFT id.
 * @param {string[]} [asked.charts]  The chart positions' NFT ids.
 * @param {{key: string, tokenId: string}[]} managed  The copy's managed
 *   positions, as its status gives them.
 * @returns {Map<string, {key: string, tokenId: string}>} Each position
 *   asked for, by its name in the shot list.
 * @throws {Error} When more chart positions are asked for than there
 *   are, or one asked for is not managed by the copy.
 */
function positionsAsked({ main, charts = [] }, managed) {
  if (charts.length > CHART_POSITIONS.length)
    throw new Error(
      `--charts takes at most ${CHART_POSITIONS.length} positions.`,
    );
  const asked = new Map();
  if (main !== undefined) asked.set(MAIN, main);
  charts.forEach((tokenId, at) => asked.set(CHART_POSITIONS[at], tokenId));
  const found = new Map();
  for (const [name, tokenId] of asked) {
    const position = managed.find((one) => String(one.tokenId) === tokenId);
    if (position === undefined)
      throw new Error(
        `The copy manages no position with NFT #${tokenId}. It manages: ` +
          managed.map((one) => `#${one.tokenId}`).join(", "),
      );
    found.set(name, { key: position.key, tokenId });
  }
  return found;
}

/**
 * The pictures to take, grouped by the position each shows.
 *
 * @param {object[]} shots  The shot list.
 * @param {string[]|undefined} only  The names of the pictures to take,
 *   or undefined for all of them.
 * @param {Map<string, {key: string, tokenId: string}>} positions  The
 *   positions asked for (`positionsAsked`).
 * @returns {{groups: {position: object, shots: object[]}[],
 *   leftOut: string[]}} The groups, and the names of the pictures whose
 *   position was not given.
 * @throws {Error} When `only` names a picture the list does not hold.
 */
function shotsByPosition(shots, only, positions) {
  const unknown = (only ?? []).find(
    (name) => !shots.some((shot) => shot.name === name),
  );
  if (unknown !== undefined)
    throw new Error(
      `No picture is named "${unknown}". The names: ` +
        shots.map((shot) => shot.name).join(", "),
    );
  const wanted = shots.filter(
    (shot) => only === undefined || only.includes(shot.name),
  );
  const groups = [];
  for (const [name, position] of positions) {
    const ofPosition = wanted.filter((shot) => shot.position === name);
    if (ofPosition.length > 0) groups.push({ position, shots: ofPosition });
  }
  const leftOut = wanted
    .filter((shot) => !positions.has(shot.position))
    .map((shot) => shot.name);
  return { groups, leftOut };
}

module.exports = {
  CHART_POSITIONS,
  MAIN,
  PICTURE_PREFIX,
  SHOT_LIST_FILE,
  positionAddress,
  positionsAsked,
  readShotList,
  shotsByPosition,
};

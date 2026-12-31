"use strict";

/**
 * @file util/dev/gallery-screenshots/shoot.js
 * @description
 * The gallery tool's `shoot`: take the pictures of the running copy.
 *
 * It first asks the copy's server whether the wallet is unlocked and the
 * managed positions have started, and waits for both, since a locked
 * copy starts no position and shows no figures. Then it starts a
 * headless Chrome of its own (./chrome.js), in which Privacy Mode is
 * saved as on before the dashboard loads, and loads the dashboard once
 * at its root, so that browser holds the wallet's positions.
 *
 * Each picture gets a tab of its own, of the shot's window size, opened
 * at the position's own address, so every picture starts from the plain
 * dashboard, freshly loaded at that size. Before the picture is taken
 * the tool waits until the page says the position on screen is complete
 * and private (./page.js `whatIsMissing`); it scrolls and clicks as the
 * shot says in between. The pictures are written to the tool's folder.
 */

const fs = require("node:fs");
const path = require("node:path");
const { TOOL_COMMAND, TOOL_FOLDER } = require("./tool");
const { launchChrome, openPage } = require("./chrome");
const {
  DASHBOARD,
  PRIVACY_CHOICES,
  PRIVACY_THRESHOLD_KEY,
  acceptDisclosure,
  boxOf,
  inPage,
  isShown,
  listsPositions,
  middleOf,
  saveChoices,
  scrollToElement,
  scrollToEnd,
  whatIsMissing,
} = require("./page");
const {
  PICTURE_PREFIX,
  positionAddress,
  positionsAsked,
  readShotList,
  shotsByPosition,
} = require("./shots");

/** Where the pictures go, in the tool's folder. */
const SHOTS_FOLDER = path.join(TOOL_FOLDER, "shots");

/** The headless Chrome's own profile, in the tool's folder. */
const CHROME_PROFILE_FOLDER = path.join(TOOL_FOLDER, "chrome-profile");

/** The gap kept above what the page is scrolled to, in pixels. */
const _SCROLL_GAP = 20;

/** The margin kept around a part of the page, in pixels. */
const _PART_MARGIN = 4;

/** How often a wait looks again, in milliseconds. */
const _LOOK_EVERY_MS = 500;

/** How long the page is given to load, and a clicked thing to show. */
const _PAGE_WAIT_MS = 60000;

/** A minute, in milliseconds. */
const _MINUTE_MS = 60000;

/** The window of the first load, which no picture is taken of. */
const _FIRST_WINDOW = Object.freeze({ width: 1280, height: 900 });

/** What `shoot` says when a stop signal ended it. */
const _STOPPED = "Stopped before all was taken.";

/**
 * Ask again and again until nothing is missing, saying each new thing
 * that is.
 *
 * @param {object} run  The tool's run (./index.js `_runOf`), with
 *   `toldToStop`, which says whether a stop signal has come.
 * @param {() => Promise<string>} ask  Gives what is missing, or "" when
 *   nothing is. An ask that fails counts as its error still missing, as
 *   one made while the page is between two addresses does.
 * @param {number} forMs  How long to go on.
 * @throws {Error} When the time is up, naming what was missing last, or
 *   a stop signal has come. The signal is looked for after each ask,
 *   since it closes the Chrome and so fails the ask under way.
 */
async function _until(run, ask, forMs) {
  const until = run.now() + forMs;
  let said = null;
  for (;;) {
    let missing;
    try {
      missing = await ask();
    } catch (error) {
      missing = error.message;
    }
    if (run.toldToStop()) throw new Error(_STOPPED);
    if (missing === "") return;
    if (run.now() >= until) throw new Error(`Gave up waiting for ${missing}.`);
    if (missing !== said) run.say(`  waiting for ${missing} ...`);
    said = missing;
    await run.sleep(_LOOK_EVERY_MS);
  }
}

/**
 * The copy's status, as its server gives it.
 *
 * @param {object} run
 * @param {string} origin  The copy's origin.
 * @returns {Promise<object|null>} Null when the copy does not answer.
 */
async function _copyStatus(run, origin) {
  let answer;
  try {
    answer = await run.fetch(`${origin}/api/status`);
  } catch {
    return null;
  }
  return answer.ok ? answer.json() : null;
}

/**
 * What the copy still lacks before its positions can be photographed.
 *
 * @param {object|null} status  The copy's status.
 * @param {string} origin       The copy's origin.
 * @returns {string} What is missing, or "".
 */
function whatCopyLacks(status, origin) {
  if (status === null) return "the copy to answer";
  if (status.global.walletUnlocked !== true)
    return `the wallet's unlock, in a browser at ${origin}`;
  const starting = status.global.startingManagedPositions;
  if (starting !== null && starting !== undefined)
    return (
      "the copy to start its managed positions " +
      `(${starting.done} of ${starting.total} started)`
    );
  return "";
}

/**
 * Wait until the copy is unlocked and has started its positions.
 *
 * @param {object} run
 * @param {string} origin  The copy's origin.
 * @param {number} forMs   How long to wait.
 * @returns {Promise<object[]>} The copy's managed positions.
 * @throws {Error} When the copy does not answer at all, or the time is up.
 */
async function _managedPositions(run, origin, forMs) {
  let status = await _copyStatus(run, origin);
  if (status === null)
    throw new Error(
      `No copy answers at ${origin}. Start it first, in a terminal of ` +
        `its own: ${TOOL_COMMAND} -- start`,
    );
  await _until(
    run,
    async () => {
      status = await _copyStatus(run, origin);
      return whatCopyLacks(status, origin);
    },
    forMs,
  );
  return status.global.managedPositions;
}

/**
 * The text Chrome runs in each page before the dashboard's own scripts:
 * it saves Privacy Mode as on, and the dollar threshold when one is
 * given.
 *
 * @param {string} origin  The copy's origin.
 * @param {number|undefined} threshold  Dollar amounts above it are blurred.
 * @returns {string}
 */
function privacyBeforeLoad(origin, threshold) {
  const choices = { ...PRIVACY_CHOICES };
  if (threshold !== undefined)
    choices[PRIVACY_THRESHOLD_KEY] = String(threshold);
  return inPage(saveChoices, origin, choices);
}

/**
 * Go to an address of the dashboard and accept its Disclosure, which
 * shows at every load.
 *
 * @param {object} run
 * @param {object} page  The tab (./chrome.js `openPage`).
 * @param {string} url
 * @throws {Error} When the dashboard's page does not come.
 */
async function _open(run, page, url) {
  await page.goto(url);
  await _until(
    run,
    async () =>
      (await page.evaluate(inPage(acceptDisclosure, DASHBOARD)))
        ? ""
        : "the dashboard's page",
    _PAGE_WAIT_MS,
  );
}

/**
 * Load the dashboard once at its root and wait for its list of the
 * wallet's positions, which the browser then keeps. The dashboard opens
 * a position's own address only in a browser that holds those positions.
 *
 * @param {object} run
 * @param {object} chrome  The Chrome (./chrome.js `launchChrome`).
 * @param {object} with_
 * @param {string} with_.origin      The copy's origin.
 * @param {string} with_.beforeLoad  What runs before the page's scripts.
 * @param {number} with_.waitMs      How long to wait for the list.
 */
async function _learnPositions(run, chrome, { origin, beforeLoad, waitMs }) {
  const page = await openPage(chrome.connection, {
    ..._FIRST_WINDOW,
    beforeLoad,
  });
  try {
    await _open(run, page, `${origin}/`);
    await _until(
      run,
      async () =>
        (await page.evaluate(inPage(listsPositions, DASHBOARD)))
          ? ""
          : "the dashboard's list of positions",
      waitMs,
    );
  } finally {
    if (!run.toldToStop()) await page.close();
  }
}

/**
 * Do one thing a shot asks for before or after its picture.
 *
 * @param {object} run
 * @param {object} page  The tab (./chrome.js `openPage`).
 * @param {object} shot  The shot, for its name.
 * @param {{click?: string, waitFor?: string, text?: string,
 *   scrollToEnd?: string}} step  A click goes to the middle of its
 *   element, with the mouse. A wait ends once an element shows, holding
 *   the step's words when it gives any. A scroll takes its element to
 *   the end of what it holds.
 * @throws {Error} When what is to be clicked is not in the window, what
 *   is waited for does not show, or what is to be scrolled holds no more
 *   than it shows.
 */
async function _doStep(run, page, shot, step) {
  if (step.click !== undefined) {
    const middle = await page.evaluate(inPage(middleOf, step.click));
    if (middle === null)
      throw new Error(
        `${shot.name}: nothing to click in the window at ${step.click}.`,
      );
    await page.clickAt(middle.x, middle.y);
    return;
  }
  if (step.scrollToEnd !== undefined) {
    const scrolled = await page.evaluate(inPage(scrollToEnd, step.scrollToEnd));
    if (!scrolled)
      throw new Error(
        `${shot.name}: nothing to scroll to its end at ${step.scrollToEnd}.`,
      );
    return;
  }
  const text = step.text ?? null;
  const awaited =
    text === null
      ? `${step.waitFor} to show`
      : `${step.waitFor} to show "${text}"`;
  await _until(
    run,
    async () =>
      (await page.evaluate(inPage(isShown, step.waitFor, text))) ? "" : awaited,
    _PAGE_WAIT_MS,
  );
}

/**
 * Do a shot's steps, take its picture, and then do what the shot says
 * puts back what its steps changed. That is done whether or not the
 * picture was taken, once a step has been done, so that a picture that
 * fails leaves no changed setting behind.
 *
 * @param {object} run
 * @param {object} page  The tab, its page ready and scrolled.
 * @param {object} shot
 * @param {() => Promise<void>} ready  Waits until the page is ready.
 * @returns {Promise<Buffer>} The png.
 */
async function _stepsAndPicture(run, page, shot, ready) {
  let stepDone = false;
  try {
    for (const step of shot.steps ?? []) {
      await _doStep(run, page, shot, step);
      stepDone = true;
    }
    await ready();
    return await _picture(page, shot);
  } finally {
    if (stepDone && !run.toldToStop())
      for (const step of shot.after ?? []) await _doStep(run, page, shot, step);
  }
}

/**
 * The picture a shot asks for, of a page that is ready: the window, or
 * the part of it the shot names.
 *
 * @param {object} page  The tab.
 * @param {object} shot
 * @returns {Promise<Buffer>} The png.
 * @throws {Error} When the part is not shown, or not whole in the window.
 */
async function _picture(page, shot) {
  if (shot.part === undefined) return page.picture();
  const box = await page.evaluate(inPage(boxOf, shot.part, _PART_MARGIN));
  if (box === null)
    throw new Error(`${shot.name}: ${shot.part} is not shown in the page.`);
  if (!box.inWindow)
    throw new Error(
      `${shot.name}: ${shot.part} is not whole in a window of ` +
        `${shot.width} by ${shot.height}. Scroll to it, or give the shot ` +
        "a larger window.",
    );
  const { x, y, width, height } = box;
  return page.picture({ x, y, width, height });
}

/**
 * Take one picture, in a tab of its own.
 *
 * @param {object} run
 * @param {object} chrome  The Chrome (./chrome.js `launchChrome`).
 * @param {object} with_
 * @param {object} with_.shot       The shot.
 * @param {object} with_.position   Its position: `key` and `tokenId`.
 * @param {string} with_.origin     The copy's origin.
 * @param {string} with_.beforeLoad What runs before the page's scripts.
 * @param {number} with_.waitMs     How long to wait for the position.
 * @returns {Promise<Buffer>} The png.
 */
async function _takeOne(run, chrome, with_) {
  const { shot, position, origin, beforeLoad, waitMs } = with_;
  const page = await openPage(chrome.connection, {
    width: shot.width,
    height: shot.height,
    beforeLoad,
  });
  const ready = () =>
    _until(
      run,
      () => page.evaluate(inPage(whatIsMissing, DASHBOARD, position.tokenId)),
      waitMs,
    );
  try {
    await _open(run, page, origin + positionAddress(position.key));
    await ready();
    const scrollTo = shot.scrollTo ?? "body";
    const gap = shot.scrollTo === undefined ? 0 : _SCROLL_GAP;
    if (!(await page.evaluate(inPage(scrollToElement, scrollTo, gap))))
      throw new Error(`${shot.name}: nothing to scroll to at ${scrollTo}.`);
    return await _stepsAndPicture(run, page, shot, ready);
  } finally {
    if (!run.toldToStop()) await page.close();
  }
}

/**
 * Take each picture of each group and write it to the tool's folder.
 *
 * @param {object} run
 * @param {object} chrome  The Chrome.
 * @param {object} with_
 * @param {{position: object, shots: object[]}[]} with_.groups
 * @param {string} with_.origin      The copy's origin.
 * @param {string} with_.beforeLoad  What runs before the page's scripts.
 * @param {number} with_.waitMs      How long to wait for a position.
 * @returns {Promise<number>} How many were taken.
 */
async function _takeAll(run, chrome, { groups, origin, beforeLoad, waitMs }) {
  const shotsDir = path.join(run.root, SHOTS_FOLDER);
  fs.mkdirSync(shotsDir, { recursive: true });
  let taken = 0;
  for (const { position, shots } of groups)
    for (const shot of shots) {
      run.say(`${shot.name} ...`);
      const png = await _takeOne(run, chrome, {
        shot,
        position,
        origin,
        beforeLoad,
        waitMs,
      });
      const file = `${PICTURE_PREFIX}${shot.name}.png`;
      fs.writeFileSync(path.join(shotsDir, file), png);
      run.print(path.join(SHOTS_FOLDER, file));
      taken += 1;
    }
  return taken;
}

/**
 * `shoot`: take the pictures.
 *
 * A stop signal closes the Chrome and ends the command; the pictures
 * taken until then are kept. Whatever call to Chrome the signal cut
 * off, the command says that it was stopped.
 *
 * @param {object} run  The tool's run (./index.js `_runOf`).
 * @param {object} options  The command's options: `port`, `main`,
 *   `charts`, `only`, `chrome`, `waitMinutes`, `privacyThreshold`.
 * @returns {Promise<number>} The exit code.
 */
async function shoot(run, options) {
  const origin = `http://127.0.0.1:${options.port}`;
  const waitMs = options.waitMinutes * _MINUTE_MS;
  let chrome = null;
  let stopAsked = false;
  const running = { ...run, toldToStop: () => stopAsked };
  run.onStopSignal(() => {
    stopAsked = true;
    if (chrome !== null) chrome.close();
  });
  try {
    const shots = readShotList(run.shotListFile);
    const managed = await _managedPositions(running, origin, waitMs);
    const positions = positionsAsked(options, managed);
    const { groups, leftOut } = shotsByPosition(shots, options.only, positions);
    if (groups.length === 0)
      throw new Error(
        "No picture to take: say which positions with --main and --charts.",
      );
    chrome = await launchChrome(running, {
      program: options.chrome,
      profileDir: path.join(run.root, CHROME_PROFILE_FOLDER),
    });
    const beforeLoad = privacyBeforeLoad(origin, options.privacyThreshold);
    const with_ = { groups, origin, beforeLoad, waitMs };
    await _learnPositions(running, chrome, with_);
    const taken = await _takeAll(running, chrome, with_);
    const took = taken === 1 ? "Took 1 picture" : `Took ${taken} pictures`;
    run.say(`${took}. Look at each before you publish it.`);
    if (leftOut.length > 0)
      run.say(`Left out, their position not given: ${leftOut.join(", ")}`);
    return 0;
  } catch (error) {
    run.say(stopAsked ? _STOPPED : error.message);
    return 1;
  } finally {
    if (chrome !== null) chrome.close();
  }
}

module.exports = {
  CHROME_PROFILE_FOLDER,
  SHOTS_FOLDER,
  privacyBeforeLoad,
  shoot,
  whatCopyLacks,
};

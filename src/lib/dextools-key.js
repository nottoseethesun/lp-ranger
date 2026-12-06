"use strict";

/**
 * @file src/lib/dextools-key.js
 * @description
 * The DexTools api key: the plans a key belongs to, the pace each plan
 * allows, how a key's plan is found, and how every request to DexTools
 * is sent.
 *
 * DexTools answers only with an api key. A key belongs to one of its
 * plans, and each plan is asked at an address of its own, the plan's
 * name a part of it. A key sent to another plan's address is refused.
 * The key file keeps no plan beside a key, so LP Ranger finds it: it
 * asks each plan's address about the key in turn, and the one that takes
 * the key is the key's plan (`dexToolsPlanOf`). The plan is held in
 * memory with the key (./api-key-holder.js) and found again after a
 * restart.
 *
 * Each plan allows so many requests a second and so many at one time.
 * Every request LP Ranger makes to DexTools, a price's and a key check's
 * alike, is sent in a turn (`inDexToolsTurn`): no more turns are under
 * way at once than the plan allows, and each starts no sooner after the
 * one before than the plan's pace allows. A turn ends only when its
 * caller has read the answer, so what one request learns, such as a
 * refusal of the key, is known before the next one waiting is sent. The
 * figures are `dexTools.plans` in price-services.json, set under each
 * plan's own limits. While a key's plan is not known, the slowest plan's
 * figures are kept to.
 *
 * The header the key goes in is that of the DexTools client of
 * crypto-price-fetchers, whose own key check asks each plan the request
 * this one asks. The address, and the time a request is given to answer
 * (`dexTools.requestTimeoutSec`), are LP Ranger's settings, as every
 * price service's are; test/dextools-key.test.js holds the shipped
 * address to that client's.
 *
 * The server asks about a key when it is saved, when the keys are opened
 * and when the key dialog opens; the headless bot when it opens the keys
 * (./price-service-keys.js). The bot's price lookups send their requests
 * through here (src/bot/dextools-prices.js).
 */

const {
  DEXTOOLS_KEY_HEADER,
} = require("crypto-price-fetchers/dex-prices/dextools");
const {
  fetchWithinTimeLimit,
} = require("crypto-price-fetchers/lib/time-limited-fetch");
const { log } = require("./log");
const { readAnswerBody, replyForLog } = require("./http-error-reply");
const { loadMergedDefaults } = require("./load-merged-defaults");
const { getApiKey, getApiKeyType, setApiKey } = require("./api-key-holder");
const { priceServiceBaseUrl } = require("./price-service-urls");
const { priceServiceNumber } = require("./price-service-settings");

/** The settings file that holds DexTools's address, plans and figures. */
const _FILE = "price-services.json";

/** DexTools's key in price-services.json. */
const _SETTINGS = "dexTools";

/** The name DexTools's api key is stored and held under. */
const _SERVICE = "dextools";

/**
 * The request a plan is asked about a key with: DexTools's list of
 * blockchains, which names no coin.
 */
const _PLAN_CHECK_PATH = "/blockchain?sort=name&order=asc";

/**
 * The pace of the requests to DexTools: when the next may start, how
 * many are under way, and those waiting for one to end.
 */
const _pace = { nextStartMs: 0, underWay: 0, waiting: [] };

/** The finding of a key's plan that is under way, which every asker shares. */
let _finding = null;

/**
 * DexTools's plans, each by the name it has in its address, in the order
 * a key is asked about at each: the plans `dexTools.plans` in
 * price-services.json gives figures for, in that file's order. No list
 * of them is written in code.
 *
 * @returns {string[]}
 */
function dexToolsPlanNames() {
  return Object.keys(loadMergedDefaults(_FILE)[_SETTINGS].plans);
}

/**
 * The pace LP Ranger keeps to with a key of a plan (`dexTools.plans` in
 * price-services.json).
 *
 * @param {string|null} plan  One of DexTools's plans
 *   (`dexToolsPlanNames`).
 * @returns {{requestsPerSecond: number, requestsAtOnce: number}|null}
 *   null for a plan DexTools does not have, as a key whose plan is not
 *   yet found has none.
 */
function dexToolsPlanFigures(plan) {
  if (!dexToolsPlanNames().includes(plan)) return null;
  const at = `${_SETTINGS}.plans.${plan}`;
  return {
    requestsPerSecond: priceServiceNumber(`${at}.requestsPerSecond`),
    requestsAtOnce: priceServiceNumber(`${at}.requestsAtOnce`),
  };
}

/**
 * The slowest plan's figures: the pace kept to while a key's plan is not
 * known.
 *
 * @returns {{requestsPerSecond: number, requestsAtOnce: number}}
 */
function _slowestFigures() {
  const all = dexToolsPlanNames().map(dexToolsPlanFigures);
  return {
    requestsPerSecond: Math.min(...all.map((f) => f.requestsPerSecond)),
    requestsAtOnce: Math.min(...all.map((f) => f.requestsAtOnce)),
  };
}

/**
 * Wait for a request's turn: until fewer are under way than the pace
 * allows at once, and until the pace's time since the last start has
 * passed.
 *
 * @param {{requestsPerSecond: number, requestsAtOnce: number}} figures
 *   The pace to keep to.
 * @returns {Promise<void>}
 */
async function _takeTurn(figures) {
  while (_pace.underWay >= figures.requestsAtOnce)
    await new Promise((resolve) => _pace.waiting.push(resolve));
  _pace.underWay += 1;
  const now = Date.now();
  const startMs = Math.max(now, _pace.nextStartMs);
  _pace.nextStartMs = startMs + 1000 / figures.requestsPerSecond;
  if (startMs > now)
    await new Promise((resolve) => setTimeout(resolve, startMs - now));
}

/** End a request's turn, and let the next one waiting take its own. */
function _endTurn() {
  _pace.underWay -= 1;
  const next = _pace.waiting.shift();
  if (next !== undefined) next();
}

/**
 * An answer as the callers read it: its http status, whether that is a
 * success, and its body: a success parsed, or null when it is not JSON;
 * an error's reply parsed when it is JSON, else its text, so it can be
 * logged (`readAnswerBody`, src/lib/http-error-reply.js).
 * @typedef {{ok: boolean, status: number, body: *}} DexToolsAnswer
 */

/**
 * Send one request to DexTools with a key and read its answer. Called
 * only inside a turn.
 *
 * @param {string} plan  The plan whose address is asked.
 * @param {string} path  The request's path and query below the plan's
 *   address.
 * @param {string} key   The key, sent in its header and never in the url.
 * @returns {Promise<DexToolsAnswer>}
 * @throws {Error} When DexTools cannot be reached, or gives no answer in
 *   the time a request is given.
 */
async function _send(plan, path, key) {
  const res = await fetchWithinTimeLimit(
    `${priceServiceBaseUrl(_SETTINGS)}/${plan}/v2${path}`,
    {
      method: "GET",
      headers: { Accept: "application/json", [DEXTOOLS_KEY_HEADER]: key },
      // A redirect to another address would carry the key there.
      redirect: "error",
    },
    {
      timeoutMs: priceServiceNumber(`${_SETTINGS}.requestTimeoutSec`) * 1000,
      name: "DexTools",
    },
  );
  const body = await readAnswerBody(res);
  return { ok: res.ok, status: res.status, body };
}

/**
 * Run a caller's work in a turn at DexTools: when the plan's pace allows
 * a request, `work` is handed the way to send one, and the turn ends
 * when `work` has ended. So `work` decides, at the moment its turn
 * comes, whether its request is still worth sending, and reads the
 * answer before the next request waiting is sent.
 *
 * @template T
 * @param {object} o
 * @param {string} o.plan  The plan whose address is asked.
 * @param {string} o.key   The key.
 * @param {{requestsPerSecond: number, requestsAtOnce: number}} [o.figures]
 *   The pace to keep to; left out, the plan's own.
 * @param {(send: (path: string) => Promise<DexToolsAnswer>) => Promise<T>} work
 *   What to do in the turn. `send` sends one request, given its path and
 *   query below the plan's address, such as `/token/pulse/0x…/price`.
 * @returns {Promise<T>}  What `work` answers.
 * @throws {*} What `work` throws.
 */
async function inDexToolsTurn({ plan, key, figures }, work) {
  await _takeTurn(figures ?? dexToolsPlanFigures(plan));
  try {
    return await work((path) => _send(plan, path, key));
  } finally {
    _endTurn();
  }
}

/**
 * Send one request to DexTools with a key, in a turn of its own.
 *
 * @param {object} o
 * @param {string} o.plan  The plan whose address is asked.
 * @param {string} o.path  The request's path and query below the plan's
 *   address.
 * @param {string} o.key   The key.
 * @param {{requestsPerSecond: number, requestsAtOnce: number}} [o.figures]
 *   The pace to keep to; left out, the plan's own.
 * @returns {Promise<DexToolsAnswer>}
 * @throws {Error} As `_send` throws.
 */
function dexToolsRequest({ plan, path, key, figures }) {
  return inDexToolsTurn({ plan, key, figures }, (send) => send(path));
}

/**
 * The error for an answer that says neither that a plan takes a key nor
 * that it refuses it. Its `status` holds the answer's http status, and
 * its `reply` what DexTools answered; its message, which the operator
 * may be shown, names the status alone.
 *
 * @param {number} status  The http status of the answer.
 * @param {*} reply  The answer's body.
 * @returns {Error}
 */
function _unanswered(status, reply) {
  return Object.assign(new Error(`DexTools answered with status ${status}`), {
    status,
    reply,
  });
}

/**
 * Whether a plan's address takes a key: asked with DexTools's list of
 * blockchains, at a pace.
 *
 * @param {string} plan  The plan whose address is asked.
 * @param {string} key   The key.
 * @param {{requestsPerSecond: number, requestsAtOnce: number}} [figures]
 *   The pace to keep to; left out, the plan's own.
 * @returns {Promise<boolean>}  false when the address refuses the key
 *   (http 401 or 403), which is logged with DexTools's reply.
 * @throws {Error} When DexTools does not answer, or answers with any
 *   other status, which is then the error's `status`.
 */
async function _planTakes(plan, key, figures) {
  const { status, body } = await dexToolsRequest({
    plan,
    path: _PLAN_CHECK_PATH,
    key,
    figures,
  });
  if (status === 200) return true;
  const reply = replyForLog(body, [key]);
  if (status === 401 || status === 403) {
    log.info(
      "[dextools] The %s plan's address does not take the key (status %d, its reply: %s)",
      plan,
      status,
      reply,
    );
    return false;
  }
  log.warn(
    "[dextools] The %s plan's address answered status %d, its reply: %s",
    plan,
    status,
    reply,
  );
  throw _unanswered(status, body);
}

/**
 * The plan DexTools takes a key at: each plan's address is asked about
 * the key in turn, at the slowest plan's pace, and the first that takes
 * it is the key's plan.
 *
 * @param {string} key  The key.
 * @returns {Promise<string|null>}  One of DexTools's plans
 *   (`dexToolsPlanNames`), or null when every plan's address refuses the
 *   key.
 * @throws {Error} When DexTools does not answer, or answers so that
 *   neither can be told; an answer's http status is the error's
 *   `status`.
 */
async function dexToolsPlanOf(key) {
  const figures = _slowestFigures();
  for (const plan of dexToolsPlanNames())
    if (await _planTakes(plan, key, figures)) return plan;
  return null;
}

/**
 * Hold a key's plan in memory with the key, unless another key has taken
 * the key's place meanwhile.
 *
 * @param {string} key  The key the plan was found for.
 * @param {string|null} plan  Its plan, or null to forget the one held.
 */
function _holdPlan(key, plan) {
  if (getApiKey(_SERVICE) === key) setApiKey(_SERVICE, key, plan);
}

/**
 * The plan of the key held in memory: the one found before, else found
 * now and held with the key. Callers that ask while a finding is under
 * way share it, so a key is asked about once however many lookups need
 * its plan at the same moment.
 *
 * @returns {Promise<string|null>}  The plan, or null with no key held or
 *   when every plan's address refuses the key.
 * @throws {Error} As `dexToolsPlanOf` throws.
 */
async function heldDexToolsPlan() {
  const key = getApiKey(_SERVICE);
  if (!key) return null;
  const known = getApiKeyType(_SERVICE);
  if (known !== null) return known;
  if (_finding === null || _finding.key !== key) {
    const finding = { key, promise: null };
    finding.promise = dexToolsPlanOf(key)
      .then((plan) => {
        _holdPlan(key, plan);
        return plan;
      })
      .finally(() => {
        if (_finding === finding) _finding = null;
      });
    _finding = finding;
  }
  return _finding.promise;
}

/**
 * The plan that takes the held key now. The plan held with the key is
 * asked first. When its address no longer takes the key, as after the
 * operator changes plan, the plan is forgotten and found again.
 *
 * @param {string} key  The key held.
 * @returns {Promise<string|null>}  As `heldDexToolsPlan` answers.
 * @throws {Error} As `dexToolsPlanOf` throws.
 */
async function _planTakingKeyNow(key) {
  const known = getApiKeyType(_SERVICE);
  if (known !== null) {
    if (await _planTakes(known, key)) return known;
    _holdPlan(key, null);
  }
  return heldDexToolsPlan();
}

/**
 * Ask DexTools about the key held in memory, and hold the key's plan
 * with it.
 *
 * @returns {Promise<string|null>}  "valid" when a plan takes the key,
 *   "quota" when DexTools refuses for too many requests (http 429),
 *   "invalid" when every plan's address refuses the key, or null with no
 *   key held.
 * @throws {Error} When DexTools cannot be asked.
 */
async function pingDexTools() {
  const key = getApiKey(_SERVICE);
  if (!key) return null;
  log.info("[dextools] Asking DexTools about the key");
  try {
    const plan = await _planTakingKeyNow(key);
    if (plan === null) {
      log.warn("[dextools] Key INVALID: no plan's address takes it");
      return "invalid";
    }
    log.info("[dextools] Key valid, on the %s plan", plan);
    return "valid";
  } catch (err) {
    if (err.status !== 429) throw err;
    log.warn(
      "[dextools] Key has had too many requests for now (status 429, its reply: %s)",
      replyForLog(err.reply, [key]),
    );
    return "quota";
  }
}

/** Forget the pace and any finding under way (tests only). */
function _resetForTest() {
  _pace.nextStartMs = 0;
  _pace.underWay = 0;
  _pace.waiting.length = 0;
  _finding = null;
}

module.exports = {
  dexToolsPlanNames,
  dexToolsPlanFigures,
  inDexToolsTurn,
  dexToolsRequest,
  dexToolsPlanOf,
  heldDexToolsPlan,
  pingDexTools,
  _resetForTest,
};

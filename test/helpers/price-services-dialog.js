"use strict";

/**
 * @file test/helpers/price-services-dialog.js
 * @description What the tests of the Price Services dialog share: the
 *   dialog itself, cloned from the real page, and a stand-in for the
 *   server it talks to.
 *
 *   The dialog is the one in src/client/web/index.html, mounted with the
 *   menu item and the Activity Log, so a control the script looks up by
 *   an id the page does not have fails its test. The stand-in server
 *   holds the settings and each key's state as a case sets them, answers
 *   the four requests the dialog makes, and notes every one. As the real
 *   server does, it refuses a request that changes anything unless the
 *   request carries the server's token, which the page has to ask for.
 *
 *   A caller registers jsdom (`global-jsdom/register`) before using it.
 */

const { indexHtmlDocument } = require("./index-html");
const { CSRF_REFUSALS } = require("../../src/server/csrf-refusals");
const SHIPPED = require("../../app-config/app-defaults-for-user-configurable/bot-config-defaults.json");

/** The ranking of the services that give only a price now, by its setting. */
const CURRENT = "currentOnlyPriceServiceOrder";

/** The ranking of the services that give a past price too, by its setting. */
const PAST = "currentAndHistoricalPriceServiceOrder";

/**
 * A server that holds settings and keys' states, and notes what it is
 * sent.
 * @returns {object}
 */
function standInServer() {
  return {
    states: { coingecko: "none", dextools: "none", moralis: "none" },
    global: {
      [CURRENT]: [...SHIPPED[CURRENT]],
      [PAST]: [...SHIPPED[PAST]],
      coingeckoEnabled: true,
      dextoolsEnabled: true,
      moralisEnabled: true,
    },
    /** What a save of each service's key answers; a refusal has `ok: false`. */
    keySaves: {},
    /** The answer to a save of the settings; a refusal has `ok: false`. */
    configAnswer: { ok: true },
    configPosts: [],
    keyPosts: [],
    statusAsked: 0,
    /*-
     *  The token a request that changes anything must carry, as the real
     *  server's does, and how often the page asked for it.
     */
    csrfToken: "the-token-this-server-gave",
    tokenAsked: 0,
    /*-
     *  A case may hold back the answer about the keys' states, as a
     *  price service that is slow to answer holds the real one: a
     *  promise the answer waits for, or null to answer at once.
     */
    statesWaitFor: null,
    /** True to have the request for the settings fail, as a server that is down. */
    settingsUnreachable: false,
  };
}

/** An answer in the shape `fetch` resolves to, which can be read twice. */
function _json(status, body) {
  const answer = {
    ok: status === 200,
    status,
    json: async () => body,
    clone: () => answer,
  };
  return answer;
}

/**
 * Answer a request as a stand-in server does. A request that changes
 * anything is refused without the server's token, as the real server
 * refuses it, so a save sent without one saves nothing here either.
 * @param {object} server  As `standInServer` makes it.
 * @param {string} url
 * @param {object} [options]  The request's, as `fetch` takes them.
 * @returns {Promise<object>}  An answer in the shape `fetch` resolves to.
 */
async function serve(server, url, options = {}) {
  const path = String(url);
  const json = (body) => _json(200, body);
  if (path === "/api/csrf-token") {
    server.tokenAsked += 1;
    return json({ token: server.csrfToken });
  }
  if (path === "/api/api-keys/status") {
    server.statusAsked += 1;
    if (server.statesWaitFor !== null) await server.statesWaitFor;
    return json(server.states);
  }
  if (path === "/api/status") {
    if (server.settingsUnreachable) throw new Error("connection refused");
    return json({ global: server.global });
  }
  if (options.headers?.["x-csrf-token"] !== server.csrfToken)
    return _json(403, { ok: false, error: CSRF_REFUSALS.missing });
  if (path === "/api/config") {
    const patch = JSON.parse(options.body);
    server.configPosts.push(patch);
    if (server.configAnswer.ok !== false) Object.assign(server.global, patch);
    return json(server.configAnswer);
  }
  if (path === "/api/api-keys") {
    const body = JSON.parse(options.body);
    server.keyPosts.push(body);
    const answer = server.keySaves[body.service] ?? { ok: true };
    if (answer.ok !== false) server.states[body.service] = "valid";
    return json(answer);
  }
  throw new Error(`a request the dialog should not make: ${path}`);
}

/**
 * The page's own menu item, dialog and Activity Log, mounted afresh, with
 * the first set-up's dialog, which opens this one from a button.
 */
function mountPage() {
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...[
      "priceServicesBtn",
      "priceServicesModal",
      "walletModal",
      "actList",
      "tplActItem",
    ].map((id) => document.importNode(page.getElementById(id), true)),
  );
}

/** An element of the mounted page, by its id. */
const el = (id) => document.getElementById(id);

/** The services a ranking's drop-downs show, in place order. */
const shown = (setting) =>
  [...el(`${setting}Places`).querySelectorAll("select")].map((s) => s.value);

/** Choose a service in one place of a ranking, as an operator does. */
function choose(setting, place, service) {
  const select = el(`${setting}Place${place}`);
  select.value = service;
  select.dispatchEvent(new window.Event("change"));
}

/**
 * The Activity Log's entries, each as its title and its main line, in
 * the order they were logged. The log itself lists the newest first.
 */
const logged = () =>
  [...document.querySelectorAll("#actList .ai")]
    .map((entry) => [
      entry.querySelector('[data-tpl="title"]').textContent,
      entry.querySelector('[data-tpl="main"]').textContent,
    ])
    .reverse();

module.exports = {
  CURRENT,
  PAST,
  SHIPPED,
  standInServer,
  serve,
  mountPage,
  el,
  shown,
  choose,
  logged,
};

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
 *   the four requests the dialog makes, and notes every one.
 *
 *   A caller registers jsdom (`global-jsdom/register`) before using it.
 */

const { indexHtmlDocument } = require("./index-html");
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
  };
}

/**
 * Answer a request as a stand-in server does.
 * @param {object} server  As `standInServer` makes it.
 * @param {string} url
 * @param {object} [options]  The request's, as `fetch` takes them.
 * @returns {Promise<object>}  An answer in the shape `fetch` resolves to.
 */
async function serve(server, url, options = {}) {
  const path = String(url);
  const json = (body) => ({ ok: true, status: 200, json: async () => body });
  if (path === "/api/api-keys/status") {
    server.statusAsked += 1;
    return json(server.states);
  }
  if (path === "/api/status") return json({ global: server.global });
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

/** The page's own menu item, dialog and Activity Log, mounted afresh. */
function mountPage() {
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...["priceServicesBtn", "priceServicesModal", "actList", "tplActItem"].map(
      (id) => document.importNode(page.getElementById(id), true),
    ),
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

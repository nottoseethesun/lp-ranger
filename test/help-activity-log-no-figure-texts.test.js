"use strict";

/**
 * @file test/help-activity-log-no-figure-texts.test.js
 * @description The User Manual explains the two texts a Rebalance entry
 *   of the Activity Log can show in place of its figures, in the words
 *   the dashboard shows: "(> 1 position per pool)" and "(likely > 1
 *   position per pool)", as the entry template in index.html has them,
 *   with the limit as the dashboard's module holds it, a loss of more
 *   than 10,000% (`LIKELY_MORE_THAN_ONE_LOSS_PCT`,
 *   src/client/web/js/dashboard-activity-figures.js).
 *
 *   One FAQ entry answers for both texts, and Missing figures, in the
 *   Activity Log section, says how each is decided. Reading the words
 *   from the template and the limit from the module means a change to
 *   either fails here until the manual says the same.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { indexHtmlDocument } = require("./helpers/index-html");

const MANUAL = path.join(
  __dirname,
  "..",
  "src",
  "client",
  "web",
  "help-and-user-manual.html",
);

let manual;
let texts;
let limit;

before(async () => {
  manual = new window.DOMParser().parseFromString(
    fs.readFileSync(MANUAL, "utf8"),
    "text/html",
  );
  const tpl = indexHtmlDocument().getElementById("tplActItem").content;
  texts = ["finMoreThanOne", "finLikelyMoreThanOne"].map(
    (name) => tpl.querySelector(`[data-tpl="${name}"]`).textContent,
  );
  const figs =
    await import("../src/client/web/js/dashboard-activity-figures.js");
  limit = figs.LIKELY_MORE_THAN_ONE_LOSS_PCT.toLocaleString("en-US") + "%";
});

/**
 * Hold a text to the limit as the dashboard applies it: a loss of more
 * than the limit, which is a percent below the limit with a minus sign,
 * and no limit for a gain. A failure names the words that are missing.
 */
function assertStatesTheLimit(text) {
  for (const words of [
    `a loss of more than ${limit}`,
    `below -${limit}`,
    "A gain keeps its figure, whatever its size.",
  ])
    assert.ok(text.includes(words), words);
}

/** The text of a manual section: every element from its heading to the next. */
function sectionText(id) {
  const heading = manual.getElementById(id);
  assert.notEqual(heading, null, `the manual has #${id}`);
  const parts = [];
  for (
    let el = heading.nextElementSibling;
    el !== null && !/^H[1-6]$/.test(el.tagName);
    el = el.nextElementSibling
  )
    parts.push(el.textContent);
  return parts.join("\n");
}

describe("the dashboard's two texts for a Rebalance entry with no figure", () => {
  it("are the ones this test reads the manual for", () => {
    assert.deepEqual(texts, [
      "(> 1 position per pool)",
      "(likely > 1 position per pool)",
    ]);
    assert.equal(limit, "10,000%");
  });
});

describe("the User Manual's FAQ", () => {
  /** The FAQ's entry on the two texts. */
  const faqEntry = () => manual.getElementById("more-than-one-position-texts");

  it("has one entry that asks about both texts, in the dashboard's words", () => {
    const entry = faqEntry();
    assert.notEqual(entry, null, "the FAQ entry is there");
    assert.equal(entry.tagName, "LI");
    assert.equal(entry.parentElement.previousElementSibling.id, "faq");
    const question = entry.textContent.slice(
      0,
      entry.textContent.indexOf("A:"),
    );
    for (const text of texts) assert.ok(question.includes(text), text);
  });

  it("answers what each text means, with the limit the dashboard uses: a loss, never a gain", () => {
    const answer = faqEntry().textContent.slice(
      faqEntry().textContent.indexOf("A:"),
    );
    for (const text of texts) assert.ok(answer.includes(text), text);
    assertStatesTheLimit(answer);
  });

  it("points to the rule of one open position per pool, and to how each text is decided", () => {
    const links = [...faqEntry().querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    assert.ok(links.includes("#one-position-per-pool"));
    assert.ok(links.includes("#activity-log-missing-figures"));
  });
});

describe("the User Manual's Missing figures, in the Activity Log section", () => {
  it("says how each of the two texts is decided", () => {
    const section = sectionText("activity-log-missing-figures");
    for (const text of texts) assert.ok(section.includes(text), text);
  });

  it("states the limit the dashboard uses: a loss, never a gain", () => {
    const section = sectionText("activity-log-missing-figures");
    assertStatesTheLimit(section);
  });
});

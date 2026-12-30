/**
 * @file test/dialog-standard-buttons.test.js
 * @description Every dialog's Close and Cancel have the app's own button
 *   style.
 *
 *   A dialog's buttons are written by hand in
 *   `src/client/web/index.html`. One without the style's classes still
 *   works, but the browser draws it in its own way, as a plain white box,
 *   and nothing else fails. So the markup is checked for every dialog at
 *   once, and a new one is held to the same style.
 */

"use strict";

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { indexHtmlDocument } = require("./helpers/index-html");

const page = indexHtmlDocument();

/** The dialog a button is in, for the message of a failure. */
const dialogOf = (button) => button.closest(".modal-overlay")?.id;

describe("a dialog's buttons", () => {
  it("close it from its corner by the same button in every dialog", () => {
    const buttons = [
      ...page.getElementsByClassName("9mm-pos-mgr-modal-close-btn"),
    ];
    assert.ok(buttons.length > 10, "the dialogs were found");
    for (const button of buttons) {
      const where = dialogOf(button);
      assert.ok(button.classList.contains("modal-btn"), where);
      assert.ok(button.classList.contains("secondary"), where);
      assert.equal(button.textContent, "✕ Close", where);
    }
  });

  it("cancel in the quieter of the two styles, beside the one that acts", () => {
    const buttons = [...page.querySelectorAll(".modal-btn")].filter(
      (button) => button.textContent.trim() === "Cancel",
    );
    assert.ok(buttons.length > 5, "the dialogs were found");
    for (const button of buttons)
      assert.ok(button.classList.contains("secondary"), dialogOf(button));
  });
});

"use strict";

/**
 * @file src/lib/http-error-reply.js
 * @module http-error-reply
 * @description
 * What a service sent back with an http error, made fit for one log line.
 * Every line that logs an http error from a service logs the reply too,
 * so the log says why the service refused, not only that it did: a price
 * service names its own code and message, an rpc endpoint its error,
 * GitHub its rate limit.
 *
 * `readErrorReply` reads the reply from a `fetch` response, parsed when it
 * is JSON and as text when it is not, so a reply that is not JSON is kept
 * too. `replyForLog` shows it as one line: JSON as JSON, white space
 * folded, cut to `REPLY_LIMIT` characters, so a page of HTML an endpoint
 * answers with does not flood the log. Any secret the request carried,
 * such as an api key a service echoes back, is taken out first.
 * `errorWithReply` does the same for an error ethers raised for an rpc
 * endpoint's http error, which carries the endpoint's reply.
 *
 * Deliberately dependency-free, so the dashboard bundle can import it
 * too. Add no `require` to this file.
 */

/** The most of a reply one log line shows. */
const REPLY_LIMIT = 500;

/** What a line shows for a reply that holds nothing. */
const NO_REPLY = "(no reply)";

/**
 * The reply of an http error, read from its `fetch` response: parsed when
 * it is JSON, else its text. A response whose reply cannot be read gives
 * null. Read once: a response's reply cannot be read twice.
 *
 * @param {{text: function(): Promise<string>}} res  The response.
 * @returns {Promise<*>}
 */
async function readErrorReply(res) {
  let text;
  try {
    text = await res.text();
  } catch {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * A response's body as a request's caller reads it: a success parsed as
 * JSON, or null when it is not JSON; an error's reply as
 * `readErrorReply` reads it, kept as text when it is not JSON, for the
 * log line that tells the error.
 *
 * @param {{ok: boolean, json: function(): Promise<*>,
 *   text: function(): Promise<string>}} res  The response.
 * @returns {Promise<*>}
 */
async function readAnswerBody(res) {
  if (!res.ok) return readErrorReply(res);
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * A value as text: a string as it is, anything else as JSON, or as the
 * language writes it when it cannot be JSON.
 *
 * @param {*} value  The reply.
 * @returns {string}
 */
function _asText(value) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * A reply as one line of a log: its text, every secret given taken out,
 * white space folded, and cut to `REPLY_LIMIT` characters; "(no reply)"
 * when it holds nothing.
 *
 * @param {*} reply  The reply: parsed JSON, text, or nothing.
 * @param {Array<string|null|undefined>} [secrets]  What the request
 *   carried that must not be logged, such as its api key; each is taken
 *   out wherever it appears. Empty ones are passed by.
 * @returns {string}
 */
function replyForLog(reply, secrets = []) {
  if (reply === null || reply === undefined) return NO_REPLY;
  let text = _asText(reply);
  for (const secret of secrets)
    if (typeof secret === "string" && secret.length > 0)
      text = text.split(secret).join("[key]");
  text = text.replace(/\s+/g, " ").trim();
  if (text === "") return NO_REPLY;
  return text.length > REPLY_LIMIT ? text.slice(0, REPLY_LIMIT) + "…" : text;
}

/**
 * An error's text for a log line, with the reply it carries when it is an
 * http error ethers raised. ethers keeps the endpoint's reply on such an
 * error (`info.responseBody`), and its short message leaves it out.
 *
 * @param {*} err  The error.
 * @returns {string}
 */
function errorWithReply(err) {
  const text = err?.shortMessage || err?.message || String(err);
  const body = err?.info?.responseBody;
  return body === undefined || body === null
    ? text
    : `${text}, its reply: ${replyForLog(body)}`;
}

module.exports = {
  readErrorReply,
  readAnswerBody,
  replyForLog,
  errorWithReply,
  REPLY_LIMIT,
};

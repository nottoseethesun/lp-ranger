"use strict";

/**
 * @file test/http-error-reply.test.js
 * @description What a service sent back with an http error, as one log
 *   line shows it (src/lib/http-error-reply.js): read from a response,
 *   parsed when it is JSON and as text when not; shown as JSON or text,
 *   white space folded, cut to a length, every secret given taken out;
 *   and an error ethers raised for an endpoint's http error, with the
 *   reply it carries.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  readErrorReply,
  readAnswerBody,
  replyForLog,
  errorWithReply,
  REPLY_LIMIT,
} = require("../src/lib/http-error-reply");

/** A response whose reply is `text`, as `fetch` answers. */
const answer = (text) => ({ text: async () => text });

describe("an http error's reply, read from its response", () => {
  it("is parsed when it is JSON", async () => {
    const reply = await readErrorReply(
      answer('{"status":{"error_code":10005}}'),
    );
    assert.deepEqual(reply, { status: { error_code: 10005 } });
  });

  it("is its text when it is not JSON", async () => {
    assert.equal(
      await readErrorReply(answer("<html>Bad Gateway</html>")),
      "<html>Bad Gateway</html>",
    );
  });

  it("is null when it cannot be read", async () => {
    const broken = {
      text: async () => {
        throw new Error("already read");
      },
    };
    assert.equal(await readErrorReply(broken), null);
  });
});

describe("an answer's body, as a request's caller reads it", () => {
  it("is a success parsed, or null when a success is not JSON", async () => {
    assert.deepEqual(
      await readAnswerBody(new Response('{"data":1}', { status: 200 })),
      { data: 1 },
    );
    assert.equal(
      await readAnswerBody(new Response("<html>", { status: 200 })),
      null,
    );
  });

  it("is an error's reply, kept as text when it is not JSON, for the log", async () => {
    assert.deepEqual(
      await readAnswerBody(new Response('{"error":"x"}', { status: 401 })),
      { error: "x" },
    );
    assert.equal(
      await readAnswerBody(new Response("Bad Gateway", { status: 502 })),
      "Bad Gateway",
    );
  });
});

describe("a reply as one log line", () => {
  it("shows JSON as JSON, and text with its white space folded", () => {
    assert.equal(
      replyForLog({ error: "coin not found" }),
      '{"error":"coin not found"}',
    );
    assert.equal(
      replyForLog("Too many\n  requests\tfor now "),
      "Too many requests for now",
    );
  });

  it("says so when there is no reply", () => {
    for (const nothing of [null, undefined, "", "   \n"])
      assert.equal(replyForLog(nothing), "(no reply)", String(nothing));
  });

  it("is cut at its limit, and says it was cut", () => {
    const line = replyForLog("x".repeat(REPLY_LIMIT + 50));
    assert.equal(line.length, REPLY_LIMIT + 1);
    assert.ok(line.endsWith("…"));
    assert.equal(replyForLog("x".repeat(REPLY_LIMIT)), "x".repeat(REPLY_LIMIT));
  });

  it("never shows a secret the request carried, wherever the reply echoes it", () => {
    const key = "CG-secret-key-123";
    const line = replyForLog({ message: `Invalid key ${key}`, echo: { key } }, [
      key,
      "",
      null,
      undefined,
    ]);
    assert.equal(line.includes(key), false, line);
    assert.equal(
      line,
      '{"message":"Invalid key [key]","echo":{"key":"[key]"}}',
    );
  });
});

describe("an error's text with the reply it carries", () => {
  it("adds an endpoint's reply to the short message of an error ethers raised", () => {
    const err = Object.assign(new Error("server response 429 (long)"), {
      shortMessage: "server response 429 Too Many Requests",
      info: { responseBody: '{"error":"rate limited"}' },
    });
    assert.equal(
      errorWithReply(err),
      'server response 429 Too Many Requests, its reply: {"error":"rate limited"}',
    );
  });

  it("is the error's message when it carries no reply", () => {
    assert.equal(
      errorWithReply(new Error("could not connect")),
      "could not connect",
    );
    assert.equal(
      errorWithReply(
        Object.assign(new Error("long"), { shortMessage: "short" }),
      ),
      "short",
    );
  });
});

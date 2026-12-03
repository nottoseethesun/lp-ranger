"use strict";

/**
 * @file util/dev/api-keys/ask-through.js
 * @description
 * Sends one request through the running forwarder and prints what the
 * price service answered: the tool's `ask` command.
 *
 * A forwarder (./forwarder.js) started in another terminal holds the
 * opened keys. It says how to reach it in the session file
 * (./session-file.js): the port it listens on and the access word a
 * request must carry. This reads the two, sends the request, and prints
 * the answer's body, with its status on a line of its own before it. So
 * a developer asks a keyed service from any terminal, and sees neither
 * the key nor the access word.
 *
 * Whatever status the service answers, the request went through, so the
 * exit code is 0: a refusal is often what the developer came to see. It
 * is 1 only when no forwarder answered.
 */

const { ACCESS_HEADER, FORWARDER_HOST } = require("./forwarder");
const { readSession, sessionFile } = require("./session-file");
const { TOOL_COMMAND } = require("./keep-keys");

/** How a forwarder is started, said when none answers. */
const _START_IT = `Start one in a terminal: ${TOOL_COMMAND} -- serve`;

/**
 * Send one request through the forwarder, and print its answer.
 *
 * @param {object} run  The tool's run (./index.js).
 * @param {(line: string) => void} run.print  Prints the answer's body.
 * @param {(line: string) => void} run.say    Prints the status, or why no
 *   request was sent.
 * @param {Function} run.fetch  Sends the request.
 * @param {string} [run.sessionDir]  Where the session file is; the
 *   tool's own folder unless given.
 * @param {string} target  The target's name, such as "dextools".
 * @param {string} pathAndQuery  The path below the target, with any
 *   query, such as "/standard/v2/blockchain?sort=name&order=asc".
 * @returns {Promise<number>} The exit code: 0 once a service's answer is
 *   printed, 1 when no forwarder answered.
 */
async function askThrough(run, target, pathAndQuery) {
  const session = readSession(run.sessionDir);
  if (session === null) {
    run.say(
      `No forwarder is running: ${sessionFile(run.sessionDir)} is not there. ${_START_IT}`,
    );
    return 1;
  }
  const rest = pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`;
  const url = `http://${FORWARDER_HOST}:${session.port}/${target}${rest}`;
  let answer;
  try {
    answer = await run.fetch(url, {
      headers: { [ACCESS_HEADER]: session.accessWord },
    });
  } catch (error) {
    const why = error.cause?.code ?? error.message;
    run.say(
      `The forwarder of ${sessionFile(run.sessionDir)} did not answer (${why}): it has ended. ${_START_IT}`,
    );
    return 1;
  }
  const retryAfter = answer.headers.get("retry-after");
  run.say(
    `http ${answer.status}` +
      (retryAfter === null ? "" : `, retry-after ${retryAfter}`),
  );
  run.print(await answer.text());
  return 0;
}

module.exports = { askThrough };

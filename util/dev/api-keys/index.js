"use strict";

/**
 * @file util/dev/api-keys/index.js
 * @description
 * The api-key tool: `npm run api-keys`. It keeps the api keys of
 * LP Ranger's price services (DexTools, CoinGecko, Moralis) from a
 * terminal, and lets a developer try a keyed api without holding its key.
 *
 * Keeping keys. With no command it lists the three services, each with
 * its key saved or not, and asks for each key not saved; `set` replaces
 * one; `check-password` says whether a password opens every key saved.
 * This is the key store of crypto-price-fetchers at work on LP Ranger's
 * own key file (./keep-keys.js): a key is typed at a prompt that shows
 * nothing, checked with its service, and saved encrypted with the
 * LP Ranger password, where the app and the dashboard read it too.
 *
 * Using keys. `serve` opens the saved keys with the LP Ranger password
 * and stays running as a forwarder (./forwarder.js): it sends a request
 * on to a service with the key added, and gives back the answer. `ask`
 * sends one request through it from any other terminal
 * (./ask-through.js). So a developer, or a program working for one,
 * sees what CoinGecko, DexTools or Moralis answers, and never the key or
 * the password: neither is printed, written to disk, or given to the
 * program that asks.
 *
 * This file is the tool's entry point: it declares the commands, and
 * runs when started with `node`.
 */

const { Command, CommanderError, InvalidArgumentError } = require("commander");
const { apiKeysPath } = require("../../../src/lib/api-key-store");
const { askPassword } = require("../../../src/lib/ask-password");
const { KEY_SERVICES, TARGETS, keyServiceNamed } = require("./key-services");
const {
  TOOL_COMMAND,
  checkPassword,
  listAndAsk,
  openSavedKeys,
  setOne,
} = require("./keep-keys");
const { startForwarder } = require("./forwarder");
const { removeSession, writeSession } = require("./session-file");
const { askThrough } = require("./ask-through");

/** How long the forwarder runs with no request, unless told otherwise. */
const _IDLE_MINUTES = 30;

/*-
 *  The longest idle time taken: twelve hours. It becomes a timer's delay,
 *  and a development session is over long before then.
 */
const _LONGEST_IDLE_MINUTES = 720;

/** What the help says after the commands. */
const _HELP_AFTER = `
Keys and the password are typed at a prompt that shows nothing of what is
typed, and no line shows a key's characters. Every key is saved with the
LP Ranger password, the one the dashboard asks for, in the file the app
reads. The wallet itself is never opened.

A key is saved once its service takes it. A CoinGecko key is checked as a
Demo key, then as a paid plan's key, and saved with the type CoinGecko
takes it as, which the list shows.

Examples:
  List each service's key, saved or not, and ask for each one not saved:
    $ ${TOOL_COMMAND}
  Replace the saved DexTools key:
    $ ${TOOL_COMMAND} -- set dextools
  Check a password against every saved key:
    $ ${TOOL_COMMAND} -- check-password
  Open the saved keys for a development session, in a terminal of its own:
    $ ${TOOL_COMMAND} -- serve
  Then, from any other terminal, ask a keyed service through it:
    $ ${TOOL_COMMAND} -- ask dextools /standard/v2/blockchain/pulse

Exit codes:
  0  every key asked for is saved or skipped; the password opens the keys;
     the forwarder ended; a service's answer was printed
  1  a key was not saved, the password does not open the keys, no
     forwarder answered, or the arguments were wrong`;

/** What the help of `serve` says after its options. */
const _SERVE_HELP_AFTER = `
It asks for the LP Ranger password, opens the saved keys, and stays
running. A request to it names a target and a path, and carries the
access word it made as it started; \`ask\` does both for you. It sends
only a read (GET) on, only to these targets: ${Object.keys(TARGETS).join(", ")}.

It ends after the idle time with no request, or at Ctrl+C. The keys were
only ever in its memory, and go with it.

Examples:
  Run it until Ctrl+C, or thirty minutes with no request:
    $ ${TOOL_COMMAND} -- serve
  Let it wait two hours between requests:
    $ ${TOOL_COMMAND} -- serve --idle-minutes 120`;

/** What the help of `ask` says after its arguments. */
const _ASK_HELP_AFTER = `
The answer's status goes to stderr and its body to stdout, so the body
can be piped on. The exit code is 0 whatever the service answered.

Examples:
  The chains DexTools knows, on the Standard plan's address:
    $ ${TOOL_COMMAND} -- ask dextools "/standard/v2/blockchain?sort=name&order=asc"
  WPLS's price now, from CoinGecko's Pro api:
    $ ${TOOL_COMMAND} -- ask coingecko-paid /onchain/simple/networks/pulsechain/token_price/0xa1077a294dde1b09bb078844df40758a5d0f9a27
  What CoinGecko's public api answers to a paid plan's key:
    $ ${TOOL_COMMAND} -- ask coingecko-demo /ping`;

/**
 * Read `set`'s service, as commander parses it.
 *
 * @param {string} name  The service, as typed.
 * @returns {object} The service (./key-services.js).
 * @throws {InvalidArgumentError} When the tool keeps no key for it.
 */
function _serviceArgument(name) {
  const service = keyServiceNamed(name);
  if (service === undefined)
    throw new InvalidArgumentError(
      `The services are ${KEY_SERVICES.map((s) => s.service).join(", ")}.`,
    );
  return service;
}

/**
 * Read `ask`'s target, as commander parses it.
 *
 * @param {string} name  The target, as typed.
 * @returns {string} The same name.
 * @throws {InvalidArgumentError} When the forwarder has no such target.
 */
function _targetArgument(name) {
  if (!Object.hasOwn(TARGETS, name))
    throw new InvalidArgumentError(
      `The targets are ${Object.keys(TARGETS).join(", ")}.`,
    );
  return name;
}

/**
 * Read `--idle-minutes`, as commander parses it.
 *
 * @param {string} text  The minutes, as typed.
 * @returns {number} A whole number of minutes.
 * @throws {InvalidArgumentError} When it is not a whole number from 1 to
 *   the longest idle time.
 */
function _idleMinutesOption(text) {
  const minutes = Number(text);
  if (
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > _LONGEST_IDLE_MINUTES
  )
    throw new InvalidArgumentError(
      `It is a whole number of minutes from 1 to ${_LONGEST_IDLE_MINUTES}.`,
    );
  return minutes;
}

/**
 * Open the saved keys and run the forwarder until it ends: at a stop
 * signal, or after its idle time with no request.
 *
 * @param {object} run  The tool's run (`_runOf`).
 * @param {number} idleMinutes  How long it waits with no request.
 * @returns {Promise<number>} The exit code: 1 when no key was opened.
 */
async function serve(run, idleMinutes) {
  const opened = await openSavedKeys(run);
  if (opened === null) return 1;
  const forwarder = await startForwarder({
    keys: opened.keys,
    targets: TARGETS,
    idleMs: idleMinutes * 60_000,
    fetch: run.fetch,
    say: run.say,
  });
  const file = writeSession(
    { port: forwarder.port, accessWord: forwarder.accessWord },
    run.sessionDir,
  );
  run.print(
    `Forwarding with the saved ${opened.names.join(", ")} api ` +
      `${opened.names.length === 1 ? "key" : "keys"}, on this machine only, ` +
      `port ${forwarder.port}. How to reach it is in ${file}.`,
  );
  run.print(
    `Ask through it from another terminal: ${TOOL_COMMAND} -- ask <target> <path>`,
  );
  run.print(
    `It ends after ${idleMinutes} minutes with no request, or at Ctrl+C.`,
  );
  run.onStopSignal(() => forwarder.close("stopped"));
  const why = await forwarder.ended;
  removeSession(run.sessionDir);
  run.print(
    why === "idle"
      ? `No request for ${idleMinutes} minutes: the forwarder has ended, and the keys with it.`
      : "The forwarder has ended, and the keys with it.",
  );
  return 0;
}

/**
 * The commands, declared once, so Commander both parses them and renders
 * their help from the same declaration. Built per call, so a test can
 * parse several argument lists without options accumulating.
 *
 * @param {object} run  The tool's run (`_runOf`).
 * @param {(code: number) => void} done  Takes a command's exit code.
 * @returns {Command} Configured, not yet parsed.
 */
function buildProgram(run, done) {
  const program = new Command()
    .name("api-keys")
    .description(
      "Keep the api keys of LP Ranger's price services, and try a keyed\n" +
        "api without holding its key.\n\n" +
        "With no command: list DexTools', CoinGecko's and Moralis's keys,\n" +
        "each saved or not, and ask for each one not saved.",
    )
    .exitOverride()
    .configureOutput({ writeOut: run.write, writeErr: run.writeError })
    .addHelpText("after", _HELP_AFTER)
    .allowExcessArguments(false)
    .action(async () => done(await listAndAsk(run)));
  program
    .command("set")
    .description("ask for one key, in place of the one saved")
    .argument("<service>", "the service", _serviceArgument)
    .allowExcessArguments(false)
    .action(async (service) => done(await setOne(run, service)));
  program
    .command("check-password")
    .description("say whether a typed password opens every key saved")
    .allowExcessArguments(false)
    .action(async () => done(await checkPassword(run)));
  program
    .command("serve")
    .description(
      "open the saved keys and forward requests to the services with them",
    )
    .option(
      "--idle-minutes <n>",
      "how long it runs with no request before it ends",
      _idleMinutesOption,
      _IDLE_MINUTES,
    )
    .addHelpText("after", _SERVE_HELP_AFTER)
    .allowExcessArguments(false)
    .action(async (options) => done(await serve(run, options.idleMinutes)));
  program
    .command("ask")
    .description("send one request through the running forwarder")
    .argument("<target>", "where it goes", _targetArgument)
    .argument("<path>", "the path below the target, with any query")
    .addHelpText("after", _ASK_HELP_AFTER)
    .allowExcessArguments(false)
    .action(async (target, path) => done(await askThrough(run, target, path)));
  return program;
}

/**
 * Ask one question at LP Ranger's prompt, which shows nothing of what is
 * typed (src/lib/ask-password.js). That prompt answers null, having said
 * why, when its input ends before anything is typed, as with no terminal
 * to type into. No command can go on without its answer, so the run ends
 * there, with nothing more to say.
 *
 * @param {string} prompt  Text written before the answer is typed.
 * @returns {Promise<string>} What was typed.
 * @throws {Error} With `promptClosed` set, when nothing could be typed.
 */
async function _askAtTerminal(prompt) {
  const typed = await askPassword(prompt);
  if (typed === null)
    throw Object.assign(new Error("Nothing was typed at the prompt."), {
      promptClosed: true,
    });
  return typed;
}

/**
 * End the forwarder at the signals a terminal and a system send to stop
 * a program, so its session file is removed as it goes.
 *
 * @param {() => void} stop  Ends the forwarder.
 */
function _onStopSignal(stop) {
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

/**
 * What every command works with: the key file and the key store's spec,
 * where lines go, how a question is asked and a request sent. A test
 * replaces any of them.
 *
 * @param {object} seams  What a test replaces.
 * @returns {object} The run.
 */
function _runOf(seams) {
  const print = seams.print ?? ((line) => console.log(line));
  const say = seams.say ?? ((line) => console.error(line));
  return {
    spec: {
      file: seams.file ?? apiKeysPath(),
      /*-
       *  Empty, so the key store asks for the password and never takes
       *  one from API_KEYS_PASSWORD (./keep-keys.js).
       */
      env: {},
      say,
      checkOptions: seams.checkOptions,
    },
    print,
    say,
    write: seams.write ?? ((text) => process.stdout.write(text)),
    writeError: seams.writeError ?? ((text) => process.stderr.write(text)),
    ask: seams.ask ?? _askAtTerminal,
    fetch: seams.fetch ?? globalThis.fetch,
    sessionDir: seams.sessionDir,
    onStopSignal: seams.onStopSignal ?? _onStopSignal,
  };
}

/**
 * Run the tool.
 *
 * @param {string[]} [argv]  Arguments after the node/script pair.
 * @param {object} [seams]   What a test replaces: `file`, the key file;
 *   `ask`, which answers the prompts; `checkOptions`, handed to the
 *   services' checks, such as a stand-in `fetch`; `fetch`, which sends
 *   the forwarder's and `ask`'s requests; `sessionDir`; `print`, `say`,
 *   `write` and `writeError`, where output goes; `onStopSignal`.
 * @returns {Promise<number>} The exit code.
 */
async function main(argv = process.argv.slice(2), seams = {}) {
  const run = _runOf(seams);
  let exitCode = 0;
  const program = buildProgram(run, (code) => {
    exitCode = code;
  });
  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (thrown) {
    if (thrown instanceof CommanderError) return thrown.exitCode;
    // A prompt that closed has said why itself (`_askAtTerminal`).
    if (thrown.promptClosed !== true) run.say(thrown.message);
    return 1;
  }
  return exitCode;
}

if (require.main === module) {
  main().then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error) => {
      console.error(`Fatal error: ${error.message}`);
      process.exitCode = 1;
    },
  );
}

module.exports = { buildProgram, main, serve };

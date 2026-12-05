"use strict";

/**
 * @file util/test/dev-api-keys-forwarder.test.js
 * @description The api-key tool's forwarder (util/dev/api-keys), from
 *   the developer's side: `serve` opens the saved keys and sends a
 *   request on with the key added, `ask` sends one through it and prints
 *   the answer, and neither prints or writes a key. The forwarder sends
 *   on only a read, only to a target it knows and below its address, and
 *   only for a request that carries the access word; it ends after its
 *   idle time.
 *
 *   No service is reached: a stand-in answers in each service's place.
 *   The forwarder itself listens on this machine, on a port the system
 *   picks, and the key file and the session file are the test process's
 *   own.
 */

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { makeTestTempFolder } = require("../../src/lib/test-temp-folders");

/*-
 *  The test's own key file, named before the store is loaded, since the
 *  tool asks the store for its path.
 */
const FOLDER = makeTestTempFolder("dev-api-keys-forwarder");
const STORE = path.join(FOLDER, "api-keys.json");
process.env.API_KEYS_FILE_PATH = STORE;

const { saveEncryptedKey } = require("../../src/lib/api-key-store");
const keyStore = require("crypto-price-fetchers/api-key-store");
const { main } = require("../dev/api-keys");
const {
  ACCESS_HEADER,
  FORWARDER_HOST,
  startForwarder,
  _upstreamUrl,
} = require("../dev/api-keys/forwarder");
const { TARGETS } = require("../dev/api-keys/key-services");
const {
  readSession,
  sessionFile,
  writeSession,
} = require("../dev/api-keys/session-file");

const PASSWORD = "correct horse battery staple";
const DEXTOOLS_KEY = "dextools-test-key-0123456789";
const COINGECKO_KEY = "CG-test-key-0123456789";

/** Each test's own folder for the session file. */
let sessionDir;
let folderCount = 0;

beforeEach(() => {
  fs.rmSync(STORE, { force: true });
  folderCount += 1;
  sessionDir = path.join(FOLDER, `session-${folderCount}`);
});

/**
 * A stand-in for the services: it keeps each request it is sent and
 * answers as given.
 *
 * @param {object} [answer]  The status, body and headers to answer with.
 * @returns {{fetch: Function, sent: {url: string, method: string,
 *   headers: object}[], redirects: string[]}}  `redirects` is what each
 *   request said of following a redirect, in the order sent.
 */
function standInService(answer = {}) {
  const sent = [];
  const redirects = [];
  const fetch = async (url, options) => {
    sent.push({
      url: String(url),
      method: options.method,
      headers: options.headers,
    });
    redirects.push(options.redirect);
    return new Response(answer.body ?? '{"data":{"price":0.000031}}', {
      status: answer.status ?? 200,
      headers: answer.headers ?? { "content-type": "application/json" },
    });
  };
  return { fetch, sent, redirects };
}

/**
 * Start a forwarder with a DexTools key alone, unless given other keys,
 * for the tests of what it sends on and what it refuses.
 *
 * @param {object} service  A stand-in service (`standInService`).
 * @param {number} [idleMs]  Its idle time; a minute unless given.
 * @param {Map<string, string>} [keys]  The opened keys, by service.
 * @returns {Promise<object>} The forwarder, with `said`, its lines.
 */
async function forwarderWithDexToolsKey(
  service,
  idleMs = 60_000,
  keys = new Map([["dextools", DEXTOOLS_KEY]]),
) {
  const said = [];
  const forwarder = await startForwarder({
    keys,
    targets: TARGETS,
    idleMs,
    fetch: service.fetch,
    say: (line) => said.push(line),
  });
  return { ...forwarder, said };
}

/** Send the forwarder a request, as a program on this machine would. */
function request(forwarder, pathAndQuery, options = {}) {
  return fetch(`http://127.0.0.1:${forwarder.port}${pathAndQuery}`, {
    ...options,
    headers: { [ACCESS_HEADER]: forwarder.accessWord, ...options.headers },
  });
}

test("a request is sent on below the target's address with the key in its header, and the answer comes back", async () => {
  const service = standInService({
    headers: { "content-type": "application/json", "retry-after": "7" },
  });
  const forwarder = await forwarderWithDexToolsKey(service);
  try {
    const answer = await request(
      forwarder,
      "/dextools/standard/v2/blockchain?sort=name&order=asc",
    );
    assert.equal(answer.status, 200);
    assert.equal(await answer.text(), '{"data":{"price":0.000031}}');
    assert.equal(answer.headers.get("retry-after"), "7");
    assert.deepEqual(service.sent, [
      {
        url: "https://public-api.dextools.io/standard/v2/blockchain?sort=name&order=asc",
        method: "GET",
        headers: { accept: "application/json", "X-API-Key": DEXTOOLS_KEY },
      },
    ]);
    assert.deepEqual(forwarder.said, [
      "GET dextools/standard/v2/blockchain?sort=name&order=asc → 200",
    ]);
    assert.deepEqual(
      service.redirects,
      ["manual"],
      "a redirect is not followed: it would carry the key to another address",
    );
  } finally {
    forwarder.close("test");
    await forwarder.ended;
  }
});

test("an error the service answers is said with its reply, the key taken out", async () => {
  const service = standInService({
    status: 401,
    body: `{"message":"key ${DEXTOOLS_KEY} is not on this plan"}`,
  });
  const forwarder = await forwarderWithDexToolsKey(service);
  try {
    const answer = await request(forwarder, "/dextools/trial/v2/blockchain");
    assert.equal(answer.status, 401);
    assert.deepEqual(forwarder.said, [
      'GET dextools/trial/v2/blockchain → 401, its reply: {"message":"key [key] is not on this plan"}',
    ]);
  } finally {
    forwarder.close("test");
    await forwarder.ended;
  }
});

test("the forwarder listens on this machine alone", async () => {
  const forwarder = await forwarderWithDexToolsKey(standInService());
  try {
    assert.equal(FORWARDER_HOST, "127.0.0.1");
    assert.equal(forwarder.host, "127.0.0.1");
  } finally {
    forwarder.close("test");
    await forwarder.ended;
  }
});

test("a request is sent on only below the target's address, never beside it", () => {
  const target = { base: "https://service.example/api/v3" };
  const sentTo = (rest) => _upstreamUrl(target, rest)?.href ?? null;
  assert.equal(sentTo(""), "https://service.example/api/v3");
  assert.equal(sentTo("/ping"), "https://service.example/api/v3/ping");
  assert.equal(sentTo("?a=1"), "https://service.example/api/v3?a=1");
  assert.equal(
    sentTo("/../v3x/ping"),
    null,
    "an address that only begins as the target's does",
  );
  assert.equal(sentTo("/../../elsewhere"), null, "one above the target's");
});

test("a service's refusal comes back as it was answered", async () => {
  const service = standInService({
    status: 403,
    body: '{"message":"Forbidden"}',
  });
  const forwarder = await forwarderWithDexToolsKey(service);
  try {
    const answer = await request(
      forwarder,
      "/dextools/pro/v2/blockchain/pulse",
    );
    assert.equal(answer.status, 403);
    assert.equal(await answer.text(), '{"message":"Forbidden"}');
  } finally {
    forwarder.close("test");
    await forwarder.ended;
  }
});

test("it sends nothing on without the access word, for a write, to an unknown target, with no key, or out of the target's address", async () => {
  const service = standInService();
  const forwarder = await forwarderWithDexToolsKey(service);
  const url = `http://127.0.0.1:${forwarder.port}`;
  try {
    const noWord = await fetch(`${url}/dextools/standard/v2/blockchain`);
    assert.equal(noWord.status, 403, "no access word");
    const wrongWord = await fetch(`${url}/dextools/standard/v2/blockchain`, {
      headers: { [ACCESS_HEADER]: "0".repeat(48) },
    });
    assert.equal(wrongWord.status, 403, "a wrong access word");
    const write = await request(forwarder, "/dextools/standard/v2/x", {
      method: "POST",
    });
    assert.equal(write.status, 405, "a write");
    const unknown = await request(forwarder, "/telegram/sendMessage");
    assert.equal(unknown.status, 404, "an unknown target");
    assert.match(
      (await unknown.json()).error,
      /the targets are coingecko-paid/,
    );
    const noKey = await request(forwarder, "/moralis/web3/version");
    assert.equal(noKey.status, 409, "a target whose key is not saved");
    const climbing = await request(forwarder, "/moralis/../../x");
    assert.notEqual(climbing.status, 200, "a path out of the target's address");
    assert.deepEqual(service.sent, [], "nothing reached a service");
  } finally {
    forwarder.close("test");
    await forwarder.ended;
  }
});

test("a path that climbs out of the target's address is refused, even with its key saved", async () => {
  const service = standInService();
  /*-
   *  CoinGecko's Pro api is at a path of its host (/api/v3), so a
   *  request can try to climb out of it.
   */
  const forwarder = await forwarderWithDexToolsKey(
    service,
    60_000,
    new Map([["coingecko", COINGECKO_KEY]]),
  );
  try {
    /*-
     *  Sent raw: fetch would resolve the ".." itself before sending, and
     *  the forwarder would never see it.
     */
    const status = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: forwarder.port,
          path: "/coingecko-paid/../../elsewhere",
          headers: { [ACCESS_HEADER]: forwarder.accessWord },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 400);
    assert.deepEqual(service.sent, []);
  } finally {
    forwarder.close("test");
    await forwarder.ended;
  }
});

test("it ends by itself after its idle time", async () => {
  const forwarder = await forwarderWithDexToolsKey(standInService(), 40);
  assert.equal(await forwarder.ended, "idle");
});

/**
 * Run `serve` until it has started, with stand-ins for the prompt, the
 * services and the stop signal.
 *
 * @param {object} service  A stand-in service.
 * @returns {Promise<{ended: Promise<number>, stop: Function,
 *   printed: string[], said: string[], prompts: string[]}>}
 */
async function serveStarted(service) {
  const printed = [];
  const said = [];
  const prompts = [];
  let stop;
  let started;
  const whenStarted = new Promise((resolve) => {
    started = resolve;
  });
  const ended = main(["serve", "--idle-minutes", "5"], {
    ask: async (prompt) => {
      prompts.push(prompt);
      return PASSWORD;
    },
    print: (line) => {
      printed.push(line);
      if (line.startsWith("It ends after")) started();
    },
    say: (line) => said.push(line),
    fetch: service.fetch,
    sessionDir,
    // TEST-ONLY: stands in for Ctrl+C, which would end the test process.
    onStopSignal: (end) => {
      stop = end;
    },
  });
  // A serve that ends before it has started fails the test at once.
  const first = await Promise.race([whenStarted.then(() => "started"), ended]);
  if (first !== "started")
    throw new Error(
      `serve ended with exit code ${first} before it started: ${said.join(" ")}`,
    );
  return { ended, stop: () => stop(), printed, said, prompts };
}

test("serve opens the saved keys with the typed password, and ask sends a request through it", async () => {
  await saveEncryptedKey("dextools", DEXTOOLS_KEY, PASSWORD);
  // Saved as the tool saves it: a CoinGecko key goes with its type.
  await keyStore.saveEncryptedKey(
    STORE,
    "coingecko",
    COINGECKO_KEY,
    PASSWORD,
    "paid",
  );
  const service = standInService();
  const serving = await serveStarted(service);
  const asked = { printed: [], said: [] };
  try {
    assert.deepEqual(serving.prompts, [
      `LP Ranger password, for the api keys in ${STORE}: `,
    ]);
    assert.match(
      serving.printed[0],
      /^Forwarding with the saved DexTools, CoinGecko api keys, on this machine only, port \d+\./,
    );
    const exitCode = await main(
      ["ask", "coingecko-paid", "/onchain/networks/pulsechain/pools/0xabc"],
      {
        print: (line) => asked.printed.push(line),
        say: (line) => asked.said.push(line),
        sessionDir,
      },
    );
    assert.equal(exitCode, 0);
    assert.deepEqual(asked.said, ["http 200"]);
    assert.deepEqual(asked.printed, ['{"data":{"price":0.000031}}']);
    assert.deepEqual(service.sent, [
      {
        url: "https://pro-api.coingecko.com/api/v3/onchain/networks/pulsechain/pools/0xabc",
        method: "GET",
        headers: {
          accept: "application/json",
          "x-cg-pro-api-key": COINGECKO_KEY,
        },
      },
    ]);
  } finally {
    serving.stop();
  }
  assert.equal(await serving.ended, 0);
  assert.equal(readSession(sessionDir), null, "the session file is removed");
  assert.equal(
    serving.printed.at(-1),
    "The forwarder has ended, and the keys with it.",
  );
});

test("neither a key nor the password is in anything serve and ask print, or in the session file", async () => {
  await saveEncryptedKey("dextools", DEXTOOLS_KEY, PASSWORD);
  const serving = await serveStarted(standInService());
  const asked = [];
  let session;
  try {
    session = fs.readFileSync(sessionFile(sessionDir), "utf8");
    assert.equal(fs.statSync(sessionFile(sessionDir)).mode & 0o777, 0o600);
    await main(["ask", "dextools", "standard/v2/token/pulse/0xabc/price"], {
      print: (line) => asked.push(line),
      say: (line) => asked.push(line),
      sessionDir,
    });
  } finally {
    serving.stop();
  }
  await serving.ended;
  const shown = [
    ...serving.printed,
    ...serving.said,
    ...serving.prompts,
    ...asked,
    session,
  ].join("\n");
  assert.ok(!shown.includes(DEXTOOLS_KEY), "the key");
  assert.ok(!shown.includes(PASSWORD), "the password");
});

test("serve starts nothing with a password that does not open the keys, or with no key saved", async () => {
  const none = { said: [], prompts: [] };
  const noKeys = await main(["serve"], {
    ask: async (prompt) => {
      none.prompts.push(prompt);
      return PASSWORD;
    },
    print: () => {},
    say: (line) => none.said.push(line),
    sessionDir,
  });
  assert.equal(noKeys, 1);
  assert.deepEqual(none.prompts, [], "no password is asked with no key saved");
  assert.match(none.said[0], /^No price service's api key is saved in /);

  await saveEncryptedKey("dextools", DEXTOOLS_KEY, PASSWORD);
  const said = [];
  const wrong = await main(["serve"], {
    ask: async () => "not it",
    print: () => {},
    say: (line) => said.push(line),
    sessionDir,
  });
  assert.equal(wrong, 1);
  assert.match(said[0], /^That password does not open the api keys saved in /);
  assert.equal(readSession(sessionDir), null);
});

test("ask says so when no forwarder is running, or the one in the session file has ended", async () => {
  const said = [];
  const seams = { print: () => {}, say: (line) => said.push(line), sessionDir };
  assert.equal(await main(["ask", "moralis", "/web3/version"], seams), 1);
  assert.match(
    said[0],
    /^No forwarder is running: .*session\.json is not there\./,
  );

  // A session file left by a forwarder that has ended.
  const forwarder = await forwarderWithDexToolsKey(standInService());
  writeSession(
    { port: forwarder.port, accessWord: forwarder.accessWord },
    sessionDir,
  );
  forwarder.close("test");
  await forwarder.ended;
  assert.equal(await main(["ask", "moralis", "/web3/version"], seams), 1);
  assert.match(said[1], /did not answer \(ECONNREFUSED\): it has ended\./);
});

test("the arguments are checked before anything is asked", async () => {
  const errors = [];
  const seams = {
    ask: async () => assert.fail("asked"),
    print: () => {},
    say: () => {},
    writeError: (text) => errors.push(text),
    sessionDir,
  };
  assert.equal(await main(["serve", "--idle-minutes", "0"], seams), 1);
  assert.equal(await main(["serve", "--idle-minutes", "1.5"], seams), 1);
  assert.equal(await main(["ask", "telegram", "/x"], seams), 1);
  const text = errors.join("");
  assert.match(text, /whole number of minutes from 1 to 720/);
  assert.match(
    text,
    /The targets are coingecko-paid, coingecko-demo, dextools, moralis\./,
  );
});

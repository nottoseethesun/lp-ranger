"use strict";

/**
 * @file util/test/dev-gallery-screenshots-send-block.test.js
 * @description The gallery tool's send block
 *   (util/dev/gallery-screenshots/send-block.js): once it is in place,
 *   no request that hands a transaction to the chain leaves the process,
 *   and every other request goes on as before.
 *
 *   The rpc endpoint is a server of the test's own on this machine, which
 *   keeps the method of every call that reaches it. ethers is the real
 *   library, since the block is a setting of ethers itself. The setting
 *   is for the whole process and cannot be taken back, so the cases run
 *   in order: first a transaction sent with no block in place, which
 *   reaches the endpoint and so shows that the endpoint would see one;
 *   then the block; then each way of sending, none of which reaches it.
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const ethers = require("ethers");

const {
  REFUSAL,
  asksToSend,
  blockSends,
} = require("../dev/gallery-screenshots/send-block");

/** PulseChain's chain id, as the endpoint answers it. */
const CHAIN_ID = 369;

/** A key of the test's own, holding nothing on any chain. */
const KEY = "0x" + "11".repeat(32);

/** Where the test's transactions are addressed. */
const TO = "0x" + "22".repeat(20);

/**
 * One call's answer, as an endpoint gives it. A handed-over transaction
 * is answered with its own hash, as ethers checks.
 * @param {{method: string, params: any[]}} call
 * @returns {string|null}
 */
function answerTo(call) {
  if (call.method === "eth_chainId") return "0x" + CHAIN_ID.toString(16);
  if (call.method === "eth_blockNumber") return "0x10";
  if (call.method === "eth_getTransactionCount") return "0x0";
  if (call.method === "eth_sendRawTransaction")
    return ethers.keccak256(call.params[0]);
  if (call.method === "eth_sendTransaction") return "0x" + "33".repeat(32);
  return null;
}

/**
 * Start the test's endpoint.
 * @returns {Promise<{url: string, methods: string[], close: Function}>}
 *   Its address, the method of every call that reached it, in order, and
 *   how to stop it.
 */
function startEndpoint() {
  const methods = [];
  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => {
      text += chunk;
    });
    req.on("end", () => {
      const body = JSON.parse(text);
      const calls = Array.isArray(body) ? body : [body];
      const answers = calls.map((call) => {
        methods.push(call.method);
        return { jsonrpc: "2.0", id: call.id, result: answerTo(call) };
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(Array.isArray(body) ? answers : answers[0]));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        methods,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

/**
 * A provider on the test's endpoint, its chain given so that it asks the
 * endpoint only what a case asks of it.
 * @param {string} url
 * @returns {import("ethers").JsonRpcProvider}
 */
function providerOn(url) {
  return new ethers.JsonRpcProvider(url, CHAIN_ID, { staticNetwork: true });
}

/**
 * A whole transaction, its fees included, so that ethers asks the
 * endpoint for none of it.
 * @param {number} nonce
 * @returns {object}
 */
function transaction(nonce) {
  return {
    to: TO,
    value: 0n,
    nonce,
    gasLimit: 21000n,
    maxFeePerGas: 2n,
    maxPriorityFeePerGas: 1n,
    chainId: CHAIN_ID,
    type: 2,
  };
}

/** How many of the calls that reached the endpoint hand a transaction over. */
function sendsAmong(methods) {
  return methods.filter((method) => method.startsWith("eth_send")).length;
}

describe("a request's body, as the send block reads it", () => {
  const bytes = (value) => Buffer.from(JSON.stringify(value));

  it("is no send when there is no body", () => {
    assert.equal(asksToSend(null), false);
    assert.equal(asksToSend(undefined), false);
  });

  it("is no send for a read", () => {
    const read = { jsonrpc: "2.0", id: 1, method: "eth_call", params: [] };
    assert.equal(asksToSend(bytes(read)), false);
    assert.equal(asksToSend(new Uint8Array(bytes(read))), false);
  });

  it("is a send for a signed transaction handed over", () => {
    const send = { id: 1, method: "eth_sendRawTransaction", params: ["0x"] };
    assert.equal(asksToSend(bytes(send)), true);
    assert.equal(asksToSend(new Uint8Array(bytes(send))), true);
    assert.equal(asksToSend(JSON.stringify(send)), true);
  });

  it("is a send for a transaction the endpoint is asked to sign", () => {
    const send = { id: 1, method: "eth_sendTransaction", params: [{}] };
    assert.equal(asksToSend(bytes(send)), true);
  });

  it("is a send for a batch that holds one among reads", () => {
    const batch = [
      { id: 1, method: "eth_blockNumber", params: [] },
      { id: 2, method: "eth_sendRawTransaction", params: ["0x"] },
      { id: 3, method: "eth_call", params: [] },
    ];
    assert.equal(asksToSend(bytes(batch)), true);
  });
});

describe("the send block, on the real ethers", () => {
  let endpoint;

  before(async () => {
    endpoint = await startEndpoint();
  });

  after(async () => {
    await endpoint.close();
  });

  it("with no block in place, a transaction reaches the endpoint", async () => {
    const wallet = new ethers.Wallet(KEY, providerOn(endpoint.url));
    const sent = await wallet.sendTransaction(transaction(0));
    assert.match(sent.hash, /^0x[0-9a-f]{64}$/);
    assert.equal(sendsAmong(endpoint.methods), 1);
  });

  it("is put in place, once", () => {
    blockSends(ethers);
    assert.throws(() => blockSends(ethers), /locked/);
  });

  it("refuses a wallet's transaction, and nothing reaches the endpoint", async () => {
    const before = endpoint.methods.length;
    const wallet = new ethers.Wallet(KEY, providerOn(endpoint.url));
    await assert.rejects(wallet.sendTransaction(transaction(1)), {
      message: REFUSAL,
    });
    assert.equal(sendsAmong(endpoint.methods.slice(before)), 0);
  });

  it("refuses a signed transaction handed to the provider", async () => {
    const before = endpoint.methods.length;
    const provider = providerOn(endpoint.url);
    const signed = await new ethers.Wallet(KEY).signTransaction(transaction(2));
    await assert.rejects(provider.broadcastTransaction(signed), {
      message: REFUSAL,
    });
    assert.equal(sendsAmong(endpoint.methods.slice(before)), 0);
  });

  it("refuses the rpc method itself, signed or to be signed", async () => {
    const before = endpoint.methods.length;
    const provider = providerOn(endpoint.url);
    await assert.rejects(provider.send("eth_sendRawTransaction", ["0x00"]), {
      message: REFUSAL,
    });
    await assert.rejects(provider.send("eth_sendTransaction", [{ to: TO }]), {
      message: REFUSAL,
    });
    assert.deepEqual(endpoint.methods.slice(before), []);
  });

  it("refuses a whole batch that holds a transaction", async () => {
    const before = endpoint.methods.length;
    const provider = providerOn(endpoint.url);
    // Asked in one turn, so ethers sends the two as one request.
    const outcomes = await Promise.allSettled([
      provider.send("eth_blockNumber", []),
      provider.send("eth_sendRawTransaction", ["0x00"]),
    ]);
    assert.deepEqual(
      outcomes.map((outcome) => outcome.status),
      ["rejected", "rejected"],
    );
    assert.equal(outcomes[1].reason.message, REFUSAL);
    assert.deepEqual(endpoint.methods.slice(before), []);
  });

  it("lets every other request through", async () => {
    const before = endpoint.methods.length;
    const provider = providerOn(endpoint.url);
    assert.equal(await provider.getBlockNumber(), 16);
    assert.equal(await provider.getTransactionCount(TO), 0);
    assert.deepEqual(endpoint.methods.slice(before), [
      "eth_blockNumber",
      "eth_getTransactionCount",
    ]);
  });
});

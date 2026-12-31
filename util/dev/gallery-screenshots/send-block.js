"use strict";

/**
 * @file util/dev/gallery-screenshots/send-block.js
 * @description
 * The send block: what keeps the gallery tool's copy of LP Ranger from
 * handing a transaction to the chain.
 *
 * The copy runs on the operator's own settings and, once its wallet is
 * unlocked, holds the wallet's key, as the operator's LP Ranger does. It
 * exists only to be photographed, so nothing it does may reach the
 * chain. A transaction reaches the chain in one way: an rpc request
 * whose method hands it to an endpoint, `eth_sendRawTransaction` for one
 * the bot signed. Every rpc request of LP Ranger goes through ethers,
 * and every request of ethers through the one function it fetches with.
 * ethers lets a program put its own function there
 * (`FetchRequest.registerGetUrl`), so `blockSends` puts one that looks at
 * each request before it leaves: a request that names such a method is
 * refused there, and no byte of it is written to a socket; every other
 * request goes on as before. `blockSends` then locks the setting, so
 * nothing loaded later can put another function in its place.
 *
 * The block is in place for one process, the one `blockSends` runs in.
 * ./copy-preload.js runs it before the copy's server loads.
 */

/**
 * What a method that hands a transaction to an endpoint begins with:
 * `eth_sendRawTransaction`, `eth_sendTransaction` and each endpoint's own
 * variants of them. ethers writes a request as JSON, the method's name in
 * plain letters, so a request that hands one over holds these letters.
 */
const SEND_METHOD_START = "eth_send";

/** What the error of a refused request says. */
const REFUSAL =
  "The gallery tool's copy of LP Ranger sends no transaction: the request " +
  "was refused before it left (util/dev/gallery-screenshots/send-block.js).";

/**
 * The line the copy's process logs once the block is in place
 * (./copy-preload.js). The tool reads the copy's log for it before it
 * says where the copy's dashboard is, where its wallet is unlocked
 * (./run-copy.js).
 */
const SEND_BLOCK_LINE =
  "[gallery-copy] The send block is in place: this process hands no transaction to the chain.";

/**
 * Whether a request's body names a method that hands a transaction to an
 * endpoint. A batch of several calls is one body, refused whole when any
 * of its calls does.
 *
 * @param {Uint8Array|string|null|undefined} body  The body, as ethers
 *   gives it to the function it fetches with.
 * @returns {boolean}
 */
function asksToSend(body) {
  if (body === null || body === undefined) return false;
  const text =
    typeof body === "string" ? body : Buffer.from(body).toString("latin1");
  return text.includes(SEND_METHOD_START);
}

/**
 * Put the send block in place for this process, for good.
 *
 * @param {object} ethersLib  ethers, the copy the process's rpc requests
 *   go through.
 * @throws {Error} When ethers' setting is locked already: the block is
 *   not in place, and the caller must not go on.
 */
function blockSends(ethersLib) {
  const { FetchRequest } = ethersLib;
  const fetchAsBefore = FetchRequest.createGetUrlFunc();
  FetchRequest.registerGetUrl(async (request, signal) => {
    if (asksToSend(request.body)) throw new Error(REFUSAL);
    return fetchAsBefore(request, signal);
  });
  FetchRequest.lockConfig();
}

module.exports = {
  REFUSAL,
  SEND_BLOCK_LINE,
  SEND_METHOD_START,
  asksToSend,
  blockSends,
};

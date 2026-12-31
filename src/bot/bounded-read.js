/**
 * @file src/bot/bounded-read.js
 * @module bounded-read
 * @description
 * A read of the chain that someone is waiting on, asked within a budget
 * of attempts.
 *
 * An ordinary read is asked again until some endpoint answers it, which
 * suits a scan nobody watches. A read the dashboard waits on has to end:
 * it answers, or it says that it could not. `boundedRead` asks such a
 * read through the app's one retry loop (`retryRead`,
 * src/bot/rpc-read-retry.js) and adds nothing of its own to the rpc
 * layer. Each attempt runs on the endpoint the app's failover holds at
 * that moment (src/bot/send-transaction.js), whose providers space every
 * request by the app's one queue (src/bot/rpc-request-manager.js), and
 * each attempt's outcome goes to the failure rate that decides when the
 * failover moves on (src/bot/rpc-out-of-service.js).
 *
 * The budget is the one every such read has:
 * `boundedReadAttemptsPerEndpoint` attempts for each endpoint in service,
 * and `boundedReadRetryDelayMs` before the same endpoint is asked again
 * (bot-config-defaults.json). Both are taken from the settings each time
 * a read is asked. The settings are read from their file once for the
 * process (src/lib/bot-config-defaults.js), so an edit to the file waits
 * for the next start.
 *
 * Four reads are asked through here: pool state (`getPoolState`,
 * src/bot/rebalancer-pools.js), the re-open check's wallet read
 * (src/bot/can-reopen.js), the balance read after a swap
 * (src/bot/rebalancer-swap-balance.js) and the read of a pool's ticks
 * (src/bot/pool-ticks.js). Each supplies its own work and its names for
 * the log. Three also name the error they raise when the budget is
 * spent. The balance read after a swap names none, and its last failure
 * comes back as it came.
 */

"use strict";

const sendTx = require("./send-transaction");
const { noteRpcResult } = require("./rpc-out-of-service");
const { retryRead } = require("./rpc-read-retry");
const { readBotConfigDefaults } = require("../lib/bot-config-defaults");

/**
 * Ask a read of the chain within the budget, on the app's endpoints.
 *
 * Any failure of an attempt counts as the endpoint's and is asked again:
 * an endpoint that answers with something unusable is one that another
 * endpoint, or the same one a moment later, may answer correctly.
 *
 * @param {object} o
 * @param {string} o.tag    The log prefix of the caller.
 * @param {string} o.label  What the logs call the read.
 * @param {(provider: object) => Promise<*>} o.run  The whole read, made
 *   on the endpoint it is handed, so that its parts agree.
 * @param {(attempts: number, lastErr: Error) => never} [o.onExhausted]
 *   Raises the caller's own error once the budget is spent. Left out,
 *   the last attempt's failure is raised as it came.
 * @returns {Promise<*>}  What `run` answered.
 * @throws What `onExhausted` raises, or the last attempt's failure.
 */
function boundedRead({ tag, label, run, onExhausted }) {
  const { boundedReadAttemptsPerEndpoint, boundedReadRetryDelayMs } =
    readBotConfigDefaults();
  return retryRead({
    tag,
    label,
    run,
    // The loop needs a failure to enter on; only `isFailoverable` reads it.
    err: new Error(`${label} not read yet`),
    isFailoverable: () => true,
    failover: sendTx.failoverToNextRPC,
    current: sendTx.getCurrentRPC,
    urlOf: sendTx.urlOf,
    note: (provider, ok) => noteRpcResult(sendTx.urlOf(provider), ok),
    /*-
     *  Counted from the endpoints in service, not from
     *  `config.RPC_URLS`: the two agree at start, but `setRpcUrls` can
     *  leave them disagreeing, and a budget that counts an endpoint that
     *  is not there spends attempts on one it has already asked. At
     *  least one attempt, so an rpc layer nobody started fails by name
     *  in `current()` and not as a spent budget.
     */
    maxAttempts: Math.max(
      1,
      sendTx.endpointCount() * boundedReadAttemptsPerEndpoint,
    ),
    onExhausted,
    delayMs: boundedReadRetryDelayMs,
  });
}

module.exports = { boundedRead };

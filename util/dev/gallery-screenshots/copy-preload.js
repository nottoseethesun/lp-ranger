"use strict";

/**
 * @file util/dev/gallery-screenshots/copy-preload.js
 * @description
 * The first file Node loads in the process of the gallery tool's copy of
 * LP Ranger: the tool starts the copy's server as
 * `node --require util/dev/gallery-screenshots/copy-preload.js src/server.js`.
 * It puts the send block in place (./send-block.js) before the server's
 * own entry point loads, so the server starts as it does for an operator
 * and no request that hands a transaction to the chain can leave it.
 *
 * The line it logs is how the tool knows the block is in place in that
 * very process: the tool goes on only once the copy's log holds it
 * (./run-copy.js). When the block cannot be put in place, the error ends
 * the process here, before the server has loaded.
 *
 * This file is an entry point: it runs when Node loads it.
 */

const ethers = require("ethers");
const { SEND_BLOCK_LINE, blockSends } = require("./send-block");

blockSends(ethers);
console.log(SEND_BLOCK_LINE);

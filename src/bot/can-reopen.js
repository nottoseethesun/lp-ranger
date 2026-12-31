/**
 * @file src/bot/can-reopen.js
 * @description The re-open check behind `POST /api/position/can-reopen`.
 *   Reads on-chain wallet balances for both pair tokens, prices each
 *   through `fetchTokenPriceUsd` (src/bot/price-fetcher.js, which asks
 *   the price services in the operator's order), compares each to the
 *   gold-pegged dust threshold, and reports
 *   whether the wallet has enough of at least one token to seed a
 *   re-open rebalance for a previously-drained position.
 *
 *   A token with no USD price cannot be valued.  The answer is yes when
 *   a token that has a price is worth more than the dust threshold.  It
 *   is no only when both tokens have a price.  Otherwise the check
 *   answers that it cannot say now, as it does when the balances cannot
 *   be read.
 *
 *   Built by the bot's position lifecycle (src/bot/position-lifecycle.js)
 *   through `createCanReopenCheck({ walletManager })`; the server answers
 *   with what it returns (src/server/bot-result.js).
 */

"use strict";

const ethers = require("ethers");
const { log } = require("../lib/log");
const { ERC20_ABI } = require("./rebalancer-pools");
const { fetchTokenPriceUsd } = require("./price-fetcher");
const { getDustThresholdUsd } = require("./dust");
const { boundedRead } = require("./bounded-read");

/**
 * The token functions the balance reader asks: those in the bot's own
 * list (`ERC20_ABI`), and the symbol.
 */
const _TOKEN_ABI = [
  ...ERC20_ABI,
  "function symbol() external view returns (string)",
];

/**
 * Error thrown when the wallet's balances for the can-reopen check
 * cannot be read within the budget of attempts.  Discriminator for the
 * `unavailable` result in `canReopen`; the dashboard maps the answer's
 * `error: "wallet-read-unavailable"` code to a dedicated modal that
 * tells the user to try again in 10+ minutes.
 */
class WalletReadUnavailableError extends Error {
  constructor(attempts, lastError) {
    super(
      `Wallet read failed after ${attempts} attempt(s): ` +
        (lastError?.message || String(lastError)),
    );
    this.name = "WalletReadUnavailableError";
    this.attempts = attempts;
    this.cause = lastError;
  }
}

/**
 * Read one token's balance and decimals for the wallet, and value the
 * balance at the price it is handed, against the dust threshold.
 *
 * A balance or decimals the chain will not give is raised, never stood
 * in for: no balance, or a guess of 18 decimals, would be a wrong "dust"
 * given with confidence.  The symbol alone has a stand-in, "?", since it
 * is only shown: it is the request's when the request names one, else
 * the contract's own.
 *
 * A token with no price is handed in at 0, the price lookup's answer
 * for it, and is valued at $0 here, so it reads as dust.  The check
 * never answers no on such a reading (`createCanReopenCheck`).
 *
 * @param {object} o
 * @param {object} o.provider  The endpoint to ask.
 * @param {string} o.wallet  The wallet whose balance is read.
 * @param {string} o.address  The token's contract.
 * @param {string} [o.symbolHint]  The token's symbol, when the request
 *   names it.
 * @param {number} o.thresholdUsd  The dust threshold, in USD.
 * @param {number} o.priceUsd  USD for one of the token; 0 when it has no
 *   price.
 * @returns {Promise<{symbol: string, decimals: number, raw: string,
 *   amount: number, usd: number, isDust: boolean}>}  The reading: `raw`,
 *   the balance in the token's smallest unit; `amount`, in whole tokens.
 */
async function readTokenBalance({
  provider,
  wallet,
  address,
  symbolHint,
  thresholdUsd,
  priceUsd,
}) {
  const contract = new ethers.Contract(address, _TOKEN_ABI, provider);
  const [rawBal, decimalsRaw, onChainSymbol] = await Promise.all([
    contract.balanceOf(wallet),
    contract.decimals(),
    symbolHint
      ? Promise.resolve(symbolHint)
      : contract.symbol().catch(() => "?"),
  ]);
  const decimals = Number(decimalsRaw);
  const amount = Number(rawBal) / 10 ** decimals;
  const usd = amount * (priceUsd || 0);
  return {
    symbol: onChainSymbol,
    decimals,
    raw: String(rawBal),
    amount,
    usd,
    isDust: usd <= thresholdUsd,
  };
}

/**
 * Read both tokens' balances within the budget of attempts.  Partial
 * failure (one token reads OK, the other throws) counts as a complete
 * attempt failure — better a clean "try again" than a response mixing
 * verified and unverified balances.
 *
 * The read is asked through `boundedRead` (src/bot/bounded-read.js), as
 * every read someone waits on is: each attempt on the endpoint the
 * app's failover holds, every outcome reported to the same failure
 * rate, within the budget of attempts in bot-config-defaults.json
 * (`boundedReadAttemptsPerEndpoint`, `boundedReadRetryDelayMs`).  What
 * this file supplies is the pair of reads and the error raised when
 * that budget is spent.  A bound rather than an ordinary read's endless
 * retry, because someone is waiting on the dialog this answers.  Every
 * failure of an attempt is asked again: a balance read that throws for
 * any reason is worth asking another endpoint.
 *
 * Both balances come from ONE provider per attempt, which is why the
 * retried unit is the pair and not each read: two balances fetched
 * from different endpoints could straddle a block and disagree.
 *
 * The USD prices are handed in, looked up before this read and kept
 * out of that unit, because they are not rpc at all —
 * `fetchTokenPriceUsd` takes a token address and asks the price
 * services over http, with no provider involved.  Inside the unit they
 * would cost twice over: a price service being down would look like the
 * endpoint being down, a failure reported against the endpoint that
 * could move the selection every other read in the process is using;
 * and an rpc outage would ask the price services again at every
 * attempt, against a quota the rest of the app rations with an idle
 * pause.
 *
 * @param {object} o
 * @param {object} o.body  The request: the `token0` and `token1`
 *   addresses, with `token0Symbol` and `token1Symbol` as hints.
 * @param {string} o.wallet  The wallet whose balances are read.
 * @param {number} o.thresholdUsd  The dust threshold, in USD.
 * @param {Function} o.readBalance  Reads one token's balance on the
 *   provider it is handed.
 * @param {number[]} o.prices  USD for one of each token, `token0`'s
 *   first; 0 for a token with no price.
 * @returns {Promise<{t0: object, t1: object}>}  Each token's reading.
 * @throws {WalletReadUnavailableError}  Once the budget of attempts is
 *   spent.
 */
async function _readBothBalancesWithRetry({
  body,
  wallet,
  thresholdUsd,
  readBalance,
  prices,
}) {
  const [price0, price1] = prices;
  return boundedRead({
    tag: "can-reopen",
    label: "wallet balances",
    run: (provider) =>
      Promise.all([
        readBalance({
          provider,
          wallet,
          address: body.token0,
          symbolHint: body.token0Symbol,
          thresholdUsd,
          priceUsd: price0,
        }),
        readBalance({
          provider,
          wallet,
          address: body.token1,
          symbolHint: body.token1Symbol,
          thresholdUsd,
          priceUsd: price1,
        }),
      ]).then(([t0, t1]) => ({ t0, t1 })),
    onExhausted: (attempts, lastErr) => {
      throw new WalletReadUnavailableError(attempts, lastErr);
    },
  });
}

/**
 * Whether a price lookup's answer is a price.  The lookup answers 0 for
 * a token no price service gave a price for, and never raises for one
 * (`fetchTokenPriceUsd`, src/bot/price-fetcher.js).
 *
 * @param {number} usd  What the lookup answered.
 * @returns {boolean}
 */
function _isPrice(usd) {
  return typeof usd === "number" && usd > 0;
}

/**
 * The request's tokens that have no price, each as an operator is told
 * of it: its symbol, when the request names one, with its address.
 *
 * @param {object} body  The request.
 * @param {number[]} prices  What the lookup answered, `token0`'s first.
 * @returns {string[]}  One name for each token with no price.
 */
function _unpricedTokens(body, prices) {
  const tokens = [
    { address: body.token0, symbol: body.token0Symbol, usd: prices[0] },
    { address: body.token1, symbol: body.token1Symbol, usd: prices[1] },
  ];
  return tokens
    .filter((token) => !_isPrice(token.usd))
    .map((token) =>
      typeof token.symbol === "string" && token.symbol !== ""
        ? `${token.symbol} (${token.address})`
        : token.address,
    );
}

/**
 * The answer when the check cannot say now.  Its own reason and code, so
 * the dashboard renders its "try again in 10+ min" modal instead of a
 * generic alert.  Same shape as the `pool-info-unavailable` answer.
 *
 * @param {string} message  What could not be had, for the modal.
 * @returns {object}  The check's answer (src/server/bot-result.js).
 */
function _unavailable(message) {
  return {
    ok: false,
    reason: "unavailable",
    error: "wallet-read-unavailable",
    message,
  };
}

/**
 * The answer when what the wallet holds cannot be valued, for want of a
 * price.
 *
 * @param {string[]} unpriced  The tokens with no price
 *   (`_unpricedTokens`).
 * @returns {object}  The check's answer.
 */
function _cannotValue(unpriced) {
  const message =
    `No USD price is available for ${unpriced.join(" or ")}, so the ` +
    "check cannot tell whether the wallet holds enough to re-open.";
  log.warn("[can-reopen] %s", message);
  return _unavailable(message);
}

/**
 * Build the re-open check bound to the given dependency set.
 *
 * The check looks each token's price up, once, before the chain is
 * read (`_readBothBalancesWithRetry` says why), then reads the wallet's
 * two balances.  Its answer is yes when a token is worth more than the
 * dust threshold.  A token with no price is valued at $0, so it cannot
 * make the answer yes, and "no" resting on it would be a guess: when
 * neither token is enough and one has no price, the check answers that
 * it cannot say now, the answer it gives when the balances cannot be
 * read.  With no price for either token it answers so at once, since no
 * balance could change that.
 *
 * @param {object} deps
 * @param {object} deps.walletManager  Wallet manager instance.
 * @param {Function} [deps.readBalance]  Optional override for the
 *   per-token balance reader (test-injection point).
 * @param {Function} [deps.getDust]  Optional override for the dust
 *   threshold getter (test-injection point).
 * @param {Function} [deps.fetchPrice]  Optional override for the USD
 *   price lookup (test-injection point). Called once per token, before
 *   the chain reads and outside their retry — it is HTTP, not rpc. It
 *   answers 0 for a token with no price, as the app's own does.
 * @returns {(body: object) => Promise<object>}  Checks the pair the
 *   request names and returns the result (src/server/bot-result.js).
 */
function createCanReopenCheck(deps) {
  const {
    walletManager,
    readBalance = readTokenBalance,
    getDust = getDustThresholdUsd,
    fetchPrice = fetchTokenPriceUsd,
  } = deps;
  return async function canReopen(body) {
    const wallet = walletManager.getAddress();
    if (!wallet)
      return { ok: false, reason: "invalid", error: "wallet not loaded" };
    if (!body || !body.token0 || !body.token1)
      return {
        ok: false,
        reason: "invalid",
        error: "token0 and token1 are required",
      };
    try {
      const { thresholdUsd } = await getDust();
      const prices = await Promise.all([
        fetchPrice(body.token0),
        fetchPrice(body.token1),
      ]);
      const unpriced = _unpricedTokens(body, prices);
      if (unpriced.length === 2) return _cannotValue(unpriced);
      const { t0, t1 } = await _readBothBalancesWithRetry({
        body,
        wallet,
        thresholdUsd,
        readBalance,
        prices,
      });
      const canReopen = !t0.isDust || !t1.isDust;
      if (!canReopen && unpriced.length > 0) return _cannotValue(unpriced);
      return {
        ok: true,
        canReopen,
        dustThresholdUsd: thresholdUsd,
        balances: { token0: t0, token1: t1 },
      };
    } catch (err) {
      log.error(
        "[pos-route] /api/position/can-reopen failed: %s\n%s",
        err.message,
        err.stack,
      );
      if (err instanceof WalletReadUnavailableError)
        return _unavailable(err.message);
      return {
        ok: false,
        reason: "failed",
        error: "can-reopen check failed: " + err.message,
      };
    }
  };
}

module.exports = {
  createCanReopenCheck,
  readTokenBalance,
  WalletReadUnavailableError,
};

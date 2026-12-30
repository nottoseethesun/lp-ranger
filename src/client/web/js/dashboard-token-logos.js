/**
 * @file dashboard-token-logos.js
 * @description Each token's logo, to the left of its name, in three
 *   places: the Pool line at the top of the dashboard; the row of token
 *   names atop the Price Range Monitor's Position Stats, smaller there;
 *   and the three prices on the bar of a position's price range, where
 *   each price is followed by what it is in, the position's second coin
 *   and its first with a slash between, each coin as its logo and its
 *   symbol. The chart of the position in its entire pool names the two
 *   coins by the same symbols, with no logo (`coinSymbol`).
 *
 *   The logos and the symbols come from a token list. Each chain names
 *   its list in chains.json (`tokenList.url`), and the server passes the
 *   url on with the rest of the chain (`GET /api/chain`). A token list is
 *   a JSON file in the Uniswap token list format (https://tokenlists.org):
 *   a `tokens` array, each entry a token's contract `address`, its
 *   `symbol` and, when it has a logo, the logo's own address, `logoURI`.
 *   On PulseChain the list is 9MM's extended list, from
 *   https://github.com/ninemm-pro/app-tokens, whose README says how
 *   tokens and their logos are listed.
 *
 *   The page reads the list once, as it loads, straight from its url, and
 *   keeps each listed token's logo address and symbol by the token's
 *   contract address. Tokens are matched by address, never by symbol,
 *   since one symbol can name several tokens. Each logo then loads from
 *   its own address, as any image does. A token the list leaves out, a
 *   logo address that is not https, a chain with no list, a list that
 *   cannot be read, and a logo that fails to load all show a transparent
 *   placeholder instead, so every name keeps its place. A token with no
 *   symbol from the list is shown, where a symbol is wanted, by the name
 *   the dashboard has for it.
 */

import { log } from "./dashboard-log.js";
import { g, truncName } from "./dashboard-helpers.js";
import { activeChainTokenListUrl } from "./dashboard-chain.js";

/** A transparent 1 × 1 image: what a token with no logo shows. */
export const TOKEN_LOGO_PLACEHOLDER =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/*-
 *  The most characters of a coin's symbol on the range bar, where each
 *  symbol has its logo beside it. A longer one ends in an ellipsis.
 */
const RANGE_SYMBOL_MAX = 8;

/*-
 *  The slot beside each of the range bar's three prices that says what
 *  the price is in: the current price's, the lower end's and the upper
 *  end's (index.html).
 */
const RANGE_UNIT_SLOTS = ["pmUnit", "rlLUnit", "rlRUnit"];

/*-
 *  Each listed token's logo address, by its contract address in lower
 *  case. Empty until the list has been read, and on a chain with none.
 */
let _logos = new Map();

/** Each listed token's symbol, by its contract address in lower case. */
let _symbols = new Map();

/**
 * The logo addresses a token list gives, by lower-case contract address.
 * A token with no logo, or whose logo address is not https, is left out.
 * @param {object} list  A token list, as parsed from its JSON.
 * @returns {Map<string, string>}
 */
export function logosOfTokenList(list) {
  const logos = new Map();
  const tokens = Array.isArray(list?.tokens) ? list.tokens : [];
  for (const token of tokens) {
    const address = token?.address;
    const logo = token?.logoURI;
    if (typeof address !== "string" || typeof logo !== "string") continue;
    if (!logo.startsWith("https://")) continue;
    logos.set(address.toLowerCase(), logo);
  }
  return logos;
}

/**
 * The symbols a token list gives, by lower-case contract address. A token
 * with no symbol is left out.
 * @param {object} list  A token list, as parsed from its JSON.
 * @returns {Map<string, string>}
 */
export function symbolsOfTokenList(list) {
  const symbols = new Map();
  const tokens = Array.isArray(list?.tokens) ? list.tokens : [];
  for (const token of tokens) {
    const address = token?.address;
    const symbol = token?.symbol;
    if (typeof address !== "string" || typeof symbol !== "string") continue;
    if (symbol === "") continue;
    symbols.set(address.toLowerCase(), symbol);
  }
  return symbols;
}

/**
 * Read the active chain's token list, once, as the page loads; until it
 * is read, every token shows the placeholder and has no symbol from the
 * list. A list that cannot be read is logged to the browser console, and
 * the placeholders stay.
 * @param {object} [opts]
 * @param {Function} [opts.fetchFn]  The fetch to read with; the
 *   browser's own unless a test passes a scripted one.
 * @param {Function} [opts.warnFn]   Where a failure is logged; the
 *   browser console unless a test passes its own.
 * @returns {Promise<void>} Settles once the list is read or has failed.
 */
export async function loadTokenLogos({
  fetchFn = fetch,
  warnFn = log.warn,
} = {}) {
  const url = activeChainTokenListUrl();
  if (url === "") return;
  try {
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`the list's host answered HTTP ${res.status}`);
    const list = await res.json();
    _logos = logosOfTokenList(list);
    _symbols = symbolsOfTokenList(list);
    log.info(
      "[token-logos] %d token logos and %d symbols from %s",
      _logos.size,
      _symbols.size,
      url,
    );
  } catch (err) {
    warnFn(
      "[token-logos] could not read the token list at %s (%s); every token shows a placeholder",
      url,
      err.message,
    );
  }
}

/**
 * Where a token's logo loads from: the list's logo address for it, or
 * the placeholder.
 * @param {string|undefined} address  The token's contract address.
 * @returns {string}
 */
export function tokenLogoSrc(address) {
  if (typeof address !== "string") return TOKEN_LOGO_PLACEHOLDER;
  return _logos.get(address.toLowerCase()) ?? TOKEN_LOGO_PLACEHOLDER;
}

/**
 * The token list's symbol for a token, as "WPLS".
 * @param {string|undefined} address  The token's contract address.
 * @returns {string|null}  Null for a token the list leaves out, and
 *   until the list has been read.
 */
export function tokenSymbol(address) {
  if (typeof address !== "string") return null;
  return _symbols.get(address.toLowerCase()) ?? null;
}

/** The class each size of logo has beside the one every logo has. */
function _sizeClass({ small, inText }) {
  if (inText) return " 9mm-pos-mgr-token-logo-text";
  return small ? " 9mm-pos-mgr-token-logo-sm" : "";
}

/**
 * An image of a token's logo, for the left of its name. A logo that
 * fails to load is replaced by the placeholder.
 * @param {string|undefined} address  The token's contract address.
 * @param {object} [opts]
 * @param {boolean} [opts.small]  The smaller size, for Position Stats.
 * @param {boolean} [opts.inText]  The size of the text it is in, for a
 *   logo in a line of text, as on the range bar.
 * @returns {HTMLImageElement}
 */
export function tokenLogoImg(address, { small = false, inText = false } = {}) {
  const img = document.createElement("img");
  img.className = "9mm-pos-mgr-token-logo" + _sizeClass({ small, inText });
  img.alt = "";
  img.addEventListener(
    "error",
    () => {
      img.src = TOKEN_LOGO_PLACEHOLDER;
    },
    { once: true },
  );
  img.src = tokenLogoSrc(address);
  return img;
}

/**
 * Write a pair's two tokens into a container, as the Pool line shows
 * them: each token's logo, then its full symbol. Each symbol is a span
 * of its own, so CSS can cut each one short on a narrow screen
 * (text-overflow and a max-width in `ch`, on `.9mm-pos-mgr-nft-bar-tok`
 * in 9mm-pos-mgr.css).
 * @param {string} elId  The container's id.
 * @param {string} t0Full  Token 0's symbol.
 * @param {string} t1Full  Token 1's symbol.
 * @param {string|undefined} t0Addr  Token 0's contract address.
 * @param {string|undefined} t1Addr  Token 1's contract address.
 */
export function paintTokenPair(elId, t0Full, t1Full, t0Addr, t1Addr) {
  const el = g(elId);
  if (el === null) return;
  const symbol = (text) => {
    const span = document.createElement("span");
    span.className = "9mm-pos-mgr-nft-bar-tok";
    span.textContent = text;
    span.title = text;
    return span;
  };
  el.replaceChildren(
    tokenLogoImg(t0Addr),
    symbol(t0Full),
    document.createTextNode(" / "),
    tokenLogoImg(t1Addr),
    symbol(t1Full),
  );
}

/**
 * Put each token's logo left of its name atop Position Stats, or the
 * placeholder in both places when no position is on screen.
 * @param {object|null} position  The position on screen, as the store
 *   holds it, or null.
 */
export function paintStatTokenLogos(position) {
  const slots = [
    ["statT0Logo", position?.token0],
    ["statT1Logo", position?.token1],
  ];
  for (const [id, address] of slots) {
    const slot = g(id);
    if (slot !== null)
      slot.replaceChildren(tokenLogoImg(address, { small: true }));
  }
}

/**
 * What a coin is called where a symbol is wanted: the token list's symbol
 * for the coin's contract or, for a coin the list leaves out, the name
 * the dashboard has for it, which is the coin's name on the chain and so
 * the longer of the two. Either is cut to `max` characters.
 * @param {string|undefined} address  The coin's contract address.
 * @param {string|undefined} name  The dashboard's name for the coin.
 * @param {number} max  The most characters to show before an ellipsis.
 * @returns {string|null}  Null for a coin with neither.
 */
export function coinSymbol(address, name, max) {
  const symbol = tokenSymbol(address) ?? name;
  if (typeof symbol !== "string" || symbol === "") return null;
  return truncName(symbol, max);
}

/** A coin's symbol on the range bar, or a question mark for none. */
function _rangeSymbol(address, name) {
  return coinSymbol(address, name, RANGE_SYMBOL_MAX) ?? "?";
}

/**
 * What the prices on the bar of a position's price range are in, in
 * plain text: the position's second coin, a slash and its first, as
 * "WPLS / PLSX". It goes into the hover texts on the bar, which hold no
 * logo.
 * @param {object|null} position  The position on screen, as the store
 *   holds it, or null.
 * @returns {string}  Empty with no position.
 */
export function rangeUnitText(position) {
  if (position === null || position === undefined) return "";
  const of1 = _rangeSymbol(position.token1, position.token1Symbol);
  const of0 = _rangeSymbol(position.token0, position.token0Symbol);
  return `${of1} / ${of0}`;
}

/**
 * A coin as the range bar shows it: its logo and the text after it, kept
 * on one line.
 * @param {string|undefined} address  The coin's contract address.
 * @param {string} text  The coin's symbol, with whatever follows it.
 * @returns {HTMLSpanElement}
 */
function _rangeCoin(address, text) {
  const coin = document.createElement("span");
  coin.className = "9mm-pos-mgr-range-coin";
  coin.append(tokenLogoImg(address, { inText: true }), text);
  return coin;
}

/**
 * Say what the range bar's prices are in, beside each of its three: the
 * second coin's logo and symbol, a slash, and the first coin's logo and
 * symbol. Each coin stays on one line with its logo, and the slash with
 * the coin before it, so a label too wide for its place breaks between
 * the two coins and nowhere else. The figures themselves are written by
 * dashboard-data-range.js, each into a place of its own, so neither
 * painting takes the other's away. With no position on screen the three
 * slots are emptied.
 * @param {object|null} position  The position on screen, as the store
 *   holds it, or null.
 */
export function paintRangeUnits(position) {
  for (const id of RANGE_UNIT_SLOTS) {
    const slot = g(id);
    if (slot === null) continue;
    if (position === null || position === undefined) {
      slot.replaceChildren();
      continue;
    }
    const of1 = _rangeSymbol(position.token1, position.token1Symbol);
    const of0 = _rangeSymbol(position.token0, position.token0Symbol);
    slot.replaceChildren(
      _rangeCoin(position.token1, `${of1} /`),
      " ",
      _rangeCoin(position.token0, of0),
    );
  }
}

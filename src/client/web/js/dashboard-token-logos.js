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
 *   The logos and the symbols come from token lists. Each chain names
 *   its lists in chains.json (`tokenList.urls`), in its order of
 *   preference, and the server passes the urls on with the rest of the
 *   chain (`GET /api/chain`). A token list is a JSON file in the Uniswap
 *   token list format (https://tokenlists.org): a `tokens` array, each
 *   entry a token's contract `address`, its `symbol` and, when it has a
 *   logo, the logo's own address, `logoURI`. On PulseChain the lists are
 *   9MM's extended list (https://github.com/ninemm-pro/app-tokens), then
 *   PulseX's extended list, a file its own site serves, then Piteas's
 *   list (https://github.com/piteasio/app-tokens); chains.json has each
 *   list's url.
 *
 *   The page reads every list once, as it loads, each straight from its
 *   url and all at the same time, and keeps by each token's contract
 *   address the token's symbol and its logo addresses. Tokens are matched
 *   by address, never by symbol, since one symbol can name several
 *   tokens. A token's symbol is the first list's that names it. Its logo
 *   addresses are one from each list that has a logo for it, in the
 *   lists' order. A list that cannot be read is passed over, and the
 *   others serve. The page uses the lists once every one of them is read
 *   or has failed, so each read has a time limit, `tokenListTimeoutMs`, a
 *   setting the server sends: a list not read by then has failed, and a
 *   host that never answers cannot keep the other lists from showing.
 *
 *   Each logo loads from its own address, as any image does: the first of
 *   the token's addresses, and when that one does not load, the next,
 *   down to the last. An address that did not load goes to the back of
 *   its token's line, so the next image of that token asks first for an
 *   address that has not just failed; it is asked again only once every
 *   address ahead of it has failed too. A token no list has a logo for, a
 *   logo address that is not https, a chain with no list, lists none of
 *   which can be read, and a token none of whose logos load all show a
 *   transparent placeholder instead, so every name keeps its place. A
 *   token with no symbol from a list is shown, where a symbol is wanted,
 *   by the name the dashboard has for it.
 *
 *   A list and a logo are each asked for with no referrer
 *   (`NO_REFERRER`). A logo's host is then told nothing of the
 *   dashboard's address. A list's host still learns the dashboard's
 *   origin, its scheme, host and port and never a path: a browser puts
 *   it in the `Origin` header of every read of another site's file whose
 *   answer the page may see. Every host sees the browser's ip address,
 *   and a logo's host which logo was asked for.
 */

import { log } from "./dashboard-log.js";
import { g, truncName } from "./dashboard-helpers.js";
import { activeChainTokenListUrls } from "./dashboard-chain.js";
import { uiSetting } from "./dashboard-ui-settings.js";

/** A transparent 1 × 1 image: what a token with no logo shows. */
export const TOKEN_LOGO_PLACEHOLDER =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/*-
 *  The referrer policy of every request for a token list or a logo: no
 *  referrer is sent.
 */
const NO_REFERRER = "no-referrer";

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
 *  Each listed token's logo addresses, by its contract address in lower
 *  case: the address to ask first, then the ones to try when it does not
 *  load (`logoChoices`). An address that did not load is moved to the
 *  back of its token's line (`_putLast`). Empty until the lists have been
 *  read, and on a chain with none.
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
 * The logo addresses several token lists give each token, by lower-case
 * contract address: one from each list that has a logo for the token, in
 * the lists' order, an address two lists share kept once.
 * @param {Array<Map<string, string>>} lists  Each list's logos, as
 *   `logosOfTokenList` gives them, the list to prefer first.
 * @returns {Map<string, string[]>}
 */
export function logoChoices(lists) {
  const choices = new Map();
  for (const logos of lists) {
    for (const [address, logo] of logos) {
      const sofar = choices.get(address);
      if (sofar === undefined) choices.set(address, [logo]);
      else if (!sofar.includes(logo)) sofar.push(logo);
    }
  }
  return choices;
}

/**
 * The symbol several token lists give each token, by lower-case contract
 * address: the first list's that names the token.
 * @param {Array<Map<string, string>>} lists  Each list's symbols, as
 *   `symbolsOfTokenList` gives them, the list to prefer first.
 * @returns {Map<string, string>}
 */
export function firstSymbols(lists) {
  const symbols = new Map();
  for (const list of lists) {
    for (const [address, symbol] of list) {
      if (!symbols.has(address)) symbols.set(address, symbol);
    }
  }
  return symbols;
}

/**
 * Why a token list could not be read, for the browser console: that its
 * time limit ran out, with the limit, or else the failure's own words.
 * @param {Error} err  What the read failed with.
 * @param {number} limitMs  The read's time limit, in milliseconds.
 * @returns {string}
 */
function _whyNotRead(err, limitMs) {
  return err.name === "TimeoutError"
    ? `it was not read within ${limitMs} ms`
    : err.message;
}

/**
 * Read one token list from its url, within the time limit: the request
 * and the reading of its answer are both stopped when the limit runs
 * out. A list that cannot be read is logged to the browser console and
 * comes back as null.
 * @param {string} url  The list's url.
 * @param {number} limitMs  How long the read may take, in milliseconds.
 * @param {Function} fetchFn  The fetch to read with.
 * @param {Function} warnFn  Where a failure is logged.
 * @returns {Promise<{logos: Map<string, string>,
 *   symbols: Map<string, string>}|null>}
 */
async function _readTokenList(url, limitMs, fetchFn, warnFn) {
  try {
    const signal = AbortSignal.timeout(limitMs);
    const res = await fetchFn(url, { referrerPolicy: NO_REFERRER, signal });
    if (!res.ok) throw new Error(`the list's host answered HTTP ${res.status}`);
    const list = await res.json();
    const logos = logosOfTokenList(list);
    const symbols = symbolsOfTokenList(list);
    log.info(
      "[token-logos] %d token logos and %d symbols from %s",
      logos.size,
      symbols.size,
      url,
    );
    return { logos, symbols };
  } catch (err) {
    warnFn(
      "[token-logos] could not read the token list at %s (%s)",
      url,
      _whyNotRead(err, limitMs),
    );
    return null;
  }
}

/**
 * Read the active chain's token lists, once, as the page loads, all at
 * the same time; until they are read, every token shows the placeholder
 * and has no symbol from a list. A list that cannot be read, or is not
 * read within `tokenListTimeoutMs`, is logged to the browser console and
 * passed over, so the others serve; when none can be read, the console
 * says so and the placeholders stay.
 * @param {object} [opts]
 * @param {Function} [opts.fetchFn]  The fetch to read with; the
 *   browser's own unless a test passes a scripted one.
 * @param {Function} [opts.warnFn]   Where a failure is logged; the
 *   browser console unless a test passes its own.
 * @returns {Promise<void>} Settles once every list is read or has failed.
 */
export async function loadTokenLogos({
  fetchFn = fetch,
  warnFn = log.warn,
} = {}) {
  const urls = activeChainTokenListUrls();
  if (urls.length === 0) return;
  const limitMs = uiSetting("tokenListTimeoutMs");
  const answers = await Promise.all(
    urls.map((url) => _readTokenList(url, limitMs, fetchFn, warnFn)),
  );
  const lists = answers.filter((list) => list !== null);
  _logos = logoChoices(lists.map((list) => list.logos));
  _symbols = firstSymbols(lists.map((list) => list.symbols));
  if (lists.length === 0)
    warnFn(
      "[token-logos] no token list could be read; every token shows a placeholder",
    );
}

/**
 * A token's logo addresses as they stand: the one to ask first, then the
 * ones to try when it does not load. A copy, so an image walks its own.
 * @param {string|undefined} address  The token's contract address.
 * @returns {string[]}  Empty for a token no list has a logo for.
 */
function _logoChoicesOf(address) {
  if (typeof address !== "string") return [];
  return [...(_logos.get(address.toLowerCase()) ?? [])];
}

/**
 * Move a logo address that did not load to the back of its token's line,
 * and say so in the browser console. The next image of the token then
 * asks first for an address that has not just failed, and this one is
 * asked again only once every address ahead of it has failed too: when
 * all of a token's addresses fail in turn, as with the network down,
 * each goes to the back in its turn and the line ends in the order it
 * began. An address already last stays where it is, which is also what a
 * token's only address does.
 * @param {string} address  The token's contract address.
 * @param {string} logo  The logo address that did not load.
 */
function _putLast(address, logo) {
  const line = _logos.get(address.toLowerCase());
  if (line === undefined) return;
  const at = line.indexOf(logo);
  if (at === -1 || at === line.length - 1) return;
  line.splice(at, 1);
  line.push(logo);
  log.info(
    "[token-logos] the logo of %s did not load from %s; next comes %s",
    tokenSymbol(address) ?? address,
    logo,
    line[0],
  );
}

/**
 * A token's symbol from the token lists, as "WPLS": the first list's that
 * names the token.
 * @param {string|undefined} address  The token's contract address.
 * @returns {string|null}  Null for a token no list names, and until the
 *   lists have been read.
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
 * An image of a token's logo, for the left of its name. It asks for the
 * first of the token's logo addresses; each time one does not load, that
 * address goes to the back of the token's line (`_putLast`) and the image
 * asks for the next of the addresses it began with. Once none is left,
 * or for a token with none, it shows the placeholder.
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
  // Set before the first address is asked for, so that request has it too.
  img.setAttribute("referrerpolicy", NO_REFERRER);
  const untried = _logoChoicesOf(address);
  // The logo address the image is asking for; none once it shows the placeholder.
  let asked;
  const askNext = () => {
    asked = untried.shift();
    img.src = asked ?? TOKEN_LOGO_PLACEHOLDER;
  };
  img.addEventListener("error", () => {
    if (asked === undefined) return;
    _putLast(address, asked);
    askNext();
  });
  askNext();
  return img;
}

/**
 * Write a pair's two tokens into a container, as the Pool line shows
 * them: each token's logo, then its full symbol, with " / " between the
 * two tokens. Each symbol is a span of its own, so CSS can cut each one
 * short where the line has no room for it (`.9mm-pos-mgr-nft-bar-tok`
 * in 9mm-pos-mgr.css). The five parts are the five columns of the
 * container's grid (`.9mm-pos-mgr-nft-pool-pair`), so a change to their
 * number or their order is a change to those columns.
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
 * What a coin is called where a symbol is wanted: its symbol from the
 * token lists, by the coin's contract or, for a coin no list names, the
 * name the dashboard has for it, which is the coin's name on the chain
 * and so the longer of the two. Either is cut to `max` characters.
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

---
name: project_price_services_in_operator_order
description: "Merged to main in PR #242 on 2026-12-03 (branch price-services-in-operator-order): price services asked in the operator's two rankings, DefiLlama and DexTools added, a CoinGecko key, the api-key tool; the approved plan's decisions and how each stage went"
metadata:
  node_type: memory
  type: project
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-31T00:39:08.439Z
---

# Price services in the operator's order (approved plan, 2026-12-02)

**Merged to `main` in PR #242 (merge commit 9a6944df) on 2026-12-03, at
the user's word, after their test of it on the dev instance and of the
first set-up from scratch in a fresh clone ("Ok this branch works
great.").** The hand-off in [PROJECT-STATE.md](PROJECT-STATE.md) has the
c.i. as it ran.

Branch `price-services-in-operator-order`, cut from `main` at dc33203d on
2026-12-02. The user approved the plan that day and said: "just go ahead
and implement the Plan (you have my permission). Go until all checks pass
and then push to branch." No pull request and no merge without their word,
which came on 2026-12-03.
The plan file itself is outside the repo
(`~/.claude/plans/ticklish-yawning-duckling-of-35edc9ed-ea8c-4ae2-b7a2-7bb7baface35.md`);
what it decides is below.

**Why:** Moralis "has become too expensive" and the user no longer holds
its key; they hold a CoinGecko key (Basic plan) and a DexTools key. The
system must "work well for most anyone for free".

## The user's decisions

- One order for every price lookup ([[feedback_price_service_order]]).
  Two rankings, saved in `bot-config.json` → `global`, shipped in
  `bot-config-defaults.json`:
  `currentOnlyPriceServiceOrder` (`dextools`, `dexscreener`) and
  `currentAndHistoricalPriceServiceOrder` (`coingecko`, `defillama`,
  `moralis`). A current price follows the first, then the second; a past
  price the second alone.
- A past price: the price at the minute from any service first, then an
  estimate from any, then the day's close
  ([[feedback_price_at_the_minute_first]]).
- The rankings are chosen in the dialog that is "Moralis API Key" today:
  drop-downs 1 and 2 for the first, 1, 2 and 3 for the second.
- The api-key tool is built first, from the key store of
  crypto-price-fetchers ([[feedback_reuse_crypto_price_fetchers]]). Their
  two answers: its `serve` holds the keys and forwards requests, so the
  developer or Claude never holds a key or the password; it lives in
  `util/` (`util/dev/api-keys/`, `npm run api-keys`).
- Choices of mine the user approved with the plan, theirs to change: a
  DefiLlama price counts as current only while no older than LP Ranger
  keeps a current price; a refused key (http 401, 403, 429) is left unused
  for a doubling time, two minutes at most, for all three keys; the
  headless bot opens the saved keys; CoinGecko's hourly price of a listed
  coin is asked only with a key; Wallet Setup's optional key field becomes
  CoinGecko's; the bookkeeping report is in this work.

## What was measured or read (2026-12-02)

- DefiLlama (`coins.llama.fi`, no key): past prices a median 0.56% from
  GeckoTerminal's minute candle, its record a median 13 minutes from the
  moment; 19 of 22 coins covered; current prices nine minutes to 2.4 hours
  old for PulseChain coins. Chain id `pulse`.
- CoinGecko: pool candles reach six months on Demo and Basic, the listed
  coin's hourly price one year on Demo and two on Basic
  (`/coins/pulsechain/contract/<address>/market_chart/range`). Paid keys go
  to `pro-api.coingecko.com` with `x-cg-pro-api-key`, Demo keys to
  `api.coingecko.com` with `x-cg-demo-api-key`. The user, 2026-12-30:
  "There's a free key for CoinGecko, and a paid key. If the user has the
  paid key, then that's the only valid one." So a free key that
  CoinGecko refuses on an account with a paid key is no defect of the
  save's check (my reading); it closed the question of the key refused
  at a set-up.
- DexTools (its own developer pages, read by Claude in the web browser;
  Drive document "dextools-api-findings", OpenAPI files beside it):
  `public-api.dextools.io/<plan>/v2/token/<chain>/<address>/price`, header
  `X-API-Key`, plans trial, standard, advanced, pro; `pulse` and `ether`;
  the price at `data.price`; Trial allows one request a second and one at
  a time; `/v2/subscription/status` reports the plan.

## Stages

1. The api-key tool: committed, b8ba0c5a.
2. One order everywhere, with the services of today: committed as the
   branch's second commit. The rankings' names grow with the services:
   `dexscreener`; `coingecko`, `moralis`. Choices of mine made in it,
   the user's to change: a migration step (`util/migration/from-0.9.12/`)
   writes an operator's copy of `dust-threshold.json` in the new layout,
   since the existing migration test demands an updated install starts;
   the bookkeeping report reads the saved order as it starts
   (`readPriceSettings(true)`); `test/price-fetcher-moralis-block.test.js`
   went, its cases now in `test/price-sources-historical.test.js`. Where
   a new service is added: its name in `RANKINGS` and `SERVICE_NAMES`
   (`src/lib/price-service-rankings.js`), its id key in
   `src/lib/price-service-ids.js` with the id in `chains.json` and
   `dust-threshold.json`, its entry in `_CURRENT_SOURCES`
   (`src/bot/price-sources-current.js`) and, if it gives past prices, in
   `_SERVICES` (`src/bot/price-sources-historical.js`), its fetcher's
   name and file in `test/price-lookups-one-order.test.js`, and its
   answers in `test/helpers/price-service-stand-in.js`.
3. DefiLlama: committed as the branch's third commit. Choices of mine
   made in it, the user's to change: its two windows are settings
   (`defiLlama.atTheMinuteSec` 60, `estimateWithinSec` 21600, ranged in
   `setting-bounds.json`, the second a day at most); a refusal (http 429)
   of a past-moment request is retried on the shared schedule and, while
   its cool-down stands, a current lookup passes DefiLlama over; its
   `confidence` figure is not read.
4. Keys the same way, and the CoinGecko key: committed as the branch's
   fourth commit. Choices of mine made in it, the user's to change: the
   opener reads the key file through LP Ranger's own store, for its
   handling of a file failure, and uses the shared store only for
   CoinGecko's key types and checks; a keyed CoinGecko refusal is told
   as the request's or the key's by its body (codes 10005, 10012, 10014,
   or the pools api's `errors` list); `POST /api/api-keys` refuses a
   service that is not a keyed price service; how far the listed coin's
   hourly price may be from the moment is a setting
   (`coinGecko.listedPriceWithinSec`, 1800); the headless bot started
   with `PRIVATE_KEY` opens no key, as the server does not. Where a new
   keyed service is added: its entry in `KEYED_SERVICES`
   (`src/lib/price-service-keys.js`), its switch in the six places a
   global setting is declared, its requests through `usableKey` and
   `noteKeyAnswer` (`src/bot/price-key-rest.js`), and its states in
   `docs/openapi.json`.
5. DexTools: committed as the branch's fifth commit. Choices of mine
   made in it, the user's to change: the plan is found with DexTools's
   list of blockchains, the request the key check of
   crypto-price-fetchers makes, and not with `/v2/subscription/status`
   as the plan's text said, which nothing of the user's has proved; the
   shipped pace of each plan is nine tenths of DexTools's limit (0.9,
   1.8, 4.5, 13.5 requests a second), as a CoinGecko key's pace is under
   its plan's; a request's turn encloses the reading of its answer, so
   the lookups in line see a refusal before they are sent; a request
   DexTools does not answer in `dexTools.requestTimeoutSec` (30 as
   shipped, a setting of LP Ranger's after the user's word on defaults,
   2026-12-02) rests DexTools itself, doubling to two minutes; the plans'
   names are in `price-services.json` and in no code; 401 and 403 both
   count as a plan refusing a key; the price is read inside the `data`
   wrapper the user's client reads, or bare as the reference shows; a
   token's address is sent in lower case, as the reference's example
   is; the free plan, switched off at DexTools, is not among the plans
   asked; `verify-compound-usd` does not ask DexTools, having no key for
   it.
6. The dialog: committed as the branch's seventh commit (the sixth
   moved the older hard-coded figures into `price-services.json`).
   Settings → Price Services
   (`src/client/web/js/dashboard-price-services.js`). **Not seen in a
   browser**: the user's look comes before any merge. Choices of mine
   made in it, the user's to change: nothing is written before Save,
   and one Save sends the changed rankings and switches in one request
   and then each typed key in one of its own; a refused save puts the
   dialog back to what the server holds, and a refused key stays in its
   field with the dialog open; the dot shows red before orange before
   green, and its title says each key's state; the keys are checked
   when the Settings menu opens, when the dialog opens, after a save
   that wrote something and after an unlock; a drop-down's labels are
   the names the server logs each service by (`SERVICE_NAMES`); the
   User Manual's FAQ gained an entry on the services and their keys,
   and the entry other sections link to (`moralis-asked-first`) now
   says how to choose the order in the dialog; the help quotes three
   figures of `price-services.json` (`helpFigures` takes
   `priceServices`). Two notes this work made wrong are gone:
   `project_price_source_priority.md` and
   `project_moralis_setup_flow.md`.
7. The bookkeeping report: committed as the branch's eighth commit. It
   needs no key (`util/bookkeeping/saved-keys.js`, in place of
   `moralis-key.js`): with neither a CoinGecko nor a Moralis key saved
   it asks nothing and prices with the free services; with one saved it
   asks for the wallet's password and opens the keys through
   `openPriceServiceKeys`; it saves none. Choices of mine made in it,
   the user's to change: **Enter alone at the password prompt runs with
   no key**, so a saved key that cannot be opened, or whose password is
   not to hand, never locks an operator out of a report that needs no
   key (no flag was added for it); a password that opens none of the
   saved keys stops the run, and one that opens some goes on with
   those; **a key its service refuses no longer stops the run**: it is
   switched off in memory and the run goes on, where the old Moralis
   step stopped (my reasoning: no key is needed now, and an install
   with a saved key its service has stopped taking, as the user's
   Moralis key may be, would otherwise never get a report); a
   key out of calls and a service that does not answer its check are
   said and the run goes on; a DexTools key is no part of a run; the
   message for a coin with no price names no service ("No price oracle
   gave a USD price for …"), since Moralis is asked only with a key.
   **Kept, the user's ruling of 2026-10-21:** the report uses each key
   it opens whatever its switch says
   ([[feedback_util_subdir_per_utility]]). A fix that came with it: on
   a chain with no Moralis id (the testnet) the old step called
   Moralis's "unsupported" answer a refusal; the new one says the key
   is not used on that blockchain.
8. The fix round for the thirty-first audit, 2026-12-02: committed as
   the branch's ninth commit (86130d2d) and pushed, at the user's word.
   Its full record is the entry after the audit's in
   [PROJECT-STATE.md](PROJECT-STATE.md). What it changed in the stages
   above: a key's state can be `unanswered` (its service could not be
   asked; no colour, no warning); a key check is held to
   `keyChecks.timeoutSec` and calls a key refused only for http 400,
   401 or 403; a keyed 400 with one of CoinGecko's key codes rests the
   key; no request with a key follows a redirect; the server opens and
   saves the keys one at a time, the switches first; a save asks no
   service after it; `keySwitchesIn` is in `src/server/key-switches.js`
   and `coinGeckoKeyTypeOf` in `src/server/api-key-save.js`. **The
   first set-up runs the Price Services dialog** (the user, 2026-12-02:
   "the initial set-up dialog must run the Price Services. This can be
   done the same way that the Telegram dialog is now"), in place of
   Wallet Setup's own CoinGecko key field. **The User Manual has a
   section "Price Service Priorities"** with the table of which service
   is asked in which place for each kind of price, at the user's word;
   its places are help figures of the default order. In the report, a
   DexTools key saved beside one of the other two is decrypted with
   them and sent nowhere, and its switch is left alone.

**How to apply:** continue at the first stage not committed. Each stage
ends on `npm run check` under Node 24 and Node 26 and one commit. A live
check with the user's keys goes through `npm run api-keys -- ask`, once
they have run `npm run api-keys -- serve` in a terminal; when it is not
running, build from the service's published api description and list
what stayed unchecked.

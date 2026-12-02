---
name: project_price_services_in_operator_order
description: "In flight on branch price-services-in-operator-order: price services asked in the operator's two rankings, DefiLlama and DexTools added, a CoinGecko key, the api-key tool; the approved plan's decisions and stage status"
metadata:
  node_type: memory
  type: project
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-02T19:06:08.918Z
---

# Price services in the operator's order (approved plan, 2026-12-02)

Branch `price-services-in-operator-order`, cut from `main` at dc33203d on
2026-12-02. The user approved the plan that day and said: "just go ahead
and implement the Plan (you have my permission). Go until all checks pass
and then push to branch." No pull request and no merge without their word.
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
  `api.coingecko.com` with `x-cg-demo-api-key`.
- DexTools (its own developer pages, read by Claude in the web browser;
  Drive document "dextools-api-findings", OpenAPI files beside it):
  `public-api.dextools.io/<plan>/v2/token/<chain>/<address>/price`, header
  `X-API-Key`, plans trial, standard, advanced, pro; `pulse` and `ether`;
  the price at `data.price`; Trial allows one request a second and one at
  a time; `/v2/subscription/status` reports the plan.

## Stages

1. The api-key tool: built, with its tests and docs (see the hand-off in
   PROJECT-STATE.md for whether it is committed).
2. One order everywhere, with the services of today. The rankings' names
   grow with the services: `dexscreener`; `coingecko`, `moralis`.
3. DefiLlama.
4. Keys the same way, and the CoinGecko key.
5. DexTools.
6. The dialog.
7. The bookkeeping report.

**How to apply:** continue at the first stage not committed. Each stage
ends on `npm run check` under Node 24 and Node 26 and one commit. A live
check with the user's keys goes through `npm run api-keys -- ask`, once
they have run `npm run api-keys -- serve` in a terminal; when it is not
running, build from the service's published api description and list
what stayed unchecked.

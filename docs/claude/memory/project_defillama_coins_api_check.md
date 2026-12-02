---
name: project-defillama-coins-api-check
description: "DefiLlama's free Coins API measured for LP Ranger on 2026-12-01: unsuitable for current prices (30 minutes to four hours old, 23% of pooled PulseChain coins), suitable for historical prices of the coins it covers (back to May 2023, batched, no key)"
metadata:
  node_type: memory
  type: project
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-02T04:20:40.576Z
---

# DefiLlama's Coins API, checked for suitability (2026-12-01)

Checked at the user's word ("Next up, we will check the DeFi LLama api
for suitability (see below), and depending, add it"), read-only, with
live requests that carried only public coin addresses. Nothing was
added. The probe scripts lived in a session scratchpad and are not kept;
the figures below are what they measured that day.

## The service

- Free host `https://coins.llama.fi`, no key. Its reference says only
  that it is "rate limited", with http 429 past the limit and no figure.
  Forty requests in 1.4 seconds were all answered, perhaps from a cache.
  The paid host is $300 a month and is not needed.
- A coin is asked for as `{chain}:{address}`, many in one request,
  comma-separated. PulseChain answers to `pulse` and to `pulsechain`.
  The answer's key repeats the id and the address exactly as sent, case
  included.
- Each price comes with the timestamp of the record it is from and a
  confidence from 0 to 1 (0.99 for most coins, about 0.8 for some).
- A fork copy and its Ethereum original are priced apart: pDAI $0.00098,
  DAI from Ethereum $1.00.
- The reference (free): `https://api-docs.defillama.com/llms.txt` and
  `https://raw.githubusercontent.com/DefiLlama/api-docs/main/defillama-openapi-free.json`.

## Current prices: unsuitable

- **The price is the last one recorded, not a live one.** Over 40 hours,
  now and 30 days ago: WPLS and DOUBT were recorded every 30 minutes,
  PLSX, HEX and DAI from Ethereum every four hours. Of 93 PulseChain
  coins priced, none was under five minutes old and 61 were over two
  hours old. LP Ranger keeps a current price two minutes, and four
  seconds inside a rebalance or compound.
- **Few PulseChain coins are covered.** Of the 2,385 PulseChain coins in
  9mm's extended token list, 309 had a DexScreener pool of $1,000 or
  more. DefiLlama priced 72 of them (23%), GeckoTerminal 303 (98%). By
  pool size: 25 of 221 from $1,000 to $10,000, 24 of 58 from $10,000 to
  $100,000, 23 of 30 above that. Unpriced with a pool above $100,000:
  Crystite, Smithore, MULE, PRVX, NananaX, TSFi, INCD.
- **Where it answered,** it stood a median 1.1% from GeckoTerminal and
  from DexScreener, which stood 0.34% from each other. HEX was 2% to 3%
  off, at 3.4 hours old.

## Historical prices: suitable for the coins it covers

- `/prices/historical/{timestamp}/{coins}` prices many coins at one
  moment. `/batchHistorical` prices many coins at many moments in one
  request: three coins at 20 moments came back in 0.2 seconds.
- It returns the record nearest the moment, with that record's own
  timestamp. `searchWidth`, in plain seconds, bounds how far away the
  record may be; unset, it is six hours.
- **Depth:** WPLS and PLSX from 2023-05-19, DAI from Ethereum from
  2023-05-23, HEX from 2023-06-07. A coin's history starts when
  DefiLlama first recorded it, not at its first trade: INC from
  2024-01-10, pDAI from 2024-04-04, PTS 2023-09-06, 9INCH 2023-11-02,
  NEON 2025-02-11, DOUBT 2025-08-07.
- **Against GeckoTerminal:** its free api answered http 401 for candles
  one and two years back; the bookkeeping help gives its reach as 180
  days. DefiLlama answered both, from records one to two minutes from
  the moment asked. For 2026-09-02 08:00 UTC, where both answered,
  DefiLlama stood 1.8% (WPLS) and 2.1% (HEX) from GeckoTerminal's hour
  candle labelled 08:00, whose close is an hour later.
- **What it would change:** with no Moralis key, a deposit older than
  GeckoTerminal's reach has no historical price, and
  `_currentPriceFallback` (src/bot/bot-deposit.js) values it at today's
  price. For a covered coin DefiLlama has that price.
- `/chart/{coins}` returns at most 500 points, and looks only within 10%
  of the period around each point unless `searchWidth` is given.

## My recommendation, not yet the user's decision

Historical prices only: after Moralis, before GeckoTerminal. Not for
current prices.

## Found on the way

Two bugs in the existing price lookups, Bug #20 and Bug #21. Both were
fixed on 2026-12-01 at the user's word, on branch
`price-lookups-right-coin-right-day`; their entries are in
PROJECT-STATE.md under "Open, reproducible, deliberately unfixed".

Since that fix LP Ranger reads GeckoTerminal's minute candle at the
moment asked, where it read the day's close. The comparison above was
made against the hour candle, so it is to be measured again, against
the minute candle, before the figures are used. What DefiLlama would
add is unchanged: prices older than GeckoTerminal's 180 days, for the
coins it covers, with no Moralis key.

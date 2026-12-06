---
name: feedback_price_at_the_minute_first
description: "A past price is the price at the transaction's minute; candles and other estimates are asked only when no service has that, and the day's close last"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-05T23:29:49.949Z
---

LP Ranger knows the time of a transaction, so what it wants from a price
service is the price at that minute, or the best estimate of it. Every
service is asked for the price at the minute before a coarser answer is
taken from any: a pool's minute candle (the pool's last trade at or
before the moment), a service's price at the block. Only when none has
it: an hour candle, an hourly price, a record some minutes away. The
day's closing price is the last resort.

**Why:** the user, 2026-12-02: "LP Ranger doesn't care about candles
unless it can't find the price at the given minute or so", and earlier
the same day, "LP Ranger has the time of a transaction, LP Ranger only
needs the price at that time, or a best-estimate." On Bug #21,
2026-12-01: "going by a daily close price is a last resort". My first
plan took the first service's hour candle before asking the next service
for its exact price at the block.

**How to apply:** order a past lookup by how close the answer is to the
moment first, and by the operator's ranking within each closeness. Do not
describe a service by its candles when the question is what price it
gives for a moment. Related: [[feedback_price_service_order]].

## Past the day's close: the last-known price

When no service has a price of the moment's day, take the last-known
good price before the moment: the close of the pool's newest day candle
before it (the fourth step, `lastKnown`, src/bot/price-sources-historical.js).
Only a pool that never traded before the moment gives no price, and for
a first deposit the operator has Edit Initial Deposit.

**Why:** the user, 2026-12-05: "For accounting purposes, where there is
no price, LP Ranger should take the last-known good price, working
backwards from the current day. If there is no price ever before, then
the manual Edit Initial Deposit feature is there for that case." Then:
"We do need a price though in order for the rebalance entries in the
Activity Log to make sense." Found on a pool with no trade on the day a
position closed: its past period went unpriced at every retry.

**How to apply:** never drop a figure for want of a candle of the
moment's own day; the last-known price stands. Within one lookup the day
candle is asked for once, and the day's-close step and this one read
that answer ("fetch once", [[feedback_no_duplication]]).

---
name: feedback_price_service_order
description: "Every price lookup follows the operator's two rankings of the price services; no lookup has an order of its own, and no service is excepted"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-02T18:46:58.679Z
---

Every lookup of a price asks the price services in one order, the
operator's: the Current-only Price Services (DexTools, DexScreener), then
the Current and Historical Price Services (CoinGecko, DefiLlama, Moralis)
for a current price; the second ranking alone for a past price. No lookup
keeps an order of its own, the dust-unit price included, and no service is
left out of a ranking by a rule of its own.

**Why:** the user, 2026-12-02, on a plan that left the dust-unit price
asking Moralis then DexScreener: "the price-service waterfall must be
uniform everywhere, so dust-unit price token needs to follow the uniform
way. No one-offs or exceptions." The same day: the ranking "needs to be
split into: a) Current-only Price Services, and b) Current and Historical
Price Services", and a current-price query follows a, "and failing all of
those," b. Moralis is no longer first: it "has become too expensive", and
the system must "work well for most anyone for free".

**How to apply:** build the list of services through the two functions
that read the rankings, never by naming services in a lookup. A new
lookup, or a new service, goes through them. A rule that judges a
service's answer (a DefiLlama price too old to be current) is a rule on
the answer, applied in the service's turn, not a place of its own in the
order. Replaces `feedback_moralis_first`. Related:
[[feedback_price_at_the_minute_first]], [[feedback_no_duplication]].

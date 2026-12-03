---
name: feedback_disclosure_no_single_price_service
description: "The Disclosure must never read as though LP Ranger uses only Moralis, or only one price service; today it names none"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-03T01:59:25.186Z
---

# The Disclosure names no single price service

The Disclosure (`src/client/web/disclosure.html`) must not give the
impression that LP Ranger uses only Moralis, or only one price service.

**Why:** the user, 2026-12-02, when the branch that added DexTools,
DefiLlama and a CoinGecko key was ready: "Yes the Disclosure must not
give the impression that we only use Moralis or just a single price
service; I don't think that's the case anyway." LP Ranger asks five
price services, in an order the operator ranks.

**How to apply:**

- As of 2026-12-02 the Disclosure names no price service at all, which
  meets the rule. `docs/claude/CLAUDE-DISCLOSURES.md` says the same.
- If a Disclosure edit ever names a price service, it names them as a
  set, or says prices come from outside price services in the operator's
  order. It never singles one out as the source.
- When a price service is added or removed, check the Disclosure for a
  sentence the change makes read that way. Its text is legal text: any
  edit is proposed to the user first, by the guide above.
- My own reading, not the user's words: the rule is about what a reader
  would take away, so a sentence that implies no outside price source is
  worth showing the user too, as theirs to decide.

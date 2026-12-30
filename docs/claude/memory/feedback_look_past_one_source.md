---
name: look-past-one-source
description: "Asked what the guidance says and the named source is silent? Search the primary docs (Chrome, web.dev, MDN, the vendor's own) in the same turn, before answering that there is none"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-29T19:54:31.214Z
---

When the user asks whether guidance says something, a search of the one
package they named is only the start. If it is silent, search the primary
docs in the same turn, and answer with a quote and its link.

**Why:** the user, 2026-12-29, asked whether modern-web-guidance puts the
cache-bust stamp in the filename. I said no guide says where it goes, and
they had to answer: "There must be guidance on whether to put the stamp
in the filename or query-string; look harder." Chrome's Lighthouse docs,
Steve Souders and Amazon's CloudFront docs all did, and agreed with them.

**How to apply:** say what the named source says, then what the primary
docs say. Before reporting that a search found nothing, run it on a line
known to be there: one of these searches had a broken pattern, which only
a known line showed. See [[verify-before-claiming]].

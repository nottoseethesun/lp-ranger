---
name: feedback_kiss
description: "Keep solutions simple — don't layer multiple complex approaches when one clean heuristic suffices"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d38b19c4-1de3-44db-bbd0-6820f8466e39
  modified: 2027-01-01T04:50:26.249Z
---

KISS — "keep it simple, stupid." Don't layer multiple filtering approaches (address exclusion lists, contract detection, etc.) when a single structural heuristic works. For example, "both tokens inbound in same TX = drain" is cleaner than maintaining a list of contract addresses to exclude.
**Why:** Complex multi-layered solutions are harder to debug, more likely to have gaps, and take longer to iterate on. The user has repeatedly had to correct overcomplicated approaches.
**How to apply:** Before implementing, ask: "Is there a simpler pattern that covers this?" Prefer behavioral/structural detection over identity-based detection. One robust rule beats three fragile ones.

**In the dashboard, a fresh page load beats state carried along.** On 2026-12-31, for a position's url opened in a browser with nothing saved, I had planned to keep the url waiting through the wallet's first scan. The user chose a dialog and a reload at the clean url instead: "this should be kept very simple", and "That way, you don't have to worry about managing the app state. It is a clean reload."

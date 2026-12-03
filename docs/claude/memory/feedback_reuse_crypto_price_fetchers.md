---
name: feedback_reuse_crypto_price_fetchers
description: "Before writing key handling or a price service's client, look in the user's crypto-price-fetchers repository and re-use what it has"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-02T18:47:09.730Z
---

The user's repository crypto-price-fetchers
(github.com/nottoseethesun/crypto-price-fetchers) holds code his projects
share: `api-key-store/` (LP Ranger's key format as a module of its own:
the hidden prompts, each service's check of a key, the key file), and
`dex-prices/` (DexTools, GeckoTerminal and Moralis clients). LP Ranger
installs it from GitHub and calls it, in place of writing the same again.

**Why:** the user, 2026-12-02, on the api-key tool: "re-use as much of the
code as possible here", naming its `bin/end-user/manage-api-keys.js`. I
had planned new key code without looking there.

**How to apply:** read the repository's `package.json` exports first. Two
of its ways do not carry over to LP Ranger, by the user's answers the
same day: its unlock script, which keeps the keys' password in the
terminal's environment (in LP Ranger that password is the wallet's), and
its `bin/` layout with a top-level `config.json` (LP Ranger's tools live
in `util/`). Its key store refuses a key file with an entry it does not
know, so LP Ranger writes nothing else into `api-keys.json`. It is an ES
module package; LP Ranger is CommonJS. Related:
[[feedback_no_duplication]], [[feedback_builtin_before_package]].

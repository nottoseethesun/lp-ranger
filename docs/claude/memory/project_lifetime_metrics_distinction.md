---
name: project-lifetime-metrics-distinction
description: "Lifetime Net P&L Return vs Lifetime IL/G — different roles; both credit the ledger's Wallet Residual, gross, and neither has an initial-residual term"
metadata:
  node_type: memory
  type: project
  originSessionId: e17d18d9-be7e-475d-b752-a1fab7b154c0
  modified: 2026-12-05T15:22:17.186Z
---

The dashboard's Lifetime panel surfaces two related-but-distinct
profit metrics. Do not conflate them when reasoning about residuals.

**Lifetime Net Profit / Loss Return** — comprehensive lifetime
accounting: price change against Total Lifetime Deposit, fees, gas, and
the Wallet Residual (Pool). The user had Edit Realized Gains removed
(2026-12-05): coins sold out of the wallet are money taken out in the
ledger, so a typed figure would count them twice.

**Lifetime Impermanent Gain / Loss (IL/G)** — simple "a vs b"
comparison: `(LP_value − compounded fees + Wallet Residual) −
HODL_value`. Per the user's explicit decision (PR #142), the gross
credit of the current Wallet Residual is the right model for IL/G: it
answers "how did the LP do vs holding the tokens?", not "what was my
lifetime net financial outcome?".

**Since Stage 5 (step 2, 2026-12-05):** both take the Wallet Residual
and the coins put in less those taken out from one read of the
position's LP Position Accounting Ledger, so the two sides balance.
Coins that are no position's (the first mint's leftover, a deposit
still waiting) are in no ledger, so nothing is credited that must be
taken back out: there is no initial-residual term in either metric.
The user approved this in the Stage 5 plan (2026-12-04/05).

**Where I went wrong once (conflation):** when proposing "Option C" for
PR #142, I reached for Net P&L's initial-residual subtraction and tried
to bake it into the IL/G formula too. The two metrics have different
jobs; a term that belongs in one does not go into the other by default.

Future reasoning:
- For IL/G code changes (`src/bot/il-calculator.js`, `ilFigures` and
  `_computeIL` in `src/bot/bot-pnl-il.js`, the IL/G debug modal), stay
  with the gross-credit formula.
- For Net P&L code changes (`lifetimeNetPnl`,
  `src/client/web/js/dashboard-data-kpi-lifetime.js`), the residual is
  the ledger's, and a figure that is not known shows a dash, never 0.

Related: [[project_pnl_accounting_model]].

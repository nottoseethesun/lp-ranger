# Show Every Hover Text at a Tap

> **Status:** Nice-to-have — not a bug, and nothing is being built. The
> app works correctly without this, and funds are never at risk: a hover
> text only says more about something the page already shows.

## What happens now

Many of the dashboard's figures and labels carry a hover text: the
figure in full, or a line on what it is. A pointer held over one shows
the text, and the pointer turns into a question mark there to say so
(the `div[title]` and `span[title]` rule in
`src/client/web/css/9mm-pos-mgr.css`).

A phone or a tablet has no hover. On one, those texts cannot be read at
all.

The bar of a position's price range is the one exception. A tap or a
click on one of its three prices, or on either of its two rebalance
triggers, shows that part's hover text on a small card beside it
(`src/client/web/js/dashboard-range-hint.js`). The two percent figures
under that bar are not among the five, and neither is any other hover
text in the app.

## Shape of the fix

Do everywhere what the range bar does: a tap or a click on something
with a hover text shows that text on a card beside it, and a second
tap, Escape, the card's close button or a tap anywhere else closes it.

The range bar's five parts are buttons, each with a place of its own
for the card. The rest of the page would want one way that serves every
hover text, in place of a button and a set of rules for each.

To settle first:

- What a tap does on something that already answers one, such as a
  button with a hover text of its own.
- Where the card goes for a figure near an edge of the page, at the
  dashboard's least width of 750 pixels and on a phone.
- Whether the keyboard should reach these texts too. The range bar's
  five parts take it; a plain figure does not.

Likely touch points: the range bar's card
(`src/client/web/js/dashboard-range-hint.js` and its rules in
`src/client/web/css/9mm-pos-mgr.css`), and each place the dashboard
gives something a hover text.

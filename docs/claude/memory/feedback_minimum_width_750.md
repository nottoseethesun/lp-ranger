---
name: minimum-width-750
description: "The dashboard's minimum width is 750 pixels: every part of it must work in a browser window that wide, checked there before it is called done"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-30T18:41:59.518Z
---

The dashboard must work in a browser window 750 CSS pixels wide. That is
its minimum width. Nothing may be cut off, run into its neighbor or
leave its panel there.

**Why:** the user, 2026-12-30, with a screenshot of the range bar's two
end labels running into each other and the left one cut off: "We need to
fix this so it works at our minimum width, 750px". The labels had been
made longer that day (a logo and a symbol for each coin) and were only
looked at on a wide screen. Nothing in the code or the docs named the
figure before.

**How to apply:**

- A change to the dashboard's layout is looked at in a window 750 pixels
  wide before it is reported, with the longest content it can hold (long
  figures, symbols at their cut-off length), not only a typical one.
- At that width the Price Range Monitor's panel is about 660 pixels wide
  and what is inside it about 606.
- A label placed by a percent along a bar is the usual way to fail: it
  is centered on its mark, so near an end it leaves the panel, and two of
  them meet in the middle. Keep such a label inside its own part of the
  bar and let it take a second line.
- Narrower than 750 (a phone) is not asked for. It should still not
  break badly ([[feedback_css_rules]]).

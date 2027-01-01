---
name: minimum-width-750
description: "The dashboard's minimum width is 750 pixels: every part of it must work in a browser window that wide, checked there before it is called done"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2027-01-01T01:53:42.215Z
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
- **A row of coin names that does not fit keeps its one line, and the
  names are cut shorter.** The user, 2026-12-31, of Bot Configuration's
  Position Offset row: "for the narrower widths, apply a shorter elision
  - leave the long names expanded otherwise (meaning, with the
  less-severe elision)". They said it of my first fix, which put the
  second coin on a line under the first. So as the window narrows, each
  name is cut with an ellipsis, as far as the room asks and no further,
  and a window with room shows the names as before. They said the same
  that day of a second row, the wallet strip's Pool line, where a long
  name reached the Pool Details button: "Still needs to be elided a bit
  more". That it holds for every row of names is still my own reading.
- **A headless Chrome has no scrollbar, so its 750 is wider than the
  user's.** Their window of 750 pixels lays the page out about 735 wide.
  Measured at 750 alone, the Pool line's name cleared the button by 14
  pixels; at 735 it was under it, which is what they saw. Look at 735 as
  well.
- Narrower than 750 (a phone) is not asked for. It should still not
  break badly ([[feedback_css_rules]]).

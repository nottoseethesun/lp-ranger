---
name: feedback-password-manager-reports
description: "The user reports that a password manager offers nothing at the Unlock Wallet dialog: theirs is an extension, never a browser's own; ask what it shows before testing anything; a menu that opens with an empty list is the extension's own matter, not the page's"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d38b19c4-1de3-44db-bbd0-6820f8466e39
  modified: 2027-01-01T03:23:23.033Z
---

# A report about a password manager

When the user says "password manager", they mean an extension they have
added to their browsers, never a browser's own. Which one, and in which
browsers, is in the machine-local note
`private/user_password_manager.md`. It names the software that holds the
wallet password, so it is in no tracked text.

**Why:** on 2026-12-31 they reported that "the password-manager
integration of the wallet password unlock" did not "trigger" in one of
their browsers. I took that for the browser's own password manager and
began a test of it with a throwaway profile. Their question stopped it:
how would I set up their password manager in the throwaway profile? A
throwaway profile has no such extension, and the extension works only
signed in to their vault, which is never mine to ask for or to read. The
cause was theirs to find from what I read in the extension's public
source: "I was on the wrong vault."

**How to apply:**

- Ask what the password manager shows before testing anything. Their
  answer settled it: its menu opened at the password box with an empty
  list.
- A menu that opens at the box means the page did its part. Which logins
  the menu lists comes from the extension alone, as read in its source:
  the tab's url, each login's saved address and a match rule, whose
  default each browser's copy of the extension keeps for itself. Nothing
  of the page's markup takes part.
- Never open, read or attach to a browser profile of theirs.
- Keep the extension's name, the browsers and anything of the vault out
  of tracked notes, commit text and pull request text
  (`private/README.md`: what is not absolutely safe to publish is kept
  machine-local).

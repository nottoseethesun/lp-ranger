---
name: feedback_browser_pages_go_to_web_claude
description: "A page that needs a real browser is handed at once to Claude in the user's web browser, which reaches the browser on the machine voltaire; a terminal session cannot"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-02T18:47:44.471Z
---

A Claude Code session in a terminal has no browser, and cannot reach
Claude Desktop on the user's other machine, `voltaire`. Claude in the
user's web browser (claude.ai) can: it uses the browser on `voltaire`.

How a page that needs JavaScript or a sign-in gets read from a terminal
session:

1. Write the reading task as plain text, complete in itself, and ask the
   user to paste it into Claude in their web browser.
2. Have the task end by saving its report to a Google Drive document
   with a given name.
3. Read that document from the terminal session through the Google Drive
   connector (`search_files` with `title = '<name>'`, then
   `read_file_content`). A new file can take some minutes to be found.

Worked this way on 2026-12-02 for DexTools's developer portal
(developer.dextools.io), whose pages are filled in by JavaScript: the
report is the Drive document "dextools-api-findings", with the api's
OpenAPI files beside it.

**Why:** the user, 2026-12-02, asked four times for the browser on
`voltaire` to be used ("You have a browser on `voltaire` - use it"), then:
"Claude in my web browser on this machine has no problem using the web
browser on `voltaire`." I had spent the turns looking for a way in from
the terminal session.

**How to apply:** what does not work, tried that day: typing
`/remote-control` in the terminal session (it lets other devices reach
that session, not the reverse); looking for `voltaire` in the list of
sessions; a plain web request for the page. Do not look for a browser
tool or for `voltaire` again: hand the page over at once, and say in one
line why.

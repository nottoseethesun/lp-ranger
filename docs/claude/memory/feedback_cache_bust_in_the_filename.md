---
name: cache-bust-in-the-filename
description: "The build's stamp goes in the file's own NAME, on disk as in the url, never in a query string, on every one of the app's own files but HTML, and HTML is never cached; no stamp goes into a tracked file; a change that does not show in the browser: check the last build first; don't narrate stamps"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-29T22:28:38.811Z
---

The build's stamp goes in the filename (`css/style.v<ms>.css`), on disk
as in the url, never in a query string. Only the `.html` files go
without one, and they are never cached: `Cache-Control: no-cache,
no-store, must-revalidate`, `Pragma: no-cache`, `Expires: 0`.

**Why:** the user, 2026-12-29: "I'm pretty sure that the stamp goes in
the filename so that any server-side caching cannot happen". The same
day, when the names on disk were still plain and the server took the
stamp off a request: "the `web.dev` guidance only asks for filename
stamping, and with filename stamping, it's so much easier for anyone to
notice and it's totally fool-proof across all server configurations. So
let's convert to that now." A cache in front of the server can be set to
ignore a query (Cloudflare's "Ignore Query String"), never a new name.
Chrome's Lighthouse docs ("embed a hash in your static asset filenames")
and Steve Souders ("avoid revving with a querystring") say the same. The
user wants HTML never cached, which takes `no-store`;
modern-web-guidance prefers `no-cache` alone for a page with no private
data.

**How to apply:** a source page or stylesheet names a file plainly, and
the build writes the stamped files into `src/client/web/dist/`
(gitignored), which the server sends exactly as named. A script asks for
one through `assetUrl`. Never add a kind of file that goes without the
stamp. The stamp never goes into a tracked file, so there is none to
commit or put back after a build: a stamp in `git diff` is a mistake.
(A build does write one tracked file, the User Manual's page, when the
shared help copy or a shipped figure changed. That belongs with its
change.)

Three things are not the app's own, by the user's word: files from
another host, token logos among them; the developer's API reference
(`npm run api-doc`); and the GitHub Pages site ("GitHub Pages and the
API Doc are not our apps so we leave them alone", 2026-12-29). Leave
them out of the work and out of the report.

## A change that does not show in the browser

Check what the browser runs before the code. Did a build run after the
change, and did it succeed? With `npm run build-and-start` up, its
terminal says. Does `dist/index.html` name that build's files? Was the
server started from this working tree, and restarted since?

**Why:** on 2026-07-23 a fix was right and its tests green, but the
browser was running an old bundle under the same url. The user reported
"still broken" three times, and I took each for a logic bug.

## Don't narrate it

Say nothing of stamps in a report, a pull request or a commit message,
unless the user asks about them or the change is about them.

**Why:** the user, 2026-09-10: "I never want to hear about these
timestamps again."

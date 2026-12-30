---
name: always-run-npm-run-build-after-bundle-affecting-changes
description: "After editing any file in src/client/web/ (a page, script, stylesheet, image or sound), always run `npm run build` so the user can just `npm start`"
metadata:
  node_type: memory
  type: feedback
  originSessionId: b6a0b30e-9cd6-4560-a6cd-597053c26378
  modified: 2026-12-29T22:28:36.993Z
---

After editing any source file under `src/client/web/`, whatever its kind (a page, a dashboard `*.js` module, a stylesheet, an image, an icon, a sound), always run `npm run build` before handing back to the user. The server sends only what the build wrote, `src/client/web/dist/`.

**Why:** `npm start` runs `node src/server.js` only; it does NOT build. If the build isn't fresh, the user reloads the page and sees stale code. User asked to never have to remember this step themselves.

**How to apply:** Whenever a commit touches `src/client/web/` sources, follow the edit with `npm run build` (it takes about a second). The same goes for a `src/lib/` file the dashboard bundles, such as `coin-value.js` or `shared-help-content.json`. Also run it after pulling / switching branches if the user is about to test. Skip only if the change is purely server-side. A server started by `npm run build-and-start` builds as a file is saved, so with one up the edit is already built; running it again does no harm ([[what-a-watch-builds]]).

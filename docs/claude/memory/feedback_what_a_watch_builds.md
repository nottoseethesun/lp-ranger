---
name: what-a-watch-builds
description: "`npm run build-and-start` always watches, so a tab reload shows any front-end edit; a watch builds the whole front end, the User Manual included, never the api doc, and restarts no server; every full build builds the api doc"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-29T22:28:33.655Z
---

`npm run build-and-start` builds LP Ranger in full, starts the server,
and watches for as long as it runs. `npm run build:watch` stays a
command of its own. A watch builds the front end again, all of it. It
does not build the api doc and does not restart the server. A full
build builds everything, the api doc included.

**Why:** the user, 2026-12-29: "Integrate the watching `build` command
so that beyond being a standalone command as it is now (`npm run
build:watch`), it remains so but is also integrated into `npm run
build-and-start`, so it's always run with `npm run build-and-start`",
so that "the developer can get all the front-end updates with only a
browser tab reload." Then: "a watch for the app should also do the
user-manual, since it's a front-end file; a watch does not do the
app-restart needed for backend changes and does not do the API doc. The
api-doc should be built on any full app-build."

**How to apply:**

- A new file the front end is made from goes under the watch. If it is
  made from other files, its script joins `GENERATORS` in
  `scripts/build.js`, and writes only a text that differs
  (`scripts/_write-if-changed.js`).
- A new thing only a full build makes joins `ONCE` there.
- The rule in one test each: `test/build.test.js` and
  `test/build-bundles.test.js`.
- While the user's `build-and-start` server is up, my own edits to the
  front end go live at their next reload, unfinished ones too. Say so
  before starting such work. Editing the server or the bot still needs
  a restart, which I flag ([[flag-operational-side-effects]]).
- Being built does not make the api doc one of the app's own files: it
  still takes no stamp ([[cache-bust-in-the-filename]]).
- `npm run dev` was not named, so it builds only as it starts and still
  needs `build:watch` beside it. The user was told.

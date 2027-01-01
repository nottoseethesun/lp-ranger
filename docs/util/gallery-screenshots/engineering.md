# The Gallery Tool — Engineering Reference

How the gallery tool is built: its files, the copy of LP Ranger it
makes, what keeps that copy from sending, how a picture is taken, and
its tests.

The gallery tool is this repo's command-line tool for the pictures of
the dashboard that the Screenshot Gallery and the README show. It takes
them from a copy of LP Ranger that runs on the developer's own settings
and can send nothing. Using it is covered in
[`user-manual.md`](user-manual.md), and every command in
[`commands.md`](commands.md).

## Contents

- [Where It Lives](#where-it-lives)
- [The Copy](#the-copy)
- [The Instance](#the-instance)
- [The Send Block](#the-send-block)
- [`start`, Step by Step](#start-step-by-step)
- [`shoot`, Step by Step](#shoot-step-by-step)
  - [In the Page](#in-the-page)
  - [The Chrome](#the-chrome)
  - [The Shot List](#the-shot-list)
- [The Tool's Folder and the Gate](#the-tools-folder-and-the-gate)
- [What a Test Replaces](#what-a-test-replaces)
- [Tests](#tests)

## Where It Lives

The tool is one of the `util/` tools, in a folder of its own,
`util/dev/gallery-screenshots/`, run as
`npm run create-gallery-screenshots` or
`node util/dev/gallery-screenshots`:

| File | What it holds |
| ---- | ------------- |
| `index.js` | The entry point: the commands, declared with `commander` as the other `util/` tools' are, and what every command works with (`_runOf`). |
| `tool.js` | The tool's command and its folder under `app-data/util/`. |
| `copy.js` | The copy: what goes into it, and the two changes made to the settings in it. |
| `instance.js` | The lxd instance the copy runs in, worked through `lxc`. |
| `send-block.js` | The send block: what keeps the copy's process from handing a transaction to the chain. |
| `copy-preload.js` | The file Node loads first in the copy's process. It puts the send block in place. An entry point of its own. |
| `run-copy.js` | `start` and `stop`. |
| `shoot.js` | `shoot`: from the copy's status to the written pictures. |
| `chrome.js` | The headless Chrome, worked over its DevTools protocol. |
| `page.js` | What the tool does in the dashboard's page. |
| `shots.js` | The shot list: its check, and which pictures go with which position. |
| `shot-list.json` | The pictures. |

It loads nothing of LP Ranger's own modules. Its tests are in
`util/test/`, with every other `util/` test.

## The Copy

`makeCopy` (`copy.js`) makes the copy in
`app-data/util/gallery-screenshots/copy/`, anew each time. It copies
`package.json`, `src/`, `app-config/` and `app-data/` from the checkout,
then the two tool files the copy's process loads (`copy-preload.js`,
`send-block.js`), and makes an empty `tmp/` and an empty
`node_modules/`.

`goesIntoCopy` leaves out the tools' own folders under
`app-data/util/`, and each safety copy of a file (a name holding
`.backup`), which the server makes again as it starts. The copy sits
inside `app-data/`, a folder that is itself copied, so the folders are
walked by the tool's own code and not by one call that copies a folder
whole.

`.env` is not among what is copied. The copy therefore holds no
`WALLET_PASSWORD` and no `PRIVATE_KEY`, and its wallet stays locked
until the developer unlocks it in the copy's dashboard.

`makeSettingsSafe` then rewrites two files in the copy:
`api-keys.json` without each entry whose name begins `telegram`, and
`bot-config.json` with `autoCompoundEnabled: false` for every position.
Neither is what keeps a transaction from being sent: that is
[the send block](#the-send-block). They keep the bot from trying, so
the copy's dashboard shows no failed move.

## The Instance

The copy's server runs in an lxd instance, `lp-ranger-gallery-copy`
(`instance.js`), so that its process sees no file of the machine but
those it is given. `devicesFor` gives it four devices:

| Device | What it is | Access |
| ------ | ---------- | ------ |
| `copy` | The copy's folder, at `/work/lp-ranger`, where the server runs. | Read and write |
| `modules` | The checkout's `node_modules`, over the copy's empty one. | Read only |
| `node` | The folder of the Node.js that runs the tool, at `/opt/node`. | Read only |
| `dashboard` | The copy's port on `127.0.0.1` of this machine, passed on to the same port inside. | — |

The instance needs no Node.js and no `npm install` of its own, and the
copy runs under the very Node.js and packages the checkout was built
with.

`serverArgs` gives the command that starts the server inside, as the
user who owns the copy's files:
`node --require ./util/dev/gallery-screenshots/copy-preload.js src/server.js`,
with `PORT`, `DRY_RUN=true` and a `HOME` of `/tmp` in its environment.

The tool works only the instance of that one name. `refusalToStart`
(`run-copy.js`) looks for it before anything is made: when it is there,
`start` ends having changed nothing, since making the copy anew would
take the folder from under a running server. It says which of two it
found:

- **A copy that is running**, with its address, when lxd lists the
  instance as running (`isRunning`) and the copy's dashboard answers.
  The port asked is read back from the instance's own `dashboard`
  device (`portOf`), since the running copy may have been given another
  port than this `start` was.
- **An instance that no copy answers in**, which a run left behind or a
  `start` in another terminal has not finished.

An instance that lxd does not list as running is asked nothing: a paused
one would take the request and never answer it.

One test runs an LP Ranger of its own the same way, by these functions, in
an instance it names itself: the
[optional test](../../claude/CLAUDE-TESTING.md#optional-tests) of the
settings and caches transfer.

## The Send Block

The copy holds the wallet and, once unlocked, its key, as the
developer's LP Ranger does. It exists only to be photographed, so
nothing it does may reach the chain.

A transaction reaches the chain in one way: an rpc request whose method
hands it to an endpoint, `eth_sendRawTransaction` for one the bot
signed. LP Ranger makes every rpc request through ethers, and ethers
makes every request through the one function it fetches with. ethers lets
a program put its own function there (`FetchRequest.registerGetUrl`).
`blockSends` (`send-block.js`) puts one that looks at each request's
body before it leaves: a body that holds `eth_send` is refused there,
and no byte of it is written to a socket. Every other request goes on
as before. A batch of several calls is one body, so a batch that holds
a send is refused whole. `blockSends` then locks the setting
(`FetchRequest.lockConfig`), so nothing loaded later can put another
function in its place.

The block is in place for one process. `copy-preload.js` runs
`blockSends` in the copy's process before the server's own entry point
loads, and logs one line, `SEND_BLOCK_LINE`. When the block cannot be
put in place, the error ends the process there, before the server has
loaded.

Three things stand between the copy and a transaction, each enough
alone for what it covers: dry-run mode, auto-compound off, and the
block. The block is the one that does not depend on what the bot
decides.

## `start`, Step by Step

`startCopy` (`run-copy.js`):

1. refuses when the dashboard is not built, no wallet is imported, or
   the instance is there already, saying then whether a copy is running
   in it (`refusalToStart`);
2. makes the copy;
3. makes the instance from the image, gives it its devices and starts
   it;
4. waits, for two minutes at most, until the instance has an address on
   lxd's network, which the copy needs to reach an rpc endpoint;
5. starts the server inside, its output going to
   `app-data/util/gallery-screenshots/copy-server.log`;
6. waits, for two minutes at most, until two things are true: that log
   holds `SEND_BLOCK_LINE`, and the copy's `/api/status` answers on its
   port. The log is read first, so the dashboard is not even asked
   while the line is missing;
7. says where the dashboard is, and stays running until a stop signal
   (Ctrl+C or `SIGTERM`) or until the server ends by itself.

Whatever happens from step 2 on, the instance and the copy are removed
before `start` ends (`removeAll`). A start that failed says why and
shows the last 25 lines of the copy's log.

`stop` is `removeAll` alone, for a run whose terminal was closed.

## `shoot`, Step by Step

`shoot` (`shoot.js`):

1. reads and checks the shot list;
2. asks the copy's `/api/status`, and waits until the wallet is
   unlocked and no managed position is still starting
   (`whatCopyLacks`);
3. finds each NFT id given among the copy's managed positions
   (`positionsAsked`), and groups the pictures by position
   (`shotsByPosition`);
4. starts the Chrome, with the text that saves Privacy Mode set to run
   in each page before the page's own scripts (`privacyBeforeLoad`);
5. loads the dashboard once at its root, in a window no picture is
   taken of, and waits for its list of the wallet's positions, so that
   this browser holds them before a position's own address is opened in
   it;
6. for each picture, opens a tab of the shot's window size at the
   position's address, accepts the Disclosure, waits until the page
   lacks nothing (`whatIsMissing`), scrolls, does the shot's steps,
   waits again, takes the picture, does the shot's `after`, and closes
   the tab;
7. writes each picture to `app-data/util/gallery-screenshots/shots/`.

A tab for each picture costs a page load each, and gives each picture
the plain dashboard, loaded at that window's size.

Every wait asks again each half second and names what is missing
(`_until`). A stop signal closes the Chrome, which fails the call under
way; the wait sees the signal after each ask, and the command says that
it was stopped.

### In the Page

The functions in `page.js` run in the dashboard's page, not in Node.
`inPage` turns one into the text Chrome is handed, with its arguments
as JSON. Chrome gets that function's own text and nothing else of the
file, so each uses only the page, the dashboard's names (`DASHBOARD`)
and its own arguments.

The tool reads the dashboard's own signs and never waits a set time:

| Sign | Read by |
| ---- | ------- |
| The Disclosure holds its words and is hidden again | `acceptDisclosure`, which clicks its accept button once it shows. A Disclosure that is hidden and still empty is the page before its script has run, and does not count. |
| The header counts at least one open position | `listsPositions` |
| The NFT id on screen is the position's | `whatIsMissing` |
| The page's mark for figures that have not arrived is gone | `whatIsMissing` |
| The Synced badge reads Synced | `whatIsMissing` |
| One coin's bars of the chart are drawn | `whatIsMissing` |
| The wallet address carries Privacy Mode's blur | `whatIsMissing` |
| The fonts are loaded, each image has come, no transition runs | `whatIsMissing` |

`scrollToElement` puts an element's top 20 pixels under the window's
top. `boxOf` gives a part's box with a margin of 4 pixels, and says
whether the window shows all of it; a part that it does not is refused,
since Chrome would draw the rest unscrolled. `middleOf` gives the point
a step clicks, and `isShown` whether an element a step waits for is
there, with its words when the step gives any. `scrollToEnd` takes an
element to the end of what it holds, at once, for the foot of a dialog
that is longer than its box; it says no for an element that shows all
it holds, so the step fails rather than give the dialog's top a second
time.

### The Chrome

`launchChrome` (`chrome.js`) starts Chrome headless on a profile folder
of the tool's own, `app-data/util/gallery-screenshots/chrome-profile/`,
made empty first. Chrome is told to pick its own port
(`--remote-debugging-port=0`) and writes it into that folder
(`DevToolsActivePort`); the tool connects there with Node's own
`WebSocket`. A Chrome that was started and then cannot be reached is
stopped before the error is thrown.

Four of the switches Chrome is started with (`CHROME_FLAGS`) keep it
from fetching what no picture uses: its own components
(`--disable-component-update`), its default apps
(`--disable-default-apps`), the data of its background services, the
safe browsing service among them (`--disable-background-networking`),
and the Optimization Guide's (`--disable-features=OptimizationHints`).
Each `shoot` starts on an empty profile folder, and there Chrome fetches
well over a hundred megabytes of them otherwise, at every start. What
the dashboard itself asks for is not held back.

`Connection` sends each call of the DevTools protocol with a number and
settles it when the answer with that number comes. `openPage` opens a
tab, sets the window's size (`Emulation.setDeviceMetricsOverride`, at a
device scale of 1, so a picture is as many pixels as the window is
wide), and gives back what a picture needs: go to an address, run an
expression in the page, click, take a picture, close.

A click is made with the mouse at a point (`Input.dispatchMouseEvent`:
moved, pressed, released), as a hand makes it, so a part that reads
where it was clicked, as the chart reads which bar, answers as it does
for a user.

### The Shot List

`readShotList` (`shots.js`) checks `shot-list.json` against a JSON
Schema with Ajv in strict mode, as LP Ranger's settings files are
checked: an unknown key, a missing one, a step that is not one click,
wait or scroll, or an `after` without `steps` is refused, and so is a
name given twice.

The positions are named at the command line and in no file, so the
list says only `main` or `chart-1` to `chart-5`.

A shot whose steps change a setting of the copy, as the picture of Bot
Configuration with No Override switched off does, says in `after` what
puts it back. `_stepsAndPicture` (`shoot.js`) does the `after` once a step
was done, whether or not the picture was then taken, so the copy is
left as it was found and any picture can be taken again.

## The Tool's Folder and the Gate

The tool's folder is under `app-data/`, which `npm run check` compares
before its tests and after them (its Folders kept row). Three things
follow:

- A running copy writes its log and its data there, and the Chrome of a
  `shoot` its profile, so the check can fail while either runs, naming
  those files as changed. The copy is stopped before the check.
- The copy holds `.js` files of its own. knip's unused-files check
  leaves `app-data/` out of the project's files (`knip.json`'s `project`
  list), so `npm run lint` passes while the copy is there.
- Chrome keeps its lock in the profile folder as links that lead to no
  file. The gate reads such a link as the link itself
  (`scripts/_folder-snapshot.js`), so the profile a `shoot` leaves does
  not stop the check.

## What a Test Replaces

`main(argv, seams)` (`index.js`) is the tool's one entry for a command,
and `_runOf` builds from `seams` what every command works with. A test
replaces the checkout's root, the shot list's file, how `lxc` and other
programs are run, how a request is sent, the `WebSocket` class, the
clock, where lines go, and how a stop signal is heard. So each command
is tested from `main` itself, with no lxd, no Chrome and no server.

## Tests

The tests run under `npm run check` with the rest of `util/test/`. None
starts lxd, Chrome or a server, and none reads the developer's settings
or positions: every checkout is a temp folder of the test's own, and
every position is made up.

| File | What it holds the tool to |
| ---- | ------------------------- |
| `util/test/dev-gallery-screenshots-send-block.test.js` | On the real ethers, against an endpoint of the test's own: with no block a transaction reaches the endpoint; with the block, no way of sending does, a batch that holds one included; every other request goes on. |
| `util/test/dev-gallery-screenshots-copy.test.js` | What goes into the copy and what stays out, `.env` among it; the two changes to the settings, with the developer's own files left as they were; the instance's devices, its port read back from them, whether lxd lists it as running, and the server's command. |
| `util/test/dev-gallery-screenshots-run-copy.test.js` | `start` from `main`: its order, its refusals, which change nothing; what it says of an instance that is there already, a copy that runs, with the copy's own address, or none that answers; no going on without the send block's line; the removal of the instance and the copy however it ends. `stop`. The command line's refusals, and that the command the tool names is the npm script that runs it. |
| `util/test/dev-gallery-screenshots-page.test.js` | Each page function, run from its own text in a stand-in page; and that the dashboard still holds every id, class and saved choice the tool reads. |
| `util/test/dev-gallery-screenshots-chrome.test.js` | The connection's numbered calls; Chrome's start, and its stop when the start fails; each call a tab makes. |
| `util/test/dev-gallery-screenshots-shots.test.js` | The shot list that ships: its check, that the dashboard holds what it names, and that the Screenshot Gallery shows every picture it takes. Each way a list is refused. |
| `util/test/dev-gallery-screenshots-shoot.test.js` | `shoot` from `main`, with a stand-in Chrome that runs the page functions from their own text: what it waits for, a tab for each picture, the scroll, the part, the steps and what puts them back, the written files, and each way it ends early. |

`util/test/_gallery-stand-in-page.js` and
`util/test/_gallery-stand-in-chrome.js` hold the stand-ins the suites
share.

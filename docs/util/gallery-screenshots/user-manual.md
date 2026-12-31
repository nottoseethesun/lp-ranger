# The Gallery Tool — User Manual

The Screenshot Gallery and the README show pictures of LP Ranger's
dashboard with real positions on screen. The gallery tool,
`npm run create-gallery-screenshots`, is this repo's command-line tool
for taking those pictures. It does two things:

- it runs a copy of LP Ranger on your own settings, apart from your own
  LP Ranger, that can send no transaction and no Telegram alert;
- it takes the pictures of that copy's dashboard with a headless Chrome
  of its own, Privacy Mode on, each at a set window size.

It is a developer's tool: nothing in LP Ranger needs it to run.

Every option of each command is in [`commands.md`](commands.md), and how
the tool is built is in [`engineering.md`](engineering.md).

## Contents

1. [Quick Start](#quick-start)
2. [What You Need](#what-you-need)
3. [The Copy](#the-copy)
   - [What It Holds](#what-it-holds)
   - [What It Cannot Do](#what-it-cannot-do)
   - [Unlocking Its Wallet](#unlocking-its-wallet)
   - [Stopping It](#stopping-it)
4. [Taking the Pictures](#taking-the-pictures)
   - [Naming the Positions](#naming-the-positions)
   - [What a Picture Waits For](#what-a-picture-waits-for)
   - [Privacy Mode in the Pictures](#privacy-mode-in-the-pictures)
   - [Taking a Picture Again](#taking-a-picture-again)
5. [The Shot List](#the-shot-list)
6. [Publishing the Pictures](#publishing-the-pictures)
7. [What the Tool Never Does](#what-the-tool-never-does)
8. [Troubleshooting](#troubleshooting)

## Quick Start

1. Open a terminal in LP Ranger's folder, and build the dashboard:

   ```sh
   npm run build
   ```

2. Start the copy. This terminal stays taken until you stop the copy:

   ```sh
   npm run create-gallery-screenshots -- start
   ```

3. Open the address it prints, `http://127.0.0.1:5565`, in your browser.
   Accept the Disclosure, choose Unlock Wallet, and type the wallet's
   password.
4. From a second terminal, take the pictures. Give the NFT id of the
   position the dashboard's pictures show, and of each position whose
   pool chart is shown:

   ```sh
   npm run create-gallery-screenshots -- shoot --main 12345 --charts 23456,34567
   ```

5. Look at each picture in `app-data/util/gallery-screenshots/shots/`,
   and copy the ones to publish into `docs/images/`
   (see [Publishing the Pictures](#publishing-the-pictures)).
6. Press Ctrl+C in the first terminal. The copy is removed.

## What You Need

- **lxd**, with its `lxc` command working for your own user, and an
  image to make an instance from. The tool asks for `ubuntu:26.04`,
  which lxd fetches the first time; `--image` names another.
- **Google Chrome** on this machine, started as `google-chrome`;
  `--chrome` names another program.
- **The dashboard built** (`npm run build`), since the copy holds the
  dashboard as built.
- **A wallet imported** into LP Ranger, with the positions to show under
  management.

Your own LP Ranger may be running or stopped.

## The Copy

### What It Holds

`start` makes the copy in the tool's own folder,
`app-data/util/gallery-screenshots/copy/`, from your checkout:

- LP Ranger itself: `package.json` and `src/`, the built dashboard
  included;
- `app-config/`: the shipped defaults and your own settings, the
  encrypted wallet among them;
- `app-data/`: what LP Ranger has kept of the chain and of your
  positions, so the copy shows your positions without a long first scan.

It leaves out `.env`, so a setting you made only there is not the
copy's, and the copy never unlocks its wallet by itself. It leaves out
the `util/` tools' own folders and each safety copy of a file.

Two changes are made to the settings in the copy, never to your own:
the Telegram keys are taken out, and auto-compound is switched off for
every position. So the Auto-compound switch reads off in every picture.

The copy runs in an lxd instance named `lp-ranger-gallery-copy`, under
the Node.js you ran the tool with. The instance is given the copy's
folder, your checkout's `node_modules` and that Node.js, the last two to
read only, and one port. No other file of this machine is given to it.

### What It Cannot Do

- **It cannot send a transaction.** Before the copy's server loads, the
  tool puts a block in its process that refuses every request that
  would hand a transaction to the chain, before the request leaves.
  `start` says where the dashboard is only once the copy's log shows
  that the block is in place. On top of that the copy runs in dry-run
  mode and with auto-compound off, so its bot does not try.
- **It cannot send a Telegram alert:** it has no Telegram keys.
- **It cannot change your LP Ranger:** your settings, your records and
  your caches are only read, once, as the copy is made.

It reads the chain and asks the price services as LP Ranger does, so
the figures in the pictures are current.

### Unlocking Its Wallet

The copy starts its managed positions only once its wallet is unlocked,
so the wallet has to be unlocked before the pictures. You do that
yourself, in your own browser, at the address `start` prints: accept the
Disclosure, choose Unlock Wallet, and type the wallet's password. The
password goes to the copy on this machine and nowhere else; the tool
never asks for it and never sees it.

The copy then starts its managed positions, which takes as long as it
does in your own LP Ranger. `shoot` may be started at once: it waits
for the unlock and for the positions.

### Stopping It

Ctrl+C in the terminal of `start` removes the lxd instance and the
copy, the copy's wallet file with it. The pictures and the copy's log
are kept.

When that terminal was closed instead, the instance and the copy are
left. Remove both with:

```sh
npm run create-gallery-screenshots -- stop
```

## Taking the Pictures

### Naming the Positions

The positions are yours, so no file of the tool names one. You name
them as you run `shoot`, by NFT id:

- `--main` is the one position that every picture of the dashboard
  shows: its top, its panels, Bot Configuration, the history tables, the
  dialogs, and the narrow-window pictures.
- `--charts` are up to five positions of which only the chart Your
  Position in the Entire Pool is shown. The first id is the shot list's
  `chart-1`, the second its `chart-2`, and so on.

Each has to be a position the copy manages. `shoot` names the ones it
does manage when an id is not among them.

### What a Picture Waits For

`shoot` uses a Chrome of its own, with an empty profile in the tool's
folder, so nothing of your browser is read or changed. It first loads
the copy's dashboard once and accepts the Disclosure there. Then each
picture gets a new tab of that picture's window size, opened at the
position's own address.

A picture is taken only when the page itself says the position is
whole: the position's NFT id is on screen, its figures are not marked
as still loading, the Synced badge reads Synced, the chart's bars are
drawn, Privacy Mode has blurred the wallet address, and the fonts,
images and transitions are done. `shoot` says what it is waiting for.
Each picture loads the dashboard anew, so it takes as long as the
dashboard takes to show a position whole, chart included.

### Privacy Mode in the Pictures

Privacy Mode is on in every picture, with both of its blurs: the wallet
address, and dollar amounts above the threshold. The threshold is the
one a first visit to the dashboard gets; `--privacy-threshold` sets
another.

Privacy Mode does not make a picture anonymous. A picture still shows
the coins of each pool, the positions' NFT ids, the short form of the
wallet address in the Activity Log, dollar amounts at or under the
threshold, percents, ticks and dates. **Look at each picture before you
publish it.**

### Taking a Picture Again

`--only` takes the pictures named and no other, each in place of the
file of its name:

```sh
npm run create-gallery-screenshots -- shoot --main 12345 --only general-1,responsive-3
```

## The Shot List

Which pictures there are is in one file,
`util/dev/gallery-screenshots/shot-list.json`. Each entry is one
picture:

| Key | Meaning |
| --- | ------- |
| `name` | The picture's name: its file is `dashboard-screenshot-<name>.png`. |
| `position` | Whose page it is of: `main`, or `chart-1` to `chart-5`. |
| `width`, `height` | The window's size, in CSS pixels. |
| `scrollTo` | Optional. A CSS selector: the page is scrolled so that element's top is just under the window's top. |
| `steps` | Optional. What is done before the picture, in order: `{"click": "<selector>"}` clicks the middle of an element with the mouse, `{"waitFor": "<selector>"}` waits until an element shows, with `"text"` until one holds those words, and `{"scrollToEnd": "<selector>"}` scrolls an element to the end of what it holds. |
| `part` | Optional. A CSS selector: the picture is that element alone, with a small margin. Without it the picture is the whole window. |
| `after` | Optional, with `steps`. What puts back a setting the steps changed, done after the picture and also when the picture fails. |

The dashboard has one layout at 1981 pixels and wider and another
below, so a shot's width decides which layout it shows. A part has to
be whole inside the window: give the shot a window tall enough.

A dialog's picture is a shot whose steps click what opens the dialog
and wait for it, and whose `part` is the dialog's box. What is clicked
has to be in the window, so a shot scrolls to it first when it is
further down the page. A dialog that is longer than its box gets a
second shot, with one more step that scrolls the box to its end; that
step fails for a box that shows all it holds. Each picture has a tab
of its own, so an open dialog needs nothing in `after`.

A picture the list names has to be one the Screenshot Gallery shows,
and every id, class and data attribute the list names has to be in the
dashboard; the tool's tests fail otherwise.

## Publishing the Pictures

1. Look at each picture in `app-data/util/gallery-screenshots/shots/`.
2. Copy the ones to publish into `docs/images/`, under the same names.
   The README shows `dashboard-screenshot-general-1.png` from there.
3. A new picture also needs its entry in the gallery's page,
   `src/client/web/screenshot-gallery.html`, as `images/<file name>`.
4. See the gallery as it will be published:

   ```sh
   npm run show-gallery
   ```

5. Stop the copy, with Ctrl+C in the terminal of `start`, before you
   run `npm run check`. The check compares `app-data/` before its tests
   and after them, and the running copy writes its log and its data
   there, so the check can fail while the copy runs, naming the copy's
   files as changed. `npm run lint` passes with the copy running.

## What the Tool Never Does

- It never sends a transaction, and neither does its copy.
- It never asks for, reads or stores the wallet's password.
- It never changes a file of your LP Ranger: it writes only in its own
  folder, `app-data/util/gallery-screenshots/`.
- It never opens your own LP Ranger's dashboard, and never reads your
  browser's profile.
- It never copies a picture into `docs/images/`: publishing is yours.

## Troubleshooting

- **``The dashboard is not built. Run `npm run build` first.``**: the
  copy holds the dashboard as built, and there is no build yet.
- **`No wallet is imported, so there are no positions to show.`**: import
  a wallet into LP Ranger first, and put the positions to show under
  management.
- **`A copy is running already, at http://127.0.0.1:5565`**: one copy
  runs at a time, and `start` found one that answers, so it started
  nothing. Use that copy: open the address in your browser, and take its
  pictures with `shoot`. To stop it, press Ctrl+C in the terminal of its
  `start`, or run `npm run create-gallery-screenshots -- stop`.
- **`An lxd instance named lp-ranger-gallery-copy is there already, and
  no copy answers`**: a closed terminal left the instance, or a `start`
  in another terminal is not done yet. Remove a left one with
  `npm run create-gallery-screenshots -- stop`.
- **`lxc could not be run`**: lxd is not installed, or its `lxc`
  command is not found.
- **`Gave up waiting for the instance's network.`**: the instance
  started and got no address on lxd's network within two minutes, so the
  copy could not reach an rpc endpoint. Check lxd's network.
- **`Gave up waiting for the copy's server.`** or **`The copy's server
  ended as it started.`**: the last lines of the copy's log follow the
  message, and say why.
- **`No copy answers at http://127.0.0.1:5565.`**: `shoot` found no
  copy. Start one first, in a terminal of its own.
- **`The copy manages no position with NFT #...`**: the id is not of a
  position under management. The message lists the ones that are.
- **`... could not be started`**: the Chrome named was not found. Name
  yours with `--chrome`.
- **`... is not whole in a window of ...`**: the part a shot names does
  not fit the shot's window. Give the shot a taller or wider window in
  the shot list.
- **`Gave up waiting for ...`** during `shoot`: the message names what
  the page still lacked when the time was over. `--wait-minutes` gives
  more time.
- **`The tests changed the install's folders`** from `npm run check`,
  naming files under `app-data/util/gallery-screenshots/`: the copy, or
  a `shoot`, ran during the check. Stop the copy and run the check
  again.

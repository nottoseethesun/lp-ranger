# The Api-Key Tool — User Manual

LP Ranger asks outside price services for the USD price of a coin. Three
of them take an api key, a secret text the service issues to an account:
DexTools, CoinGecko and Moralis. LP Ranger keeps each key encrypted on
disk, in one file, and opens it with the LP Ranger password, the one that
unlocks the wallet.

The api-key tool, `npm run api-keys`, is this repo's command-line tool
for those keys. It does two things:

- it keeps the keys: it lists them, saves a new one and replaces one,
  from a terminal;
- it lets a developer try a service's api with a saved key, without the
  developer, or a program working for them, ever holding the key.

Every option of each command is in [`commands.md`](commands.md), and how
the tool is built is in [`engineering.md`](engineering.md).

## Contents

1. [Quick Start](#quick-start)
2. [Keeping Keys](#keeping-keys)
   - [The List](#the-list)
   - [Saving a Key](#saving-a-key)
   - [The Password](#the-password)
   - [How Each Service Checks a Key](#how-each-service-checks-a-key)
   - [Which Keys LP Ranger Reads](#which-keys-lp-ranger-reads)
3. [Trying a Keyed Api](#trying-a-keyed-api)
   - [Starting the Forwarder](#starting-the-forwarder)
   - [Asking Through It](#asking-through-it)
   - [What the Forwarder Refuses](#what-the-forwarder-refuses)
   - [When the Forwarder Ends](#when-the-forwarder-ends)
4. [What the Tool Never Does](#what-the-tool-never-does)
5. [Troubleshooting](#troubleshooting)

## Quick Start

1. Open a terminal in LP Ranger's folder.
2. List the keys, and type each one the tool asks for:

   ```sh
   npm run api-keys
   ```

3. To try a service's api with a saved key, start the forwarder in a
   terminal of its own, and type the LP Ranger password when it asks:

   ```sh
   npm run api-keys -- serve
   ```

4. From any other terminal, send a request through it:

   ```sh
   npm run api-keys -- ask dextools /standard/v2/blockchain/pulse
   ```

## Keeping Keys

### The List

Run with no command, the tool lists the three services, each with its
key saved or not:

```text
Api keys of LP Ranger's price services, kept in <the key file>:
  DexTools   not saved
  CoinGecko  saved, a paid plan's key
  Moralis    saved
```

It never shows a key's characters. CoinGecko issues two types of key
that look alike, a Demo key (its free one) and a key of a paid plan, and
takes each at an api of its own, so the list says which type the saved
key is.

It then asks for each key not saved. When every key is saved, it prints
`Every key is saved. To replace one: npm run api-keys -- set <service>`
and asks nothing.

### Saving a Key

The tool asks for a key at a prompt that shows nothing of what is typed:

```text
DexTools api key (Enter alone skips it):
```

Enter alone skips that service and saves nothing for it. A key typed is
handled in three steps:

1. The tool asks for the password, once per run (see
   [The Password](#the-password)).
2. It asks the service whether it takes the key (see
   [How Each Service Checks a Key](#how-each-service-checks-a-key)).
3. Only when the service takes it, the tool saves the key, encrypted, in
   place of any key saved for that service, and says so:
   `The DexTools api key is saved, encrypted, in <the key file>.` For a
   CoinGecko key the line ends with its type, such as
   `, as a paid plan's key.`

A key the service refuses is not saved, and the tool goes on to the next
service. `npm run api-keys -- set <service>` asks for one service's key
alone, whether or not one is saved.

### The Password

Every key in the key file is saved with one password: the LP Ranger
password, the one the dashboard asks for to unlock the wallet. LP Ranger
opens the keys with it when the wallet is unlocked, so a key saved with
any other password is one LP Ranger cannot open.

- **When the file already holds a key**, the tool asks
  `Password for the api keys in <the key file>:` and checks that the
  password opens the keys there. A password that does not is refused,
  with the tries left; after the third, the run ends and saves nothing.
- **When the file holds no key yet**, there is nothing to check a
  password against. The tool says so, then asks for the password twice
  (`Password to encrypt the api keys with:`, `That password again:`),
  and refuses two that differ. Type the LP Ranger password with care.

The tool opens only api keys. It never opens the wallet, so it cannot
check a password against the wallet.

`npm run api-keys -- check-password` asks for a password and says
whether it opens every key in the file, LP Ranger's Telegram keys among
them, since they are saved with the same password.

### How Each Service Checks a Key

A new key is saved only once its service takes it. Each service is asked
once, with the key in a header, never in the address. The tool reads the
answer's http status, the three-digit number a web server answers a
request with:

| Service | What is asked | Taken | Refused |
| ------- | ------------- | ----- | ------- |
| CoinGecko | Its `ping` request, first at its public api as a Demo key, then at its Pro api as a paid plan's key | 200 at either; the key is saved with that type | 400 or 401 at both |
| DexTools | Its list of blockchains, at each of its plans' addresses in turn, 1.1 seconds apart | 200 at any plan | 403 at every plan |
| Moralis | Its api version | 200 | 401 |

Any other status, or no answer within 15 seconds, means the service
could not be asked. The key is then not saved, and the tool says to try
again later.

### Which Keys LP Ranger Reads

LP Ranger's price lookups read all three:

- **The DexTools key.** With it, LP Ranger asks DexTools first for a
  token's price now. The tool saves no plan beside the key, so
  LP Ranger finds the key's plan itself, by asking each plan's address
  about the key.
- **The CoinGecko key**, with the type the tool saved beside it. With
  it, LP Ranger asks CoinGecko's own api in place of GeckoTerminal, and
  asks CoinGecko for a listed coin's hourly price at a past moment.
- **The Moralis key.** With it, Moralis is asked for a token's price,
  now and at the block of a past transaction.

The dashboard saves all three as well (Settings → Price Services), and
finds a CoinGecko key's type itself.

LP Ranger opens them when the wallet is unlocked with its password: in
the dashboard, at the `--unlock-at-terminal` prompt, with
`WALLET_PASSWORD`, or as the headless bot starts with a password. A key
saved while LP Ranger runs is read at its next unlock or restart.

The bookkeeping report, a tool in `util/bookkeeping/` that writes a csv
of a wallet's rebalances and compounds, opens the CoinGecko and the
Moralis key too, at a password prompt of its own each time it runs
([its manual](../bookkeeping-for-coins-in-transactions/user-manual.md#api-keys)).

## Trying a Keyed Api

A developer changing how LP Ranger asks a price service needs to see
what the service answers to a real, keyed request: the shape of a good
answer, and the status and body of a refusal. The tool's forwarder gives
that without handing over the key.

### Starting the Forwarder

Run `npm run api-keys -- serve` in a terminal of its own. It asks for
the LP Ranger password, opens the saved keys of the three services with
it, and stays running. It writes how to reach it to the session file,
`app-data/util/dev/api-keys/session.json`: the port it listens on, a
number that tells its requests from other programs' on the same machine,
and an access word. It prints which keys it holds, that port, and when
it ends:

```text
Forwarding with the saved DexTools, CoinGecko api keys, on this machine only, port 41873. How to reach it is in <the session file>.
Ask through it from another terminal: npm run api-keys -- ask <target> <path>
It ends after 30 minutes with no request, or at Ctrl+C.
```

It asks no service about its key as it starts: a developer may be there
to see what a refused key is answered.

### Asking Through It

`npm run api-keys -- ask <target> <path>` sends one request through the
forwarder and prints the service's answer: its http status on the
terminal's error stream, its body on the output stream.

A target is one address a request can be sent on to:

| Target | The request goes to | With the key of |
| ------ | ------------------- | --------------- |
| `coingecko-paid` | `https://pro-api.coingecko.com/api/v3` | CoinGecko |
| `coingecko-demo` | `https://api.coingecko.com/api/v3` | CoinGecko |
| `dextools` | `https://public-api.dextools.io` | DexTools |
| `moralis` | `https://deep-index.moralis.io/api/v2.2` | Moralis |

The path is added to the target's address. DexTools's address has a
plan's name first, so a DexTools path starts with it:
`/standard/v2/token/pulse/<address>/price`.

CoinGecko has two targets so that a developer can ask either api with
the one saved key, and see what the wrong api answers.

### What the Forwarder Refuses

The forwarder sends on little, so that a key can do no harm through it:

- anything but a read (the http method `GET`), so nothing at a service
  can be changed;
- a target it does not know, or a path that climbs out of the target's
  address, so a key reaches no other address;
- a target whose key is not saved;
- a request without the access word. The forwarder makes this word as it
  starts and writes it, with its port, to the session file, which only
  the file's owner may read. `ask` reads it there. A web page open in a
  browser on the same machine can send a request to a local port, but
  cannot read that file.

It listens on the machine it runs on alone (the address `127.0.0.1`), so
no other machine can reach it.

### When the Forwarder Ends

The forwarder ends at Ctrl+C, or after 30 minutes with no request;
`--idle-minutes` sets another time, from 1 to 720 minutes. As it ends it
removes the session file. The keys were only ever in its memory, and go
with it.

## What the Tool Never Does

- It never prints a key or the password, and writes neither to disk in
  plain text.
- It never opens the wallet.
- It never takes the password from the environment. The key store it is
  built on can read one from the environment variable
  `API_KEYS_PASSWORD`; the tool does not let it, since in LP Ranger that
  password also unlocks the wallet, and an environment variable can be
  read by every program started from the same terminal.
- It hands no key to the program that asks through the forwarder.

## Troubleshooting

- **`That password does not open the api keys saved in <the key file>`**:
  the password typed is not the one the keys were saved with. Type the
  LP Ranger password.
- **`DexTools refused the api key, so it was not saved.`** (or CoinGecko,
  or Moralis): the service did not take the key. Copy it again from the
  service's own page.
- **`... did not answer the check of the api key (...), so it was not
  saved. Try again later.`**: the service gave no answer the tool could
  read as taken or refused. The reason is in the brackets.
- **`No forwarder is running: <the session file> is not there.`**: start
  one in another terminal with `npm run api-keys -- serve`.
- **`The forwarder of <the session file> did not answer (ECONNREFUSED):
  it has ended.`**: the forwarder that wrote the file was closed without
  removing it. Start it again.
- **`No price service's api key is saved in <the key file>.`**: `serve`
  has nothing to forward with. Save a key first, with `npm run api-keys`.
- **A message about the prompt closing before anything was typed**: the
  command was started with no terminal to type into. Run it in a
  terminal.

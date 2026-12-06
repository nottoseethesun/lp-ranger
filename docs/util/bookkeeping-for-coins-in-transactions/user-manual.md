# Bookkeeping for Coins in Transactions — User Manual

Bookkeeping in coins means recording each transaction behind a position
by the coins it moved and the gas it paid. LP Ranger ships with a set of
utilities to assist with this bookkeeping, so that you can get a
per-transaction csv file summarizing your activity on your LP
Ranger-managed liquidity positions. The set is comprised of two
command-line tools: one reads a single transaction, and one writes a csv
of a wallet's rebalances and compounds over a range of days, with each
amount's value in USD on its day.

How the tools work is in [`engineering.md`](engineering.md), and every
option of each is in [`commands.md`](commands.md).

## Contents

1. [Quick Start](#quick-start)
2. [Getting Started & How to Use](#getting-started--how-to-use)
3. [FAQ](#faq)
4. [Reading the CSV](#reading-the-csv)
5. [Which Transactions a Report Lists](#which-transactions-a-report-lists)
6. [Prices](#prices)
7. [Api Keys](#api-keys)
8. [Time Zones and the Last Whole Day](#time-zones-and-the-last-whole-day)
9. [Looking Up One Transaction](#looking-up-one-transaction)
10. [One Run at a Time](#one-run-at-a-time)
11. [Troubleshooting](#troubleshooting)
12. [Supported Liquidity Pool Managers](#supported-liquidity-pool-managers)
13. [Supported Blockchains](#supported-blockchains)

## Quick Start

1. Open a terminal in LP Ranger's folder.
2. Write a report of a wallet's rebalances and compounds over a range of
   days:

   ```sh
   node util/bookkeeping/coins-in-transactions-on-wallet --wallet <wallet address> \
        --start-date 2026-10-01 --end-date 2026-10-31 --time-zone America/Chicago
   ```

   If the report asks for a password, type LP Ranger's wallet password,
   or press Enter alone ([Api Keys](#api-keys)). The last line printed
   names the csv.
3. Or read one transaction:

   ```sh
   node util/bookkeeping/coins-in-transaction.js <transaction hash> --wallet <wallet address>
   ```

Each tool lists its options with `--help`, and
[`commands.md`](commands.md) has every option.
[Getting Started & How to Use](#getting-started--how-to-use) walks
through a first report.

## Getting Started & How to Use

1. First, read LP Ranger's User Manual and its README. The tools are
   part of LP Ranger: they run on the computer LP Ranger runs on, from
   its folder, and they use its settings and what it has recorded.
2. Make sure LP Ranger has recorded the rebalances and compounds you
   want reported. A report lists those LP Ranger recorded for the
   wallet. LP Ranger records a position's compounds only while it
   manages the position, so a position it has only shown you has no
   compounds in a report. A rebalance or compound made outside LP
   Ranger, on the 9mm website or by another tool, may not be recorded
   yet. LP Ranger records such a rebalance the next time it scans that
   pool, and such a compound only on a reload. To make sure of both,
   use Reload Current Position on the position first (LP Ranger's User
   Manual, "Rebalancing or Compounding Outside LP Ranger"). Reload
   Current Position works only on a position LP Ranger manages, once it
   has finished syncing.
3. Decide whether to save an api key. The report needs none. A
   CoinGecko or a Moralis key, saved in LP Ranger, makes a first report
   quicker and reaches days more than 180 days back for more coins.
   [Api Keys](#api-keys) says what each adds and how to save one.
4. Open a terminal in LP Ranger's folder.
5. Run the report, with your wallet's address, the first and last days
   you want, and your time zone:

   ```sh
   node util/bookkeeping/coins-in-transactions-on-wallet --wallet <wallet address> \
        --start-date 2026-10-01 --end-date 2026-10-31 --time-zone America/Chicago
   ```

6. With a CoinGecko or a Moralis key saved, the report asks for a
   password. Type LP Ranger's wallet password and press Enter. Nothing
   shows as you type; that is on purpose. To run with no key, press
   Enter alone. With neither key saved, the report asks nothing.
7. Wait. The report prints a line as it starts, and one for each
   rebalance or compound as it finishes it. A day with eight rebalances
   and compounds takes about 40 seconds to read from the chain. Prices
   that CoinGecko gives with no key take longer the first time: priced
   by CoinGecko alone, that day took about seven minutes more. A later
   run of the same days is quicker, since the report keeps the prices
   it fetched.
8. Open the csv. The report's last line names it, in
   `app-data/util/bookkeeping/`. Any spreadsheet program opens it.

A few things to know before you start:

- The report never sends a transaction and never spends gas. It reads
  the blockchain, asks for prices, and writes one file.
- It is safe to run while LP Ranger runs.
- It ends at the last whole day, which can be a day earlier than the
  end date you asked for
  ([Time Zones and the Last Whole Day](#time-zones-and-the-last-whole-day)).
- One report runs at a time ([One Run at a Time](#one-run-at-a-time)).

## FAQ

**Q: Does the report send any transactions, or spend gas?**

A: No. It reads the blockchain, asks the price services for prices, and
writes a csv file. It has no way to send a transaction.

**Q: Can I run it while LP Ranger is running?**

A: Yes. It asks the blockchain no faster than LP Ranger does, and it
writes nothing of LP Ranger's.

**Q: Does the report need my wallet's private key?**

A: No. It never opens your wallet. With an api key saved, it asks for
the wallet's password, only because LP Ranger encrypts its api keys
with that password. The password opens the keys and nothing else.

**Q: Does the report need an api key?**

A: No. With none saved it prices with two free services: CoinGecko,
which with no key answers only for the last 180 days, and DefiLlama,
which reaches further back, but not for every coin. A key adds to
that. With a CoinGecko key, CoinGecko takes more requests a minute, so
a first report is quicker, and it prices a coin it lists on days older
than 180 days. With a Moralis key, Moralis is asked too, and it prices
a coin at the very block of the transaction. The report asks the
services in the order LP Ranger asks them, CoinGecko first as shipped
([Prices](#prices)).

**Q: Will an api key cost me anything?**

A: Not CoinGecko's Demo key, nor a key of Moralis's free tier. As
LP Ranger's User Manual advises, open the service's account settings
and turn off overage or pay-as-you-go wherever it is offered, whatever
plan you are on, so you are never charged for going past it.

**Q: Why does my report end a day earlier than I asked?**

A: A day's prices are final only once that day has ended, in your time
zone and in UTC. The report stops at the last day for which that is
true, and says so when it starts.
[Time Zones and the Last Whole Day](#time-zones-and-the-last-whole-day)
has the rule and examples.

**Q: Why is a rebalance missing from my report?**

A: Most often, it was made outside LP Ranger and LP Ranger has not
recorded it yet. LP Ranger records such a rebalance the next time it
scans that pool, as it does when it starts. To make sure, use Reload
Current Position on the position, which works once LP Ranger manages it
and has finished syncing it, then run the report again. A rebalance also belongs to the day its last
transaction, the mint, falls on, so one that finished just after
midnight is in the next day's report.
[Which Transactions a Report Lists](#which-transactions-a-report-lists)
has the details.

**Q: Why does my report list a transaction from the day before my
range?**

A: It belongs to a rebalance or compound that began that day and
finished inside your range. The report lists every transaction of a
rebalance or compound, each with its own date, in the report its last
transaction falls in. So reports of back-to-back ranges never share a
transaction, and never skip one.

**Q: Why are there rows for approvals, cancels and reverted
transactions?**

A: Each paid gas, so each belongs in your books. An approval lets a
contract move one coin; a cancel replaced a stuck transaction; a
reverted try failed, moved nothing, and still paid its gas.

**Q: Why is a coin's price the same on every row of a day?**

A: The report keeps one price per coin per UTC day: the first one it
fetched, which every later transaction that day takes. See
[Prices](#prices).

**Q: Can I run two reports at once?**

A: No. One report runs at a time, and a second one stops at once,
saying which run holds the lock. Running two would save little anyway:
a price service limits requests by IP address or by key, not by run.

**Q: Where are my reports kept? Will `npm run clean` delete them?**

A: In `app-data/util/bookkeeping/`, with the prices fetched in its
`scan-cache/` folder. `npm run clean` leaves that folder alone. A report
run again with the same wallet, days and time zone replaces the file.

**Q: Does the report send my data anywhere?**

A: Only what it needs to ask. Your blockchain endpoint is asked for your
wallet's transactions, blocks and events. The price services are asked
for coins' prices on given days: CoinGecko and DefiLlama, and Moralis
when its key is saved. A service whose key the run uses receives that
key.
Nothing else leaves your computer.

**Q: How do I record transactions the report does not list?**

A: [Step by Step](engineering.md#step-by-step), in the engineering
reference, gives the procedure for each kind, and
[Looking Up One Transaction](#looking-up-one-transaction) reads any one
transaction for you.

**Q: What if I can't find the answer here?**

A: Each tool's `--help` gives its whole reference. You may also search
(control-F, or command-F on a Mac) [`commands.md`](commands.md), the
[engineering reference](engineering.md), LP Ranger's User Manual and
README, or the code itself.

## Reading the CSV

The csv has one row per transaction, in the order your wallet sent
them. Amounts are in coins, exact to the last digit the chain records.
Each amount column is followed by its value in USD, in a column of the
same name ending `_usd`. An empty cell means nothing moved, and a coin a
row moves none of has no price on that row.

| Column | What it holds |
| --- | --- |
| `date`, `date_utc` | When the transaction's block was made, in your time zone and in UTC |
| `block`, `transaction` | The block, and the transaction's hash, which a block explorer finds |
| `move` | `rebalance`, `compound`, or `deposit`: coins you added to a position yourself |
| `nfts` | A rebalance's old and new NFT, or the NFT of a compound or deposit |
| `kind` | What the transaction did: `drain`, `swap`, `approval`, `mint`, `collect`, `deposit`, `cancel` or `reverted`, or for a transaction you sent yourself, another kind |
| `status` | `succeeded` or `reverted` |
| `token0`, `token0_address`, `token1`, `token1_address` | The pool's two coins: each one's symbol and address |
| `token0_usd_price`, `token1_usd_price` | Each of the pool's coins' price in USD on the transaction's day |
| `token0_out`, `token0_in`, `token1_out`, `token1_in` | The coins that left and entered your wallet |
| `token0_principal`, `token1_principal` | For a drain, the part of what came in that was the position's own coins |
| `token0_fees`, `token1_fees` | For a drain, the rest of what came in: the fees the position earned. For a collect, all of what came in |
| `gas_paid_PLS` | The gas paid, in the chain's own coin, whose name the column carries |
| `PLS_usd_price`, `gas_paid_usd` | That coin's price in USD on the transaction's day, and the gas paid in USD |
| `value_sent_PLS`, `value_sent_usd` | PLS sent along with the transaction, and its value in USD. LP Ranger's own transactions never send any |
| `other_coins` | Your wallet's transfers of coins outside the pool, which LP Ranger's own transactions never make: each amount in whole coins, with its symbol, address and value in USD |

Some ways to use it:

- **Gas.** Add up `gas_paid_usd` for what the range's moves cost in gas,
  or `gas_paid_PLS` for the same in PLS.
- **Fees earned.** Add up `token0_fees` and `token1_fees`, or their
  `_usd` columns. A drain's fees are those its position earned since its
  last collect; a compound's collect holds the fees before that.
- **Coins in and out.** The `_out` and `_in` columns give each coin's
  movement in and out of your wallet. A swap shows one coin out and the
  other in.
- **One move.** The rows of a rebalance or compound share their `move`
  and `nfts`, from the first transaction, a drain or a collect, to the
  last, a mint or a deposit.

## Which Transactions a Report Lists

A report starts from what LP Ranger has recorded about your wallet on
that computer: the rebalances it recorded, and the compounds in each
position's records. LP Ranger records a position's compounds only while
it manages the position, so a position it has only shown you has no
compounds in a report. A rebalance or compound made outside LP Ranger
is in the report once LP Ranger has recorded it. To make sure, use
Reload Current Position on the position, which works once LP Ranger
manages it and has finished syncing it.

For each rebalance or compound, the report lists every transaction your
wallet sent from its first to its last: approvals, swaps, cancels and
reverted tries included, since each paid gas. A transaction that belongs
to another position, sitting in the same blocks, is left out of this
one and listed with its own.

Each rebalance or compound belongs to the day its last transaction falls
on: the mint, or the deposit. Its earlier transactions come with it,
each with its own date. So a rebalance that began late on the day
before your range lists its first transactions too, and reports of
back-to-back ranges never share a transaction or skip one.

A deposit with no collect before it is coins you added to a position
yourself, and the report names it a deposit. A compound that collected
fees and then failed before its deposit is in no report; LP Ranger
still counts its gas.

## Prices

Prices come from three price services, CoinGecko, DefiLlama and
Moralis, through LP Ranger's own price library. Moralis is asked only
when its api key is saved ([Api Keys](#api-keys)). The library asks
them in the order LP Ranger asks them, which you set in LP Ranger's
dashboard, under Settings → Price Services
([`currentAndHistoricalPriceServiceOrder`](../../configuration.md#logs-and-price-services));
as shipped, CoinGecko, then DefiLlama, then Moralis. It asks each for
the price at the minute of the transaction before it takes a coarser
one from any:

1. CoinGecko gives the coin's price at the transaction's time, to the
   minute, where the coin's pool had traded earlier that UTC day.
2. DefiLlama gives a price it recorded within a minute of the
   transaction's time. It records a coin's price every few minutes to
   every few hours, so it seldom has one that close.
3. Moralis gives the coin's price at the transaction's block.
4. Where none has that, CoinGecko gives that hour's closing price. With
   a CoinGecko key, it also gives its own hourly price of a coin it
   lists, when that is within half an hour of the transaction's time.
   DefiLlama gives a price it recorded within six hours of that time.
5. Last, CoinGecko gives that day's closing price.

The minute, the half hour and the six hours are as shipped. Three
settings of `price-services.json` set them: `defiLlama.atTheMinuteSec`,
`coinGecko.listedPriceWithinSec` and `defiLlama.estimateWithinSec`
([Logs and price services](../../configuration.md#logs-and-price-services)).

PLS is priced through WPLS, its wrapped form, so the gas and any PLS
sent take WPLS's price.

Each coin has one price per UTC day: the first one fetched, which every
later transaction that day takes. Moralis could give each transaction
the price at its own block. The report keeps prices by day instead, as
LP Ranger does, so a day's transactions cost one request per coin.

With no key, CoinGecko is asked through its free service, GeckoTerminal,
which has two limits. It reaches back only 180 days, so an older day's
prices must come from DefiLlama, for the coins it covers, or from a
service whose key is saved. It also answers only a few requests a
minute. When it refuses a request for asking too often, the report
waits and asks again, as shipped up to three times, after 10, 30 and 60
seconds (`backoff.retryDelaysMs` in `price-services.json`); this is why
prices CoinGecko gives take minutes the first time. A request still
refused after that gets no answer, and a coin left with no price stops
the run.

Each price is kept as it arrives. A later run asks only for the coins
and days not yet kept, even after a run that stopped. These prices are
the report's own: LP Ranger keeps its own prices apart, and the report
never changes them.

## Api Keys

An api key is a secret a price service gives you, which identifies you
to it. The report needs none. Two keys add to what it can price, and
each is LP Ranger's own, kept in one place: a key you saved in LP Ranger
serves the report. LP Ranger keeps each key encrypted with your
wallet's password, in a file that never leaves your computer.

| Key | What the report gains |
| --- | --- |
| CoinGecko | CoinGecko takes more requests a minute, so a first report is quicker. For a coin it lists, it also gives an hourly price on days older than 180 days: a year back with its free Demo key, two years on its Basic plan |
| Moralis | Moralis is asked, which it is not without a key. It prices a coin at the block of the transaction, as far back as the blockchain goes |

The report has no use for a DexTools key: DexTools gives a coin's price
now, and none on a past day. The password you type opens every key
saved, a DexTools key among them, and the report sends that key
nowhere.

**To save a key**, use LP Ranger's dashboard (the gear icon at top
right → Price Services) or, in a terminal, `npm run api-keys`
([its manual](../api-keys/user-manual.md)). The report saves no key.

**With neither key saved**, the report asks nothing, and says:

```text
No CoinGecko or Moralis api key is saved, so the report prices with the price services that need none: CoinGecko, through GeckoTerminal, which reaches back 180 days, and DefiLlama, for the coins it covers. To price an older day of a coin DefiLlama does not cover, save a key with `npm run api-keys`, or the dashboard's Settings → Price Services.
```

**With a key saved**, each run asks:

```text
LP Ranger's wallet password, to open the saved CoinGecko and Moralis api keys (Enter alone runs with no key):
```

The prompt names the keys that are saved. Type LP Ranger's wallet
password. Nothing shows as you type. The report never opens your
wallet; the password only opens the keys. To run with no key, press
Enter alone, with nothing typed: the report says so, and prices as it
does with no key saved.

The report then asks each service about its key, once, before it prices
anything. It prints a line for anything but a key the service takes,
and goes on:

- A key its service refuses is left out of the run. Save a new one to
  use that service's key again.
- A key that is out of calls for now stays. Its service refuses it
  until it has calls again, and the other services answer meanwhile.
- A service that does not answer the check is asked again as the
  report prices.

The report uses a CoinGecko or a Moralis key it opens, whatever the
key's **Use … Key** switch in the dashboard says. The switch is a
setting of LP Ranger itself, and the report reads none of those.

**A password that opens none of the saved keys** stops the run. Run it
again with LP Ranger's wallet password, or press Enter alone to run
with no key.

**After clearing the wallet** and importing it again under a new
password, a key saved before is still encrypted with the old one, as
LP Ranger's Clear Wallet dialog warns. The new password does not open
it. When it opens another key, the report says which key stayed closed
and goes on with what it opened. Save the key again in LP Ranger, which
encrypts it with the new password.

## Time Zones and the Last Whole Day

`--time-zone` takes a full time zone name, such as `America/Chicago`,
`Europe/London` or `Asia/Tokyo`, or `UTC`, in any letter case. It
refuses three-letter designations such as `CDT`, because one can name
several clocks: `CST` is US Central, China and Cuba Standard Time. It
refuses the old name `EST` too. `--list-valid-timezones` prints every
name it takes, one per line, and each refusal points to it. Leave the
option out, and the report stops and names your computer's own time
zone, to use if it is the one you want.

The dates are whole days in your time zone, daylight saving included,
and the end date is included. The csv gives each transaction's time
both in your time zone and in UTC.

The report ends at the **last whole day**. A day is whole once it has
ended, and so has the UTC day of its last hour, because CoinGecko's
closing price for a UTC day, the last price it falls back to, is known
only once that day ends:

- In UTC, yesterday is whole.
- West of Greenwich, a day's last hours fall on the next UTC day. So a
  day in `America/Chicago` is whole at 7 pm the next day, or 6 pm in
  winter.
- East of Greenwich, a day in `Asia/Tokyo` is whole at 9 am the next
  day.

A range that reaches past the last whole day is cut there, and the
report says so before it starts:

```text
The report ends at 2026-10-19, the last whole day. 2026-10-20 becomes whole at 2026-10-21 19:00:00 America/Chicago, once the UTC day of its last hour has ended.
```

The csv is then named for the days it covers. A range with no whole day
writes nothing, and says when its first day becomes whole.

## Looking Up One Transaction

`coins-in-transaction.js` reads one transaction and prints what it moved
for your wallet. Use it to check a row of the report, or to record a
transaction the report does not list:

```sh
node util/bookkeeping/coins-in-transaction.js <transaction hash> --wallet <wallet address>
```

It prints a json object naming the transaction's `kind` (a drain, a
swap, a mint, and so on), the position's events, a drain's `fees`, the
coins that left and entered your wallet (`transfers`), any `approvals`,
and the gas paid (`gasPaid`). Its amounts are raw, as the blockchain
records them: divide each by 10 to the power of its coin's decimals, 18
for PLS and most coins. To keep the result, send it to a file:

```sh
node util/bookkeeping/coins-in-transaction.js <transaction hash> --wallet <wallet address> > transaction.json
```

It needs no key and no password, and asks the blockchain for one
receipt. `--help` names every field.

## One Run at a Time

One report runs at a time. A report takes a lock as it starts and
releases it as it ends, whether it wrote its csv or stopped, Ctrl+C
included. A report started meanwhile stops at once:

```text
Another run of the report holds the cache of prices: process 1234, since 2026-10-21T14:02:11.000Z. Run this one once it ends. If `ps -p 1234` lists no such process, that run stopped before it could release the lock: delete the lock with `rm '…/app-data/util/bookkeeping/scan-cache/price-caches.lock'`, then run again.
```

Wait for the other report to end, and run yours again. Only a report
killed outright, by `kill -9` or the computer going down, leaves its lock
behind. Then do as the message says: check that the process it names is
gone, and run the `rm` it gives.

## Troubleshooting

When a report stops, it writes no csv and says what happened and what to
try. Each message, as it begins, is below with what to do.

`Another run of the report holds the cache of prices…` — Another report
is running. See [One Run at a Time](#one-run-at-a-time).

`That password did not open the saved … api key…, which LP Ranger keeps in …`
— The password opened none of the saved keys, and the report stopped.
Run again and type LP Ranger's wallet password, or press Enter alone at
the prompt to run with no key. If that is the password you typed, the
keys were saved before you imported your wallet again under a new
password: save each again in LP Ranger.

`Nothing was typed: the prompt closed first.` — The report could not
ask you anything: Ctrl+D was pressed, or it ran with no terminal to type
into, as when a script or a service starts it. Run it again in a
terminal window, and type the password when it asks.

`No price oracle gave a USD price for …` — No price service gave a
price for that coin on that day, and the report writes no csv without
every price. With no key, CoinGecko reaches back only 180 days, and
DefiLlama does not cover every coin, so for an older day the price may
have to come from a service whose key is saved: CoinGecko, for a coin
it lists, or Moralis ([Api Keys](#api-keys)). With a key saved, check
that the report opened it and that its service takes it: the report
says at its start when it does not. CoinGecko may also have kept
refusing the report for asking too often: try again later.

These lines stop nothing. The report prints each and goes on:

`That password did not open the saved … api key…, so the report goes on with what it opened.`
— The password opened another key and not this one, which was saved
before you imported your wallet again under a new password. Save it
again in LP Ranger.

`… refused its api key saved in …` — The service no longer takes your
key, and the report prices without it. Save a new one in LP Ranger (the
gear icon → Price Services), or with `npm run api-keys`.

`… takes its api key, but the key is out of calls for now…` — Your plan
with that service has no calls left for now. The other services answer
until it has.

`… did not answer the check of its api key…` — The service could not be
reached as the report started. The report asks it again as it prices.

`… is not asked on this blockchain, so its api key is not used.` —
LP Ranger's settings give that service no name for the blockchain the
report reads, so the service is not asked about it.

`https://… failed: …` — Your blockchain endpoint failed, or had no
record of a transaction it should hold. Run again with `--rpc-endpoint`
and another endpoint's address
([`commands.md`](commands.md#the-blockchain-the-endpoint-and-the-position-manager)).

`No day of the range is whole yet, so no csv was written…` — Every day
you asked for is still too recent. Run again after the time it names.

`error: required option '--time-zone <zone>' not specified…` — Add
`--time-zone`, with the time zone it suggests if that is yours.

**A rebalance or compound is missing.** LP Ranger has not recorded it.
Make sure LP Ranger manages the position (Manage starts its automatic
rebalancing), wait for it to finish syncing, use Reload Current
Position, wait for that to finish, and run the report again.

**The report is slow.** Prices that CoinGecko gives with no key come
slowly the first time, because its free service answers only a few
requests a minute, and as shipped CoinGecko is asked first. A CoinGecko
key makes them quicker, since CoinGecko then takes more requests a
minute. So does a working Moralis key with calls left, once Moralis is
asked first ([Prices](#prices)). A later run of the same days takes its
prices from what it kept.

## Supported Liquidity Pool Managers

9mm V3: concentrated liquidity, a Uniswap V3 fork, on PulseChain. The
tools read V3 NFT positions created through the 9mm Pro Liquidity
Manager, the positions LP Ranger manages.

## Supported Blockchains

PulseChain: an EVM-compatible Layer 1 blockchain (chain id 369). The
tools read the blockchain LP Ranger is set to, and `--blockchain`
chooses another that LP Ranger's settings name.

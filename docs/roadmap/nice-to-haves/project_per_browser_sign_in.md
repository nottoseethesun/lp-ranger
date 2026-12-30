# Make Sign-In Per Browser

> **Status:** Nice-to-have — not a bug. The app works correctly without
> this, and funds are never at risk: the dashboard answers this machine
> only, and the wallet's key never leaves the server.

## What happens now

The sign-in is the wallet's unlock, and the unlock is the server's, not
a browser's. The password is given once: in one browser's Unlock Wallet
dialog (`src/server/server-unlock.js`), at the terminal prompt, or from
`WALLET_PASSWORD`. The server then holds the key, and every browser
that reaches the dashboard works it with no password of its own: a page
learns that the server holds the key from the status answer's
`walletUnlocked` (`src/server/handle-api-status.js`), and stops asking.

So a second browser, or a second profile, is in as soon as the first
unlocks, and closing a browser signs no one out.

## Shape of the fix

Each browser signs in for itself. The unlock stays what it is, what lets
the server sign, so the bot runs as now with no browser signed in.

- A sign-in gives that browser a session: a random token in a cookie
  the page cannot read (`HttpOnly`, `SameSite=Strict`), of which the
  server keeps only a hash. The cookie has no expiry, so the browser
  drops it as it closes.
- Every route but the page's files, the status and the sign-in asks for
  the session, beside the origin check and the CSRF token a change
  already carries (`src/server/server-csrf.js`).
- Sign Out ends that browser's session alone. A server restart ends
  them all.

supe-ons signs in this way, and its code is the model, as its CSRF
guard was ported from here: `lib/auth/sessions.ts`,
`lib/auth/session-cookie.ts` and `lib/http/session-routes.ts`.

To decide then: whether a browser signs in with the wallet's password,
or with a password of the sign-in's own.

Likely touch points: the unlock route (`src/server/server-unlock.js`),
the routes and their guards (`src/server/server-routes.js`,
`src/server/server-csrf.js`), the status answer
(`src/server/handle-api-status.js`), and the dashboard's unlock dialog
(`src/client/web/js/dashboard-wallet.js`).

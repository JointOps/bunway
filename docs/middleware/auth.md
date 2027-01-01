---
title: Authentication Overview
description: Choosing between bunWay's built-in authentication middleware — jwt(), passport adapters, and tokenVault() — and how they compose.
---

# Authentication

bunWay ships three building blocks for authentication, each solving a different part of the problem. They're independent — pick the one(s) your app needs — but they're also designed to compose.

| Middleware | Use it when... |
|---|---|
| [JWT](./jwt) | You want stateless Bearer-token auth for an API — verify tokens issued by your own server or a third-party identity provider (Auth0, Cognito, etc.) via JWKS. |
| [Passport](./passport) | You want the real `passport` npm package's strategy ecosystem (local login, OAuth providers, etc.) and/or session-based login. |
| [Token Vault](./token-vault) | You're issuing your own access/refresh token pairs and want rotation with reuse detection (long-lived logins). |

## How they compose

**JWT + Token Vault** — the most common pairing for a stateless API: `tokenVault()` issues access tokens that are themselves verified by [`jwt()`](./jwt) on protected routes, plus a rotating refresh token to get new access tokens without re-authenticating.

Implement `verifyCredentials` in your application. Validate the input and return the authenticated user or `null`. Never accept the user ID or role from the login body.

```ts
import { bunway, jwt, tokenVault } from "bunway";

const envAccessSecret = process.env.ACCESS_SECRET;
if (!envAccessSecret) throw new Error("Set ACCESS_SECRET");
const envRefreshSecret = process.env.REFRESH_SECRET;
if (!envRefreshSecret) throw new Error("Set REFRESH_SECRET");

const app = bunway();
app.use(bunway.json());
const vault = tokenVault({
  accessSecret: envAccessSecret,
  refreshSecret: envRefreshSecret,
  accessExpiresIn: 900,
  refreshExpiresIn: 604800,
});

app.post("/auth/login", async (req, res) => {
  const user = await verifyCredentials(req.body);
  if (!user) return res.status(401).end();
  res.json(await vault.issue({ sub: String(user.id) }));
});

app.use("/api", jwt({ secret: envAccessSecret }));
```

**Passport + JWT/CSRF** — Passport handles the login strategy (e.g. `passport-local`), then `jwt()` can authenticate API requests. [CSRF protection](./csrf) checks request tokens and cannot establish identity. Use Passport and JWT on different routes: both set `req.user` and `req.auth`.

**Passport with sessions** — for traditional server-rendered login flows, pair Passport with [`session()`](./session): `session()` → `passportInitialize()` → `passportSession()`, in that order, so `req.user` is restored from the session on every request. `session()` must come first because both `passportSession()` and `req.login()` read and write `req.session`. See the [setup order](./passport#setup-order) note on the Passport page.

## Related

- [JWT](./jwt) — `jwt()`, `jwtSign()`, `jwtDecode()`
- [Passport](./passport) — `passportInitialize()`, `passportSession()`, `passportAuthenticate()`
- [Token Vault](./token-vault) — `tokenVault()`, `VaultMemoryStore`
- [Session](./session) — required for session-based Passport flows
- [CSRF Protection](./csrf) — pair with any of the above for state-changing routes

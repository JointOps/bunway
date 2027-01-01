---
title: Token Vault
description: Access/refresh token issuance with rotation and reuse detection for bunWay — body or httpOnly-cookie refresh tokens, zero dependencies.
---

# Token Vault

`tokenVault()` issues short-lived access tokens and long-lived refresh tokens, and rotates the refresh token on every use — detecting reuse of a stolen or replayed refresh token. It's not Express middleware in the `(req, res, next)` sense; it returns a small `TokenVault` object with `issue()`/`rotate()`/`revoke()`/`revokeAll()` methods that you call from your own auth routes.

## Quick Start

Implement `verifyCredentials` in your application. Validate the input and return the authenticated user or `null`. Never accept the user ID or role from the login body.

```ts
import { bunway, tokenVault } from 'bunway';

const envAccessSecret = process.env.ACCESS_SECRET;
if (!envAccessSecret) throw new Error("Set ACCESS_SECRET");
const envRefreshSecret = process.env.REFRESH_SECRET;
if (!envRefreshSecret) throw new Error("Set REFRESH_SECRET");

const vault = tokenVault({
  accessSecret:     envAccessSecret,   // >= 32 characters
  refreshSecret:     envRefreshSecret,  // >= 32 characters
  accessExpiresIn:  900,      // 15 minutes
  refreshExpiresIn: 604800,   // 7 days
});

const app = bunway();
app.use(bunway.json());

app.post('/auth/login', async (req, res) => {
  const user = await verifyCredentials(req.body);
  if (!user) return res.status(401).end();
  const pair = await vault.issue({ sub: String(user.id) });
  res.json(pair); // { accessToken, refreshToken }
});

app.post('/auth/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body as { refreshToken: string };
    res.json(await vault.rotate(refreshToken));
  } catch (err) { next(err); }
});

app.post('/auth/logout', async (req, res) => {
  const { refreshToken } = req.body as { refreshToken?: string };
  await vault.revoke(refreshToken);
  res.json({ ok: true });
});
```

Access tokens issued by `tokenVault()` are standard HS256 JWTs — verify them with [`jwt()`](./jwt) using the same `accessSecret`:

```ts
const envAccessSecret = process.env.ACCESS_SECRET;
if (!envAccessSecret) throw new Error("Set ACCESS_SECRET");

app.get('/api/profile', jwt({ secret: envAccessSecret }), (req, res) => {
  res.json({ sub: req.user?.sub });
});
```

## Options

```ts
interface TokenVaultOptions {
  accessSecret: string;    // Required, >= 32 characters
  refreshSecret: string;   // Required, >= 32 characters, must differ from accessSecret
  accessExpiresIn: number;   // Access token lifetime in seconds (e.g. 900 = 15 min)
  refreshExpiresIn: number;  // Refresh token lifetime in seconds (e.g. 604800 = 7 days)
  store?: VaultStore;         // Custom store (default: new VaultMemoryStore())
  cookie?: {
    name: string;                              // Required if `cookie` is set
    httpOnly?: boolean;                        // default: true
    secure?: boolean;                          // default: true
    sameSite?: 'strict' | 'lax' | 'none';      // default: 'strict'
    path?: string;                             // default: '/auth/refresh'
    domain?: string;
  };
  revokeOnReuse?: boolean;   // End the whole login on reuse (default: true)
  onReuse?: (familyId: string, req?: BunRequest) => Promise<void> | void;
}
```

`tokenVault()` throws synchronously at creation time if `accessSecret`/`refreshSecret` are missing or under 32 characters, if both secrets are the same, or if `cookie` is provided without a `name`.

If `cookie` is omitted, **cookie mode is disabled** entirely: calling `issue()`/`rotate()`/`revoke()` with a `res`/`req` argument throws, since there's no cookie configuration to write to.

## Body Mode vs. Cookie Mode

Each method is overloaded for two calling conventions:

```text
// Body mode — caller stores and sends back the refresh token explicitly
issue(payload): Promise<{ accessToken, refreshToken }>
rotate(token): Promise<{ accessToken, refreshToken }>
revoke(token): Promise<void>

// Cookie mode — vault manages the refresh token as an httpOnly cookie
issue(payload, res): Promise<{ accessToken }>
rotate(req, res): Promise<{ accessToken }>
revoke(req, res): Promise<void>
```

In cookie mode, the refresh token never appears in a JSON response body — `issue()`/`rotate()` write it directly via `res.cookie()` and only return `{ accessToken }`. `rotate()`/`revoke()` read the refresh token from `req.cookies[cookie.name]`; `rotate()` without the cookie throws `HttpError(401, "Missing refresh token cookie")`. `revoke()` in cookie mode clears the cookie on `res` even if the token turns out to be missing or malformed.

The browser sends the cookie only to `cookie.path`, by default `/auth/refresh`. A logout route at `/auth/logout` does not get it, so nothing would be revoked. Set `path: '/auth'` to cover both routes.

`revokeAll(familyId)` has no body/cookie distinction — it always takes the family ID directly (see Rotation & Reuse Detection below for where that ID comes from).

## Rotation & Reuse Detection

Every refresh token carries a unique `jti` and a `familyId` (`fid`) shared across the whole rotation chain. `rotate()`:

1. Verifies the refresh token's signature and expiry
2. Calls `store.consume(jti)`, which atomically marks that `jti` as used
3. If the `jti` was **already** consumed, this is treated as **reuse** — the whole family is revoked (unless `revokeOnReuse: false`), `onReuse(familyId, req)` fires (errors from the hook are swallowed) and `rotate()` throws `HttpError(401, "Refresh token already used")`
4. If the `jti` is unknown or was wiped by `revokeAll()`, `rotate()` throws `HttpError(401, "Refresh token not found or revoked")`
5. Otherwise, a new access/refresh token pair is issued, the new refresh token's `jti` is stored under the **same** `familyId`, and the old entry stays consumed

This makes `rotate()` single-use per refresh token: rotating a token, then trying to rotate the same token again, fails and revokes the refresh family by default. Previously issued access tokens can still work until expiry. A client that sends the same token twice at the same time, for example from two tabs, is logged out too: let only one refresh run at a time, or set `revokeOnReuse: false`. Use `onReuse` to log or report it.

`rotate()` throws a distinct `HttpError(401, ...)` for each of: missing/invalid token, expired token, bad signature, missing `jti`/`fid`/`sub` claims, already-used token, and unknown/revoked token — all surfaced the same way via `next(err)` if you `await` it inside a try/catch and forward the error.

`revoke()` is intentionally more lenient than `rotate()`: it's a no-op (not an error) on a missing token, a malformed token, or a token with no `jti` — revocation is meant to be safely callable from a logout handler without needing to validate the token first.

Access tokens are not individually revocable — they're stateless JWTs valid until `accessExpiresIn` elapses, even after the corresponding refresh token has been revoked. Keep `accessExpiresIn` short if you need fast-acting revocation.

## `revokeAll(familyId)`

Ends one login: every refresh token that came from the same `issue()`. The ID is the `fid` claim of the refresh token:

```ts
import { jwtDecode } from 'bunway';

const { refreshToken } = await vault.issue({ sub: user.id });
const familyId = jwtDecode(refreshToken)!.fid as string;
await db.logins.add({ userId: user.id, familyId }); // your own table
```

Each login has its own family. To log a user out of all devices, keep the IDs per user as above and call `revokeAll()` for each.

## `VaultMemoryStore`

The default `store` if none is provided. Keeps tokens in memory with a background sweep that runs every 60 seconds to garbage-collect expired entries.

```ts
import { VaultMemoryStore } from 'bunway';

const store = new VaultMemoryStore();
const vault = tokenVault({ accessSecret, refreshSecret, accessExpiresIn: 900, refreshExpiresIn: 604800, store });
```

The sweep does not keep the process alive. If you create many stores, for example in tests, call `store.dispose()` to stop it.

Like memory-backed stores elsewhere in bunWay, `VaultMemoryStore` is not suitable for production across multiple server instances — tokens issued on one instance won't be visible for rotation/revocation on another. Implement `VaultStore` against Redis or a database for production deployments.

## Custom `VaultStore`

```ts
interface VaultStore {
  set(jti: string, entry: VaultEntry): Promise<void>;
  // Returns the entry on first use, null if unknown/revoked, false if already consumed (reuse signal)
  consume(jti: string): Promise<VaultEntry | null | false>;
  revokeFamily(familyId: string): Promise<void>;
}

interface VaultEntry {
  familyId: string;
  sub: string;
  exp: number;
  payload: Record<string, unknown>; // replayed into the access token on rotate()
}
```

`consume()` must be atomic — it is the mechanism that turns a race between two simultaneous refresh requests with the same token into "one wins, one gets reuse-detected" rather than both succeeding.

## Related

- [JWT Authentication](./jwt) — verify the access tokens `tokenVault()` issues
- [Passport](./passport) — often paired for the initial login step before issuing a token pair
- [Cookies](./cookies)

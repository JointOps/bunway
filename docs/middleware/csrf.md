---
title: CSRF Protection
description: Protect bunWay apps against Cross-Site Request Forgery attacks using the built-in double-submit cookie pattern — zero dependencies.
---

# CSRF Protection

`csrf()` stops other sites from sending forms in the name of your visitors. Every `POST`, `PUT`, `PATCH` and `DELETE` must carry a valid token, otherwise it gets `403`.

::: tip Coming from Express?
Replaces the deprecated `csurf` package, with the same `req.csrfToken()`. The token is always kept in a cookie, and `secret` is required. `getSessionIdentifier`, `skipCsrfProtection`, `getCsrfTokenFromRequest` and `errorConfig` are named as in `csrf-csrf`.
:::

## Quick Start

```ts
import { bunway, csrf, urlencoded } from 'bunway';

const envCsrfSecret = process.env.CSRF_SECRET;
if (!envCsrfSecret) throw new Error("Set CSRF_SECRET");

const app = bunway();
app.use(urlencoded()); // before csrf(), to read the _csrf field
app.use(csrf({ secret: envCsrfSecret }));

app.get('/form', (req, res) => {
  res.html(`
    <form method="POST" action="/submit">
      <input type="hidden" name="_csrf" value="${req.csrfToken()}">
      <button type="submit">Submit</button>
    </form>
  `);
});

app.post('/submit', (req, res) => {
  res.json({ success: true });
});
```

::: warning Needs HTTPS
The cookie is `Secure`. Browsers accept it on `localhost`, but not on another `http://` address. For that, set `cookie: { secure: false }`.
:::

## How It Works

1. The first request gets a random value in a cookie
2. `req.csrfToken()` returns that value signed with your `secret`. Put it in a hidden `_csrf` field or in the `x-csrf-token` header
3. On other methods than `GET`, `HEAD` and `OPTIONS`, the signed token must match the cookie
4. Another site can neither read the cookie nor sign a value of its own

## API Usage

For single-page apps and REST clients, fetch the token via a dedicated endpoint:

```ts
// Server — expose the token
app.get('/api/csrf-token', (req, res) => {
  res.json({ token: req.csrfToken() });
});

// Client — include in subsequent requests
const { token } = await fetch('/api/csrf-token').then(r => r.json());

await fetch('/api/data', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-csrf-token': token },
  body: JSON.stringify(payload),
});
```

## Options

```ts
interface CsrfOptions {
  secret: string;            // Required: signing secret for token generation
  cookie?: {
    name?: string;       // Cookie name (default: '_csrf')
    path?: string;       // Cookie path (default: '/')
    secure?: boolean;    // HTTPS only (default: true)
    httpOnly?: boolean;  // Hide the cookie from scripts
    sameSite?: 'strict' | 'lax' | 'none';  // (default: 'strict')
    maxAge?: number;      // Cookie max-age in ms (omit to use session cookie)
  };
  ignoreMethods?: string[];  // Methods to skip (default: ['GET', 'HEAD', 'OPTIONS'])
  headerName?: string;       // Header name (default: 'x-csrf-token')
  bodyField?: string;        // Body field name (default: '_csrf')
  tokenLength?: number;      // Token length in bytes (default: 32)
  getSessionIdentifier?: (req) => string;  // Tie tokens to a session
  skipCsrfProtection?: (req) => boolean;   // Let a request through without a token
  getCsrfTokenFromRequest?: (req) => string | undefined;  // Read the token yourself, never from the cookie
  errorConfig?: { statusCode?, message?, code? };  // What a refused request gets
}
```

## Examples

### Custom cookie settings

```ts
const envCsrfSecret = process.env.CSRF_SECRET;
if (!envCsrfSecret) throw new Error("Set CSRF_SECRET");

app.use(csrf({
  secret: envCsrfSecret,
  cookie: {
    name: 'my_csrf',
    sameSite: 'lax',
  },
  headerName: 'x-xsrf-token',
}));
```

The cookie holds the unsigned value. Clients that copy the cookie into a header, as Angular does, therefore do not work; send `req.csrfToken()`.

### Skip CSRF for specific routes

```ts
const envCsrfSecret = process.env.CSRF_SECRET;
if (!envCsrfSecret) throw new Error("Set CSRF_SECRET");

app.use(csrf({
  secret: envCsrfSecret,
  skipCsrfProtection: (req) => req.path.startsWith('/webhooks/'),
}));
```

### Tie tokens to the session

A token made for one visitor is then of no use to another. Needs `session()` before it:

```ts
const envCsrfSecret = process.env.CSRF_SECRET;
if (!envCsrfSecret) throw new Error("Set CSRF_SECRET");

app.use(csrf({
  secret: envCsrfSecret,
  getSessionIdentifier: (req) => req.sessionID,
}));
```

### React / fetch integration

```tsx
// useCsrf.ts
export async function getCsrfToken(): Promise<string> {
  const res = await fetch('/api/csrf-token');
  const { token } = await res.json();
  return token;
}

// In your component
const token = await getCsrfToken();
await fetch('/api/users', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-csrf-token': token,
  },
  body: JSON.stringify(newUser),
});
```

## Related

- [Origin Check](./origin-check) — protection without tokens

- [Security (Helmet)](./security) — security headers for your app
- [Session](./session) — store session state alongside CSRF tokens
- [Cookies](./cookies)

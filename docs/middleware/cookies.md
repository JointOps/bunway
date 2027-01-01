---
title: Cookie Middleware
description: Parse and sign cookies like cookie-parser with bunWay.
---

# Cookie Middleware

`req.cookies` and `res.cookie()` work without any middleware. `cookieParser()` adds signed cookies.

## Quick Start

```ts
import { bunway } from 'bunway';

const app = bunway();

app.get('/preferences', (req, res) => {
  const theme = req.cookies.theme || 'light';
  res.json({ theme });
});

app.post('/preferences', (req, res) => {
  res.cookie('theme', 'dark', { maxAge: 24 * 60 * 60 * 1000 }); // 1 day
  res.json({ saved: true });
});

app.listen(3000);
```

## Reading Cookies

Cookies are available on `req.cookies`:

```ts
app.get('/user', (req, res) => {
  const sessionId = req.cookies.sessionId;
  const preferences = req.cookies.preferences;

  res.json({ sessionId, preferences });
});
```

## Setting Cookies

Use `res.cookie()` to set cookies:

```ts
app.post('/login', (req, res) => {
  res.cookie('token', 'abc123', {
    maxAge: 86400000,     // 1 day in milliseconds
    httpOnly: true,       // Not accessible via JavaScript
    secure: true,         // HTTPS only
    sameSite: 'strict',   // Not sent with requests from other sites
    path: '/'             // Sent for all paths
  });

  res.json({ loggedIn: true });
});
```

### Cookie Options

```ts
interface CookieOptions {
  maxAge?: number;      // Lifetime in milliseconds
  expires?: Date;       // Expiration date
  httpOnly?: boolean;   // HTTP only (default: false)
  secure?: boolean;     // HTTPS only (default: false)
  sameSite?: 'strict' | 'lax' | 'none';
  path?: string;        // Cookie path (default: '/')
  domain?: string;      // Cookie domain
  signed?: boolean;     // Sign the value, needs cookieParser(secret)
}
```

An object as value is stored as JSON and comes back as an object.

## Signed Cookies

Signing detects changes. It does not hide the value: the client can read it.

```ts
import { cookieParser } from 'bunway';

const envCookieSecret = process.env.COOKIE_SECRET;
if (!envCookieSecret) throw new Error("Set COOKIE_SECRET");

app.use(cookieParser(envCookieSecret));
```

### Setting Signed Cookies

```ts
app.post('/login', (req, res) => {
  res.cookie('userId', '12345', { signed: true });
  res.json({ success: true });
});
```

### Reading Signed Cookies

Signed cookies are in `req.signedCookies`:

```ts
app.get('/profile', (req, res) => {
  // Unsigned cookies
  console.log(req.cookies);

  // Signed and verified cookies
  console.log(req.signedCookies);

  const userId = req.signedCookies.userId;
  res.json({ userId });
});
```

If a signed cookie was changed, its value in `req.signedCookies` is `false`.

### Multiple Secrets

Rotate secrets without invalidating existing cookies:

```ts
const envCookieSecret = process.env.COOKIE_SECRET;
if (!envCookieSecret) throw new Error("Set COOKIE_SECRET");
const envPreviousCookieSecret = process.env.PREVIOUS_COOKIE_SECRET;
if (!envPreviousCookieSecret) throw new Error("Set PREVIOUS_COOKIE_SECRET");

app.use(cookieParser({
  secret: [envCookieSecret, envPreviousCookieSecret]  // First is used for signing
}));
```

## Clearing Cookies

```ts
app.post('/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ loggedOut: true });
});
```

If the cookie was set with a `path` or `domain`, pass the same ones: `res.clearCookie('token', { path: '/app' })`.

## Examples

### Remember Me

```ts
app.post('/login', (req, res) => {
  const { username, password, rememberMe } = req.body;

  const maxAge = rememberMe
    ? 30 * 24 * 60 * 60 * 1000  // 30 days
    : 24 * 60 * 60 * 1000;      // 1 day

  res.cookie('session', sessionToken, {
    maxAge,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax'
  });

  res.json({ success: true });
});
```

### User Preferences

```ts
app.get('/api/preferences', (req, res) => {
  res.json({
    theme: req.cookies.theme || 'light',
    language: req.cookies.language || 'en',
    fontSize: req.cookies.fontSize || 'medium'
  });
});

app.post('/api/preferences', (req, res) => {
  const { theme, language, fontSize } = req.body;

  const options = { maxAge: 365 * 24 * 60 * 60 * 1000, path: '/' };

  if (theme) res.cookie('theme', theme, options);
  if (language) res.cookie('language', language, options);
  if (fontSize) res.cookie('fontSize', fontSize, options);

  res.json({ saved: true });
});
```

### Secure Cookie Configuration

```ts
const isProduction = process.env.NODE_ENV === 'production';

app.post('/login', (req, res) => {
  res.cookie('auth', token, {
    maxAge: 86400000,
    httpOnly: true,
    secure: isProduction,    // HTTPS in production
    sameSite: 'strict',
    path: '/',
    // domain: 'example.com' // Also sends it to all subdomains
  });
  res.json({ success: true });
});
```

## Cookie Signing Utilities

Import signing functions directly:

```ts
import { signCookie, unsignCookie } from 'bunway';

const envCookieSecret = process.env.COOKIE_SECRET;
if (!envCookieSecret) throw new Error("Set COOKIE_SECRET");

const signed = signCookie('value', envCookieSecret);
const original = unsignCookie(signed, envCookieSecret);
// 'value', or false if it was changed
```

`unsignCookie()` also takes a list of secrets.

## Migration from cookie-parser

Only the import changes:

```js
const envCookieSecret = process.env.COOKIE_SECRET;
if (!envCookieSecret) throw new Error("Set COOKIE_SECRET");

// Express
const cookieParser = require('cookie-parser');
app.use(cookieParser(envCookieSecret));

// bunWay
import { cookieParser } from 'bunway';
app.use(cookieParser(envCookieSecret));
```

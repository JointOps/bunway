---
title: Overview
description: Discover bunWay's mission to bring Express-style routing to Bun, its goals and what it can do today.
---

# Overview

bunWay 2.0.0 requires Bun 1.4.0 or later. [Upgrading from 1.x?](./upgrade.md) Move auth before protected routes first.

bunway brings the Express API to Bun. The goal: **if you know Express, you know bunway**.

::: tip Express Compatibility
Handlers have the `(req, res, next)` signature of Express. The [compatibility page](./compatibility.md) lists what is tested against Express 5, including what does not work.
:::

The [performance guide](./performance.md) compares the 2.0.0 candidate with an earlier PR build, bunWay 1.1.0 and Express 5.3.0 on Bun.

## Who is bunway for?

- **Express developers** wanting Bun's speed without learning a new API
- **Teams** migrating Node.js apps to Bun
- **Anyone** who prefers the battle-tested Express patterns over newer abstractions

## Goals

- **Express-compatible** – same `(req, res, next)` signature, familiar middleware patterns
- **Bun-native** – built on Bun's Fetch primitives (`Request`, `Response`, `Bun.serve`)
- **Batteries included** – 31 middleware covering most production needs
- **Zero dependencies** – nothing else is installed with it

## Current capabilities

### Core

- `bunway()` factory with `app.listen()`
- Express-compatible `(req, res, next)` handler signature
- Sub-routers, route groups and mounted apps
- Headers from middleware are added to a `Response` you return
- Graceful shutdown via `app.close()`
- HTTPS through `app.listen({ tls })`
- WebSocket routes through `app.ws()`
- Template rendering through `res.render()`: EJS, Pug and others by name
- Runs under `http.createServer(app)` too, for packages such as `socket.io`
- `trust proxy`, as in Express
- `req.params` typed from the path, `req.body` and `req.query` from `validate()`

### Built-in Middleware

| Middleware       | Description                    | Express Equivalent    |
| ---------------- | ------------------------------ | --------------------- |
| `json()`         | JSON body parsing              | `express.json()`      |
| `urlencoded()`   | URL-encoded body parsing       | `express.urlencoded()`|
| `text()`         | Text body parsing              | `express.text()`      |
| `cors()`         | CORS handling                  | `cors`                |
| `helmet()`       | Security headers               | `helmet`              |
| `session()`      | Session management             | `express-session`     |
| `cookieParser()` | Cookie parsing                 | `cookie-parser`       |
| `compression()`  | Response compression           | `compression`         |
| `serveStatic()`  | Static file serving            | `express.static()`    |
| `rateLimit()`    | Rate limiting                  | `express-rate-limit`  |
| `csrf()`         | CSRF protection                | `csurf`               |
| `logger()`       | Request logging                | `morgan`              |
| `upload()`       | File uploads (multipart)       | `multer`              |
| `timeout()`        | Request timeout                    | `connect-timeout`     |
| `hpp()`            | HPP protection                     | `hpp`                 |
| `validate()`       | Request validation                 | `express-validator`   |
| `errorHandler()`   | Error handling                     | Custom middleware     |
| `raw()`            | Raw binary body parsing            | `express.raw()`       |
| `sse()`            | Server-Sent Events with heartbeat  | `express-sse`         |
| `responseTime()`   | X-Response-Time header             | `response-time`       |
| `requestId()`      | X-Request-Id generation            | `express-request-id`  |
| `methodOverride()` | PUT/DELETE/PATCH from HTML forms   | `method-override`     |
| `favicon()`        | Serve favicon.ico with ETag        | `serve-favicon`       |
| `jwt()` / `jwtSign()` / `jwtDecode()` | Bearer JWT verification, signing, decoding | `express-jwt` |
| `passportInitialize()` / `passportSession()` / `passportAuthenticate()` | Adapters for the real `passport` package | `passport` |
| `ipFilter()` | Allow or refuse requests by address | `express-ipfilter` |
| `originCheck()` | CSRF protection without tokens | — |
| `serverTiming()` | Times in the browser's developer tools | `server-timing` |
| `trailingSlash()` | One address per page | `express-slash` |
| `detectLanguage()` | Choose `req.language` from query, cookie or header | — |
| `tokenVault()`     | Access/refresh token issuance with rotation & reuse detection | Custom |

## Quick example

```ts
import bunway, { cors, json, helmet, session, logger } from "bunway";

const app = bunway();

// Familiar middleware stack
app.use(logger("dev"));
app.use(cors({ origin: true }));
app.use(helmet());
app.use(json());
// Set SESSION_SECRET to a private random value before starting the app.
app.use(session({ secret: process.env.SESSION_SECRET! }));

// Express-style routes
app.get("/", (req, res) => res.json({ message: "Hello bunway!" }));

app.get("/users/:id", (req, res) => {
  res.json({ id: req.params.id });
});

app.listen({ port: 3000 });
```

### Request & Response

- **Content Negotiation** — RFC 7231 quality-value parsing for Accept headers
- **Regex Routes** — use RegExp as route patterns ; named groups end up in `req.params`
- **Express 5 paths** — `/files/*path`, `/users{/:id}`; a bare `*` works too
- **Cache Validation** — `req.fresh` / `req.stale` for 304 responses
- **Range Requests** — `req.range()`, and `res.sendFile()` and `serveStatic()` answer them with 206
- **JSONP** — `res.jsonp()` for legacy cross-domain support
- **Cross-References** — `req.res`, `res.req`, `res.app` for Express parity
- **Array Paths** — `app.use(['/v1', '/v2'], router)` for multi-path mounting
- **Sub-App Mounting** — `app.mountpath` property and `app.path()` method for mounted sub-apps

## What's next?

See [Roadmap & Contributions](../community/build-together.md) for the full picture.

## Philosophy

- **Express patterns**: the API you know, without a new abstraction
- **Community-led**: issues and discussions decide what comes next
- **Honest about gaps**: what does not work is listed and tested

Ready to build? Continue with [Getting Started](getting-started.md) or jump to the [Express Migration Guide](express-migration.md).

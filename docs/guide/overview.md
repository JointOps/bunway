---
title: Overview
description: Discover bunWay's mission to bring Express-style routing to Bun, its goals and what it can do today.
---

# Overview

bunWay 2.0.0 requires Bun 1.4.0 or later. [Upgrading from 1.x?](./upgrade.md) Move auth before protected routes first.

bunWay runs HTTP handlers on Bun. Start with a route, add middleware in registration order and return JSON or a native `Response`.

## Who is bunWay for?

- **Building a new service?** [Run a server and test it](./getting-started).
- **Moving from Express?** [Compare defaults](./express-migration) and [check your packages](./compatibility).
- **Evaluating throughput?** [Compare workloads and read the benchmark limits](./performance).

## Goals

Keep the handler signature familiar while using Bun’s native HTTP server. Check the [five default differences](./compatibility#deliberate-differences) before porting an Express app.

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

The [middleware catalog](/middleware/) groups 31 entries, including four body parsers, the Passport adapters and the token vault helper. bunWay has no runtime package dependencies. Install any external strategies, template engines or schema libraries you choose separately.

## Quick example

```ts
import bunway, { cors, json, helmet, session, logger } from "bunway";

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

const app = bunway();

// Familiar middleware stack
app.use(logger("dev"));
app.use(cors({ origin: "https://app.example.com" }));
app.use(helmet());
app.use(json());
// Set SESSION_SECRET to a private random value before starting the app.
app.use(session({ secret: envSessionSecret }));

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

Treat compatibility as a set of tested behaviors. Run `bun run compat` in the repository and add tests for your own routes and dependencies.

For exact signatures and exported types, open the <a href="/api/" target="_blank" rel="noopener">API reference</a>.

# bunWay

> **bunWay 2.0.0 requires Bun 1.4.0 or later.** Upgrading from 1.x? Register `app.use(auth)` **before** protected routes and mounts. Routes registered first can answer anonymous requests. [Review the migration checklist](https://bunway.jointops.dev/guide/upgrade.html).

[![npm version](https://img.shields.io/npm/v/bunway.svg?logo=npm&label=npm)](https://www.npmjs.com/package/bunway)
[![CI](https://github.com/JointOps/bunway/actions/workflows/ci.yml/badge.svg)](https://github.com/JointOps/bunway/actions/workflows/ci.yml)
[![bun only](https://img.shields.io/badge/runtime-bun-1e7c73?logo=bun&logoColor=white)](https://bun.sh)
[![zero deps](https://img.shields.io/badge/dependencies-0-brightgreen)](https://www.npmjs.com/package/bunway)
[![tests](https://img.shields.io/badge/tests-2700%2B%20passing-brightgreen)]()
[![docs](https://img.shields.io/badge/docs-bunway.jointops.dev-3fc5b7)](https://bunway.jointops.dev/)
[![license](https://img.shields.io/badge/license-MIT-lightgrey.svg)](./LICENSE)

**Express API. Bun speed. Zero dependencies.**

bunWay is a web framework for Bun that speaks Express fluently. It supports the `(req, res, next)` signature and includes 31 middleware. Review path matching and middleware order when migrating. See [what we test against Express 5](https://bunway.jointops.dev/guide/compatibility.html).

```ts
import { bunway, cors, helmet, logger, json, session } from "bunway";

const app = bunway();

app.use(cors());
app.use(helmet());
app.use(logger("dev"));
app.use(json());
// Set SESSION_SECRET to a private random value before starting the app.
app.use(session({ secret: process.env.SESSION_SECRET! }));

app.get("/users/:id", (req, res) => {
  res.json({ id: req.params.id });
});

app.listen(3000);
```

If you've written Express before, this is familiar.

---

## Quick Links

[Install](#getting-started) · [Why bunWay?](#why-bunway) · [Express Compatibility](#express-compatibility) · [Middleware](#built-in-middleware-31) · [Routing](#routing) · [Docs](https://bunway.jointops.dev/)

---

## Why bunWay?

### The problem

A production Express app needs a separate package for each job: `cors`, `helmet`, `express-session`, `morgan`, `compression`, `express-rate-limit`, `multer`, `cookie-parser`, `csurf`, `hpp`, `express-validator`, `connect-timeout`... each with its own version, its own types, its own maintenance burden.

bunWay ships all of that in a single import with zero dependencies.

### The comparison

| | Express + ecosystem | bunWay |
|---|---|---|
| **Runtime** | Node.js or Bun | Bun |
| **Production dependencies** | Depends on your middleware selection | **0** |
| **Middleware** | Install, configure, and maintain separately | **31 built-in**, one import |
| **TypeScript** | `@types/express` + build step | Native. Strict types included. |
| **TLS/HTTPS** | `https.createServer(opts, app)` | `app.listen({ tls: { cert, key } })` |
| **API compatibility** | — | Tested against Express 5: [35 of 40 core checks, 56 of 56 packages and patterns](https://bunway.jointops.dev/guide/compatibility.html) |

### By the numbers

| Metric | Value |
|--------|-------|
| Production dependencies | **0** |
| Built-in middleware | **31** |
| Test suite | **2,700+ tests** |
| TypeScript | **100%** strict mode |

---

## Performance

The 2.0.0 candidate indexes common parameterized routes, reduces per-request allocations, shortens synchronous `next()` handling and avoids intermediate header copies for simple JSON responses.

Median requests per second on Apple silicon with Bun 1.5.0, 32 concurrent connections and eight rounds of 35,000 requests per case per server. Change compares the two PR commits.

| Workload | Earlier PR `6bee92a` | 2.0.0 candidate `98a7963` | Change | Express 5.3.0 | bunWay 1.1.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dynamic routes | 52,526 | 78,164 | +48.8% | 33,626 | 50,152 |
| JSON | 79,872 | 81,502 | +2.0% | 62,900 | 80,667 |
| 10 middleware | 77,586 | 81,122 | +4.6% | 60,060 | 72,438 |

These tiny handlers use `app.listen()` with default settings. Results varied on shared Linux, where one series showed JSON down 0.9% and middleware down 2.7% against the earlier PR. Measure your own workload. [See latency, Linux results and methodology](./docs/guide/performance.md).

## Getting Started

```bash
bun add bunway@2
```

```ts
import { bunway, json, cors } from "bunway";

const app = bunway();

app.use(cors());
app.use(json());

app.get("/", (req, res) => {
  res.json({ message: "Hello from bunWay!" });
});

app.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});
```

---

## Express Compatibility

bunWay implements the Express API on `Bun.serve()`. CI sends the same requests to a real Express 5 app and compares the answers; the [compatibility page](https://bunway.jointops.dev/guide/compatibility.html) lists every package that works and every one that does not. `app.enable("express mode")` switches off the few differences that are on purpose; then all 40 core checks match. Packages that attach to a server, such as `socket.io`, need `http.createServer(app)`.

### Core API

| Express | bunWay | Notes |
|---------|--------|-------|
| `app.get()`, `post()`, `put()`, `delete()` | Same | All HTTP methods |
| `app.patch()`, `options()`, `head()` | Same | And `propfind()`, `purge()`, `query()`: every method Node knows |
| `http.createServer(app)` | Same | For packages that need a Node server |
| `app.render()`, `app.on("mount")`, `app.request`, `app.response` | Same | |
| `app.use(middleware)` | Same | Middleware chains |
| `app.route('/path').get().post()` | Same | Chainable routes |
| `app.all('/{*path}', handler)` | Same | Catch-all routes; `'*'` works too |
| `express.Router()` | `bunway.Router()` | Sub-routers. Also `import { Router } from "bunway"`, with or without `new` |
| `Router({ mergeParams: true })` | Same | Param inheritance |
| `app.use('/api', subApp)` | Same | Sub-app mounting |
| `app.mountpath` / `app.path()` | Same | Mount introspection |
| `app.set(setting, value)` | Same | App settings |
| `app.get(setting)` | Same | Read app settings |
| `app.enable(setting)` / `app.disable(setting)` | Same | Boolean settings |
| `app.enabled(setting)` / `app.disabled(setting)` | Same | Boolean settings check |
| `app.getSettings()` | New | All app settings |
| `app.locals` | Same | App-level shared data |
| `app.engine(ext, fn)` | Same | Only for engines that do not load by name |
| `app.getEngine(ext)` | New | Look up the registered engine for an extension |
| `res.render(view, locals, cb)` | Same | Template rendering |
| `router.param(name, handler)` | Same | Route parameter pre-processing |

### App Settings

`app.set(key, value)` controls framework behaviour. The names are those of Express:

| Setting | Default | Description |
|---------|---------|-------------|
| `"trust proxy"` | `false` | `true`, number of hops, IP/CIDR string or array, or function |
| `"query parser"` | `"simple"` | `"simple"`, `"extended"` (`?a[b]=1` gives nested objects) or a function |
| `"etag"` | `"weak"` | `false`, `"weak"`, `"strong"`, or custom function |
| `"json spaces"` | `0` | Pretty-print JSON responses (e.g. `2`) |
| `"strict routing"` | `false` | Distinguish `/foo` from `/foo/` |
| `"case sensitive routing"` | `false` | Distinguish `/Foo` from `/foo` |
| `"x-powered-by"` | `true` | Send `X-Powered-By: bunWay`, in express mode only |
| `"express mode"` | `false` | Behave like Express where bunWay differs on purpose, see [below](#whats-different) |
| `"subdomain offset"` | `2` | Parts of the host name that `req.subdomains` leaves out |
| `"env"` | `NODE_ENV` | `"development"` or `"production"` |
| `"jsonp callback name"` | `"callback"` | Query param for JSONP callback |
| `"view engine"` | `undefined` | Default template file extension |
| `"views"` | `"./views"` | Directory to search for templates |
| `"logger"` | console | Custom `BunWayLogger` instance (see [Custom Logging](#custom-logging)) |

```ts
app.set("json spaces", 2);
app.set("trust proxy", 1);           // trust first proxy hop
app.set("trust proxy", "loopback");  // trust loopback addresses
app.set("etag", "strong");

app.enable("strict routing");        // same as app.set("strict routing", true)
app.disable("x-powered-by");

if (app.enabled("strict routing")) { /* ... */ }
```

### Request Object

| Express | bunWay | Notes |
|---------|--------|-------|
| `req.params`, `req.query`, `req.body` | Same | Core data access |
| `req.cookies`, `req.signedCookies` | Same | `req.cookies` works without `cookieParser()`; signed cookies need its secret |
| `req.session`, `req.sessionID`, `req.sessionStore` | Same | Populated by `session()` |
| `req.file`, `req.files` | Same | Populated by `upload` middleware |
| `req.ip` | Same | Proxy-aware client IP |
| `req.ips` | Same | Array of trusted proxy IPs from `X-Forwarded-For` |
| `req.get()`, `req.header()`, `req.headers.name` | Same | Header access |
| `req.is('json')`, `req.is('text/*')` | Same | MIME type checking with wildcards |
| `req.accepts('json', 'html')` | Same | RFC 7231 quality-value negotiation |
| `req.acceptsCharsets()` | Same | Charset negotiation |
| `req.acceptsEncodings()` | Same | Encoding negotiation |
| `req.acceptsLanguages('en')` | Same | Language range matching (`en` matches `en-US`) |
| `req.param('name')` | Express 4 only | Checks params → body → query. Express 5 removed it |
| `req.protocol`, `req.secure`, `req.hostname` | Same | Proxy-aware |
| `req.fresh`, `req.stale` | Same | ETag + Last-Modified validation |
| `req.range(size)` | Same | Range header parsing |
| `req.range(size, { combine: true })` | Same | Merge overlapping ranges |
| `req.xhr`, `req.subdomains`, `req.path` | Same | Request introspection |
| `req.url`, `req.originalUrl`, `req.baseUrl` | Same | URL variants |
| `req.pipe()`, `req.on("data")`, `req.socket` | Same | `req` is a Node stream |
| `req.method` | Same | HTTP method (may be overridden by `methodOverride()`) |
| `req.route` | Same | `{ path, method }` of matched route |
| `req.locals` | bunWay | Per-request shared data |
| `req.timedout` | Same | Set to `true` by `timeout()` |
| `req.id` | Same | Set by `requestId()` |
| `req.csrfToken()` | Same | Set by `csrf()` |
| `req.res`, `res.req`, `res.app` | Same | Cross-references |
| `await req.rawBody()` | bunWay | The body as `Uint8Array` |
| `await req.rawText()` | bunWay | The body as string |
| `req.user` | Same | Populated by `jwt()` or `passport.initialize()` |
| `req.auth` | Same | `express-jwt`-compatible alias for `req.user` |
| `req.isAuthenticated()`, `req.isUnauthenticated()` | Same | Set by `passport.initialize()` |
| `req.login()`, `req.logout()` | Same | Set by `passport.initialize()` |

### Response Object

| Express | bunWay | Notes |
|---------|--------|-------|
| `res.json()` | Same | Returns `this` for chaining |
| `res.send('hello')` | Same | Auto-detects Content-Type (string→html, object→JSON, buffer→octet-stream). Numbers and booleans are sent as text; Express 5 sends JSON |
| `res.text(data)` | bunWay | Sends `text/plain` |
| `res.html(data)` | bunWay | Sends `text/html` |
| `res.status(201).json({...})` | Same | Chainable |
| `res.redirect(301, '/new')` | Same | Status + URL |
| `res.sendFile(path, opts, cb)` | Same | Callback, `lastModified`, `cacheControl`, `immutable`, range support |
| `res.download(path, name, cb)` | Same | Callback support |
| `res.attachment('file.pdf')` | Same | Auto-detects Content-Type from extension |
| `res.cookie()`, `res.clearCookie()` | Same | Cookie management |
| `res.set()`, `res.header()` | Same | Set single or object of headers |
| `res.get()`, `res.getHeader()` | Same | Read response header |
| `res.append(name, value)` | Same | Append header value |
| `res.type(mimeType)` | Same | Set Content-Type (`'json'`, `'html'`, `'text/csv'`, etc.) |
| `res.contentType(type)` | Same | Alias for `res.type()` |
| `res.vary(field)` | Same | Add field to Vary header |
| `res.location(url)` | Same | Set Location header |
| `res.links(links)` | Same | Set Link header (`{ next: url, prev: url }`) |
| `res.sendStatus()`, `res.end()` | Same | `end()` supports encoding + callback |
| `res.format()` | Same | Content negotiation responses |
| `res.jsonp()` | Same | Configurable callback name |
| `res.write()` + `res.end()` | Same | Streaming responses |
| `res.flushHeaders()` | Same | Flush headers immediately (SSE) |
| `res.headersSent` | Same | `true` after headers are flushed |
| `res.statusCode` | Same | Current status code |
| `res.locals` | Same | Per-request shared data |
| `res.render(view, locals, cb)` | Same | Render a template. With a callback nothing is sent |
| `res.ok(data?)` | bunWay | 200 with optional JSON body |
| `res.created(data?)` | bunWay | 201 with optional JSON body |
| `res.noContent()` | bunWay | 204 No Content |
| `res.badRequest(msg?)` | bunWay | 400 JSON error |
| `res.unauthorized(msg?)` | bunWay | 401 JSON error |
| `res.forbidden(msg?)` | bunWay | 403 JSON error |
| `res.notFound(msg?)` | bunWay | 404 JSON error |

### Routing

| Express | bunWay | Notes |
|---------|--------|-------|
| `app.get('/users/:id', handler)` | Same | Parameterized routes |
| `app.get(/\/fly$/, handler)` | Same | Regex routes, named and numbered groups |
| `/files/*path`, `/users{/:id}` | Same | Express 5 wildcards (an array of segments) and optional parts |
| `app.route('/path').get().post()` | Same | Chainable |
| `app.use(['/v1', '/v2'], router)` | Same | Array path mounting |
| `app.use('/api', subApp)` | Same | Sub-app mounting with `mountpath` |
| `app.use('/users/:uid', router)` | Same | Dynamic prefix on mount |
| `router.group(prefix, cb)` | bunWay | Inline sub-router grouping |
| `next('route')` | Same | Skip remaining handlers in current route |
| `next('router')` | Same | Skip remaining handlers in current router |

### What's Different

| Express | bunWay | Why |
|---------|--------|-----|
| `app.listen()` returns `http.Server` | Returns `Bun.Server` | Different runtime. `http.createServer(app)` works too |
| Port in use emits `error` * | `listen()` throws | Fails at once |
| Wrong method gives 404 * | 405 with `Allow` | More precise |
| HTML error pages * | JSON | Made for APIs |
| `X-Powered-By` sent * | Not sent | Tells attackers less |
| 100 KB JSON limit * | 1 MB | |
| `https.createServer(opts, app)` | `app.listen({ tls })` | Bun-native TLS |
| Install 15+ middleware packages | `import { ... } from "bunway"` | All built-in |

\* `app.enable("express mode")` gives you the behaviour of Express.

[Full migration guide →](https://bunway.jointops.dev/guide/express-migration.html)

---

## Built-in Middleware (31)

All in the one package, with nothing else to install:

```ts
import {
  // Body parsing
  json,           // JSON body parsing (express.json())
  urlencoded,     // URL-encoded form data (express.urlencoded())
  text,           // Text body parsing (express.text())
  raw,            // Raw binary bodies — webhook signature verification

  // File handling
  upload,         // File uploads (multer's methods)
  serveStatic,    // Static file serving (express.static())

  // Security
  helmet,         // Security headers (CSP, HSTS, X-Frame-Options, etc.)
  cors,           // CORS headers
  csrf,           // CSRF protection
  rateLimit,      // Rate limiting per IP
  originCheck,    // CSRF protection without tokens
  ipFilter,       // Allow or refuse client addresses
  hpp,            // HTTP Parameter Pollution protection
  validate,       // Schema-based request validation

  // Session & Auth
  session,        // Session management (memory + file stores)
  cookieParser,   // Signed cookies

  // Authentication
  jwt,                   // Bearer JWT verification (HMAC, JWKS/RS, role/scope gating)
  jwtSign,                // Standalone HS256/384/512 token signing
  jwtDecode,               // Decode (no verify) a token's payload
  passportInitialize,      // Adapt passport.js to bunWay's req/res
  passportSession,         // Restore req.user from a Passport session
  passportAuthenticate,    // Run a Passport strategy
  tokenVault,              // Access/refresh token issuance with rotation & reuse detection

  // Observability
  logger,         // Request logging (morgan format strings)
  timeout,        // Request timeout with req.timedout flag
  compression,    // Brotli / gzip / deflate response compression
  responseTime,   // X-Response-Time header
  serverTiming,   // Times in the browser's developer tools
  requestId,      // X-Request-Id generation and passthrough
  errorHandler,   // Error handling middleware

  // DX Utilities
  sse,            // Server-Sent Events (res.sendEvent, heartbeat, abort cleanup)
  methodOverride, // PUT/DELETE/PATCH from HTML forms via header/query/body
  favicon,        // Serve favicon.ico with ETag and Cache-Control
  trailingSlash,  // One address per page
  detectLanguage, // req.language from query, cookie or header
} from "bunway";
```

### Middleware in Action

```ts
// Middleware runs in the order you write it, so these come before the routes

// Log every request
app.use(logger("dev"));

// Request ID — generates UUID, sets req.id and X-Request-Id header
app.use(requestId());

// Response time — writes X-Response-Time on every response
app.use(responseTime());

// Security
app.use(helmet());
app.use(cors({ origin: "https://myapp.com" }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 100 }));

// Webhook with a signature: before json(), which would read the body
app.post("/webhook/github", raw({
  type: "application/json",
  verify: (req, res, buf) => {
    if (!validSignature(buf, req.get("x-hub-signature-256"))) throw new Error("Bad signature");
  },
}), handleWebhook);

// Body parsing
app.use(json({ limit: "10mb" }));
app.use(urlencoded({ extended: true }));

// These read the parsed body, so they come after it
app.use(methodOverride()); // PUT/DELETE from HTML forms: X-HTTP-Method-Override in header, query or form
app.use(hpp());
app.use(csrf({ secret: process.env.CSRF_SECRET! }));

// Request timeout — returns 408 if handler takes too long
app.use(timeout(5000));

// Sessions & auth
app.use(session({ secret: process.env.SESSION_SECRET!, cookie: { maxAge: 86400000 } }));

// Request validation — declarative schema
app.post("/users", validate({
  body: {
    email: { required: true, type: "email" },
    age: { required: true, type: "integer", min: 18 },
  }
}), createUser);

// File uploads (multer API)
app.post("/upload", upload.single("avatar"), (req, res) => {
  res.json({ file: req.file?.originalname, size: req.file?.size });
});

// Static files
app.use(serveStatic("public"));
app.use("/assets", serveStatic("assets", { maxAge: 86400000 }));

// Favicon — cached at startup, ETag + Cache-Control out of the box
app.use(favicon("./public/favicon.ico"));

// Server-Sent Events
app.get("/events", sse({ heartbeatInterval: 15_000 }), (req, res) => {
  res.sendEvent("update", { data: "hello" });
  res.end();
});
```

---

## Middleware Reference

### `json(options?)`

Parses `application/json` request bodies.

| Option | Default | Description |
|--------|---------|-------------|
| `limit` | `1mb` | Maximum body size (number of bytes or string like `"10mb"`) |
| `type` | `"application/json"` | Content-Type to match (string, RegExp, function, or a list of strings and RegExps) |
| `strict` | `false` | Accept only objects and arrays |
| `reviver` | — | Passed to `JSON.parse()` |
| `inflate` | `true` | Accept compressed bodies |
| `verify` | — | `(req, res, buf, encoding) => void` — throw to reject, for example a wrong signature |

`inflate` and `verify` exist on all four parsers.

### `urlencoded(options?)`

Parses `application/x-www-form-urlencoded` request bodies.

| Option | Default | Description |
|--------|---------|-------------|
| `limit` | `1mb` | Maximum body size |
| `extended` | `false` | `true`: `a[b]=1` gives nested objects |
| `depth` | `32` | Nesting levels, with `extended` |
| `parameterLimit` | `1000` | Most parameters |
| `type` | `"application/x-www-form-urlencoded"` | Content-Type to match |
| `defaultCharset` | `"utf-8"` | Used when the client names none |

### `text(options?)`

Parses text bodies into `req.body` as a string.

| Option | Default | Description |
|--------|---------|-------------|
| `limit` | `1mb` | Maximum body size |
| `type` | `"text/plain"` | Content-Type to match |

### `raw(options?)`

Parses raw binary bodies into `req.body` as a `Buffer`.

| Option | Default | Description |
|--------|---------|-------------|
| `limit` | `100kb` | Maximum body size |
| `type` | `"application/octet-stream"` | Content-Type to match |
| `verify` | — | As in `json()` |

### `cors(options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `origin` | `"*"` | Must be set, and not to `"*"`, with `credentials`. `"*"`, `true` (reflect), string, RegExp, array, or a function `(origin, req) => string \| boolean` or `(origin, callback)` |
| `methods` | All standard | Allowed HTTP methods |
| `allowedHeaders` | — | Allowed request headers (mirrors request headers if omitted) |
| `exposedHeaders` | — | Headers exposed to the browser |
| `credentials` | `false` | Send `Access-Control-Allow-Credentials` |
| `maxAge` | `600` | Preflight cache duration in seconds |
| `preflightContinue` | `false` | Pass preflight to next handler instead of answering |
| `optionsSuccessStatus` | `204` | Status of preflight answers |

`cors((req, callback) => …)` chooses the options per request.

```ts
// Dynamic origin
app.use(cors({
  origin: (origin, req) => {
    if (ALLOWED.includes(origin)) return origin;
    return false;  // reject
  },
  credentials: true,
}));
```

### `helmet(options?)`

Sets 13 security headers by default. All can be individually disabled or configured:

| Option | Default | Headers set |
|--------|---------|-------------|
| `contentSecurityPolicy` | on | `Content-Security-Policy` with safe defaults |
| `crossOriginEmbedderPolicy` | `"require-corp"` | `Cross-Origin-Embedder-Policy` |
| `crossOriginOpenerPolicy` | `"same-origin"` | `Cross-Origin-Opener-Policy` |
| `crossOriginResourcePolicy` | `"same-origin"` | `Cross-Origin-Resource-Policy` |
| `dnsPrefetchControl` | `"off"` | `X-DNS-Prefetch-Control` |
| `frameguard` | `"sameorigin"` | `X-Frame-Options` |
| `hidePoweredBy` | on | Empties `X-Powered-By` |
| `hsts` | `max-age=15552000; includeSubDomains` | `Strict-Transport-Security` |
| `ieNoOpen` | on | `X-Download-Options: noopen` |
| `noSniff` | on | `X-Content-Type-Options: nosniff` |
| `originAgentCluster` | `"?1"` | `Origin-Agent-Cluster` |
| `permittedCrossDomainPolicies` | `"none"` | `X-Permitted-Cross-Domain-Policies` |
| `referrerPolicy` | `"no-referrer"` | `Referrer-Policy` |
| `xssFilter` | `"0"` | `X-XSS-Protection` |
| `permissionsPolicy` | off | `Permissions-Policy`: `{ features: { camera: [] } }` |

The newer names of the `helmet` package, such as `strictTransportSecurity`, work too. CSP directives may be written `scriptSrc`, contain functions `(req, res) => string`, and extend the default policy with `useDefaults: true`.

```ts
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'", "https://cdn.example.com"],
    },
  },
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  frameguard: { action: "deny" },
  crossOriginEmbedderPolicy: false,  // disable individual option
}));
```

### `rateLimit(options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `windowMs` | `60000` | Time window in ms |
| `limit` or `max` | `100` | Requests per window and client: a number or `(req, res) => number` |
| `message` | `{ error: "Too many requests..." }` | Response body (string or object) |
| `statusCode` | `429` | Response status |
| `headers` or `legacyHeaders` | `true` | Send `X-RateLimit-*` and `Retry-After` headers |
| `standardHeaders` | `false` | IETF headers: `"draft-6"`, `"draft-7"` or `"draft-8"` |
| `skipSuccessfulRequests`, `skipFailedRequests` | `false` | Count only the others |
| `handler` | — | Answer refused requests yourself |
| `ipv6Subnet` | `56` | Count IPv6 clients by network |
| `passOnStoreError` | `true` | Let requests through when the store fails |
| `keyGenerator` | `req.ip` | `(req) => string` — custom key |
| `skip` | — | `(req) => boolean` — return `true` to bypass |
| `store` | in memory | A `RateLimitStore`, or a store for `express-rate-limit`, to share limits between servers |
| `onLimitReached` | — | `(req) => void` — called for every refused request |

Handlers read the numbers from `req.rateLimit`. The returned handler has `.resetKey(key)`, `.reset()` to forget all clients, and `.size`, their number in memory.

Response headers set when `headers: true`: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (seconds until the window ends), `Retry-After` (on rejection).

### `session(options)`

| Option | Default | Description |
|--------|---------|-------------|
| `secret` | required | String or array of strings for HMAC signing. First is active, rest verify old sessions. |
| `name` | `"connect.sid"` | Cookie name |
| `store` | `MemoryStore` | Session store (any `SessionStore`-compatible object) |
| `cookie.maxAge` | `86400000` | Session TTL in ms |
| `cookie.secure` | `false` | HTTPS-only cookie; `"auto"` decides per connection |
| `cookie.httpOnly` | `true` | Not accessible from JS |
| `cookie.sameSite` | `"lax"` | CSRF protection level |
| `cookie.path` | `"/"` | Cookie path |
| `resave` | `true` | Re-save unchanged sessions on every response |
| `saveUninitialized` | `true` | Save new sessions that haven't been modified |
| `rolling` | `false` | Re-send Set-Cookie on every response to extend TTL |
| `unset` | `"keep"` | `"destroy"`: `req.session = null` deletes the stored session |
| `proxy` | as `trust proxy` | Believe `X-Forwarded-Proto` for `secure: "auto"` |
| `genid` | `() => uuid` | Custom session ID generator `(req) => string` |

For most apps set `resave: false` and `saveUninitialized: false`.

**Session methods** — available on `req.session`:

```ts
req.session.userId = 42;                     // auto-persisted
req.session.regenerate(cb?);                 // new ID, data deleted
req.session.destroy(cb?);                    // delete session + clear cookie
req.session.reload(cb?);                     // reload from store
req.session.save(cb?);                       // force-save now
req.session.touch();                         // extend expiry
req.session.flash("error", "Bad password");  // write flash message
req.session.flash("error");                  // read & clear flash message
```

**Session stores:**

```ts
import { MemoryStore, FileStore, fromExpressStore } from "bunway";

// In-memory (development only — warns in production)
const store = new MemoryStore();

// File-based persistence
const store = new FileStore({ path: "./sessions", ttl: 86400000 });

// Wrap any Express-compatible (callback-based) store
const store = fromExpressStore(expressCompatibleStore);

app.use(session({ secret: "s3cr3t", store }));
```

> **Warning**: `MemoryStore` logs a warning in `NODE_ENV=production`. Use `FileStore` on a single server, or a store such as `connect-redis` through `fromExpressStore()`.

### `cookieParser(secretOrOptions?)`

Needed only for signed cookies and a custom `decode`.

```ts
app.use(cookieParser());                         // no signing
app.use(cookieParser("secret"));                 // single secret
app.use(cookieParser(["new-secret", "old-secret"])); // key rotation
app.use(cookieParser({ secret: "s", decode: customDecode }));
```

- **Unsigned cookies** → `req.cookies`
- **Signed cookies** (`s:` prefix) → `req.signedCookies` (value is `false` if tampered)
- **JSON cookies** (`j:` prefix) → automatically parsed back to objects in both `req.cookies` and `req.signedCookies`
- Cookies signed with `s:` are removed from `req.cookies` and moved to `req.signedCookies`

```ts
import { signCookie, unsignCookie } from "bunway";

const signed = signCookie("value", "secret");
const original = unsignCookie(signed, "secret"); // "value" or false
```

### `csrf(options)`

| Option | Default | Description |
|--------|---------|-------------|
| `secret` | _required_ | Signing secret for token generation |
| `cookie.name` | `"_csrf"` | Cookie that stores the token |
| `cookie.secure` | `true` | HTTPS-only |
| `cookie.httpOnly` | `false` | `true` hides the cookie from scripts |
| `cookie.sameSite` | `"strict"` | SameSite attribute |
| `ignoreMethods` | `["GET","HEAD","OPTIONS"]` | Methods that skip CSRF check |
| `headerName` | `"x-csrf-token"` | Request header to read token from |
| `bodyField` | `"_csrf"` | Request body field to read token from |
| `tokenLength` | `32` | Token byte length |
| `getSessionIdentifier` | — | Tie tokens to a session: `(req) => req.sessionID` |
| `skipCsrfProtection` | — | `(req) => boolean` — let a request through |
| `errorConfig` | 403 | `{ statusCode, message, code }` of the error |

`req.csrfToken()` returns the token. Send it in the `x-csrf-token` header or the `_csrf` body field; for the field, put `urlencoded()` or `json()` before `csrf()`.

### `jwt(options)`

Verifies `Authorization: Bearer <token>` JWTs. Needs `secret` or `jwksUri`; with both, `jwksUri` is used.

| Option | Default | Description |
|--------|---------|-------------|
| `secret` | — | HMAC/asymmetric secret, or `(header) => Promise<secret>` |
| `jwksUri` | — | Remote JWKS endpoint (alternative to `secret`) |
| `jwksCacheTtl` | `600000` | JWKS cache lifetime in ms |
| `algorithms` | `["HS256"]` | Accepted algorithms |
| `audience` / `issuer` | — | Required `aud`/`iss` claim value(s) |
| `credentialsRequired` | `true` | Reject requests with no token |
| `getToken` | Bearer header | `(req) => string \| undefined` — custom token extraction |
| `isRevoked` | — | `(payload, token) => Promise<boolean>` |
| `onVerified` | — | `(payload, req) => AuthUser` — transform the verified payload |
| `role` / `scope` | — | Gate the route by role (any-of) or scope (all-of); mismatch → `403` |
| `roleField` / `scopeField` | `role`/`roles`, `scope`/`scopes` | Custom claim names |
| `requestProperty` | `"user"` | Where the verified payload is attached |
| `onExpired` | — | `(req, error) => void` — throw to refuse an expired token |

`jwt({ … }).unless({ path: ["/login"] })` leaves paths out.

Supported asymmetric algorithms: `RS256`/`RS384`/`RS512`, `ES256`/`ES384`/`ES512`, and `PS256`/`PS384`/`PS512` (RSA-PSS).

```ts
import { jwt, jwtSign } from "bunway";

const token = jwtSign({ sub: "alice", role: "admin" }, process.env.JWT_SECRET!, { expiresIn: 3600 });
app.use("/api", jwt({ secret: process.env.JWT_SECRET! }));
```

[Full documentation →](https://bunway.jointops.dev/middleware/jwt.html)

### `passportInitialize(passport)` / `passportSession(passport)` / `passportAuthenticate(passport, strategy, options?)`

Adapters for the real `passport` npm package — strategies work unchanged. `passportInitialize()` must run before `passportAuthenticate()`; `passportSession()` (after `session()`) restores `req.user` from a saved session.

```ts
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { passportInitialize, passportAuthenticate } from "bunway";

passport.use(new LocalStrategy((username, password, done) => { /* ... */ }));
app.use(passportInitialize(passport));
app.post("/login", passportAuthenticate(passport, "local", { session: false }), (req, res) => {
  res.json({ id: req.user?.id });
});
```

Adds `req.login()`, `req.logout()`, `req.isAuthenticated()` and `req.isUnauthenticated()`. Other session data always survives a logout, as with Passport's `keepSessionInfo: true`.

[Full documentation →](https://bunway.jointops.dev/middleware/passport.html)

### `tokenVault(options)`

Issues short-lived access tokens and rotating, single-use refresh tokens with reuse detection. Not Express-style middleware — returns a `{ issue, rotate, revoke, revokeAll }` object you call from your own routes.

| Option | Default | Description |
|--------|---------|-------------|
| `accessSecret` / `refreshSecret` | _required_ | ≥ 32 characters each, and different |
| `accessExpiresIn` / `refreshExpiresIn` | _required_ | Lifetimes in seconds |
| `store` | `new VaultMemoryStore()` | Custom `VaultStore` (Redis/DB for production) |
| `cookie` | — | If set, refresh tokens are managed as an httpOnly cookie instead of returned in the body |
| `revokeOnReuse` | `true` | End the whole login when a used refresh token comes back |
| `onReuse` | — | `(familyId, req?) => void` — fires when a consumed refresh token is replayed |

```ts
import { tokenVault } from "bunway";

const vault = tokenVault({
  accessSecret: process.env.ACCESS_SECRET!,
  refreshSecret: process.env.REFRESH_SECRET!,
  accessExpiresIn: 900,
  refreshExpiresIn: 604800,
});

const { accessToken, refreshToken } = await vault.issue({ sub: "alice" });
```

[Full documentation →](https://bunway.jointops.dev/middleware/token-vault.html)

### `compression(options?)`

Compresses text, JSON, Buffers, files and streams that you send through `res`. Returned `Response` objects are not compressed. Encoding priority: `br` (Brotli) → `gzip` → `deflate`.

| Option | Default | Description |
|--------|---------|-------------|
| `level` | `6` | Compression level for gzip and deflate (0–9) |
| `threshold` | `1024` | Minimum size: bytes, or `"1kb"` |
| `filter` | compressible types | `(req, res) => boolean` or `(contentType) => boolean` |
| `brotli` | on | `{ quality }`, or `false` to leave it out |
| `enforceEncoding` | — | Encoding for clients without `Accept-Encoding` |

### `logger(format?, options?)`

Request logger with Morgan's formats. Writes one line when the response is finished. A second `logger()` in the same app is ignored.

**Predefined format names:** `combined`, `common`, `dev`, `short`, `tiny`

**Format tokens:** `:method`, `:url`, `:path`, `:status`, `:response-time`, `:content-length`, `:date`, `:referrer`, `:user-agent`, `:remote-addr`, `:remote-user`, `:http-version`, `:total-time`, `:pid`, `:req[header]`, `:res[header]`. `:date[iso]` and `:response-time[1]` take an argument. `logger.token(name, fn)` and `logger.format(name, format)` add your own.

| Option | Default | Description |
|--------|---------|-------------|
| `skip` | — | `(req, res) => boolean` — return `true` to skip logging |
| `stream` | `console.log` | Object with `.write(msg)` — write to file, etc. |
| `immediate` | `false` | Log on request instead of response |
| `useAppLogger` | `false` | Use `app.getLogger()` instead of `stream` |

```ts
// Custom format function
app.use(logger((tokens, req, res, meta) => {
  return `${req.method} ${req.path} ${res.statusCode} ${meta.responseTime.toFixed(2)}ms`;
}));

// Skip health checks
app.use(logger("combined", { skip: (req) => req.path === "/health" }));

// Write to file
app.use(logger("combined", {
  stream: createWriteStream("access.log", { flags: "a" }), // from "node:fs"
}));
```

`dev` format adds ANSI colour-coded status codes when writing to a TTY.

### `timeout(ms, options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `statusCode` | `408` | Status code on timeout |
| `message` | `"Request Timeout"` | String or JSON object body |
| `respond` | `true` | If `false`, sets `req.timedout` but does not send a response |
| `skip` | — | `(req) => boolean` — bypass timeout for certain requests |

Sets `req.timedout = true` when the timer fires. The handler keeps running: check the flag to stop early.

### `upload`

Reads multipart/form-data with the methods of `multer`, into memory by default. Errors are answered directly as JSON, with 400 or 413; they do not reach your error middleware.

```ts
// Default (memory storage)
upload.single("avatar")       // req.file
upload.array("photos", 5)     // req.files (array), 10 files by default
upload.fields([{ name: "avatar", maxCount: 1 }, { name: "docs", maxCount: 3 }])
upload.none()                 // fields only, reject any file
upload.any()                  // accept all files, req.files (array)

upload({ dest: "./uploads" }) // onto disk, under random names

// Custom storage/limits
const multer = upload({ storage: diskStorage({ destination: "./uploads" }), limits: { fileSize: 5 * 1024 * 1024 } });
app.post("/upload", multer.single("file"), handler);
```

**Storage engines:**

```ts
import { memoryStorage, diskStorage } from "bunway";

// Memory — req.file.buffer contains the data
const mem = memoryStorage();

// Disk — req.file.path, req.file.filename, req.file.destination
const disk = diskStorage({
  destination: "./uploads",                // or (req, file, cb) => cb(null, dir)
  filename: (req, file, cb) => cb(null, crypto.randomUUID()),
});
```

**Upload limits:**

| Limit | Default | Description |
|-------|---------|-------------|
| `fileSize` | 10 MB | Max file size in bytes |
| `files` | 10, or `maxCount` | Max number of files |
| `fields` | 100 | Max number of non-file fields |
| `fieldSize` | 1mb | Max field value size |
| `fieldNameSize` | 100 | Max field name length |
| `parts` | unlimited | Max total parts (files + fields) |

**Custom file filter:**

```ts
const multer = upload({
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new Error("Images only"), false);
  },
});
```

### `validate(schema, options?)`

Validation for `body`, `query`, and `params`, with a Zod, Valibot or ArkType schema or with rule objects.

```ts
import { z } from "zod";

app.post("/users/:id", validate({ body: z.object({ email: z.email(), age: z.coerce.number() }) }), (req, res) => {
  req.body.age;  // number, parsed
  req.params.id; // string, from the path
});
```

Any [Standard Schema](https://standardschema.dev) library works. Handlers get the parsed values.

**Field rules:**

| Rule | Description |
|------|-------------|
| `required` | Field must be present and non-empty |
| `type` | `"string"`, `"number"`, `"integer"`, `"boolean"`, `"email"`, `"url"`, `"uuid"` |
| `min` / `max` | Min/max length (strings) or value (numbers) |
| `pattern` | RegExp the value must match |
| `enum` | Array of allowed values |
| `custom` | `(value, req) => boolean \| string \| Promise<...>` |
| `message` | Override default error message |
| `trim` | Trim whitespace before validation |
| `toLowerCase` | Lowercase before validation |
| `toNumber` | Convert string to number before validation |

**Validation options:**

| Option | Default | Description |
|--------|---------|-------------|
| `abortEarly` | `false` | Stop on first error |
| `statusCode` | `422` | HTTP status for errors |
| `errorFormatter` | `(errors) => ({ errors })` | Custom error response shape |
| `onError` | — | `(errors, req, res, next) => void` — full error control |

### `originCheck(options?)`

CSRF protection without tokens: refuses requests that another site caused in a visitor's browser. `origin` lists other origins that may send requests.

### `ipFilter(options)`

```ts
app.use("/admin", ipFilter({ allow: ["10.0.0.0/8", "loopback"] })); // or deny: [...]
```

### `trailingSlash(mode?)`

Redirects `/about/` to `/about`, or with `"add"` the other way round.

### `detectLanguage(options)`

`detectLanguage({ languages: ["en", "de"] })` sets `req.language` from `?lang=`, a cookie or `Accept-Language`.

### `hpp(options?)`

Protects against HTTP Parameter Pollution.

| Option | Default | Description |
|--------|---------|-------------|
| `whitelist` | `[]` | Parameter names that may have multiple values |
| `checkQuery` | `true` | Sanitize `req.query` |
| `checkBody` | `true` | Sanitize `req.body` |
| `checkBodyOnlyForContentType` | every type | Such as `"urlencoded"`, so that lists in JSON stay lists |

The last value is kept. The original lists are in `req.locals.queryPolluted` and `req.locals.bodyPolluted` for inspection.

### `responseTime(options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `header` | `"X-Response-Time"` | Header name |
| `digits` | `3` | Decimal places |
| `suffix` | `true` | Append `ms` to the value |

`responseTime((req, res, time) => …)` hands you the time instead.

### `serverTiming(options?)`

`res.startTime("db")`, `res.endTime("db")` and `res.setMetric(name, ms)` fill the `Server-Timing` header.

| Option | Default | Description |
|--------|---------|-------------|
| `enabled` | outside production | `true`, `false` or `(req, res) => boolean` |
| `total` | `true` | Add the time of the whole request |
| `precision` | `1` | Decimal places |

### `requestId(options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `header` | `"X-Request-Id"` | Header to read/write |
| `generator` | `crypto.randomUUID` | Custom ID generator `() => string` |
| `setHeader` | `true` | Write the ID to the response header |

If the incoming request already has the header, its value is used. Clients can send any value.

### `methodOverride(options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `getter` | `"X-HTTP-Method-Override"` | Header name, query/body field, or `(req, res) => string \| undefined` |
| `methods` | `["POST"]` | Methods that may be overridden, or `null` for all |

The new method can be any that Node knows, except `CONNECT` and `TRACE`.

The `getter` string is checked in order: request header → query parameter → request body field.

### `serveStatic(root, options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `index` | `"index.html"` | Directory index file(s), or `false` to disable |
| `extensions` | `[]` | Try these extensions for extensionless URLs (e.g. `["html"]`) |
| `dotfiles` | `"ignore"` | `"allow"`, `"deny"`, or `"ignore"` |
| `maxAge` | `0` | `Cache-Control max-age` in ms, or `"1d"` |
| `cacheControl` | `true` | Send `Cache-Control` |
| `acceptRanges` | `true` | Answer `Range` requests |
| `setHeaders` | — | `(res, path, stat) => void` — change the headers of a file |
| `immutable` | `false` | Add `immutable` to `Cache-Control` |
| `etag` | `true` | Generate and validate `ETag` |
| `lastModified` | `true` | Set and validate `Last-Modified` |
| `fallthrough` | `true` | Pass to `next()` on 404 instead of responding |
| `redirect` | `true` | Redirect `/dir` to `/dir/` |
| `statCacheTtl` | `5000` | How long to remember file details, in ms. Set `0` to disable. |

Paths and symlinks that leave the directory are not served. `Range` requests are answered.

### `favicon(path, options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `maxAge` | `86400000` | Cache-Control max-age in ms (default 1 day) |

The favicon is read into memory at startup. `If-None-Match` / ETag cache validation is handled automatically. HEAD requests are supported.

### `errorHandler(options?)`

Error handling middleware. Register it after your routes, as in Express.

| Option | Default | Description |
|--------|---------|-------------|
| `log` | — | `false`, or `(error, text, req, res) => void` |
| `development` | `env` setting is not `"production"` | Include stack trace and request info |
| `includeStack` | `false` | Always include stack trace |
| `showRequestInfo` | `false` | Include `method`, `path` and `timestamp` in response |
| `logger` | — | `(error, req) => void` custom logging function |
| `useAppLogger` | `false` | Use `app.getLogger()` for error logging |

When `development` is `true` and output is a TTY, errors are printed with ANSI colour-coded stack traces.

`HttpError` status, headers and body are used, and `err.status` on other errors. In production the message of a 5xx error is replaced by the standard text, unless the error has `expose: true`.

```ts
app.use(errorHandler());

// Custom logger
app.use(errorHandler({
  logger: (err, req) => myLogger.error(err.message, { path: req.path }),
}));
```

### `sse(options?)`

| Option | Default | Description |
|--------|---------|-------------|
| `heartbeatInterval` | `15000` | Ping interval in ms. Set `0` to disable. |

Sets `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`, `X-Accel-Buffering: no`.

Adds `res.sendEvent(event, data, id?)` to the response object. The heartbeat stops when the client leaves; stop your own timers with `res.on("close", …)`.

```ts
app.get("/events", sse(), (req, res) => {
  res.sendEvent("message", { text: "hello" });
  res.sendEvent("update", { id: 1 }, "evt-1");  // with event ID
  // connection stays open until client disconnects or res.end()
});
```

---

## Routing

### Basic Routes

```ts
app.get("/users", listUsers);
app.post("/users", createUser);
app.put("/users/:id", updateUser);
app.delete("/users/:id", deleteUser);
app.patch("/users/:id", patchUser);
app.options("/users", optionsHandler);
app.head("/users", headHandler);
app.all("/health", healthCheck);
```

### Regex Routes

```ts
// Match any path ending in /fly
app.get(/\/fly$/, (req, res) => {
  res.send("matched!");
});

// Named capture groups become req.params
app.get(/\/users\/(?<id>\d+)/, (req, res) => {
  res.json({ userId: req.params.id });
});
```

### Chainable Routes

```ts
app.route("/users")
  .get(listUsers)
  .post(requireAuth, createUser);

app.route("/users/:id")
  .get(getUser)
  .put(requireAuth, updateUser)
  .delete(requireAuth, requireAdmin, deleteUser);
```

### Sub-Routers & Mounting

```ts
import { Router } from "bunway";

const api = Router();
api.get("/health", (req, res) => res.json({ ok: true }));
api.get("/users", listUsers);

app.use("/api", api);

// Array paths — mount on multiple prefixes
app.use(["/v1", "/v2"], api);
```

### Route Groups

```ts
// Inline group — no separate Router variable needed
app.group("/admin", (router) => {
  router.get("/dashboard", dashboardHandler);
  router.get("/users", adminUsersHandler);
});

// Group with shared middleware
app.group("/api", { middleware: [authenticate] }, (router) => {
  router.get("/profile", profileHandler);
});
```

### Param Inheritance

```ts
const posts = Router({ mergeParams: true });

posts.get("/", (req, res) => {
  // req.params.userId inherited from parent
  res.json({ userId: req.params.userId });
});

app.use("/users/:userId/posts", posts);
// GET /users/42/posts → { "userId": "42" }
```

### Dynamic Mount Prefix

```ts
const comments = Router({ mergeParams: true });
comments.get("/", (req, res) => {
  // req.params.postId from the parent
  res.json(req.params);
});
app.use("/posts/:postId/comments", comments);
```

### Route Parameter Pre-processing

```ts
// Called once per request per param name, before route handlers
app.param("userId", async (req, res, next, value, name) => {
  req.locals.user = await db.users.find(value);
  if (!req.locals.user) return res.status(404).json({ error: "Not Found" });
  next();
});

app.get("/users/:userId", (req, res) => {
  res.json(req.locals.user);  // already loaded by param handler
});
```

### Sub-App Mounting

```ts
const admin = bunway();
admin.get("/dashboard", (req, res) => {
  res.json({
    mountpath: admin.mountpath,  // "/admin"
    fullPath: admin.path(),      // "/admin", with the paths of parent apps
  });
});

app.use("/admin", admin);
```

### Skip Signals

```ts
// next("route") — skip remaining handlers on the current route
app.get("/users/:id",
  (req, res, next) => {
    if (req.params.id === "me") return next("route");
    next();
  },
  (req, res) => res.json({ type: "user" })
);
app.get("/users/:id", (req, res) => res.json({ type: "me" }));

// next("router") — skip the rest of this router entirely
router.use((req, res, next) => {
  if (!req.headers.authorization) return next("router");
  next();
});
```

### Debugging Routes

```ts
// Print all registered routes (coloured by method in TTY)
app.printRoutes();
// GET    /
// GET    /users
// POST   /users
// GET    /users/:id
// WS     /chat

// Programmatic access
const routes = app.getRegisteredRoutes();
// [{ method: 'GET', path: '/', fullPath: '/' }, ...]
```

### Content Negotiation

```ts
app.get("/data", (req, res) => {
  // RFC 7231 quality-value parsing — picks the best match
  const best = req.accepts("json", "html", "xml");

  res.format({
    json: () => res.json({ data: "value" }),
    html: () => res.send("<p>value</p>"),
    default: () => res.status(406).send("Not Acceptable"),
  });
});
```

### Cache Validation & Range Requests

```ts
app.get("/data", (req, res) => {
  res.set("ETag", '"v1"');
  if (req.fresh) return res.status(304).end();
  res.json({ data: "expensive computation" });
});

// sendFile answers Range requests: 200, 206 or 416
app.get("/video/:id", async (req, res) => {
  // With a path from the client, always set root: nothing outside it is sent
  await res.sendFile(req.params.id, { root: "./videos", maxAge: 3600000 });
});
```

### HTTPS / TLS

```ts
app.listen({
  port: 443,
  tls: {
    cert: await Bun.file("cert.pem").text(),
    key: await Bun.file("key.pem").text(),
    ca: await Bun.file("ca.pem").text(),   // optional
  },
});
```

### Graceful Shutdown

```ts
process.on("SIGTERM", async () => {
  await app.close(); // waits for running requests, closes WebSockets
  process.exit(0);
});
```

### WebSockets

```ts
// Basic WebSocket
app.ws("/chat", {
  open(ws) { ws.send("connected"); },
  message(ws, msg) { ws.send(`echo: ${msg}`); },
  close(ws, code, reason) { /* cleanup */ },
  drain(ws) { /* backpressure */ },
});

// WebSocket with middleware
app.ws("/secure", authenticate, rateLimiter, {
  open(ws) { ws.send("authenticated"); },
  message(ws, msg) { /* ... */ },
});

// WebSocket params
app.ws("/rooms/:roomId", {
  open(ws) {
    const { roomId } = ws.data.params;
    ws.subscribe(roomId);
  },
  message(ws, msg) {
    ws.publish(ws.data.params.roomId, msg);
  },
});
```

---

## Error Handling

### `HttpError`

Throw an `HttpError` in a handler or middleware, also an `async` one:

```ts
import { HttpError, isHttpError } from "bunway";

app.get("/admin", (req, res, next) => {
  if (!req.session.isAdmin) {
    throw new HttpError(403, "Forbidden");
  }
  res.json({ ok: true });
});

// Custom body and headers
throw new HttpError(422, "Validation failed", {
  body: { errors: [{ field: "email", message: "Invalid" }] },
  headers: { "X-Request-Id": req.id },
});

// Error guard
if (isHttpError(err)) {
  res.status(err.status).json({ error: err.message });
}
```

### Error Middleware

```ts
// 4-argument signature — Express error handler pattern
app.use((err, req, res, next) => {
  if (isHttpError(err)) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "Internal Server Error" });
});

// Or use the built-in errorHandler
app.use(errorHandler());
```

---

## Template Rendering

Install an engine that supports Express, such as `ejs` or `pug`, and name it:

```ts
app.set("view engine", "ejs"); // loads the package "ejs"

app.get("/", (req, res) => {
  res.render("home", { title: "Welcome" });
});
```

Register any other engine yourself:

```ts
import { Eta } from "eta";

const eta = new Eta();

app.set("view engine", "eta");
app.set("views", "./views");

app.engine("eta", (path, options, callback) => {
  Bun.file(path).text()
    .then((template) => eta.renderStringAsync(template, options))
    .then((html) => callback(null, html), callback);
});

// app.locals is merged into every render call
app.locals.siteName = "My App";
app.locals.year = new Date().getFullYear();

app.get("/", (req, res) => {
  res.render("home", { title: "Welcome" });
});
```

---

## App Locals & Request Locals

```ts
// app.locals — available in every request handler and template render
app.locals.version = "1.0.0";

// res.locals — per-request, available in middleware chain and templates
app.use((req, res, next) => {
  res.locals.userId = req.session.userId;
  next();
});

// req.locals — per-request, no special framework meaning
app.use((req, res, next) => {
  req.locals.startedAt = Date.now();
  next();
});
```

---

## Trust Proxy

Configure `trust proxy` to correctly resolve `req.ip`, `req.protocol`, and `req.hostname` behind a reverse proxy:

```ts
app.set("trust proxy", 1);                  // one proxy in front of the app; req.ip is the address it reported
app.set("trust proxy", true);               // trust all: clients can fake their address
app.set("trust proxy", "loopback");         // 127.x.x.x, ::1
app.set("trust proxy", "linklocal");        // 169.254.x.x, fe80:
app.set("trust proxy", "uniquelocal");      // 10.x, 172.16–31.x, 192.168.x, fc00::/7
app.set("trust proxy", "2001:db8::/32");   // a range
app.set("trust proxy", ["10.0.0.1", "192.168.1.0/24"]); // array
app.set("trust proxy", (ip, i) => i < 2);  // function: i = hop distance from the app (0 = socket peer)
```

Ranges work for IPv4 and IPv6.

---

## Custom Logging

Inject a custom logger (Pino, Winston, etc.) via the `"logger"` app setting. Any object matching the `BunWayLogger` interface is accepted:

```ts
import pino from "pino";

const log = pino();

app.set("logger", {
  info: (msg, meta) => log.info(meta, msg),
  warn: (msg, meta) => log.warn(meta, msg),
  error: (msg, meta) => log.error(meta, msg),
  debug: (msg, meta) => log.debug(meta, msg),
});

// Then enable logger middleware to use it
app.use(logger("combined", { useAppLogger: true }));
app.use(errorHandler({ useAppLogger: true }));
```

---

## Architecture

### Request Flow

```
Client Request
    │
    ▼
┌──────────────────────────────────────┐
│            Bun.serve()               │
│            (native HTTP)             │
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│          BunWayApp.handle()          │
│  - Wraps into BunRequest/BunResponse │
│  - Sets cross-refs (req.res, res.req)│
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│   Router: middleware and routes      │
│  - in the order of registration      │
│  - static, :param and RegExp paths   │
│  - Sub-routers with mergeParams      │
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│       Middleware or handler          │
│     (req, res, next) => { ... }      │
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│    BunResponse → native Response     │
│  (headers merged, body serialized)   │
└──────────────────────────────────────┘
```

### Key Design Decisions

- **Built on Bun's own APIs** — `Bun.serve()`, `Bun.file()`, native `Request`/`Response`
- **Mutable response pattern** — `BunResponse` collects headers/status/body, builds native `Response` at the end
- **Files from disk** — `res.sendFile()` and `serveStatic()` hand a `Bun.file()` to Bun instead of reading it into memory
- **Order as in Express** — the first registered route that matches runs, whatever its kind
- **Range request support** — `res.sendFile()` automatically handles `Range` headers (206 Partial Content)
- **405 Method Not Allowed** — Router distinguishes "path exists, wrong method" from "path not found"
- **Auto ETag** — Weak ETag for `200` text and JSON responses (`etag` setting)

### Project Structure

```
src/
├── index.ts              # Public exports & factory function
├── types.ts              # Shared TypeScript types
├── core/
│   ├── app.ts            # BunWayApp — Bun.serve integration, dispatch
│   ├── router.ts         # Router — route matching, sub-routers, groups
│   ├── request.ts        # BunRequest — Express-compatible request object
│   ├── response.ts       # BunResponse — mutable response builder
│   ├── route.ts          # Chainable route definitions
│   ├── fast-matcher.ts   # Finds the routes for a path
│   ├── path-pattern.ts   # Compiles path patterns
│   ├── route-params.ts   # Types of req.params from the path
│   ├── header-view.ts    # req.headers as object and Headers
│   ├── node-request.ts   # req as a Node stream, req.socket
│   ├── node-server.ts    # http.createServer(app)
│   ├── view.ts           # Finds and loads template engines
│   ├── error-page.ts     # HTML errors of express mode
│   ├── node-compat.ts    # Node request/response members that packages use
│   └── errors.ts         # HttpError class + isHttpError guard
├── utils/
│   ├── content-negotiation.ts  # RFC 7231 quality-value parsing
│   ├── crypto.ts               # HMAC signing, ETag generation
│   ├── mime.ts                 # MIME type lookup
│   ├── path.ts                 # Path containment checks
│   ├── body.ts, compress.ts    # Decompressing bodies, compressing responses
│   ├── trust-proxy.ts, ip.ts   # Client addresses and ranges
│   ├── range.ts                # Range header
│   ├── options.ts, unless.ts   # Warnings about unknown options, jwt().unless()
│   ├── size.ts, duration.ts    # "10mb", "1d"
│   ├── reported-promise.ts     # Reports errors of sendFile() and render()
│   ├── qs.ts                   # Nested query and form parsing
│   ├── standard-schema.ts      # Zod, Valibot and ArkType support
│   ├── url.ts                  # Pathname extraction
│   └── index.ts                # Util re-exports
└── middleware/
    ├── body-parser.ts    # json(), urlencoded(), text(), raw()
    ├── cors.ts           # CORS middleware
    ├── static.ts         # Static file serving
    ├── cookie-parser.ts  # Cookie parsing + signed cookies
    ├── session.ts        # Session management (MemoryStore, FileStore)
    ├── logger.ts         # Request logging (morgan-compatible)
    ├── csrf.ts           # CSRF protection
    ├── helmet.ts         # Security headers (CSP, HSTS, etc.)
    ├── compression.ts    # Response compression (br/gzip/deflate)
    ├── rate-limit.ts     # Rate limiting
    ├── upload.ts         # File uploads (multipart)
    ├── timeout.ts        # Request timeout
    ├── hpp.ts            # HTTP Parameter Pollution protection
    ├── validation.ts     # Request validation
    ├── favicon.ts        # Serve favicon.ico with ETag caching
    ├── method-override.ts # PUT/DELETE/PATCH from HTML forms
    ├── origin-check.ts  # CSRF protection without tokens
    ├── ip-filter.ts     # Allow or refuse client addresses
    ├── server-timing.ts # Server-Timing header
    ├── trailing-slash.ts # One address per page
    ├── detect-language.ts # req.language
    ├── request-id.ts     # X-Request-Id generation
    ├── response-time.ts  # X-Response-Time header
    ├── sse.ts            # Server-Sent Events with heartbeat
    ├── error-handler.ts  # Error handling middleware
    ├── jwt.ts            # JWT verification, jwtSign(), jwtDecode()
    ├── passport.ts       # Passport.js adapters (initialize/session/authenticate)
    └── token-vault.ts    # Access/refresh token issuance with rotation
```

---

## TypeScript

`req.params` is typed from the path, and `req.body`, `req.query` and `req.params` from a schema in `validate()`. These types are exported:

```ts
import type {
  Handler,            // (req, res, next) => …
  ErrorHandler,       // (err, req, res, next) => …
  NextFunction,       // (err?: unknown) => void
  RouterOptions,      // { caseSensitive?, strict?, mergeParams? }
  ListenOptions,      // { port?, hostname?, tls?, idleTimeout?, maxRequestBodySize?, … }
  TlsOptions,         // { key, cert, ca?, passphrase? }
  CookieOptions,      // { domain?, expires?, httpOnly?, maxAge?, path?, sameSite?, secure?, signed? }
  SendFileOptions,    // { maxAge?, root?, headers?, dotfiles?, lastModified?, cacheControl?, immutable?, acceptRanges? }
  BunWayOptions,      // RouterOptions & { settings? }
  BunWayLogger,       // { info, warn, error, debug? }
  WebSocketHandlers,  // { open?, message?, close?, drain? }
  BunWebSocket,       // ServerWebSocket<WebSocketData>
  RangeResult,        // RangeSpec[] & { type } | -1 | -2
  RangeSpec,          // { start: number; end: number }
  UploadedFile,       // { fieldname, originalname, encoding, mimetype, size, buffer?, path?, ... }

  // Middleware option types
  JsonOptions, UrlencodedOptions, TextOptions, RawOptions, BodyType,
  CorsOptions, StaticOptions, CookieParserOptions, CompressionOptions,
  HelmetOptions, RateLimitOptions, RateLimitStore, CsrfOptions,
  SessionOptions, SessionStore, SessionData, Session, FileStoreOptions, LegacySessionStore,
  LoggerOptions, FormatFn, TokenFn, RequestMeta, TokenRegistry,
  UploadOptions, UploadLimits, DiskStorageOptions, FieldSpec, StorageEngine, UploadInstance,
  TimeoutOptions, HppOptions,
  ValidationSchema, ValidationOptions, ValidationError, FieldRule, ValidationSource,
  SseOptions, ResponseTimeOptions, RequestIdOptions, MethodOverrideOptions, FaviconOptions,
  ErrorHandlerOptions, HttpErrorOptions,

  // Auth-related types (jwt, passport, token-vault)
  AuthUser, JwtOptions, JwtPayload, JwtHeader, JwtAlgorithm,
  VaultStore, VaultEntry, TokenVaultOptions, TokenPair, TokenVault,
} from "bunway";
```

The constant `BUNWAY_DEFAULT_PORT` (value: `3000`) is also exported.

---

## Testing

```
bun test         # 2,700+ tests
bun run compat   # the same requests against bunWay and Express 5
```

Test categories:
- **Unit tests** — Every method on BunRequest, BunResponse, Router, and all middleware
- **Integration tests** — Full HTTP round-trips through `Bun.serve()`
- **Acceptance tests** — End-to-end feature validation
- **Express compatibility tests** — Behaviour that Express code relies on

```bash
bun test                    # Run all tests
bun test tests/unit         # Unit tests only
bun test tests/integration  # Integration tests only
bun test tests/acceptance   # Acceptance tests only
bun test --watch            # Watch mode
```

---

## Development

```bash
git clone https://github.com/JointOps/bunway.git
cd bunway
bun install

bun test              # Run tests
bun run typecheck     # TypeScript validation
bun run build         # Compile to dist/
bun run docs:dev      # Run docs locally
bun run benchmark     # Performance benchmarks
```

---

## Contributing

bunWay is open source and community-driven. All contributions are welcome.

**Guidelines:**
1. No runtime dependencies
2. Every change comes with a test
3. Behave like Express, unless there is a good reason
4. Strict TypeScript, `any` only where it cannot be avoided

See [CONTRIBUTING.md](./CONTRIBUTING.md).

---

## Documentation

| Resource | Link |
|----------|------|
| Getting Started | [bunway.jointops.dev/guide/getting-started](https://bunway.jointops.dev/guide/getting-started.html) |
| Express Migration | [bunway.jointops.dev/guide/express-migration](https://bunway.jointops.dev/guide/express-migration.html) |
| Request & Response | [bunway.jointops.dev/guide/request-response](https://bunway.jointops.dev/guide/request-response.html) |
| Middleware Reference | [bunway.jointops.dev/middleware](https://bunway.jointops.dev/middleware/index.html) |
| API Reference | [bunway.jointops.dev/api](https://bunway.jointops.dev/api/index.html) |

---

## License

MIT © [JointOps](https://jointops.dev)

---

[Documentation](https://bunway.jointops.dev/) · [GitHub](https://github.com/JointOps/bunway) · [npm](https://www.npmjs.com/package/bunway) · [Discord](https://discord.gg/fTF4qjaMFT) · [Discussions](https://github.com/JointOps/bunway/discussions)

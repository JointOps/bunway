# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - Unreleased

Requires Bun 1.4.0 or later. **Move authentication before protected routes and mounts before upgrading.** See the [1.x migration guide](docs/guide/upgrade.md).

**This release fixes security vulnerabilities in 1.1.0 and earlier. Please upgrade, and read Breaking first.**

### Security
- `res.sendFile()`, `res.download()` and `res.render()` without `await` or `return`: a missing file gives `404` or reaches your error handler. It ended the process
- **`router`**: `app.use()` middleware, with or without a path, now runs before sub-routers and groups mounted after it; previously an auth check on the parent was skipped for their routes
- **`router`**: callback-style middleware is waited for, and a `Response` returned from middleware ends the request; previously the handler ran anyway
- **`router`**: middleware with a path runs in registration order, before static files registered after it, and also matches encoded or doubled-slash forms of its path
- **WebSocket**: upgrades run the path, router and group middleware that guards their route
- **`static`**, **`res.sendFile`**: the `dotfiles` option covers files inside dot directories such as `/.git/config`
- **`res.sendFile`**: `root` is a boundary; `../` and absolute paths can no longer leave it
- **`static`**: symlinks leading out of the root are also refused when found through `index` or `extensions`
- **`trust proxy`**: the hop count starts at the socket peer, as in Express, and forwarded headers from an untrusted peer are ignored; previously clients could choose their own `req.ip`
- **`body-parser`**: `json()`, `urlencoded()` and `text()` take a `limit` such as `"10mb"`. A string used to switch the limit off
- **`body-parser`**: bodies are rejected once they pass the limit instead of being buffered first
- **`upload`**: part headers are capped at 16 KB; files already written are removed when a later part fails
- **`session`**: a failing store no longer ends the process
- **`passport`**: the session id changes on login and logout
- **`jwt`**: rejects malformed headers, non-numeric `exp`/`nbf`, and HMAC tokens checked against a PEM public key
- **`csrf`**: also checks the original method when `methodOverride` changed it
- **Example app**: `multer` 1.x is replaced by 2.5 with `fieldArrayIndexLimit`. bunWay's own `upload()` does not have that flaw
- **`sse`**, **`res.cookie`**, **`res.attachment`**: values can no longer inject fields, attributes or parameters

### Performance

The 2.0.0 candidate indexes common parameterized routes, reduces per-request allocations, shortens synchronous `next()` handling and avoids intermediate header copies for simple JSON responses. Dynamic route throughput rose 48.8% against the previous PR build on macOS. [See the workloads and platform variation](benchmark/README.md#performance).

### Breaking
- **Order**: middleware and routes run in the order you write them, as in Express. Middleware registered after a route no longer runs for that route. **If you call `app.use(auth)` after the routes it protects, move it above them, or those routes are open**
- **`cors`**: `credentials: true` without an explicit `origin` throws. Use a list of origins, and avoid `origin: true`, which permits every origin
- **`errorHandler()`** and unhandled errors: in production the message of a 5xx error is replaced by the standard text and logged, unless the error has `expose: true`. `err.status` is used for the status
- **`tokenVault`**: equal secrets throw. A reused refresh token ends the whole login; `revokeOnReuse: false` restores the old behaviour
- **`upload`**: at most 10 MB per file, 10 files (or your `maxCount`) and 100 fields by default. More gives `413`; set `limits` to change it
- **`req.query`**: only holds the parameters. `Object.keys(req.query)` lists them, and a parameter called `size` or `sort` is a value, not a `URLSearchParams` method. `get()`, `getAll()` and `has()` always work
- **`hpp`**: `req.query.get("a")` gives the last value, the same as `req.query.a`. It gave the first
- **`urlencoded`**: repeated fields become arrays, and `extended: true` builds nested objects
- Paths ignore case unless you set `"case sensitive routing"`
- `*name` in a path gives an array of segments, as in Express 5
- `req.params` values are decoded, and a malformed escape gives `400`
- A handler that never answers no longer produces an empty `200`. The request waits, and development mode logs a warning after 5 seconds
- An invalid header or status code (`res.set("X", "a\nb")`, `res.status(1000)`) throws in the handler, where it reaches your error handler
- `res.redirect()` and `res.location()` encode characters that may not appear in a URL
- `next("route")` in middleware is a plain `next()`, as in Express
- `res.json()` sends `application/json; charset=utf-8`
- `res.send()` of a number or boolean sends JSON, as in Express 5. It sent `text/plain`
- A conditional `GET` whose `ETag` matches gets `304`
- **`static`**: `maxAge` is in milliseconds, as documented and as in Express. It was read as seconds: multiply your value by 1000 if you had adjusted it
- **`logger`**: the line is written when the response is finished, not while the handler runs
- `app.close()` waits for running requests and closes WebSockets with code `1001`. An open event stream keeps it waiting; `app.server.stop(true)` ends everything at once
- **`static`**: a directory without a trailing slash redirects with `301`; `redirect: false` turns it off
- `/.well-known` is a dot directory and is no longer served by default; mount it separately (see the static docs)
- `trust proxy: 1` behind a single proxy now gives the last `X-Forwarded-For` address. If the number had been raised to compensate, set it to the real number of proxies
- `app.use("/api", …)` matches whole segments, so it no longer applies to `/apikeys`
- `res.render()` with a callback no longer sends the page, as in Express: call `res.send(html)` in the callback. Without one it sends `text/html; charset=utf-8`
- **`rateLimit`**: IPv6 clients are counted by their `/56` network. `ipv6Subnet: false` counts single addresses
- **`compression`**: also compresses Buffers, files and streams. Exclude paths with `filter`, or send `Cache-Control: no-transform`
- **`jwt`**: errors are named `UnauthorizedError` and have a `code`, as in `express-jwt`
- **`errorHandler`**: whether details are shown depends on the app's `env` setting, by default `NODE_ENV`
- `res.sendFile()` sends an `ETag`, and answers a list of ranges with the whole file
- About 50 file types that were sent as `application/octet-stream` get their own type
- A path pattern with a back reference such as `\1` throws. Use a RegExp
- Returning the same `Response` object for a second request gives `500` with an explanation in the log. It sent an empty answer. Return `response.clone()`
- A misspelled middleware option is reported in the log once

### Added
- **Node compatibility**: `req` is a Node stream with a `socket`, `res` accepts `pipe()`, and an app works with `http.createServer(app)`. `multer`, `http-proxy-middleware`, `socket.io`, `supertest` and others now run
- **Express mode**: `app.enable("express mode")` switches the deliberate differences to the behaviour of Express: `404` for a wrong method, HTML error pages, the 100 KB body limit, `X-Powered-By`, and a port in use as an `error` event
- **Express API**: `Router()` without `new`, `bunway.Router`, `Route`, `application`, `request` and `response`; `app.request` and `app.response`; `app.on("mount")` with settings taken from the parent; `app.render()`; template engines loaded by name; every HTTP method Node knows; `"subdomain offset"`, `etag` as `"strong"` or a function, `"trust proxy fn"` and the like
- **New middleware**: `originCheck()` (CSRF protection without tokens), `ipFilter()`, `serverTiming()`, `trailingSlash()` and `detectLanguage()`
- **Body parsers**: `verify`, `inflate` and compressed bodies, `strict`, `reviver` and `defaultCharset`
- **`rateLimit`**: `limit`, functions for limit, message and status, IETF headers with `standardHeaders`, `handler`, `skipSuccessfulRequests`, `skipFailedRequests`, `req.rateLimit`, `resetKey()` and stores made for `express-rate-limit`
- **`cors`**: options per request, `origin` with a callback, `optionsSuccessStatus`, and text instead of lists
- **`helmet`**: the newer option names, `scriptSrc` besides `"script-src"`, functions in directives, `useDefaults` and `permissionsPolicy`
- **`session`**: `cookie.secure: "auto"`, `cookie.domain`, `proxy`, `unset`, and a changeable `req.session.cookie`
- **`static`**: `setHeaders`, `acceptRanges`, `cacheControl`, and `maxAge` as text such as `"1d"`
- **`compression`**: `brotli`, `enforceEncoding`, `filter(req, res)`, `res.flush()` and zlib options
- **`logger`**: `logger.token()`, `logger.format()`, `:req[…]`, `:res[…]`, `:total-time`, `:pid` and arguments such as `:date[iso]`
- **`jwt`**: `unless()` and `onExpired`. **`csrf`**: `getSessionIdentifier`, `skipCsrfProtection`, `getCsrfTokenFromRequest`, `errorConfig`. **`hpp`**: `checkBodyOnlyForContentType`, nested names. **`methodOverride`**: `methods`. **`errorHandler`**: `log`. **`responseTime`**: a function. **`upload`**: `dest` and storage engines made for `multer`
- **Express and Node members**: `router.stack` (read-only), the remaining EventEmitter methods of `app`, `res.writeEarlyHints()` and `addTrailers()` under `http.createServer(app)`, and the iterator helpers on `req`
- **`express-ws`** works: `app.ws(path, (ws, req) => …)` registers a route for it
- A bunWay app mounted in an Express app passes on what it does not answer
- `listen()` returns a server with `address()`, `close(callback)` and `on()`
- `req.params` is typed from the path: `app.get("/users/:id", …)` knows `req.params.id`. Exported as `RouteParams`
- **`validate`** accepts Zod, Valibot, ArkType and any other Standard Schema, and types `req.body`, `req.query` and `req.params` for the handlers after it
- `req.headers.authorization`: request headers can be read as properties
- **`rateLimit`**: `store` shares limits between servers (`RateLimitStore`)
- `listen()` takes `idleTimeout`, `reusePort`, `maxRequestBodySize` and `development`
- Paths support `{/:id}`, `*path`, several parameters in one segment, and arrays of paths
- `res.on("finish")`, `res.on("close")`, `res.writeHead()`, `res.setHeader()`, `res.statusMessage`, `res.writableEnded` and `req.signal`
- `"query parser"` setting: `"simple"`, `"extended"` or a function
- `bun run compat` sends the same requests to bunWay and Express 5; the result is on the new compatibility page. 56 of 56 packages and patterns work

### Fixed
- A path with several parameters in a row, such as `/:a:b:c`, took seconds for a long URL
- `trust proxy` ranges work for IPv6
- `next(err)` after `next()` was already called reaches the error handler if there is no answer yet
- `app.listen()` takes the port as a string, such as `process.env.PORT`, and a hostname as second argument. A string was ignored and the server started on the default port
- **`sse`**: a quiet stream stays open. Bun closed it after 10 seconds, before the first heartbeat
- **`logger`**: every request is logged once, also 404s, errors, files, streams, returned `Response` objects and cancelled requests
- `req.hostname` and `req.subdomains` use `X-Forwarded-Host` when the proxy is trusted
- `unsignCookie()` takes a list of secrets, and the `type` option of the body parsers a list of types
- Types follow Express: `req.body`, session values and `locals` are `any` unless a schema or your own declaration types them, and the callbacks of `rateLimit` get the full request. TypeScript rejected `req.body.name`
- `req.id` and `res.sendEvent()` are typed
- The documentation was checked against the code and corrected throughout
- A `param()` callback that skips a route also skips later routes with the same value
- `app.use("/admin*", …)` covers `/admin-panel`, and `/x/:id/` and `/x/:id` are the same route unless routing is strict
- `res.notFound()`, `badRequest()`, `unauthorized()` and `forbidden()` no longer change a response that was already sent
- **`validate`**: an async `onError` that rejects reaches the error handler
- A response sent from a callback or timer is no longer lost
- `HEAD`, `OPTIONS` and `405` answers keep headers set by middleware, such as CORS
- `req.url` is relative to the mount path in a router, and can be changed
- A router that does not answer passes on to the next one
- **`session`**: expired sessions are removed from `MemoryStore` every minute
- **`cors`**, **`compression`**: `Vary` values are combined instead of overwritten
- `app.use("/users/:id", middleware)` matches

## [1.1.0] - 2026-06-16

### Breaking
- **`csrf`**: now requires an `options.secret` string and throws if omitted — the cookie token is signed with HMAC instead of stored raw, closing a subdomain-cookie forgery hole; `csrfToken()` returns the signed value, invalid/missing tokens now reach error-handling middleware via `next(err)` instead of writing the response directly

### Added
- **`jwt(options)`** — verifies `Authorization: Bearer` JWTs against an HMAC secret or remote JWKS endpoint, with role/scope gating and revocation hooks; standalone `jwtSign()` / `jwtDecode()` helpers
- **`passportInitialize()` / `passportSession()` / `passportAuthenticate()`** — thin adapters that drive a real `passport` instance against bunWay's req/res instead of reimplementing Passport
- **`tokenVault(options)`** — access/refresh token issuance with rotation and reuse detection
- **`req.user`, `req.auth`** (express-jwt-compatible alias), **`req.isAuthenticated()` / `isUnauthenticated()`**, **`req.login()` / `logout()`** — populated by whichever auth middleware is mounted
- **`session`**: `secret` option now accepts `string | string[]` for secret rotation; `fromExpressStore()` adapter wraps any callback-style (express-session compatible) store; `resave` and `rolling` options are now implemented via a `postResponse` lifecycle hook tied to true response termination
- **`session`**: `MemoryStore` gains `all()`, `length()`, async `clear()`; `req.sessionStore` is now populated so handlers can evict or inspect sessions; warns when `MemoryStore` is used in `NODE_ENV=production`
- **`cookie-parser`**: JSON cookie support, `decode` option, `signed: false` exposure, idempotent re-parsing
- **`response`**: signed + JSON cookies, `maxAge` synced to `Expires`, auto-ETag for 200 string bodies (Express `etag` setting), `res.json()` respects `json spaces`, `res.type()` resolves MIME shorthand (`"json"` → `application/json`), cookie `path` defaults to `"/"`, `res.set(obj)` accepts a header map
- **`router`**: strict routing (`app.set("strict routing", true)`) now works in both the fast-matcher and regex fallback; errors thrown in child routers bubble to the nearest parent error handler; post-route `app.use()` middleware is kept separate from pre-route middleware to match Express ordering; `app.param()` callbacks are deduplicated per request; `req.baseUrl` is set correctly on child-router requests

### Fixed
- **`body-parser`**: parse errors are forwarded to `next()` instead of writing the response directly
- **`response`**: large Brotli payloads now fall back to gzip instead of failing
- **`response-time`**: validates `digits >= 0` at middleware creation time
- **`router`**: removed dead post-route middleware tracking; `res.setReq(req)` is now called on all request dispatch paths
- **`crypto`**: `unsignSessionId()` accepts `string | string[]` for secret rotation
- accept an options object in `download()` and a positional secret in `cookieParser()`
- `next('router')` is now distinguished from `next('route')` via a separate signal
- wildcard patterns are supported in the `body-parser` `type` option

### Performance
- **Routing**: eliminated the dual-route dispatch path — `dispatchFromMatch()` consumes the fast-matcher's result directly instead of re-scanning routes with regex; `runPipeline` detects all-sync middleware chains at runtime and skips Promise allocation entirely
- Lazy header map and multi-value header append in `response`; dropped redundant `TextEncoder` allocation
- Pre-computed 404/405 responses, memoized `accepts()`, removed redundant `toUpperCase()` calls on the hot path
- Pre-computed Helmet headers and CORS static-wildcard path; TTL stat cache for static file serving; flag-based compression skip
- Avoided cookie re-parsing, session object spreading, and array joins on the session/crypto hot path
- Pre-compiled logger format strings at registration time
- Performance test floor raised to 57k req/s with new fair-comparison benchmark suite

### Documentation
- New middleware guide pages for `jwt`, `passport`, and `token-vault`; old duplicate hpp/timeout/validation guide pages consolidated into their canonical `docs/middleware/` pages
- Docs theme overhaul: fonts, nav, prev/next links, hero stats grid; express-migration page redesigned with diff view, swap cards, and accordions; sidebar restructured into collapsible middleware groups
- README and docs updated for the jump from 23 to 26 built-in middleware; express-migration example updated to use the new Passport adapters
- Clarified CORS preflight behaviour, session `resave`/`rolling` semantics, and corrected a stale validation-zod note; CONTRIBUTING now references `bun` instead of `npm`/`node`

### Testing
- Added unit, integration, and acceptance coverage for `jwt`, `passport`, `tokenVault`, and a combined-auth flow
- Expanded coverage for session, cookie-parser, crypto, response, response-time, router param handling, and WebSocket close states
- Consolidated test utilities into a single helper module; dissolved phase2/3 compat files into domain-based specs

## [1.0.8] - 2026-05-21

### Fixed
- **`timeout`**: timer now cleared on fast responses — no more leaked `setTimeout` after handler completes
- **`validate`**: sanitizers (`trim`, `toLowerCase`, `toNumber`) now write back to `req.body` / `req.query` / `req.params`
- **`csrf`**: CSRF cookie no longer `HttpOnly` by default — double-submit cookie pattern requires JS-readable cookie
- **`HttpError.statusCode`**: added getter alias mirroring `.status` — compatible with `http-errors` / `boom` ecosystem
- **`handleError`**: now async; reads `.status` / `.statusCode` from any error shape; hides 5xx message unless `err.expose: true`
- **`HEAD` requests**: auto-served from `GET` handlers when no explicit `HEAD` route is registered (RFC 7231 §4.3.2)
- **Trailing slash tolerance**: `GET /users/` now matches a `GET /users` route (strict routing off by default)
- **`app.use(path, handler)`**: now correctly prefix-matches all routes under the path, not only the exact path
- **`next('route')`**: skips to next matching route definition instead of throwing a 500
- **`res.sendStatus(code)`**: now sends status text (`"Not Found"`) instead of numeric string (`"404"`)
- **`req.accepts()`**: specificity ranking when q-values are equal — `text/html` > `text/*` > `*/*` (RFC 7231)
- **HTTP method dispatch**: method normalised to uppercase before matching — `req.method` is now always uppercase regardless of client casing

### Added
- **`sse(options?)`** — Server-Sent Events middleware: sets SSE headers, optional heartbeat ping, `res.sendEvent(event, data, id?)`, auto-cleanup on client abort
- **`responseTime(options?)`** — writes elapsed handler time to `X-Response-Time` header; configurable header name, decimal places, and suffix
- **`requestId(options?)`** — generates `crypto.randomUUID()` per request, sets `req.id` and `X-Request-Id` header; reuses incoming header value if present
- **`methodOverride(options?)`** — allows `PUT` / `DELETE` / `PATCH` from HTML forms via header, query param, or body field; preserves original method on `req._originalMethod`
- **`favicon(path, options?)`** — serves `favicon.ico` from memory with `ETag`, `Cache-Control`, and `304` conditional-GET support; throws at startup if file missing
- **Brotli compression**: `compression()` now prefers `br` encoding over `gzip` when `Accept-Encoding` includes `br`

### Improved
- **Static file serving**: `serveStatic()` now streams files via `Bun.file()` — zero memory buffering for large files
- **Static file serving**: `Accept-Ranges: bytes` header now set on all served files

### Documentation
- **New middleware guides**: dedicated pages for `compression`, `sse`, `responseTime`, `requestId`, `methodOverride`, and `favicon` — each with full options reference and usage examples
- **Landing page redesign**: new hero section and layout reflecting the full 24-middleware offering and Bun-native positioning
- **Roadmap updated**: `build-together` page overhauled — phases 3–5 marked complete, Phase 6 (middleware hardening & Express parity) and Phase 7 (performance) added; contribution section rewritten to invite community issues and PRs
- **API reference regenerated**: TypeDoc output refreshed to include all 24 middleware; broken relative `/api/index.html` links replaced with absolute URLs across sidebar, router guide, auth, body-parsing, cors, and error-handler pages
- **Express migration guide**: restructured with grouped middleware comparison tables; corrected middleware count from 19 to 24 throughout README and docs
- **Removed phantom references**: eliminated links to non-existent API pages in body-parsing, router, and guide docs
- **Benchmark data**: v1.0.8 vs Express comparison results documented

### Testing
- Added integration and acceptance tests for `sse`, `responseTime`, `requestId`, `methodOverride`, `favicon`, and updated `compression` / `serveStatic` coverage

## [1.0.7] - 2026-03-09

The biggest release since 1.0 — security middleware, Express parity, and 97%+ API compatibility.

### Security & Protection Middleware
- **Request Timeout** — `timeout(ms, options?)` middleware with `req.timedout` flag, custom status/message, skip function
- **HPP Protection** — `hpp(options?)` middleware for HTTP Parameter Pollution detection and body sanitization
- **Request Validation** — `validate(schema, options?)` middleware with declarative schema for body, query, and params
- **`req.timedout`** — typed boolean property on BunRequest for timeout detection

### Express Parity
- **`res.send()` auto-detection** — string→text/html, object→JSON, buffer→octet-stream (matches Express behavior)
- **`res.send()`** and **`res.json()`** now return `this` for chaining
- **`req.accepts()`** — rewritten with RFC 7231 quality-value parsing (replaces substring matching)
- **`req.acceptsCharsets()`**, **`req.acceptsEncodings()`**, **`req.acceptsLanguages()`** — rewritten with quality-value parsing
- **`req.is()`** — rewritten with proper MIME type matching and wildcard support (`text/*`, `*/json`)
- **`req.param()`** — now checks params → body → query (Express parity)
- **Regex route support** — `app.get(/pattern/, handler)` with named capture groups
- **Catch-all `*` routes** — `app.all("*", handler)` and `app.get("*", handler)`
- **`app.mountpath`** — property set on sub-app mount
- **`app.path()`** — returns canonical path of the app
- **`res.sendFile()` callback** — `res.sendFile(path, [options], callback)`
- **`res.sendFile()` options** — `lastModified`, `cacheControl`, `immutable`, `acceptRanges`
- **`res.download()` callback** — `res.download(path, [filename], [options], callback)`
- **`res.attachment()` Content-Type** — auto-detects from filename extension
- **`res.end()` encoding + callback** — `res.end(data, encoding, callback)`
- Content negotiation engine (`src/utils/content-negotiation.ts`) — replaces `accepts` + `type-is` npm packages

### Documentation
- New middleware guides: Request Timeout, HPP Protection, Request Validation
- Updated Express migration guide with full parity comparisons
- Updated README, llms.txt, llms-full.txt

### Testing
- 276 new tests across unit, integration, acceptance, and Express compatibility suites
- Total: **1,662 tests**, 3,653 assertions, 91 test files, 0 failures

### Express Compatibility
This release brings Express API compatibility from ~93% to **~97%**.

## [1.0.6] - 2026-03-04

### Added
- **Cache Validation** — `req.fresh` and `req.stale` for ETag/Last-Modified conditional requests
- **Range Requests** — `req.range(size, options?)` parses Range header (Express-compatible)
- **Partial Content** — `res.sendFile()` now handles Range requests automatically (206 + Content-Range)
- **Accept-Ranges** — `res.sendFile()` sets `Accept-Ranges: bytes` on all responses
- **JSONP** — `res.jsonp(data)` with configurable callback parameter name
- **Cross-References** — `req.res`, `res.req`, `res.app` set during request dispatch
- **Array Paths** — `app.use([path1, path2], handler)` for multi-path middleware registration

### Documentation
- New "Request & Response" guide covering cache validation, range requests, JSONP, and cross-references
- Updated Express migration guide with Phase 2 feature comparisons
- Updated README with new features
- Updated llms.txt and llms-full.txt

### Testing
- 97 new tests (62 unit + 25 integration + 4 acceptance + 6 compat)
- Total: ~1386 tests

### Phase 2 Complete
This release completes Phase 2 (Request/Response Completeness).

## [1.0.5] - 2026-02-28

### Added
- **Graceful Shutdown** — `app.close(callback?)` with callback and Promise support
- **Server Access** — `app.server` getter for the underlying Bun.Server instance
- **TLS/HTTPS Support** — `tls` option in `app.listen()` for native HTTPS
  - String and Buffer cert/key formats
  - Optional `passphrase` for encrypted private keys
  - Optional `ca` for custom certificate authorities

### Fixed
- **`req.protocol`** now respects `X-Forwarded-Proto` header when trust proxy is enabled (Express parity)
- **`req.secure`** now correctly reflects proxy-forwarded HTTPS (Express parity)

### Documentation
- New "Server Lifecycle" guide covering startup, HTTPS, shutdown, and testing
- Updated Express migration guide with HTTPS, shutdown, and protocol comparisons
- Updated README with TLS and shutdown features
- Updated llms.txt and llms-full.txt

### Testing
- 57 new tests (21 unit + 30 integration + 4 acceptance + 2 compat)
- Total: 1289 tests

### Phase 1 Complete
This release completes Phase 1 (Core Migration Blockers).

## [1.0.4] - 2026-02-21

### Added
- **File upload middleware** — `upload()` for multipart form-data parsing (multer-compatible)
  - Streaming multipart parser using Bun's native APIs (zero dependencies)
  - Memory storage (`memoryStorage()`) and disk storage (`diskStorage()`) engines
  - `single(fieldname)`, `array(fieldname, maxCount)`, `fields(specs)`, `none()`, `any()` strategies
  - Configurable `fileFilter` callback for file type validation
  - Configurable `limits` (fileSize, files, fields, fieldSize, fieldNameSize, parts)
  - `preservePath` option for original filename paths
  - `req.file` (single) and `req.files` (array/fields/any) on request object
  - Express/multer-compatible API — drop-in replacement

### Documentation
- Added comprehensive file upload middleware guide
- Updated Express migration guide with multer mapping
- Updated middleware overview with upload entry

### Testing
- 155+ upload-specific tests (integration + acceptance + unit)
- Library-wide unit test audit: 679 unit tests across 21 files
- Total test count: 1232 tests, 2984 expects

## [1.0.3] - 2026-02-21

### Added
- **Router `mergeParams` option** — child routers can inherit parent route parameters
  - `new Router({ mergeParams: true })` enables parent param inheritance
  - Parameterized prefix matching for sub-router mounting (`/users/:userId`)
  - Child params override parent params on name conflicts
  - Deep nesting support (grandparent → parent → child param chain)
  - `group()` transparently passes params through
  - Intermediate routers without `mergeParams` correctly block param inheritance
  - Express-compatible behavior matching `express.Router({ mergeParams: true })`

### Documentation
- Added mergeParams section to router deep dive guide
- Updated Express compatibility table in README
- Updated LLM context files (llms.txt, llms-full.txt)
- Added 12 integration tests (696 total tests passing)

## [1.0.2] - 2026-02-14

### Added
- **Raw body parser** — `raw()` middleware for parsing binary request bodies
  - Essential for webhook signature verification (Stripe, GitHub, PayPal, etc.)
  - Supports size limits with string format ("5mb", "100kb", "1.5mb")
  - Custom content-type matching (string, RegExp, or function)
  - `verify` callback for signature verification before body assignment
  - Returns Buffer instance on `req.body` for binary data handling
  - Example: `raw({ type: 'application/json', verify: (req, res, buf) => {...} })`

### Documentation
- Added comprehensive raw body parser guide with webhook examples
- Updated body-parsing.md with signature verification patterns
- Enhanced Express compatibility table in README
- Updated LLM context files with raw parser details
- Added 16 integration tests covering all raw parser features

### Fixed
- CI verification script now skips git status check in CI environment
  - Prevents false failures when dist files change during build
  - Enables successful publish workflow on VERSION changes

## [1.0.1] - 2026-02-14

### Added
- **Chainable routes** — Express-compatible `app.route()` API for cleaner route definitions
  - Define multiple HTTP methods on the same path without repetition
  - Supports all HTTP methods: GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD, ALL
  - Works with middleware chaining per method
  - Compatible with both app and Router instances
  - Zero performance overhead (thin wrapper pattern)
  - Example: `app.route('/users').get(listUsers).post(createUser)`

### Documentation
- Added comprehensive chainable routes section to router guide
- Updated Express compatibility table in README
- Enhanced LLM context files (llms.txt, llms-full.txt)
- Added 22 integration tests (exceeds minimum requirement)

## [1.0.0] - 2026-01-31

🎉 **First stable release!** bunWay is production-ready.

### Highlights

- **Express-compatible API** — Same `(req, res, next)` patterns you know
- **13 built-in middleware** — Sessions, auth, security, logging, and more
- **Zero dependencies** — Just Bun, nothing else
- **Full TypeScript support** — Strict types throughout

### Added
- Custom landing page with new navbar design
- WebSockets documentation
- Authentication middleware documentation
- Rate limiting middleware documentation
- Professional benchmark suite with TechEmpower-style methodology
- Automated publish workflow triggered on VERSION change
- CodeQL security scanning
- Dependabot for dependency updates

### Changed
- Improved documentation across all middleware
- Enhanced getting started guide
- Updated Express migration guide

## [0.2.0] - 2026-01-30

### Added
- Session middleware with memory and file stores
- Passport-style authentication middleware
- Logger middleware with Morgan-compatible API
- CSRF protection middleware
- Helmet security middleware
- Compression middleware
- Rate limiting middleware
- Static file serving middleware
- Cookie parser middleware
- Body parser (JSON, URL-encoded, raw, text)
- CORS middleware
- Error handler middleware
- Wildcard routes and optional parameters
- Express compatibility helpers
- WebSocket support
- Benchmark infrastructure for performance testing

### Changed
- **BREAKING**: Rewritten core to Express-compatible `(req, res, next)` API
- Improved router performance with hybrid matching
- Enhanced middleware execution chain
- Reorganized test structure (unit/integration/acceptance)

### Fixed
- Security hardening and best practices
- ANSI colors only applied when logging to stdout

## [0.1.0] - 2024-XX-XX

### Added
- Initial release
- Express-compatible routing API
- Middleware support with `use()`, `get()`, `post()`, etc.
- Request wrapper with Express-like properties
- Response wrapper with Express-like methods
- Child router support
- Route parameters and query parsing
- TypeScript support with full type definitions

---

## Release Process

Follow the [maintainer checklist](CONTRIBUTING.md#release-process-maintainers). Merging a version change into main triggers publication.

[2.0.0]: https://github.com/JointOps/bunway/compare/v1.1.0...HEAD
[Unreleased]: https://github.com/JointOps/bunway/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/JointOps/bunway/compare/v1.0.8...v1.1.0
[1.0.8]: https://github.com/JointOps/bunway/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/JointOps/bunway/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/JointOps/bunway/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/JointOps/bunway/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/JointOps/bunway/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/JointOps/bunway/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/JointOps/bunway/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/JointOps/bunway/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/JointOps/bunway/releases/tag/v1.0.0
[0.2.0]: https://github.com/JointOps/bunway/releases/tag/v0.2.0
[0.1.0]: https://github.com/JointOps/bunway/releases/tag/v0.1.0

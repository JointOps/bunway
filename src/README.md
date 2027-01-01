# bunWay

> **bunWay 2.0.0 requires Bun 1.4.0 or later.** Upgrading from 1.x? Register `app.use(auth)` **before** protected routes and mounts. Routes registered first can answer anonymous requests. [Review the migration checklist](https://bunway.jointops.dev/guide/upgrade.html).

**Express API. Bun speed. Zero dependencies. 31 middleware built in.**

Keep writing Express on Bun. Start with the import and review the compatibility checklist.

```ts
// before
const express = require("express");
const expressApp = express();

// after
import { bunway } from "bunway";
const app = bunway();

// check route patterns and middleware order before porting handlers
```

Same `(req, res, next)`, tested against Express 5. The [compatibility page](https://bunway.jointops.dev/guide/compatibility.html) lists what works and what does not. `app.enable("express mode")` aligns the five documented defaults. It does not change registration order.

---

## Install

```bash
bun add bunway@2
```

## Quick Start

```ts
import { bunway, json, cors, helmet, logger, session, rateLimit, hpp } from "bunway";

const app = bunway();

app.use(cors());
app.use(helmet());
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 100 }));
app.use(logger("dev"));
app.use(json());
app.use(hpp());
app.use(session({ secret: process.env.SESSION_SECRET! }));

app.get("/users/:id", (req, res) => {
  res.json({ id: req.params.id });
});

app.listen(3000);
```

That's CORS, security headers, parameter pollution protection, rate limiting, logging, body parsing, and sessions. In Express it takes seven packages: `express`, `cors`, `helmet`, `hpp`, `express-rate-limit`, `morgan` and `express-session`, each with its own dependencies.

---

## What Replaces What

| What You Need | Express Ecosystem | bunWay |
|---|---|---|
| JSON & form parsing | `express.json()` + `express.urlencoded()` | `json()` + `urlencoded()` |
| Text & binary bodies | `express.text()` + `express.raw()` | `text()` + `raw()` |
| File uploads | `multer` | `upload()` — same methods |
| CORS | `cors` | `cors()` |
| Security headers | `helmet` | `helmet()` |
| Sessions | `express-session` | `session()` |
| Logging | `morgan` | `logger()` — same formats |
| CSRF protection | `csurf` | `csrf()` |
| Compression | `compression` | `compression()` |
| Rate limiting | `express-rate-limit` | `rateLimit()` |
| Static files | `express.static()` | `serveStatic()` |
| Cookies | `cookie-parser` | `cookieParser()` |
| Request timeout | `connect-timeout` | `timeout()` |
| HPP protection | `hpp` | `hpp()` |
| Request validation | `express-validator` | `validate()` |
| Error handling | `errorhandler` | `errorHandler()` |
| JWT auth | `express-jwt` | `jwt()` / `jwtSign()` / `jwtDecode()` |
| Passport auth | `passport` | `passportInitialize()` / `passportSession()` / `passportAuthenticate()` |
| Token rotation | Custom | `tokenVault()` |
| CSRF protection without tokens | Custom | `originCheck()` |
| Allow or refuse addresses | `express-ipfilter` | `ipFilter()` |
| Server-Sent Events | `express-sse` | `sse()` |
| Request IDs | `express-request-id` | `requestId()` |
| Response time header | `response-time` | `responseTime()` |
| Server-Timing header | `server-timing` | `serverTiming()` |
| PUT and DELETE from forms | `method-override` | `methodOverride()` |
| Favicon | `serve-favicon` | `favicon()` |
| One address per page | `express-slash` | `trailingSlash()` |
| Language of the visitor | Custom | `detectLanguage()` |

The [docs](https://bunway.jointops.dev/middleware/index.html) list where the options differ. Many of the original packages run on bunWay too.

---

## Familiar From Express

### Routing

```ts
// Parameterized routes
app.get("/users/:id", getUser);

// Chainable routes
app.route("/posts").get(list).post(auth, create).delete(auth, admin, remove);

// Regex routes with named capture groups
app.get(/\/users\/(?<id>\d+)/, (req, res) => {
  res.json({ id: req.params.id }); // captured from regex
});

// Sub-routers with param inheritance
const posts = Router({ mergeParams: true });
posts.get("/", (req, res) => res.json({ userId: req.params.userId }));
app.use("/users/:userId/posts", posts);

// Array path mounting
app.use(["/v1", "/v2"], apiRouter);

// Catch-all
app.all("/{*path}", (req, res) => res.status(404).json({ error: "Not found" }));
```

### Content Negotiation

```ts
const best = req.accepts("json", "html", "xml"); // picks highest q-value match
req.is("text/*");                                 // wildcard MIME matching
req.acceptsLanguages("en");                       // matches en-US, en-GB
```

### Response

```ts
res.send("hello");          // → text/html; charset=utf-8
res.send({ ok: true });     // → application/json; charset=utf-8
res.send(buffer);           // → application/octet-stream
res.status(201).json(data); // chainable

// File serving with range support, caching, and callbacks
await res.sendFile("./video.mp4", { maxAge: 3600000 }, (err) => {
  if (err) console.error(err);
});
// answers Range requests with 206

res.download("./report.pdf", "Q1-Report.pdf", (err) => { /* ... */ });
res.attachment("invoice.pdf"); // sets Content-Disposition + Content-Type
```

### Sub-App Mounting

```ts
const admin = bunway();
admin.get("/dashboard", handler);
app.use("/admin", admin);

console.log(admin.mountpath); // "/admin"
console.log(admin.path());    // "/admin"
```

### Request Validation

```ts
app.post("/users", validate({
  body: {
    email: { required: true, type: "email" },
    age:   { required: true, type: "integer", min: 18 },
    name:  { required: true, type: "string", min: 2, max: 50 },
  }
}), createUser);
// Invalid? → 422 with the errors as JSON. Zod, Valibot and ArkType schemas work too.
```

### Security

```ts
app.use(helmet());                                         // 13 security headers
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 100 })); // per-IP rate limiting
app.use(hpp());                                             // parameter pollution protection
app.use(csrf({ secret: process.env.CSRF_SECRET! }));         // CSRF tokens
app.use(timeout(5000));                                     // 408 on slow requests
```

### Beyond Express

```ts
// HTTPS
app.listen({ port: 443, tls: { cert, key } });

// WebSockets — built in
app.ws("/chat", {
  open(ws) { ws.send("connected"); },
  message(ws, msg) { ws.send(`echo: ${msg}`); },
});

// Graceful shutdown
process.on("SIGTERM", () => app.close());
```

---

## Performance

The 2.0.0 candidate indexes common parameterized routes, reduces per-request allocations, shortens synchronous `next()` handling and avoids intermediate header copies for simple JSON responses.

Median requests per second on Apple silicon with Bun 1.5.0, 32 concurrent connections and eight rounds of 35,000 requests per case per server. Change compares the two PR commits.

| Workload | Earlier PR `6bee92a` | 2.0.0 candidate `98a7963` | Change | Express 5.3.0 | bunWay 1.1.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dynamic routes | 52,526 | 78,164 | +48.8% | 33,626 | 50,152 |
| JSON | 79,872 | 81,502 | +2.0% | 62,900 | 80,667 |
| 10 middleware | 77,586 | 81,122 | +4.6% | 60,060 | 72,438 |

These tiny handlers use `app.listen()` with default settings. Results varied on shared Linux, where one series showed JSON down 0.9% and middleware down 2.7% against the earlier PR. Measure your own workload. [See latency, Linux results and methodology](https://bunway.jointops.dev/guide/performance.html).

## The Numbers

| | Value |
|---|---|
| Production dependencies | **0** |
| Built-in middleware | **31** |
| Test suite | **2,700+ tests** |
| TypeScript | Strict mode, types included |

---

## Who Is bunWay For?

- **Express developers** who want Bun's speed without learning a new API
- **Teams migrating to Bun** who refuse to rewrite working code
- **New projects** that want Express patterns without the dependency tree
- **Anyone tired** of `npm install`-ing 15 packages before writing a single route

---

## The Mission

**Make Bun accessible to every Express developer on earth.** You bring your Express knowledge — bunWay brings Bun's performance.

---

[Documentation](https://bunway.jointops.dev/) · [Express Migration Guide](https://bunway.jointops.dev/guide/express-migration.html) · [GitHub](https://github.com/JointOps/bunway) · [Discord](https://discord.gg/fTF4qjaMFT)

MIT © [JointOps](https://jointops.dev)

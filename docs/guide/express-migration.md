---
title: Coming from Express?
description: What to change when you move an Express app to bunWay.
---

# Coming from Express?

bunWay 2.0.0 keeps the `(req, res, next)` signature on Bun 1.4.0 or later. Review path matching and middleware order. Check your packages on the [compatibility page](./compatibility) first, then:

<div class="migration-steps">
  <div class="migration-step">
    <span class="step-num">1</span>
    <span class="step-title">Change the import</span>
    <span class="step-desc"><code>require()</code> → <code>import</code></span>
  </div>
  <div class="migration-step">
    <span class="step-num">2</span>
    <span class="step-title">Rename the factory</span>
    <span class="step-desc"><code>express()</code> → <code>bunway()</code></span>
  </div>
  <div class="migration-step">
    <span class="step-num">3</span>
    <span class="step-title">Test middleware</span>
    <span class="step-desc">Compare options and responses</span>
  </div>
</div>

<div class="stats-strip">
  <div class="stat-item">
    <span class="stat-number">31</span>
    <span class="stat-label">Catalog entries</span>
  </div>
  <div class="stat-item">
    <span class="stat-number">0</span>
    <span class="stat-label">Runtime dependencies</span>
  </div>
  <div class="stat-item">
    <span class="stat-number">35/40</span>
    <span class="stat-label">default <a href="./compatibility.html">Express 5 core checks</a> passed</span>
  </div>
</div>

## The Diff

A small Express app before and after. Unmarked lines are untouched.

```js
const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

const express = require('express') // [!code --]
const cors    = require('cors')    // [!code --]
const helmet  = require('helmet')  // [!code --]
const morgan  = require('morgan')  // [!code --]
const session = require('express-session') // [!code --]
import { bunway, cors, helmet, logger, json, session } from 'bunway' // [!code ++]

const app = express() // [!code --]
const app = bunway()  // [!code ++]

app.use(cors())
app.use(helmet())
app.use(morgan('dev')) // [!code --]
app.use(logger('dev')) // [!code ++]
app.use(express.json()) // [!code --]
app.use(json())         // [!code ++]
// Set SESSION_SECRET to a private random value before starting the app.
app.use(session({ secret: envSessionSecret }))

app.get('/users/:id', (req, res) => {
  res.json({ id: req.params.id })
})

app.listen(3000)
```

## What's Different

1. **ES modules**: use `import`. There is no CommonJS build.
2. **Bun runtime**: run with `bun server.ts`.
3. **`listen()`** returns Bun's server, not an `http.Server`. Packages that attach to a server, such as `socket.io`, need [`http.createServer(app)`](./server-lifecycle#running-on-a-node-server).
4. **Wrong method on a known path**: `405` with an `Allow` header, not `404`. *
5. **Default error pages**: JSON, not HTML. *
6. **`X-Powered-By`**: not sent. *
7. **Default body limit**: 1 MB for `json()`, `urlencoded()` and `text()`, not 100 KB, and `json()` accepts any JSON value. *
8. **Port in use**: `listen()` throws; Express emits an `error` event. *
9. **`req.headers`** works as an object and as `Headers`, but is neither itself: pass `req.original.headers` to code that needs a real `Headers` object, or `{ ...req.headers }` for a plain one.
10. **`router.stack`** is read-only, and a few rare members behave differently, see [compatibility](./compatibility#limits).
11. **Middleware order still matters**: a route can answer before later middleware runs. Register guards before protected routes and mounts.

### Express mode

The points with a * are on purpose. If your clients or tests rely on what Express does, switch it on before you add middleware:

```ts
const app = bunway();
app.enable("express mode");
```

| | Default | Express mode |
|---|---|---|
| Wrong method on a known path | `405` | `404` |
| Default error and 404 pages | JSON | HTML, with the stack trace outside production |
| `X-Powered-By` | not sent | `bunWay`; turn it off with `app.disable("x-powered-by")` |
| `json()` | 1 MB, any value | 100 KB, objects and arrays only |
| `urlencoded()`, `text()` | 1 MB | 100 KB |
| Port in use | `listen()` throws | `error` event, or an error for the callback |
| `listen()` callback | runs before `listen()` returns | runs after |

A mounted app takes the setting from its parent. A `limit` or `strict` you set yourself always counts.

### Routing

Routing follows Express 5: `/files/*path` gives an array of segments, `/users{/:id}` makes a part optional, and paths ignore case unless you set `"case sensitive routing"`. The Express 4 forms `*`, `/:id?` and `/:id(\d+)`, which Express 5 rejects, work too.

## Middleware Replacements

Treat these as alternatives. Compare defaults, failure responses and store interfaces before removing any dependency. You can also [test your existing packages](./compatibility).

### Body Parsing

<div class="swap-grid">
  <div class="swap-card"><code class="swap-old">express.json()</code><span class="swap-arrow">→</span><code class="swap-new">json()</code></div>
  <div class="swap-card"><code class="swap-old">express.urlencoded()</code><span class="swap-arrow">→</span><code class="swap-new">urlencoded()</code></div>
  <div class="swap-card"><code class="swap-old">express.text()</code><span class="swap-arrow">→</span><code class="swap-new">text()</code></div>
  <div class="swap-card"><code class="swap-old">express.raw()</code><span class="swap-arrow">→</span><code class="swap-new">raw()</code></div>
</div>

### Security

<div class="swap-grid">
  <div class="swap-card"><code class="swap-old">helmet</code><span class="swap-arrow">→</span><code class="swap-new">helmet()</code></div>
  <div class="swap-card"><code class="swap-old">express-rate-limit</code><span class="swap-arrow">→</span><code class="swap-new">rateLimit()</code></div>
  <div class="swap-card"><code class="swap-old">csurf</code><span class="swap-arrow">→</span><code class="swap-new">csrf()</code></div>
  <div class="swap-card"><code class="swap-old">hpp</code><span class="swap-arrow">→</span><code class="swap-new">hpp()</code></div>
  <div class="swap-card"><code class="swap-old">express-session</code><span class="swap-arrow">→</span><code class="swap-new">session()</code></div>
  <div class="swap-card"><code class="swap-old">cookie-parser</code><span class="swap-arrow">→</span><code class="swap-new">cookieParser()</code></div>
</div>

### Files & Assets

<div class="swap-grid">
  <div class="swap-card"><code class="swap-old">express.static()</code><span class="swap-arrow">→</span><code class="swap-new">serveStatic()</code></div>
  <div class="swap-card"><code class="swap-old">multer</code><span class="swap-arrow">→</span><code class="swap-new">upload()</code></div>
  <div class="swap-card"><code class="swap-old">serve-favicon</code><span class="swap-arrow">→</span><code class="swap-new">favicon()</code></div>
  <div class="swap-card"><code class="swap-old">compression</code><span class="swap-arrow">→</span><code class="swap-new">compression()</code></div>
</div>

### Observability & Utilities

<div class="swap-grid">
  <div class="swap-card"><code class="swap-old">morgan</code><span class="swap-arrow">→</span><code class="swap-new">logger()</code></div>
  <div class="swap-card"><code class="swap-old">response-time</code><span class="swap-arrow">→</span><code class="swap-new">responseTime()</code></div>
  <div class="swap-card"><code class="swap-old">express-request-id</code><span class="swap-arrow">→</span><code class="swap-new">requestId()</code></div>
  <div class="swap-card"><code class="swap-old">method-override</code><span class="swap-arrow">→</span><code class="swap-new">methodOverride()</code></div>
  <div class="swap-card"><code class="swap-old">connect-timeout</code><span class="swap-arrow">→</span><code class="swap-new">timeout()</code></div>
  <div class="swap-card"><code class="swap-old">cors</code><span class="swap-arrow">→</span><code class="swap-new">cors()</code></div>
  <div class="swap-card"><code class="swap-old">express-validator</code><span class="swap-arrow">→</span><code class="swap-new">validate()</code></div>
  <div class="swap-card"><code class="swap-old">express-sse</code><span class="swap-arrow">→</span><code class="swap-new">sse()</code></div>
  <div class="swap-card"><code class="swap-old">custom 4-arg middleware</code><span class="swap-arrow">→</span><code class="swap-new">errorHandler()</code></div>
</div>

## API Reference

<span class="badge-same">same</span> means your code does not change, <span class="badge-plus">differs</span> means it does something Express does not, or in another way. [Compatibility](./compatibility) shows the tests behind this.

<AccordionSection>

<AccordionItem title="Request — properties">

| Property | Status |
|---|---|
| `req.params` | <span class="badge-same">same</span> |
| `req.query` | <span class="badge-same">same</span> |
| `req.body` | <span class="badge-same">same</span> |
| `req.cookies` | <span class="badge-same">same</span>, also without `cookieParser()` |
| `req.path` | <span class="badge-same">same</span> |
| `req.method` | <span class="badge-same">same</span> |
| `req.ip` | <span class="badge-same">same</span> |
| `req.session` | <span class="badge-same">same</span> |
| `req.protocol` | <span class="badge-same">same</span> |
| `req.secure` | <span class="badge-same">same</span> |

</AccordionItem>

<AccordionItem title="Request — methods">

| Method | Status | Notes |
|---|---|---|
| `req.get(header)` | <span class="badge-same">same</span> | |
| `req.fresh` / `req.stale` | <span class="badge-same">same</span> | ETag + Last-Modified cache validation |
| `req.range(size)` | <span class="badge-same">same</span> | Range header parsing |
| `req.param(name)` | <span class="badge-plus">differs</span> | params → body → query, as in Express 4. Express 5 removed it |
| `req.acceptsCharsets()` | <span class="badge-same">same</span> | |
| `req.acceptsEncodings()` | <span class="badge-same">same</span> | |
| `req.acceptsLanguages()` | <span class="badge-same">same</span> | |
| `req.is(type)` | <span class="badge-same">same</span> | |
| `req.accepts(type)` | <span class="badge-same">same</span> | |

</AccordionItem>

<AccordionItem title="Response — methods">

| Method | Status | Notes |
|---|---|---|
| `res.json()` | <span class="badge-same">same</span> | |
| `res.send()` | <span class="badge-plus">differs</span> | Numbers and booleans are sent as text; Express 5 sends JSON. All else is the same |
| `res.status()` | <span class="badge-same">same</span> | |
| `res.set()` | <span class="badge-same">same</span> | |
| `res.cookie()` | <span class="badge-same">same</span> | |
| `res.redirect()` | <span class="badge-same">same</span> | |
| `res.sendStatus()` | <span class="badge-same">same</span> | |
| `res.sendFile()` | <span class="badge-same">same</span> | Relative paths work without `root` |
| `res.jsonp()` | <span class="badge-same">same</span> | |
| `res.download()` | <span class="badge-same">same</span> | |
| `res.attachment()` | <span class="badge-same">same</span> | |
| `res.end()` | <span class="badge-same">same</span> | |
| `res.render()` | <span class="badge-same">same</span> | With a callback nothing is sent, as in Express |

</AccordionItem>

<AccordionItem title="Routing & server">

| API | Status | Notes |
|---|---|---|
| `app.get/post/put/delete()` | <span class="badge-same">same</span> | |
| `app.use()` | <span class="badge-same">same</span> | Array path mounting supported |
| `app.route(path)` | <span class="badge-same">same</span> | Chainable route definitions |
| `bunway.Router()` | <span class="badge-same">same</span> | Also `import { Router } from "bunway"`, with or without `new` |
| `mergeParams`, `strict`, `caseSensitive` | <span class="badge-same">same</span> | Options of `Router()` |
| `req.res` / `res.req` | <span class="badge-same">same</span> | Cross-references set during dispatch |
| `res.app` | <span class="badge-same">same</span> | |
| Regex routes | <span class="badge-same">same</span> | `app.get(/\/fly$/, handler)` |
| `app.all('*', handler)` | <span class="badge-same">same</span> | As in Express 4; Express 5 needs `/*name`, which works too |
| Sub-app mounting | <span class="badge-same">same</span> | `app.mountpath` + `app.path()` |
| `app.listen({ tls: opts })` | <span class="badge-plus">differs</span> | No `https.createServer()` |
| `app.listen()` | <span class="badge-plus">differs</span> | Returns Bun's `Server`. `address()`, `close()` and `on()` work as in Node |
| `http.createServer(app)` | <span class="badge-same">same</span> | For packages requiring a Node server. The [benchmarks](./performance.md) use `app.listen()`. |
| `app.render()`, `app.on("mount")`, `app.request`, `app.response` | <span class="badge-same">same</span> | |
| `app.set("view engine", "ejs")` | <span class="badge-same">same</span> | Loads the engine by name |
| `app.close(cb)` | <span class="badge-plus">differs</span> | Express: `server.close(cb)`. Also returns a promise |

</AccordionItem>

</AccordionSection>

---

Ready? [Get started →](/guide/getting-started) or jump straight to [Middleware →](/middleware/index)

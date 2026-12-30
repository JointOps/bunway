---
title: Roadmap & Contributions
description: Explore bunWay's community roadmap, what has shipped, and how to contribute.
---

# Roadmap & Contributions

What has shipped, what may come next, and how to take part.

## Philosophy

- **Express-compatible** – same `(req, res, next)` signature and middleware patterns you know
- **Bun-native** – built on `Bun.serve()` and web `Request`/`Response`
- **Batteries included** – one package for routing, middleware, sessions, security, observability
- **Community-led** – we build what developers actually need

<div class="timeline">
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 0 · Complete</span>
    <h3>Core MVP</h3>
    <p>Express-compatible foundation with Bun-native primitives.</p>
    <ul>
      <li><code>BunRequest</code>, <code>BunResponse</code> with Express-style APIs</li>
      <li>Express-compatible <code>(req, res, next)</code> handler signature</li>
      <li>Router verbs, params, sub-routers, middleware, 404 fallback</li>
      <li><code>bunway()</code> factory + <code>app.listen()</code></li>
      <li>Built-ins: <code>errorHandler</code>, <code>cors</code>, <code>json</code>, <code>urlencoded</code>, <code>text</code></li>
      <li>Comprehensive Bun test suite</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 1 · Complete</span>
    <h3>HTTP niceties & DX</h3>
    <p>Polished developer experience with essential middleware.</p>
    <ul>
      <li><code>cookieParser()</code> – parse/set cookies, signed cookies</li>
      <li><code>helmet()</code> – security headers</li>
      <li><code>compression()</code> – gzip/br/deflate compression</li>
      <li><code>serveStatic()</code> – static file serving with cache controls</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 2 · Complete</span>
    <h3>Sessions & auth</h3>
    <p>Stateful applications with sessions and authentication.</p>
    <ul>
      <li><code>session()</code> – session middleware with Memory/File stores</li>
      <li><code>csrf()</code> – CSRF protection (double-submit cookie pattern)</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 3 · Complete</span>
    <h3>Streaming & uploads</h3>
    <p>Advanced request handling for modern applications.</p>
    <ul>
      <li><code>upload()</code> – multipart/form-data with memory & disk storage</li>
      <li><code>sse()</code> – Server-Sent Events with heartbeat support</li>
      <li><code>app.ws()</code> – WebSocket routes</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 4 · Complete</span>
    <h3>QoS & protection</h3>
    <p>Limits for clients and slow requests.</p>
    <ul>
      <li><code>rateLimit()</code> – rate limiting with Memory store</li>
      <li><code>timeout()</code> – request timeout with configurable response</li>
      <li><code>hpp()</code> – HTTP Parameter Pollution protection</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 5 · Complete</span>
    <h3>Observability & DX polish</h3>
    <p>Visibility and developer utilities for production apps.</p>
    <ul>
      <li><code>logger()</code> – morgan-style request logging with color support</li>
      <li><code>requestId()</code> – request ID propagation</li>
      <li><code>responseTime()</code> – response time header</li>
      <li><code>methodOverride()</code> – HTTP method override for legacy clients</li>
      <li><code>favicon()</code> – efficient favicon serving with ETag caching</li>
      <li><code>validate()</code> – request validation middleware</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge success">Phase 6 · Complete</span>
    <h3>Security & Express compatibility</h3>
    <p>Version 1.2: middleware order as in Express, and the same requests sent to Express 5 and bunWay to compare them.</p>
    <ul>
      <li>Security fixes across the router, static files, uploads and sessions</li>
      <li>Express 5 paths, typed <code>req.params</code></li>
      <li>Zod, Valibot and ArkType schemas in <code>validate()</code></li>
      <li>Shared stores for <code>rateLimit()</code></li>
      <li>Byte ranges in <code>serveStatic()</code></li>
      <li>Node request streams and <code>http.createServer(app)</code></li>
      <li>The options of the Express counterparts, IETF rate limit headers, compression of files and streams</li>
      <li>Five new middleware: <code>originCheck()</code>, <code>ipFilter()</code>, <code>serverTiming()</code>, <code>trailingSlash()</code>, <code>detectLanguage()</code></li>
      <li>An express mode for the few deliberate differences</li>
    </ul>
  </div>
  <div class="timeline__node">
    <span class="timeline__badge upcoming">Next</span>
    <h3>Ideas</h3>
    <p>Not promised, and without a date.</p>
    <ul>
      <li class="todo">Metrics endpoint (Prometheus)</li>
      <li class="todo">The <a href="/guide/compatibility#missing-members">Express members that are still missing</a></li>
    </ul>
  </div>
</div>

## Where we need help

- **Compatibility** – pick a package that [does not work yet](/guide/compatibility) and find out why
- **Option parity** – compare a middleware with its Express counterpart and send the missing option
- **Performance** – benchmarks and profiling
- **Docs** – examples and corrections

If something is missing or broken, **open an issue**. If you know how to fix it, **open a PR**.

## How to contribute

::: tip Getting started
Pick something from the list above, open an issue to discuss the approach, and build on Bun's native APIs.
:::

1. **Pick a task** – from the list above, or something you hit in your own project
2. **Open an issue** – describe the gap, expected vs actual behaviour, and your proposed approach
3. **Build it** – without runtime dependencies, behaving like Express
4. **Test & document** – Bun tests + update the relevant docs page
5. **Submit a PR** – we'll review and iterate together

## Development workflow

```bash
bun install           # Install deps
bun run test          # Run test suite
bun run typecheck     # TypeScript check
bun run compat        # Compare with Express 5
bun run format        # Prettier formatting
bun run docs:dev      # VitePress docs (development)
```

`bun run prepare:dist` builds the publishable package.

<style>
.timeline__badge.success { background: #10b981; }
.timeline__badge.progress { background: #f59e0b; }
.timeline__badge.upcoming { background: #6366f1; }
.done { color: #10b981; }
.done::before { content: "✓ "; font-weight: bold; }
.todo { color: #6b7280; }
.todo::before { content: "○ "; }
</style>

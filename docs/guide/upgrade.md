---
title: Upgrading from bunWay 1.x
description: Protect routes before switching to bunWay 2.0.0 and check request, response and middleware changes.
---

# Upgrading from bunWay 1.x

::: danger Check access before upgrading
In 2.0.0, handlers run in registration order. A route that answers before authentication runs can expose private data. Express mode follows the same order.
:::

## Move guards first

In this example, `auth` rejects anonymous requests with 401 and calls `next()` only for an authorized user. On 1.1.0 a late global guard could still reject the request. **This order is unsafe in 2.0.0.**

```ts
app.get("/account", showAccount)
app.use(auth)
```

Register the guard first. Put deliberately public routes above it.

```ts
app.get("/health", (_req, res) => res.send("ok"))
app.use(auth)
app.get("/account", showAccount)
app.use("/admin", adminRouter)
```

Apply this change on 1.x first. Test both versions. A parent guard could be skipped for mounted routers on 1.x, so retain route-level checks during the transition. Check groups, static files and WebSocket upgrades too. For each protected path, assert an anonymous request is denied without returning private data, a user without permission is rejected, and an authorized user succeeds. Verify public health checks still work.

The [routing, request, middleware and JSON optimizations](./performance.md) are automatic. Benchmark after verifying your authentication and route order.

## Update the runtime and dependency

Use Bun 1.4.0 or later in development, CI and production. Once 2.0.0 is published, run `bun add bunway@2` on a branch and review the lockfile. During review, install a locally packed tarball from the built `dist` directory. Keep the previous build and its lockfile for rollback.

## Check application behavior

| Area | What to verify |
| --- | --- |
| Paths | Matching ignores case by default. Set `app.set("case sensitive routing", true)` if needed. A guard on `/api` does not cover `/apikeys`. Named wildcards return arrays. Params are decoded and malformed escapes return 400. Replace string backreferences with a RegExp. |
| Proxy and rate limits | Count hops from the socket peer. With one trusted proxy, use 1 only if every path has one proxy and it sanitizes forwarded headers. Test direct connections and IPv6 limits, now grouped by /56. |
| CORS and sessions | Use an explicit allowlist such as `cors({ origin: ["https://app.example.com"], credentials: true })`. Missing or wildcard origins throw with credentials. Avoid reflecting arbitrary origins. Check session ID rotation on Passport login and logout. |
| Tokens | Use distinct token vault secrets. Refresh token reuse ends the login by default. Handle JWT failures by checking `UnauthorizedError` and its code. |
| Input | Query keys such as `size` are data. Use `getAll()` for repeats. With HPP, `get()` returns the last value. Repeated form fields become arrays and extended parsing builds nested objects. Check body limits and 413 handling. |
| Uploads | Defaults are 10 MiB per file, 10 files and 100 fields. Check explicit `maxCount` and `limits` against your forms. |
| Static files | Set `maxAge` in milliseconds, e.g. 60000 for one minute. Test directory redirects, dot directories including `/.well-known`, rooted paths, file types, ranges and conditional GETs. |
| Responses | Numbers and booleans use JSON. Expect `application/json; charset=utf-8` and 304 for matching ETags. Check encoded redirects, invalid headers and status codes, and explicitly send rendered HTML in callbacks. Clone reused Response objects. |
| Errors and lifecycle | Every handler must answer or pass control. Middleware calling `next("route")` advances normally. Production 5xx messages are masked by default. Logs run on completion. Check compression of streams and files, end event streams before graceful shutdown and expect WebSocket close code 1001. |

Review the [full breaking changes](https://github.com/JointOps/bunway/blob/main/CHANGELOG.md) and [Express compatibility limits](./compatibility.md). Rehearse the upgrade with your actual proxy, session store and client tests before rolling out.

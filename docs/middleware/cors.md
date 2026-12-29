---
title: CORS Middleware
description: Allow other origins to call your bunWay app, with allow lists, credentials and preflight handling.
---

# CORS Middleware

`cors()` tells browsers which other origins may read your responses. It does not protect the server: requests from an origin that is not allowed still run your handlers, they only get no CORS headers.

::: tip Coming from Express?
Most options have the names of the `cors` package. The differences: a custom `origin` function gets `(origin, req)` and returns its answer instead of calling a callback, `methods` and the header options are lists, `maxAge` defaults to 600 seconds, and `optionsSuccessStatus` does not exist (it is `204`).
:::

## Basic usage

```ts
import { cors } from "bunway";

// Pick one
app.use(cors()); // any origin, without cookies
app.use(cors({ origin: "https://app.example.com" }));
app.use(cors({ origin: true })); // answers with the origin of the request
```

Set `credentials: true` to allow cookies/authorization headers. This needs an explicit `origin`: with `"*"` or none, `cors()` throws, because every site could then read your visitors' data.

```ts
app.use(cors({ origin: ["https://app.example.com"], credentials: true }));
```

::: tip Credentials
`origin: true` with `credentials: true` lets **every** site read responses made with your visitors' cookies. Use a list of the origins you trust.
:::

## Allow list patterns

- `string` – match exact origin
- `RegExp` – pattern match. Anchor it: `/^https:\/\/(.+\.)?example\.com$/`
- `(origin, req) => string | false` – custom logic (return the origin to allow, `false` to block)
- Arrays combine multiple strings/regexes

```ts
app.use(
  cors({
    origin: (origin, req) => {
      if (origin === "http://localhost:5173" && process.env.NODE_ENV !== "production") return origin;
      return tenantOrigins.has(origin) ? origin : false;
    },
  })
);
```

## Preflight requests

Preflight (`OPTIONS`) requests are answered automatically with:

- `Access-Control-Allow-Origin`
- `Access-Control-Allow-Methods` (customizable via `methods` option)
- `Access-Control-Allow-Headers` (explicit list or echo request header)
- `Access-Control-Allow-Credentials` when `credentials: true`
- `Access-Control-Max-Age` (default 600 seconds)

Responses also get `Vary: Origin`, so caches keep them apart.

::: warning Custom OPTIONS handlers
`cors()` answers preflight requests from allowed origins with `204`, so an `app.options()` route after it does not see them. Set `preflightContinue: true` to handle them yourself. A preflight from another origin, or an `OPTIONS` request without `Origin`, goes on to your routes.
:::

## Header merging

The headers are kept when your handler returns its own `Response`:

```ts
app.get("/raw", () => new Response("raw", { status: 202 }));
// CORS headers still applied!
```

## Options reference

:::details CORS Options reference

- **`origin`**: `"*"` | `true` | `string` | `RegExp` | `(string | RegExp)[]` | `(origin, req) => string | false`
  - Decide which origins are allowed. With `false` the response gets no CORS headers. The default `"*"` cannot be combined with `credentials: true`.
- **`credentials`**: `boolean` (default `false`)
  - Allow cookies and `Authorization`. `cors()` throws if `origin` is missing or `"*"`.
- **`methods`**: `string[]` (default `['GET','HEAD','PUT','PATCH','POST','DELETE','OPTIONS']`)
  - Methods named in preflight responses.
- **`allowedHeaders`**: `string[]`
  - Force a specific allow-list instead of echoing `Access-Control-Request-Headers`.
- **`exposedHeaders`**: `string[]`
  - Populate `Access-Control-Expose-Headers`.
- **`maxAge`**: `number` (default `600`)
  - Cache duration (seconds) for successful preflight responses.
- **`preflightContinue`**: `boolean` (default `false`)
  - Pass preflight requests to the next handler instead of responding immediately.

:::

CORS does not apply to WebSockets. Check the origin there yourself, see [WebSockets](/guide/websockets).

For type details see `CorsOptions` in the [API Reference](https://bunway.jointops.dev/api/index.html).

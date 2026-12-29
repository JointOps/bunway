---
title: CORS Middleware
description: Allow other origins to call your bunWay app, with allow lists, credentials and preflight handling.
---

# CORS Middleware

`cors()` tells browsers which other origins may read your responses. It does not protect the server: requests from an origin that is not allowed still run your handlers, they only get no CORS headers.

::: tip Coming from Express?
The options are those of the `cors` package, including `cors((req, callback) => …)` and `origin: (origin, callback) => …`. Two differences: `credentials: true` needs an explicit `origin`, and `maxAge` defaults to 600 seconds.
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
- `(origin, req) => string | boolean` – custom logic. Return `true` or the origin to allow it, `false` to block it; a promise works too
- `(origin, callback) => void` – the same as in the `cors` package: `callback(null, true)`. Which form is meant is told by whether you return something or call the second argument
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

## Different options per request

```ts
app.use(cors((req, callback) => {
  callback(null, req.path.startsWith("/public") ? { origin: "*" } : { origin: "https://app.example.com", credentials: true });
}));
```

You can also return the options, or a promise of them.

## Preflight requests

Preflight (`OPTIONS`) requests are answered automatically with:

- `Access-Control-Allow-Origin`
- `Access-Control-Allow-Methods` (customizable via `methods` option)
- `Access-Control-Allow-Headers` (explicit list or echo request header)
- `Access-Control-Allow-Credentials` when `credentials: true`
- `Access-Control-Max-Age` (default 600 seconds)

Responses also get `Vary: Origin`, so caches keep them apart.

::: warning Custom OPTIONS handlers
`cors()` answers preflight requests from allowed origins with `204` (`optionsSuccessStatus`), so an `app.options()` route after it does not see them. Set `preflightContinue: true` to handle them yourself. A preflight from another origin, or an `OPTIONS` request without `Origin`, goes on to your routes.
:::

## Header merging

The headers are kept when your handler returns its own `Response`:

```ts
app.get("/raw", () => new Response("raw", { status: 202 }));
// CORS headers still applied!
```

## Options reference

:::details CORS Options reference

- **`origin`**: `"*"` | `true` | `string` | `RegExp` | `(string | RegExp)[]` | function
  - Decide which origins are allowed. With `false` the response gets no CORS headers. The default `"*"` cannot be combined with `credentials: true`.
- **`credentials`**: `boolean` (default `false`)
  - Allow cookies and `Authorization`. `cors()` throws if `origin` is missing or `"*"`.
- **`methods`**: `string | string[]` (default `['GET','HEAD','PUT','PATCH','POST','DELETE','OPTIONS']`)
  - Methods named in preflight responses.
- **`allowedHeaders`**: `string | string[]`
  - Force a specific allow-list instead of echoing `Access-Control-Request-Headers`.
- **`exposedHeaders`**: `string | string[]`
  - Populate `Access-Control-Expose-Headers`.
- **`maxAge`**: `number` (default `600`)
  - Cache duration (seconds) for successful preflight responses.
- **`preflightContinue`**: `boolean` (default `false`)
  - Pass preflight requests to the next handler instead of responding immediately.
- **`optionsSuccessStatus`**: `number` (default `204`)
  - Status of the answer to a preflight request.

:::

CORS does not apply to WebSockets. Check the origin there yourself, see [WebSockets](/guide/websockets).

For type details see `CorsOptions` in the [API Reference](https://bunway.jointops.dev/api/index.html).

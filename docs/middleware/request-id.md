---
title: Request ID Middleware
description: Attach a unique identifier to every request for tracing and correlation with bunWay's request-id middleware.
---

# Request ID Middleware

`requestId()` gives each request an ID as `req.id` and in the response header. If the request already has the header, that value is used.

## Basic usage

```ts
import { requestId } from "bunway";

app.use(requestId());

app.get("/info", (req, res) => {
  res.json({ requestId: req.id });
});
```

Every response gets `X-Request-Id: <uuid>`. To log it, define a token for the [`logger()`](./logger): `logger.token("id", (req) => req.id)`.

## Reusing an upstream ID

If the caller sends `X-Request-Id`, that value is reused:

```ts
// Incoming: X-Request-Id: my-trace-id
// req.id === "my-trace-id"
// Response: X-Request-Id: my-trace-id
```

Clients can send any value, so do not rely on it being unique or harmless. If your server is reachable directly, let the proxy set or remove the header. To pass the ID on, add it to your own outgoing requests.

## Custom header name

```ts
app.use(requestId({ header: "X-Trace-Id" }));
```

## Custom generator

```ts
app.use(requestId({ generator: () => Bun.randomUUIDv7() }));
```

## Suppress response header

```ts
app.use(requestId({ setHeader: false }));
// req.id is set, but no header is written to the response
```

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `header` | `string` | `"X-Request-Id"` | Header to read from the request and write to the response. |
| `generator` | `() => string` | `crypto.randomUUID` | Function that produces a new ID when none is present. |
| `setHeader` | `boolean` | `true` | Write the ID into the response header. |

For type details see `RequestIdOptions` in the API Reference.

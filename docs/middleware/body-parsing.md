---
title: Body Parsing Middleware
description: Understand how to register bunWay's body-parsing middleware for JSON, urlencoded, and text payloads.
---

# Body Parsing Middleware

bunway includes lightweight helpers for parsing common content types, just like Express. Each helper exposes the same signature and respects router-level or per-request overrides.

Register the appropriate middleware before any route that reads `req.body`.

::: tip Coming from Express?
These work exactly like `express.json()`, `express.urlencoded()`, and `body-parser.text()`.
:::

## Quick usage

```ts
import bunway, { json, urlencoded, text, raw } from "bunway";

const app = bunway();
app.use(json());
app.use(urlencoded({ limit: 64 * 1024 }));
app.use(text());
app.use(raw());
```

::: code-group

```ts [Server]
app.use(json());
app.post("/echo", (req, res) => res.json(req.body));
```

```bash [Client]
curl -X POST http://localhost:7070/echo \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada"}'
```

:::

::: tip Cached parsing
`req.body` caches its value for the rest of the request. Bun's zero-copy buffers keep things fast without re-reading the stream.
:::

Behind the scenes each helper calls the matching `BunRequest.parse*` method (`parseJson`, `parseUrlencoded`, `parseText`). Parsed bodies land on `req.body`.

## json()

```ts
app.use(json());
app.use(
  json({
    limit: 1 * 1024 * 1024,
    type: [/json$/, "application/vnd.api+json"],
  })
);
```

Options:

| Option    | Type                                             | Default              | Description                            |
| --------- | ------------------------------------------------ | -------------------- | -------------------------------------- |
| `limit`   | `number \| string`                               | 1 MiB                | Max payload size before returning 413 (bytes, or `"100kb"`, `"10mb"`) |
| `type`    | `string \| RegExp \| ((contentType) => boolean)` | `"application/json"` | Match strategy for enabling the parser |

If the payload exceeds the limit or JSON parsing fails, bunway returns a `413` or `400` response automatically. Oversized bodies are rejected up front from `Content-Length`, or as soon as a streamed (chunked) body passes the limit, so they are never buffered in full. An unparseable limit string throws a `TypeError` when the middleware is created.

## urlencoded()

```ts
app.use(urlencoded({ limit: 64 * 1024 }));
```

Parses `application/x-www-form-urlencoded` payloads (HTML forms) and converts them to plain objects via `Object.fromEntries(new URLSearchParams(...))`.

Options mirror `json()` (limit, type). Invalid content types are skipped gracefully.

Options:

| Option     | Type                                                | Default                               | Description                           |
| ---------- | --------------------------------------------------- | ------------------------------------- | ------------------------------------- |
| `limit`    | `number \| string`                                  | 1 MiB                                 | Max payload size before returning 413 (bytes, or `"100kb"`, `"10mb"`) |
| `extended` | `boolean`                                           | `false`                               | Parse nested objects (qs-style)       |
| `type`     | `string \| RegExp \| ((contentType) => boolean)`    | `"application/x-www-form-urlencoded"` | Match strategy for enabling the parser |

::: warning `extended` not yet implemented
`extended` is accepted for Express API compatibility but is not currently implemented. All urlencoded bodies are parsed with `URLSearchParams` — nested object syntax (`a[b]=1`) is not supported regardless of this option.
:::

## text()

```ts
app.use(text());
app.use(text({ type: /text\/(plain|csv)/ }));
```

Reads the body as text and stores it on `req.body`. Useful when accepting raw string payloads or when you want to handle serialization manually.

## raw()

```ts
app.use(raw());
app.use(
  raw({
    limit: "5mb",
    type: "application/octet-stream",
    verify: (req, res, buf, encoding) => {
      // Verify webhook signature
    },
  })
);
```

Parses request bodies as raw binary data (Buffer). This is essential for webhook endpoints that require signature verification, such as Stripe, GitHub, or PayPal webhooks.

Options:

| Option   | Type                                                    | Default                       | Description                                        |
| -------- | ------------------------------------------------------- | ----------------------------- | -------------------------------------------------- |
| `limit`  | `number \| string`                                      | `"100kb"`                     | Max payload size (supports "kb", "mb", "gb" units) |
| `type`   | `string \| RegExp \| ((contentType) => boolean)`        | `"application/octet-stream"`  | Match strategy for enabling the parser             |
| `verify` | `(req, res, buf: Buffer, encoding: string) => void`     | `undefined`                   | Callback to verify the raw body (e.g., signatures) |

The `verify` callback receives the raw Buffer before it's assigned to `req.body`, allowing you to validate webhook signatures. If the callback throws an error, bunWay responds with `403 Forbidden`.

### Webhook signature verification example

```ts
import crypto from "crypto";
import bunway, { raw } from "bunway";

const app = bunway();

app.post(
  "/webhook/stripe",
  raw({
    type: "application/json", // Stripe sends JSON but needs raw body
    verify: (req, res, buf) => {
      const signature = req.get("stripe-signature");
      const secret = process.env.STRIPE_WEBHOOK_SECRET!;

      const expectedSig = crypto
        .createHmac("sha256", secret)
        .update(buf)
        .digest("hex");

      if (signature !== expectedSig) {
        throw new Error("Invalid signature");
      }
    },
  }),
  (req, res) => {
    // req.body is a Buffer containing the raw payload
    const event = JSON.parse(req.body.toString());
    res.json({ received: true });
  }
);
```

### Size limit with string format

```ts
app.use(
  raw({
    limit: "5mb", // or "500kb", "1.5mb", "1gb"
  })
);
```

### Custom content-type matching

```ts
// Match multiple webhook providers
app.use(
  raw({
    type: /^application\/(webhook|stripe|github)/,
  })
);

// Function-based matching
app.use(
  raw({
    type: (ct) => ct.startsWith("application/") && ct.includes("webhook"),
  })
);
```

::: warning Buffer output
Unlike `json()` or `urlencoded()`, `raw()` sets `req.body` to a `Buffer` instance. Convert to string with `req.body.toString()` or parse as JSON with `JSON.parse(req.body.toString())` if needed.
:::

## Middleware pipeline

Body-parsing middleware fits into the standard middleware chain like any other `app.use()` call:

1. Global middleware you registered (`cors()`, logging, etc.).
2. Body-parsing middleware (`json()`, `urlencoded()`, etc.) populates `req.body` for matching content types.
3. Your route-specific middleware/handlers run with the parsed payload.

Skip redundant work by calling `req.isBodyParsed()` inside custom middleware to avoid duplicate parsing.

The parsers are cheap to mount globally: when a request has no matching `Content-Type` (every `GET`, for example) or its body was already parsed, they call `next()` synchronously without reading the body or allocating a promise. Only requests they actually parse go asynchronous.

## Error handling

If parsing fails (invalid JSON, payload too large, a `raw()` `verify` callback throwing), the body parser calls `next(err)` with an `HttpError` carrying the right status (`400`/`413`/`403`) — it never responds directly. With no custom [`errorHandler()`](error-handler.md) mounted, bunway's default error handling produces the same `413`/`400`/`403` response automatically; with one mounted, it sees and can react to body-parsing errors like any other error in the pipeline.

---

Next: explore the [`cors()` middleware](cors.md) or browse the [API Reference](https://bunway.jointops.dev/api/index.html) for option type definitions.

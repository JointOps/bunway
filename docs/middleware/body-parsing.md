---
title: Body Parsing Middleware
description: Understand how to register bunWay's body-parsing middleware for JSON, urlencoded, text and raw payloads.
---

# Body Parsing Middleware

Each parser reads one content type into `req.body`. Register it before the routes that read `req.body`. A body with another content type is left alone.

::: tip Coming from Express?
These replace `express.json()`, `express.urlencoded()`, `express.text()` and `express.raw()`. The options are the same. Two defaults differ, unless you switch on [express mode](/guide/express-migration#express-mode): the limit of the first three is 1 MB, where Express has 100 KB, and `strict` is off.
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
curl -X POST http://localhost:3000/echo \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada"}'
```

:::

::: tip Cached parsing
The body is read once. After `json()` you can still get the text with `await req.rawText()`.
:::

## json()

```ts
app.use(json());
app.use(
  json({
    limit: 1 * 1024 * 1024,
    type: ["application/json", "application/vnd.api+json"],
  })
);
```

Options:

| Option    | Type                                             | Default              | Description                            |
| --------- | ------------------------------------------------ | -------------------- | -------------------------------------- |
| `limit`   | `number \| string`                               | 1 MB                 | Largest body, such as `"10mb"`. More gives 413 |
| `type`    | `string \| RegExp \| function`, or a list of strings and RegExps | `"application/json"` | Which content types to parse |
| `strict`  | `boolean`                                        | `false`              | Accept only objects and arrays |
| `reviver` | `(key, value) => any`                            | —                    | Passed to `JSON.parse()` |
| `inflate` | `boolean`                                        | `true`               | Accept bodies compressed with gzip, deflate or br. `limit` counts the size after decompression |
| `verify`  | `(req, res, buf, encoding) => void`              | —                    | Check the bytes before they are parsed |

Invalid JSON gives `400`. An empty body gives `{}`. Unless `strict` is set, any JSON value is accepted, also `1` or `"text"`. Types such as `application/vnd.api+json` need the `type` option.

## urlencoded()

```ts
app.use(urlencoded({ limit: 64 * 1024 }));
```

Parses HTML form data into a plain object.

Options:

| Option     | Type                                                | Default                               | Description                           |
| ---------- | --------------------------------------------------- | ------------------------------------- | ------------------------------------- |
| `limit`    | `number \| string`                                  | 1 MB                                  | Largest body. More gives 413          |
| `extended` | `boolean`                                           | `false`                               | Parse nested objects (qs-style)       |
| `depth`    | `number`                                            | `32`                                  | Nesting levels, with `extended`       |
| `parameterLimit` | `number`                                      | `1000`                                | Most parameters                       |
| `type`     | as in `json()`                                      | `"application/x-www-form-urlencoded"` | Which content types to parse          |
| `defaultCharset` | `string`                                      | `"utf-8"`                             | Used when the client names none       |
| `inflate`, `verify` | as in `json()`                             |                                       |                                       |

With `extended: true`, `a[b]=1&c[]=2` gives `{ a: { b: "1" }, c: ["2"] }`. Deeper nesting or more parameters than allowed gives `400`. Without `extended`, only repeated fields become arrays.

## text()

```ts
app.use(text());
app.use(text({ type: /text\/(plain|csv)/ }));
```

Reads the body into `req.body` as a string. Default `type`: `text/plain`; `"text/*"` matches every text type. `limit`, `inflate` and `verify` are as in `json()`, `defaultCharset` as in `urlencoded()`.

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

Reads the body into `req.body` as a `Buffer`. Use it where you need the exact bytes, such as webhooks with a signature.

Options:

| Option   | Type                                                    | Default                       | Description                                        |
| -------- | ------------------------------------------------------- | ----------------------------- | -------------------------------------------------- |
| `limit`  | `number \| string`                                      | `"100kb"`                     | Max payload size (supports "kb", "mb", "gb" units) |
| `type`   | as in `json()`                                          | `"application/octet-stream"`  | Which content types to read                        |
| `verify` | `(req, res, buf: Buffer, encoding: string) => void`     | `undefined`                   | Callback to verify the raw body (e.g., signatures) |

`inflate` is as in `json()`.

All four parsers take `verify`. It gets the bytes before they are parsed, for example to check a webhook signature. If it throws, or returns a promise that rejects, the request is refused with the error's status, or `403`.

### Webhook signature verification example

GitHub signs the body with HMAC-SHA256:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import bunway, { raw } from "bunway";

const envGithubWebhookSecret = process.env.GITHUB_WEBHOOK_SECRET;
if (!envGithubWebhookSecret) throw new Error("Set GITHUB_WEBHOOK_SECRET");

const app = bunway();

app.post(
  "/webhook/github",
  raw({
    type: "application/json",
    limit: "25mb",
    verify: (req, res, buf) => {
      const sent = Buffer.from(req.get("x-hub-signature-256") ?? "");
      const expected = Buffer.from(
        "sha256=" + createHmac("sha256", envGithubWebhookSecret).update(buf).digest("hex"),
      );
      if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
        throw new Error("Invalid signature");
      }
    },
  }),
  (req, res) => {
    const event = JSON.parse((req.body as Buffer).toString());
    res.json({ received: true });
  }
);
```

Other services sign differently. For Stripe, pass `req.body` from `raw({ type: "application/json" })` to the `stripe` package's `webhooks.constructEventAsync()`.

If you also use `app.use(json())`, register the webhook route before it. Otherwise `json()` has already parsed the body.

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
app.use(raw({ type: /^image\// }));

// Function-based matching
app.use(
  raw({
    type: (ct) => ct.startsWith("application/") && !ct.includes("json"),
  })
);
```

::: warning Buffer output
Unlike `json()` or `urlencoded()`, `raw()` sets `req.body` to a `Buffer` instance. Convert to string with `req.body.toString()` or parse as JSON with `JSON.parse(req.body.toString())` if needed.
:::

## Custom parsers

In your own parser, check `req.isBodyParsed()` first. Setting `req.body` marks the body as parsed, so later parsers skip it.

## Error handling

If parsing fails (invalid JSON, payload too large, a `verify` callback throwing), the body parser calls `next(err)` with an `HttpError` carrying the right status (`400`/`413`/`403`) — it never responds directly. With no custom [`errorHandler()`](error-handler.md) mounted, bunway's default error handling produces the same `413`/`400`/`403` response automatically; with one mounted, it sees and can react to body-parsing errors like any other error in the pipeline.

---

Next: explore the [`cors()` middleware](cors.md) or browse the [API Reference](https://bunway.jointops.dev/api/index.html) for option type definitions.

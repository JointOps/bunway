---
title: Error Handler Middleware
description: Catch and format errors in bunWay using errorHandler(), with logging hooks and HttpError support.
---

# Error Handler Middleware

`errorHandler()` turns errors into JSON responses and can log them. Without it, bunWay still answers errors with JSON; add it for logging or for details during development.

## Usage

Put it after your routes, as in Express:

```ts
import bunway, { errorHandler, HttpError } from "bunway";

const app = bunway();

app.get("/secret", () => {
  throw new HttpError(403, "Forbidden");
});

app.use(errorHandler({ logger: console.error }));
```

- Thrown `HttpError`s become responses with their status, body, and headers.
- Other errors give their `status` or `statusCode`, or 500, with `{"error":"Internal Server Error"}` in production.
- Do not throw a `Response`: only its status would be used. Return it instead.

## HttpError Class

Throw structured HTTP errors with status codes, custom headers, and body:

```ts
import { HttpError } from "bunway";

// Basic usage
throw new HttpError(404, "User not found");

// With custom headers
throw new HttpError(401, "Unauthorized", {
  headers: { "WWW-Authenticate": "Bearer" }
});

// With custom body
throw new HttpError(422, "Validation failed", {
  body: {
    error: "Validation failed",
    fields: { email: "Invalid email format" }
  }
});

// With cause for error chaining
throw new HttpError(500, "Database error", {
  cause: originalError
});
```

### HttpError Constructor

```text
new HttpError(status: number, message?: string, options?: HttpErrorOptions)
```

### HttpErrorOptions

```ts
interface HttpErrorOptions {
  cause?: unknown;                    // Original error for chaining
  headers?: Record<string, string>;   // Custom response headers
  body?: unknown;                     // Custom response body
}
```

### HttpError Properties

| Property | Type | Description |
|----------|------|-------------|
| `status` | `number` | HTTP status code |
| `message` | `string` | Error message |
| `headers` | `Record<string, string>` | Custom headers to include |
| `body` | `unknown` | Custom body (defaults to `{ error: message }`) |
| `name` | `string` | Always `"HttpError"` |

## isHttpError Helper

Type guard to check if an error is an HttpError:

```ts
import { isHttpError, HttpError } from "bunway";

function handleError(err: unknown) {
  if (isHttpError(err)) {
    // TypeScript knows err is HttpError here
    console.log(err.status);  // e.g., 404
    console.log(err.body);    // e.g., { error: "Not found" }
  }
}
```

Useful in custom error handling middleware:

```ts
app.use((err, req, res, next) => {
  if (isHttpError(err)) {
    return res.status(err.status).json(err.body);
  }
  // Handle other error types
  res.status(500).json({ error: "Internal error" });
});
```

## Development mode

Unless the app's `env` setting is `"production"` (by default that is `NODE_ENV`), errors other than `HttpError` are answered with their message, stack trace, type, method and path. Set `NODE_ENV=production` on your server, otherwise visitors see them.

```ts
app.use(errorHandler({ development: true }));
```

## Logging

`logger` gets every error, `HttpError`s too. If it throws, the response is still sent:

```ts
app.use(
  errorHandler({
    logger: (error, req) => {
      console.error(`Error on ${req.method} ${req.path}:`, error);
    },
  })
);
```

Or write to the app's [`"logger"` setting](/guide/core-primitives#custom-logger), which is the console unless you set another:

```ts
app.set("logger", myLogger); // an object with info, warn and error
app.use(errorHandler({ useAppLogger: true }));
```

## Response format

When a handler throws `HttpError(404, "Not found")`:

```http
HTTP/1.1 404 Not Found
Content-Type: application/json; charset=utf-8

{"error":"Not found"}
```

In development mode, another error gives:

```json
{
  "error": "Cannot read properties of undefined",
  "method": "GET",
  "path": "/users/123",
  "timestamp": "2026-01-15T10:30:00.000Z",
  "stack": "TypeError: Cannot read …",
  "type": "TypeError"
}
```

## Options reference

| Option           | Type                              | Default                           | Description                      |
| ---------------- | --------------------------------- | --------------------------------- | -------------------------------- |
| `logger`         | `(error, req) => void`            | –                                 | Custom error logging function    |
| `useAppLogger`   | `boolean`                         | `false`                           | Log to the app's `"logger"` setting |
| `log`            | `boolean` or `(error, text, req, res) => void` | –                    | As in the `errorhandler` package. `false` logs nothing |
| `development`    | `boolean`                         | the `env` setting is not `"production"` | Enable verbose error responses   |
| `includeStack`   | `boolean`                         | `false` (auto in dev)             | Include stack traces             |
| `showRequestInfo`| `boolean`                         | `false` (auto in dev)             | Include method/path in response  |

## Tips

- Headers that middleware has set, such as those of `cors()`, are on error responses too.
- In production the message of a 5xx error is replaced by the standard text and written to the log. Set `expose: true` on an error whose message clients should see. 4xx messages are always shown.

For option details see `ErrorHandlerOptions` in the [API Reference](https://bunway.jointops.dev/api/index.html).

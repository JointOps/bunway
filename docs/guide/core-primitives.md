---
title: Request & Response Primitives
description: Explore bunWay's BunRequest and BunResponse helpers to understand how Express-compatible handlers work with Bun-native primitives.
---

# Request & Response Primitives

`req` and `res` provide Express-style methods on top of Bun's `Request` and `Response`.

## Handler Signature

Ordinary HTTP handlers receive three arguments. [Error handlers](/middleware/error-handler) take four arguments in the order `(err, req, res, next)`.

```ts
app.use((req, res, next) => {
  console.log(req.method, req.path);
  next();
});
```

| Argument | Type           | Description                                    |
| -------- | -------------- | ---------------------------------------------- |
| `req`    | `BunRequest`   | Express-like request with params, query, body  |
| `res`    | `BunResponse`  | Express-like response with json(), send(), etc |
| `next`   | `NextFunction` | Call to continue the middleware chain          |

## BunRequest

`BunRequest` wraps Bun's native `Request` with Express-style helpers:

```ts
app.use(json()); // fills req.body

app.post("/users/:id", (req, res) => {
  const id = req.params.id;
  const status = req.query.status; // or req.query.get("status")
  const body = req.body;

  res.json({ id, status, body });
});
```

### Properties

| Property       | Type                     | Description                           |
| -------------- | ------------------------ | ------------------------------------- |
| `params`       | from the path            | Route parameters: `/users/:id` gives `{ id: string }` |
| `query`        | object                   | Query parameters: `req.query.foo`, or `get()`, `getAll()` and `has()`. A repeated parameter is an array |
| `body`         | `any`                    | Set by a body parser, otherwise `undefined`. `validate()` gives it a type |
| `locals`       | `Record<string, any>`     | Per-request storage for middleware (bunWay only) |
| `path`         | `string`                 | URL pathname; relative to the mount path inside a router |
| `url` / `originalUrl` / `baseUrl` | `string` | Path and query seen by this router / as requested / the mount path |
| `method`       | `string`                 | HTTP method                           |
| `headers`      | object                   | Request headers: `req.headers.host`, or `req.headers.get("host")` |
| `cookies`      | `Record<string, string>` | Cookies, also without `cookieParser()` |
| `signedCookies`| `Record<string, string \| false>` | Signed cookies, checked by `cookieParser(secret)`; `false` if the signature is wrong |
| `ip` / `ips`   | `string` / `string[]`    | Client address, and the proxy chain, according to `trust proxy`. On a machine with IPv6 an IPv4 client appears as `::ffff:127.0.0.1`, as in Node; `ipFilter()`, `rateLimit()` and `trust proxy` treat it as IPv4 |
| `hostname` / `protocol` / `secure` | | Read `X-Forwarded-Host` and `X-Forwarded-Proto` when the proxy is trusted |
| `subdomains` / `xhr` | `string[]` / `boolean` | As in Express |
| `fresh` / `stale` | `boolean`             | Whether the client's cached copy is valid |
| `route`        | `{ path, method }`       | The matched route |
| `id`           | `string`                 | Set by `requestId()` |
| `file` / `files` | `UploadedFile` / list  | Set by `upload` |
| `user` / `auth` | `AuthUser`              | Set by `jwt()` or Passport |
| `timedout`     | `boolean`                | Set by `timeout()` |
| `session`      | `Session`                | Session data (with `session()`)       |
| `original`     | `Request`                | Original Bun Request object           |
| `socket`       | object                   | `remoteAddress`, `encrypted` and other members of a Node socket |
| `language`     | `string`                 | Set by `detectLanguage()` |

### Methods

```ts
// Parameter access
req.param("id"); // params, then body, then query
req.get("Content-Type"); // Get header value
req.header("Content-Type"); // the same

// Content negotiation
req.accepts("json", "html"); // best match, or false
req.acceptsEncodings("br", "gzip");
req.acceptsLanguages("en", "fr");
req.acceptsCharsets("utf-8");
req.is("json"); // type of the request body
req.range(1000); // parsed Range header

// Body parsing
req.isBodyParsed();                // Check if already parsed by middleware
await req.parseJson();             // Manually parse JSON body
await req.parseUrlencoded();       // Manually parse form body
await req.parseText();             // Manually parse text body

// Raw access
await req.rawBody();               // Get raw body as Uint8Array
await req.rawText();               // Get raw body as string
```

`req` is also a Node stream: `req.pipe(file)`, `req.on("data", …)` and `for await (const chunk of req)` work. The body can be read once, by a parser or as a stream.

::: tip Locals
Use `req.locals` to pass data from middleware to handlers. Express has only `res.locals`, which also works here and is what templates see. The two are separate objects.

```ts
// Auth middleware
app.use((req, res, next) => {
  req.locals.user = verifyToken(req.get("Authorization"));
  next();
});

// Route handler
app.get("/profile", (req, res) => {
  res.json(req.locals.user);
});
```

:::

## BunResponse

`BunResponse` has the response methods of Express:

```ts
app.post("/sessions", async (req, res) => {
  const session = await createSession(req);
  res
    .status(201)
    .cookie("session", session.id, { httpOnly: true })
    .json({ id: session.id });
});
```

### Methods

| Method              | Description                                      |
| ------------------- | ------------------------------------------------ |
| `status(code)`      | Set status code (chainable)                      |
| `header(name, val)` | Set response header (chainable)                  |
| `json(data)`        | Send JSON response                               |
| `send(body)`        | String as HTML, object as JSON, buffer as binary, unless a type is set |
| `text(string)`      | Send plain text (bunWay only)                    |
| `html(string)`      | Send HTML (bunWay only)                          |
| `redirect([status], url)` | Redirect (302 by default)                  |
| `cookie(n, v, opt)` | Set a cookie (chainable)                         |
| `clearCookie(name, opt)` | Clear a cookie (chainable)                  |
| `set()`, `get()`, `append()`, `removeHeader()` | Response headers      |
| `type(t)`, `vary(f)`, `location(u)`, `links(l)`, `attachment(f)` | Set one header, as in Express (chainable) |
| `sendStatus(code)`  | Send the status and its standard text            |
| `sendFile(path, opt, cb)` / `download(path, name, cb)` | Send a file |
| `format({ json, html })` | Choose by the `Accept` header               |
| `jsonp(data)`       | JSONP                                            |
| `render(view, data, callback)` | Render a template. With a callback, nothing is sent |
| `write(chunk)` / `end(chunk)` | Stream                                 |
| `flushHeaders()`    | Send headers before the body                     |
| `on("finish", fn)` / `on("close", fn)` | The response is complete / complete or aborted |

`headersSent`, `statusCode`, `locals`, `req` and `app` are properties.

### Status helpers

These are bunWay only. `ok()` and `created()` send their argument as JSON, the errors `{ "error": message }`:

```ts
res.ok({ data: "success" }); // 200
res.created({ id: 123 }); // 201
res.noContent(); // 204
res.badRequest("Invalid input"); // 400
res.unauthorized(); // 401
res.forbidden(); // 403
res.notFound(); // 404
```

::: tip Return value
`res` methods do not return a `Response`: they return `res` for chaining, or nothing. The framework builds the `Response` at the end.
:::

## Returning native Responses

Return a `Response` and headers set by middleware are added to it:

```ts
app.get("/raw", () => new Response("raw", { status: 200 }));

app.get("/stream", () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("Hello ");
      controller.enqueue("World");
      controller.close();
    },
  });
  return new Response(stream);
});
```

## Constants

### BUNWAY_DEFAULT_PORT

The default port used when `listen()` is called without a port argument:

```ts
import { BUNWAY_DEFAULT_PORT } from 'bunway';

console.log(BUNWAY_DEFAULT_PORT);  // 3000

// These are equivalent:
app.listen();
app.listen(BUNWAY_DEFAULT_PORT);
app.listen(3000);
```

## Custom Logger

Set your own logger (Pino, Winston, or any object with these methods). `errorHandler()` and `logger()` write to it with `useAppLogger: true`; framework errors and store failures always do:

```ts
import { bunway, errorHandler } from 'bunway';
import type { BunWayLogger } from 'bunway';

// Custom logger implementation
const customLogger: BunWayLogger = {
  info: (msg, meta) => console.log(`[INFO] ${msg}`, meta),
  warn: (msg, meta) => console.warn(`[WARN] ${msg}`, meta),
  error: (msg, meta) => console.error(`[ERROR] ${msg}`, meta),
  debug: (msg, meta) => console.debug(`[DEBUG] ${msg}`, meta),  // optional
};

const app = bunway();

// Set via app settings
app.set('logger', customLogger);

// Register after the routes
app.use(errorHandler({ useAppLogger: true }));
```

### BunWayLogger Interface

```ts
interface BunWayLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug?(message: string, meta?: Record<string, unknown>): void;  // optional
}
```

### Using Pino

```ts
import pino from 'pino';

const pinoLogger = pino();

const logger: BunWayLogger = {
  info: (msg, meta) => pinoLogger.info(meta, msg),
  warn: (msg, meta) => pinoLogger.warn(meta, msg),
  error: (msg, meta) => pinoLogger.error(meta, msg),
  debug: (msg, meta) => pinoLogger.debug(meta, msg),
};

app.set('logger', logger);
```

### Accessing the Logger

```ts
// Get the configured logger from anywhere with app access
const logger = app.getLogger();
logger.info('Application started', { port: 3000 });
```

## TypeScript Support

The types are exported:

```ts
import type {
  Handler,
  ErrorHandler,
  BunRequest,
  BunResponse,
  NextFunction,
  BunWayLogger,
  CookieOptions,
  RouterOptions,
  ListenOptions
} from "bunway";

const authMiddleware: Handler = (req, res, next) => {
  if (!req.get("Authorization")) {
    return res.unauthorized();
  }
  next();
};
```

`req.params` gets its type from the path, and [`validate()`](/middleware/validation) gives one to `req.body` and `req.query`. To type `req.user` and `req.session`, extend the interfaces:

```ts
declare module "bunway" {
  interface AuthUser { id: string; role: "admin" | "user" }
  interface SessionData { userId?: string }
}
```

## Next steps

Continue with the [Router](router.md) and the built-in [Middleware](/middleware/index).

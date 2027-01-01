---
title: Middleware Overview
description: Choose middleware for parsing, authentication, security, observability and serving content.
---

# Middleware Overview

The catalog counts 31 entries across 28 modules. The four body parsers count separately. Passport adapters share one entry and require Passport. Token Vault is a helper you call from routes. Compare [package compatibility](/guide/compatibility) before swapping implementations.

**Order matters in 2.0.0.** Parse input before reading it. Put authentication before protected routes and mounts. Register error handlers last. [See a safe order](/guide/upgrade).

::: tip Authentication
Choosing between JWT, Passport, and Token Vault? See the [Authentication overview](./auth) for how they compare and compose.
:::

The [ten-middleware benchmark](../guide/performance.md) measures synchronous `next()` calls and a JSON response. Async work and third-party middleware can change the result.

## Built-in Middleware

| bunWay | Comparable package | Description |
|--------|-------------------|-------------|
| [`json()`](body-parsing.md) | `express.json()` | Parse JSON request bodies |
| [`urlencoded()`](body-parsing.md) | `express.urlencoded()` | Parse URL-encoded form data |
| [`text()`](body-parsing.md) | `express.text()` | Parse plain text bodies |
| [`raw()`](body-parsing.md) | `express.raw()` | Parse raw binary request bodies |
| [`cors()`](cors.md) | `cors` | Handle CORS headers and preflight |
| [`helmet()`](security.md) | `helmet` | Set security headers |
| [`session()`](session.md) | `express-session` | Session management with stores |
| [`logger()`](logger.md) | `morgan` | Request logging with formats |
| [`csrf()`](csrf.md) | `csurf` | CSRF protection |
| [`jwt()`](jwt.md) / [`jwtSign()`](jwt.md) / [`jwtDecode()`](jwt.md) | `express-jwt` | Bearer JWT verification, signing, decoding |
| [`passportInitialize()`](passport.md) / [`passportSession()`](passport.md) / [`passportAuthenticate()`](passport.md) | `passport` | Adapters for the real `passport` package |
| [`tokenVault()`](token-vault.md) | — | Access/refresh token issuance with rotation & reuse detection |
| [`rateLimit()`](rate-limit.md) | `express-rate-limit` | Rate limiting |
| [`serveStatic()`](static.md) | `express.static()` | Serve static files |
| [`cookieParser()`](cookies.md) | `cookie-parser` | Parse and sign cookies |
| [`compression()`](compression.md)           | `compression` | Gzip/Brotli/deflate response compression |
| [`upload()`](file-uploads.md) | `multer` | File uploads (multipart/form-data) |
| [`timeout()`](./timeout)     | `connect-timeout`     | Request timeout with `req.timedout` |
| [`hpp()`](./hpp)             | `hpp`                 | HTTP Parameter Pollution protection |
| [`validate()`](./validation) | `express-validator`   | Schema-based request validation     |
| [`sse()`](sse.md)                            | `express-sse`         | Server-Sent Events with heartbeat   |
| [`responseTime()`](response-time.md)         | `response-time`       | X-Response-Time header              |
| [`requestId()`](request-id.md)               | `express-request-id`  | X-Request-Id generation             |
| [`methodOverride()`](method-override.md)     | `method-override`     | PUT/DELETE/PATCH from HTML forms    |
| [`favicon()`](favicon.md)                    | `serve-favicon`       | Serve favicon.ico with ETag         |
| [`ipFilter()`](ip-filter.md) | `express-ipfilter` | Allow or refuse requests by address |
| [`originCheck()`](origin-check.md) | — | CSRF protection without tokens |
| [`serverTiming()`](server-timing.md) | `server-timing` | Times in the browser's developer tools |
| [`trailingSlash()`](trailing-slash.md) | `express-slash` | One address per page |
| [`detectLanguage()`](detect-language.md) | — | Choose `req.language` from query, cookie or header |
| [`errorHandler()`](error-handler.md) | `errorhandler` | Turns errors into JSON responses |

## Quick Reference

### Body Parsing

```ts
import { json, urlencoded, text } from 'bunway';

app.use(json({ limit: '10mb' }));
app.use(urlencoded({ extended: true }));
app.use(text());
```

[Full documentation →](body-parsing.md)

### Security

```ts
import { helmet, csrf, rateLimit } from 'bunway';

const envCsrfSecret = process.env.CSRF_SECRET;
if (!envCsrfSecret) throw new Error("Set CSRF_SECRET");

app.use(helmet());
app.use(csrf({ secret: envCsrfSecret }));
app.use(rateLimit({ windowMs: 60000, max: 100 }));
```

[Full documentation →](security.md)

### Sessions

```ts
import { session } from 'bunway';

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

app.use(session({
  secret: envSessionSecret,
  cookie: { maxAge: 86400000 }
}));

app.get('/profile', (req, res) => {
  req.session.views = (req.session.views || 0) + 1;
  res.json({ views: req.session.views });
});
```

[Full documentation →](session.md)

### Logging

```ts
import { logger } from 'bunway';

// Pick one
app.use(logger('dev'));                    // Colored dev output
app.use(logger('combined'));               // Apache combined format
app.use(logger(':method :url :status'));   // Custom format
```

[Full documentation →](logger.md)

### Static Files

```ts
import { serveStatic } from 'bunway';

app.use(serveStatic('public'));
app.use('/assets', serveStatic('assets', {
  maxAge: 86400000,
  etag: true
}));
```

[Full documentation →](static.md)

### Cookies

```ts
import { cookieParser } from 'bunway';

const envCookieSecret = process.env.COOKIE_SECRET;
if (!envCookieSecret) throw new Error("Set COOKIE_SECRET");

app.use(cookieParser(envCookieSecret));

app.get('/preferences', (req, res) => {
  console.log(req.cookies);        // Unsigned cookies
  console.log(req.signedCookies);  // Signed cookies
  res.cookie('theme', 'dark', { maxAge: 86400000 }); // 1 day in ms
  res.json({ ok: true });
});
```

[Full documentation →](cookies.md)

### File Uploads

```ts
import { upload } from 'bunway';

app.post('/avatar', upload.single('avatar'), (req, res) => {
  res.json({ file: req.file?.originalname });
});

app.post('/photos', upload.array('photos', 5), (req, res) => {
  res.json({ count: (req.files as UploadedFile[]).length });
});
```

[Full documentation →](file-uploads.md)

### CORS

```ts
import { cors } from 'bunway';

// Pick one
app.use(cors());                                   // any origin, no cookies
app.use(cors({ origin: 'https://example.com' }));
app.use(cors({ origin: ['https://example.com'], credentials: true }));
```

[Full documentation →](cors.md)

### Error Handling

```ts
import { errorHandler, HttpError } from 'bunway';

app.get('/fail', (req, res) => {
  throw new HttpError(404, 'Not found');
});

app.use(errorHandler());
```

[Full documentation →](error-handler.md)

## Creating Custom Middleware

bunWay middleware follows the Express `(req, res, next)` signature:

```ts
import type { Handler } from 'bunway';

const myMiddleware: Handler = (req, res, next) => {
  console.log(`${req.method} ${req.path}`);
  next();
};

app.use(myMiddleware);
```

### Async Middleware

```ts
const asyncMiddleware: Handler = async (req, res, next) => {
  const user = await db.getUser(req.session.userId);
  req.user = user;
  next();
};
```

### Error Handling Middleware

A function with four parameters handles errors:

```ts
import type { ErrorHandler } from 'bunway';

const errorMiddleware: ErrorHandler = (err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
};

app.use(errorMiddleware);
```

---
title: Logger Middleware
description: Morgan-compatible request logging for bunWay with predefined and custom formats.
---

# Logger Middleware

`logger()` writes one line per request, in the formats of Morgan.

## Quick Start

```ts
import { bunway, logger } from 'bunway';

const app = bunway();

app.use(logger('dev'));

app.get('/', (req, res) => res.json({ hello: 'world' }));

app.listen(3000);
```

Output:
```
GET / 200 1.234 ms - 17
```

The line is written when the response is finished, for every request once: also for errors, 404s, files, streams and requests that the client cancelled. Mount `logger()` first, so that it sees them all. A second `logger()` in the same app is ignored.

## Predefined Formats

### `dev`

Colored output for development. Status codes are color-coded.

```ts
app.use(logger('dev'));
// GET /users 200 1.234 ms - 123
```

### `combined`

Apache combined log format.

```ts
app.use(logger('combined'));
// ::1 - - [30/Jan/2026:12:00:00 +0000] "GET /users HTTP/1.1" 200 123 "-" "Mozilla/5.0..."
```

### `common`

Apache common log format.

```ts
app.use(logger('common'));
// ::1 - - [30/Jan/2026:12:00:00 +0000] "GET /users HTTP/1.1" 200 123
```

### `short`

Shorter than combined with response time.

```ts
app.use(logger('short'));
// ::1 - GET /users HTTP/1.1 200 123 - 1.234 ms
```

### `tiny`

Minimal output.

```ts
app.use(logger('tiny'));
// GET /users 200 123 - 1.234 ms
```

## Custom Format Strings

Use tokens to create custom formats:

```ts
app.use(logger(':method :url :status :response-time ms'));
// GET /users 200 1.234 ms

app.use(logger(':date - :method :url'));
// 30/Jan/2026:12:00:00 +0000 - GET /users

app.use(logger('[:date] ":method :url" :status'));
// [30/Jan/2026:12:00:00 +0000] "GET /users" 200
```

### Available Tokens

| Token | Description |
|-------|-------------|
| `:method` | HTTP method (GET, POST, etc.) |
| `:url` | Path with query string |
| `:path` | Path without query string |
| `:status` | Response status code, `-` if there was no answer |
| `:response-time[digits]` | Milliseconds until the headers were sent. Default: 3 digits |
| `:total-time[digits]` | Milliseconds until the whole answer was sent |
| `:content-length` | Response content length |
| `:date[format]` | `clf` (default), `iso` or `web` |
| `:referrer` | Referrer header |
| `:user-agent` | User-Agent header |
| `:remote-addr` | Client IP address |
| `:remote-user` | Basic auth username |
| `:http-version` | Always `1.1` |
| `:req[header]` / `:res[header]` | A request or response header |
| `:pid` | Process ID |

### Your own tokens and formats

As with Morgan, `logger.token()` adds a token and `logger.format()` names a format:

```ts
logger.token("id", (req) => req.id);
logger.format("with-id", ":id :method :url :status");

app.use(logger("with-id"));
```

## Custom Format Function

For complete control, use a format function:

```ts
app.use(logger((tokens, req, res, meta) => {
  return [
    req.method,
    req.path,
    res.statusCode,
    `${meta.responseTime.toFixed(2)}ms`
  ].join(' ');
}));
```

## Options

```ts
interface LoggerOptions {
  skip?: (req, res) => boolean;   // Skip logging for certain requests
  stream?: { write: (msg: string) => void };  // Custom output stream
  immediate?: boolean;            // Log on request instead of response
  useAppLogger?: boolean;         // Write to the app's "logger" setting instead of stream
}
```

### Skip Certain Requests

```ts
app.use(logger('dev', {
  skip: (req, res) => {
    // Skip health checks
    if (req.path === '/health') return true;
    // Skip successful static file requests
    if (req.path.startsWith('/static') && res.statusCode < 400) return true;
    return false;
  }
}));
```

### Log to File

```ts
import { createWriteStream } from 'node:fs';

app.use(logger('combined', {
  stream: createWriteStream('access.log', { flags: 'a' })
}));
```

### Immediate Logging

Log when the request arrives. Status and length are then `-`:

```ts
app.use(logger('dev', { immediate: true }));
```

## Examples

### Development Setup

```ts
if (process.env.NODE_ENV !== 'production') {
  app.use(logger('dev'));
} else {
  app.use(logger('combined', {
    stream: { write: (msg) => productionLogger.info(msg.trim()) }
  }));
}
```

### Request ID Logging

```ts
app.use(requestId());

app.use(logger((tokens, req, res, meta) => {
  return `[${req.id}] ${req.method} ${req.path} ${res.statusCode} ${meta.responseTime.toFixed(2)}ms`;
}));
```

### JSON Logging

```ts
app.use(logger((tokens, req, res, meta) => {
  return JSON.stringify({
    timestamp: new Date().toISOString(),
    method: req.method,
    path: req.path,
    status: res.statusCode,
    responseTime: meta.responseTime,
    userAgent: req.get('user-agent')
  });
}));
```

## Migration from Morgan

The predefined formats and the tokens above work without changes:

```js
// Express + Morgan
const morgan = require('morgan');
app.use(morgan('dev'));

// bunWay
import { logger } from 'bunway';
app.use(logger('dev'));
```

`morgan.token()` and `morgan.format()` become `logger.token()` and `logger.format()`. The `morgan` package itself runs on bunWay too.

---
title: Server Lifecycle
description: Start, stop, and configure HTTPS for your bunWay server.
---

# Server Lifecycle

## Starting the Server

### Basic

```ts
app.listen(3000);
```

### With Callback

```ts
app.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});
```

The port may be a string, so `app.listen(process.env.PORT ?? 3000)` works. Anything that is not a port throws a `RangeError`. A hostname can come second: `app.listen(3000, "127.0.0.1", callback)`.

### With Options

```ts
app.listen({ port: 3000, hostname: "0.0.0.0" });
```

| Option | Default | Description |
|---|---|---|
| `port` | `3000` | `0` picks a free port |
| `hostname` | all interfaces | Address to listen on |
| `tls` | — | `{ key, cert, ca?, passphrase? }`, see [below](#https-tls) |
| `idleTimeout` | `10` | Seconds before an idle connection is closed, `0` for never |
| `reusePort` | `false` | Let several processes share the port (Linux) |
| `maxRequestBodySize` | 128 MB | Upper limit for every route, in bytes |
| `development` | off in production | Bun's development mode |

`listen()` throws if the port is taken. In [express mode](./express-migration#express-mode) you get an `error` event instead.

### Random Port (Testing)

```ts
const server = app.listen(0);
console.log(`Running on port ${server.port}`);
```

## Accessing the Server

After calling `listen()`, the underlying Bun server is available via `app.server`:

```ts
app.listen(3000);
app.server;         // Bun.Server instance
app.server.port;    // 3000
```

`app.server` is `null` before `listen()` and after `close()`. `listen()` returns the same object. It is Bun's server with some members of Node's: `address()`, `close(callback)`, `closeAllConnections()`, `listening` and `on()`.

### Running on a Node server

An app is also a request handler for Node's `http` module. Use that for packages that attach to a server, such as `socket.io`, `ws` or `express-ws`, and for `supertest`:

```ts
import { createServer } from "node:http";
import { Server } from "socket.io";

const server = createServer(app);
const io = new Server(server);

server.listen(3000);
```

Without such a package, prefer `app.listen()`: it handled about one and a half times as many requests in our measurements. `app.ws()` with a handler object and `app.close()` belong to `app.listen()`.

## HTTPS / TLS

### Basic HTTPS

```ts
app.listen({
  port: 443,
  tls: {
    cert: await Bun.file("./cert.pem").text(),
    key: await Bun.file("./key.pem").text(),
  },
});
```

### With Passphrase

```ts
app.listen({
  port: 443,
  tls: {
    cert: await Bun.file("./cert.pem").text(),
    key: await Bun.file("./encrypted-key.pem").text(),
    passphrase: process.env.KEY_PASSPHRASE,
  },
});
```

### With Custom CA

```ts
app.listen({
  port: 443,
  tls: {
    cert: await Bun.file("./cert.pem").text(),
    key: await Bun.file("./key.pem").text(),
    ca: await Bun.file("./ca.pem").text(),
  },
});
```

### Generating Self-Signed Certificates

```bash
openssl req -x509 -newkey rsa:2048 \
  -keyout key.pem -out cert.pem \
  -days 365 -nodes -subj "/CN=localhost"
```

### Migrating from Express

**Express:**
```js
const https = require("https");
const fs = require("fs");
const app = require("express")();

https.createServer({
  key: fs.readFileSync("key.pem"),
  cert: fs.readFileSync("cert.pem"),
}, app).listen(443);
```

**bunWay:**
```ts
const app = bunway();

app.listen({
  port: 443,
  tls: {
    key: await Bun.file("key.pem").text(),
    cert: await Bun.file("cert.pem").text(),
  },
});
```

### Behind a Reverse Proxy

If a reverse proxy (nginx, Cloudflare, AWS ALB) ends TLS, tell bunWay how many proxies are in front:

```ts
app.set("trust proxy", 1);

app.get("/", (req, res) => {
  req.protocol; // "https" — from X-Forwarded-Proto header
  req.secure;   // true
});
```

`req.protocol`, `req.hostname`, `req.ip` and `req.ips` then read `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For`.

| Value | Trusts |
|---|---|
| `false` (default) | nobody; forwarded headers are ignored |
| `1`, `2`, … | that many proxies, counted from the server |
| `"10.0.0.1"`, `"10.0.0.0/8"`, or a list | these addresses and ranges, IPv4 and IPv6 |
| `"loopback"`, `"linklocal"`, `"uniquelocal"` | these private ranges, IPv4 and IPv6 |
| `(ip, hop) => boolean` | what the function accepts |
| `true` | everyone: clients can then choose their own `req.ip` |

## Graceful Shutdown

### Promise Style

```ts
await app.close();
```

`close()` stops accepting connections, closes WebSockets with code `1001` and resolves when the running requests are answered. An answer that never ends, such as an open event stream, keeps it waiting. To end everything at once, use `app.server.stop(true)` instead.

### Callback Style

```ts
app.close(() => {
  console.log("Server closed");
  process.exit(0);
});
```

### Signal Handling

```ts
const app = bunway();
app.listen(3000);

async function shutdown() {
  setTimeout(() => process.exit(1), 10_000).unref(); // do not wait for ever
  await app.close();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
```

### Lifecycle States

```ts
app.server;         // null
app.listen(3000);
app.server;         // Server instance
await app.close();
app.server;         // null
```

### Restart After Close

```ts
await app.close();
app.listen(3001);   // Works
```

## Testing Patterns

```ts
import { describe, it, expect, afterEach } from "bun:test";
import bunway from "bunway";

describe("my app", () => {
  const app = bunway();
  app.get("/", (req, res) => res.text("OK"));

  afterEach(async () => {
    await app.close();
  });

  it("responds with 200", async () => {
    const server = app.listen(0);
    const res = await fetch(`http://localhost:${server.port}/`);
    expect(res.status).toBe(200);
  });
});
```

Most tests need no port: `await app.handle(new Request("http://localhost/"))` returns the `Response`. `supertest` works as well: `await request(app).get("/")`.

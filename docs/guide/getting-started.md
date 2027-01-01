---
title: Getting Started
description: Learn how to install bunWay, wire up middleware, and build your first Bun-native server with familiar Express-style ergonomics.
---

# Getting Started

bunWay 2.0.0 requires Bun 1.4.0 or later. [Upgrading from 1.x?](./upgrade.md) Move auth before protected routes first.

bunway is a web framework for Bun with the Express API. If you know Express, you already know most of it.

::: tip Coming from Express?
The [Express Migration Guide](./express-migration.md) shows what changes, and the [compatibility page](./compatibility.md) which packages work.
:::

After trying the examples, see how the [HTTP benchmarks](./performance.md) measure a JSON endpoint, middleware and parameterized routes.

## Installation

```bash
bun add bunway@2
```

bunway runs on Bun only, not on Node.js. Use [Bun 1.4 or later](./compatibility#bun-versions).

## Hello world

Spin up a minimal server to see bunway in action.

```ts
import bunway, { cors, json, errorHandler } from "bunway";

const app = bunway();

app.use(cors({ origin: true }));
app.use(json());

app.get("/", (req, res) => res.text("Hello from bunway"));

app.use(errorHandler()); // after the routes

app.listen({ port: 7070 }, () => {
  console.log("bunway listening on http://localhost:7070");
});
```

## Requests & responses

Every handler receives `(req, res, next)`:

- `req` (`BunRequest`): the request, with `params`, `query`, `body`, `cookies` and more
- `res` (`BunResponse`): the answer, with `json()`, `send()`, `status()` and more
- `next`: continues with the next middleware or handler

::: code-group

```ts [Server]
app.post("/echo", (req, res) => {
  res.json({ received: req.body });
});
```

```bash [Client]
curl -X POST http://localhost:7070/echo \
  -H "Content-Type: application/json" \
  -d '{"hello":"bunway"}'
```

:::

::: tip Body parsing
Body parsing is opt-in. Register body-parsing middleware before routes that need `req.body`:
```ts
app.use(json())
app.use(urlencoded())
```
:::

You can also return a `Response`. Headers set by middleware are added to it.

## Sub-routers

```ts
import { bunway, Router } from "bunway";

const api = Router();
api.get("/users", (req, res) => res.json({ users: [] }));

const app = bunway();
app.use("/api", api);
```

::: tip Middleware inheritance
Middleware registered on the app before the router also runs for its routes.
:::

## Middleware

31 middleware are built in, for example:

```ts
import bunway, { cors, json, helmet, session, logger } from "bunway";

const app = bunway();

app.use(logger("dev"));
app.use(cors({ origin: true }));
app.use(helmet());
app.use(json());
// Set SESSION_SECRET to a private random value before starting the app.
app.use(session({ secret: process.env.SESSION_SECRET! }));
```

See the [Middleware Overview](/middleware/index) for the full list.

## Testing with Bun

Use Bun's built-in test runner:

```ts
import { describe, it, expect } from "bun:test";
import bunway from "bunway";

describe("health", () => {
  it("returns OK", async () => {
    const app = bunway();
    app.get("/health", (req, res) => res.text("OK"));
    const res = await app.handle(new Request("http://localhost/health"));
    expect(await res.text()).toBe("OK");
  });
});
```

Run tests via `bun test`.

::: warning Testing tips
Bun runs all test files in one process, so global state and environment variables carry over from file to file. Create the app inside each test or file.
:::

## Stopping the Server

```ts
await app.close();
```

This waits for running requests. For HTTPS, signals and testing, see the [Server Lifecycle](/guide/server-lifecycle) guide.

## Next steps

- [Express Migration Guide](./express-migration.md) - Side-by-side comparison
- [Request & Response](./core-primitives.md) - What `req` and `res` can do
- [Router Deep Dive](./router.md) - Middleware, sub-routers, and patterns
- [Middleware Overview](/middleware/index) - All built-in middleware


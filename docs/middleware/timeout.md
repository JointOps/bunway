---
title: Request Timeout
description: Protect your bunWay server from slow or hung requests with the built-in timeout() middleware — automatic 408 responses with req.timedout flag.
---

# Request Timeout

`timeout()` answers `408` when a handler takes too long, and sets `req.timedout`. The handler itself keeps running: check the flag to stop early.

::: tip Coming from Express?
Replaces `connect-timeout`, with the same `req.timedout`. There the status is `503` and the timeout goes to your error middleware; here the answer is sent directly. `haltOnTimedout` and `req.clearTimeout()` do not exist here. The package itself runs on bunWay too.
:::

## Quick Start

```typescript
import bunway, { timeout } from "bunway";

const app = bunway();

// 30-second timeout for all routes
app.use(timeout(30000));

app.get("/api/data", async (req, res) => {
  const data = await fetchExternalAPI();
  if (!req.timedout) {
    res.json(data);
  }
});
```

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `ms` | `number` | (required) | Timeout in milliseconds |
| `statusCode` | `number` | `408` | HTTP status on timeout |
| `message` | `string \| object` | `"Request Timeout"` | Response body on timeout |
| `respond` | `boolean` | `true` | With `false`, only `req.timedout` is set |
| `skip` | `(req) => boolean` | — | Skip timeout for specific requests |

## Examples

### Custom timeout response

```typescript
app.use(timeout(5000, {
  statusCode: 504,
  message: { error: "Gateway Timeout", code: "ETIMEDOUT" },
}));
```

### Skip timeout for uploads

```typescript
app.use(timeout(5000, {
  skip: (req) => req.path.startsWith("/upload"),
}));
```

### Manual timeout handling

```typescript
// Nobody answers for you: the handler has to
app.use(timeout(5000, { respond: false }));

app.get("/api", async (req, res) => {
  const result = await longOperation();
  if (req.timedout) return res.status(503).json({ error: "Try again later" });
  res.json(result);
});
```

## Checking `req.timedout`

Always check `req.timedout` between async steps:

```typescript
app.get("/process", async (req, res) => {
  await step1();
  if (req.timedout) return;

  await step2();
  if (req.timedout) return;

  res.json({ done: true });
});
```

## Related

- [Rate Limiting](./rate-limit) — reject abusive clients before they can cause slow requests
- [Validation](./validation) — reject malformed requests early

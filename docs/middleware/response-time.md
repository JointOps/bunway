---
title: Response Time Middleware
description: Automatically record handler duration in a response header with bunWay's response-time middleware.
---

# Response Time Middleware

`responseTime()` writes the time from this middleware until the response headers are ready into a header. The time to send the body is not included.

::: tip Coming from Express?
Replaces the `response-time` package, with the same options and header.
:::

## Basic usage

```ts
import { responseTime } from "bunway";

app.use(responseTime());
// X-Response-Time: 1.234ms
```

Mount it as early as possible so the timer starts before any other middleware runs.

## Custom header

```ts
app.use(responseTime({ header: "X-Duration" }));
```

## Controlling format

```ts
// No "ms" suffix — useful when you want a raw number
app.use(responseTime({ suffix: false }));
// X-Response-Time: 1.234

// Fewer decimal places
app.use(responseTime({ digits: 0 }));
// X-Response-Time: 1ms
```

## Handle the time yourself

Pass a function instead of options. No header is sent then:

```ts
app.use(responseTime((req, res, time) => {
  if (time > 500) console.warn(`${req.method} ${req.path} took ${time.toFixed(0)} ms`);
}));
```

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `header` | `string` | `"X-Response-Time"` | Response header name. |
| `digits` | `number` | `3` | Decimal places in the reported value. |
| `suffix` | `boolean` | `true` | Append `ms` to the value. |

For type details see `ResponseTimeOptions` in the API Reference.

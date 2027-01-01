---
title: SSE Middleware
description: Server-Sent Events middleware for bunWay — send events to browsers over one open response, with heartbeat.
---

# SSE Middleware

`sse()` sets up a response for Server-Sent Events (SSE). It sets the headers, adds `res.sendEvent()` and sends a heartbeat.

## Basic usage

```ts
import { sse } from "bunway";

app.get("/time", sse(), (req, res) => {
  const timer = setInterval(() => res.sendEvent("time", { now: Date.now() }), 1000);
  res.on("close", () => clearInterval(timer)); // the client has gone
});
```

In the browser:

```js
const events = new EventSource("/time");
events.addEventListener("time", (e) => console.log(JSON.parse(e.data)));
```

The response stays open until you call `res.end()` or the client leaves. After `res.end()` an `EventSource` connects again by itself.

The middleware sets:
- `Content-Type: text/event-stream`
- `Cache-Control: no-cache`
- `Connection: keep-alive`
- `X-Accel-Buffering: no` (disables nginx proxy buffering)

## Sending events

`res.sendEvent(event, data, id?)` writes a formatted SSE frame:

```
id: msg-42
event: update
data: {"count":1}

```

`data` is sent as JSON. `id` is optional. After a reconnect the browser sends the last one in the `Last-Event-ID` header.

## Heartbeat

A keepalive comment (`: ping`) is sent on an interval to prevent proxies and load balancers from closing idle connections.

```ts
app.get("/events", sse({ heartbeatInterval: 30_000 }), handler);
// Set to 0 to disable
app.get("/events", sse({ heartbeatInterval: 0 }), handler);
```

Default: `15000` ms (15 seconds). `idleTimeout` does not apply to these responses. The heartbeat is for proxies: keep it shorter than their timeout.

## Client disconnects

When the client leaves, the heartbeat stops and the response ends. Stop your own timers and subscriptions with `res.on("close", …)`, as above.

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `heartbeatInterval` | `number` | `15000` | ms between keepalive pings. Set to `0` to disable. |

For type details see `SseOptions` in the API Reference.

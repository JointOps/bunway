---
title: Server Timing
description: Show how long parts of a request took in the browser's developer tools.
---

# Server Timing

`serverTiming()` sends the `Server-Timing` header. The browser's developer tools show its values in the network tab.

## Usage

```ts
import bunway, { serverTiming } from "bunway";

const app = bunway();

app.use(serverTiming());

app.get("/users", async (req, res) => {
  res.startTime("db", "Load users");
  const users = await db.query("SELECT * FROM users");
  res.endTime("db");
  res.json(users);
});
// Server-Timing: db;desc="Load users";dur=12.3, total;desc="Total";dur=14.1
```

| Method | Does |
|--------|------|
| `res.startTime(name, description?)` | Starts a timer |
| `res.endTime(name)` | Stops it and adds the time |
| `res.setMetric(name, ms, description?)` | Adds a time you measured yourself |

Call them before the answer is sent. A name may not contain spaces.

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean \| (req, res) => boolean` | outside production | Whether to send the header. The times tell others about your server |
| `total` | `boolean` | `true` | Add the time of the whole request |
| `precision` | `number` | `1` | Digits after the decimal point |

In production, show it to some people only:

```ts
app.use(serverTiming({ enabled: (req) => req.session?.isAdmin === true }));
```

For a single header with the total time, see [`responseTime()`](./response-time).

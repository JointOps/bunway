---
title: Rate Limiting
description: Limit how many requests a client can make, in one process or shared between servers.
---

# Rate Limiting

`rateLimit()` answers `429` when a client sends too many requests in a time window. Clients are told apart by `req.ip`.

::: tip Coming from Express?
Replaces `express-rate-limit`. The common options have the same names; `limit` is only called `max` here, `X-RateLimit-Reset` is in seconds from now instead of a timestamp, and the stores of `express-rate-limit` do not fit. The package itself runs on bunWay too.
:::

::: warning Behind a proxy
Set [`trust proxy`](/guide/server-lifecycle) to the number of your proxies. Without it every visitor has the proxy's address and shares one limit. With `true`, clients can choose their address and avoid the limit.
:::

## Usage

```ts
import bunway, { rateLimit } from 'bunway';

const app = bunway();

app.use(rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 100              // 100 requests per minute
}));

app.get('/', (req, res) => res.json({ hello: 'world' }));

app.listen(3000);
```

### Response Headers

Rate limit info is included in response headers:

```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 95
X-RateLimit-Reset: 60    (seconds until the window ends)
Retry-After: 60  (only when rate limited)
```

### Options

```ts
interface RateLimitOptions {
  windowMs?: number;    // Time window in ms (default: 60000)
  max?: number;         // Max requests per window (default: 100)
  store?: RateLimitStore; // Where hits are counted (default: this process)
  message?: string | object;  // Error message when limited
  statusCode?: number;  // Error status (default: 429)
  headers?: boolean;    // Include rate limit headers (default: true)
  keyGenerator?: (req) => string;  // Custom key function
  skip?: (req) => boolean;         // Skip certain requests
  onLimitReached?: (req) => void;  // Called for every refused request
}
```

### Custom Key Generator

Rate limit by different criteria:

```ts
// By user ID instead of IP
app.use(rateLimit({
  max: 100,
  keyGenerator: (req) => req.session?.userId || req.ip
}));

// By API key
app.use(rateLimit({
  max: 1000,
  keyGenerator: (req) => req.locals.apiKey || req.ip // set by your key check
}));
```

### Skip Certain Requests

```ts
app.use(rateLimit({
  max: 100,
  skip: (req) => {
    // Skip health checks
    if (req.path === '/health') return true;
    // Skip authenticated admins
    if (req.session?.isAdmin) return true;
    return false;
  }
}));
```

### Resetting and Inspecting the Limiter

The handler returned by `rateLimit()` exposes two members for programmatic control:

```ts
const limiter = rateLimit({ windowMs: 60000, max: 100 });

app.use(limiter);

// Number of clients in memory
console.log(limiter.size);

// Forget all clients, for example between tests
limiter.reset();
```

| Member | Type | Description |
|--------|------|-------------|
| `size` | `number` | Number of clients in memory |
| `reset()` | `() => void` | Forgets all clients and stops the cleanup timer. Limits still work, but old entries are no longer removed |

Both concern the built-in memory only, not your own `store`.

### Per-Route Limits

```ts
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 5,
  message: { error: 'Too many login attempts' }
});

app.use('/api/', apiLimiter);
app.use('/auth/login', authLimiter);
```

---

## Sharing Limits Between Servers

Give `store` an object with an `increment()` method. If it fails, the request is let through and the error is logged.

```ts
import { rateLimit, type RateLimitStore } from "bunway";
import { redis } from "bun";

const store: RateLimitStore = {
  async increment(key, windowMs) {
    await redis.set(key, "0", "PX", windowMs, "NX"); // starts a window if there is none
    const count = await redis.incr(key);
    return { count, resetAt: Date.now() + (await redis.pttl(key)) };
  },
};

app.use(rateLimit({ store, max: 100 }));
```

## More Algorithms and Stores

The built-in limiter counts in fixed windows. For sliding windows, token buckets or ready-made stores (Redis, Valkey, Postgres, SQLite and others), use [`@joint-ops/hitlimit`](https://github.com/JointOps/hitlimit-monorepo), a separate package from the makers of bunWay. Its Express middleware runs on bunWay:

```bash
bun add @joint-ops/hitlimit
```

```ts
import { hitlimit } from '@joint-ops/hitlimit';

app.use(hitlimit({ limit: 100, window: '1m', algorithm: 'sliding-window' }));
```

```ts
import { redisStore } from '@joint-ops/hitlimit/stores/redis'; // also needs: bun add ioredis

app.use(hitlimit({ limit: 100, window: '1m', store: redisStore({ url: process.env.REDIS_URL }) }));
```

---

## Tips

### 1. Layer Your Limits

```ts
// Everything
app.use(rateLimit({ windowMs: 60000, max: 1000 }));

// API
app.use('/api', rateLimit({ windowMs: 60000, max: 100 }));

// Login attempts
app.use('/auth', rateLimit({ windowMs: 900000, max: 5 }));
```

### 2. Use Appropriate Keys

```ts
// For APIs: the key, once you have checked that it is valid.
// An unchecked header lets a client pick a new key for each request.
keyGenerator: (req) => req.locals.apiKey || req.ip

// For authenticated users: use user ID
keyGenerator: (req) => req.session?.userId || req.ip

// For public endpoints: use IP
keyGenerator: (req) => req.ip
```

### 3. Provide Clear Error Messages

```ts
app.use(rateLimit({
  max: 100,
  message: {
    error: 'Rate limit exceeded',
    retryAfter: 60,
    docs: 'https://api.example.com/docs/rate-limits'
  }
}));
```

### 4. Don't Rate Limit Health Checks

```ts
app.use(rateLimit({
  skip: (req) => req.path === '/health' || req.path === '/ready'
}));
```

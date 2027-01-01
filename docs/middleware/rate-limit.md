---
title: Rate Limiting
description: Limit how many requests a client can make, in one process or shared between servers.
---

# Rate Limiting

`rateLimit()` answers `429` when a client sends too many requests in a time window. Clients are told apart by `req.ip`.

::: tip Coming from Express?
Replaces `express-rate-limit`. The options have the same names, and its stores work in `store`. Differences: the default is 100 requests per minute, not 5; `X-RateLimit-Reset` is in seconds from now instead of a timestamp; and a failing store lets requests through unless you set `passOnStoreError: false`. The package itself runs on bunWay too.
:::

::: warning Behind a proxy
Set [`trust proxy`](/guide/server-lifecycle) to a hop count only if all paths have that many trusted proxies and they sanitize forwarding headers. Check shorter paths and direct connections too. Without it every visitor has the proxy's address and shares one limit. With `true`, clients can choose their address and avoid the limit.
:::

## Usage

```ts
import bunway, { rateLimit } from 'bunway';

const app = bunway();

app.use(rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  limit: 100              // 100 requests per minute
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
  limit?: number | ((req, res) => number);  // Requests per window (default: 100). `max` is the same
  store?: RateLimitStore; // Where hits are counted (default: this process)
  passOnStoreError?: boolean; // Let requests through when the store fails (default: true)
  message?: string | object | ((req, res) => string | object);  // Body when limited
  statusCode?: number | ((req, res) => number);  // Error status (default: 429)
  legacyHeaders?: boolean;    // Send X-RateLimit-* (default: true). `headers` is the same
  standardHeaders?: boolean | 'draft-6' | 'draft-7' | 'draft-8'; // IETF headers (default: false)
  identifier?: string | ((req, res) => string);  // Name of the limit in draft-8 headers
  keyGenerator?: (req, res) => string;  // Custom key function
  ipv6Subnet?: number | false;     // Count IPv6 clients by network (default: 56)
  skip?: (req, res) => boolean;    // Skip certain requests
  skipFailedRequests?: boolean;    // Count only successful requests
  skipSuccessfulRequests?: boolean; // Count only failed requests
  requestWasSuccessful?: (req, res) => boolean; // Default: status below 400
  requestPropertyName?: string;    // Where handlers find the numbers (default: 'rateLimit')
  handler?: (req, res, next, options) => void; // Answer refused requests yourself
  onLimitReached?: (req) => void;  // Called for every refused request
}
```

The functions may be async. Handlers read the numbers from `req.rateLimit`: `limit`, `used`, `remaining`, `resetTime` and `key`.

::: tip IPv6
One IPv6 client can use every address in its network. Clients are therefore counted by their `/56` network. Set `ipv6Subnet: false` to count single addresses.
:::

### Count failed logins only

```ts
app.use('/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true
}));
```

### Different limits for different users

```ts
app.use(rateLimit({
  limit: (req) => (req.session?.plan === 'pro' ? 1000 : 100),
  keyGenerator: (req) => req.session?.userId || req.ip
}));
```

### Custom Key Generator

Rate limit by different criteria:

```ts
// By user ID instead of IP
app.use(rateLimit({
  limit: 100,
  keyGenerator: (req) => req.session?.userId || req.ip
}));

// By API key
app.use(rateLimit({
  limit: 1000,
  keyGenerator: (req) => req.locals.apiKey || req.ip // set by your key check
}));
```

### Skip Certain Requests

```ts
app.use(rateLimit({
  limit: 100,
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

The handler returned by `rateLimit()` has three members:

```ts
const limiter = rateLimit({ windowMs: 60000, limit: 100 });

app.use(limiter);

// Number of clients in memory
console.log(limiter.size);

// Forget all clients, for example between tests
limiter.reset();
```

| Member | Type | Description |
|--------|------|-------------|
| `size` | `number` | Number of clients in memory |
| `resetKey(key)` | `(key: string) => Promise<void>` | Forgets one client, for example after a correct password |
| `reset()` | `() => void` | Forgets all clients and stops the cleanup timer. Limits still work, but old entries are no longer removed |

`size` and `reset()` concern the built-in memory. With your own `store`, `resetKey()` needs its `reset(key)` or `resetKey(key)` method.

### Per-Route Limits

```ts
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 100
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  limit: 5,
  message: { error: 'Too many login attempts' }
});

app.use('/api/', apiLimiter);
app.use('/auth/login', authLimiter);
```

---

## Sharing Limits Between Servers

Stores made for `express-rate-limit`, such as `rate-limit-redis`, can be passed as `store`. Or give it an object with an `increment()` method. If it fails, the request is let through and the error is logged; `passOnStoreError: false` refuses it with `500` instead.

`skipFailedRequests` and `skipSuccessfulRequests` also need a `decrement(key)` method.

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

app.use(rateLimit({ store, limit: 100 }));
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
app.use(rateLimit({ windowMs: 60000, limit: 1000 }));

// API
app.use('/api', rateLimit({ windowMs: 60000, limit: 100 }));

// Login attempts
app.use('/auth', rateLimit({ windowMs: 900000, limit: 5 }));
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
  limit: 100,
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

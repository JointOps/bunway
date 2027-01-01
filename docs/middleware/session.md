---
title: Session Middleware
description: Express-session compatible session management for bunWay with memory and file stores.
---

# Session Middleware

`session()` keeps data about a visitor between requests. The data stays on the server, the browser gets a cookie with a signed ID.

## Quick Start

```ts
import { bunway, session } from 'bunway';

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

const app = bunway();

app.use(session({
  secret: envSessionSecret,
  cookie: { maxAge: 86400000 } // 24 hours, the default
}));

app.get('/profile', (req, res) => {
  req.session.views = (req.session.views || 0) + 1;
  res.json({ views: req.session.views });
});

app.listen(3000);
```

## Options

```ts
interface SessionOptions {
  secret: string | string[];    // Required: signing secret — array enables rotation (first is active)
  name?: string;               // Cookie name (default: 'connect.sid'). `key` is the same
  cookie?: {
    maxAge?: number | null;    // Lifetime in ms, null until the browser closes (default: 86400000)
    secure?: boolean | 'auto'; // HTTPS only; 'auto' decides per connection (default: false)
    httpOnly?: boolean;        // HTTP only (default: true)
    path?: string;             // Cookie path (default: '/')
    domain?: string;           // Cookie domain (default: the host)
    sameSite?: 'strict' | 'lax' | 'none';  // SameSite (default: 'lax')
  };
  proxy?: boolean;             // For 'auto': believe X-Forwarded-Proto (default: as "trust proxy" says)
  unset?: 'keep' | 'destroy';  // What req.session = null does to the stored data (default: 'keep')
  store?: SessionStore;        // Custom store (default: MemoryStore)
  resave?: boolean;            // Save unchanged sessions too (default: true)
  saveUninitialized?: boolean; // Save new empty sessions (default: true)
  rolling?: boolean;           // Send the cookie with each response (default: false)
  genid?: (req: BunRequest) => string; // Custom session ID generator
}
```

For most apps `resave: false, saveUninitialized: false` is better: visitors without data get no cookie and use no storage, and parallel requests overwrite each other less. With `rolling: true` a session ends only after the visitor has been inactive for `maxAge`.

Set `cookie.secure: true` when you serve over HTTPS, or `'auto'` if the same app also runs without it.

## Session Object

The session is available on `req.session`. Its cookie can be changed for one visitor, for example `req.session.cookie.maxAge = 30 * 86400000` for "remember me":

```ts
app.get('/user', (req, res) => {
  // Read session data
  const userId = req.session.userId;

  // Write session data
  req.session.lastAccess = Date.now();

  res.json({ userId });
});
```

Changes are saved when the response is sent. The methods:

| Method | Does |
|--------|------|
| `regenerate(callback)` | Deletes the data and gives a new ID |
| `destroy(callback)` | Ends the session |
| `reload(callback)` | Reads the data from the store again |
| `save(callback)` | Saves now, for example before a redirect |
| `touch()` | Extends the session |

`req.sessionID` is the ID, `req.sessionStore` the store.

### Flash Messages

Built-in flash message support:

```ts
app.post('/login', (req, res) => {
  if (authFailed) {
    req.session.flash('error', 'Invalid credentials');
    res.redirect('/login');
    return;
  }
  res.redirect('/dashboard');
});

app.get('/login', (req, res) => {
  // Returns and clears: a string, an array if there are several, or undefined
  const errors = req.session.flash('error');
  res.json({ errors });
});
```

## Session Stores

### MemoryStore (Default)

In-memory storage. Good for development, not for production.

```ts
import { session, MemoryStore } from 'bunway';

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

const store = new MemoryStore();

app.use(session({
  secret: envSessionSecret,
  store
}));
```

#### MemoryStore API

| Method/Property | Type | Description |
|-----------------|------|-------------|
| `get(sid)` | `Promise<SessionData \| null>` | Retrieve session by ID |
| `set(sid, data, maxAge?)` | `Promise<void>` | Store session data |
| `destroy(sid)` | `Promise<void>` | Delete a session |
| `touch(sid, data)` | `Promise<void>` | Update session expiration |
| `all()` | `Promise<SessionData[]>` | Return all non-expired sessions |
| `length()` | `Promise<number>` | Count non-expired sessions |
| `clear()` | `Promise<void>` | Clear all sessions |
| `size` | `number` | Raw map size (includes not-yet-GC'd expired entries) |

```ts
// Direct store usage
const store = new MemoryStore();

await store.set('sess123', { userId: 1 }, 3600000);
const data = await store.get('sess123');
console.log(await store.length());  // 1
await store.clear();
```

::: warning Production Use
MemoryStore is not suitable for production:
- Data is lost when the server restarts
- Every session uses memory until it expires
- Not shared between servers

Use FileStore or a custom Redis/database store in production.
:::

### FileStore

One file per session, for apps on a single server. The file of an expired session is deleted when that session is requested again. Others stay until you remove them.

```ts
import { session, FileStore } from 'bunway';

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

const store = new FileStore({
  path: './sessions',  // Directory for session files
  ttl: 86400000        // TTL in ms (default: 24 hours)
});

app.use(session({
  secret: envSessionSecret,
  store
}));
```

#### FileStoreOptions

```ts
interface FileStoreOptions {
  path: string;    // Required: directory for session files
  ttl?: number;    // Default TTL in ms (default: 86400000 = 24h)
}
```

#### FileStore API

| Method | Type | Description |
|--------|------|-------------|
| `get(sid)` | `Promise<SessionData \| null>` | Retrieve session by ID |
| `set(sid, data, maxAge?)` | `Promise<void>` | Store session data |
| `destroy(sid)` | `Promise<void>` | Delete a session |
| `touch(sid, data)` | `Promise<void>` | Update session expiration |
| `clear()` | `Promise<void>` | Clear all session files |
| `length()` | `Promise<number>` | Count session files |

```ts
// Direct store usage
const store = new FileStore({ path: './sessions' });

await store.set('sess123', { userId: 1 });
const data = await store.get('sess123');
const count = await store.length();
await store.clear();
```

::: tip Security
FileStore sanitizes session IDs to prevent directory traversal attacks. Only alphanumeric characters and hyphens are allowed in file names.
:::

### Stores for express-session

Stores written for `express-session`, such as `connect-redis`, work through `fromExpressStore()`:

```ts
import { session, fromExpressStore } from 'bunway';

const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

app.use(session({ secret: envSessionSecret, store: fromExpressStore(expressStore) }));
```

### Custom Store

Implement the `SessionStore` interface:

```ts
interface SessionStore {
  get(sid: string): Promise<SessionData | null>;
  set(sid: string, session: SessionData, maxAge?: number): Promise<void>;
  destroy(sid: string): Promise<void>;
  touch?(sid: string, session: SessionData, maxAge?: number): Promise<void>;
}
```

Example Redis store:

```ts
class RedisStore implements SessionStore {
  private redis: Redis;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  async get(sid: string) {
    const data = await this.redis.get(`sess:${sid}`);
    return data ? JSON.parse(data) : null;
  }

  async set(sid: string, session: SessionData, maxAge?: number) {
    const ttl = maxAge ? Math.ceil(maxAge / 1000) : 86400;
    await this.redis.setex(`sess:${sid}`, ttl, JSON.stringify(session));
  }

  async destroy(sid: string) {
    await this.redis.del(`sess:${sid}`);
  }

  async touch(sid: string, _session: SessionData, maxAge?: number) {
    await this.redis.expire(`sess:${sid}`, maxAge ? Math.ceil(maxAge / 1000) : 86400);
  }
}
```

## Examples

### Login Flow

```ts
app.post('/login', async (req, res, next) => {
  const { username, password } = req.body;
  const user = await authenticate(username, password);

  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // A new ID, so that one known to somebody else stops working
  req.session.regenerate((err) => {
    if (err) return next(err);
    req.session.userId = user.id;
    req.session.username = user.username;
    res.json({ success: true });
  });
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.json({ success: true });
  });
});
```

### Protected Routes

```ts
const requireAuth = (req, res, next) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
};

app.get('/dashboard', requireAuth, (req, res) => {
  res.json({ user: req.session.username });
});
```

### Session Expiration

```ts
const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

app.use(session({
  secret: envSessionSecret,
  cookie: {
    maxAge: 30 * 60 * 1000,  // 30 minutes
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'strict'
  },
  rolling: true  // Reset expiration on each request
}));
```

## Migration from express-session

```js
const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");

// Express
const session = require('express-session');
app.use(session({ secret: envSessionSecret }));

// bunWay
import { session } from 'bunway';
app.use(session({ secret: envSessionSecret }));
```

Differences: `cookie.maxAge` is 24 hours by default (`express-session`: until the browser closes) and `cookie.sameSite` is `'lax'`; `secret` is required; and stores written for `express-session` go through `fromExpressStore()`. The `express-session` package itself runs on bunWay too.

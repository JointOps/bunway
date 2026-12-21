---
title: Session Middleware
description: Express-session compatible session management for bunWay with memory and file stores.
---

# Session Middleware

Session management compatible with `express-session`. Store user data across requests with built-in memory and file stores.

## Quick Start

```ts
import { bunway, session } from 'bunway';

const app = bunway();

app.use(session({
  secret: 'your-secret-key',
  cookie: { maxAge: 86400000 } // 24 hours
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
  name?: string;               // Cookie name (default: 'connect.sid')
  cookie?: {
    maxAge?: number;           // Cookie lifetime in ms (default: 86400000)
    secure?: boolean;          // HTTPS only (default: false)
    httpOnly?: boolean;        // HTTP only (default: true)
    path?: string;             // Cookie path (default: '/')
    sameSite?: 'strict' | 'lax' | 'none';  // SameSite (default: 'lax')
  };
  store?: SessionStore;        // Custom store (default: MemoryStore)
  resave?: boolean;            // Force save unchanged sessions
  saveUninitialized?: boolean; // Save new empty sessions (default: true)
  rolling?: boolean;           // Reset cookie on each request
  genid?: (req: BunRequest) => string; // Custom session ID generator
}
```

`resave` force-saves the session to the store when its data hasn't changed (useful for stores without a `touch()` method, to keep the stored TTL fresh). `rolling` re-sends the `Set-Cookie` header and touches the store on every response, extending both the cookie's and the session's lifetime as long as the user stays active.

## Session Object

The session is available on `req.session`:

```ts
app.get('/user', (req, res) => {
  // Read session data
  const userId = req.session.userId;

  // Write session data
  req.session.lastAccess = Date.now();

  // Session methods
  req.session.regenerate();  // New session ID
  req.session.destroy();     // Delete session
  req.session.reload();      // Reload from store
  req.session.save();        // Force save
  req.session.touch();       // Update expiration

  res.json({ userId });
});
```

### Regenerating and destroying

`regenerate()` gives the session a new ID: the old ID is destroyed in the store
and a new cookie is sent. Writes made to the old session earlier in the same
request (or between the `regenerate()` call and its callback) are discarded, so
the old cookie can never come back to life with logged-in data. Do your writes
in the callback:

```ts
req.session.regenerate((err) => {
  if (err) return next(err);
  req.session.userId = user.id; // stored under the new ID
  res.redirect('/dashboard');
});
```

`destroy()` likewise wins over any write queued before it.

### When session data is saved

Session writes go through an ordered queue and are registered with
`res.waitUntil()`, so the response is only delivered once the store has the
data. A client that sends its next request as soon as it gets the login
response always sees the logged-in session, even with a slow store.

### Flash Messages

Built-in flash message support:

```ts
app.post('/login', (req, res) => {
  if (authFailed) {
    req.session.flash('error', 'Invalid credentials');
    return res.redirect('/login');
  }
  res.redirect('/dashboard');
});

app.get('/login', (req, res) => {
  const errors = req.session.flash('error'); // Returns and clears
  res.render('login', { errors });
});
```

## Session Stores

### MemoryStore (Default)

In-memory storage. Good for development, not for production.

```ts
import { session, MemoryStore } from 'bunway';

const store = new MemoryStore();

app.use(session({
  secret: 'my-secret',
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
| `prune()` | `void` | Remove expired sessions now |
| `size` | `number` | Raw map size (includes not-yet-swept expired entries) |

Expired sessions are swept out automatically: on the first write after
`checkPeriod` milliseconds (default `60000`) and after every large burst of
writes. No timer is used, so the store never keeps the process alive.

```ts
const store = new MemoryStore({ checkPeriod: 10 * 60 * 1000 }); // sweep every 10 minutes
```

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
- Data lost on server restart
- Every session lives in process memory until it expires (with the default `saveUninitialized: true`, that includes one per cookieless visitor)
- Not shared across multiple server instances

Use FileStore or a custom Redis/database store in production.
:::

### FileStore

Persist sessions to the filesystem. Good for single-server production deployments.

```ts
import { session, FileStore } from 'bunway';

const store = new FileStore({
  path: './sessions',  // Directory for session files
  ttl: 86400000        // TTL in ms (default: 24 hours)
});

app.use(session({
  secret: 'my-secret',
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

### Custom Store

Implement the `SessionStore` interface:

```ts
interface SessionStore {
  get(sid: string): Promise<SessionData | null>;
  set(sid: string, session: SessionData, maxAge?: number): Promise<void>;
  destroy(sid: string): Promise<void>;
  touch?(sid: string, session: SessionData): Promise<void>;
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

  async touch(sid: string, session: SessionData) {
    await this.redis.expire(`sess:${sid}`, 86400);
  }
}
```

## Examples

### Login Flow

```ts
app.post('/login', async (req, res) => {
  const { username, password } = req.body;
  const user = await authenticate(username, password);

  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Regenerate session to prevent fixation
  req.session.regenerate(() => {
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
app.use(session({
  secret: 'my-secret',
  cookie: {
    maxAge: 30 * 60 * 1000,  // 30 minutes
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'strict'
  },
  rolling: true  // Reset expiration on each request
}));
```

## Using with cookieParser()

`session()` reads its cookie straight from the `Cookie` header, like
express-session, so the usual Express setup works whether or not
`cookieParser()` is given a secret, and whether that secret matches the
session secret:

```ts
app.use(cookieParser('cookie-secret'));
app.use(session({ secret: 'session-secret' }));
```

## Migration from express-session

The API is identical:

```js
// Express
const session = require('express-session');
app.use(session({ secret: 'my-secret' }));

// bunWay
import { session } from 'bunway';
app.use(session({ secret: 'my-secret' }));
```

Same code. Same behavior. Just faster.

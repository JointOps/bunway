# TaskAPI - bunway Version

Use Bun 1.4.0 or later. This checkout links bunWay 2.0.0 via `file:../../..`. The dependency list below shows the registry equivalent after publication.

The TaskAPI of `../express-version` on bunWay.

This example needs no flags for the routing, request, middleware and JSON optimizations. The [2.0.0 benchmarks](../../../docs/guide/performance.md) measured a separate app with 500 dynamic routes, a JSON endpoint and a ten-middleware chain. This example was not timed.

## What Changed?

**Express version dependencies (9 packages):**
```json
{
  "express": "^5.2.1",
  "express-session": "^1.18.1",
  "passport": "^0.7.0",
  "passport-local": "^1.0.0",
  "helmet": "^8.0.0",
  "cors": "^2.8.5",
  "express-rate-limit": "^7.5.0",
  "cookie-parser": "^1.4.7",
  "multer": "^2.5.0"
}
```

**bunway version dependencies (3 packages):**
```json
{
  "bunway": "^2.0.0",
  "passport": "^0.7.0",
  "passport-local": "^1.0.0"
}
```

bunway provides native session, security, CORS, rate-limiting, cookie-parsing, and upload middleware — no extra packages needed for those. `passport`/`passport-local` are still required because bunway's `passportInitialize`/`passportSession`/`passportAuthenticate` wrap a real Passport.js instance rather than reimplementing it.

## Code Changes

**Before (Express):**
```javascript
import express from "express";
import session from "express-session";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import multer from "multer";

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(cookieParser());
app.use(express.static("./public"));
```

**After (bunway):**
```typescript
import bunway, { passportInitialize, passportSession } from "bunway";
import passport from "passport";

const app = bunway();
app.use(bunway.helmet());
app.use(bunway.cors());
app.use(bunway.json());
app.use(bunway.cookieParser());
app.use(bunway.static("./public"));
app.use(passportInitialize(passport));
app.use(passportSession(passport));
```

The routes and handlers are the same, apart from type annotations. In this repository the example uses the local bunWay: run `bun run prepare:dist` in the root first.

## Features

- ✅ Authentication (Passport.js)
- ✅ Sessions (cookie-based)
- ✅ Security (Helmet, CORS, rate limiting)
- ✅ Static Files
- ✅ Error Handling, also for async handlers
- ✅ CRUD Operations
- ✅ File Uploads

## Installation

```bash
bun install --frozen-lockfile
```

## Run

```bash
bun start
```

Server runs on http://localhost:3000

## Test Users

- `admin` / `password123`
- `user` / `userpass`

The passwords are in plain text to keep the example short. Store hashes in a real app, for example with `Bun.password`.

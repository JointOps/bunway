# Express → bunway Migration Example

The bunWay 2.0.0 demo uses Bun 1.4.0 or later and the local checkout. [Review middleware order](../../docs/guide/upgrade.md) before porting protected routes.

The same small app twice, on Express and on bunWay, to compare the code.

The Task API includes application logic outside the timed handlers. The [2.0.0 benchmarks](../../docs/guide/performance.md) measured a separate app with 500 dynamic routes, a JSON endpoint and a ten-middleware chain. This example was not timed.

## What's Inside

- **`express-version/`** - Full-featured Express app with auth, CRUD, uploads, sessions
- **`bunway-version/`** - The same app on bunWay

## Side-by-Side Comparison

### Dependencies

| Express | bunway |
|---------|--------|
| 9 packages, plus their own dependencies | 3 packages, plus those of Passport |
| express, express-session, passport, passport-local, helmet, cors, express-rate-limit, cookie-parser, multer | bunway, passport, passport-local |

bunway implements session management, security headers, CORS, rate limiting, cookie parsing, and file uploads natively (no extra packages needed for those). `passport` and `passport-local` are still required because bunway's `passportInitialize`/`passportSession`/`passportAuthenticate` middleware drive a real Passport.js instance — they don't reimplement Passport itself.

### Code Changes

**Express:**
```javascript
import express from "express";
import session from "express-session";
import helmet from "helmet";
import cors from "cors";

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());
```

**bunway:**
```typescript
import bunway, { passportInitialize, passportSession } from "bunway";
import passport from "passport";

const app = bunway();
app.use(bunway.helmet());
app.use(bunway.cors());
app.use(bunway.json());
app.use(passportInitialize(passport));
app.use(passportSession(passport));
```

The routes and handlers are the same, apart from a few type annotations.

### In Both Versions

- ✅ Passport authentication with sessions
- ✅ CRUD operations with validation
- ✅ File uploads (multipart/form-data)
- ✅ Static file serving
- ✅ Security middleware (Helmet, CORS, rate limiting)
- ✅ Cookie parsing
- ✅ Error handling (sync + async)
- ✅ Request/response API (`req.params`, `res.json()`, etc.)

### What Differs

- Errors from `upload` are answered directly as JSON. With Multer they reach the error middleware
- `passport.initialize()`, `.session()` and `.authenticate()` become functions that take `passport`

## Try It Yourself

### Run Express Version

```bash
cd express-version
npm install
mkdir -p uploads   # multer does not create it here
npm start
```

Visit http://localhost:3000

### Run bunway Version

```bash
# in the root of the repository, once: the example uses the local bunWay
bun install && bun run prepare:dist

cd examples/express-migration/bunway-version
bun install
bun start
```

Visit http://localhost:3000

## Migration Checklist

1. Change `import express from "express"` to `import bunway from "bunway"`, and `express()` to `bunway()`
2. Replace the middleware packages with the built-in ones, or keep them: those used here, `multer` included, run on bunWay too
3. Check your packages on the [compatibility page](https://bunway.jointops.dev/guide/compatibility.html)
4. Run your tests

## Next Steps

See the [bunway documentation](https://bunway.jointops.dev) for:
- Full API reference
- Migration guide
- Compatibility with Express packages

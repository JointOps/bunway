---
title: HPP Protection
description: Prevent HTTP Parameter Pollution attacks in bunWay with the built-in hpp() middleware — sanitize duplicate query and body parameters automatically.
---

# HTTP Parameter Pollution (HPP) Protection

`hpp()` prevents attackers from exploiting duplicate HTTP parameters to bypass security checks or cause unexpected behavior.

::: tip Coming from Express?
Replaces the `hpp` npm package. Same API, zero dependencies.
:::

## The Problem

```
GET /search?role=user&role=admin
```

Some frameworks parse duplicate params as arrays. If your code does `req.query.role === 'user'` expecting a string, an attacker can send two `role` params to make it an array — causing the check to silently fail.

## Quick Start

```typescript
import bunway, { hpp } from "bunway";

const app = bunway();
app.use(hpp());
```

## How It Works

1. **Query params**: every duplicated param in `req.query` is reduced to its **last** value (`?role=user&role=admin` → `req.query.role === "admin"`); the original array is moved to `req.queryPolluted`
2. **Body params**: every array value in an object `req.body` is reduced to its last value; the original array is moved to `req.bodyPolluted`

This matches the `hpp` npm package. For convenience the same objects are also available as `req.locals.queryPolluted` and `req.locals.bodyPolluted`. They are only set when something was reduced. Whitelisted params are left untouched (still arrays) and are not recorded.

`req.query` is changed in place, so register `hpp()` before any middleware or route that reads `req.query`. Malformed percent-escapes in the query string (`?a=%E0`) do not cause an error.

::: warning urlencoded bodies
bunWay's built-in `urlencoded()` parser already keeps only the last value of a repeated key, so for form bodies `req.body` is never an array and `req.bodyPolluted` is not populated. `checkBody` matters for JSON bodies and for custom body parsers that produce arrays.
:::

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `whitelist` | `string[]` | `[]` | Params allowed to have multiple values |
| `checkQuery` | `boolean` | `true` | Check query parameters |
| `checkBody` | `boolean` | `true` | Check body parameters |

## Examples

### Allow specific array params

```typescript
app.use(hpp({
  whitelist: ["tags", "categories"],
}));

// GET /search?tags=js&tags=bun → tags stays as array
// GET /search?role=user&role=admin → role sanitized, stored in queryPolluted
```

### Inspect polluted parameters

```typescript
app.use(hpp());

app.get("/search", (req, res) => {
  if (req.locals.queryPolluted) {
    console.warn("HPP detected:", req.locals.queryPolluted);
  }
  res.json({ q: req.query.q }); // GET /search?q=a&q=b → "b"
});
```

## Related

- [Security (Helmet)](./security) — security headers
- [Rate Limiting](./rate-limit) — protect against abuse
- [CSRF Protection](./csrf) — cross-site request forgery protection

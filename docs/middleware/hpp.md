---
title: HPP Protection
description: Prevent HTTP Parameter Pollution attacks in bunWay with the built-in hpp() middleware — sanitize duplicate query and body parameters automatically.
---

# HTTP Parameter Pollution (HPP) Protection

`hpp()` keeps one value when a client sends the same parameter twice, so that your code gets the string it expects.

::: tip Coming from Express?
Replaces the `hpp` package. Its options have the same names. By default every parsed body is checked, not only forms; set `checkBodyOnlyForContentType: "urlencoded"` for that.
:::

## The Problem

```
GET /search?role=user&role=admin
```

As in Express, `req.query.role` is then the array `["user", "admin"]`. Code that expects a string, such as `if (req.query.role === "admin") deny()`, no longer works as written.

## Quick Start

```typescript
import bunway, { hpp, urlencoded } from "bunway";

const app = bunway();
app.use(urlencoded()); // body parsers first
app.use(hpp());
```

## How It Works

1. **Query params**: De-duplicates to the last value; original multi-value array moved to `req.locals.queryPolluted`
2. **Body params**: De-duplicates to the last value; original multi-value array moved to `req.locals.bodyPolluted`
3. **URLSearchParams safety**: `req.query.role` and `req.query.get("role")` both give the last value

Original multi-value params are preserved in `req.locals.queryPolluted` and `req.locals.bodyPolluted` (also `req.queryPolluted` and `req.bodyPolluted`, as in the `hpp` package) for inspection — whitelisted params are left untouched in both places.

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `whitelist` | `string \| string[]` | `[]` | Params allowed to have multiple values. `a[b]` names a field in a nested form |
| `checkQuery` | `boolean` | `true` | Check query parameters |
| `checkBody` | `boolean` | `true` | Check body parameters |
| `checkBodyOnlyForContentType` | `string` | every type | Check only bodies of this type, such as `"urlencoded"`, so that lists in JSON stay lists |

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
  res.json({ q: req.query.get("q") });
});
```

## Related

- [Security (Helmet)](./security) — security headers
- [Rate Limiting](./rate-limit) — protect against abuse
- [CSRF Protection](./csrf) — cross-site request forgery protection

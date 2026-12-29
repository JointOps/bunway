---
title: Method Override Middleware
description: Support PUT, DELETE, and PATCH from HTML forms using bunWay's method-override middleware.
---

# Method Override Middleware

`methodOverride()` lets HTML forms send `PUT`, `DELETE`, and `PATCH` requests by embedding the desired method in a header, query string, or body field. The browser sends a `POST`; the middleware rewrites `req.method` before the router sees it.

::: tip Coming from Express?
Replaces the `method-override` package. A name is looked up in the header, then the query, then the body. Only `POST` requests are changed unless you set `methods`. `methodOverride("_method", { methods })` works too.
:::

## Basic usage — header

```ts
import { methodOverride, urlencoded } from "bunway";

app.use(urlencoded()); // needed for the form field
app.use(methodOverride());

app.delete("/items/:id", (req, res) => {
  res.json({ deleted: req.params.id });
});
```

HTML form:
```html
<form method="POST" action="/items/42">
  <input type="hidden" name="X-HTTP-Method-Override" value="DELETE">
  <button>Delete</button>
</form>
```

Or via header:
```
POST /items/42
X-HTTP-Method-Override: DELETE
```

## Query string

Pass the override as a query parameter:

```ts
app.use(methodOverride({ getter: "_method" }));
// POST /items/42?_method=DELETE  →  req.method === "DELETE"
```

## Body field

```ts
app.use(urlencoded()); // first
app.use(methodOverride({ getter: "_method" }));
// POST body: _method=PATCH  →  req.method === "PATCH"
```

## Custom getter function

```ts
app.use(methodOverride({
  getter: (req) => req.get("X-My-Method"),
}));
```

## Allowed methods

Every HTTP method that Node knows can be set, except `CONNECT` and `TRACE`. Any other value is ignored and `req.method` stays as it was.

## Original method

`req._originalMethod` is the real method after an override.

`csrf()` and `originCheck()` look at the original method, so an override cannot get around it.

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `getter` | `string \| (req) => string \| undefined` | `"X-HTTP-Method-Override"` | Header name to check (also checks query and body when a string is given), or a custom function that gets `(req, res)`. |
| `methods` | `string[] \| null` | `["POST"]` | Methods that may be overridden, or `null` for all. |

For type details see `MethodOverrideOptions` in the API Reference.

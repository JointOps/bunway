---
title: Method Override Middleware
description: Support PUT, DELETE, and PATCH from HTML forms using bunWay's method-override middleware.
---

# Method Override Middleware

`methodOverride()` lets clients that can only send `POST` reach `PUT`, `DELETE`, and `PATCH` routes. By default it reads the `X-HTTP-Method-Override` **header**; reading a query-string or body field (for plain HTML forms) must be enabled explicitly. The middleware rewrites `req.method` before the router sees it.

::: tip Coming from Express?
Same defaults as the `method-override` npm package: the default getter is the `X-HTTP-Method-Override` header only, and only `POST` requests are overridden (`methods` option).
:::

## Basic usage — header

```ts
import { methodOverride } from "bunway";

app.use(methodOverride());

app.delete("/items/:id", (req, res) => {
  res.json({ deleted: req.params.id });
});
```

```
POST /items/42
X-HTTP-Method-Override: DELETE
```

A getter whose name starts with `X-` (case-insensitive) is always a header getter, and the header is **only** read from the request headers — never from the query string or body. A cross-site HTML form cannot set a custom header, so a forged `POST /items/42?X-HTTP-Method-Override=DELETE` stays a `POST`.

If the header holds several comma-separated values, the first one is used.

## Query string and body field (HTML forms)

Give a field name that does not start with `X-` to read the override from the query string, then from the parsed body:

```ts
app.use(urlencoded());
app.use(methodOverride({ getter: "_method" }));
// POST /items/42?_method=DELETE  →  req.method === "DELETE"
// POST body: _method=PATCH       →  req.method === "PATCH"
```

```html
<form method="POST" action="/items/42">
  <input type="hidden" name="_method" value="DELETE">
  <button>Delete</button>
</form>
```

::: warning CSRF
Any site can submit a form or link with `?_method=DELETE` to your app. Only enable a query/body getter together with [CSRF protection](./csrf).
:::

## Custom getter function

```ts
app.use(methodOverride({
  getter: (req) => req.get("X-My-Method"),
}));
```

## Which requests are overridden

Only `POST` requests are overridden by default. Use `methods` to change that, or `null` to allow any original method:

```ts
app.use(methodOverride({ methods: ["POST", "PATCH"] }));
app.use(methodOverride({ methods: null }));
```

## Allowed methods

Only these methods can be set via override: `GET`, `HEAD`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`. Any other value is ignored and `req.method` is left unchanged.

## Original method

The original method is preserved on `req._originalMethod` before overriding.

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `getter` | `string \| (req) => string \| undefined` | `"X-HTTP-Method-Override"` | `X-…` names are read from that header only; other names from the query string, then the body; or a custom function. |
| `methods` | `string[] \| null` | `["POST"]` | Original request methods that may be overridden; `null` allows any. |

For type details see `MethodOverrideOptions` in the API Reference.

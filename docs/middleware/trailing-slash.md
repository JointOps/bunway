---
title: Trailing Slash
description: Give every page one address by redirecting paths with or without a trailing slash.
---

# Trailing Slash

bunWay answers `/about` and `/about/` alike. Search engines may treat them as two pages. `trailingSlash()` redirects one to the other with `301`.

```ts
import { trailingSlash } from "bunway";

// Pick one
app.use(trailingSlash());      // "/about/" → "/about"
app.use(trailingSlash("add")); // "/about" → "/about/"
```

- Only `GET` and `HEAD` requests are redirected. The query string is kept
- `"add"` leaves paths that end in a file name, such as `/logo.png`, alone
- Register it before your routes

::: warning With serveStatic()
`serveStatic()` redirects a directory to its path **with** a slash. Together with `trailingSlash()` in its default mode this would go in circles. Use `"add"`, or `serveStatic("public", { redirect: false })`.
:::

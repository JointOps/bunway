---
title: Router Deep Dive
description: Paths, middleware order, sub-routers, groups, parameters and error handling in bunWay's router.
---

# Router Deep Dive

bunWay supports Express 5 path patterns and some older forms. This page covers paths, the order things run in, sub-routers and errors.

The router can index fixed prefixes in large parameterized route tables while preserving registration order. See the [500-route benchmark](./performance.md).

## Anatomy of a request

1. **Order**: middleware and routes that match the method and path run in the order you registered them.
2. **Continue or answer**: each one either answers or calls `next()`. Until it does one of them, the request waits.
3. **Finish**: the answer goes out with the headers middleware has set, also when a handler returned its own `Response`. If nothing answered, it is a 404 or 405.

::: warning Protect the mount
In 2.0.0, put guards before protected routes and router mounts, including in Express mode. [Check the order when upgrading](./upgrade).
:::

## Registering routes

```ts
const app = bunway();
app.use(bunway.json());

app.get("/health", (req, res) => res.text("OK"));
app.post("/users", (req, res) => res.created(req.body));
app.patch("/users/:id", async (req, res) => {
  res.json(await updateUser(req.params.id, req.body));
});
```

`get`, `post`, `put`, `patch`, `delete`, `options`, `head` and every other method Node knows, such as `propfind` or `purge`, exist, and `all` for any method. A `HEAD` request without its own route runs the `GET` route.

### Paths

| Path | Matches | `req.params` |
|---|---|---|
| `/users/:id` | `/users/42` | `{ id: "42" }` |
| `/flights/:from-:to` | `/flights/LHE-DXB` | `{ from: "LHE", to: "DXB" }` |
| `/users{/:id}` | `/users`, `/users/42` | `{}`, `{ id: "42" }` |
| `/files/*path` | `/files/a/b.txt` | `{ path: ["a", "b.txt"] }` |
| `["/a", "/b"]` | either | |
| `/^\/posts\/(?<id>\d+)$/` | `/posts/7` | `{ id: "7" }` |

The Express 4 forms `*`, `/users/:id?` and `/users/:id(\d+)` work too. Values are URL-decoded.

Paths ignore case and a trailing slash. To change that, use `app.set("case sensitive routing", true)` and `app.set("strict routing", true)`, or `Router({ caseSensitive: true, strict: true })` for one router.

### Multiple handlers

Chain middleware the same way you would in Express:

```ts
app.get("/users/:id", authMiddleware, loadUser, (req, res) => {
  res.json(req.locals.user);
});
```

Each handler can perform work, populate `req.locals`, and call `next()` to continue:

```ts
const authMiddleware = (req, res, next) => {
  const token = req.get("Authorization");
  if (!token) return res.unauthorized();
  req.locals.user = verifyToken(token);
  next();
};
```

### Skipping handlers

`next("route")` skips the remaining handlers of this route, `next("router")` leaves the router:

```ts
app.get("/users/:id",
  (req, res, next) => (req.params.id === "me" ? next("route") : next()),
  showUser,
);
app.get("/users/:id", showCurrentUser); // GET /users/me
```

`next(err)` with anything else goes to the error handlers.

### Parameter handlers

`param()` runs once per request before the routes that have the parameter:

```ts
app.param("id", async (req, res, next, id) => {
  req.locals.user = await findUser(id);
  if (!req.locals.user) return res.notFound();
  next();
});
```

## Chainable routes

Define several methods on one path, as with `app.route()` in Express:

```ts
app
  .route("/users")
  .get((req, res) => res.json(allUsers))
  .post((req, res) => res.created(createUser(req.body)));

app
  .route("/users/:id")
  .get((req, res) => res.json(findUser(req.params.id)))
  .put((req, res) => res.json(updateUser(req.params.id, req.body)))
  .delete((req, res) => res.noContent());
```

### Before (repetitive)

```ts
app.get("/users", listUsers);
app.post("/users", createUser);
app.get("/users/:id", showUser);
app.put("/users/:id", updateUser);
app.patch("/users/:id", patchUser);
app.delete("/users/:id", deleteUser);
```

### After (chainable)

```ts
app
  .route("/users")
  .get(listUsers)
  .post(createUser);

app
  .route("/users/:id")
  .get(showUser)
  .put(updateUser)
  .patch(patchUser)
  .delete(deleteUser);
```

### All HTTP methods

Chainable routes support all HTTP verbs:

```ts
app
  .route("/test")
  .get(handler)
  .post(handler)
  .put(handler)
  .patch(handler)
  .delete(handler)
  .options(handler)
  .head(handler)
  .all(handler); // Responds to any method
```

### Middleware in chains

Add middleware to individual methods:

```ts
app
  .route("/admin/users")
  .get(requireAuth, listUsers)
  .post(requireAuth, requireAdmin, createUser);
```

### Works with routers

Chainable routes work on both `app` and `Router` instances:

```ts
import { Router } from "bunway";

const api = Router();
api
  .route("/posts")
  .get(listPosts)
  .post(authMiddleware, createPost);

app.use("/api", api);
// Routes: GET /api/posts, POST /api/posts
```

## Route groups

`router.group()` is a concise way to mount a set of routes under a shared prefix with optional per-group middleware. It creates an implicit sub-router, automatically enables `mergeParams`, and mounts it for you.

```ts
import { Router } from "bunway";

const api = Router();

api.group("/users", (r) => {
  r.get("/", listUsers);
  r.post("/", createUser);
  r.get("/:id", showUser);
});

app.use("/api", api);
// Routes: GET /api/users, POST /api/users, GET /api/users/:id
```

### Group middleware

Pass a `{ middleware }` option object before the callback to apply middleware to every route in the group:

```ts
api.group("/admin", { middleware: [requireAuth, requireAdmin] }, (r) => {
  r.get("/stats", getStats);
  r.delete("/users/:id", deleteUser);
});
// requireAuth + requireAdmin run before all /admin/* handlers
```

### Parameterized group prefix

Group prefixes support route parameters:

```ts
api.group("/orgs/:orgId/teams/:teamId", (r) => {
  r.get("/members", (req, res) => {
    res.json({ orgId: req.params.orgId, teamId: req.params.teamId });
  });
});
```

## Middleware ordering

Middleware and routes run in the order you write them, as in Express. Middleware registered **after** a route does not run for that route, so put authentication first:

```ts
app.use(cors()); // global
app.use(json()); // global
app.use(loggingMiddleware); // global

app.get("/secure", authMiddleware, (req, res) => {
  res.ok(req.locals.user);
});
```

- Global middleware runs before route-specific middleware.
- `app.use("/admin", fn)` runs for `/admin` and everything below it. `app.use(["/a", "/b"], fn)` takes several.
- Middleware can end the request with `res`, or by returning a `Response`.

## Sub-routers

Group related endpoints into sub-routers for better organization:

```ts
import { Router } from "bunway";

const api = Router();
api.get("/users", listUsers);
api.get("/users/:id", showUser);

app.use("/api", api);
```

Middleware registered on the app before the router runs first. `router.use()` adds middleware for this router only.

A whole app can be mounted the same way: `app.use("/admin", adminApp)`. `adminApp.mountpath` is then `"/admin"`.

### Nested routers

Routers can be nested multiple levels deep:

```ts
const admin = Router();
admin.use(requireAdmin);
admin.get("/stats", getStats);

api.use("/admin", admin);
// Full path: /api/admin/stats
```

### mergeParams

By default, child routers do not have access to route parameters defined in the parent. Pass `mergeParams: true` to inherit parent params:

```ts
import { Router } from "bunway";

const userRouter = Router({ mergeParams: true });

userRouter.get("/posts", (req, res) => {
  // req.params.userId is available from the parent mount
  res.json({ userId: req.params.userId });
});

app.use("/users/:userId", userRouter);
// GET /users/123/posts → { "userId": "123" }
```

Child params take precedence when the parent and child define the same parameter name.

With several levels, each router in the chain needs `mergeParams: true`:

```ts
const orgRouter = Router({ mergeParams: true });
const teamRouter = Router({ mergeParams: true });

teamRouter.get("/members", (req, res) => {
  res.json({ orgId: req.params.orgId, teamId: req.params.teamId });
});

orgRouter.use("/teams/:teamId", teamRouter);
app.use("/orgs/:orgId", orgRouter);
// GET /orgs/abc/teams/xyz/members → { "orgId": "abc", "teamId": "xyz" }
```

## Error handling

- Throw `HttpError` for a given status, body and headers. An `async` handler may simply reject.
- An error with a `status` or `statusCode` gets that status.
- Return a `Response` for a fully custom answer. Do not throw it: only its status would be used.
- Add your own `(err, req, res, next)` middleware, or [`errorHandler()`](/middleware/error-handler), after the routes.
- Without one, the client gets JSON such as `{ "error": "Internal Server Error" }`.

```ts
import { HttpError } from "bunway";

app.get("/secret", () => {
  throw new HttpError(403, "Forbidden");
});
```

## 404 behaviour

In [express mode](./express-migration#express-mode), both answers below are the HTML 404 page of Express.

Unmatched routes return:

```http
HTTP/1.1 404 Not Found
Content-Type: application/json; charset=utf-8

{"error":"Not Found","message":"Cannot GET /path"}
```

When a path exists but the method doesn't match, the router returns `405 Method Not Allowed` with an `Allow` header listing the accepted methods:

```http
HTTP/1.1 405 Method Not Allowed
Content-Type: application/json; charset=utf-8
Allow: GET, HEAD, POST

{"error":"Method Not Allowed","message":"DELETE is not allowed for /path","allowedMethods":"GET, HEAD, POST"}
```

`OPTIONS` on such a path answers `200` with the same `Allow` header.

To replace both, add a handler at the end:

```ts
app.use((req, res) => res.status(404).json({ error: "Route not found" }));
```

::: warning Catch-all
Register it last. Everything after it is never reached.
:::

## Recipes

### Request logger

```ts
app.use((req, res, next) => {
  const start = performance.now();
  res.on("finish", () => {
    const ms = (performance.now() - start).toFixed(1);
    console.log(`${req.method} ${req.originalUrl} → ${res.statusCode} (${ms}ms)`);
  });
  next();
});
```

`next()` returns nothing, as in Express: `await next()` does not wait for the handler.

Or use the built-in logger:

```ts
import { logger } from "bunway";
app.use(logger("dev"));
```

### Admin-only sub-router

```ts
import { Router, HttpError } from "bunway";

const admin = Router();

admin.use((req, res, next) => {
  if (req.get("Authorization") !== `Bearer ${process.env.ADMIN_TOKEN}`) {
    throw new HttpError(401, "Admin authorization required");
  }
  next();
});

admin.get("/stats", (req, res) => {
  res.json({ uptime: process.uptime() });
});

app.use("/admin", admin);
```

### List the routes

```ts
app.printRoutes(); // prints method and path of every route
app.getRegisteredRoutes(); // [{ method: "GET", path: "/x", fullPath: "/api/x" }, …]
```

`router.stack` has the same as Express: layers in order, with `name`, `handle` and `route`. It is read-only.

### Raw body access

```ts
app.post("/webhook", async (req, res) => {
  const payload = await req.rawText();
  return res.status(200).json({ received: payload });
});
```

`req.rawBody()` gives the bytes, `req.original.body` a web stream for large bodies. `rawText()` and `rawBody()` have no size limit of their own beyond `maxRequestBodySize`; use [`raw()`](/middleware/body-parsing) for one.

---

Continue to [Middleware Overview](/middleware/index) or explore type-level details in the [API Reference](https://bunway.jointops.dev/api/index.html).

/**
 * Express-compatible dispatch: one ordered stack of middleware, routes and
 * mounted routers per router, with async next() and error routing.
 *
 * Each block reproduces a finding from the December 2026 audit where bunWay
 * behaved differently from Express 5.
 */
import { describe, expect, it } from "bun:test";
import bunway, { cors, Router, type NextFunction } from "../../../src";
import type { BunRequest } from "../../../src/core/request";
import type { BunResponse } from "../../../src/core/response";
import { buildRequest } from "../../utils/test-helpers";

type Req = BunRequest;
type Res = BunResponse;

const later = (fn: () => void, ms = 5) => setTimeout(fn, ms);

describe("mounted routers run after parent middleware", () => {
  it("applies app.use() middleware to routes inside a mounted router", async () => {
    const app = bunway();
    app.use((req: Req, res: Res, next: NextFunction) =>
      req.get("authorization") === "ok" ? next() : res.status(401).send("denied")
    );
    const admin = new Router();
    admin.get("/secret", (req: Req, res: Res) => res.send("SECRET"));
    app.use("/admin", admin);

    const denied = await app.handle(buildRequest("/admin/secret"));
    expect(denied.status).toBe(401);
    expect(await denied.text()).toBe("denied");

    const allowed = await app.handle(buildRequest("/admin/secret", { headers: { Authorization: "ok" } }));
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toBe("SECRET");
  });

  it("applies cors() registered on the app to a mounted router", async () => {
    const app = bunway();
    app.use(cors());
    const api = new Router();
    api.get("/items", (req: Req, res: Res) => res.json([]));
    app.use("/api", api);

    const response = await app.handle(buildRequest("/api/items", { headers: { Origin: "https://a.example" } }));
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("mounts a router with app.use(router) and no path", async () => {
    const app = bunway();
    const router = new Router();
    router.get("/hello", (req: Req, res: Res) => res.send("hi"));
    app.use(router);

    const response = await app.handle(buildRequest("/hello"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("hi");
  });
});

describe("registration order is respected", () => {
  it("a catch-all 404 middleware registered after routes does not shadow them", async () => {
    const app = bunway();
    app.get("/", (req: Req, res: Res) => res.send("home"));
    app.use((req: Req, res: Res) => res.status(404).send("custom 404"));

    const home = await app.handle(buildRequest("/"));
    expect(home.status).toBe(200);
    expect(await home.text()).toBe("home");

    const missing = await app.handle(buildRequest("/nope"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("custom 404");
  });

  it("middleware registered after a route does not run for that route", async () => {
    const app = bunway();
    app.get("/public", (req: Req, res: Res) => res.send("public"));
    app.use((req: Req, res: Res) => res.status(401).send("auth required"));
    app.get("/private", (req: Req, res: Res) => res.send("private"));

    expect(await (await app.handle(buildRequest("/public"))).text()).toBe("public");
    const priv = await app.handle(buildRequest("/private"));
    expect(priv.status).toBe(401);
  });

  it("runs path-scoped and global middleware in registration order", async () => {
    const app = bunway();
    const order: string[] = [];
    app.use("/api", (req: Req, res: Res, next: NextFunction) => {
      order.push("a");
      next();
    });
    app.use((req: Req, res: Res, next: NextFunction) => {
      order.push("b");
      next();
    });
    app.get("/api/x", (req: Req, res: Res) => res.json(order));

    expect(await (await app.handle(buildRequest("/api/x"))).json()).toEqual(["a", "b"]);
  });

  it("an earlier dynamic route wins over a later static one", async () => {
    const app = bunway();
    app.get("/users/:id", (req: Req, res: Res) => res.send(`dynamic ${req.params.id}`));
    app.get("/users/me", (req: Req, res: Res) => res.send("static"));

    expect(await (await app.handle(buildRequest("/users/me"))).text()).toBe("dynamic me");
  });
});

describe("asynchronous next() and responses", () => {
  it("continues the chain when next() is called from a timer", async () => {
    const app = bunway();
    app.use((req: Req, res: Res, next: NextFunction) => later(() => next()));
    app.get("/", (req: Req, res: Res) => res.send("reached"));

    const response = await app.handle(buildRequest("/"));
    expect(await response.text()).toBe("reached");
  });

  it("delivers a response sent from a timer", async () => {
    const app = bunway();
    app.get("/", (req: Req, res: Res) => {
      later(() => res.send("late"));
    });

    const response = await app.handle(buildRequest("/"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("late");
  });

  it("an auth middleware that rejects asynchronously blocks the route", async () => {
    const app = bunway();
    app.use((req: Req, res: Res) => {
      later(() => res.status(401).send("denied"));
    });
    app.get("/secret", (req: Req, res: Res) => res.json({ secret: "leaked" }));

    const response = await app.handle(buildRequest("/secret"));
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("denied");
  });

  it("streams writes followed by a delayed end()", async () => {
    const app = bunway();
    app.get("/", (req: Req, res: Res) => {
      res.write("a");
      res.write("b");
      later(() => res.end("c"));
    });

    const response = await app.handle(buildRequest("/"));
    expect(await response.text()).toBe("abc");
  });

  it("routes an error passed to next() after an await to error handlers", async () => {
    const app = bunway();
    app.use(async (req: Req, res: Res, next: NextFunction) => {
      await Bun.sleep(1);
      next(new Error("late failure"));
    });
    app.get("/", (req: Req, res: Res) => res.send("should not run"));
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(`handled: ${err.message}`));

    const response = await app.handle(buildRequest("/"));
    expect(await response.text()).toBe("handled: late failure");
  });

  it("routes a rejected async handler to error handlers", async () => {
    const app = bunway();
    app.get("/", async () => {
      await Bun.sleep(1);
      throw new Error("async throw");
    });
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(`handled: ${err.message}`));

    expect(await (await app.handle(buildRequest("/"))).text()).toBe("handled: async throw");
  });

  it("ignores a second next() call from the same handler", async () => {
    const app = bunway();
    let secondRuns = 0;
    app.use((req: Req, res: Res, next: NextFunction) => {
      next();
      next();
    });
    app.use((req: Req, res: Res, next: NextFunction) => {
      secondRuns++;
      next();
    });
    app.get("/", (req: Req, res: Res) => res.send(String(secondRuns)));

    expect(await (await app.handle(buildRequest("/"))).text()).toBe("1");
  });
});

describe("next('route') and next('router')", () => {
  it("next('route') skips to the next matching route without re-running the first", async () => {
    const app = bunway();
    let firstRuns = 0;
    app.get(
      "/users/:id",
      (req: Req, res: Res, next: NextFunction) => {
        firstRuns++;
        next("route");
      },
      (req: Req, res: Res) => res.send("skipped handler")
    );
    app.get("/users/:id", (req: Req, res: Res) => res.send(`second ${req.params.id}`));

    const response = await app.handle(buildRequest("/users/7"));
    expect(await response.text()).toBe("second 7");
    expect(firstRuns).toBe(1);
  });

  it("next() from the last handler of a route reaches the next matching dynamic route", async () => {
    const app = bunway();
    app.get("/users/:id", (req: Req, res: Res, next: NextFunction) => next());
    app.get("/users/:id", (req: Req, res: Res) => res.send("second"));

    expect(await (await app.handle(buildRequest("/users/1"))).text()).toBe("second");
  });

  it("next('router') leaves the router and continues in the parent", async () => {
    const app = bunway();
    const router = new Router();
    router.use((req: Req, res: Res, next: NextFunction) => next("router"));
    router.get("/x", (req: Req, res: Res) => res.send("inside"));
    app.use("/r", router);
    app.get("/r/x", (req: Req, res: Res) => res.send("parent"));

    expect(await (await app.handle(buildRequest("/r/x"))).text()).toBe("parent");
  });
});

describe("mount paths", () => {
  it("a mount prefix only matches whole path segments", async () => {
    const app = bunway();
    const api = new Router();
    api.get("/", (req: Req, res: Res) => res.send("api root"));
    app.use("/api", api);
    app.get("/apiary", (req: Req, res: Res) => res.send("bees"));

    expect(await (await app.handle(buildRequest("/apiary"))).text()).toBe("bees");
    expect(await (await app.handle(buildRequest("/api"))).text()).toBe("api root");
  });

  it("falls through to parent routes registered after a mount", async () => {
    const app = bunway();
    const api = new Router();
    api.get("/users", (req: Req, res: Res) => res.send("users"));
    app.use("/api", api);
    app.get("/api/health", (req: Req, res: Res) => res.send("ok"));

    expect(await (await app.handle(buildRequest("/api/health"))).text()).toBe("ok");
  });

  it("sets req.baseUrl to the matched path, not the pattern", async () => {
    const app = bunway();
    const posts = new Router({ mergeParams: true });
    posts.get("/", (req: Req, res: Res) => res.json({ baseUrl: req.baseUrl, userId: req.params.userId }));
    app.use("/users/:userId/posts", posts);

    expect(await (await app.handle(buildRequest("/users/42/posts"))).json()).toEqual({
      baseUrl: "/users/42/posts",
      userId: "42",
    });
  });

  it("strips the mount path from req.path inside path-scoped middleware", async () => {
    const app = bunway();
    app.use("/static", (req: Req, res: Res) => res.json({ path: req.path, baseUrl: req.baseUrl, originalUrl: req.originalUrl }));

    expect(await (await app.handle(buildRequest("/static/css/a.css?v=1"))).json()).toEqual({
      path: "/css/a.css",
      baseUrl: "/static",
      originalUrl: "/static/css/a.css?v=1",
    });
  });

  it("gives plain Router instances access to req.app and its settings", async () => {
    const app = bunway();
    app.set("trust proxy", true);
    const router = new Router();
    router.get("/ip", (req: Req, res: Res) => res.json({ hasApp: req.app !== undefined, ip: req.ip }));
    app.use("/r", router);

    const response = await app.handle(buildRequest("/r/ip", { headers: { "X-Forwarded-For": "1.2.3.4" } }));
    expect(await response.json()).toEqual({ hasApp: true, ip: "1.2.3.4" });
  });

  it("sets req.app to the sub-app while inside it", async () => {
    const app = bunway();
    app.set("name", "parent");
    const sub = bunway();
    sub.set("name", "child");
    sub.get("/who", (req: Req, res: Res) => res.send(String(req.app.get("name"))));
    app.use("/sub", sub);
    app.get("/who", (req: Req, res: Res) => res.send(String(req.app.get("name"))));

    expect(await (await app.handle(buildRequest("/sub/who"))).text()).toBe("child");
    expect(await (await app.handle(buildRequest("/who"))).text()).toBe("parent");
  });
});

describe("error handling", () => {
  it("calls a 4-argument error handler given at route level", async () => {
    const app = bunway();
    app.get(
      "/",
      () => {
        throw new Error("boom");
      },
      (err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(`route handler: ${err.message}`)
    );

    expect(await (await app.handle(buildRequest("/"))).text()).toBe("route handler: boom");
  });

  it("calls a path-scoped error handler", async () => {
    const app = bunway();
    app.get("/api/x", () => {
      throw new Error("api boom");
    });
    app.use("/api", (err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(`api: ${err.message}`));

    expect(await (await app.handle(buildRequest("/api/x"))).text()).toBe("api: api boom");
  });

  it("passes a new error from next(err) inside an error handler to the next one", async () => {
    const app = bunway();
    app.get("/", () => {
      throw new Error("orig");
    });
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => next(new Error("replaced")));
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(err.message));

    expect(await (await app.handle(buildRequest("/"))).text()).toBe("replaced");
  });

  it("passes an error thrown inside an error handler to the next one", async () => {
    const app = bunway();
    app.get("/", () => {
      throw new Error("orig");
    });
    app.use(() => {}); // non-error middleware is skipped while an error is pending
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => {
      throw new Error(`rethrown from ${err.message}`);
    });
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(err.message));

    expect(await (await app.handle(buildRequest("/"))).text()).toBe("rethrown from orig");
  });

  it("errors inside a mounted router reach the parent's error handler", async () => {
    const app = bunway();
    const router = new Router();
    router.get("/x", () => {
      throw new Error("child boom");
    });
    app.use("/r", router);
    app.use((err: Error, req: Req, res: Res, next: NextFunction) => res.status(500).send(`parent: ${err.message}`));

    expect(await (await app.handle(buildRequest("/r/x"))).text()).toBe("parent: child boom");
  });

  it("turns an invalid status code into a 500 instead of rejecting", async () => {
    const app = bunway();
    app.get("/", (req: Req, res: Res) => res.status(999).send("x"));

    const response = await app.handle(buildRequest("/"));
    expect(response.status).toBe(500);
  });
});

describe("path matching", () => {
  it("decodes route params", async () => {
    const app = bunway();
    app.get("/u/:name", (req: Req, res: Res) => res.send(req.params.name));

    expect(await (await app.handle(buildRequest("/u/john%20doe"))).text()).toBe("john doe");
  });

  it("responds 400 to a param that cannot be decoded", async () => {
    const app = bunway();
    app.get("/u/:name", (req: Req, res: Res) => res.send(req.params.name));

    expect((await app.handle(buildRequest("/u/%E0%A4%A"))).status).toBe(400);
  });

  it("matches case-insensitively by default", async () => {
    const app = bunway();
    app.get("/users", (req: Req, res: Res) => res.send("users"));

    expect((await app.handle(buildRequest("/USERS"))).status).toBe(200);
  });

  it("matches case-sensitively when 'case sensitive routing' is enabled", async () => {
    const app = bunway();
    app.set("case sensitive routing", true);
    app.get("/users", (req: Req, res: Res) => res.send("users"));

    expect((await app.handle(buildRequest("/USERS"))).status).toBe(404);
  });

  it("accepts a trailing slash on dynamic routes unless strict routing is on", async () => {
    const app = bunway();
    app.get("/users/:id", (req: Req, res: Res) => res.send(req.params.id));
    expect(await (await app.handle(buildRequest("/users/1/"))).text()).toBe("1");

    const strict = bunway();
    strict.set("strict routing", true);
    strict.get("/users/:id", (req: Req, res: Res) => res.send(req.params.id));
    expect((await strict.handle(buildRequest("/users/1/"))).status).toBe(404);
  });

  it("supports Express 5 optional segments {/:id}", async () => {
    const app = bunway();
    app.get("/items{/:id}", (req: Req, res: Res) => res.send(req.params.id ?? "all"));

    expect(await (await app.handle(buildRequest("/items"))).text()).toBe("all");
    expect(await (await app.handle(buildRequest("/items/3"))).text()).toBe("3");
  });

  it("treats '.' in a path literally", async () => {
    const app = bunway();
    app.get("/file.json", (req: Req, res: Res) => res.send("json"));

    expect((await app.handle(buildRequest("/fileXjson"))).status).toBe(404);
    expect((await app.handle(buildRequest("/file.json"))).status).toBe(200);
  });
});

describe("automatic responses", () => {
  it("answers OPTIONS with the allowed methods when no OPTIONS route exists", async () => {
    const app = bunway();
    app.get("/thing", (req: Req, res: Res) => res.send("get"));
    app.post("/thing", (req: Req, res: Res) => res.send("post"));

    const response = await app.handle(buildRequest("/thing", { method: "OPTIONS" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("allow")).toBe("GET, HEAD, POST");
  });

  it("uses a Response returned by a handler and keeps headers set by middleware", async () => {
    const app = bunway();
    app.use((req: Req, res: Res, next: NextFunction) => {
      res.set("X-Request-Id", "abc");
      next();
    });
    app.get("/raw", () => new Response("raw body", { status: 201, headers: { "Content-Type": "text/plain" } }));

    const response = await app.handle(buildRequest("/raw"));
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("raw body");
    expect(response.headers.get("x-request-id")).toBe("abc");
  });

  it("uses a Response resolved by an async handler", async () => {
    const app = bunway();
    app.get("/raw", async () => {
      await Bun.sleep(1);
      return new Response("async raw", { status: 202 });
    });

    const response = await app.handle(buildRequest("/raw"));
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("async raw");
  });

  it("reports 404 with the full original path from inside a mounted router", async () => {
    const app = bunway();
    app.use("/api", new Router());

    const response = await app.handle(buildRequest("/api/missing"));
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("Cannot GET /api/missing");
  });
});

/**
 * Router Unit Tests
 *
 * Tests the Router class internal logic without HTTP layer.
 * Based on Express.js and Elysia testing patterns.
 */

import { describe, expect, it, beforeEach } from "bun:test";
import { Router } from "../../../src/core/router";
import { createOrderTracker } from "../../utils/test-helpers";

describe("Router (Unit)", () => {
  let router: Router;

  beforeEach(() => {
    router = new Router();
  });

  const ok = (body: string) => (_req: any, res: any) => res.send(body);
  const get = (path: string, method = "GET") => router.handle(new Request(`http://localhost${path}`, { method }));
  const text = async (path: string, method = "GET") => (await get(path, method)).text();

  describe("Route Registration", () => {
    for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"] as const) {
      it(`should register ${method} route`, async () => {
        (router as any)[method.toLowerCase()]("/users/:id", ok(method));

        expect(router.getRegisteredRoutes()).toEqual([{ method, path: "/users/:id", fullPath: "/users/:id" }]);
        expect(await text("/users/1", method)).toBe(method);
      });
    }

    it("should register HEAD route", async () => {
      router.head("/users", (_req: any, res: any) => res.set("X-Head", "yes").end());

      expect(router.getRegisteredRoutes()).toEqual([{ method: "HEAD", path: "/users", fullPath: "/users" }]);
      expect((await get("/users", "HEAD")).headers.get("x-head")).toBe("yes");
    });

    it("should register ALL route for all methods", async () => {
      router.all("/ping", ok("pong"));

      expect(router.getRegisteredRoutes().length).toBe(7); // listed once per standard method
      for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
        expect(await text("/ping", method)).toBe("pong");
      }
    });

    it("should register multiple handlers for a route", async () => {
      const calls: string[] = [];
      router.get(
        "/users",
        (_req: any, _res: any, next: any) => { calls.push("h1"); next(); },
        (_req: any, _res: any, next: any) => { calls.push("h2"); next(); },
        (_req: any, res: any) => { calls.push("h3"); res.send("done"); }
      );

      expect(await text("/users")).toBe("done");
      expect(calls).toEqual(["h1", "h2", "h3"]);
    });

    it("should support chaining", () => {
      const result = router
        .get("/a", () => {})
        .post("/b", () => {})
        .put("/c", () => {});

      expect(result).toBe(router);
      expect(router.getRegisteredRoutes().length).toBe(3);
    });
  });

  describe("Path Pattern Parsing", () => {
    it("should match static path", async () => {
      router.get("/users", ok("users"));

      expect((await get("/users")).status).toBe(200);
      expect((await get("/users/")).status).toBe(200); // non-strict: trailing slash allowed
      expect((await get("/user")).status).toBe(404);
    });

    it("should match path with named parameter", async () => {
      router.get("/users/:id", (req: any, res: any) => res.json(req.params));

      expect(await (await get("/users/123")).json()).toEqual({ id: "123" });
      expect(await (await get("/users/abc")).json()).toEqual({ id: "abc" });
      expect((await get("/users")).status).toBe(404);
    });

    it("should match path with multiple parameters", async () => {
      router.get("/users/:userId/posts/:postId", (req: any, res: any) => res.json(req.params));

      expect(await (await get("/users/1/posts/2")).json()).toEqual({ userId: "1", postId: "2" });
    });

    it("should match path with optional parameter", async () => {
      router.get("/users/:id?", (req: any, res: any) => res.json(req.params));

      expect(await (await get("/users")).json()).toEqual({});
      expect(await (await get("/users/123")).json()).toEqual({ id: "123" });
    });

    it("should match path with wildcard", async () => {
      router.get("/files/*", (req: any, res: any) => res.json(req.params));

      expect(await (await get("/files/a")).json()).toEqual({ 0: "a" });
      expect(await (await get("/files/a/b/c")).json()).toEqual({ 0: "a/b/c" });
      expect((await get("/files/")).status).toBe(200);
    });

    it("should match path with named wildcard", async () => {
      router.get("/files/*path", (req: any, res: any) => res.json(req.params));

      expect(await (await get("/files/a/b/c")).json()).toEqual({ path: "a/b/c" });
    });

    it("should not treat regex characters in a literal path as patterns", async () => {
      router.get("/v1.0/status", ok("status"));

      expect((await get("/v1.0/status")).status).toBe(200);
      expect((await get("/v1X0/status")).status).toBe(404);
    });
  });

  describe("Middleware Registration", () => {
    it("should run global middleware before routes registered after it", async () => {
      const calls: string[] = [];
      router.use((_req: any, _res: any, next: any) => { calls.push("m1"); next(); });
      router.use((_req: any, _res: any, next: any) => { calls.push("m2"); next(); });
      router.get("/", (_req: any, res: any) => { calls.push("route"); res.send("ok"); });

      await get("/");
      expect(calls).toEqual(["m1", "m2", "route"]);
    });

    it("should run path-based middleware only under its path", async () => {
      const seen: string[] = [];
      router.use("/api", (req: any, _res: any, next: any) => { seen.push(req.originalUrl); next(); });
      router.get("/api/x", ok("x"));
      router.get("/other", ok("other"));

      await get("/api/x");
      await get("/other");
      expect(seen).toEqual(["/api/x"]);
    });

    it("should treat 4-param middleware as an error handler", async () => {
      let normalRuns = 0;
      router.use((err: unknown, _req: any, res: any, _next: any) => res.status(500).send("never for normal requests"));
      router.get("/ok", (_req: any, res: any) => { normalRuns++; res.send("fine"); });
      router.get("/boom", () => { throw new Error("boom"); });
      router.use((err: any, _req: any, res: any, _next: any) => res.status(500).send(`caught ${err.message}`));

      expect(await text("/ok")).toBe("fine");
      expect(normalRuns).toBe(1);
      expect(await text("/boom")).toBe("caught boom");
    });
  });

  describe("Sub-Router Registration", () => {
    it("should register sub-router with prefix", async () => {
      const subRouter = new Router();
      subRouter.get("/items", ok("items"));

      router.use("/api", subRouter);

      expect(router.getRegisteredRoutes()).toEqual([{ method: "GET", path: "/items", fullPath: "/api/items" }]);
      expect(await text("/api/items")).toBe("items");
    });

    it("should support nested sub-routers", async () => {
      const v1Router = new Router();
      const usersRouter = new Router();

      usersRouter.get("/", ok("list"));
      usersRouter.get("/:id", (req: any, res: any) => res.send(`user ${req.params.id}`));

      v1Router.use("/users", usersRouter);
      router.use("/api/v1", v1Router);

      expect(await text("/api/v1/users")).toBe("list");
      expect(await text("/api/v1/users/9")).toBe("user 9");
    });
  });

  describe("Param Handlers", () => {
    it("should register param handler", () => {
      router.param("id", () => {});

      const paramHandlers = (router as unknown as { paramHandlers: Map<string, unknown[]> }).paramHandlers;
      expect(paramHandlers.has("id")).toBe(true);
      expect(paramHandlers.get("id")!.length).toBe(1);
    });

    it("should register multiple param handlers for same param", () => {
      router.param("id", () => {});
      router.param("id", () => {});

      const paramHandlers = (router as unknown as { paramHandlers: Map<string, unknown[]> }).paramHandlers;
      expect(paramHandlers.get("id")!.length).toBe(2);
    });

    it("should support chaining with param", () => {
      const result = router
        .param("id", () => {})
        .get("/users/:id", () => {});

      expect(result).toBe(router);
    });
  });


  describe("Route Grouping", () => {
    it("should create route group with prefix", async () => {
      router.group("/api", (api) => {
        api.get("/users", ok("users"));
        api.get("/posts", ok("posts"));
      });

      expect(router.getRegisteredRoutes().map((r) => r.fullPath)).toEqual(["/api/users", "/api/posts"]);
      expect(await text("/api/posts")).toBe("posts");
    });

    it("should create route group with middleware", async () => {
      router.group("/admin", { middleware: [(_req: any, res: any) => res.status(401).send("no")] }, (admin) => {
        admin.get("/dashboard", ok("dashboard"));
      });

      const response = await get("/admin/dashboard");
      expect(response.status).toBe(401);
    });

    it("should support nested groups", async () => {
      router.group("/api", (api) => {
        api.group("/v1", (v1) => {
          v1.get("/users", ok("v1 users"));
        });
      });

      expect(await text("/api/v1/users")).toBe("v1 users");
    });
  });

  describe("WebSocket Routes", () => {
    it("should register WebSocket route", () => {
      router.ws("/chat", {
        open: () => {},
        message: () => {},
      });

      const wsRoutes = (router as unknown as { wsRoutes: unknown[] }).wsRoutes;
      expect(wsRoutes.length).toBe(1);
    });

    it("should register WebSocket route with path params", () => {
      router.ws("/rooms/:roomId", {
        open: () => {},
      });

      const wsRoutes = (router as unknown as { wsRoutes: { keys: string[] }[] }).wsRoutes;
      expect(wsRoutes[0].keys).toContain("roomId");
    });

    it("should register WebSocket route with middleware", () => {
      const authMiddleware = () => {};

      router.ws("/secure", authMiddleware, {
        open: () => {},
      });

      const wsRoutes = (router as unknown as { wsRoutes: { middlewares: unknown[] }[] }).wsRoutes;
      expect(wsRoutes[0].middlewares.length).toBe(1);
    });
  });

  describe("Route Debugging", () => {
    it("should return registered routes", () => {
      router.get("/users", () => {});
      router.post("/users", () => {});
      router.get("/users/:id", () => {});

      const routes = router.getRegisteredRoutes();

      expect(routes.length).toBe(3);
      expect(routes[0]).toMatchObject({ method: "GET", path: "/users" });
      expect(routes[1]).toMatchObject({ method: "POST", path: "/users" });
      expect(routes[2]).toMatchObject({ method: "GET", path: "/users/:id" });
    });

    it("should include sub-router routes with prefix", () => {
      const subRouter = new Router();
      subRouter.get("/items", () => {});

      router.get("/", () => {});
      router.use("/api", subRouter);

      const routes = router.getRegisteredRoutes();

      expect(routes.find((r) => r.fullPath === "/")).toBeDefined();
      expect(routes.find((r) => r.fullPath === "/api/items")).toBeDefined();
    });

    it("should include WebSocket routes", () => {
      router.get("/", () => {});
      router.ws("/chat", { open: () => {} });

      const routes = router.getRegisteredRoutes();

      expect(routes.find((r) => r.method === "WS")).toBeDefined();
    });
  });


  describe("Middleware Execution Order", () => {
    it("should run middleware and routes in registration order", async () => {
      const tracker = createOrderTracker();

      router.use((_req: any, _res: any, next: any) => { tracker.track("m1"); next(); });
      router.use((_req: any, _res: any, next: any) => { tracker.track("m2"); next(); });
      router.get("/", (_req: any, res: any) => { tracker.track("handler"); res.send("ok"); });

      await get("/");
      expect(tracker.order).toEqual(["m1", "m2", "handler"]);
    });
  });
});

describe("Router – handleError()", () => {
  it("custom error handler receives error and can send response", async () => {
    const router = new Router();
    router.get("/test", (_req, _res, next) => next(new Error("boom")));
    router.use((err: unknown, _req: any, res: any, _next: any) => {
      res.status(500).json({ caught: (err as Error).message });
    });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ caught: "boom" });
  });

  it("error handler that also calls next(err) propagates to next handler", async () => {
    const router = new Router();
    router.get("/test", (_req, _res, next) => next(new Error("original")));
    router.use((err: unknown, _req: any, _res: any, next: any) => { next(err); });
    router.use((err: unknown, _req: any, res: any, _next: any) => {
      res.status(503).json({ final: true });
    });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(503);
  });

  it("HttpError with body is serialized as JSON", async () => {
    const router = new Router();
    const { HttpError } = await import("../../../src/core/errors");
    router.get("/test", (_req, _res, next) => {
      next(new HttpError(422, "Validation failed", { body: { field: "name", msg: "required" } }));
    });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(422);
    const body = await response.json() as { field: string };
    expect(body.field).toBe("name");
  });

  it("HttpError with no body sends message as text", async () => {
    const router = new Router();
    const { HttpError } = await import("../../../src/core/errors");
    router.get("/test", (_req, _res, next) => {
      next(new HttpError(404));
    });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(404);
  });

  it("error with .status < 500 exposes message (expose=true)", async () => {
    const router = new Router();
    router.get("/test", (_req, _res, next) => {
      const err: any = new Error("Bad input");
      err.status = 400;
      next(err);
    });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toBe("Bad input");
  });

  it("error with .statusCode is used for status code", async () => {
    const router = new Router();
    router.get("/test", (_req, _res, next) => {
      const err: any = new Error("Conflict");
      err.statusCode = 409;
      next(err);
    });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(409);
  });
});

describe("Router – runPipeline() next('route') and next('router') signals", () => {
  it("next('route') skips remaining handlers in current route match", async () => {
    const router = new Router();
    const log: string[] = [];
    router.get("/test",
      (_req, _res, next) => { log.push("first"); next("route"); },
      (_req, _res, _next) => { log.push("second"); }
    );
    router.get("/test", (_req, res) => { log.push("fallback"); res.json({ log }); });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(200);
    expect(log).toContain("first");
    expect(log).not.toContain("second");
    expect(log).toContain("fallback");
  });

  it("next('router') skips remaining route matches", async () => {
    const router = new Router();
    router.get("/test",
      (_req, _res, next) => { next("router"); }
    );
    router.get("/test", (_req, res) => { res.json({ shouldNotHit: true }); });

    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(404);
  });
});

describe("Router – prefixMiddlewares execution", () => {
  it("prefix middleware rewrites req.path for matching sub-paths", async () => {
    const router = new Router();
    let capturedPath = "";
    router.use("/api", (req, _res, next) => {
      capturedPath = req.path;
      next();
    });
    router.get("/api/users", (_req, res) => res.json({ ok: true }));

    await router.handle(new Request("http://localhost/api/users"));
    expect(capturedPath).toBe("/users");
  });

  it("prefix middleware does not run for non-matching paths", async () => {
    const router = new Router();
    let called = false;
    router.use("/api", (_req, _res, next) => { called = true; next(); });
    router.get("/other", (_req, res) => res.json({ ok: true }));

    await router.handle(new Request("http://localhost/other"));
    expect(called).toBe(false);
  });
});

describe("Router – route() method", () => {
  it("route() returns a Route instance supporting chained HTTP methods", async () => {
    const router = new Router();
    router.route("/tasks")
      .get((_req, res) => res.json({ method: "GET" }))
      .post((_req, res) => res.json({ method: "POST" }));

    const getRes = await router.handle(new Request("http://localhost/tasks"));
    expect(await getRes.json()).toEqual({ method: "GET" });

    const postRes = await router.handle(new Request("http://localhost/tasks", { method: "POST" }));
    expect(await postRes.json()).toEqual({ method: "POST" });
  });
});

describe("Router – setAppContext()", () => {
  it("setAppContext is called twice and overwrites previous context", () => {
    const router = new Router();
    const ctx1 = { setApp: () => {} };
    const ctx2 = { setApp: () => {} };
    router.setAppContext(ctx1);
    router.setAppContext(ctx2);
    expect((router as unknown as { _appContext: unknown })._appContext).toBe(ctx2);
  });
});

describe("Router – param() execution", () => {
  it("param handler is executed when matching param exists in route", async () => {
    const router = new Router();
    const seen: string[] = [];
    router.param("id", (_req, _res, next, value) => { seen.push(value); next(); });
    router.get("/users/:id", (_req, res) => res.json({ ok: true }));

    await router.handle(new Request("http://localhost/users/99"));
    expect(seen).toEqual(["99"]);
  });

  it("param handler is not executed for routes without the param", async () => {
    const router = new Router();
    let paramCalled = false;
    router.param("id", (_req, _res, next, _value) => { paramCalled = true; next(); });
    router.get("/static", (_req, res) => res.json({ ok: true }));

    await router.handle(new Request("http://localhost/static"));
    expect(paramCalled).toBe(false);
  });
});

describe("use() with array paths", () => {
  it("registers middleware for all paths in array", async () => {
    const router = new Router();
    const log: string[] = [];
    router.use(["/api", "/v2"], (req, res, next) => {
      log.push(req.path);
      res.json({ ok: true });
    });
    await router.handle(new Request("http://localhost/api"));
    await router.handle(new Request("http://localhost/v2"));
    expect(log).toEqual(["/", "/"]);
  });

  it("single string still works (no regression)", async () => {
    const router = new Router();
    router.use("/api", (req, res) => res.json({ ok: true }));
    const response = await router.handle(new Request("http://localhost/api"));
    expect(response.status).toBe(200);
  });

  it("array with sub-router mount", async () => {
    const router = new Router();
    const sub = new Router();
    sub.get("/test", (req, res) => res.json({ hit: true }));
    router.use(["/v1", "/v2"], sub);

    const r1 = await router.handle(new Request("http://localhost/v1/test"));
    const r2 = await router.handle(new Request("http://localhost/v2/test"));
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  it("empty array is no-op", async () => {
    const router = new Router();
    router.use([], (req, res) => res.json({ ok: true }));
    const response = await router.handle(new Request("http://localhost/test"));
    expect(response.status).toBe(404);
  });

  it("array paths with multiple handlers", async () => {
    const router = new Router();
    const log: string[] = [];
    router.use(
      ["/a", "/b"],
      (req, res, next) => { log.push("mw"); next(); },
      (req, res) => res.json({ ok: true })
    );
    await router.handle(new Request("http://localhost/a"));
    await router.handle(new Request("http://localhost/b"));
    expect(log).toEqual(["mw", "mw"]);
  });

  it("array paths with route parameters", async () => {
    const router = new Router();
    const sub = new Router({ mergeParams: true });
    sub.get("/info", (req, res) => res.json({ id: req.params.id }));
    router.use(["/users/:id", "/accounts/:id"], sub);

    const r1 = await router.handle(new Request("http://localhost/users/42/info"));
    const body1 = await r1.json();
    expect(body1.id).toBe("42");

    const r2 = await router.handle(new Request("http://localhost/accounts/99/info"));
    const body2 = await r2.json();
    expect(body2.id).toBe("99");
  });
});

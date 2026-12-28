import { afterEach, describe, expect, it } from "bun:test";
import { bunway, errorHandler, Router, validate } from "../../../src";

const quiet = { info() {}, warn() {}, error() {} };
type App = ReturnType<typeof bunway>;
const make = (env = "production"): App => { const app = bunway(); app.set("logger", quiet); app.set("env", env); return app; };
const get = async (app: App, path: string, init?: RequestInit) => {
  const res = await app.handle(new Request("http://localhost" + path, init));
  return [res.status, await res.text()] as [number, string];
};
const secret = (_q: any, s: any) => { s.send("SECRET"); };
const deny = (_q: any, s: any) => { s.status(401).send("denied"); };

const servers: Array<{ stop(force?: boolean): unknown }> = [];
afterEach(() => { for (const server of servers.splice(0)) server.stop(true); });

describe("guards", () => {
  const upgrades = async (guard: any, own: any[] = []) => {
    const app = make();
    app.use("/ws", guard);
    app.ws("/ws", ...own, { open(ws: any) { ws.send("in"); } });
    const server = app.listen({ port: 0 });
    servers.push(server);
    return new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://localhost:${server.port}/ws`);
      ws.onopen = () => { resolve(true); ws.close(); };
      ws.onerror = ws.onclose = () => resolve(false);
    });
  };

  it("a streamed rejection stops a WebSocket upgrade", async () => {
    expect(await upgrades((_q: any, r: any) => { r.status(401); r.flushHeaders(); setTimeout(() => r.end("no"), 10); })).toBe(false);
    expect(await upgrades((_q: any, r: any) => { r.status(401); r.write("no"); r.end(); })).toBe(false);
    expect(await upgrades((_q: any, _r: any, n: any) => n())).toBe(true);
    expect(await upgrades((_q: any, _r: any, n: any) => n(), [(_q: any, _r: any, n: any) => n("route")])).toBe(false);
  });

  it('next("route") in middleware does not skip the middleware after it', async () => {
    const skip = (_q: any, _r: any, n: any) => n("route");
    const apart = make(); apart.use(skip); apart.use(deny); apart.get("/s", secret);
    const list = make(); list.use(skip, deny); list.get("/s", secret);
    const path = make(); path.use("/s", skip, deny); path.get("/s", secret);
    for (const app of [apart, list, path]) expect(await get(app, "/s")).toEqual([401, "denied"]);
  });

  it("a param() check that skips the route also guards later routes", async () => {
    const app = make();
    const seen: string[] = [];
    app.param("id", (q, _r, n, v) => { seen.push(v); if (v !== "1") return n("route"); q.params.id = "one"; n(); });
    app.get("/u/:id", (_q, _s, n) => n());
    app.get("/u/:id", (q, s) => { s.send("second " + q.params.id); });
    app.get("/:kind/:id", secret);
    expect(await get(app, "/u/1")).toEqual([200, "second one"]);
    expect((await get(app, "/u/2"))[0]).toBe(404);
    expect(seen).toEqual(["1", "2"]);
  });

  it("guards cover the same paths as routes", async () => {
    const star = make(); star.use("/admin*", deny); star.get("/admin-panel", secret); star.get("/admin/x", secret); star.get("/adm", secret);
    expect((await get(star, "/admin-panel"))[0]).toBe(401);
    expect((await get(star, "/admin/x"))[0]).toBe(401);
    expect((await get(star, "/adm"))[0]).toBe(200);
    const slash = make(); slash.all("/adm/:x/", deny); slash.get("/adm/:x", secret);
    expect((await get(slash, "/adm/1"))[0]).toBe(401);
    expect((await get(slash, "/adm/1/"))[0]).toBe(401);
    const strict = bunway({ strict: true } as any); strict.set("strict routing", true); strict.get("/adm/:x/", secret);
    expect((await get(strict, "/adm/1"))[0]).toBe(404);
    expect((await get(strict, "/adm/1/"))[0]).toBe(200);
  });
});

describe("files that are missing", () => {
  const calls: Record<string, (r: any) => any> = {
    sendFile: (r) => r.sendFile("nope.html", { root: import.meta.dir }),
    traversal: (r) => r.sendFile("../../../etc/passwd", { root: import.meta.dir }),
    download: (r) => r.download("/nope.pdf"),
    render: (r) => r.render("nope"),
  };
  const status: Record<string, number> = { sendFile: 404, traversal: 403, download: 404, render: 500 };
  for (const [name, call] of Object.entries(calls)) {
    it(`${name}: reaches the error handler, whether or not the promise is used`, async () => {
      for (const handler of [(_q: any, r: any) => { call(r); }, (_q: any, r: any) => call(r), async (_q: any, r: any) => { await call(r); }]) {
        const app = make();
        app.get("/", handler);
        const [code, body] = await get(app, "/");
        expect(code).toBe(status[name]!);
        expect(body).not.toContain(import.meta.dir);
        app.use((e: any, _q: any, r: any, _n: any) => { r.status(499).send("mine"); });
        expect(await get(app, "/")).toEqual([499, "mine"]);
      }
    });
  }

  it("can still be caught by the caller", async () => {
    const app = make();
    app.get("/a", async (_q, r) => { try { await calls.sendFile!(r); } catch { r.send("caught"); } });
    app.get("/b", (_q, r) => { calls.sendFile!(r).catch(() => r.send("caught")); });
    expect(await get(app, "/a")).toEqual([200, "caught"]);
    expect(await get(app, "/b")).toEqual([200, "caught"]);
  });
});

describe("errors", () => {
  it("a late error in middleware leaves the response alone", async () => {
    const app = make();
    app.use(async (_q, _r, n) => { n(); await Bun.sleep(2); throw new Error("audit"); });
    app.get("/slow", async (_q, r) => { await Bun.sleep(15); r.json({ data: 1 }); });
    app.get("/stream", async (_q, r) => { r.write("a"); await Bun.sleep(15); r.end("b"); });
    expect(await get(app, "/slow")).toEqual([200, '{"data":1}']);
    expect(await get(app, "/stream")).toEqual([200, "ab"]);
  });

  it("a handler that fails in its own stream breaks it off", async () => {
    const app = make();
    app.get("/", async (_q, r) => { r.write("a"); await Bun.sleep(2); throw new Error("x"); });
    expect(get(app, "/")).rejects.toThrow();
  });

  it("invalid headers and statuses reach the error handler", async () => {
    const bad: Array<(r: any) => void> = [
      (r) => r.set("X-N", "a\nb").send("x"), (r) => r.set("bad name", "x").send("x"), (r) => r.append("X-N", "a\r\nb").send("x"),
      (r) => r.type("a/b\n").send("x"), (r) => r.status(1000).send("x"), (r) => r.sendStatus(100), (r) => r.status(NaN).end(),
    ];
    for (const fn of bad) {
      const app = make("development");
      app.get("/", (_q, r) => { fn(r); });
      app.use((_e: any, _q: any, r: any, _n: any) => { r.status(499).send("mine"); });
      expect(await get(app, "/")).toEqual([499, "mine"]);
    }
  });

  it("never rejects, even if the response cannot be built", async () => {
    const app = make("development");
    app.get("/", (_q, r) => { (r as any).toResponse = () => { throw new Error("x"); }; r.send("x"); });
    expect(await get(app, "/")).toEqual([500, '{"error":"Internal Server Error"}']);
  });

  it("encodes redirects", async () => {
    const app = make();
    app.get("/", (q, r) => { r.redirect(q.query.to as string); });
    const location = async (to: string) => (await app.handle(new Request("http://localhost/?to=" + encodeURIComponent(to)))).headers.get("location");
    expect(await location("/caf\u2603 a?x=1&y=%20#z")).toBe("/caf%E2%98%83%20a?x=1&y=%20#z");
    expect(await location("/a\r\nSet-Cookie: x")).toBe("/a%0D%0ASet-Cookie:%20x");
    expect(await location("http://[::1]:3000/")).toBe("http://[::1]:3000/");
  });

  it("hides messages of errors that carry no status of their own", async () => {
    const throws = (_q: any, r: any) => { r.status(404); throw new Error("postgres://u:pw@db"); };
    const plain = make(); plain.get("/", throws);
    expect(await get(plain, "/")).toEqual([404, '{"error":"Not Found"}']);
    const handled = make(); handled.get("/", throws); handled.use(errorHandler({ development: false }));
    expect((await get(handled, "/"))[1]).not.toContain("pw");
  });

  it("the first response wins for the shorthand methods too", async () => {
    for (const name of ["badRequest", "unauthorized", "forbidden", "notFound"]) {
      const app = make();
      app.get("/", (_q, r: any) => { r.json({ ok: 1 }); r[name](); });
      expect(await get(app, "/")).toEqual([200, '{"ok":1}']);
    }
  });

  it("an async onError that rejects reaches the error handler", async () => {
    const app = make();
    app.get("/", validate({ query: { a: { required: true } } }, { onError: (async () => { throw new Error("x"); }) as any }), secret);
    expect((await get(app, "/"))[0]).toBe(500);
  });

  it("goes on after an error handler that calls next()", async () => {
    const app = make();
    const router = new Router();
    router.get("/in", () => { throw new Error("x"); });
    app.use(router);
    app.get("/", () => { throw new Error("x"); });
    app.get("/", (_q, r) => { r.send("too early"); });
    app.use((_e: any, _q: any, _r: any, n: any) => n());
    app.use((_q, r) => { r.send("continued"); });
    expect(await get(app, "/")).toEqual([200, "continued"]);
    expect(await get(app, "/in")).toEqual([200, "continued"]);
  });

  it("does not use an earlier error handler to skip a guard", async () => {
    const app = make();
    app.use((_e: any, _q: any, _r: any, n: any) => n());
    app.use(() => { throw new Error("x"); });
    app.use(deny);
    app.get("/", secret);
    expect((await get(app, "/"))[0]).toBe(500);
  });
});

import { afterEach, describe, expect, it } from "bun:test";
import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bunway, json, Router } from "../../../src";

const servers: any[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.stop?.(true); });
const make = (express = false) => { const app: any = bunway(); app.set("env", "test"); if (express) app.enable("express mode"); return app; };
const get = (app: any, path: string, init?: RequestInit) => app.handle(new Request("http://a.b.example.com" + path, init)) as Promise<Response>;

describe("members of Express", () => {
  it("bunway.Router, Route, application, request and response", async () => {
    const factory = bunway as any;
    const router = factory.Router();
    router.get("/", (_req: any, res: any) => res.shout("hi"));
    factory.response.shout = function (text: string) { return this.send(text.toUpperCase()); };
    factory.application.hello = () => "hello";
    try {
      const app = make();
      app.use(router);
      expect(await (await get(app, "/")).text()).toBe("HI");
      expect(app.hello()).toBe("hello");
      expect(typeof factory.Route).toBe("function");
      expect(factory.request.get).toBeFunction();
    } finally {
      delete factory.response.shout;
      delete factory.application.hello;
    }
  });

  it("app.request and app.response extend one app, and the apps mounted on it", async () => {
    const [app, inner, other] = [make(), make(), make()];
    app.response.hi = function () { this.send("hi " + this.req.who()); };
    app.request.who = () => "parent";
    inner.request.who = () => "child";
    app.use("/inner", inner);
    inner.get("/", (_req: any, res: any) => res.hi());
    app.get("/", (_req: any, res: any) => res.hi());
    other.get("/", (req: any, res: any) => res.send([typeof res.hi, typeof req.who].join()));
    expect(await (await get(app, "/")).text()).toBe("hi parent");
    expect(await (await get(app, "/inner")).text()).toBe("hi child");
    expect(await (await get(other, "/")).text()).toBe("undefined,undefined");
  });

  it("app.on(\"mount\") and settings taken over from the parent", async () => {
    const [app, inner] = [make(), make()];
    app.set("title", "Site").set("trust proxy", true);
    let parent: unknown;
    inner.on("mount", (on: unknown) => { parent = on; });
    inner.get("/", (req: any, res: any) => res.json([inner.get("title"), req.ip]));
    app.use("/inner", inner);
    expect(parent).toBe(app);
    expect(await (await get(app, "/inner", { headers: { "x-forwarded-for": "9.9.9.9" } })).json()).toEqual(["Site", "9.9.9.9"]);
    inner.set("title", "Own");
    expect([inner.get("title"), app.get("title")]).toEqual(["Own", "Site"]);
  });

  it("app.render()", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bunway-"));
    writeFileSync(join(dir, "mail.txt"), "");
    try {
      const app = make().set("views", [join(dir, "none"), dir]).set("view engine", "txt");
      app.locals.from = "Ada";
      app.engine("txt", (_path: string, options: any, done: any) => done(null, `${options.from}: ${options.text} ${options.settings["view engine"]}`));
      expect(await app.render("mail", { text: "hi" })).toBe("Ada: hi txt");
      expect(await new Promise((resolve) => app.render("mail", { text: "cb" }, (_err: any, html: string) => resolve(html)))).toBe("Ada: cb txt");
      expect(await new Promise((resolve) => app.render("none", (err: Error) => resolve(err.message)))).toContain("not found");
    } finally { rmSync(dir, { recursive: true }); }
  });

  it("every HTTP method of Node, on apps, routers and routes", async () => {
    const app = make();
    const router: any = new Router();
    app.propfind("/a", (_req: any, res: any) => res.send("propfind"));
    router["m-search"]("/b", (_req: any, res: any) => res.send("m-search"));
    router.route("/c").purge((_req: any, res: any) => res.send("purge"));
    app.use(router);
    app.all("/d", (req: any, res: any) => res.send(req.method));
    app.bind("/e", (_req: any, res: any) => res.send("bind"));
    const text = async (method: string, path: string) => (await get(app, path, { method })).text();
    expect(await text("PROPFIND", "/a")).toBe("propfind");
    expect(await text("M-SEARCH", "/b")).toBe("m-search");
    expect(await text("PURGE", "/c")).toBe("purge");
    expect(await text("LOCK", "/d")).toBe("LOCK");
    expect(await text("BIND", "/e")).toBe("bind");
    expect(app.bind(null)).toBeFunction();
    expect((await get(app, "/a", { method: "OPTIONS" })).headers.get("allow")).toBe("PROPFIND");
    for (const method of http.METHODS) expect(app[method.toLowerCase()]).toBeFunction();
  });

  it("subdomain offset, etag functions and compiled settings", async () => {
    const app = make().set("subdomain offset", 1).set("etag", (body: string | Buffer) => `"${body.length}"`);
    app.get("/", (req: any, res: any) => res.send(req.subdomains.join()));
    app.get("/buffer", (_req: any, res: any) => res.send(Buffer.from("abc")));
    const response = await get(app, "/");
    expect(await response.text()).toBe("example,b,a");
    expect(response.headers.get("etag")).toBe('"11"');
    expect((await get(app, "/buffer")).headers.get("etag")).toBe('"3"');
    app.set("etag", "strong");
    expect((await get(app, "/")).headers.get("etag")).toStartWith('"');
    app.set("etag", "weak");
    expect((await get(app, "/")).headers.get("etag")).toStartWith("W/");
    app.set("etag", false);
    expect((await get(app, "/")).headers.get("etag")).toBeNull();
    expect(() => app.set("etag", "wrong")).toThrow(TypeError);

    app.set("trust proxy", "loopback");
    expect([app.get("trust proxy fn")("127.0.0.1", 0), app.get("trust proxy fn")("9.9.9.9", 0)]).toEqual([true, false]);
    app.set("query parser", "extended");
    expect(app.get("query parser fn")("a[b]=1")).toEqual({ a: { b: "1" } });
    app.disable("query parser");
    app.get("/q", (req: any, res: any) => res.json(req.query));
    expect(await (await get(app, "/q?a=1")).json()).toEqual({});
  });
});

describe("express mode", () => {
  it("answers a wrong method with 404", async () => {
    for (const express of [false, true]) {
      const app = make(express);
      app.get("/", (_req: any, res: any) => res.send(""));
      expect((await get(app, "/", { method: "POST" })).status).toBe(express ? 404 : 405);
      expect((await get(app, "/", { method: "OPTIONS" })).status).toBe(200);
    }
  });

  it("answers errors with a page", async () => {
    const app = make(true).set("env", "production").set("logger", { error() {}, warn() {}, info() {} });
    app.get("/", () => { throw new Error("secret <b>"); });
    app.get("/teapot", () => { throw Object.assign(new Error("no"), { status: 418, headers: { "x-a": "1" } }); });
    const response = await get(app, "/");
    expect([response.status, response.headers.get("content-type"), response.headers.get("content-security-policy"), response.headers.get("x-content-type-options")])
      .toEqual([500, "text/html; charset=utf-8", "default-src 'none'", "nosniff"]);
    expect(await response.text()).toContain("<pre>Internal Server Error</pre>");
    const teapot = await get(app, "/teapot");
    expect([teapot.status, teapot.headers.get("x-a")]).toEqual([418, "1"]);
    expect(await (await get(app, "/no/<script>?a=1")).text()).toContain("<pre>Cannot GET /no/%3Cscript%3E</pre>");
    app.set("env", "development");
    expect(await (await get(app, "/")).text()).toContain("secret &lt;b&gt;<br>");
  });

  it("sends X-Powered-By unless it is turned off or removed", async () => {
    const app = make(true);
    app.get("/", (_req: any, res: any) => res.send(""));
    app.get("/removed", (_req: any, res: any) => { res.removeHeader("X-Powered-By"); res.send(""); });
    expect((await get(app, "/")).headers.get("x-powered-by")).toBe("bunWay");
    expect((await get(app, "/removed")).headers.get("x-powered-by")).toBeNull();
    app.disable("x-powered-by");
    expect((await get(app, "/")).headers.get("x-powered-by")).toBeNull();
    const plain = make();
    plain.get("/", (_req: any, res: any) => res.send(""));
    expect((await get(plain, "/")).headers.get("x-powered-by")).toBeNull();
  });

  it("limits bodies to 100 KB unless a limit is given", async () => {
    const app = make(true);
    app.post("/", json(), (_req: any, res: any) => res.send("ok"));
    app.post("/more", json({ limit: "1mb" }), (_req: any, res: any) => res.send("ok"));
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(["x".repeat(200_000)]) };
    expect((await get(app, "/", init)).status).toBe(413);
    expect((await get(app, "/more", init)).status).toBe(200);
  });

  it("reports a port in use to the callback and to \"error\"", async () => {
    const taken = Bun.serve({ port: 0, fetch: () => new Response() });
    servers.push(taken);
    const viaCallback = new Promise<any>((resolve) => make(true).listen(taken.port, resolve));
    expect((await viaCallback).code).toBe("EADDRINUSE");
    const server = make(true).listen(taken.port);
    expect((await new Promise<any>((resolve) => server.on("error", resolve))).code).toBe("EADDRINUSE");
    expect(server.address()).toBeNull();
    expect(() => make().listen(taken.port)).toThrow();
  });

  it("runs the listen callback once listen() has returned", async () => {
    await new Promise<void>((resolve) => {
      const server = make(true).listen(0, (error: unknown) => {
        expect(error).toBeUndefined();
        expect(server.address().port).toBeGreaterThan(0);
        servers.push(server);
        resolve();
      });
    });
  });
});

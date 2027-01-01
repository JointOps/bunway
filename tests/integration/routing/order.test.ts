import { describe, expect, it } from "bun:test";
import { Router } from "../../../src";
import { serve } from "../../utils/serve";

const say = (text: string) => (_q: any, s: any) => s.send(text);
const get = async (url: string, init?: RequestInit) => {
  const res = await fetch(url, init);
  return [res.status, await res.text()] as const;
};

describe("routes, routers and middleware run in the order written", () => {
  it("uses the first matching route, whatever its kind", async () => {
    const { url } = serve((app) => {
      app.get("/a/:id", say("param"));
      app.get("/a/me", say("fixed"));
      app.get("/b/me", say("fixed"));
      app.get("/b/:id", say("param"));
      app.get(/^\/c/, say("regex"));
      app.get("/c/x", say("fixed"));
      app.get("/d/*", say("rest"));
      app.get("/d", say("fixed"));
    });
    expect(await get(url + "/a/me")).toEqual([200, "param"]);
    expect(await get(url + "/b/me")).toEqual([200, "fixed"]);
    expect(await get(url + "/c/x")).toEqual([200, "regex"]);
    expect(await get(url + "/d")).toEqual([200, "fixed"]);
    expect(await get(url + "/d/")).toEqual([200, "rest"]);
  });

  it("does not run middleware registered after the route that answered", async () => {
    const seen: string[] = [];
    const { url } = serve((app) => {
      app.use((_q: any, _s: any, n: any) => { seen.push("before"); n(); });
      app.get("/", say("ok"));
      app.use((_q: any, _s: any, n: any) => { seen.push("after"); n(); });
    });
    await get(url);
    expect(seen).toEqual(["before"]);
    expect((await get(url + "/none"))[0]).toBe(404);
    expect(seen).toEqual(["before", "before", "after"]);
  });

  it("falls through routers that have no answer, running each middleware once", async () => {
    let count = 0;
    const { url } = serve((app) => {
      const first = new Router();
      first.get("/a", say("first"));
      const second = new Router();
      second.get("/a", say("second"));
      second.get("/b", say("second"));
      app.use((_q: any, _s: any, n: any) => { count++; n(); });
      app.use("/r", first);
      app.use("/r", second);
      app.get("/r/c", say("own"));
    });
    expect(await get(url + "/r/a")).toEqual([200, "first"]);
    expect(await get(url + "/r/b")).toEqual([200, "second"]);
    expect(await get(url + "/r/c")).toEqual([200, "own"]);
    expect(count).toBe(3);
  });

  it("restores the request after a router that did not answer", async () => {
    const { url } = serve((app) => {
      const router = new Router();
      router.use((_q: any, _s: any, n: any) => n());
      app.use("/r/:x", router);
      app.get("/r/:y", (q: any, s: any) => s.json([q.url, q.path, q.baseUrl, q.params]));
    });
    expect(JSON.parse((await get(url + "/r/1?q=2"))[1])).toEqual(["/r/1?q=2", "/r/1", "", { y: "1" }]);
  });

  it("continues with the next route after next() and next('route')", async () => {
    const { url } = serve((app) => {
      app.get("/x", (_q: any, _s: any, n: any) => n());
      app.get("/x", (_q: any, _s: any, n: any) => n("route"), say("skipped"));
      app.get("/x", (_q: any, _s: any, n: any) => n(null), say("ok"));
      const router = new Router();
      router.use((_q: any, _s: any, n: any) => n("router"));
      router.get("/y", say("skipped"));
      app.use(router);
      app.get("/y", say("ok"));
    });
    expect(await get(url + "/x")).toEqual([200, "ok"]);
    expect(await get(url + "/y")).toEqual([200, "ok"]);
  });

  it("runs param() callbacks once per value", async () => {
    const seen: string[] = [];
    const { url } = serve((app) => {
      app.param("id", (_q: any, _s: any, n: any, value: string) => { seen.push(value); n(); });
      app.get("/:id", (_q: any, _s: any, n: any) => n());
      app.get("/:id", say("ok"));
    });
    await get(url + "/a%20b");
    expect(seen).toEqual(["a b"]);
  });
});

describe("the ways to register handlers", () => {
  it("accepts nested arrays, several handlers, routers and path lists", async () => {
    const log: string[] = [];
    const mw = (name: string) => (_q: any, _s: any, n: any) => { log.push(name); n(); };
    const { url } = serve((app) => {
      const router = new Router();
      router.get("/in", say("router"));
      app.use(mw("a"), [mw("b"), [mw("c")]]);
      app.use("/r", mw("d"), router);
      app.get(["/one", /^\/two$/], [mw("e"), say("list")]);
      app.route("/three").get([mw("f"), say("route")]);
    });
    expect(await get(url + "/one")).toEqual([200, "list"]);
    expect(await get(url + "/two")).toEqual([200, "list"]);
    expect(await get(url + "/three")).toEqual([200, "route"]);
    log.length = 0;
    expect(await get(url + "/r/in")).toEqual([200, "router"]);
    expect(log).toEqual(["a", "b", "c", "d"]);
  });

  it("sets baseUrl to the part of the URL that matched", async () => {
    const { url } = serve((app) => {
      app.use("/api", (q: any, _s: any, n: any) => (q.path === "/plain" ? _s.json(q.baseUrl) : n()));
      const router = new Router();
      router.get("/x", (q: any, s: any) => s.json([q.baseUrl, q.url]));
      app.use("/api/:v", router);
    });
    expect(await get(url + "/api/plain")).toEqual([200, '"/api"']);
    expect(await get(url + "/api/2/x")).toEqual([200, '["/api/2","/x"]']);
  });

  it("supports error handlers on a path and on a route", async () => {
    const fail = () => { throw new Error("x"); };
    const { url } = serve((app) => {
      app.get("/api/a", fail);
      app.get("/other", fail);
      app.get("/own", fail, (_e: any, _q: any, s: any, _n: any) => s.send("route"));
      app.use("/api", (_e: any, _q: any, s: any, _n: any) => s.send("api"));
      app.use((_e: any, _q: any, s: any, _n: any) => s.send("all"));
    });
    expect((await get(url + "/api/a"))[1]).toBe("api");
    expect((await get(url + "/other"))[1]).toBe("all");
    expect((await get(url + "/own"))[1]).toBe("route");
  });

  it("rejects things that are not handlers at startup", () => {
    const router = new Router();
    expect(() => router.get("/", undefined as any)).toThrow("requires handler functions but got undefined");
    expect(() => router.use("/x", {} as any)).toThrow("requires handler functions but got object");
  });
});

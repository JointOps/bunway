import { describe, expect, it } from "bun:test";
import { bunway, session, sse, timeout } from "../../../src";
import { serve } from "../../utils/serve";

const later = (fn: () => void, ms = 20) => void setTimeout(fn, ms);

describe("a request finishes when the response is sent", () => {
  it("waits for a response sent from a callback", async () => {
    const { url } = serve((app) => {
      app.get("/cb", (_q: any, s: any) => later(() => s.json({ user: "alice" })));
      app.get("/then", (_q: any, s: any) => void Bun.sleep(20).then(() => s.json({ user: "alice" })));
      app.get("/async", async (_q: any, s: any) => later(() => s.json({ user: "alice" })));
      app.get("/status", (_q: any, s: any) => later(() => s.status(201).send("made")));
    });
    for (const path of ["/cb", "/then", "/async"]) {
      const res = await fetch(url + path);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ user: "alice" });
    }
    const made = await fetch(url + "/status");
    expect([made.status, await made.text()]).toEqual([201, "made"]);
  });

  it("waits for error handlers that answer from a callback", async () => {
    const { url } = serve((app) => {
      app.get("/", () => { throw new Error("x"); });
      app.use((_e: any, _q: any, s: any, _n: any) => later(() => s.status(418).send("handled")));
    });
    const res = await fetch(url);
    expect([res.status, await res.text()]).toEqual([418, "handled"]);
  });

  it("delivers chunks written later, as they are written", async () => {
    const { url } = serve((app) => {
      app.get("/", (_q: any, s: any) => {
        s.write("a");
        later(() => s.end("b"), 60);
      });
    });
    const res = await fetch(url);
    const reader = res.body!.getReader();
    const first = performance.now();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("a");
    expect(performance.now() - first).toBeLessThan(50);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("b");
    expect((await reader.read()).done).toBe(true);
  });

  it("keeps SSE streams open for later events", async () => {
    const { url } = serve((app) => {
      app.get("/", sse(), (_q: any, s: any) => {
        s.sendEvent("tick", 1);
        later(() => { s.sendEvent("tick", 2); s.end(); });
      });
    });
    const text = await (await fetch(url)).text();
    expect(text.match(/event: tick/g)?.length).toBe(2);
  });

  it("answers a hung handler through timeout()", async () => {
    const { url } = serve((app) => {
      app.use(timeout(50));
      app.get("/callback", () => {});
      app.get("/promise", () => new Promise(() => {}));
    });
    for (const path of ["/callback", "/promise"]) {
      const res = await fetch(url + path, { signal: AbortSignal.timeout(1000) });
      expect(res.status).toBe(408);
    }
  });

  it("falls through to 404 when the last handler calls next()", async () => {
    const { url } = serve((app) => app.get("/", (_q: any, _s: any, n: any) => later(n)));
    expect((await fetch(url)).status).toBe(404);
  });

  it("saves the session when the response comes from a callback", async () => {
    const { url } = serve((app) => {
      app.use(session({ secret: "s" }));
      app.get("/", (q: any, s: any) => later(() => {
        q.session.n = (q.session.n ?? 0) + 1;
        s.json(q.session.n);
      }));
    });
    const first = await fetch(url);
    const cookie = first.headers.get("set-cookie")!.split(";")[0]!;
    expect(await (await fetch(url, { headers: { cookie } })).json()).toBe(2);
  });
});

describe("a response is sent once", () => {
  it("keeps the first response, including its status and type", async () => {
    const { url } = serve((app) => {
      app.get("/", (_q: any, s: any) => { s.send("a"); s.status(500).json({ b: 1 }); });
      app.get("/redirect", (_q: any, s: any) => { s.send("a"); s.redirect("/x"); });
      app.get("/end", (_q: any, s: any) => { s.end("a"); s.end("b"); s.write("c"); });
    });
    for (const path of ["/", "/redirect", "/end"]) {
      const res = await fetch(url + path, { redirect: "manual" });
      expect([path, res.status, await res.text()]).toEqual([path, 200, "a"]);
    }
    expect((await fetch(url)).headers.get("content-type")).toContain("text/html");
  });

  it("logs an error thrown after the response and stays up", async () => {
    const errors: string[] = [];
    const { url } = serve((app) => {
      app.set("logger", { info() {}, warn() {}, error: (m: string) => errors.push(m) });
      app.get("/async", async (_q: any, s: any) => { s.send("a"); await Bun.sleep(5); throw new Error("late"); });
      app.get("/sync", (_q: any, s: any) => { s.send("a"); throw new Error("sync"); });
    });
    expect(await (await fetch(url + "/async")).text()).toBe("a");
    expect(await (await fetch(url + "/sync")).text()).toBe("a");
    await Bun.sleep(20);
    expect(errors.join()).toContain("late");
    expect(errors.join()).toContain("sync");
  });

  it("warns about a second response outside production", async () => {
    const warnings: string[] = [];
    const app: any = bunway();
    app.set("env", "development");
    app.set("logger", { info() {}, error() {}, warn: (m: string) => warnings.push(m) });
    app.get("/x", (_q: any, s: any) => { s.send("a"); s.send("b"); });
    await app.handle(new Request("http://localhost/x"));
    expect(warnings).toEqual(["Response already sent for GET /x"]);
  });
});

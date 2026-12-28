import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "bun:test";
import { Router, serveStatic } from "../../../src";
import { rawRequest } from "../../utils/raw";
import { serve } from "../../utils/serve";

const params = (q: any, s: any) => s.json(q.params);

describe("route parameters", () => {
  it("decodes values once", async () => {
    const { url } = serve((app) => app.get("/n/:n", params));
    expect(await (await fetch(url + "/n/a%2Fb%20c")).json()).toEqual({ n: "a/b c" });
    expect(await (await fetch(url + "/n/%2541")).json()).toEqual({ n: "%41" });
  });

  it("answers a malformed escape with 400", async () => {
    const { url, port } = serve((app) => app.get("/n/:n", params));
    expect((await fetch(url + "/n/%zz")).status).toBe(400);
    expect(await rawRequest(port, "/n/%E0%A4%A")).toStartWith("HTTP/1.1 400");
  });

  it("supports Express 5 lists, optional groups and several parameters in a segment", async () => {
    const { url } = serve((app) => {
      app.get("/files/*path", params);
      app.get("/u{/:id}", params);
      app.get("/flight/:from-:to", params);
      app.get("/n/:id(\\d+)", params);
      app.get("/old/*", params);
    });
    const json = async (path: string) => (await fetch(url + path)).json();
    expect(await json("/files/a/b%2Fc")).toEqual({ path: ["a", "b/c"] });
    expect(await json("/u")).toEqual({});
    expect(await json("/u/3")).toEqual({ id: "3" });
    expect(await json("/flight/LAX-SFO")).toEqual({ from: "LAX", to: "SFO" });
    expect(await json("/n/42")).toEqual({ id: "42" });
    expect((await fetch(url + "/n/x")).status).toBe(404);
    expect(await json("/old/a/b")).toEqual({ "0": "a/b" });
  });

  it("matches long hostile URLs quickly", async () => {
    const { port } = serve((app) => app.get("/:a-:b-:c-:d/end", params));
    const start = performance.now();
    await rawRequest(port, "/" + "-a".repeat(6000));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("letter case", () => {
  const app = (options?: object) => serve((a) => {
    a.get("/foo", params);
    a.get("/Users/:id", params);
    const router = new Router(options);
    router.get("/In", params);
    a.use("/r", router);
  }, options);

  it("is ignored by default", async () => {
    const { url } = app();
    expect((await fetch(url + "/FOO")).status).toBe(200);
    expect(await (await fetch(url + "/users/AbC")).json()).toEqual({ id: "AbC" });
    expect((await fetch(url + "/R/iN")).status).toBe(200);
  });

  it("counts with caseSensitive or the app setting, even when set late", async () => {
    const late = serve((a) => { a.get("/foo", params); a.use("/G", (_q: any, s: any) => s.send("g")); a.enable("case sensitive routing"); });
    for (const { url } of [app({ caseSensitive: true }), late]) {
      expect((await fetch(url + "/foo")).status).toBe(200);
      expect((await fetch(url + "/FOO")).status).toBe(404);
      expect((await fetch(url + "/g")).status).toBe(404);
    }
  });
});

describe("a guard covers every spelling of its path", () => {
  const root = mkdtempSync(join(tmpdir(), "bunway-urls-"));
  mkdirSync(join(root, "admin"));
  writeFileSync(join(root, "admin", "x"), "secret");
  const deny = (_q: any, s: any) => s.status(401).send("no");
  const secret = (_q: any, s: any) => s.send("secret");

  const targets: Record<string, (app: any) => void> = {
    route: (app) => app.get("/admin/x", secret),
    "parameter route": (app) => app.get("/:area/x", secret),
    router: (app) => { const r = new Router(); r.get("/x", secret); app.use("/admin", r); },
    static: (app) => app.use(serveStatic(root)),
  };

  for (const [name, setup] of Object.entries(targets)) {
    it(name, async () => {
      const { port } = serve((app) => { app.use("/admin", deny); setup(app); });
      for (const path of ["/admin/x", "/ADMIN/x", "/%41dmin/x", "/%61dmin/x", "//admin/x", "/a/../admin/x", "/admin/x/"]) {
        const answer = await rawRequest(port, path);
        expect([path, answer.includes("secret")]).toEqual([path, false]);
        expect([path, answer.slice(9, 12)]).toEqual([path, "401"]);
      }
    });
  }

  it("WebSocket", async () => {
    const { port } = serve((app) => {
      app.use("/admin", deny);
      app.ws("/:area/x", { message() {} });
    });
    const headers = "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n";
    for (const path of ["/admin/x", "/ADMIN/x", "/%41dmin/x"]) {
      expect([path, (await rawRequest(port, path, headers)).slice(9, 12)]).toEqual([path, "401"]);
    }
  });
});

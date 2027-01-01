import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "bun:test";
import { cors, Router, serveStatic } from "../../../src";
import { rawRequest } from "../../utils/raw";
import { serve } from "../../utils/serve";

const ok = (_q: any, s: any) => s.json({ ok: 1 });

describe("automatic answers", () => {
  it("answers OPTIONS with the allowed methods, routers included", async () => {
    const { url } = serve((app) => {
      app.get("/", ok);
      app.post("/", ok);
      const router = new Router();
      router.put("/x", ok);
      app.use("/r", router);
      app.options("/own", (_q: any, s: any) => s.status(204).end());
    });
    const res = await fetch(url, { method: "OPTIONS" });
    expect([res.status, res.headers.get("allow"), await res.text()]).toEqual([200, "GET, HEAD, POST", "GET, HEAD, POST"]);
    expect((await fetch(url + "/r/x", { method: "OPTIONS" })).headers.get("allow")).toBe("PUT");
    expect((await fetch(url + "/own", { method: "OPTIONS" })).status).toBe(204);
    expect((await fetch(url + "/none", { method: "OPTIONS" })).status).toBe(404);
  });

  it("leaves CORS preflights to cors()", async () => {
    const { url } = serve((app) => { app.use(cors({ origin: "https://a.test" })); app.get("/", ok); });
    const res = await fetch(url, { method: "OPTIONS", headers: { origin: "https://a.test", "access-control-request-method": "GET" } });
    expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([204, "https://a.test"]);
  });

  it("keeps CORS headers on 404 and error answers", async () => {
    const { url } = serve((app) => {
      app.use(cors({ origin: "https://a.test" }));
      app.get("/fail", () => { throw new Error("x"); });
    });
    for (const path of ["/none", "/fail"]) {
      const res = await fetch(url + path, { headers: { origin: "https://a.test" } });
      expect([path, res.headers.get("access-control-allow-origin")]).toEqual([path, "https://a.test"]);
    }
  });

  it("answers 304 when the client's copy is current", async () => {
    const { url } = serve((app) => {
      app.get("/", ok);
      app.post("/", ok);
    });
    const first = await fetch(url);
    expect(first.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const etag = first.headers.get("etag")!;
    const second = await fetch(url, { headers: { "if-none-match": etag } });
    expect([second.status, await second.text(), second.headers.get("etag")]).toEqual([304, "", etag]);
    expect((await fetch(url, { headers: { "if-none-match": '"other"' } })).status).toBe(200);
    expect((await fetch(url, { method: "POST", headers: { "if-none-match": etag } })).status).toBe(200);
  });

  it("redirects a static directory to its trailing slash on the same site", async () => {
    const root = mkdtempSync(join(tmpdir(), "bunway-auto-"));
    mkdirSync(join(root, "lib"));
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, "lib", "index.html"), "index");
    const { url, port } = serve((app) => { app.use("/s", serveStatic(root)); app.use(serveStatic(root)); });
    const location = async (path: string) => {
      const res = await fetch(url + path, { redirect: "manual" });
      return [res.status, res.headers.get("location")];
    };
    expect(await location("/lib?a=1")).toEqual([301, "/lib/?a=1"]);
    expect(await location("/s/lib")).toEqual([301, "/s/lib/"]);
    expect(await location("/s")).toEqual([301, "/s/"]);
    expect(await location("/.git")).toEqual([404, null]);
    expect(await (await fetch(url + "/lib")).text()).toBe("index");
    for (const path of ["//lib", "/\\lib", "//evil.test/%2e%2e/lib", "//evil.test/..%2flib"]) {
      expect(await rawRequest(port, path)).not.toMatch(/location: *[/\\]{2}/i);
    }
  });
});

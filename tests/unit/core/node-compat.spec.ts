import { describe, expect, it } from "bun:test";
import { BunRequest, BunResponse } from "../../../src";
import { serve } from "../../utils/serve";

describe("Node response headers", () => {
  it("sets, reads and removes headers", () => {
    const res: any = new BunResponse();
    expect(res.setHeader("X-A", 1)).toBe(res);
    expect(res.getHeader("x-a")).toBe("1");
    expect(res.hasHeader("X-A")).toBe(true);
    expect(res.getHeaderNames()).toEqual(["x-a"]);
    res.removeHeader("X-A");
    expect(res.hasHeader("x-a")).toBe(false);
    expect(res.getHeader("x-a")).toBeUndefined();
  });

  it("keeps several cookies apart and replaces on setHeader", () => {
    const res: any = new BunResponse();
    res.cookie("old", "1");
    res.setHeader("Set-Cookie", ["a=1", "b=2"]);
    expect(res.getHeader("Set-Cookie")).toEqual(["a=1", "b=2"]);
    res.appendHeader("Set-Cookie", "c=3");
    expect(res.toResponse().headers.getSetCookie()).toEqual(["a=1", "b=2", "c=3"]);
  });

  it("supports writeHead, statusCode and statusMessage", () => {
    const res: any = new BunResponse();
    expect(res.writeHead(201, "Made", { "X-B": "2" })).toBe(res);
    res.end("x");
    const out = res.toResponse();
    expect([out.status, out.statusText, out.headers.get("x-b")]).toEqual([201, "Made", "2"]);
    const other: any = new BunResponse();
    other.statusCode = 404;
    expect(other.statusMessage).toBe("Not Found");
    expect(other.writeHead(202, ["X-C", "3", "X-D", "4"]).getHeader("x-d")).toBe("4");
  });
});

describe("response events", () => {
  it("emits finish then close, once", async () => {
    const seen: string[] = [];
    const { url } = serve((app) => {
      app.get("/", (_q: any, s: any) => {
        s.on("finish", () => seen.push("finish")).once("close", () => seen.push("close"));
        s.send("ok");
      });
      app.get("/stream", (_q: any, s: any) => {
        s.on("finish", () => seen.push("stream"));
        s.write("a");
        setTimeout(() => s.end("b"), 10);
      });
    });
    await (await fetch(url)).text();
    await Bun.sleep(20);
    expect(seen).toEqual(["finish", "close"]);
    await (await fetch(url + "/stream")).text();
    await Bun.sleep(20);
    expect(seen).toEqual(["finish", "close", "stream"]);
  });

  it("emits close without finish when the client leaves", async () => {
    const seen: string[] = [];
    let signal: AbortSignal | undefined;
    const { url } = serve((app) => {
      app.get("/", (q: any, s: any) => {
        signal = q.signal;
        s.on("finish", () => seen.push("finish"));
        s.on("close", () => seen.push("close"));
      });
    });
    await fetch(url, { signal: AbortSignal.timeout(30) }).catch(() => {});
    await Bun.sleep(80);
    expect(seen).toEqual(["close"]);
    expect(signal!.aborted).toBe(true);
  });
});

describe("writable request fields", () => {
  it("reads back an assigned url and method", () => {
    const req: any = new BunRequest(new Request("http://localhost/a?x=1"));
    req.url = "/z?y=2";
    req.method = "PUT";
    expect([req.url, req.path, req.query.y, req.originalUrl, req.method]).toEqual(["/z?y=2", "/z", "2", "/a?x=1", "PUT"]);
  });

  it("routes by a url rewritten in middleware", async () => {
    const { url } = serve((app) => {
      app.use((q: any, _s: any, n: any) => { if (q.url === "/old") q.url = "/new"; n(); });
      app.get("/new", (_q: any, s: any) => s.send("new"));
    });
    expect(await (await fetch(url + "/old")).text()).toBe("new");
  });
});

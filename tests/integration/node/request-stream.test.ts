import { afterEach, describe, expect, it } from "bun:test";
import { once } from "node:events";
import http from "node:http";
import { createReadStream } from "node:fs";
import { finished, PassThrough, Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, gzipSync } from "node:zlib";
import { bunway, json } from "../../../src";

const servers: any[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.stop(true); });
function serve(setup: (app: any) => void): string {
  const app = bunway();
  app.set("env", "test");
  setup(app);
  const server = app.listen(0);
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}
const post = (url: string, body: any, headers = {}) => fetch(url, { method: "POST", body, headers });

describe("the request as a Node stream", () => {
  it("emits data and end", async () => {
    const url = serve((app) => app.post("/", (req: any, res: any) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk)).on("end", () => res.send(Buffer.concat(chunks).toString()));
    }));
    expect(await (await post(url, "x".repeat(200_000))).text()).toHaveLength(200_000);
    expect(await (await post(url, "")).text()).toBe("");
  });

  it("emits end for a request without a body", async () => {
    const url = serve((app) => app.get("/", (req: any, res: any) => { req.resume(); req.on("end", () => res.send("ended")); }));
    expect(await (await fetch(url)).text()).toBe("ended");
  });

  it("honours setEncoding()", async () => {
    const url = serve((app) => app.post("/", (req: any, res: any) => {
      let text = "";
      req.setEncoding("utf8");
      req.on("data", (chunk: unknown) => { text += typeof chunk === "string" ? chunk : "?"; });
      req.on("end", () => res.send(text));
    }));
    expect(await (await post(url, "grüße")).text()).toBe("grüße");
  });

  it("works with pipe(), pipeline(), finished() and for await", async () => {
    const url = serve((app) => {
      app.post("/pipe", (req: any, res: any) => {
        let size = 0;
        req.pipe(new Writable({ write(chunk, _e, done) { size += chunk.length; done(); } })).on("finish", () => res.json(size));
      });
      app.post("/gunzip", async (req: any, res: any) => {
        const out = new PassThrough();
        const text = new Response(Readable.toWeb(out) as any).text();
        await pipeline(req, createGunzip(), out);
        res.send(await text);
      });
      app.post("/iterate", async (req: any, res: any) => {
        let size = 0;
        for await (const chunk of req) size += chunk.length;
        res.json(size);
      });
      app.post("/finished", (req: any, res: any) => { finished(req, (err: any) => res.json(err ? err.message : "clean")); req.resume(); });
      app.post("/echo", (req: any, res: any) => { req.pipe(res); });
    });
    expect(await (await post(url + "/pipe", "abcd")).json()).toBe(4);
    expect(await (await post(url + "/gunzip", gzipSync("hello"))).text()).toBe("hello");
    expect(await (await post(url + "/iterate", "abcde")).json()).toBe(5);
    expect(await (await post(url + "/finished", "abcde")).json()).toBe("clean");
    expect(await (await post(url + "/echo", "abc".repeat(100_000))).text()).toHaveLength(300_000);
  });

  it("is at its end once a body parser has read it", async () => {
    const url = serve((app) => {
      app.use(json());
      app.post("/", async (req: any, res: any) => {
        const state = [req.complete, req.readable];
        let rest = "";
        for await (const chunk of req) rest += chunk;
        res.json([req.body, ...state, rest]);
      });
    });
    const response = await post(url, '{"a":1}', { "content-type": "application/json" });
    expect(await response.json()).toEqual([{ a: 1 }, true, false, ""]);
  });

  it("describes the message and the connection like IncomingMessage", async () => {
    const url = serve((app) => app.get("/", (req: any, res: any) => res.json({
      version: [req.httpVersion, req.httpVersionMajor, req.httpVersionMinor],
      raw: req.rawHeaders.includes("x-a") || req.rawHeaders.includes("X-A"),
      distinct: req.headersDistinct["x-a"],
      socket: [req.socket.remoteAddress.replace("::ffff:", ""), req.socket.encrypted, req.socket.readable, req.connection === req.socket, res.socket === req.socket],
      port: req.socket.remotePort > 0,
      trailers: req.trailers,
      aborted: req.aborted,
    })));
    expect(await (await fetch(url, { headers: { "X-A": "1" } })).json()).toEqual({
      version: ["1.1", 1, 1], raw: true, distinct: ["1"], socket: ["127.0.0.1", false, true, true, true], port: true, trailers: {}, aborted: false,
    });
  });

  it("emits close when the client leaves, also on the socket", async () => {
    const seen: string[] = [];
    let arrived!: () => void;
    const here = new Promise<void>((resolve) => { arrived = resolve; });
    let closed!: () => void;
    const gone = new Promise<void>((resolve) => { closed = resolve; });
    const url = serve((app) => app.get("/", (req: any, _res: any) => {
      req.on("aborted", () => seen.push("aborted"));
      req.socket.on("close", () => seen.push("socket"));
      req.on("close", () => { seen.push("close"); closed(); });
      arrived();
    }));
    const controller = new AbortController();
    const request = fetch(url, { signal: controller.signal }).catch(() => {});
    await here;
    controller.abort();
    await Promise.all([gone, request]);
    expect(seen.sort()).toEqual(["aborted", "close", "socket"]);
  });

  it("emits close after the response", async () => {
    let closed = 0;
    const url = serve((app) => app.get("/", (req: any, res: any) => { req.on("close", () => closed++); res.send("x"); }));
    await (await fetch(url)).text();
    await Bun.sleep(20);
    expect(closed).toBe(1);
  });
});

describe("the response as a Node stream", () => {
  it("is a target for pipe() and pipeline()", async () => {
    const url = serve((app) => {
      app.get("/pipe", (_req: any, res: any) => { createReadStream("package.json").pipe(res); });
      app.get("/pipeline", async (_req: any, res: any) => { await pipeline(createReadStream("package.json"), res); });
    });
    const expected = await Bun.file("package.json").text();
    expect(await (await fetch(url + "/pipe")).text()).toBe(expected);
    expect(await (await fetch(url + "/pipeline")).text()).toBe(expected);
  });

  it("tells finished() and once() about the end", async () => {
    const results: unknown[] = [];
    const url = serve((app) => app.get("/", (_req: any, res: any) => {
      finished(res, (err: any) => results.push(err?.message ?? "clean"));
      once(res, "finish").then(() => results.push("finish"));
      res.send("x");
    }));
    await (await fetch(url)).text();
    await Bun.sleep(20);
    expect(results.sort()).toEqual(["clean", "finish"]);
  });

  it("breaks the connection off on destroy()", async () => {
    const url = serve((app) => app.get("/", (_req: any, res: any) => { res.write("a"); setTimeout(() => res.destroy(new Error("stop")), 10); }));
    await expect(fetch(url).then((r) => r.text())).rejects.toThrow();
  });

  it("takes headers set with Node's own setHeader(), as the cookies package does", async () => {
    const url = serve((app) => app.get("/", (_req: any, res: any) => {
      http.OutgoingMessage.prototype.setHeader.call(res, "Set-Cookie", ["a=1", "b=2"]);
      http.OutgoingMessage.prototype.setHeader.call(res, "X-A", "1");
      res.send(String(res.getHeader("x-a")));
    }));
    const response = await fetch(url);
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
    expect(await response.text()).toBe("1");
  });

  it("takes an error that middleware reports after it has called next()", async () => {
    const url = serve((app) => {
      app.use((_req: any, _res: any, next: any) => { next(); setTimeout(() => next(new Error("too slow")), 10); });
      app.get("/", () => {});
      app.get("/sent", (_req: any, res: any) => res.send("ok"));
      app.use((err: Error, _req: any, res: any, _next: any) => res.status(503).send(err.message));
    });
    const response = await fetch(url);
    expect([response.status, await response.text()]).toEqual([503, "too slow"]);
    expect(await (await fetch(url + "/sent")).text()).toBe("ok");
    await Bun.sleep(20);
  });
});

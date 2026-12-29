import { afterEach, describe, expect, it } from "bun:test";
import http from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bunway, json, Router, serveStatic } from "../../../src";

const servers: any[] = [];
afterEach(() => { for (const server of servers.splice(0)) { server.closeAllConnections?.(); server.stop ? server.stop(true) : server.close(); } });
async function serve(setup: (app: any) => void): Promise<string> {
  const app: any = bunway();
  app.set("env", "test");
  setup(app);
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
}

describe("http.createServer(app)", () => {
  it("accepts the app as a request listener", async () => {
    expect(typeof bunway()).toBe("function");
    const url = await serve((app) => {
      app.use(json());
      app.get("/", (_req: any, res: any) => res.set("X-A", "1").send("hi"));
      app.post("/", (req: any, res: any) => res.status(201).json(req.body));
    });
    const response = await fetch(url);
    expect([response.status, response.headers.get("x-a"), response.headers.get("content-length"), await response.text()]).toEqual([200, "1", "2", "hi"]);
    const created = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"a":[1]}' });
    expect([created.status, await created.json()]).toEqual([201, { a: [1] }]);
  });

  it("keeps several cookies apart and sends the client's address", async () => {
    const url = await serve((app) => app.get("/", (req: any, res: any) => { res.cookie("a", "1").cookie("b", "2"); res.json([req.ip, req.socket.remotePort > 0]); }));
    const response = await fetch(url);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(await response.json()).toEqual(["127.0.0.1", true]);
  });

  it("streams, answers HEAD and serves ranges of files", async () => {
    const url = await serve((app) => {
      app.get("/stream", (_req: any, res: any) => { res.write("a"); setTimeout(() => res.end("b"), 10); });
      app.use(serveStatic("."));
    });
    expect(await (await fetch(url + "/stream")).text()).toBe("ab");
    const head = await fetch(url + "/package.json", { method: "HEAD" });
    expect(Number(head.headers.get("content-length"))).toBe(Bun.file("package.json").size);
    const part = await fetch(url + "/package.json", { headers: { range: "bytes=0-3" } });
    expect([part.status, part.headers.get("content-range"), (await part.text()).length]).toEqual([206, `bytes 0-3/${Bun.file("package.json").size}`, 4]);
  });

  it("notices when the client leaves", async () => {
    let closed!: () => void;
    const gone = new Promise<void>((resolve) => { closed = resolve; });
    const url = await serve((app) => app.get("/", (req: any, res: any) => { res.write("x"); req.signal.addEventListener("abort", closed); }));
    const controller = new AbortController();
    const response = await fetch(url, { signal: controller.signal });
    controller.abort();
    await gone;
    await response.text().catch(() => {});
  });

  it("refuses a Host header that is no host", async () => {
    const url = new URL(await serve((app) => app.get("/", (_req: any, res: any) => res.send("ok"))));
    const answer = await new Promise<string>((resolve) => {
      let text = "";
      const socket = net.connect(Number(url.port), "127.0.0.1", () => socket.write("GET / HTTP/1.1\r\nHost: a b/\r\nConnection: close\r\n\r\n"));
      socket.on("data", (chunk) => { text += chunk; }).on("close", () => resolve(text));
    });
    expect(answer).toStartWith("HTTP/1.1 400");
  });
});

describe("apps and routers are functions", () => {
  it("creates routers with and without new", async () => {
    const plain = (Router as any)({ mergeParams: true });
    expect(plain).toBeInstanceOf(Router);
    expect(new Router()).toBeInstanceOf(Router);
    expect(typeof plain).toBe("function");
    expect(bunway()).toBeInstanceOf(Router);
    class Own extends Router { extra() { return 1; } }
    expect(new Own().extra()).toBe(1);
    expect(new Own()).toBeInstanceOf(Own);
  });

  it("calls a router or an app like middleware", async () => {
    const router: any = new Router();
    router.get("/inner", (_req: any, res: any) => res.send("inner"));
    const app: any = bunway();
    app.set("env", "test");
    app.use((req: any, res: any, next: any) => router(req, res, next));
    app.get("/after", (_req: any, res: any) => res.send("after"));
    const text = async (path: string) => (await app.handle(new Request("http://x" + path))).text();
    expect(await text("/inner")).toBe("inner");
    expect(await text("/after")).toBe("after");
    router.get("/fails", () => { throw new Error("no"); });
    app.use((err: Error, _req: any, res: any, _next: any) => res.status(418).send(err.message));
    expect(await text("/fails")).toBe("no");
  });
});

describe("the server listen() returns", () => {
  it("has the methods of an http.Server that programs use", async () => {
    const app: any = bunway();
    let started = false;
    const server: any = app.listen(0, () => { started = true; });
    servers.push(server);
    const listening = new Promise((resolve) => server.once("listening", resolve));
    expect(server.address()).toEqual({ address: expect.any(String), family: expect.any(String), port: server.port });
    expect(server.address.port).toBe(server.port); // Bun's own property
    await listening;
    expect(started).toBe(true);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await expect(fetch(`http://127.0.0.1:${server.port}`)).rejects.toThrow();
  });
});

describe("view engines", () => {
  it("are loaded by the name in \"view engine\"", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bunway-"));
    writeFileSync(join(dir, "page.fake"), "Hello NAME");
    const modules = join(dir, "node_modules", "fake");
    require("node:fs").mkdirSync(modules, { recursive: true });
    writeFileSync(join(modules, "index.js"), "exports.__express = (path, options, done) => done(null, require('fs').readFileSync(path, 'utf8').replace('NAME', options.name));");
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      const app: any = bunway();
      app.set("env", "test").set("view engine", "fake").set("views", dir);
      app.get("/", (_req: any, res: any) => res.render("page", { name: "Ada" }));
      app.get("/missing", (_req: any, res: any) => res.render("page.nope"));
      expect(await (await app.handle(new Request("http://x/"))).text()).toBe("Hello Ada");
      expect((await app.handle(new Request("http://x/missing"))).status).toBe(500);
    } finally {
      process.chdir(cwd);
      rmSync(dir, { recursive: true });
    }
  });
});

import { afterEach, describe, expect, it } from "bun:test";
import { createServer, request as httpRequest, ServerResponse, type IncomingMessage, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { bunway, Router, type BunWayApp } from "../../../src";
import { LazyRequest } from "../../../src/core/stand-in";

const servers: Array<{ close(): unknown }> = [];
afterEach(() => { for (const server of servers.splice(0)) server.close(); });

async function onNode(setup: (app: BunWayApp) => void): Promise<{ url: string; port: number; server: Server; app: BunWayApp }> {
  const app = bunway();
  setup(app);
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, port, server, app };
}

const raw = (port: number, text: string) => new Promise<string>((resolve, reject) => {
  let seen = "";
  const socket = connect(port, "127.0.0.1", () => socket.write(text));
  socket.on("data", (data) => { seen += data; }).on("close", () => resolve(seen)).on("error", reject);
});

describe("res.send() of values that are not text", () => {
  const sent = async (value: unknown) => {
    const app = bunway();
    app.get("/", (_req, res) => { res.send(value); });
    const response = await app.handle(new Request("http://x/"));
    return [response.headers.get("content-type"), await response.text()];
  };

  it("sends numbers and booleans as JSON, as Express 5 does", async () => {
    expect(await sent(42)).toEqual(["application/json; charset=utf-8", "42"]);
    expect(await sent(0)).toEqual(["application/json; charset=utf-8", "0"]);
    expect(await sent(true)).toEqual(["application/json; charset=utf-8", "true"]);
    expect(await sent(false)).toEqual(["application/json; charset=utf-8", "false"]);
  });

  it("sends every view of a buffer as bytes", async () => {
    expect(await sent(new Uint16Array([0x4141]))).toEqual(["application/octet-stream", "AA"]);
    expect(await sent(new DataView(new Uint8Array([65, 66]).buffer, 1))).toEqual(["application/octet-stream", "B"]);
  });
});

describe("router.stack", () => {
  it("lists layers and routes in order", () => {
    const app = bunway();
    const guard = () => {};
    const show = () => {};
    const inner = new Router();
    inner.post("/save", show);
    app.use(guard);
    app.get("/a/:id", guard, show);
    app.use("/in", inner);
    app.all("/any", show);

    const stack = app.router.stack;
    expect(stack.map((layer) => layer.name)).toEqual(["guard", "handle", "router", "handle"]);
    expect(stack[0]!.handle).toBe(guard);
    expect(stack[1]!.route).toMatchObject({ path: "/a/:id", methods: { get: true } });
    expect(stack[1]!.route!.stack.map((step) => [step.method, step.handle])).toEqual([["get", guard], ["get", show]]);
    expect(stack[2]!.path).toBe("/in");
    expect((stack[2]!.handle as unknown as Router).stack[0]!.route).toMatchObject({ path: "/save", methods: { post: true } });
    expect(stack[3]!.route!.methods).toEqual({ _all: true });
  });

  it("cannot be used to remove layers without notice", () => {
    const app = bunway();
    app.get("/", () => {});
    expect(() => (app.stack as unknown[]).splice(0)).toThrow(TypeError);
  });

  it("tells the options and parameters of a router", () => {
    const router = new Router({ mergeParams: true, caseSensitive: true });
    const load = () => {};
    router.param("id", load);
    expect([router.mergeParams, router.caseSensitive, router.strict]).toEqual([true, true, false]);
    expect(router.params).toEqual({ id: [load] });
  });
});

describe("the app as an EventEmitter", () => {
  it("has all of its methods", () => {
    const app = bunway();
    const calls: string[] = [];
    const last = () => calls.push("last");
    expect(app.listeners("x")).toEqual([]);
    expect(app.eventNames()).toEqual([]);
    app.on("x", last);
    app.prependListener("x", () => calls.push("first"));
    app.prependOnceListener("x", () => calls.push("once"));
    app.emit("x");
    app.emit("x");
    expect(calls).toEqual(["once", "first", "last", "first", "last"]);
    expect(app.listeners("x")).toContain(last);
    expect(app.rawListeners("x")).toHaveLength(2);
    expect(app.eventNames()).toEqual(["x"]);
    expect(app.setMaxListeners(3).getMaxListeners()).toBe(3);
  });
});

describe("the iterator helpers of req", () => {
  it("read the body", async () => {
    const app = bunway();
    app.post("/array", async (req: any, res: any) => { res.send(Buffer.concat(await req.toArray()).toString()); });
    app.post("/map", async (req: any, res: any) => { res.json(await req.map((part: Buffer) => part.length).reduce((a: number, b: number) => a + b, 0)); });
    const post = (path: string) => app.handle(new Request(`http://x${path}`, { method: "POST", body: "abcd" })).then((r) => r.text());
    expect(await post("/array")).toBe("abcd");
    expect(await post("/map")).toBe("4");
  });
});

describe("informational responses and trailers", () => {
  const setup = (app: BunWayApp) => app.get("/", (_req, res) => {
    let called = 0;
    res.writeEarlyHints({ link: "</a.css>; rel=preload" }, () => called++);
    res.writeProcessing();
    res.setHeader("trailer", "x-sum");
    res.write("a");
    res.addTrailers({ "x-sum": "1" });
    setTimeout(() => res.end(String(called)), 5);
  });

  it("reach the client of a Node server", async () => {
    const { port } = await onNode(setup);
    const text = await raw(port, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    expect(text).toStartWith("HTTP/1.1 103 Early Hints\r\nLink: </a.css>; rel=preload\r\n\r\nHTTP/1.1 102 Processing\r\n\r\nHTTP/1.1 200 OK\r\n");
    expect(text).toEndWith("0\r\nx-sum: 1\r\n\r\n");
  });

  it("do no harm under Bun.serve(), which cannot send them", async () => {
    const app = bunway();
    setup(app);
    const server = app.listen(0);
    servers.push(server);
    expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe("a1");
  });
});

describe("answers under http.createServer()", () => {
  it("are the same as under app.listen()", async () => {
    const setup = (app: BunWayApp) => {
      app.use((_req, res, next) => { res.cookie("a", "1"); res.cookie("b", "2"); next(); });
      app.get("/json", (_req, res) => { res.json({ text: "é✓" }); });
      app.get("/text", (_req, res) => { res.send("é✓"); });
      app.get("/bytes", (_req, res) => { res.send(Buffer.from([1, 2, 3])); });
      app.get("/buffer", (_req, res) => { res.send(new Uint8Array([4, 5]).buffer); });
      app.get("/empty", (_req, res) => { res.status(204).end(); });
      app.get("/created", (_req, res) => { res.status(201).end(); });
      app.get("/moved", (_req, res) => { res.redirect("/text"); });
      app.get("/returned", () => Response.json({ a: 1 }, { status: 202, headers: { "x-a": "1" } }));
      app.get("/header", (_req, res) => { res.setHeader("x-name", "Jos\u00e9"); res.send("x"); });
      app.get("/split", (_req, res) => { res.setHeader("x-name", "a\r\nx-evil: 1"); res.send("x"); });
      app.get("/padded", (_req, res) => { res.setHeader("x-name", " a "); res.send("x"); });
      app.get("/fail", () => { throw new Error("no"); });
      app.post("/body", async (req, res) => { res.json([await req.text(), req.originalUrl, req.query]); });
      app.get("/url/*", (req, res) => { res.json([req.path, req.originalUrl, req.url, req.host, req.hostname, req.original instanceof Request, req.original.url.replace(/:\d+/, "")]); });
    };
    const node = await onNode(setup);
    const app = bunway();
    setup(app);
    const own = app.listen(0);
    servers.push(own);

    const read = async (base: string, path: string, init: RequestInit) => {
      const response = await fetch(base + path, { redirect: "manual", ...init });
      const headers = Object.fromEntries([...response.headers].filter(([name]) => !["date", "connection", "keep-alive", "content-length", "transfer-encoding"].includes(name)));
      if (path.startsWith("/url")) delete headers.etag; // the body has the port in it
      const port = new URL(base).port;
      return { status: response.status, cookies: response.headers.getSetCookie(), headers, body: (await response.text()).replaceAll(port, "PORT") };
    };
    const cases: Array<[string, RequestInit]> = [
      ...["/json", "/text", "/bytes", "/buffer", "/empty", "/created", "/moved", "/returned", "/header", "/split", "/padded", "/fail", "/none", "/url/a%20b?c=d&e=%27"]
        .map((path): [string, RequestInit] => [path, {}]),
      ["/json", { method: "HEAD" }],
      ["/json", { headers: { "if-none-match": "*" } }],
      ["/body?x=1&x=2", { method: "POST", body: "hello" }],
    ];
    for (const [path, init] of cases) {
      expect({ path, ...(await read(node.url, path, init)) }).toEqual({ path, ...(await read(`http://127.0.0.1:${own.port}`, path, init)) });
    }
  });

  it("leave what they do not answer to an outer Express app", async () => {
    const app = bunway();
    app.get("/in", (_req, res) => { res.send("inner"); });
    const server = createServer((req, res) => void (app as any)(req, res, () => res.end("outer")));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect([await (await fetch(url + "/in")).text(), await (await fetch(url + "/other")).text()]).toEqual(["inner", "outer"]);
  });

  it("keep one connection for several requests, also when nobody reads the body", async () => {
    const { port } = await onNode((app) => app.post("/", (_req, res) => { res.send("ok"); }));
    const post = "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n";
    const text = await raw(port, `${post}\r\nhello${post}Connection: close\r\n\r\nhello`);
    expect(text.match(/HTTP\/1\.1 200 OK/g)).toHaveLength(2);
  });

  it("read the target as a URL does", async () => {
    const seen: string[] = [];
    const { port } = await onNode((app) => {
      app.use((req, res) => { seen.push(req.original.url, req.path); expect(req.original.url).toBe(new Request(req.original.url).url); res.send(req.path); });
    });
    const targets = ["/a", "/a/../b", "/a/./b", "/a/%2e%2e/b", "/a/%2E./b", "/a\\..\\b", "/a?x=/../y", "/%zz", "//b/c", "/.hidden", "/a'b?c'd", "/a|b", "/a/..", "/;a=1/..;/b", "/a..b/c"];
    for (const target of targets) {
      const { pathname, href } = new URL("http://example.com" + target);
      const text = await raw(port, `GET ${target} HTTP/1.1\r\nHost: EXAMPLE.com:80\r\nConnection: close\r\n\r\n`);
      expect([target, text.split("\r\n\r\n")[1]]).toEqual([target, pathname]);
      expect(seen.at(-2)).toBe(href);
    }
  });

  it("refuse a Host header that would change the URL", async () => {
    const { port } = await onNode((app) => app.use((_req, res) => { res.send("in"); }));
    for (const host of ["a/b", "a@b", "a?b", "a#b", "a\\b"]) {
      expect(await raw(port, `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)).toStartWith("HTTP/1.1 400");
    }
  });

  it("tell the handler when the client leaves", async () => {
    let left!: (value: string) => void;
    const gone = new Promise<string>((resolve) => { left = resolve; });
    const { port } = await onNode((app) => app.get("/", (req) => {
      setTimeout(() => req.signal.addEventListener("abort", () => left("signal")), 20);
    }));
    const client = httpRequest({ port, host: "127.0.0.1" }).on("error", () => {});
    client.end();
    setTimeout(() => client.destroy(), 60);
    expect(await gone).toBe("signal");
  });
});

describe("LazyRequest", () => {
  it("passes for a Request and becomes one on demand", async () => {
    const lazy = new LazyRequest({ url: "http://x/a", method: "POST", headers: new Headers({ a: "1" }) }, () => new Blob(["body"]).stream());
    expect(lazy).toBeInstanceOf(Request);
    expect([lazy.url, lazy.method, lazy.headers.get("a"), lazy.bodyUsed]).toEqual(["http://x/a", "POST", "1", false]);
    expect(await lazy.clone().text()).toBe("body");
    expect(await lazy.text()).toBe("body");
    expect(lazy.bodyUsed).toBe(true);
  });

  it("has an aborted signal when the client left before anyone asked", () => {
    const lazy = new LazyRequest({ url: "http://x/", method: "GET", headers: new Headers() }, null);
    lazy.abort();
    expect(lazy.signal.aborted).toBe(true);
    expect(lazy.real().signal.aborted).toBe(true);
  });
});

/** What the express-ws package does with a connection. */
describe("app.ws() with functions, for express-ws", () => {
  const connectWith = async (app: BunWayApp, path: string) => {
    const socket = { closed: false, close() { this.closed = true; }, sent: [] as string[], send(text: string) { this.sent.push(text); } };
    const message = { url: path, method: "GET", headers: { host: "x" }, rawHeaders: ["Host", "x"], socket: { remoteAddress: "127.0.0.1" }, ws: socket, wsHandled: false };
    const out = new ServerResponse(message as unknown as IncomingMessage);
    out.writeHead = ((status: number) => { if (status > 200) socket.close(); return out; }) as typeof out.writeHead;
    void (app.handle as any)(message, out, () => { if (!message.wsHandled) socket.close(); });
    await Bun.sleep(5);
    return { socket, handled: message.wsHandled };
  };

  it("runs middleware, then the handler", async () => {
    const app = bunway();
    app.use((req, _res, next) => { (req as any).who = "me"; next(); });
    const router = new Router();
    router.ws("/room/:id", (ws, req, next) => { ws.send("first"); next(); }, (ws, req) => { ws.send(`${(req as any).who} ${req.params.id} ${req.query.a}`); });
    app.use("/chat", router);
    const { socket, handled } = await connectWith(app, "/chat/room/7/.websocket?a=1");
    expect(socket.sent).toEqual(["first", "me 7 1"]);
    expect([socket.closed, handled]).toEqual([false, true]);
  });

  it("closes the socket when a guard refuses, no route matches or the handler fails", async () => {
    const guarded = bunway();
    guarded.use((_req, res) => { res.status(401).send("no"); });
    guarded.ws("/", (ws) => { ws.send("in"); });
    const refused = await connectWith(guarded, "/.websocket");
    expect([refused.socket.closed, refused.socket.sent]).toEqual([true, []]);

    const app = bunway({ logger: false } as any);
    app.ws("/bad", () => { throw new Error("bad"); });
    expect((await connectWith(app, "/none/.websocket")).socket.closed).toBe(true);
    expect((await connectWith(app, "/bad/.websocket")).socket.closed).toBe(true);
  });

  it("hides the route from plain requests", async () => {
    const app = bunway();
    app.ws("/e", (ws) => { ws.send("x"); });
    expect((await app.handle(new Request("http://x/e/.websocket"))).status).toBe(404);
  });
});

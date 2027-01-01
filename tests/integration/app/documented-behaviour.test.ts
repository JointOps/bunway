import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  HttpError,
  bunway,
  json,
  logger,
  requestId,
  serveStatic,
  signCookie,
  sse,
  text,
  unsignCookie,
  urlencoded,
} from "../../../src";

// Things the documentation promises that did not hold.

const url = (path: string) => `http://localhost${path}`;

describe("size limits given as text", () => {
  const cases = [
    ["json", json, "application/json", (n: number) => JSON.stringify("x".repeat(n))],
    ["urlencoded", urlencoded, "application/x-www-form-urlencoded", (n: number) => "a=" + "x".repeat(n)],
    ["text", text, "text/plain", (n: number) => "x".repeat(n)],
  ] as const;

  for (const [name, parser, type, body] of cases) {
    it(`${name}({ limit: "1kb" }) rejects a larger body and accepts a smaller one`, async () => {
      const app = bunway();
      app.use(parser({ limit: "1kb" }));
      app.post("/", (_req, res) => { res.send("ok"); });
      const post = (size: number) =>
        app.handle(new Request(url("/"), { method: "POST", headers: { "Content-Type": type }, body: body(size) }));

      expect((await post(100)).status).toBe(200);
      expect((await post(2000)).status).toBe(413);
    });
  }
});

describe("body parser type", () => {
  it("takes a list of media types", async () => {
    const app = bunway();
    app.use(json({ type: ["application/json", "application/vnd.api+json"] }));
    app.post("/", (req, res) => { res.json(req.body ?? null); });
    const post = async (type: string) =>
      (await app.handle(new Request(url("/"), { method: "POST", headers: { "Content-Type": type }, body: "[1]" }))).json();

    expect(await post("application/json")).toEqual([1]);
    expect(await post("application/vnd.api+json")).toEqual([1]);
    expect(await post("text/plain")).toBeNull();
  });
});

describe("serveStatic maxAge", () => {
  it("is given in milliseconds, as in Express", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bunway-"));
    try {
      writeFileSync(join(dir, "a.txt"), "a");
      const app = bunway();
      app.use(serveStatic(dir, { maxAge: 86_400_000 }));
      const res = await app.handle(new Request(url("/a.txt")));
      expect(res.headers.get("cache-control")).toBe("max-age=86400");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe("unsignCookie", () => {
  it("takes one secret or a list", () => {
    const signed = signCookie("value", "secret");
    expect(unsignCookie(signed, "secret")).toBe("value");
    expect(unsignCookie(signed, ["new", "secret"])).toBe("value");
    expect(unsignCookie(signed, "other")).toBe(false);
  });
});

describe("req.hostname behind a proxy", () => {
  const ask = async (trust: unknown, headers: Record<string, string>) => {
    const app = bunway();
    app.set("trust proxy", trust);
    app.get("/", (req, res) => { res.json([req.hostname, req.subdomains]); });
    return (await app.handle(new Request("http://internal/", { headers }))).json();
  };

  it("uses the first X-Forwarded-Host, without the port, when the proxy is trusted", async () => {
    expect(await ask(true, { "X-Forwarded-Host": "api.example.com:8080, other" })).toEqual(["api.example.com", ["api"]]);
  });

  it("ignores the header otherwise", async () => {
    expect(await ask(false, { "X-Forwarded-Host": "evil.com" })).toEqual(["internal", []]);
  });
});

describe("logger", () => {
  it("logs every kind of answer once", async () => {
    const lines: string[] = [];
    const app = bunway();
    app.use(logger(":method :url :status :content-length", { stream: { write: (line) => { lines.push(line.trim()); } } }));
    app.get("/json", (_req, res) => { res.json({ a: 1 }); });
    app.get("/end", (_req, res) => { res.end("four"); });
    app.get("/file", (_req, res) => { res.sendFile("package.json"); });
    app.get("/native", () => new Response("x", { status: 202 }));
    app.get("/empty", (_req, res) => { res.noContent(); });
    app.get("/stream", (_req, res) => { res.write("a"); res.end(); });
    app.get("/error", () => { throw new HttpError(409, "Conflict"); });

    for (const path of ["/json", "/end", "/file", "/native", "/empty", "/stream", "/error", "/missing"]) {
      await (await app.handle(new Request(url(path)))).text();
      await Bun.sleep(1);
    }
    expect(lines.map((line) => line.split(" ").slice(0, 3).join(" "))).toEqual([
      "GET /json 200", "GET /end 200", "GET /file 200", "GET /native 202",
      "GET /empty 204", "GET /stream 200", "GET /error 409", "GET /missing 404",
    ]);
    expect(lines[0]).toEndWith(" 7");
    expect(lines[1]).toEndWith(" 4");
  });
});

describe("app.close()", () => {
  let app = bunway();
  afterEach(() => app.close());

  it("resolves once running requests are answered", async () => {
    app = bunway();
    let answered = false;
    app.get("/", async (_req, res) => {
      await Bun.sleep(80);
      answered = true;
      res.send("done");
    });
    const server = app.listen(0);
    const response = fetch(`http://localhost:${server.port}/`).then((r) => r.text());
    await Bun.sleep(20);
    let called = false;
    await app.close(() => { called = answered; });
    expect(answered).toBe(true);
    expect(called).toBe(true);
    expect(await response).toBe("done");
  });

  it("closes WebSockets with 1001 instead of waiting for them", async () => {
    app = bunway();
    app.ws("/ws", {});
    const server = app.listen(0);
    const socket = new WebSocket(`ws://localhost:${server.port}/ws`);
    await new Promise((resolve) => { socket.onopen = resolve; });
    const closed = new Promise<number>((resolve) => { socket.onclose = (event) => resolve(event.code); });
    await app.close();
    expect(await closed).toBe(1001);
  }, 2000);
});

describe("app.listen() arguments, as in Express", () => {
  // A port that is free right now
  const freePort = () => {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = probe.port!;
    probe.stop(true);
    return port;
  };
  const started: Array<{ stop(force?: boolean): void }> = [];
  afterEach(() => { for (const server of started.splice(0)) server.stop(true); });

  it("takes the port as a string, as process.env.PORT gives it", () => {
    const port = freePort();
    let called = 0;
    started.push(bunway().listen(String(port), () => { called++; }));
    expect((started[0] as any).port).toBe(port);
    expect(called).toBe(1);
  });

  it("takes a string in the options", () => {
    const port = freePort();
    started.push(bunway().listen({ port: String(port) }));
    expect((started[0] as any).port).toBe(port);
  });

  it("takes a hostname, with and without a callback", () => {
    let called = 0;
    started.push(bunway().listen(0, "127.0.0.1", () => { called++; }), bunway().listen("0", "127.0.0.1"));
    for (const server of started as any[]) expect(server.hostname).toBe("127.0.0.1");
    expect(called).toBe(1);
  });

  it("takes only a callback", () => {
    const app = bunway();
    let called = 0;
    try { started.push(app.listen(() => { called++; })); } catch (error: any) {
      if (error.code !== "EADDRINUSE") throw error; // the default port is taken on this machine
      return;
    }
    expect(called).toBe(1);
  });

  it("throws for something that is not a port", () => {
    for (const port of ["abc", "", "70000", "-1", "80.5"]) {
      expect(() => { started.push(bunway().listen(port)); }).toThrow(RangeError);
    }
  });
});

describe("types", () => {
  it("res.sendEvent and req.id need no cast", async () => {
    const app = bunway();
    app.get("/", requestId({ generator: () => "id-1" }), sse(), (req, res) => {
      res.sendEvent("ready", { id: req.id.toUpperCase() });
      res.end();
    });
    expect(await (await app.handle(new Request(url("/")))).text()).toBe('event: ready\ndata: {"id":"ID-1"}\n\n');
  });
});

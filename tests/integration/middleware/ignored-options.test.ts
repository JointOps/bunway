import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { gzipSync, deflateSync, brotliCompressSync } from "node:zlib";
import { bunway, cors, helmet, json, raw, text, urlencoded, rateLimit } from "../../../src";

type App = ReturnType<typeof bunway>;

const send = (app: App, init: RequestInit = {}, path = "/") => app.handle(new Request("http://localhost" + path, init));

function appWith(...middleware: any[]): App {
  const app = bunway();
  app.set("env", "test");
  app.use(...middleware);
  app.all("/{*rest}", (req, res) => res.json({ body: req.body ?? null }));
  return app;
}

const post = (body: BodyInit, type = "application/json", headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "content-type": type, ...headers },
  body,
});

describe("body parsers", () => {
  describe("verify", () => {
    const parsers = {
      json: [json, "application/json", '{"a":1}'],
      urlencoded: [urlencoded, "application/x-www-form-urlencoded", "a=1"],
      text: [text, "text/plain", "a"],
      raw: [raw, "application/octet-stream", "a"],
    } as const;

    for (const [name, [parser, type, body]] of Object.entries(parsers)) {
      it(`${name}(): refuses the request when it throws`, async () => {
        const app = appWith(parser({ verify: () => { throw new Error("bad signature"); } }));
        const response = await send(app, post(body, type));
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: "bad signature" });
      });

      it(`${name}(): waits for an async check`, async () => {
        const app = appWith(parser({ verify: async () => { await Bun.sleep(1); throw new Error("bad signature"); } }));
        expect((await send(app, post(body, type))).status).toBe(403);
      });

      it(`${name}(): receives the bytes`, async () => {
        const seen: unknown[] = [];
        const app = appWith(parser({ verify: (_req: any, _res: any, buf: Buffer) => { seen.push(Buffer.isBuffer(buf), buf.toString()); } }));
        expect((await send(app, post(body, type))).status).toBe(200);
        expect(seen).toEqual([true, body]);
      });
    }

    it("keeps the status the error asks for", async () => {
      const app = appWith(json({ verify: () => { throw Object.assign(new Error("no"), { status: 401 }); } }));
      expect((await send(app, post("{}"))).status).toBe(401);
    });

    it("may store the bytes as req.rawBody", async () => {
      const app = bunway();
      app.use(json({ verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
      app.post("/", (req, res) => res.send((req as any).rawBody.toString()));
      expect(await (await send(app, post('{ "a": 1 }'))).text()).toBe('{ "a": 1 }');
    });

    it("sees the decompressed bytes", async () => {
      let seen = "";
      const app = appWith(json({ verify: (_req, _res, buf) => { seen = buf.toString(); } }));
      await send(app, post(gzipSync('{"a":1}'), "application/json", { "content-encoding": "gzip" }));
      expect(seen).toBe('{"a":1}');
    });
  });

  describe("compressed bodies", () => {
    for (const [encoding, compress] of [["gzip", gzipSync], ["deflate", deflateSync], ["br", brotliCompressSync]] as const) {
      it(`reads ${encoding}`, async () => {
        const response = await send(appWith(json()), post(compress('{"a":1}'), "application/json", { "content-encoding": encoding }));
        expect(await response.json()).toEqual({ body: { a: 1 } });
      });

      it(`applies the limit to the size after ${encoding}`, async () => {
        const bomb = compress(JSON.stringify("a".repeat(500_000)));
        const response = await send(appWith(json({ limit: "10kb" })), post(bomb, "application/json", { "content-encoding": encoding }));
        expect(response.status).toBe(413);
      });
    }

    it("answers 415 for an unknown encoding, and for any with inflate: false", async () => {
      expect((await send(appWith(json()), post("{}", "application/json", { "content-encoding": "nope" }))).status).toBe(415);
      const app = appWith(json({ inflate: false }));
      expect((await send(app, post(gzipSync("{}"), "application/json", { "content-encoding": "gzip" }))).status).toBe(415);
      expect((await send(app, post("{}", "application/json", { "content-encoding": "identity" }))).status).toBe(200);
    });

    it("answers 400 for damaged data", async () => {
      expect((await send(appWith(json()), post("junk", "application/json", { "content-encoding": "gzip" }))).status).toBe(400);
    });
  });

  describe("charset", () => {
    const latin = new Uint8Array([0x61, 0x3d, 0xe9]); // "a=é"

    it("decodes the charset the client names", async () => {
      const response = await send(appWith(text()), post(latin, "text/plain; charset=iso-8859-1"));
      expect(await response.json()).toEqual({ body: "a=é" });
      const form = await send(appWith(urlencoded()), post(latin, "application/x-www-form-urlencoded; charset=iso-8859-1"));
      expect(await form.json()).toEqual({ body: { a: "é" } });
    });

    it("uses defaultCharset when none is named", async () => {
      const response = await send(appWith(text({ defaultCharset: "latin1" })), post(latin, "text/plain"));
      expect(await response.json()).toEqual({ body: "a=é" });
    });

    it("answers 415 for an unknown one", async () => {
      expect((await send(appWith(text()), post("a", "text/plain; charset=nope"))).status).toBe(415);
      expect((await send(appWith(json()), post("{}", "application/json; charset=iso-8859-1"))).status).toBe(415);
    });
  });

  it("json({ strict: true }) accepts objects and arrays only", async () => {
    const app = appWith(json({ strict: true }));
    expect((await send(app, post("1"))).status).toBe(400);
    expect((await send(app, post(" [1]"))).status).toBe(200);
    expect((await send(appWith(json()), post("1"))).status).toBe(200);
  });

  it("json({ reviver }) is applied", async () => {
    const app = appWith(json({ reviver: (key, value) => (key === "a" ? 9 : value) }));
    expect(await (await send(app, post('{"a":1}'))).json()).toEqual({ body: { a: 9 } });
  });
});

describe("rateLimit", () => {
  const statuses = async (app: App, n: number, init?: RequestInit) => {
    const all: number[] = [];
    for (let i = 0; i < n; i++) all.push((await send(app, init)).status);
    return all;
  };

  it("limit is another name for max", async () => {
    expect(await statuses(appWith(rateLimit({ limit: 2 })), 3)).toEqual([200, 200, 429]);
  });

  it("max and limit may be functions, async too", async () => {
    expect(await statuses(appWith(rateLimit({ max: () => 1 })), 2)).toEqual([200, 429]);
    expect(await statuses(appWith(rateLimit({ limit: async (req) => (req.get("x-vip") ? 3 : 1) })), 2)).toEqual([200, 429]);
    expect(await statuses(appWith(rateLimit({ limit: async (req) => (req.get("x-vip") ? 3 : 1) })), 4, { headers: { "x-vip": "1" } }))
      .toEqual([200, 200, 200, 429]);
  });

  it("refuses a limit that is not a number", async () => {
    expect(() => rateLimit({ max: NaN })).toThrow(TypeError);
    expect(() => rateLimit({ max: "5" as any })).toThrow(TypeError);
    expect(await statuses(appWith(rateLimit({ max: (() => undefined) as any })), 1)).toEqual([500]);
  });

  it("skip and keyGenerator may be async", async () => {
    expect(await statuses(appWith(rateLimit({ max: 1, skip: async () => false })), 2)).toEqual([200, 429]);
    expect(await statuses(appWith(rateLimit({ max: 1, skip: async () => true })), 2)).toEqual([200, 200]);
    expect(await statuses(appWith(rateLimit({ max: 1, keyGenerator: async () => "one" })), 2)).toEqual([200, 429]);
  });

  it("handler answers instead", async () => {
    const app = appWith(rateLimit({ max: 1, handler: (_req, res, _next, options) => res.status(418).send(`over ${options.limit}`) }));
    await send(app);
    const response = await send(app);
    expect(response.status).toBe(418);
    expect(await response.text()).toBe("over 1");
  });

  it("message and statusCode may be functions", async () => {
    const app = appWith(rateLimit({ max: 0, message: async (req: any) => ({ slow: req.path }), statusCode: () => 503 } as any));
    const response = await send(app);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ slow: "/" });
  });

  it("skipFailedRequests and skipSuccessfulRequests take the hit back", async () => {
    const build = (options: object) => {
      const app = bunway();
      app.use(rateLimit({ max: 1, ...options }));
      app.get("/ok", (_req, res) => res.send("ok"));
      app.get("/bad", (_req, res) => res.status(400).send("bad"));
      return app;
    };
    const run = async (app: App, path: string) => {
      const { status } = await send(app, {}, path);
      await Bun.sleep(5);
      return status;
    };
    const login = build({ skipSuccessfulRequests: true });
    expect([await run(login, "/ok"), await run(login, "/ok"), await run(login, "/bad"), await run(login, "/ok")]).toEqual([200, 200, 400, 429]);
    const failed = build({ skipFailedRequests: true });
    expect([await run(failed, "/bad"), await run(failed, "/bad"), await run(failed, "/ok"), await run(failed, "/bad")]).toEqual([400, 400, 200, 429]);
    const custom = build({ skipSuccessfulRequests: true, requestWasSuccessful: () => false });
    expect([await run(custom, "/ok"), await run(custom, "/ok")]).toEqual([200, 429]);
  });

  it("sends the standard headers", async () => {
    const headers = async (options: object) => (await send(appWith(rateLimit({ limit: 5, windowMs: 60_000, ...options })))).headers;
    const six = await headers({ standardHeaders: true, legacyHeaders: false });
    expect(six.get("x-ratelimit-limit")).toBeNull();
    expect(six.get("ratelimit-policy")).toBe("5;w=60");
    expect([six.get("ratelimit-limit"), six.get("ratelimit-remaining"), six.get("ratelimit-reset")]).toEqual(["5", "4", "60"]);
    const seven = await headers({ standardHeaders: "draft-7" });
    expect(seven.get("ratelimit")).toBe("limit=5, remaining=4, reset=60");
    const eight = await headers({ standardHeaders: "draft-8", identifier: "api" });
    expect(eight.get("ratelimit")).toBe('"api"; r=4; t=60');
    expect(eight.get("ratelimit-policy")).toMatch(/^"api"; q=5; w=60; pk=:[\w+/=]+:$/);
    expect((await headers({ standardHeaders: "draft-8" })).get("ratelimit")).toBe('"5-in-1min"; r=4; t=60');
    expect(() => rateLimit({ standardHeaders: "draft-9" as any })).toThrow(TypeError);
  });

  it("puts the state on the request", async () => {
    const app = bunway();
    app.use(rateLimit({ limit: 5 }), rateLimit({ limit: 9, requestPropertyName: "other" }));
    app.get("/", (req, res) => res.json([(req as any).rateLimit, (req as any).other]));
    const [first, other] = await (await send(app)).json();
    expect(first).toMatchObject({ limit: 5, used: 1, remaining: 4, key: "127.0.0.1" });
    expect(other.limit).toBe(9);
  });

  it("works with stores written for express-rate-limit", async () => {
    const hits = new Map<string, number>();
    let windowMs = 0;
    const store = {
      init: (options: { windowMs: number }) => { windowMs = options.windowMs; },
      increment: async (key: string) => {
        hits.set(key, (hits.get(key) ?? 0) + 1);
        return { totalHits: hits.get(key)!, resetTime: new Date(Date.now() + 1000) };
      },
      decrement: async (key: string) => { hits.set(key, hits.get(key)! - 1); },
      resetKey: async (key: string) => { hits.delete(key); },
    };
    const app = appWith(rateLimit({ max: 1, windowMs: 5000, store }));
    expect(windowMs).toBe(5000);
    expect(await statuses(app, 2)).toEqual([200, 429]);
  });

  describe("a store that fails", () => {
    const failing = {
      "rejects": { increment: async () => { throw new Error("down"); } },
      "throws": { increment: () => { throw new Error("down"); } },
      "gives nonsense": { increment: async () => undefined as any },
    };
    for (const [name, store] of Object.entries(failing)) {
      it(`${name}: requests pass, or fail with passOnStoreError: false`, async () => {
        const app = appWith(rateLimit({ max: 0, store: store as any }));
        app.set("logger", { info() {}, warn() {}, error() {} });
        expect((await send(app)).status).toBe(200);
        expect((await send(appWith(rateLimit({ max: 0, store: store as any, passOnStoreError: false })))).status).toBe(500);
      });
    }
  });

  it("resetKey() forgives one client", async () => {
    const limiter = rateLimit({ max: 1 });
    const app = appWith(limiter);
    expect(await statuses(app, 2)).toEqual([200, 429]);
    await limiter.resetKey("127.0.0.1");
    expect(await statuses(app, 1)).toEqual([200]);
  });
});

describe("cors", () => {
  const from = (origin: string, extra: Record<string, string> = {}, method = "GET") => ({ method, headers: { origin, ...extra } });
  const preflight = (origin: string) => from(origin, { "access-control-request-method": "PUT" }, "OPTIONS");
  const allowed = async (options: any, origin = "http://a.test") => (await send(appWith(cors(options)), from(origin))).headers.get("access-control-allow-origin");

  it("origin may answer through a callback", async () => {
    const list = ["http://a.test"];
    const option = { origin: (origin: string, callback: any) => { setTimeout(() => callback(null, list.includes(origin)), 1); } };
    expect(await allowed(option)).toBe("http://a.test");
    expect(await allowed(option, "http://b.test")).toBeNull();
    expect(await allowed({ origin: (_origin: string, callback: any) => callback(null, ["http://a.test", /c\.test$/]) }, "http://c.test")).toBe("http://c.test");
    expect(await allowed({ origin: (_origin: string, callback: any) => callback(null, "http://z.test") })).toBe("http://z.test");
  });

  it("an error in the callback goes to the error handler", async () => {
    const app = appWith(cors({ origin: (_origin: any, callback: any) => callback(Object.assign(new Error("Not allowed"), { status: 403 })) }));
    expect((await send(app, from("http://a.test"))).status).toBe(403);
  });

  it("origin may return its answer, and still gets the request", async () => {
    expect(await allowed({ origin: (origin: string, req: any) => (req.path === "/" && req.get("origin") === origin ? origin : false) })).toBe("http://a.test");
    expect(await allowed({ origin: async (origin: string) => origin })).toBe("http://a.test");
    expect(await allowed({ origin: () => true })).toBe("http://a.test");
    expect(await allowed({ origin: () => false })).toBeNull();
  });

  it("takes a function that gives the options for each request", async () => {
    const delegate = (req: any, callback: any) => callback(null, { origin: req.get("x-open") ? "*" : "http://a.test" });
    const app = appWith(cors(delegate));
    expect((await send(app, from("http://b.test"))).headers.get("access-control-allow-origin")).toBeNull();
    expect((await send(app, from("http://b.test", { "x-open": "1" }))).headers.get("access-control-allow-origin")).toBe("*");
    const failing = appWith(cors((_req: any, callback: any) => callback(new Error("no"))));
    failing.set("env", "test");
    expect((await send(failing, from("http://b.test"))).status).toBe(500);
  });

  it("lists may be text", async () => {
    const app = appWith(cors({ methods: "GET,PUT", allowedHeaders: "X-A,X-B", exposedHeaders: "X-C" }));
    const { headers } = await send(app, preflight("http://a.test"));
    expect(headers.get("access-control-allow-methods")).toBe("GET,PUT");
    expect(headers.get("access-control-allow-headers")).toBe("X-A,X-B");
    expect((await send(app, from("http://a.test"))).headers.get("access-control-expose-headers")).toBe("X-C");
  });

  it("optionsSuccessStatus sets the preflight status", async () => {
    expect((await send(appWith(cors({ optionsSuccessStatus: 200 })), preflight("http://a.test"))).status).toBe(200);
    expect((await send(appWith(cors({ origin: "http://a.test", optionsSuccessStatus: 200 })), preflight("http://a.test"))).status).toBe(200);
  });
});

describe("helmet", () => {
  const headers = async (options: any) => (await send(appWith(helmet(options)))).headers;
  const csp = async (contentSecurityPolicy: any) => (await headers({ contentSecurityPolicy })).get("content-security-policy");

  it("accepts camelCase directives", async () => {
    expect(await csp({ directives: { defaultSrc: ["'self'"], "img-src": "data:", upgradeInsecureRequests: [] } }))
      .toBe("default-src 'self'; img-src data:; upgrade-insecure-requests");
  });

  it("refuses the same directive twice", () => {
    expect(() => helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], "default-src": ["*"] } } })).toThrow("default-src");
  });

  it("calls functions for each request", async () => {
    const app = bunway();
    app.set("env", "test");
    app.use((_req, res, next) => { res.locals.nonce = crypto.randomUUID(); next(); });
    app.use(helmet({ contentSecurityPolicy: { directives: { scriptSrc: ["'self'", (_req: any, res: any) => `'nonce-${res.locals.nonce}'`] } } }));
    app.get("/", (_req, res) => res.send(res.locals.nonce));
    for (let i = 0; i < 2; i++) {
      const response = await send(app);
      expect(response.headers.get("content-security-policy")).toBe(`script-src 'self' 'nonce-${await response.text()}'`);
    }
  });

  it("does not let a function add directives", async () => {
    const app = appWith(helmet({ contentSecurityPolicy: { directives: { scriptSrc: [() => "x; script-src *"] } } }));
    expect((await send(app)).status).toBe(500);
  });

  it("useDefaults adds to the default policy, null removes from it", async () => {
    const policy = await csp({ useDefaults: true, directives: { scriptSrc: ["cdn.test"], upgradeInsecureRequests: null } });
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("script-src cdn.test");
    expect(policy).not.toContain("upgrade-insecure-requests");
    expect(policy!.match(/script-src /g)).toHaveLength(1);
  });

  it("knows the newer option names", async () => {
    const off = await headers({
      strictTransportSecurity: false, xFrameOptions: false, xContentTypeOptions: false, xDnsPrefetchControl: false,
      xDownloadOptions: false, xPermittedCrossDomainPolicies: false, xPoweredBy: false, xXssProtection: false,
    });
    for (const name of ["strict-transport-security", "x-frame-options", "x-content-type-options", "x-dns-prefetch-control",
      "x-download-options", "x-permitted-cross-domain-policies", "x-powered-by", "x-xss-protection"]) expect(off.get(name)).toBeNull();
    const set = await headers({ strictTransportSecurity: { maxAge: 5 }, xFrameOptions: { action: "deny" } });
    expect(set.get("strict-transport-security")).toBe("max-age=5; includeSubDomains");
    expect(set.get("x-frame-options")).toBe("DENY");
    expect(() => helmet({ hsts: false, strictTransportSecurity: true })).toThrow("strictTransportSecurity");
  });

  it("each header is also available on its own", async () => {
    const { headers } = await send(appWith(helmet.hsts({ maxAge: 5 }), helmet.contentSecurityPolicy({ directives: { defaultSrc: "'none'" } })));
    expect(headers.get("strict-transport-security")).toBe("max-age=5; includeSubDomains");
    expect(headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(headers.get("x-frame-options")).toBeNull();
    expect(helmet.contentSecurityPolicy.getDefaultDirectives()["object-src"]).toEqual(["'none'"]);
  });

  it("permissionsPolicy writes the header", async () => {
    expect((await headers({})).get("permissions-policy")).toBeNull();
    const policy = await headers({ permissionsPolicy: { features: { camera: [], geolocation: ["self", "https://maps.test"], displayCapture: "*" } } });
    expect(policy.get("permissions-policy")).toBe('camera=(), geolocation=(self "https://maps.test"), display-capture=*');
  });
});

describe("unknown options", () => {
  const env = process.env.NODE_ENV;
  let warn: ReturnType<typeof spyOn>;
  beforeEach(() => { warn = spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { process.env.NODE_ENV = env; warn.mockRestore(); });

  it("are reported in development", () => {
    process.env.NODE_ENV = "development";
    cors({ orgin: "http://a.test" } as any);
    expect(warn.mock.calls.map(([message]: any) => message)).toEqual(['cors(): unknown option "orgin" is ignored']);
  });

  it("are not reported in production, and known ones never", () => {
    process.env.NODE_ENV = "production";
    cors({ orgin: "http://a.test" } as any);
    process.env.NODE_ENV = "development";
    rateLimit({ limit: 1, windowMs: 1000 });
    helmet({ hsts: false });
    json({ limit: 1 });
    expect(warn).not.toHaveBeenCalled();
  });
});

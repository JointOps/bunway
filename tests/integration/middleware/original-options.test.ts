// Options of the packages these middlewares are modelled on
import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bunway, compression, cookieParser, csrf, detectLanguage, errorHandler, hpp, ipFilter, jwt, jwtSign, logger, MemoryStore, methodOverride,
  originCheck, passport, fromExpressStore, serverTiming, serveStatic, session, trailingSlash, upload, urlencoded, json,
} from "../../../src";
import { serve } from "../../utils/serve";

type App = ReturnType<typeof bunway>;
const send = (app: App, init: RequestInit = {}, path = "/") => app.handle(new Request("http://localhost" + path, init));

function build(setup: (app: App) => void): App {
  const app = bunway();
  app.set("env", "test");
  setup(app);
  return app;
}

describe("serveStatic", () => {
  const get = async (options: object, headers: Record<string, string> = {}) =>
    send(build((app) => app.use(serveStatic(".", options))), { headers }, "/package.json");

  it("setHeaders can change headers for a file", async () => {
    const seen: unknown[] = [];
    const response = await get({ setHeaders: (res: any, path: string, stat: any) => { res.set("Cache-Control", "no-store"); seen.push(path, stat.size); } });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(seen[0]).toEndWith("/package.json");
    expect(seen[1]).toBeGreaterThan(0);
  });

  it("cacheControl and acceptRanges can be turned off", async () => {
    const { headers } = await get({ cacheControl: false, acceptRanges: false });
    expect(headers.get("cache-control")).toBeNull();
    expect(headers.get("accept-ranges")).toBeNull();
  });

  it("maxAge may be text", async () => {
    expect((await get({ maxAge: "1d" })).headers.get("cache-control")).toBe("max-age=86400");
    expect((await get({ maxAge: "2 hours", immutable: true })).headers.get("cache-control")).toBe("max-age=7200, immutable");
    expect(() => serveStatic(".", { maxAge: "soon" })).toThrow(TypeError);
  });
});

describe("session", () => {
  const cookieOf = (response: Response) => response.headers.get("set-cookie");
  const appOf = (options: object, handler: (req: any, res: any) => void = (_req, res) => res.end()) =>
    build((app) => { app.use(session({ secret: "s", ...options })); app.get("/", handler); });

  it("sends the cookie's domain, and clears with it", async () => {
    expect(cookieOf(await send(appOf({ cookie: { domain: "example.com" } })))).toContain("Domain=example.com");
    const out = appOf({ cookie: { domain: "example.com" }, saveUninitialized: false }, (req, res) => req.session.destroy(() => res.end()));
    expect(cookieOf(await send(out))).toContain("Domain=example.com");
  });

  it("key is another name for name", async () => {
    expect(cookieOf(await send(appOf({ key: "sid" })))).toStartWith("sid=");
  });

  it("secure: \"auto\" follows the connection, and proxy decides what to believe", async () => {
    const https = { headers: { "x-forwarded-proto": "https" } };
    const secure = async (options: object, init?: RequestInit) => cookieOf(await send(appOf({ cookie: { secure: "auto" }, ...options }), init))!.includes("Secure");
    expect(await secure({}, https)).toBe(false);
    expect(await secure({ proxy: true }, https)).toBe(true);
    expect(await secure({ proxy: true })).toBe(false);
  });

  it("unset: \"destroy\" removes the session when req.session is set to null", async () => {
    for (const [unset, size] of [["destroy", 0], ["keep", 1]] as const) {
      const store = new MemoryStore();
      const app = appOf({ store, unset }, (req, res) => { if (req.query.out) req.session = null; else req.session.user = 1; res.end(); });
      const cookie = cookieOf(await send(app))!.split(";")[0]!;
      await send(app, { headers: { cookie } }, "/?out=1");
      await Bun.sleep(5);
      expect(store.size).toBe(size);
    }
    expect(() => session({ secret: "s", unset: "never" as any })).toThrow(TypeError);
  });

  it("req.session.cookie.maxAge changes the cookie and the time in the store", async () => {
    let stored: number | undefined;
    const store = new MemoryStore();
    const set = store.set.bind(store);
    store.set = (sid, data, maxAge) => { stored = maxAge; return set(sid, data, maxAge); };
    const app = appOf({ store }, (req, res) => {
      if (req.query.remember) req.session.cookie.maxAge = 30 * 86_400_000;
      res.json(req.session.cookie.originalMaxAge);
    });
    const response = await send(app, {}, "/?remember=1");
    expect(cookieOf(response)).toContain("Max-Age=2592000");
    await Bun.sleep(5);
    expect(stored).toBe(30 * 86_400_000);
    const next = await send(app, { headers: { cookie: cookieOf(response)!.split(";")[0]! } });
    expect(await next.json()).toBe(30 * 86_400_000);
  });

  it("req.session.cookie.expires = false makes a cookie for this browser session", async () => {
    const app = appOf({}, (req, res) => { req.session.cookie.expires = false; res.end(); });
    const cookie = cookieOf(await send(app))!;
    expect(cookie).not.toContain("Max-Age");
    expect(cookie).not.toContain("Expires");
  });

  it("gives express-session stores the cookie they read the lifetime from", async () => {
    let saved: any;
    const store = fromExpressStore({
      get: (_sid, cb) => cb(null, saved),
      set: (_sid, data, cb) => { saved = structuredClone(data); cb?.(); },
      destroy: (_sid, cb) => cb?.(),
    });
    const app = appOf({ store, cookie: { maxAge: 5000 } }, (req, res) => { req.session.a = 1; res.json(Object.keys(req.session)); });
    const cookie = cookieOf(await send(app))!.split(";")[0]!;
    await Bun.sleep(5);
    expect(saved.cookie.originalMaxAge).toBe(5000);
    expect(new Date(saved.cookie.expires).getTime()).toBeGreaterThan(Date.now());
    const second = await send(app, { headers: { cookie } });
    expect(second.status).toBe(200);
    expect(await second.json()).toContain("a");
  });
});

describe("passport", () => {
  const failing = { serializeUser: (_user: any, _req: any, done: any) => done(null, 1), deserializeUser() {}, authenticate: () => () => {} };
  const store = () => { const memory = new MemoryStore(); memory.set = async () => { throw new Error("store down"); }; return memory; };

  it("await req.login() fails when the session cannot be saved", async () => {
    const app = build((app) => {
      app.set("logger", { info() {}, warn() {}, error() {} });
      app.use(session({ secret: "s", store: store(), saveUninitialized: false }), passport.initialize(failing as any));
      app.get("/", async (req, res) => { await req.login({ id: 1 } as any); res.send("logged in"); });
      app.get("/callback", (req: any, res) => { req.login({ id: 1 }, (err: any) => res.send(err.message)); });
    });
    expect((await send(app)).status).toBe(500);
    expect(await (await send(app, {}, "/callback")).text()).toBe("store down");
  });
});

describe("logger", () => {
  const line = async (format: any, init: RequestInit = {}) => {
    let out = "";
    const app = build((app) => {
      app.use(logger(format, { stream: { write: (text) => { out += text; } } }));
      app.get("/", (_req, res) => { res.set("x-b", "2"); res.send("hello"); });
    });
    await send(app, init);
    await Bun.sleep(5);
    return out.trim();
  };

  it("custom tokens and formats", async () => {
    logger.token("tenant", (req, _res, arg) => `${req.get("x-tenant")}/${arg}`);
    logger.token("nothing", () => undefined);
    logger.format("mine", ":method :tenant[eu] :nothing");
    expect(await line("mine", { headers: { "x-tenant": "acme" } })).toBe("GET acme/eu -");
    logger.format("fn", (tokens, req, res) => [tokens.method!(req, res), tokens.status!(req, res), tokens.res!(req, res, "x-b")].join(" "));
    expect(await line("fn")).toBe("GET 200 2");
  });

  it("header, date and time tokens take an argument", async () => {
    expect(await line(":req[x-a] :res[x-b] :res[nope]", { headers: { "x-a": "1" } })).toBe("1 2 -");
    expect(await line(":date[iso]")).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(await line(":date[web]")).toEndWith("GMT");
    expect(await line(":response-time[0] :total-time[1]")).toMatch(/^\d+ \d+\.\d$/);
  });

  it("format functions may use tokens as morgan passes them, and skip a line", async () => {
    expect(await line((tokens: any, req: any, res: any) => `${tokens["response-time"](req, res)} ms`)).toMatch(/^[\d.]+ ms$/);
    expect(await line(() => null)).toBe("");
  });

  it("compile() gives a format function", async () => {
    expect(await line(logger.compile(":method!"))).toBe("GET!");
  });
});

describe("jwt", () => {
  const secret = "k";
  const auth = (payload: object, key = secret) => ({ headers: { authorization: `Bearer ${jwtSign(payload as any, key)}` } });

  it("unless() leaves paths open", async () => {
    const app = build((app) => {
      app.use(jwt({ secret }).unless({ path: ["/login", /^\/public\//, { url: "/items", methods: ["GET"] }], ext: ".css", method: "OPTIONS" }));
      app.all("/{*rest}", (_req, res) => res.send("in"));
    });
    const status = async (path: string, method = "GET") => (await send(app, { method }, path)).status;
    expect([await status("/login"), await status("/public/a"), await status("/items"), await status("/a.css"), await status("/x", "OPTIONS")]).toEqual([200, 200, 200, 200, 200]);
    expect([await status("/"), await status("/login/x"), await status("/items", "POST"), await status("/LOGIN?/login")]).toEqual([401, 401, 401, 401]);
    const custom = build((app) => { app.use(jwt({ secret }).unless(async (req) => req.path === "/open")); app.get("/{*p}", (_q, res) => res.send("in")); });
    expect([(await send(custom, {}, "/open")).status, (await send(custom)).status]).toEqual([200, 401]);
  });

  it("onExpired decides about expired tokens, and only about those", async () => {
    const app = build((app) => {
      app.use(jwt({ secret, onExpired: (_req, err) => { if (Date.now() - err.expiredAt.getTime() > 60_000) throw err; } }));
      app.get("/", (req, res) => res.json(req.auth));
    });
    const now = Math.floor(Date.now() / 1000);
    expect((await send(app, auth({ sub: "a", exp: now - 10 }))).status).toBe(200);
    expect((await send(app, auth({ sub: "a", exp: now - 100 }))).status).toBe(401);
    expect((await send(app, auth({ sub: "a", exp: now - 10 }, "other"))).status).toBe(401);
    const strict = build((app) => { app.use(jwt({ secret, issuer: "me", onExpired: () => {} })); app.get("/", (_req, res) => res.end()); });
    expect((await send(strict, auth({ iss: "you", exp: now - 10 }))).status).toBe(401);
  });

  it("errors carry the name and code of express-jwt", async () => {
    const seen: unknown[] = [];
    const app = build((app) => {
      app.use(jwt({ secret }));
      app.use((err: any, _req: any, res: any, _next: any) => { seen.push(err.name, err.code); res.status(err.status).end(); });
    });
    await send(app);
    await send(app, auth({}, "other"));
    expect(seen).toEqual(["UnauthorizedError", "credentials_required", "UnauthorizedError", "invalid_token"]);
  });
});

describe("csrf", () => {
  const secret = "s";
  const appOf = (options: object) => build((app) => {
    app.use(csrf({ secret, ...options }));
    app.get("/", (req, res) => res.send(req.csrfToken()));
    app.post("/", (_req, res) => res.send("done"));
  });
  const token = async (app: App, headers = {}) => {
    const response = await send(app, { headers });
    return { cookie: response.headers.get("set-cookie")!.split(";")[0]!, "x-csrf-token": await response.text() };
  };

  it("getSessionIdentifier ties the token to a session", async () => {
    const app = appOf({ getSessionIdentifier: (req: any) => req.get("x-session") });
    const headers = await token(app, { "x-session": "1" });
    expect((await send(app, { method: "POST", headers: { ...headers, "x-session": "1" } })).status).toBe(200);
    expect((await send(app, { method: "POST", headers: { ...headers, "x-session": "2" } })).status).toBe(403);
  });

  it("skipCsrfProtection, errorConfig, ignoredMethods, getCsrfTokenFromRequest", async () => {
    expect((await send(appOf({ skipCsrfProtection: (req: any) => req.path === "/" }), { method: "POST" })).status).toBe(200);
    const custom = await send(appOf({ errorConfig: { statusCode: 418, message: "no token", code: "X" } }), { method: "POST" });
    expect([custom.status, await custom.json()]).toEqual([418, { error: "no token" }]);
    expect((await send(appOf({ ignoredMethods: ["POST"] }), { method: "POST" })).status).toBe(200);
    const app = appOf({ getCsrfTokenFromRequest: (req: any) => req.get("x-mine") });
    const { cookie, "x-csrf-token": value } = await token(app);
    expect((await send(app, { method: "POST", headers: { cookie, "x-mine": value } })).status).toBe(200);
    expect((await send(app, { method: "POST", headers: { cookie, "x-csrf-token": value } })).status).toBe(403);
  });
});

describe("originCheck", () => {
  const app = build((app) => {
    app.use(originCheck({ origin: ["https://app.test", /\.trusted\.test$/] }));
    app.all("/", (_req, res) => res.send("ok"));
  });
  const status = async (headers: Record<string, string>, method = "POST") => (await send(app, { method, headers: { host: "localhost", ...headers } })).status;

  it("lets the same origin and clients that are no browser through", async () => {
    expect(await status({})).toBe(200);
    expect(await status({ "sec-fetch-site": "same-origin", origin: "http://localhost" })).toBe(200);
    expect(await status({ "sec-fetch-site": "none" })).toBe(200);
    expect(await status({ origin: "http://localhost" })).toBe(200);
  });

  it("refuses other sites unless they are listed", async () => {
    expect(await status({ "sec-fetch-site": "cross-site", origin: "https://evil.test" })).toBe(403);
    expect(await status({ "sec-fetch-site": "same-site", origin: "https://other.localhost" })).toBe(403);
    expect(await status({ origin: "https://evil.test" })).toBe(403);
    expect(await status({ origin: "null" })).toBe(403);
    expect(await status({ "sec-fetch-site": "cross-site", origin: "https://app.test" })).toBe(200);
    expect(await status({ origin: "https://a.trusted.test" })).toBe(200);
    expect(await status({ "sec-fetch-site": "cross-site", origin: "https://evil.test" }, "GET")).toBe(200);
  });

  it("sees through methodOverride()", async () => {
    const app = build((app) => { app.use(methodOverride(), originCheck()); app.all("/", (_req, res) => res.send("ok")); });
    expect((await send(app, { method: "POST", headers: { origin: "https://evil.test", "x-http-method-override": "GET" } })).status).toBe(403);
  });
});

describe("hpp", () => {
  const form = (body: string) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
  const appOf = (options: object) => build((app) => {
    app.use(urlencoded({ extended: true }), json(), hpp(options));
    app.post("/", (req, res) => res.json(req.body));
  });

  it("reduces nested values", async () => {
    expect(await (await send(appOf({}), form("a[b]=1&a[b]=2&c=1&c=2"))).json()).toEqual({ a: { b: "2" }, c: "2" });
    expect(await (await send(appOf({ whitelist: ["a[b]"] }), form("a[b]=1&a[b]=2"))).json()).toEqual({ a: { b: ["1", "2"] } });
    expect(await (await send(appOf({ whitelist: "a" }), form("a[b]=1&a[b]=2"))).json()).toEqual({ a: { b: ["1", "2"] } });
  });

  it("checkBodyOnlyForContentType leaves other bodies alone", async () => {
    const app = appOf({ checkBodyOnlyForContentType: "urlencoded" });
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: '{"tags":["a","b"]}' };
    expect(await (await send(app, init)).json()).toEqual({ tags: ["a", "b"] });
    expect(await (await send(app, form("c=1&c=2"))).json()).toEqual({ c: "2" });
  });
});

describe("methodOverride", () => {
  const appOf = (...args: any[]) => build((app) => {
    app.use(methodOverride(...args));
    app.all("/", (req, res) => res.send(req.method));
  });

  it("takes the getter first, as the package does", async () => {
    expect(await (await send(appOf("_method"), { method: "POST" }, "/?_method=DELETE")).text()).toBe("DELETE");
    expect(await (await send(appOf((req: any) => req.get("x-m")), { method: "POST", headers: { "x-m": "PUT" } })).text()).toBe("PUT");
  });

  it("methods says which requests may be changed", async () => {
    expect(await (await send(appOf("_method"), {}, "/?_method=DELETE")).text()).toBe("GET");
    expect(await (await send(appOf("_method", { methods: ["GET", "POST"] }), {}, "/?_method=DELETE")).text()).toBe("DELETE");
    expect(await (await send(appOf("_method", { methods: null }), { method: "PATCH" }, "/?_method=DELETE")).text()).toBe("DELETE");
  });
});

describe("errorHandler", () => {
  const appOf = (options: object, env?: string) => build((app) => {
    if (env) app.set("env", env);
    app.set("logger", { info() {}, warn() {}, error() {} });
    app.get("/", () => { throw new Error("secret"); });
    app.use(errorHandler(options));
  });

  it("follows the app's env", async () => {
    expect(await (await send(appOf({}, "production"))).json()).toEqual({ error: "Internal Server Error" });
    expect((await (await send(appOf({}, "development"))).json()).error).toBe("secret");
  });

  it("log receives the error and its text", async () => {
    const seen: any[] = [];
    await send(appOf({ log: (err: any, text: string, req: any, res: any) => seen.push(err.message, text.includes("secret"), req.method, res.statusCode) }));
    expect(seen.slice(0, 3)).toEqual(["secret", true, "GET"]);
  });
});

describe("upload", () => {
  const files = (n: number, name = "f") => { const form = new FormData(); for (let i = 0; i < n; i++) form.append(name, new Blob(["data" + i]), `${i}.txt`); return { method: "POST", body: form }; };

  it("fields() without maxCount keeps the normal limit", async () => {
    const app = build((app) => { app.post("/", upload.fields([{ name: "f" }]), (req: any, res) => res.json(req.files.f.length)); });
    expect(await (await send(app, files(10))).json()).toBe(10);
    expect((await send(app, files(11))).status).toBe(413);
  });

  it("dest stores on disk", async () => {
    const dest = mkdtempSync(join(tmpdir(), "bunway-"));
    try {
      const app = build((app) => { app.post("/", upload({ dest }).single("f"), (req, res) => res.json({ path: req.file!.path, buffer: req.file!.buffer ?? null })); });
      const { path, buffer } = await (await send(app, files(1))).json();
      expect(path).toStartWith(dest);
      expect(buffer).toBeNull();
      expect(await Bun.file(path).text()).toBe("data0");
    } finally {
      rmSync(dest, { recursive: true });
    }
  });

  it("works with storage engines written for multer", async () => {
    const removed: string[] = [];
    const storage = {
      _handleFile(_req: any, file: any, cb: any) {
        const chunks: Buffer[] = [];
        file.stream.on("data", (chunk: Buffer) => chunks.push(chunk));
        file.stream.on("end", () => cb(null, { location: "s3://" + file.originalname, size: Buffer.concat(chunks).length }));
        file.stream.on("error", cb);
      },
      _removeFile(_req: any, file: any, cb: any) { removed.push(file.location); cb(null); },
    };
    const app = build((app) => {
      app.post("/", upload({ storage }).any(), (req: any, res) => res.json(req.files));
      app.post("/one", upload({ storage }).single("f"), (_req, res) => res.end());
    });
    expect(await (await send(app, files(1))).json()).toMatchObject([{ originalname: "0.txt", location: "s3://0.txt", size: 5 }]);
    const mixed = files(1);
    (mixed.body as FormData).append("other", new Blob(["x"]), "x.txt");
    expect((await send(app, mixed, "/one")).status).toBe(400);
    expect(removed).toEqual(["s3://0.txt"]);
  });
});

describe("ipFilter", () => {
  const appOf = (options: any) => build((app) => { app.set("trust proxy", true); app.use(ipFilter(options)); app.get("/", (_req, res) => res.send("in")); });
  const status = async (options: any, ip: string) => (await send(appOf(options), { headers: { "x-forwarded-for": ip } })).status;

  it("allows and denies addresses and ranges", async () => {
    expect(await status({ allow: ["10.0.0.0/8", "2001:db8::/32"] }, "10.1.2.3")).toBe(200);
    expect(await status({ allow: ["10.0.0.0/8", "2001:db8::/32"] }, "2001:db8::5")).toBe(200);
    expect(await status({ allow: ["10.0.0.0/8", "2001:db8::/32"] }, "2001:db9::5")).toBe(403);
    expect(await status({ allow: ["10.0.0.0/8"] }, "::ffff:10.1.2.3")).toBe(200);
    expect(await status({ deny: ["203.0.113.7"] }, "::ffff:203.0.113.7")).toBe(403);
    expect(await status({ deny: ["192.0.2.7"] }, "192.0.2.7")).toBe(403);
    expect(await status({ deny: ["192.0.2.7"] }, "192.0.2.8")).toBe(200);
    expect(await status({ allow: ["10.0.0.0/8"], deny: ["10.0.0.5"] }, "10.0.0.5")).toBe(403);
    expect(await status({ allow: ["loopback"] }, "127.9.9.9")).toBe(200);
    expect(await status({ allow: ["10.0.0.0/8"] }, "garbage")).toBe(403);
    expect(await status({ deny: ["10.0.0.0/8"] }, "garbage")).toBe(403);
  });

  it("refuses entries it cannot read", () => {
    for (const entry of ["10.0.0", "10.0.0.0/33", "host.test", "::1/129", "10.0.0.0/8/8"]) expect(() => ipFilter({ deny: [entry] })).toThrow(TypeError);
    expect(() => ipFilter({})).toThrow(TypeError);
  });
});

describe("trust proxy", () => {
  it("understands IPv6 ranges and lists in one string", async () => {
    const ip = async (trust: any) => {
      const app = build((app) => { app.set("trust proxy", trust); app.get("/", (req, res) => res.send(req.ip)); });
      return (await send(app, { headers: { "x-forwarded-for": "192.0.2.1, 2001:db8::1" } })).text();
    };
    expect(await ip("2001:db8::/32")).toBe("192.0.2.1");
    expect(await ip("loopback, 2001:db8::1")).toBe("192.0.2.1");
    expect(await ip(["2001:db9::/32"])).toBe("2001:db8::1");
  });
});

describe("serverTiming", () => {
  it("sends the metrics and the total", async () => {
    const app = build((app) => {
      app.use(serverTiming());
      app.get("/", async (_req, res) => {
        res.setMetric("cache", 23.2, 'a "hit"');
        res.startTime("db", "Query");
        await Bun.sleep(5);
        res.endTime("db");
        res.send("x");
      });
      app.get("/stream", (_req, res) => { res.write("a"); res.end(); });
    });
    const header = (await send(app)).headers.get("server-timing")!;
    expect(header).toMatch(/^cache;desc="a \\"hit\\"";dur=23\.2, db;desc="Query";dur=[\d.]+, total;desc="Total";dur=[\d.]+$/);
    expect((await send(app, {}, "/stream")).headers.get("server-timing")).toContain("total");
  });

  it("is off in production unless enabled, and the methods stay", async () => {
    const appOf = (options: object) => build((app) => { app.set("env", "production"); app.use(serverTiming(options)); app.get("/", (_req, res) => { res.setMetric("a", 1); res.end(); }); });
    expect((await send(appOf({}))).headers.get("server-timing")).toBeNull();
    expect((await send(appOf({ enabled: true, total: false }))).headers.get("server-timing")).toBe("a;dur=1");
  });
});

describe("trailingSlash", () => {
  const location = async (mode: any, path: string, method = "GET") => {
    const app = build((app) => { app.use(trailingSlash(mode)); app.all("/{*rest}", (_req, res) => res.send("ok")); });
    const response = await send(app, { method }, path);
    return response.status === 200 ? null : [response.status, response.headers.get("location")];
  };

  it("removes or adds it", async () => {
    expect(await location("remove", "/a/b/?q=1/")).toEqual([301, "/a/b?q=1/"]);
    expect(await location("remove", "/")).toBeNull();
    expect(await location("remove", "/a", "GET")).toBeNull();
    expect(await location("add", "/a")).toEqual([301, "/a/"]);
    expect(await location("add", "/a.css")).toBeNull();
    expect(await location("remove", "/a/", "POST")).toBeNull();
  });

  it("never points at another host", async () => {
    expect(await location("remove", "//evil.test/")).toEqual([301, "/evil.test"]);
    expect(await location("add", "//evil.test/a")).toEqual([301, "/evil.test/a/"]);
    expect(await location("remove", "/\\evil.test/")).not.toEqual([301, "/\\evil.test"]);
  });
});

describe("detectLanguage", () => {
  const appOf = (options: object = {}) => build((app) => {
    app.use(detectLanguage({ languages: ["en", "de", "pt-BR"], ...options }));
    app.get("/", (req, res) => res.send(req.language));
  });
  const ask = async (path: string, headers: Record<string, string> = {}, options = {}) => {
    const response = await send(appOf(options), { headers }, path);
    return [await response.text(), response.headers.get("content-language")];
  };

  it("looks at the query, the cookie and the header, in this order", async () => {
    expect(await ask("/")).toEqual(["en", "en"]);
    expect(await ask("/", { "accept-language": "fr, de;q=0.8, en;q=0.5" })).toEqual(["de", "de"]);
    expect(await ask("/", { "accept-language": "de-AT" })).toEqual(["de", "de"]);
    expect(await ask("/", { "accept-language": "pt" })).toEqual(["pt-BR", "pt-BR"]);
    expect(await ask("/", { cookie: "language=de", "accept-language": "en" })).toEqual(["de", "de"]);
    expect(await ask("/?lang=PT-br", { cookie: "language=de" })).toEqual(["pt-BR", "pt-BR"]);
    expect(await ask("/?lang=xx", { cookie: "language=yy" })).toEqual(["en", "en"]);
    expect(await ask("/", {}, { fallback: "de" })).toEqual(["de", "de"]);
    expect(await ask("/?lang=de", {}, { order: ["header"] })).toEqual(["en", "en"]);
  });

  it("tells caches what the answer depends on, and can remember the choice", async () => {
    expect((await send(appOf())).headers.get("vary")).toBe("Accept-Language, Cookie");
    const response = await send(appOf({ remember: true }), {}, "/?lang=de");
    expect(response.headers.get("set-cookie")).toStartWith("language=de;");
    expect(() => detectLanguage({ languages: [] })).toThrow(TypeError);
    expect(() => detectLanguage({ languages: ["en"], fallback: "de" })).toThrow(TypeError);
  });
});

describe("compression", () => {
  const big = "hello world ".repeat(1000);
  const run = async (options: object, handler: (req: any, res: any) => void, accept: string | null = "gzip", init: RequestInit = {}) => {
    const { url } = serve((app) => { app.set("env", "test"); app.use(compression(options)); app.get("/", handler); });
    return fetch(url, { ...init, headers: { ...(accept === null ? { "accept-encoding": "" } : { "accept-encoding": accept }), ...init.headers }, decompress: false } as any);
  };
  const unpack = async (response: Response) => Buffer.from(Bun.gunzipSync(await response.arrayBuffer())).toString();

  it("compresses what res.write() sends, piece by piece", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const response = await run({}, async (_req, res) => { res.type("text"); res.write("first "); res.flush(); await gate; res.end(big); });
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("content-length")).toBeNull();
    expect(response.headers.get("vary")).toContain("Accept-Encoding");
    const reader = response.body!.getReader();
    const chunks = [(await reader.read()).value!];
    expect(chunks[0]!.length).toBeGreaterThan(0); // arrives before the end
    release();
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    expect(Buffer.from(Bun.gunzipSync(Buffer.concat(chunks))).toString()).toBe("first " + big);
  });

  it("compresses buffers and files", async () => {
    const buffer = await run({}, (_req, res) => { res.type("text"); res.send(Buffer.from(big)); });
    expect(await unpack(buffer)).toBe(big);
    const dir = mkdtempSync(join(tmpdir(), "bunway-"));
    writeFileSync(join(dir, "a.txt"), big);
    writeFileSync(join(dir, "a.png"), big);
    try {
      const { url } = serve((app) => {
        app.use(compression());
        app.use("/static", serveStatic(dir));
        app.get("/send", (_req: any, res: any) => res.sendFile(join(dir, "a.txt")));
      });
      const get = (path: string, headers = {}, method = "GET") => fetch(url + path, { method, headers: { "accept-encoding": "gzip", ...headers }, decompress: false } as any);
      for (const path of ["/static/a.txt", "/send"]) {
        const response = await get(path);
        expect(response.headers.get("content-encoding")).toBe("gzip");
        expect(await unpack(response)).toBe(big);
      }
      const png = await get("/static/a.png");
      expect(png.headers.get("content-encoding")).toBeNull();
      expect(await png.text()).toBe(big);
      // A range counts bytes of the file, so it is sent as it is
      const range = await get("/send", { range: "bytes=0-4" });
      expect([range.status, range.headers.get("content-encoding"), await range.text()]).toEqual([206, null, "hello"]);
      const staticRange = await get("/static/a.txt", { range: "bytes=0-4" });
      expect([staticRange.status, staticRange.headers.get("content-encoding"), await staticRange.text()]).toEqual([206, null, "hello"]);
      // The same file has two forms now, so the strong tag must not be used for both
      expect((await get("/static/a.txt")).headers.get("etag")).toStartWith("W/");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("filter gets the request and the response, or the type as before", async () => {
    const seen: any[] = [];
    const response = await run({ threshold: 0, filter: (req: any, res: any) => { seen.push(req.method, res.get("content-type")); return false; } }, (_req, res) => res.send(big));
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(seen).toEqual(["GET", "text/html; charset=utf-8"]);
    const byType = await run({ filter: (type: string) => type.includes("html") }, (_req, res) => res.send(big));
    expect(byType.headers.get("content-encoding")).toBe("gzip");
    expect(compression.filter({} as any, { get: () => "image/png" } as any)).toBe(false);
  });

  it("leaves some answers alone", async () => {
    const encoding = async (handler: any, accept: string | null = "gzip", options = {}) => (await run(options, handler, accept)).headers.get("content-encoding");
    expect(await encoding((_q: any, res: any) => res.send("small"))).toBeNull();
    expect(await encoding((_q: any, res: any) => { res.set("Cache-Control", "no-transform"); res.send(big); })).toBeNull();
    expect(await encoding((_q: any, res: any) => { res.set("Content-Encoding", "zstd"); res.send(big); })).toBe("zstd");
    expect(await encoding((_q: any, res: any) => res.send(big), "gzip;q=0")).toBeNull();
    expect(await encoding((_q: any, res: any) => res.send(big), "br;q=0.1, gzip")).toBe("gzip");
    expect(await encoding((_q: any, res: any) => res.send(big), null)).toBeNull();
    expect(await encoding((_q: any, res: any) => res.send(big), null, { enforceEncoding: "gzip" })).toBe("gzip");
  });

  it("brotli options are used", async () => {
    const { brotliDecompressSync } = await import("node:zlib");
    const response = await run({ brotli: { quality: 1 } }, (_q, res) => res.send(big), "br");
    expect(response.headers.get("content-encoding")).toBe("br");
    expect(brotliDecompressSync(await response.arrayBuffer()).toString()).toBe(big);
    expect((await run({ brotli: false }, (_q, res) => res.send(big), "br, gzip")).headers.get("content-encoding")).toBe("gzip");
  });
});

describe("unknown options of every middleware", () => {
  it("are reported", () => {
    const env = process.env.NODE_ENV;
    const warn = console.warn;
    const seen: string[] = [];
    console.warn = (message: string) => { seen.push(message.split("(")[0]!); };
    process.env.NODE_ENV = "development";
    const typo = { tpyo: 1 } as any;
    try {
      compression(typo); cookieParser(typo); csrf({ secret: "s", ...typo }); detectLanguage({ languages: ["en"], ...typo }); errorHandler(typo);
      hpp(typo); ipFilter({ deny: ["10.0.0.1"], ...typo }); jwt({ secret: "s", ...typo }); logger("dev", typo); methodOverride(typo);
      originCheck(typo); serverTiming(typo); serveStatic(".", typo); session({ secret: "s", ...typo }); upload(typo);
      bunway.requestId(typo); bunway.responseTime(typo); bunway.sse(typo); bunway.timeout(1, typo); bunway.validate({}, typo); bunway.favicon("package.json", typo);
      bunway.tokenVault({ accessSecret: "a".repeat(32), refreshSecret: "b".repeat(32), accessExpiresIn: 1, refreshExpiresIn: 1, ...typo });
    } finally {
      process.env.NODE_ENV = env;
      console.warn = warn;
    }
    expect(seen).toEqual(["compression", "cookieParser", "csrf", "detectLanguage", "errorHandler", "hpp", "ipFilter", "jwt", "logger", "methodOverride",
      "originCheck", "serverTiming", "serveStatic", "session", "upload", "requestId", "responseTime", "sse", "timeout", "validate", "favicon", "tokenVault"]);
  });
});

describe("the last forms of morgan and response-time", () => {
  it("logs :pid", async () => {
    const { bunway, logger } = await import("../../../src");
    const lines: string[] = [];
    const app = bunway();
    app.use(logger(":pid", { stream: { write: (line) => void lines.push(line.trim()) } }));
    app.get("/", (_req, res) => res.send(""));
    await app.handle(new Request("http://localhost/"));
    await Bun.sleep(5);
    expect(lines).toEqual([String(process.pid)]);
  });

  it("gives the response time to a function", async () => {
    const { bunway, responseTime } = await import("../../../src");
    let measured: unknown;
    const app = bunway();
    app.use(responseTime((req, res, time) => { measured = [req.path, res.statusCode, typeof time]; }));
    app.get("/", (_req, res) => res.status(201).send(""));
    const response = await app.handle(new Request("http://localhost/"));
    expect(measured).toEqual(["/", 201, "number"]);
    expect(response.headers.get("x-response-time")).toBeNull();
  });
});

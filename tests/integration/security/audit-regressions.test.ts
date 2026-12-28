import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bunway, {
  Router,
  compression,
  cors,
  csrf,
  diskStorage,
  json,
  jwt,
  jwtSign,
  methodOverride,
  passportInitialize,
  raw,
  rateLimit,
  serveStatic,
  session,
  sse,
  upload,
} from "../../../src";

let dir: string;
let root: string;
const servers: { stop(force?: boolean): unknown }[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "bunway-sec-"));
  root = join(dir, "public");
  await mkdir(join(root, ".git"), { recursive: true });
  await mkdir(join(root, "sub/.aws"), { recursive: true });
  await mkdir(join(root, ".well-known"));
  await writeFile(join(dir, "outside.txt"), "OUTSIDE");
  await writeFile(join(root, "a.txt"), "hello");
  await writeFile(join(root, "sub/p.txt"), "PRIVATE");
  await writeFile(join(root, ".git/config"), "GITCONFIG");
  await writeFile(join(root, "sub/.aws/credentials"), "AWS");
  await writeFile(join(root, ".well-known/security.txt"), "CONTACT");
  await symlink(join(dir, "outside.txt"), join(root, "link.html"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function serve(setup: (app: any) => void) {
  const app: any = bunway();
  setup(app);
  const server: any = app.listen({ port: 0 });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, port: server.port as number };
}
const deny = (_req: any, res: any) => res.status(401).send("denied");

/** Raw request, because fetch() normalises paths and cannot send a bare upgrade. */
function rawRequest(port: number, payload: string): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const socket = net.connect(port, "127.0.0.1", () => socket.write(payload));
    const finish = () => {
      socket.destroy();
      resolve(out);
    };
    socket.on("data", (chunk) => {
      out += chunk;
      if (out.includes("\r\n\r\n")) finish();
    });
    socket.on("close", finish);
    socket.on("error", finish);
  });
}
const upgrade = async (port: number, path: string) =>
  (
    await rawRequest(
      port,
      `GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
    )
  ).split("\r\n")[0];

describe("static files", () => {
  for (const path of ["/.git/config", "/sub/.aws/credentials", "/%2egit/config"]) {
    it(`does not serve ${path}`, async () => {
      const ignore = serve((app) => app.use(serveStatic(root)));
      expect((await fetch(ignore.url + path)).status).toBe(404);
      const denied = serve((app) => app.use(serveStatic(root, { dotfiles: "deny" })));
      expect((await fetch(denied.url + path)).status).toBe(403);
    });
  }

  it("still serves dot directories with dotfiles: allow, and a mounted .well-known", async () => {
    const allow = serve((app) => app.use(serveStatic(root, { dotfiles: "allow" })));
    expect(await (await fetch(allow.url + "/.git/config")).text()).toBe("GITCONFIG");
    const mounted = serve((app) => {
      app.use("/.well-known", serveStatic(join(root, ".well-known")));
      app.use(serveStatic(root));
    });
    expect(await (await fetch(mounted.url + "/.well-known/security.txt")).text()).toBe("CONTACT");
  });

  it("does not follow a symlink out of root through the extensions option", async () => {
    const { url } = serve((app) => app.use(serveStatic(root, { extensions: ["html"] })));
    const res = await fetch(url + "/link");
    expect(await res.text()).not.toContain("OUTSIDE");
  });

  it("answers a malformed escape without a 500", async () => {
    const { url } = serve((app) => app.use(serveStatic(root)));
    expect((await fetch(url + "/%")).status).toBeLessThan(500);
  });

  it("keeps res.sendFile inside root", async () => {
    const { url } = serve((app) =>
      app.get("/d", (req: any, res: any) => res.sendFile(req.query.get("f"), { root }))
    );
    const get = async (f: string) => await fetch(`${url}/d?f=${encodeURIComponent(f)}`);
    expect(await (await get("a.txt")).text()).toBe("hello");
    for (const f of ["../outside.txt", join(dir, "outside.txt"), ".git/config"]) {
      const res = await get(f);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await res.text()).not.toMatch(/OUTSIDE|GITCONFIG/);
    }
  });
});

describe("middleware guards", () => {
  const admin = () => {
    const router: any = new Router();
    router.get("/x", (_req: any, res: any) => res.send("SECRET"));
    return router;
  };

  it("runs app.use() middleware before a mounted router", async () => {
    const { url } = serve((app) => {
      app.use(deny);
      app.use("/admin", admin());
    });
    expect((await fetch(url + "/admin/x")).status).toBe(401);
  });

  it("runs prefix middleware before a mounted router", async () => {
    const { url } = serve((app) => {
      app.use("/admin", deny);
      app.use("/admin", admin());
    });
    expect((await fetch(url + "/admin/x")).status).toBe(401);
  });

  it("runs app.use() middleware before a group", async () => {
    const { url } = serve((app) => {
      app.use(deny);
      app.group("/admin", (r: any) => r.get("/x", (_req: any, res: any) => res.send("SECRET")));
    });
    expect((await fetch(url + "/admin/x")).status).toBe(401);
  });

  it("does not apply middleware registered after the router", async () => {
    const { url } = serve((app) => {
      app.use("/open", admin());
      app.use(deny);
    });
    expect((await fetch(url + "/open/x")).status).toBe(200);
  });

  it("waits for callback-style middleware", async () => {
    const { url } = serve((app) => {
      app.use((_req: any, res: any) => {
        setTimeout(() => res.status(401).send("denied"), 10);
      });
      app.get("/", (_req: any, res: any) => res.send("SECRET"));
    });
    expect((await fetch(url)).status).toBe(401);
  });

  it("honours a Response returned from middleware", async () => {
    const { url } = serve((app) => {
      app.use(() => new Response("denied", { status: 401 }));
      app.get("/", (_req: any, res: any) => res.send("SECRET"));
    });
    const res = await fetch(url);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("denied");
  });

  it("runs prefix middleware before static registered after it", async () => {
    const { url } = serve((app) => {
      app.use("/sub", deny);
      app.use(serveStatic(root));
    });
    expect((await fetch(url + "/sub/p.txt")).status).toBe(401);
  });

  it("does not let an encoded or doubled slash path past prefix middleware", async () => {
    const { port } = serve((app) => {
      app.use("/sub", deny);
      app.use(serveStatic(root));
    });
    for (const path of ["//sub/p.txt", "/%73ub/p.txt", "/x/..%2fsub/p.txt"]) {
      expect(await rawRequest(port, `GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`)).toContain(" 401 ");
    }
  });

  it("matches parameters in a middleware prefix", async () => {
    const { url } = serve((app) => {
      app.use("/users/:id", deny);
      app.get("/users/:id/keys", (_req: any, res: any) => res.send("SECRET"));
    });
    expect((await fetch(url + "/users/7/keys")).status).toBe(401);
  });

  it("matches prefixes on whole segments", async () => {
    const { url } = serve((app) => {
      const router: any = new Router();
      router.get("*", (_req: any, res: any) => res.send("router"));
      app.use("/api", router);
      app.get("/apikeys", (_req: any, res: any) => res.send("own"));
    });
    expect(await (await fetch(url + "/apikeys")).text()).toBe("own");
  });

  it("guards websocket upgrades with prefix and router middleware", async () => {
    const { port } = serve((app) => {
      app.use("/admin", deny);
      app.ws("/admin/live", {});
      const router: any = new Router();
      router.use(deny);
      router.ws("/live", {});
      app.use("/team", router);
      app.ws("/open", {});
    });
    expect(await upgrade(port, "/admin/live")).toContain("401");
    expect(await upgrade(port, "/team/live")).toContain("401");
    expect(await upgrade(port, "/open")).toContain("101");
  });
});

describe("trust proxy", () => {
  it("does not let a client choose its rate-limit key", async () => {
    const { url } = serve((app) => {
      app.set("trust proxy", 1);
      app.use(rateLimit({ max: 2 }));
      app.get("/", (_req: any, res: any) => res.send("ok"));
    });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const headers = { "x-forwarded-for": `6.6.6.${i}, 203.0.113.9` };
      statuses.push((await fetch(url, { headers })).status);
    }
    expect(statuses).toEqual([200, 200, 429, 429]);
  });

  it("ignores forwarded headers from an untrusted peer", async () => {
    const { url } = serve((app) => {
      app.set("trust proxy", "10.0.0.1");
      app.get("/", (req: any, res: any) => res.send(`${req.ip} ${req.protocol}`));
    });
    const headers = { "x-forwarded-for": "6.6.6.6", "x-forwarded-proto": "https" };
    const body = await (await fetch(url, { headers })).text();
    expect(body).not.toContain("6.6.6.6");
    expect(body).toEndWith(" http");
  });
});

describe("request bodies", () => {
  const stream = (total: number, onPull: (sent: number) => void) => {
    let sent = 0;
    return new ReadableStream({
      pull(controller) {
        if (sent >= total) return controller.close();
        sent += 65536;
        onPull(sent);
        controller.enqueue(new Uint8Array(65536).fill(120));
      },
    });
  };

  for (const [name, parser, type] of [
    ["json", json, "application/json"],
    ["raw", raw, "application/octet-stream"],
  ] as const) {
    it(`${name}() stops reading a chunked body at the limit`, async () => {
      const app: any = bunway();
      app.use(parser({ limit: 1024 }));
      app.post("/", (_req: any, res: any) => res.send("ok"));
      let read = 0;
      const res = await app.handle(
        new Request("http://localhost/", {
          method: "POST",
          headers: { "content-type": type },
          body: stream(20_000_000, (sent) => (read = sent)),
        })
      );
      expect(res.status).toBe(413);
      expect(read).toBeLessThan(1_000_000);
    });
  }

  it("rejects an oversized Content-Length", async () => {
    const { url } = serve((app) => {
      app.use(json({ limit: 1024 }));
      app.post("/", (_req: any, res: any) => res.send("ok"));
    });
    const headers = { "content-type": "application/json" };
    const res = await fetch(url, { method: "POST", headers, body: "x".repeat(100_000) });
    expect(res.status).toBe(413);
  });

  it("caps multipart part headers", async () => {
    const { url } = serve((app) => app.post("/", upload().any(), (_r: any, res: any) => res.send("ok")));
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=b" },
      body: "--b\r\n" + "a".repeat(1_000_000),
    });
    expect(res.status).toBe(413);
  });

  it("removes files already written when a later part fails", async () => {
    const dest = join(dir, "uploads");
    await mkdir(dest);
    const { url } = serve((app) =>
      app.post("/", upload({ storage: diskStorage({ destination: dest }), limits: { fileSize: 10 } }).any(), (_r: any, res: any) => res.send("ok"))
    );
    const form = new FormData();
    form.append("a", new File(["one"], "one.txt"));
    form.append("b", new File(["x".repeat(50)], "two.txt"));
    const res = await fetch(url, { method: "POST", body: form });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await readdir(dest)).toEqual([]);
  });
});

describe("tokens and sessions", () => {
  const status = async (options: any, token: string) => {
    const { url } = serve((app) => {
      app.use(jwt(options));
      app.get("/", (_req: any, res: any) => res.send("ok"));
    });
    return (await fetch(url, { headers: { authorization: `Bearer ${token}` } })).status;
  };

  it("rejects malformed and non-expiring-by-type JWTs", async () => {
    expect(await status({ secret: "s" }, "bnVsbA.bnVsbA.x")).toBe(401);
    expect(await status({ secret: "s" }, jwtSign({ exp: "never" as any }, "s"))).toBe(401);
    expect(await status({ secret: "s" }, jwtSign({ sub: "1" }, "s"))).toBe(200);
  });

  it("rejects an HMAC token signed with a public key", async () => {
    const pem = "-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----";
    const token = jwtSign({ sub: "admin" }, pem);
    expect(await status({ secret: pem, algorithms: ["RS256", "HS256"] }, token)).toBe(401);
  });

  it("checks CSRF on a POST overridden to GET", async () => {
    const { url } = serve((app) => {
      app.use(methodOverride());
      app.use(csrf({ secret: "s" }));
      app.all("/t", (_req: any, res: any) => res.send("reached"));
    });
    const res = await fetch(url + "/t?X-HTTP-Method-Override=GET", { method: "POST" });
    expect(res.status).toBe(403);
  });

  it("changes the session id on passport login and keeps session data", async () => {
    const passport: any = {
      serializeUser: (_u: any, _r: any, done: any) => done(null, "1"),
      deserializeUser: (id: any, _r: any, done: any) => done(null, { id }),
      authenticate: () => {},
    };
    const { url } = serve((app) => {
      app.use(session({ secret: "s" }));
      app.use(passportInitialize(passport));
      app.get("/", async (req: any, res: any) => {
        req.session.cart = "kept";
        const before = req.sessionID;
        await req.login({ id: 1 });
        res.json({ changed: before !== req.sessionID, cart: req.session.cart });
      });
    });
    expect(await (await fetch(url)).json()).toEqual({ changed: true, cart: "kept" });
  });

  it("survives a failing session store", async () => {
    const script = `
      import bunway, { session } from ${JSON.stringify(join(import.meta.dir, "../../../src/index.ts"))};
      const app = bunway();
      const store = { get: async () => null, set: async () => { throw new Error("store down"); }, destroy: async () => {} };
      app.use(session({ secret: "s", store, saveUninitialized: false }));
      app.get("/", (req, res) => { req.session.x = 1; res.send("ok"); });
      const server = app.listen({ port: 0 });
      setTimeout(async () => {
        await fetch("http://127.0.0.1:" + server.port).then((r) => r.text()).catch(() => {});
        setTimeout(() => { console.log("ALIVE"); process.exit(0); }, 100);
      }, 10);`;
    const file = join(dir, "store.ts");
    await writeFile(file, script);
    const child = Bun.spawn([process.execPath, file], { stdout: "pipe", stderr: "ignore" });
    expect(await new Response(child.stdout).text()).toContain("ALIVE");
  });
});

describe("response headers", () => {
  it("keeps line breaks out of SSE fields", async () => {
    const { url } = serve((app) =>
      app.get("/", sse(), (_req: any, res: any) => {
        res.sendEvent("x\ndata: INJECTED\n\n", 1);
        res.end();
      })
    );
    expect(await (await fetch(url)).text()).not.toMatch(/^data: INJECTED/m);
  });

  it("keeps Vary: Origin when compressing", async () => {
    const { url } = serve((app) => {
      app.use(cors({ origin: ["https://a.test"] }));
      app.use(compression());
      app.get("/", (_req: any, res: any) => res.send("x".repeat(5000)));
    });
    const vary = (await fetch(url, { headers: { origin: "https://a.test" } })).headers.get("vary");
    expect(vary).toContain("Origin");
    expect(vary).toContain("Accept-Encoding");
  });

  it("escapes attachment filenames", async () => {
    const { url } = serve((app) =>
      app.get("/", (_req: any, res: any) => res.attachment('x"; filename="evil.exe').send(""))
    );
    const header = (await fetch(url)).headers.get("content-disposition") ?? "";
    expect(header).toContain("attachment");
    expect(header).not.toMatch(/[^\\]"; filename="evil/);
  });

  it("rejects attribute injection through cookie options", async () => {
    let error: unknown;
    const { url } = serve((app) =>
      app.get("/", (_req: any, res: any) => {
        try {
          res.cookie("a", "b", { path: "/; Domain=evil" });
        } catch (e) {
          error = e;
        }
        res.send("");
      })
    );
    const res = await fetch(url);
    expect(error).toBeInstanceOf(TypeError);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

/**
 * Session security regression tests (December 2026 audit).
 *
 *  - regenerate() must kill the old session id (session fixation)
 *  - pending session writes complete before the response is delivered
 *  - MemoryStore sweeps expired sessions instead of growing forever
 *  - cookieParser(secret) + session({ secret }) still finds the session cookie
 */
import { describe, expect, it } from "bun:test";
import bunway, { cookieParser, MemoryStore, session } from "../../../src";
import type { SessionData, SessionStore } from "../../../src/middleware/session";
import { BunRequest } from "../../../src/core/request";
import { BunResponse } from "../../../src/core/response";

const H = (app: ReturnType<typeof bunway>, path: string, init: RequestInit = {}) =>
  app.handle(new Request(`http://localhost${path}`, init));

/** "connect.sid=..." pair from the last Set-Cookie for `name`, or undefined. */
function sessionCookie(res: Response, name = "connect.sid"): string | undefined {
  const all = res.headers.getSetCookie().filter((c) => c.startsWith(`${name}=`));
  return all.at(-1)?.split(";")[0];
}

function slowStore(delayMs: number): SessionStore & { data: Map<string, SessionData> } {
  const data = new Map<string, SessionData>();
  return {
    data,
    async get(sid) {
      const v = data.get(sid);
      return v ? { ...v } : null;
    },
    async set(sid, sess) {
      await Bun.sleep(delayMs);
      data.set(sid, { ...sess });
    },
    async destroy(sid) {
      await Bun.sleep(delayMs);
      data.delete(sid);
    },
  };
}

describe("session.regenerate() kills the old session id", () => {
  function buildApp(store: SessionStore) {
    const app = bunway();
    app.use(session({ secret: "s", store }));
    app.post("/login", async (req: any, res) => {
      // Common mistake: data written before regenerate() — it must not
      // resurrect the old session id.
      req.session.user = "admin";
      await new Promise<void>((resolve, reject) =>
        req.session.regenerate((err?: Error) => (err ? reject(err) : resolve()))
      );
      req.session.user = "admin";
      res.json({ sid: req.sessionID });
    });
    app.get("/me", (req: any, res) => res.json({ user: req.session.user ?? null, sid: req.sessionID }));
    return app;
  }

  it("pre-login cookie no longer returns logged-in data (MemoryStore)", async () => {
    const store = new MemoryStore();
    const app = buildApp(store);

    const first = await H(app, "/me");
    const oldCookie = sessionCookie(first)!;
    const oldSid = ((await first.json()) as any).sid as string;

    const login = await H(app, "/login", { method: "POST", headers: { cookie: oldCookie } });
    const newCookie = sessionCookie(login)!;
    const newSid = ((await login.json()) as any).sid as string;
    expect(newSid).not.toBe(oldSid);
    expect(newCookie).not.toBe(oldCookie);

    await Bun.sleep(20); // let any stray write land
    const viaOld = (await (await H(app, "/me", { headers: { cookie: oldCookie } })).json()) as any;
    expect(viaOld.user).toBeNull();
    expect(viaOld.sid).not.toBe(oldSid);
    expect(await store.get(oldSid)).toBeNull();

    const viaNew = (await (await H(app, "/me", { headers: { cookie: newCookie } })).json()) as any;
    expect(viaNew.user).toBe("admin");
  });

  it("pre-login cookie no longer returns logged-in data (slow store)", async () => {
    const store = slowStore(15);
    const app = buildApp(store);

    const first = await H(app, "/me");
    const oldCookie = sessionCookie(first)!;
    const oldSid = ((await first.json()) as any).sid as string;

    const login = await H(app, "/login", { method: "POST", headers: { cookie: oldCookie } });
    const newCookie = sessionCookie(login)!;
    await login.text();

    await Bun.sleep(80);
    expect(store.data.has(oldSid)).toBe(false);
    const viaOld = (await (await H(app, "/me", { headers: { cookie: oldCookie } })).json()) as any;
    expect(viaOld.user).toBeNull();
    const viaNew = (await (await H(app, "/me", { headers: { cookie: newCookie } })).json()) as any;
    expect(viaNew.user).toBe("admin");
  });

  it("destroy() is not undone by a write queued earlier in the request", async () => {
    const store = slowStore(10);
    const app = bunway();
    app.use(session({ secret: "s", store }));
    app.post("/logout", (req: any, res) => {
      req.session.user = "still-here";
      req.session.destroy(() => res.send("bye"));
    });
    app.get("/me", (req: any, res) => res.json({ user: req.session.user ?? null, sid: req.sessionID }));

    const first = await H(app, "/me");
    const ck = sessionCookie(first)!;
    const sid = ((await first.json()) as any).sid as string;
    await (await H(app, "/logout", { method: "POST", headers: { cookie: ck } })).text();
    await Bun.sleep(60);
    expect(store.data.has(sid)).toBe(false);
  });
});

describe("session writes finish before the response is delivered", () => {
  it("an immediate follow-up request sees the data written by a slow store", async () => {
    const store = slowStore(150);
    const app = bunway();
    app.use(session({ secret: "s", store, saveUninitialized: false }));
    app.post("/login", (req: any, res) => {
      req.session.user = "bob";
      res.send("ok");
    });
    app.get("/me", (req: any, res) => res.json({ user: req.session.user ?? null }));

    const login = await H(app, "/login", { method: "POST" });
    const ck = sessionCookie(login)!;
    expect(ck).toBeDefined();
    const me = await H(app, "/me", { headers: { cookie: ck } });
    expect(await me.json()).toEqual({ user: "bob" });
  });

  it("an immediate follow-up request sees data written after regenerate()", async () => {
    const store = slowStore(60);
    const app = bunway();
    app.use(session({ secret: "s", store }));
    app.post("/login", (req: any, res) => {
      req.session.regenerate(() => {
        req.session.user = "carol";
        res.send("ok");
      });
    });
    app.get("/me", (req: any, res) => res.json({ user: req.session.user ?? null }));

    const login = await H(app, "/login", { method: "POST" });
    const ck = sessionCookie(login)!;
    const me = await H(app, "/me", { headers: { cookie: ck } });
    expect(await me.json()).toEqual({ user: "carol" });
  });
});

describe("session writes are registered with res.waitUntil()", () => {
  it("the response has pending work until the slow store write completes", async () => {
    const store = slowStore(40);
    const handler = session({ secret: "s", store, saveUninitialized: false });
    const req = new BunRequest(new Request("http://localhost/"), "/");
    const res = new BunResponse();
    await handler(req, res, () => {});
    (req as any).session.user = "dave";
    expect(res.hasPending()).toBe(true);
    await res.settlePending();
    expect([...store.data.values()]).toEqual([{ user: "dave" }]);
  });

  it("regenerate() callback writes are awaited too", async () => {
    const store = slowStore(20);
    const handler = session({ secret: "s", store });
    const req = new BunRequest(new Request("http://localhost/"), "/");
    const res = new BunResponse();
    await handler(req, res, () => {});
    const oldSid = (req as any).sessionID as string;
    (req as any).session.user = "pre-login";
    (req as any).session.regenerate(() => {
      (req as any).session.user = "erin";
    });
    await res.settlePending();
    const newSid = (req as any).sessionID as string;
    expect(newSid).not.toBe(oldSid);
    expect(store.data.has(oldSid)).toBe(false);
    expect(store.data.get(newSid)).toEqual({ user: "erin" });
  });
});

describe("session writes around regenerate()", () => {
  it("a write made right after calling regenerate() does not swallow the callback's writes", async () => {
    const store = slowStore(5);
    const handler = session({ secret: "s", store });
    const req = new BunRequest(new Request("http://localhost/"), "/");
    const res = new BunResponse();
    await handler(req, res, () => {});
    const sess = (req as any).session;
    sess.regenerate(() => {
      sess.user = "frank";
    });
    sess.early = "lost"; // lands on the old session, which regenerate() discards
    await res.settlePending();
    expect(store.data.get((req as any).sessionID)).toEqual({ user: "frank" });
  });
});

describe("MemoryStore removes expired sessions", () => {
  it("prune() deletes expired entries", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < 50; i++) await store.set(`old-${i}`, { i }, 1);
    await store.set("live", { ok: true }, 60_000);
    await Bun.sleep(5);
    store.prune();
    expect(store.size).toBe(1);
    expect(await store.get("live")).toEqual({ ok: true });
  });

  it("sweeps expired entries on later writes (checkPeriod)", async () => {
    const store = new MemoryStore({ checkPeriod: 5 });
    for (let i = 0; i < 100; i++) await store.set(`old-${i}`, {}, 1);
    await Bun.sleep(10);
    await store.set("new", {}, 60_000);
    expect(store.size).toBe(1);
  });

  it("cookieless traffic with saveUninitialized does not grow the default store forever", async () => {
    const store = new MemoryStore();
    const app = bunway();
    app.use(session({ secret: "s", store, cookie: { maxAge: 1 } }));
    app.get("/", (_req, res) => res.send("ok"));
    for (let i = 0; i < 3000; i++) {
      await (await H(app, "/")).text();
    }
    // Without sweeping this is 3000; with sweeping, expired entries are reclaimed.
    expect(store.size).toBeLessThan(1500);
  });
});

describe("session + cookieParser(secret)", () => {
  function buildApp(cookieSecret: string | undefined, sessionSecret: string) {
    const app = bunway();
    app.use(cookieSecret === undefined ? cookieParser() : cookieParser(cookieSecret));
    app.use(session({ secret: sessionSecret }));
    app.post("/login", (req: any, res) => {
      req.session.user = "bob";
      res.json({ sid: req.sessionID });
    });
    app.get("/me", (req: any, res) => res.json({ user: req.session.user ?? null, sid: req.sessionID }));
    return app;
  }

  for (const [label, cpSecret] of [
    ["same secret", "sess-secret"],
    ["different secret", "another-secret"],
    ["no secret", undefined],
  ] as const) {
    it(`keeps the session across requests (${label})`, async () => {
      const app = buildApp(cpSecret, "sess-secret");
      const login = await H(app, "/login", { method: "POST" });
      const ck = sessionCookie(login)!;
      const { sid } = (await login.json()) as any;
      await Bun.sleep(5);
      const me = (await (await H(app, "/me", { headers: { cookie: ck } })).json()) as any;
      expect(me).toEqual({ user: "bob", sid });
    });
  }

  it("still rejects a tampered session cookie", async () => {
    const app = buildApp("sess-secret", "sess-secret");
    const login = await H(app, "/login", { method: "POST" });
    const ck = sessionCookie(login)!;
    const tampered = ck.slice(0, -3) + (ck.endsWith("AAA") ? "BBB" : "AAA");
    const me = (await (await H(app, "/me", { headers: { cookie: tampered } })).json()) as any;
    expect(me.user).toBeNull();
  });
});

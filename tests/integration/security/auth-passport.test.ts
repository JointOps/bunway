/**
 * Passport session-fixation regression tests (December 2026 audit).
 *
 * Passport >= 0.6 regenerates the session on req.logIn() and req.logOut().
 * bunWay's adapter must do the same so a session id planted before login
 * (session fixation) never becomes an authenticated session.
 */
import { describe, expect, it } from "bun:test";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import bunway, { json, MemoryStore, passportAuthenticate, passportInitialize, passportSession, session } from "../../../src";

const H = (app: ReturnType<typeof bunway>, path: string, init: RequestInit = {}) =>
  app.handle(new Request(`http://localhost${path}`, init));

function sessionCookie(res: Response, name = "connect.sid"): string | undefined {
  const all = res.headers.getSetCookie().filter((c) => c.startsWith(`${name}=`));
  return all.at(-1)?.split(";")[0];
}

/** Minimal Passport-like object: authenticate() always logs in user { id: 1 }. */
function fakePassport(loginOptions: Record<string, unknown> = {}) {
  return {
    serializeUser: (u: any, _r: any, done: any) => done(null, u.id),
    deserializeUser: (id: any, _r: any, done: any) => done(null, { id }),
    authenticate: () => (req: any, _res: any, next: any) =>
      req.logIn({ id: 1 }, loginOptions, (err: unknown) => next(err)),
  };
}

function buildApp(pp: any, store = new MemoryStore()) {
  const app = bunway();
  app.use(session({ secret: "s", store }));
  app.use(passportInitialize(pp));
  app.use(passportSession(pp));
  app.post("/cart", (req: any, res) => {
    req.session.cart = ["book"];
    res.json({ sid: req.sessionID });
  });
  app.post("/login", passportAuthenticate(pp, "local"), (req: any, res) =>
    res.json({ sid: req.sessionID, user: req.user ?? null })
  );
  app.post("/logout", async (req: any, res) => {
    await new Promise<void>((resolve, reject) => req.logout((err: unknown) => (err ? reject(err) : resolve())));
    res.json({ sid: req.sessionID, user: req.user ?? null });
  });
  app.get("/me", (req: any, res) =>
    res.json({ user: req.user ?? null, sid: req.sessionID, cart: req.session.cart ?? null })
  );
  return { app, store };
}

describe("req.logIn() regenerates the session id", () => {
  it("a fixated pre-login cookie does not become authenticated", async () => {
    const { app, store } = buildApp(fakePassport());

    const pre = await H(app, "/me");
    const fixated = sessionCookie(pre)!;
    const preSid = ((await pre.json()) as any).sid as string;

    const login = await H(app, "/login", { method: "POST", headers: { cookie: fixated } });
    const body = (await login.json()) as any;
    const authCookie = sessionCookie(login);
    expect(body.user).toEqual({ id: 1 });
    expect(body.sid).not.toBe(preSid);
    expect(authCookie).toBeDefined();
    expect(authCookie).not.toBe(fixated);
    expect(await store.get(preSid)).toBeNull();

    await Bun.sleep(10);
    const attacker = (await (await H(app, "/me", { headers: { cookie: fixated } })).json()) as any;
    expect(attacker.user).toBeNull();

    const victim = (await (await H(app, "/me", { headers: { cookie: authCookie! } })).json()) as any;
    expect(victim.user).toEqual({ id: 1 });
    expect(victim.sid).toBe(body.sid);
  });

  it("drops pre-login session data by default", async () => {
    const { app } = buildApp(fakePassport());
    const cart = await H(app, "/cart", { method: "POST" });
    const ck = sessionCookie(cart)!;
    const login = await H(app, "/login", { method: "POST", headers: { cookie: ck } });
    const authCookie = sessionCookie(login)!;
    const me = (await (await H(app, "/me", { headers: { cookie: authCookie } })).json()) as any;
    expect(me.user).toEqual({ id: 1 });
    expect(me.cart).toBeNull();
  });

  it("keepSessionInfo: true carries pre-login data into the new session", async () => {
    const { app } = buildApp(fakePassport({ keepSessionInfo: true }));
    const cart = await H(app, "/cart", { method: "POST" });
    const ck = sessionCookie(cart)!;
    const preSid = ((await cart.json()) as any).sid;
    const login = await H(app, "/login", { method: "POST", headers: { cookie: ck } });
    const authCookie = sessionCookie(login)!;
    expect(((await login.json()) as any).sid).not.toBe(preSid);
    const me = (await (await H(app, "/me", { headers: { cookie: authCookie } })).json()) as any;
    expect(me.user).toEqual({ id: 1 });
    expect(me.cart).toEqual(["book"]);
  });

  it("works with the real passport + passport-local packages", async () => {
    const pp = new passport.Passport();
    pp.use(new LocalStrategy((u, p, done) => done(null, u === "alice" && p === "secret" ? { id: "1" } : false)));
    pp.serializeUser((u: any, done) => done(null, u.id));
    pp.deserializeUser((id: string, done) => done(null, { id }));

    const app = bunway();
    app.use(json());
    app.use(session({ secret: "s" }));
    app.use(passportInitialize(pp as any));
    app.use(passportSession(pp as any));
    app.post("/login", passportAuthenticate(pp as any, "local"), (req: any, res) => res.json({ sid: req.sessionID }));
    app.get("/me", (req: any, res) => res.json({ user: req.user ?? null }));

    const pre = await H(app, "/me");
    const fixated = sessionCookie(pre)!;
    const login = await H(app, "/login", {
      method: "POST",
      headers: { cookie: fixated, "content-type": "application/json" },
      body: JSON.stringify({ username: "alice", password: "secret" }),
    });
    expect(login.status).toBe(200);
    const authCookie = sessionCookie(login)!;
    expect(authCookie).not.toBe(fixated);

    await Bun.sleep(10);
    expect(await (await H(app, "/me", { headers: { cookie: fixated } })).json()).toEqual({ user: null });
    expect(await (await H(app, "/me", { headers: { cookie: authCookie } })).json()).toEqual({ user: { id: "1" } });
  });
});

describe("req.logOut() regenerates the session id", () => {
  it("the authenticated cookie no longer authenticates after logout", async () => {
    const { app, store } = buildApp(fakePassport());
    const login = await H(app, "/login", { method: "POST" });
    const authCookie = sessionCookie(login)!;
    const authSid = ((await login.json()) as any).sid as string;

    const logout = await H(app, "/logout", { method: "POST", headers: { cookie: authCookie } });
    const out = (await logout.json()) as any;
    expect(out.user).toBeNull();
    expect(out.sid).not.toBe(authSid);
    const freshCookie = sessionCookie(logout);
    expect(freshCookie).toBeDefined();
    expect(freshCookie).not.toBe(authCookie);
    expect(await store.get(authSid)).toBeNull();

    await Bun.sleep(10);
    const replay = (await (await H(app, "/me", { headers: { cookie: authCookie } })).json()) as any;
    expect(replay.user).toBeNull();
    const fresh = (await (await H(app, "/me", { headers: { cookie: freshCookie! } })).json()) as any;
    expect(fresh.user).toBeNull();
  });
});

import { describe, expect, it } from "bun:test";
import { PathMatcher } from "../../../src/core/path-match";
import { Router } from "../../../src/core/router";
import { HttpError } from "../../../src/core/errors";

const route = (p: string | RegExp) => new PathMatcher(p, true);
const mount = (p: string | RegExp) => new PathMatcher(p, false);
const params = (m: PathMatcher, path: string, strict = false, sensitive = false) =>
  m.match(path, strict, sensitive)?.params ?? null;

describe("PathMatcher", () => {
  describe("literal routes", () => {
    it("matches exactly, ignoring case by default", () => {
      expect(route("/About").match("/about", false, false)).not.toBeNull();
      expect(route("/About").match("/about", false, true)).toBeNull();
      expect(route("/about").match("/about/x", false, false)).toBeNull();
    });

    it("treats a trailing slash as optional unless strict", () => {
      expect(route("/about").match("/about/", false, false)).not.toBeNull();
      expect(route("/about").match("/about/", true, false)).toBeNull();
      expect(route("/about/").match("/about", true, false)).toBeNull();
    });

    it("exposes a segment key only when every match starts on a fixed segment", () => {
      expect(route("/About").segmentKey(false, false)).toBe("/about");
      expect(route("/About").segmentKey(false, true)).toBe("/About");
      expect(route("/users/:id").segmentKey(false, false)).toBe("/users");
      expect(route("/files/*rest").segmentKey(false, false)).toBe("/files");
      expect(mount("/api").segmentKey(false, false)).toBe("/api");
      expect(route("/files-:id").segmentKey(false, false)).toBeNull();
      expect(route("/items{/:id}").segmentKey(false, false)).toBeNull();
      expect(route("/:id").segmentKey(false, false)).toBeNull();
      expect(route(/^\/a/).segmentKey(false, false)).toBeNull();
      expect(mount("/").segmentKey(false, false)).toBeNull();
    });
  });

  describe("parameters", () => {
    it("extracts and decodes named params", () => {
      expect(params(route("/users/:id"), "/users/a%20b")).toEqual({ id: "a b" });
    });

    it("rejects malformed percent-encoding with a 400", () => {
      try {
        route("/users/:id").match("/users/%E0", false, false);
        throw new Error("expected a throw");
      } catch (err) {
        expect(err).toBeInstanceOf(HttpError);
        expect((err as HttpError).status).toBe(400);
      }
    });

    it("supports optional params, custom patterns, groups and wildcards", () => {
      expect(params(route("/u/:id?"), "/u")).toEqual({});
      expect(params(route("/u/:id(\\d+)"), "/u/12")).toEqual({ id: "12" });
      expect(params(route("/u/:id(\\d+)"), "/u/ab")).toBeNull();
      expect(params(route("/items{/:id}"), "/items")).toEqual({});
      expect(params(route("/items{/:id}"), "/items/3")).toEqual({ id: "3" });
      expect(params(route("/files/*path"), "/files/a/b.txt")).toEqual({ path: "a/b.txt" });
    });

    it("prefilters on the fixed prefix without changing results", () => {
      // Case-insensitive prefix comparison.
      expect(params(route("/Route49/:id"), "/route49/1")).toEqual({ id: "1" });
      expect(params(route("/Route49/:id"), "/route49/1", false, true)).toBeNull();
      // The prefix stops before a wildcard.
      expect(params(route("/files/*rest"), "/FILES/a")).toEqual({ rest: "a" });
      expect(params(route("/files/*rest"), "/filesx/a")).toBeNull();
      // Non-ASCII prefixes fall back to the regex alone.
      expect(params(route("/café/:id"), "/CAFÉ/1")).toEqual({ id: "1" });
      expect(params(route("/a/:id"), "/b/1")).toBeNull();
    });
  });

  describe("mount points", () => {
    it("matches on segment boundaries and reports the consumed prefix", () => {
      expect(mount("/api").match("/api/users", false, false)?.matched).toBe("/api");
      expect(mount("/api").match("/apix", false, false)).toBeNull();
      expect(mount("/api/:v").match("/api/v1/users", false, false)).toEqual({
        matched: "/api/v1",
        params: { v: "v1" },
      });
      expect(mount("/").match("/anything", false, false)?.matched).toBe("");
    });
  });

  describe("RegExp routes", () => {
    it("exposes named and positional groups", () => {
      expect(params(route(/^\/(?<year>\d{4})$/), "/2026")).toEqual({ year: "2026" });
      expect(params(route(/^\/(\d+)-(\d+)$/), "/1-2")).toEqual({ "0": "1", "1": "2" });
    });
  });
});

describe("Router literal-route skipping", () => {
  const manyRoutes = (r: Router) => {
    for (let i = 0; i < 20; i++) r.get(`/s${i}`, (_req, res) => res.send(`get ${i}`));
  };
  const hit = async (r: Router, method: string, path: string) => {
    const res = await r.handle(new Request("http://localhost" + path, { method }));
    return { status: res.status, body: await res.text(), allow: res.headers.get("allow") };
  };

  it("finds the matching literal route among many", async () => {
    const r = new Router();
    manyRoutes(r);
    expect(await hit(r, "GET", "/s17")).toMatchObject({ status: 200, body: "get 17" });
    expect(await hit(r, "GET", "/S17")).toMatchObject({ status: 200, body: "get 17" });
    expect(await hit(r, "GET", "/s17/")).toMatchObject({ status: 200, body: "get 17" });
    expect((await hit(r, "GET", "/s99")).status).toBe(404);
  });

  it("still runs middleware between literal routes in order", async () => {
    const r = new Router();
    const seen: string[] = [];
    manyRoutes(r);
    r.use((req, _res, next) => {
      seen.push(req.path);
      next();
    });
    r.get("/late", (_req, res) => res.send("late"));
    expect(await hit(r, "GET", "/late")).toMatchObject({ status: 200, body: "late" });
    expect(seen).toEqual(["/late"]);
  });

  it("collects methods for 405 from skipped-to literal routes", async () => {
    const r = new Router();
    manyRoutes(r);
    r.post("/s3", (_req, res) => res.send("post"));
    const res = await hit(r, "PUT", "/s3");
    expect(res.status).toBe(405);
    expect(res.allow).toContain("GET");
    expect(res.allow).toContain("POST");
  });

  it("falls through duplicate literal routes with next()", async () => {
    const r = new Router();
    manyRoutes(r);
    r.get("/dup", (_req, _res, next) => next());
    for (let i = 0; i < 10; i++) r.get(`/x${i}`, (_req, res) => res.send("x"));
    r.get("/dup", (_req, res) => res.send("second"));
    expect(await hit(r, "GET", "/dup")).toMatchObject({ status: 200, body: "second" });
  });

  it("sees routes added after the first request", async () => {
    const r = new Router();
    manyRoutes(r);
    expect((await hit(r, "GET", "/new")).status).toBe(404);
    r.get("/new", (_req, res) => res.send("new"));
    expect(await hit(r, "GET", "/new")).toMatchObject({ status: 200, body: "new" });
  });

  it("skips dynamic routes and mounts by their leading segment", async () => {
    const r = new Router();
    for (let i = 0; i < 20; i++) r.get(`/route${i}/:id`, (req, res) => res.send(`route${i} ${req.params.id}`));
    const api = new Router();
    api.get("/users/:id", (req, res) => res.send(`user ${req.params.id}`));
    r.use("/api", api);
    r.get("/:anything", (req, res) => res.send(`any ${req.params.anything}`));
    expect(await hit(r, "GET", "/ROUTE19/7")).toMatchObject({ status: 200, body: "route19 7" });
    expect(await hit(r, "GET", "/api/users/3")).toMatchObject({ status: 200, body: "user 3" });
    expect(await hit(r, "GET", "/apix")).toMatchObject({ status: 200, body: "any apix" });
    expect(await hit(r, "GET", "/route19")).toMatchObject({ status: 200, body: "any route19" });
    expect((await hit(r, "GET", "/route19/7/8")).status).toBe(404);
  });

  it("answers 404 for route-only stacks and 400 for bad encoding", async () => {
    const r = new Router();
    for (let i = 0; i < 20; i++) r.get(`/route${i}/:id`, (req, res) => res.send(req.params.id));
    expect((await hit(r, "GET", "/nope")).status).toBe(404);
    expect((await hit(r, "GET", "/route3/%E0")).status).toBe(400);
  });

  it("respects strict and case-sensitive routing", async () => {
    const r = new Router({ strict: true, caseSensitive: true });
    manyRoutes(r);
    expect((await hit(r, "GET", "/S5")).status).toBe(404);
    expect((await hit(r, "GET", "/s5/")).status).toBe(404);
    expect((await hit(r, "GET", "/s5")).status).toBe(200);
  });
});

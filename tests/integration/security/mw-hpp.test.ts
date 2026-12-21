/**
 * Regression tests for hpp() audit findings:
 * - duplicate query params were only recorded, never reduced
 * - malformed percent-escapes crashed the request with a 500
 */
import { describe, expect, it } from "bun:test";
import bunway, { hpp, json, urlencoded } from "../../../src";

describe("hpp: query reduction", () => {
  it("reduces a duplicated query param to its last value and records the array", async () => {
    const app = bunway();
    app.use(hpp());
    app.get("/users", (req, res) =>
      res.json({
        role: req.query.role,
        queryPolluted: (req as any).queryPolluted,
        localsPolluted: req.locals.queryPolluted,
      }),
    );

    const response = await app.handle(new Request("http://localhost/users?role=user&role=admin"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.role).toBe("admin");
    expect(body.queryPolluted).toEqual({ role: ["user", "admin"] });
    expect(body.localsPolluted).toEqual({ role: ["user", "admin"] });
  });

  it("keeps whitelisted params as arrays", async () => {
    const app = bunway();
    app.use(hpp({ whitelist: ["tag"] }));
    app.get("/s", (req, res) => res.json({ tag: req.query.tag, page: req.query.page }));

    const response = await app.handle(new Request("http://localhost/s?tag=a&tag=b&page=1&page=2"));
    expect(await response.json()).toEqual({ tag: ["a", "b"], page: "2" });
  });

  it("does not touch single-valued params", async () => {
    const app = bunway();
    app.use(hpp());
    app.get("/s", (req, res) => res.json({ q: req.query.q, polluted: (req as any).queryPolluted ?? null }));

    const response = await app.handle(new Request("http://localhost/s?q=only"));
    expect(await response.json()).toEqual({ q: "only", polluted: null });
  });

  it("does not crash on malformed percent-escapes", async () => {
    const app = bunway();
    app.use(hpp());
    app.get("/s", (_req, res) => res.json({ ok: true }));

    for (const qs of ["a=%E0", "%E0=1", "a=%", "a=%zz&a=%E0%A4%A"]) {
      const response = await app.handle(new Request(`http://localhost/s?${qs}`));
      expect(response.status).toBe(200);
    }
  });
});

describe("hpp: body reduction", () => {
  it("reduces array values in an object body (checkBody)", async () => {
    const app = bunway();
    app.use(json());
    app.use(hpp());
    app.post("/s", (req, res) => res.json({ body: req.body, polluted: req.locals.bodyPolluted }));

    const response = await app.handle(
      new Request("http://localhost/s", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: ["user", "admin"] }),
      }),
    );
    expect(await response.json()).toEqual({ body: { role: "admin" }, polluted: { role: ["user", "admin"] } });
  });

  it("urlencoded duplicate keys end up as a single (last) value", async () => {
    const app = bunway();
    app.use(urlencoded());
    app.use(hpp());
    app.post("/s", (req, res) => res.json({ role: (req.body as any).role }));

    const response = await app.handle(
      new Request("http://localhost/s", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "role=user&role=admin",
      }),
    );
    expect(await response.json()).toEqual({ role: "admin" });
  });
});

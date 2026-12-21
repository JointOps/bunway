/**
 * methodOverride() CSRF-hardening regression tests (December 2026 audit).
 *
 * Defaults now match the `method-override` npm package: the default getter is
 * the X-HTTP-Method-Override header only (a cross-site form cannot set it),
 * and only POST requests can be overridden unless `methods` says otherwise.
 */
import { describe, expect, it } from "bun:test";
import bunway, { methodOverride, urlencoded } from "../../../src";

function buildApp(mw: ReturnType<typeof methodOverride>) {
  const app = bunway();
  app.use(urlencoded());
  app.use(mw);
  app.delete("/acct", (req, res) => res.json({ deleted: true, method: req.method }));
  app.put("/acct", (req, res) => res.json({ method: req.method }));
  app.post("/acct", (req, res) => res.json({ method: req.method }));
  app.patch("/acct", (req, res) => res.json({ method: req.method }));
  app.get("/acct", (req, res) => res.json({ method: req.method }));
  return app;
}

describe("methodOverride() default getter is header-only", () => {
  it("ignores ?X-HTTP-Method-Override=DELETE in the query string", async () => {
    const app = buildApp(methodOverride());
    const res = await app.handle(
      new Request("http://localhost/acct?X-HTTP-Method-Override=DELETE", { method: "POST" })
    );
    expect(await res.json()).toEqual({ method: "POST" });
  });

  it("ignores an X-HTTP-Method-Override form field in the body", async () => {
    const app = buildApp(methodOverride());
    const res = await app.handle(
      new Request("http://localhost/acct", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "X-HTTP-Method-Override=DELETE",
      })
    );
    expect(await res.json()).toEqual({ method: "POST" });
  });

  it("still honours the X-HTTP-Method-Override header", async () => {
    const app = buildApp(methodOverride());
    const res = await app.handle(
      new Request("http://localhost/acct", { method: "POST", headers: { "X-HTTP-Method-Override": "DELETE" } })
    );
    expect(await res.json()).toEqual({ deleted: true, method: "DELETE" });
  });

  it("an explicit header getter is header-only too", async () => {
    const app = buildApp(methodOverride({ getter: "X-Method" }));
    const viaQuery = await app.handle(new Request("http://localhost/acct?X-Method=DELETE", { method: "POST" }));
    expect(await viaQuery.json()).toEqual({ method: "POST" });
    const viaHeader = await app.handle(
      new Request("http://localhost/acct", { method: "POST", headers: { "X-Method": "PUT" } })
    );
    expect(await viaHeader.json()).toEqual({ method: "PUT" });
  });

  it("query/body lookup still works when explicitly configured with a field name", async () => {
    const app = buildApp(methodOverride({ getter: "_method" }));
    const res = await app.handle(new Request("http://localhost/acct?_method=DELETE", { method: "POST" }));
    expect(await res.json()).toEqual({ deleted: true, method: "DELETE" });
  });
});

describe("methodOverride() methods option", () => {
  it("only POST is overridable by default", async () => {
    const app = buildApp(methodOverride());
    const res = await app.handle(
      new Request("http://localhost/acct", { method: "PATCH", headers: { "X-HTTP-Method-Override": "DELETE" } })
    );
    expect(await res.json()).toEqual({ method: "PATCH" });
  });

  it("methods: ['POST', 'PATCH'] allows overriding PATCH", async () => {
    const app = buildApp(methodOverride({ methods: ["POST", "PATCH"] }));
    const res = await app.handle(
      new Request("http://localhost/acct", { method: "PATCH", headers: { "X-HTTP-Method-Override": "PUT" } })
    );
    expect(await res.json()).toEqual({ method: "PUT" });
  });

  it("methods: null allows any original method", async () => {
    const app = buildApp(methodOverride({ methods: null }));
    const res = await app.handle(
      new Request("http://localhost/acct", { method: "PUT", headers: { "X-HTTP-Method-Override": "PATCH" } })
    );
    expect(await res.json()).toEqual({ method: "PATCH" });
  });
});

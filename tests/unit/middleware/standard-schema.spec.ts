import { type } from "arktype";
import { describe, expect, it } from "bun:test";
import * as v from "valibot";
import { z } from "zod";
import { json, validate } from "../../../src";
import { serve } from "../../utils/serve";

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const echo = (q: any, s: any) => s.json({ body: q.body, query: q.query, params: q.params });

describe("validate() with Standard Schema libraries", () => {
  const schemas = {
    zod: z.object({ user: z.object({ email: z.email() }), age: z.number() }),
    valibot: v.object({ user: v.object({ email: v.pipe(v.string(), v.email()) }), age: v.number() }),
    arktype: type({ user: { email: "string.email" }, age: "number" }),
  };
  for (const [name, schema] of Object.entries(schemas)) {
    it(name, async () => {
      const { url } = serve((app) => app.post("/", json(), validate({ body: schema }), echo));
      const good = { user: { email: "a@b.co" }, age: 3 };
      expect((await (await post(url, good)).json()).body).toEqual(good);
      const bad = await post(url, { user: { email: "x" }, age: 3 });
      expect(bad.status).toBe(422);
      expect(await bad.json()).toEqual({ errors: [{ field: "user.email", source: "body", message: expect.any(String) }] });
    });
  }

  it("hands coerced values to later handlers", async () => {
    const { url } = serve((app) => app.post("/:id", json(), validate({
      params: z.object({ id: z.coerce.number() }),
      query: z.object({ page: z.coerce.number().default(1), tag: z.array(z.string()) }),
      body: z.object({ name: z.string().trim() }), // unknown fields are dropped
    }), echo));
    expect(await (await post(url + "/7?page=2&tag=a&tag=b", { name: " x ", admin: true })).json()).toEqual({
      params: { id: 7 }, query: { page: 2, tag: ["a", "b"] }, body: { name: "x" },
    });
  });

  it("changes nothing unless every part passes", async () => {
    let seen: unknown;
    const { url } = serve((app) => app.post("/:id", json(), validate(
      { params: z.object({ id: z.coerce.number() }), body: z.object({ a: z.string() }) },
      { onError: (_errors, req, res) => { seen = req.params; res.status(400).end(); } }
    ), echo));
    expect((await post(url + "/7", {})).status).toBe(400);
    expect(seen).toEqual({ id: "7" });
  });

  it("awaits async rules and combines with rule objects", async () => {
    const taken = z.object({ name: z.string().refine(async (n) => { await Bun.sleep(5); return n !== "bob"; }, "taken") });
    const { url } = serve((app) => app.post("/", json(), validate({ query: { page: { required: true } }, body: taken }), echo));
    const res = await post(url, { name: "bob" });
    expect(await res.json()).toEqual({ errors: [
      { field: "page", source: "query", message: "page is required" },
      { field: "name", source: "body", message: "taken" },
    ] });
    expect((await post(url + "/?page=1", { name: "al" })).status).toBe(200);
  });

  it("passes an exception in a schema to the error handler", async () => {
    const throws = z.string().refine(async () => { throw new Error("db"); });
    const { url } = serve((app) => {
      app.post("/", json(), validate({ body: z.object({ a: throws }) }), echo);
      app.use((e: any, _q: any, s: any, _n: any) => s.status(500).send(e.message));
    });
    const res = await post(url, { a: "x" });
    expect([res.status, await res.text()]).toEqual([500, "db"]);
  });
});

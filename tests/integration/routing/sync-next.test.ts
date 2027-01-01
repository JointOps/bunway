import { expect, test } from "bun:test";
import bunway from "../../../src";
import { buildRequest } from "../../utils/test-helpers";

test("a late second next cannot advance another middleware's pending guard", async () => {
  const app = bunway();
  const calls: string[] = [];
  app.use((_req, _res, next) => {
    next();
    queueMicrotask(() => {
      calls.push("duplicate");
      next();
    });
  });
  app.use((_req, res) => {
    queueMicrotask(() => {
      calls.push("denied");
      res.sendStatus(401);
    });
  });
  app.get("/private", (_req, res) => res.send("private"));

  expect((await app.handle(buildRequest("/private"))).status).toBe(401);
  expect(calls).toEqual(["duplicate", "denied"]);
});

test("synchronous fallthrough preserves route skipping and fresh per-request state", async () => {
  const app = bunway();
  app.use((req, _res, next) => {
    expect(req.params).toEqual({});
    expect(req.signedCookies).toEqual({});
    req.signedCookies.seen = "yes";
    next();
  });
  app.get("/item/:id", (_req, _res, next) => next("route"));
  app.get("/item/:slug", (req, res) => res.json(req.params));
  for (const slug of ["a", "b"]) {
    const response = await app.handle(buildRequest("/item/" + slug));
    expect(await response.json()).toEqual({ slug });
  }
});

import { expect, test } from "bun:test";
import bunway from "../../src";
import { buildRequest } from "../utils/test-helpers";

for (const expressMode of [false, true]) {
  test(`auth guards only later routes and mounts (express mode: ${expressMode})`, async () => {
    const app = bunway();
    if (expressMode) app.enable("express mode");
    app.get("/public", (_req, res) => res.send("public"));
    app.use((_req, res) => res.sendStatus(401));
    app.get("/private", (_req, res) => res.send("private"));
    const router = bunway.Router();
    router.get("/records", (_req, res) => res.send("private"));
    app.use("/admin", router);

    expect((await app.handle(buildRequest("/public"))).status).toBe(200);
    for (const path of ["/private", "/admin/records"]) {
      expect((await app.handle(buildRequest(path))).status).toBe(401);
    }
  });
}

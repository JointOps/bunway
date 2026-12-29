import { describe, expect, it } from "bun:test";
import { bunway } from "../../../src";

const make = () => { const app: any = bunway(); app.set("env", "test"); return app; };
const get = (app: any, path: string) => app.handle(new Request("http://x" + path)) as Promise<Response>;

describe("patterns", () => {
  it("answers parameters without text between them quickly, and splits them as before", async () => {
    const app = make();
    app.get("/:a:b:c/x", (req: any, res: any) => res.json(req.params));
    app.get("/:a:b?/y", (req: any, res: any) => res.json(req.params));
    expect(await (await get(app, "/abcde/x")).json()).toEqual({ a: "abc", b: "d", c: "e" });
    expect(await (await get(app, "/abc/y")).json()).toEqual({ a: "abc" });
    expect((await get(app, "/ab/x")).status).toBe(404);
    const start = performance.now();
    expect((await get(app, "/" + "a".repeat(4000))).status).toBe(404);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it("keeps named groups of one pattern away from the next parameter and the next route", async () => {
    const app = make();
    app.get("/a/:x((?<n>\\d+)-(\\d+))/:y", (req: any, res: any) => res.json(req.params));
    app.get("/b/:x((?<n>\\d+))/:y", (req: any, res: any) => res.json(req.params));
    expect(await (await get(app, "/a/1-2/z")).json()).toEqual({ x: "1-2", y: "z" });
    expect(await (await get(app, "/b/1/z")).json()).toEqual({ x: "1", y: "z" });
  });

  it("refuses back references in text patterns, where group numbers mean nothing", () => {
    expect(() => make().get("/:x((a|b)\\1)", () => {})).toThrow("regular expression");
    expect(() => make().get("/:x((?<q>a|b)\\k<q>)", () => {})).toThrow("regular expression");
  });

  it("allows them in a RegExp", async () => {
    const app = make();
    app.get(/^\/(a|b)-\1$/, (req: any, res: any) => res.json(req.params));
    expect((await get(app, "/a-a")).status).toBe(200);
    expect((await get(app, "/a-b")).status).toBe(404);
  });
});

describe("a returned Response", () => {
  it("that has been used before is an error and not an empty page", async () => {
    const app = make();
    const logged: string[] = [];
    app.set("logger", { error: (message: string) => logged.push(message), warn() {}, info() {} });
    const cached = new Response("cached");
    app.get("/", () => cached);
    app.get("/clone", () => cached2.clone());
    const cached2 = new Response("again");
    expect(await (await get(app, "/")).text()).toBe("cached");
    app.set("env", "development");
    const second = await get(app, "/");
    expect(second.status).toBe(500);
    expect(logged.join()).toContain("clone()");
    for (let i = 0; i < 2; i++) expect(await (await get(app, "/clone")).text()).toBe("again");
  });
});

describe("res.send(Blob) after res.write()", () => {
  it("completes the stream", async () => {
    const app = make();
    app.get("/", (_req: any, res: any) => { res.write("a"); res.send(new Blob(["b".repeat(300_000)])); });
    expect(await (await get(app, "/")).text()).toHaveLength(300_001);
  });
});

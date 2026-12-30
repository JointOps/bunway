import { describe, expect, it } from "bun:test";
import { BunRequest, hpp, urlencoded } from "../../../src";
import { parseNested } from "../../../src/utils/qs";
import { serve } from "../../utils/serve";

describe("parseNested()", () => {
  const cases: Array<[string, unknown]> = [
    ["a[b]=1&c[]=2&c[]=3", { a: { b: "1" }, c: ["2", "3"] }],
    ["a=1&a=2&b=", { a: ["1", "2"], b: "" }],
    ["a%5Bb%5D%5Bc%5D=x+y&d=%26", { a: { b: { c: "x y" } }, d: "&" }],
    ["a[1]=y&a[0]=x&a[5]=z", { a: ["x", "y", "z"] }],
    ["a[0][n]=1&a[1][n]=2", { a: [{ n: "1" }, { n: "2" }] }],
    ["a[9999999]=1", { a: { 9999999: "1" } }],
    ["a[b=1&=2&&c", { "a[b": "1", c: "" }],
    ["bad=%zz", { bad: "%zz" }],
    ["", {}],
  ];
  for (const [input, expected] of cases) {
    it(JSON.stringify(input), () => expect(parseNested(input)).toEqual(expected as any));
  }

  it("cannot reach a prototype", () => {
    for (const input of ["__proto__[x]=1", "a[__proto__][x]=1", "constructor[prototype][x]=1", "a[constructor][prototype][x]=1", "__proto__=1"]) {
      const result: any = parseNested(input);
      expect(({} as any).x).toBeUndefined();
      expect(result.x).toBeUndefined();
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    }
  });

  it("limits depth and the number of fields, quickly", () => {
    const start = performance.now();
    expect(() => parseNested("a" + "[b]".repeat(10_000) + "=1")).toThrow("nested deeper than 32");
    expect(() => parseNested("[".repeat(100_000) + "=1")).not.toThrow();
    expect(() => parseNested("a=1&".repeat(200_000))).toThrow("more than 1000 fields");
    expect(performance.now() - start).toBeLessThan(50);
    expect(parseNested("a" + "[b]".repeat(32) + "=1")).toBeDefined();
  });
});

const query = (search: string): any => new BunRequest(new Request("http://localhost/" + search)).query;

describe("req.query", () => {
  it("has only the real keys", () => {
    const q = query("?a=1&b=2&b=3&sort=asc");
    expect(Object.keys(q)).toEqual(["a", "b", "sort"]);
    expect(JSON.stringify(q)).toBe('{"a":"1","b":["2","3"],"sort":"asc"}');
    expect([q.get("a"), q.get("b"), q.getAll("b"), q.has("a"), q.has("x"), q.get("x")]).toEqual(["1", "2", ["2", "3"], true, false, null]);
  });

  it("is safe with names that are also methods or prototype keys", () => {
    const q = query("?get=x&has=y&__proto__=a&__proto__=b&toString=t");
    expect(q.get("get")).toBe("x");
    expect(q.has("toString")).toBe(true);
    expect(query("?a=1").has("toString")).toBe(false);
    expect(Array.isArray(Object.getPrototypeOf(q))).toBe(false);
  });

  it("can be nested or custom with the query parser setting", async () => {
    const { url } = serve((app) => {
      app.set("query parser", "extended");
      app.get("/", (q: any, s: any) => s.json(q.query));
    });
    expect(await (await fetch(url + "/?a[b]=1")).json()).toEqual({ a: { b: "1" } });
    const custom = serve((app) => {
      app.set("query parser", (s: string) => ({ raw: s }));
      app.get("/", (q: any, s: any) => s.json(q.query));
    });
    expect(await (await fetch(custom.url + "/?a=1")).json()).toEqual({ raw: "a=1" });
  });
});

describe("urlencoded()", () => {
  const post = (url: string, body: string) =>
    fetch(url, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });

  it("nests with extended: true and keeps repeated fields without it", async () => {
    const { url } = serve((app) => {
      app.post("/nested", urlencoded({ extended: true }), (q: any, s: any) => s.json(q.body));
      app.post("/flat", urlencoded({ extended: false }), (q: any, s: any) => s.json(q.body));
      app.post("/few", urlencoded({ parameterLimit: 2 }), (q: any, s: any) => s.json(q.body));
    });
    expect(await (await post(url + "/nested", "a[b]=1&c[]=2&c[]=3")).json()).toEqual({ a: { b: "1" }, c: ["2", "3"] });
    expect(await (await post(url + "/flat", "a[b]=1&c=2&c=3")).json()).toEqual({ "a[b]": "1", c: ["2", "3"] });
    expect((await post(url + "/few", "a=1&b=2&c=3")).status).toBe(400);
    expect((await post(url + "/nested", "a" + "[b]".repeat(40) + "=1")).status).toBe(400);
  });
});

describe("hpp()", () => {
  it("reduces repeated query values everywhere and keeps the originals", async () => {
    const { url } = serve((app) => {
      app.use(hpp({ whitelist: ["tag"] }));
      app.get("/", (q: any, s: any) => s.json([q.query.role, q.query.get("role"), q.query.tag, q.queryPolluted, q.locals.queryPolluted]));
    });
    const res = await fetch(url + "/?role=user&role=admin&tag=a&tag=b");
    const polluted = { role: ["user", "admin"] };
    expect(await res.json()).toEqual(["admin", "admin", ["a", "b"], polluted, polluted]);
  });

  it("survives a malformed escape", async () => {
    const { url } = serve((app) => { app.use(hpp()); app.get("/", (q: any, s: any) => s.json(q.query)); });
    expect((await fetch(url + "/?a=%zz&a=%E0%A4%A")).status).toBe(200);
  });

  it("turns a huge index into a key instead of a huge array", () => {
    const { items } = parseNested("items[4294967294]=a&items[x]=b") as { items: Record<string, string> };
    expect(items).toEqual({ "4294967294": "a", x: "b" });
  });
});

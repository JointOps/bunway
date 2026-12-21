/**
 * Regression tests for serveStatic() audit findings:
 * - stat cache keyed on the raw URL with no eviction (unbounded growth)
 * - misses never cached (every non-static request hit the filesystem)
 * - If-Modified-Since never produced a 304 (ms vs s precision)
 * - If-None-Match lists and "*" unsupported
 * - malformed % escapes crashed with a 500
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as fs from "fs";
import { mkdtemp, rm, utimes, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import bunway, { serveStatic } from "../../../src";

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "bunway-mw-static-"));
  await writeFile(join(root, "a.txt"), "hello static");
  // An mtime with a millisecond component, as real files have.
  await utimes(join(root, "a.txt"), new Date("2026-01-02T03:04:05.678Z"), new Date("2026-01-02T03:04:05.678Z"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function makeApp(options: Parameters<typeof serveStatic>[1] = {}) {
  const app = bunway();
  app.use(serveStatic(root, options));
  app.use((_req, res) => res.status(404).send("fallthrough"));
  return app;
}

const get = (app: ReturnType<typeof bunway>, path: string, headers: Record<string, string> = {}) =>
  app.handle(new Request("http://localhost" + path, { headers }));

let spies: Array<{ mockRestore(): void }> = [];
afterEach(() => {
  for (const s of spies) s.mockRestore();
  spies = [];
});

function countFsCalls() {
  const calls = { n: 0 };
  for (const name of ["existsSync", "statSync", "realpathSync"] as const) {
    const original = fs[name] as (...args: unknown[]) => unknown;
    const spy = spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      calls.n++;
      return original(...args);
    }) as never);
    spies.push(spy);
  }
  return calls;
}

describe("serveStatic: conditional requests", () => {
  it("returns 304 for If-Modified-Since equal to Last-Modified", async () => {
    const app = makeApp();
    const first = await get(app, "/a.txt");
    const lastModified = first.headers.get("last-modified")!;
    expect(lastModified).toBe("Fri, 02 Jan 2026 03:04:05 GMT");

    const second = await get(app, "/a.txt", { "If-Modified-Since": lastModified });
    expect(second.status).toBe(304);
  });

  it("returns 200 for If-Modified-Since before the file's mtime", async () => {
    const app = makeApp();
    const response = await get(app, "/a.txt", { "If-Modified-Since": "Fri, 02 Jan 2026 03:04:04 GMT" });
    expect(response.status).toBe(200);
  });

  it("ignores an unparseable If-Modified-Since", async () => {
    const app = makeApp();
    const response = await get(app, "/a.txt", { "If-Modified-Since": "not a date" });
    expect(response.status).toBe(200);
  });

  it("returns 304 when If-None-Match lists the current ETag among others", async () => {
    const app = makeApp();
    const etag = (await get(app, "/a.txt")).headers.get("etag")!;
    const response = await get(app, "/a.txt", { "If-None-Match": `"other", ${etag} , "x"` });
    expect(response.status).toBe(304);
  });

  it("compares ETags weakly (W/ prefix ignored)", async () => {
    const app = makeApp();
    const etag = (await get(app, "/a.txt")).headers.get("etag")!;
    const strong = etag.replace(/^W\//, "");
    expect((await get(app, "/a.txt", { "If-None-Match": strong })).status).toBe(304);
  });

  it("returns 304 for If-None-Match: *", async () => {
    const app = makeApp();
    expect((await get(app, "/a.txt", { "If-None-Match": "*" })).status).toBe(304);
  });

  it("If-None-Match takes precedence over If-Modified-Since", async () => {
    const app = makeApp();
    const lastModified = (await get(app, "/a.txt")).headers.get("last-modified")!;
    const response = await get(app, "/a.txt", { "If-None-Match": '"stale"', "If-Modified-Since": lastModified });
    expect(response.status).toBe(200);
  });
});

describe("serveStatic: malformed percent-escapes", () => {
  it("falls through instead of crashing when fallthrough is on", async () => {
    const app = makeApp();
    const response = await get(app, "/%E0%A4%A");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("fallthrough");
  });

  it("responds 400 when fallthrough is off", async () => {
    const app = makeApp({ fallthrough: false });
    const response = await get(app, "/bad%");
    expect(response.status).toBe(400);
  });
});

describe("serveStatic: stat cache", () => {
  it("caches misses so repeated non-static requests do not touch the filesystem", async () => {
    const app = makeApp();
    expect((await get(app, "/api/users")).status).toBe(404);

    const calls = countFsCalls();
    for (let i = 0; i < 20; i++) {
      expect(await (await get(app, "/api/users")).text()).toBe("fallthrough");
    }
    expect(calls.n).toBe(0);
  });

  it("shares one cache entry between URL spellings of the same file", async () => {
    const app = makeApp();
    expect((await get(app, "/a.txt")).status).toBe(200);

    const calls = countFsCalls();
    for (const path of ["//a.txt", "///a.txt", "/./a.txt", "//////a.txt"]) {
      const response = await get(app, path);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("hello static");
    }
    expect(calls.n).toBe(0);
  });

  it("is bounded: the oldest entries are evicted when it is full", async () => {
    const app = makeApp();
    await get(app, "/first-miss");
    for (let i = 0; i < 6000; i++) await get(app, `/miss-${i}`);

    const calls = countFsCalls();
    await get(app, "/first-miss");
    expect(calls.n).toBeGreaterThan(0);
  });

  it("expires entries after statCacheTtl", async () => {
    const app = makeApp({ statCacheTtl: 20 });
    expect((await get(app, "/later.txt")).status).toBe(404);
    await writeFile(join(root, "later.txt"), "now here");
    await Bun.sleep(40);
    const response = await get(app, "/later.txt");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("now here");
  });

  it("statCacheTtl: 0 disables caching (new files are visible immediately)", async () => {
    const app = makeApp({ statCacheTtl: 0 });
    expect((await get(app, "/fresh.txt")).status).toBe(404);
    await writeFile(join(root, "fresh.txt"), "fresh");
    expect((await get(app, "/fresh.txt")).status).toBe(200);
  });
});

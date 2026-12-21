/**
 * Regression tests for the v1.1.1 security/correctness hotfix.
 * Each describe block covers one finding from the December 2026 audit.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants } from "zlib";
import bunway, { compression, cors, errorHandler, HttpError, json, serveStatic, text, urlencoded } from "../../../src";
import { buildRequest } from "../../utils/test-helpers";

let tmp = "";
let publicDir = "";

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "bunway-hardening-"));
  publicDir = join(tmp, "public");
  await mkdir(join(publicDir, ".git"), { recursive: true });
  await mkdir(join(publicDir, "assets"), { recursive: true });
  await writeFile(join(publicDir, "ok.txt"), "public file");
  await writeFile(join(publicDir, ".git", "config"), "[core] repo secret");
  await writeFile(join(publicDir, "assets", "app.js"), "console.log(1)");
  await writeFile(join(tmp, "secret.txt"), "TOP SECRET");
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("compression: brotli quality", () => {
  it("compresses with brotli quality 4 instead of the blocking default of 11", async () => {
    const app = bunway();
    app.use(compression());
    const payload = Array.from({ length: 1500 }, (_, i) => ({ id: i, name: `user${i}`, email: `u${i}@example.com` }));
    app.get("/big", (req, res) => res.json(payload));

    const response = await app.handle(buildRequest("/big", { headers: { "Accept-Encoding": "br" } }));
    expect(response.headers.get("content-encoding")).toBe("br");

    const body = Buffer.from(await response.arrayBuffer());
    const source = Buffer.from(JSON.stringify(payload), "utf-8");
    const expected = brotliCompressSync(source, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } });

    expect(brotliDecompressSync(body).toString("utf-8")).toBe(source.toString("utf-8"));
    expect(body.equals(expected)).toBe(true);
  });
});

describe("res.sendFile: root containment", () => {
  function fileApp() {
    const app = bunway();
    app.get("/file", (req, res) => res.sendFile(String(req.query.p), { root: publicDir }));
    return app;
  }

  it("serves a file inside root", async () => {
    const response = await fileApp().handle(buildRequest("/file?p=ok.txt"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("public file");
  });

  it("resolves a leading-slash path against root, like Express", async () => {
    const response = await fileApp().handle(buildRequest("/file?p=/ok.txt"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("public file");
  });

  it("rejects ../ traversal out of root with 403", async () => {
    const response = await fileApp().handle(buildRequest(`/file?p=${encodeURIComponent("../secret.txt")}`));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("TOP SECRET");
  });

  it("does not serve an absolute path outside root", async () => {
    const outside = join(tmp, "secret.txt");
    const response = await fileApp().handle(buildRequest(`/file?p=${encodeURIComponent(outside)}`));
    expect(response.status).not.toBe(200);
    expect(await response.text()).not.toContain("TOP SECRET");
  });

  it("rejects ../ segments even without a root", async () => {
    const app = bunway();
    app.get("/file", (req, res) => res.sendFile(`${publicDir}/../secret.txt`));
    const response = await app.handle(buildRequest("/file"));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("TOP SECRET");
  });
});

describe("cors: credentials with wildcard origin", () => {
  const evil = "https://evil.example";

  it("does not reflect an arbitrary origin when credentials are on and origin is the default", async () => {
    const app = bunway();
    app.use(cors({ credentials: true }));
    app.get("/me", (req, res) => res.json({ ok: true }));

    const response = await app.handle(buildRequest("/me", { headers: { Origin: evil } }));
    expect(response.headers.get("access-control-allow-origin")).not.toBe(evil);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("does not reflect an arbitrary origin when an origin function returns '*' with credentials", async () => {
    const app = bunway();
    app.use(cors({ credentials: true, origin: () => "*" }));
    app.get("/me", (req, res) => res.json({ ok: true }));

    const response = await app.handle(buildRequest("/me", { headers: { Origin: evil } }));
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("does not reflect an arbitrary origin on preflight", async () => {
    const app = bunway();
    app.use(cors({ credentials: true }));
    app.post("/me", (req, res) => res.json({ ok: true }));

    const response = await app.handle(
      buildRequest("/me", { method: "OPTIONS", headers: { Origin: evil, "Access-Control-Request-Method": "POST" } })
    );
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("still reflects the origin when origin: true is set explicitly", async () => {
    const app = bunway();
    app.use(cors({ credentials: true, origin: true }));
    app.get("/me", (req, res) => res.json({ ok: true }));

    const response = await app.handle(buildRequest("/me", { headers: { Origin: "https://app.example" } }));
    expect(response.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
  });
});

describe("serveStatic: dot-directories", () => {
  function staticApp(options = {}) {
    const app = bunway();
    app.use(serveStatic(publicDir, options));
    return app;
  }

  it("does not serve files inside a dot-directory by default", async () => {
    const response = await staticApp().handle(buildRequest("/.git/config"));
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("repo secret");
  });

  it("does not serve files inside a percent-encoded dot-directory", async () => {
    const response = await staticApp().handle(buildRequest("/%2egit/config"));
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("repo secret");
  });

  it("returns 403 for a dot-directory with dotfiles: 'deny'", async () => {
    const response = await staticApp({ dotfiles: "deny" }).handle(buildRequest("/.git/config"));
    expect(response.status).toBe(403);
  });

  it("serves a dot-directory with dotfiles: 'allow'", async () => {
    const response = await staticApp({ dotfiles: "allow" }).handle(buildRequest("/.git/config"));
    expect(response.status).toBe(200);
  });

  it("still serves regular nested files", async () => {
    const response = await staticApp().handle(buildRequest("/assets/app.js"));
    expect(response.status).toBe(200);
  });

  it("allows a root directory whose own path contains a dot-directory", async () => {
    const dottedRoot = join(tmp, ".hidden-root");
    await mkdir(dottedRoot, { recursive: true });
    await writeFile(join(dottedRoot, "index.txt"), "dotted root");
    const app = bunway();
    app.use(serveStatic(dottedRoot));
    const response = await app.handle(buildRequest("/index.txt"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("dotted root");
  });
});

describe("body parsers: size limits", () => {
  function post(body: BodyInit, contentType: string, extraHeaders: Record<string, string> = {}) {
    return buildRequest("/", {
      method: "POST",
      headers: { "Content-Type": contentType, ...extraHeaders },
      body,
      // @ts-expect-error duplex is required by Bun/undici for streaming request bodies
      duplex: "half",
    });
  }

  function limitedApp(parser: ReturnType<typeof json>) {
    const app = bunway();
    app.use(parser);
    app.post("/", (req, res) => res.json({ ok: true }));
    return app;
  }

  it("honours a string limit on json()", async () => {
    const app = limitedApp(json({ limit: "1kb" as any }));
    const response = await app.handle(post(JSON.stringify({ x: "a".repeat(5000) }), "application/json"));
    expect(response.status).toBe(413);
  });

  it("honours a string limit on urlencoded()", async () => {
    const app = limitedApp(urlencoded({ limit: "1kb" as any }));
    const response = await app.handle(post(`x=${"a".repeat(5000)}`, "application/x-www-form-urlencoded"));
    expect(response.status).toBe(413);
  });

  it("honours a string limit on text()", async () => {
    const app = limitedApp(text({ limit: "1kb" as any }));
    const response = await app.handle(post("a".repeat(5000), "text/plain"));
    expect(response.status).toBe(413);
  });

  it("still accepts a body under a string limit", async () => {
    const app = limitedApp(json({ limit: "10kb" as any }));
    const response = await app.handle(post(JSON.stringify({ x: "small" }), "application/json"));
    expect(response.status).toBe(200);
  });

  it("throws on an unparseable limit instead of silently falling back", () => {
    expect(() => json({ limit: "lots" as any })).toThrow(TypeError);
  });

  it("rejects an oversized Content-Length without reading the body", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled++ >= 64) return controller.close();
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const app = limitedApp(json({ limit: 1024 }));
    const response = await app.handle(post(stream, "application/json", { "Content-Length": String(10 * 1024 * 1024) }));
    expect(response.status).toBe(413);
    expect(pulled).toBeLessThanOrEqual(1);
  });

  it("stops reading a streamed body once it exceeds the limit", async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    let bytesPulled = 0;
    const totalChunks = 256; // 16 MB if fully read
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ >= totalChunks) return controller.close();
        bytesPulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const app = limitedApp(json({ limit: 1024 }));
    const response = await app.handle(post(stream, "application/json"));
    expect(response.status).toBe(413);
    expect(bytesPulled).toBeLessThan(4 * 1024 * 1024);
  });
});

describe("json(): content-type matching", () => {
  function echoApp() {
    const app = bunway();
    app.use(json());
    app.post("/", (req, res) => res.json({ parsed: req.isBodyParsed(), body: req.isBodyParsed() ? req.body : null }));
    return app;
  }

  function post(contentType: string) {
    return buildRequest("/", { method: "POST", headers: { "Content-Type": contentType }, body: '{"a":1}' });
  }

  it("does not parse text/plain that mentions application/json in a parameter", async () => {
    const response = await echoApp().handle(post("text/plain; x=application/json"));
    expect(await response.json()).toEqual({ parsed: false, body: null });
  });

  it("parses application/json with a charset parameter", async () => {
    const response = await echoApp().handle(post("application/json; charset=utf-8"));
    expect(await response.json()).toEqual({ parsed: true, body: { a: 1 } });
  });

  it("matches the media type case-insensitively", async () => {
    const response = await echoApp().handle(post("Application/JSON"));
    expect(await response.json()).toEqual({ parsed: true, body: { a: 1 } });
  });
});

describe("errorHandler: production-safe defaults", () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    else process.env.NODE_ENV = originalEnv;
  });

  function failingApp(options?: Parameters<typeof errorHandler>[0], error: unknown = new Error("postgres://admin:hunter2@db")) {
    const app = bunway();
    app.get("/boom", () => {
      throw error;
    });
    app.use(errorHandler(options));
    return app;
  }

  for (const env of [undefined, "production", "test"]) {
    it(`hides the message and stack of unexpected errors when NODE_ENV=${env ?? "(unset)"}`, async () => {
      if (env === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
      else process.env.NODE_ENV = env;

      const response = await failingApp().handle(buildRequest("/boom"));
      const body = (await response.json()) as Record<string, unknown>;
      expect(response.status).toBe(500);
      expect(body.error).toBe("Internal Server Error");
      expect(body.stack).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("hunter2");
    });
  }

  it("shows details when NODE_ENV=development", async () => {
    process.env.NODE_ENV = "development";
    const response = await failingApp().handle(buildRequest("/boom"));
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe("postgres://admin:hunter2@db");
    expect(typeof body.stack).toBe("string");
  });

  it("shows details when development: true is passed explicitly", async () => {
    process.env.NODE_ENV = "production";
    const response = await failingApp({ development: true }).handle(buildRequest("/boom"));
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe("postgres://admin:hunter2@db");
  });

  it("still returns the message of an HttpError in production", async () => {
    process.env.NODE_ENV = "production";
    const response = await failingApp(undefined, new HttpError(400, "Email is required")).handle(buildRequest("/boom"));
    expect(response.status).toBe(400);
    expect(((await response.json()) as Record<string, unknown>).error).toBe("Email is required");
  });
});

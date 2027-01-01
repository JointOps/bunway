import { join } from "node:path";
import { describe, it, expect, afterEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import bunway from "../../src";

describe("Acceptance: Phase 2 features (full HTTP round-trip)", () => {
  let dir: string | undefined;
  let server: ReturnType<typeof Bun.serve> | null = null;

  afterEach(async () => {
    if (server) {
      server.stop();
      server = null;
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("req.fresh returns 304 via real HTTP", async () => {
    const app = bunway();
    app.get("/data", (req, res) => {
      res.set("ETag", '"v1"');
      if (req.fresh) {
        res.status(304).end();
        return;
      }
      res.json({ data: "hello" });
    });

    server = app.listen({ port: 0 });
    const port = server.port;

    const response = await fetch(`http://localhost:${port}/data`, {
      headers: { "If-None-Match": '"v1"' },
    });
    expect(response.status).toBe(304);
  });

  it("res.sendFile() returns 206 for Range requests via real HTTP", async () => {
    dir = mkdtempSync(join(tmpdir(), "bunway-phase2-"));
    const TEST_FILE = join(dir, "video.bin");
    writeFileSync(TEST_FILE, "0123456789ABCDEF"); // 16 bytes

    const app = bunway();
    app.get("/download", async (req, res) => {
      await res.sendFile(TEST_FILE);
    });

    server = app.listen({ port: 0 });
    const port = server.port;

    const response = await fetch(`http://localhost:${port}/download`, {
      headers: { Range: "bytes=0-7" },
    });
    expect(response.status).toBe(206);
    const body = await response.text();
    expect(body).toBe("01234567");
    expect(response.headers.get("Content-Range")).toBe("bytes 0-7/16");

  });

  it("res.jsonp() returns JSONP via real HTTP", async () => {
    const app = bunway();
    app.get("/api", (req, res) => res.jsonp({ name: "test" }));

    server = app.listen({ port: 0 });
    const port = server.port;

    const response = await fetch(`http://localhost:${port}/api?callback=handle`);
    expect(response.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    const body = await response.text();
    expect(body).toContain("handle");
  });

  it("req.res and res.req cross-references work via real HTTP", async () => {
    const app = bunway();
    let crossRefsOk = false;
    app.get("/check", (req, res) => {
      crossRefsOk = req.res === res && res.req === req;
      res.json({ crossRefsOk });
    });

    server = app.listen({ port: 0 });
    const port = server.port;

    const response = await fetch(`http://localhost:${port}/check`);
    const body = await response.json();
    expect(body.crossRefsOk).toBe(true);
  });

  it("req.range() parses Range header correctly via real HTTP", async () => {
    const app = bunway();
    app.get("/partial", (req, res) => {
      const range = req.range(16);
      if (Array.isArray(range) && range.length > 0) {
        res.json({ type: range.type, start: range[0]!.start, end: range[0]!.end });
      } else {
        res.json({ range: null });
      }
    });

    server = app.listen({ port: 0 });
    const port = server.port;

    const response = await fetch(`http://localhost:${port}/partial`, {
      headers: { Range: "bytes=2-5" },
    });
    const body = await response.json() as { type: string; start: number; end: number };
    expect(body.type).toBe("bytes");
    expect(body.start).toBe(2);
    expect(body.end).toBe(5);
  });

  it("req.range() returns undefined when no Range header via real HTTP", async () => {
    const app = bunway();
    app.get("/partial", (req, res) => {
      const range = req.range(16);
      res.json({ hasRange: range !== undefined });
    });

    server = app.listen({ port: 0 });
    const port = server.port;

    const response = await fetch(`http://localhost:${port}/partial`);
    const body = await response.json() as { hasRange: boolean };
    expect(body.hasRange).toBe(false);
  });

  it("res.sendFile() returns 304 for matching If-None-Match via real HTTP", async () => {
    dir = mkdtempSync(join(tmpdir(), "bunway-phase2-"));
    const TEST_FILE = join(dir, "video.bin");
    writeFileSync(TEST_FILE, "0123456789ABCDEF");

    const etag = '"static-etag-v1"';
    const app = bunway();
    app.get("/file", async (req, res) => {
      res.set("ETag", etag);
      if (req.fresh) {
        res.status(304).end();
        return;
      }
      await res.sendFile(TEST_FILE);
    });

    server = app.listen({ port: 0 });
    const port = server.port;

    const first = await fetch(`http://localhost:${port}/file`);
    expect(first.status).toBe(200);

    const second = await fetch(`http://localhost:${port}/file`, {
      headers: { "If-None-Match": etag },
    });
    expect(second.status).toBe(304);

  });
});

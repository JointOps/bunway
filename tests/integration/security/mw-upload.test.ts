/**
 * Regression tests for upload() (multipart) audit findings:
 * - part headers buffered without a cap and rescanned quadratically
 * - files already written to disk left behind when a later part fails
 * - quoted boundary parameter rejected
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import bunway, { upload } from "../../../src";
import { buildRequest } from "../../utils/test-helpers";

let tmp = "";

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "bunway-mw-upload-"));
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function filePart(boundary: string, name: string, filename: string, data: string): string {
  return (
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${name}"; filename="${filename}"\r\n` +
    `Content-Type: text/plain\r\n\r\n` +
    `${data}\r\n`
  );
}

/** Stream a body to the server in fixed-size chunks (simulates network reads). */
function chunkedStream(body: Uint8Array, chunkSize: number): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= body.length) {
        controller.close();
        return;
      }
      controller.enqueue(body.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

describe("upload: part header size cap", () => {
  it("rejects an oversized part header with 400 quickly", async () => {
    const app = bunway();
    app.post("/u", upload.any(), (_req, res) => res.json({ ok: true }));

    const boundary = "B0und4ry";
    // 2 MB header line with no terminating CRLFCRLF until the very end
    const hugeHeader = "X-Pad: " + "a".repeat(2 * 1024 * 1024);
    const body = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="f"\r\n${hugeHeader}\r\n\r\nv\r\n--${boundary}--\r\n`,
    );

    const start = performance.now();
    const response = await app.handle(
      buildRequest("/u", {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
        body: chunkedStream(body, 4096),
        duplex: "half",
      } as RequestInit),
    );
    const elapsed = performance.now() - start;

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/header/i);
    expect(elapsed).toBeLessThan(1000);
  });

  it("still parses headers that arrive split across many small chunks", async () => {
    const app = bunway();
    app.post("/u", upload.any(), (req, res) =>
      res.json({ body: req.body, files: (req.files as any[]).map((f) => [f.originalname, f.buffer.toString()]) }),
    );

    const boundary = "SmallChunks";
    const body = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nhello\r\n` +
        filePart(boundary, "doc", "a.txt", "file-body-1234567890") +
        `--${boundary}--\r\n`,
    );

    const response = await app.handle(
      buildRequest("/u", {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
        body: chunkedStream(body, 3),
        duplex: "half",
      } as RequestInit),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.body).toEqual({ title: "hello" });
    expect(data.files).toEqual([["a.txt", "file-body-1234567890"]]);
  });
});

describe("upload: cleanup of earlier files on failure", () => {
  it("removes files already written by diskStorage when a later part exceeds fileSize", async () => {
    const dest = join(tmp, "cleanup");
    const app = bunway();
    const up = upload({
      storage: upload.diskStorage({ destination: dest }),
      limits: { fileSize: 10 },
    });
    app.post("/u", up.array("docs"), (_req, res) => res.json({ ok: true }));

    const boundary = "CleanupBoundary";
    const body =
      filePart(boundary, "docs", "small.txt", "tiny") +
      filePart(boundary, "docs", "big.txt", "this one is far too large") +
      `--${boundary}--\r\n`;

    const response = await app.handle(
      buildRequest("/u", {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
        body,
      }),
    );

    expect(response.status).toBe(413);
    const left = await readdir(dest).catch(() => [] as string[]);
    expect(left).toEqual([]);
  });

  it("removes earlier files when the body is malformed after a complete file", async () => {
    const dest = join(tmp, "cleanup-malformed");
    const app = bunway();
    const up = upload({ storage: upload.diskStorage({ destination: dest }) });
    app.post("/u", up.any(), (_req, res) => res.json({ ok: true }));

    const boundary = "MalformedBoundary";
    const body = filePart(boundary, "a", "one.txt", "first file") + `--${boundary}\r\nContent-Disposition: form-data; name="b"`;

    const response = await app.handle(
      buildRequest("/u", {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
        body,
      }),
    );

    expect(response.status).toBe(400);
    const left = await readdir(dest).catch(() => [] as string[]);
    expect(left).toEqual([]);
  });
});

describe("upload: quoted boundary", () => {
  it('accepts boundary="..." (RFC 2046 quoted-string)', async () => {
    const app = bunway();
    app.post("/u", upload.single("file"), (req, res) =>
      res.json({ name: req.file?.originalname, content: req.file?.buffer?.toString() }),
    );

    const boundary = "quoted:boundary=with?specials";
    const body = filePart(boundary, "file", "q.txt", "quoted works") + `--${boundary}--\r\n`;

    const response = await app.handle(
      buildRequest("/u", {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary="${boundary}"` },
        body,
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "q.txt", content: "quoted works" });
  });

  it("accepts a quoted boundary followed by other parameters", async () => {
    const app = bunway();
    app.post("/u", upload.none(), (req, res) => res.json(req.body));

    const boundary = "abc123";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="x"\r\n\r\ny\r\n--${boundary}--\r\n`;

    const response = await app.handle(
      buildRequest("/u", {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary="${boundary}"; charset=utf-8` },
        body,
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ x: "y" });
  });
});

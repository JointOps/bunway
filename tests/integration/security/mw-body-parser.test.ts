/**
 * Regression tests for body-parser performance: json/urlencoded/text/raw used
 * to be async functions, so every request (even a GET) allocated promises.
 * They must now call next() synchronously and return undefined when there is
 * nothing to parse, and still parse normally (asynchronously) otherwise.
 */
import { describe, expect, it } from "bun:test";
import bunway, { json, raw, text, urlencoded } from "../../../src";
import { BunRequest } from "../../../src/core/request";
import { BunResponse } from "../../../src/core/response";

const parsers = {
  json: { make: json, type: "application/json", body: '{"a":1}', expected: { a: 1 } },
  urlencoded: { make: urlencoded, type: "application/x-www-form-urlencoded", body: "a=1", expected: { a: "1" } },
  text: { make: text, type: "text/plain", body: "hello", expected: "hello" },
  raw: { make: raw, type: "application/octet-stream", body: "bytes", expected: "bytes" },
} as const;

function call(handler: ReturnType<typeof json>, request: Request) {
  const req = new BunRequest(request, new URL(request.url).pathname);
  const res = new BunResponse();
  let nextCalls = 0;
  const result = handler(req as never, res as never, () => {
    nextCalls++;
  });
  return { result, nextCalls: () => nextCalls, req };
}

describe("body parsers: synchronous fast path", () => {
  for (const [name, p] of Object.entries(parsers)) {
    it(`${name}() returns synchronously for a GET without a body`, () => {
      const { result, nextCalls } = call(p.make(), new Request("http://localhost/"));
      expect(result).toBeUndefined();
      expect(nextCalls()).toBe(1);
    });

    it(`${name}() returns synchronously for a non-matching content type`, () => {
      const { result, nextCalls } = call(
        p.make(),
        new Request("http://localhost/", { method: "POST", headers: { "content-type": "image/png" }, body: "x" }),
      );
      expect(result).toBeUndefined();
      expect(nextCalls()).toBe(1);
    });

    it(`${name}() still parses a matching body`, async () => {
      const app = bunway();
      app.use(p.make());
      app.post("/", (req, res) => {
        const body = Buffer.isBuffer(req.body) ? req.body.toString() : req.body;
        res.json({ body });
      });
      const response = await app.handle(
        new Request("http://localhost/", { method: "POST", headers: { "content-type": p.type }, body: p.body }),
      );
      expect(response.status).toBe(200);
      expect((await response.json()).body).toEqual(p.expected);
    });

    it(`${name}() still forwards parse errors to the error handler`, async () => {
      const app = bunway();
      app.use(p.make({ limit: 2 }));
      app.post("/", (_req, res) => res.json({ reached: true }));
      const response = await app.handle(
        new Request("http://localhost/", { method: "POST", headers: { "content-type": p.type }, body: p.body }),
      );
      expect(response.status).toBe(413);
    });
  }
});

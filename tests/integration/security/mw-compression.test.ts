/**
 * Regression tests for compression() Accept-Encoding negotiation:
 * substring matching picked encodings the client had refused with q=0.
 */
import { describe, expect, it } from "bun:test";
import bunway, { compression } from "../../../src";

const BIG = JSON.stringify({ data: "x".repeat(4096) });

async function encodingFor(acceptEncoding: string | null): Promise<string | null> {
  const app = bunway();
  app.use(compression());
  app.get("/big", (_req, res) => res.type("application/json").send(BIG));
  const headers: Record<string, string> = {};
  if (acceptEncoding !== null) headers["Accept-Encoding"] = acceptEncoding;
  const response = await app.handle(new Request("http://localhost/big", { headers }));
  expect(response.status).toBe(200);
  return response.headers.get("content-encoding");
}

describe("compression: Accept-Encoding negotiation", () => {
  it("never picks an encoding refused with q=0", async () => {
    expect(await encodingFor("br;q=0, gzip")).toBe("gzip");
    expect(await encodingFor("gzip;q=0, deflate")).toBe("deflate");
    expect(await encodingFor("br;q=0, gzip;q=0, deflate;q=0")).toBeNull();
    expect(await encodingFor("br;q=0.0, gzip;q=0.000")).toBeNull();
  });

  it("honours q-values when choosing", async () => {
    expect(await encodingFor("br;q=0.1, gzip;q=0.9")).toBe("gzip");
    expect(await encodingFor("deflate, gzip;q=0.5")).toBe("deflate");
  });

  it("prefers br > gzip > deflate at equal q", async () => {
    expect(await encodingFor("deflate, gzip, br")).toBe("br");
    expect(await encodingFor("deflate, gzip")).toBe("gzip");
    expect(await encodingFor("*")).toBe("br");
  });

  it("respects wildcard q-values and explicit overrides", async () => {
    expect(await encodingFor("*;q=0")).toBeNull();
    expect(await encodingFor("gzip, *;q=0")).toBe("gzip");
    expect(await encodingFor("br;q=0, *")).toBe("gzip");
  });

  it("does not compress when only identity is acceptable", async () => {
    expect(await encodingFor("identity")).toBeNull();
    expect(await encodingFor("identity, *;q=0")).toBeNull();
    expect(await encodingFor("")).toBeNull();
    expect(await encodingFor(null)).toBeNull();
  });

  it("is case-insensitive and tolerates whitespace", async () => {
    expect(await encodingFor("  GZIP ; Q=1 ")).toBe("gzip");
  });

  it("does not match encodings by substring", async () => {
    expect(await encodingFor("x-brotli-ish, notgzip")).toBeNull();
  });
});

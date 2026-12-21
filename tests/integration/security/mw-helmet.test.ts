/**
 * Regression tests for helmet() audit findings:
 * - camelCase CSP directive keys were emitted verbatim (invalid CSP)
 * - hidePoweredBy sent an empty X-Powered-By header instead of none
 */
import { describe, expect, it } from "bun:test";
import bunway, { helmet } from "../../../src";

async function headersFor(options: Parameters<typeof helmet>[0]): Promise<Headers> {
  const app = bunway();
  app.use(helmet(options));
  app.get("/", (_req, res) => res.send("ok"));
  const response = await app.handle(new Request("http://localhost/"));
  return response.headers;
}

describe("helmet: CSP directive names", () => {
  it("converts camelCase directive keys to kebab-case", async () => {
    const headers = await headersFor({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "https://cdn.example.com"],
          upgradeInsecureRequests: [],
        },
      },
    });
    expect(headers.get("content-security-policy")).toBe(
      "default-src 'self'; script-src 'self' https://cdn.example.com; upgrade-insecure-requests",
    );
  });

  it("keeps kebab-case directive keys working", async () => {
    const headers = await headersFor({
      contentSecurityPolicy: { directives: { "default-src": "'none'", "img-src": ["'self'", "data:"] } },
    });
    expect(headers.get("content-security-policy")).toBe("default-src 'none'; img-src 'self' data:");
  });
});

describe("helmet: hidePoweredBy", () => {
  it("does not send an X-Powered-By header at all (default)", async () => {
    const headers = await headersFor({});
    expect(headers.has("x-powered-by")).toBe(false);
  });

  it("does not send an X-Powered-By header when hidePoweredBy is true", async () => {
    const headers = await headersFor({ hidePoweredBy: true });
    expect(headers.has("x-powered-by")).toBe(false);
  });
});

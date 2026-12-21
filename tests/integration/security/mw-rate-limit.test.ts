/**
 * Regression tests for rateLimit() default key generation:
 * keying on the full IPv6 address let a client rotate through its /64 to
 * bypass the limit (and grow the store without bound).
 */
import { describe, expect, it } from "bun:test";
import bunway, { rateLimit } from "../../../src";

function appWith(limiter: ReturnType<typeof rateLimit>) {
  const app = bunway();
  app.set("trust proxy", true);
  app.use(limiter);
  app.get("/", (_req, res) => res.json({ ok: true }));
  return app;
}

const from = (ip: string) => new Request("http://localhost/", { headers: { "X-Forwarded-For": ip } });

describe("rateLimit: IPv6 subnet keying", () => {
  it("counts every address in one IPv6 /64 against the same limit", async () => {
    const limiter = rateLimit({ max: 3, windowMs: 60_000 });
    const app = appWith(limiter);

    const statuses: number[] = [];
    for (let i = 1; i <= 5; i++) {
      const response = await app.handle(from(`2001:db8:abcd:12::${i.toString(16)}`));
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(limiter.size).toBe(1);
    limiter.reset();
  });

  it("treats compressed and expanded forms of the same /64 as one key", async () => {
    const limiter = rateLimit({ max: 2, windowMs: 60_000 });
    const app = appWith(limiter);

    expect((await app.handle(from("2001:db8:0:0:1:2:3:4"))).status).toBe(200);
    expect((await app.handle(from("2001:0DB8::ffff:1"))).status).toBe(200);
    expect((await app.handle(from("2001:db8::9%eth0"))).status).toBe(429);
    limiter.reset();
  });

  it("keeps different /64 prefixes separate", async () => {
    const limiter = rateLimit({ max: 1, windowMs: 60_000 });
    const app = appWith(limiter);

    expect((await app.handle(from("2001:db8:0:1::1"))).status).toBe(200);
    expect((await app.handle(from("2001:db8:0:2::1"))).status).toBe(200);
    expect(limiter.size).toBe(2);
    limiter.reset();
  });

  it("keeps IPv4 (and IPv4-mapped IPv6) keyed per address", async () => {
    const limiter = rateLimit({ max: 1, windowMs: 60_000 });
    const app = appWith(limiter);

    expect((await app.handle(from("203.0.113.7"))).status).toBe(200);
    expect((await app.handle(from("203.0.113.8"))).status).toBe(200);
    expect((await app.handle(from("::ffff:203.0.113.7"))).status).toBe(429);
    limiter.reset();
  });

  it("ipv6Subnet: false keys on the full address", async () => {
    const limiter = rateLimit({ max: 1, windowMs: 60_000, ipv6Subnet: false });
    const app = appWith(limiter);

    expect((await app.handle(from("2001:db8::1"))).status).toBe(200);
    expect((await app.handle(from("2001:db8::2"))).status).toBe(200);
    limiter.reset();
  });

  it("a custom keyGenerator is used as-is", async () => {
    const seen: string[] = [];
    const limiter = rateLimit({
      max: 100,
      keyGenerator: (req) => {
        seen.push(req.ip);
        return req.ip;
      },
    });
    const app = appWith(limiter);
    await app.handle(from("2001:db8::abcd"));
    expect(seen).toEqual(["2001:db8::abcd"]);
    limiter.reset();
  });
});

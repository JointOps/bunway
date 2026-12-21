/**
 * JWT / JWKS / tokenVault regression tests (December 2026 audit).
 *
 *  - HS/RS algorithm confusion: an HMAC token keyed with the PEM public key
 *  - JWKS keys without `alg` (e.g. Microsoft Entra ID) must still verify
 *  - failed JWKS fetches are negatively cached; unknown kid refetches once
 *  - tokenVault: identical secrets rejected; refresh tokens are not access tokens
 */
import { afterAll, describe, expect, it } from "bun:test";
import { generateKeyPairSync, sign as nodeSign } from "crypto";
import bunway, { errorHandler, jwt, jwtSign, tokenVault } from "../../../src";
import type { JwtOptions } from "../../../src/middleware/jwt";

const b64url = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

function buildApp(opts: JwtOptions) {
  const app = bunway();
  app.use(jwt(opts));
  app.get("/", (req: any, res) => res.json({ sub: req.user?.sub ?? null }));
  app.use(errorHandler());
  return app;
}

const call = (app: ReturnType<typeof bunway>, token: string) =>
  app.handle(new Request("http://localhost/", { headers: { authorization: `Bearer ${token}` } }));

// ── RSA key material ──────────────────────────────────────────────────────────
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const RSA_PUBLIC_PEM = rsa.publicKey.export({ type: "spki", format: "pem" }) as string;

function signRs256(payload: Record<string, unknown>, kid?: string): string {
  const h = b64url({ alg: "RS256", typ: "JWT", ...(kid ? { kid } : {}) });
  const p = b64url(payload);
  const sig = nodeSign("RSA-SHA256", Buffer.from(`${h}.${p}`), rsa.privateKey).toString("base64url");
  return `${h}.${p}.${sig}`;
}

describe("jwt(): HS/RS algorithm confusion", () => {
  it("rejects an HS256 token HMAC-signed with the RSA public key PEM", async () => {
    const app = buildApp({ secret: RSA_PUBLIC_PEM, algorithms: ["RS256", "HS256"] });
    const forged = jwtSign({ sub: "admin" }, RSA_PUBLIC_PEM, { algorithm: "HS256" });
    const res = await call(app, forged);
    expect(res.status).toBe(401);
  });

  it("rejects the same forgery when the key comes from a secret() callback", async () => {
    const app = buildApp({ secret: async () => RSA_PUBLIC_PEM, algorithms: ["RS256", "HS256"] });
    const forged = jwtSign({ sub: "admin" }, RSA_PUBLIC_PEM, { algorithm: "HS256" });
    expect((await call(app, forged)).status).toBe(401);
  });

  it("still accepts a genuine RS256 token for that public key", async () => {
    const app = buildApp({ secret: RSA_PUBLIC_PEM, algorithms: ["RS256", "HS256"] });
    const res = await call(app, signRs256({ sub: "alice" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sub: "alice" });
  });

  it("rejects an RS256 token when the configured secret is a shared HMAC secret", async () => {
    const app = buildApp({ secret: "a-shared-hmac-secret-of-32-chars!", algorithms: ["HS256", "RS256"] });
    expect((await call(app, signRs256({ sub: "alice" }))).status).toBe(401);
  });
});

// ── JWKS ─────────────────────────────────────────────────────────────────────
const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => {
  for (const s of servers) s.stop(true);
});

function jwksServer(handler: () => Response) {
  const state = { hits: 0, handler };
  const server = Bun.serve({
    port: 0,
    fetch() {
      state.hits++;
      return state.handler();
    },
  });
  servers.push(server);
  return { state, uri: `http://127.0.0.1:${server.port}/.well-known/jwks.json` };
}

/** Public JWK for the RSA key with no `alg` member (as Microsoft publishes them). */
function rsaJwkWithoutAlg(kid: string) {
  const jwk = rsa.publicKey.export({ format: "jwk" }) as Record<string, unknown>;
  delete jwk.alg;
  return { ...jwk, kid, use: "sig" };
}

describe("jwt(): JWKS keys without alg", () => {
  it("verifies an RS256 token against an RSA key that omits alg", async () => {
    const { uri, state } = jwksServer(() => Response.json({ keys: [rsaJwkWithoutAlg("k1")] }));
    const app = buildApp({ jwksUri: uri, algorithms: ["RS256"] });
    for (let i = 0; i < 3; i++) {
      const res = await call(app, signRs256({ sub: "ms-user" }, "k1"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ sub: "ms-user" });
    }
    expect(state.hits).toBe(1);
  });

  it("verifies an ES256 token against an EC key that omits alg", async () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = ec.publicKey.export({ format: "jwk" }) as Record<string, unknown>;
    const { uri } = jwksServer(() => Response.json({ keys: [{ ...jwk, kid: "ec1" }] }));
    const h = b64url({ alg: "ES256", kid: "ec1" });
    const p = b64url({ sub: "ec-user" });
    const sig = nodeSign("SHA256", Buffer.from(`${h}.${p}`), { key: ec.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
    const app = buildApp({ jwksUri: uri, algorithms: ["ES256"] });
    const res = await call(app, `${h}.${p}.${sig}`);
    expect(res.status).toBe(200);
  });

  it("rejects a token whose alg does not fit the JWK's key type", async () => {
    const { uri } = jwksServer(() => Response.json({ keys: [rsaJwkWithoutAlg("k1")] }));
    const app = buildApp({ jwksUri: uri, algorithms: ["RS256", "HS256", "ES256"] });
    const hs = jwtSign({ sub: "x" }, "whatever", { algorithm: "HS256" });
    const [, p, s] = hs.split(".");
    const forged = `${b64url({ alg: "HS256", kid: "k1" })}.${p}.${s}`;
    expect((await call(app, forged)).status).toBe(401);
  });

  it("rejects a token whose alg differs from the JWK's declared alg", async () => {
    const { uri } = jwksServer(() => Response.json({ keys: [{ ...rsaJwkWithoutAlg("k1"), alg: "PS256" }] }));
    const app = buildApp({ jwksUri: uri, algorithms: ["RS256", "PS256"] });
    expect((await call(app, signRs256({ sub: "x" }, "k1"))).status).toBe(401);
  });
});

describe("jwt(): JWKS fetch caching", () => {
  it("does not refetch a failing JWKS endpoint on every request", async () => {
    const { uri, state } = jwksServer(() => new Response("boom", { status: 500 }));
    const app = buildApp({ jwksUri: uri, algorithms: ["RS256"] });
    for (let i = 0; i < 5; i++) {
      expect((await call(app, signRs256({ sub: "x" }, "k1"))).status).toBe(401);
    }
    expect(state.hits).toBe(1);
  });

  it("refetches once when an unknown kid appears (key rotation), but not on every miss", async () => {
    let keys = [rsaJwkWithoutAlg("k1")];
    const { uri, state } = jwksServer(() => Response.json({ keys }));
    const app = buildApp({ jwksUri: uri, algorithms: ["RS256"] });

    expect((await call(app, signRs256({ sub: "a" }, "k1"))).status).toBe(200);
    expect(state.hits).toBe(1);

    keys = [rsaJwkWithoutAlg("k1"), rsaJwkWithoutAlg("k2")]; // provider rotates keys
    expect((await call(app, signRs256({ sub: "b" }, "k2"))).status).toBe(200);
    expect(state.hits).toBe(2);

    for (let i = 0; i < 5; i++) {
      expect((await call(app, signRs256({ sub: "c" }, `bogus-${i}`))).status).toBe(401);
    }
    expect(state.hits).toBeLessThanOrEqual(3);
  });
});

// ── tokenVault ───────────────────────────────────────────────────────────────
describe("tokenVault(): access vs refresh tokens", () => {
  const ACCESS = "a".repeat(32);
  const REFRESH = "r".repeat(32);

  it("throws when accessSecret and refreshSecret are identical", () => {
    expect(() =>
      tokenVault({ accessSecret: ACCESS, refreshSecret: ACCESS, accessExpiresIn: 60, refreshExpiresIn: 3600 })
    ).toThrow(/must differ/);
  });

  it("marks refresh tokens with token_use: refresh", async () => {
    const vault = tokenVault({ accessSecret: ACCESS, refreshSecret: REFRESH, accessExpiresIn: 60, refreshExpiresIn: 3600 });
    const { refreshToken } = await vault.issue({ sub: "u1" });
    const payload = JSON.parse(Buffer.from(refreshToken.split(".")[1]!, "base64url").toString());
    expect(payload.token_use).toBe("refresh");
  });

  it("jwt() rejects a refresh token presented as an access token", async () => {
    // Even if an app (mis)configures jwt() with the refresh secret.
    const vault = tokenVault({ accessSecret: ACCESS, refreshSecret: REFRESH, accessExpiresIn: 60, refreshExpiresIn: 3600 });
    const { accessToken, refreshToken } = await vault.issue({ sub: "u1", role: "admin" });
    expect((await call(buildApp({ secret: ACCESS }), accessToken)).status).toBe(200);
    expect((await call(buildApp({ secret: REFRESH }), refreshToken)).status).toBe(401);
  });

  it("rotate() still accepts the refresh token it issued", async () => {
    const vault = tokenVault({ accessSecret: ACCESS, refreshSecret: REFRESH, accessExpiresIn: 60, refreshExpiresIn: 3600 });
    const { refreshToken } = await vault.issue({ sub: "u1" });
    const pair = await vault.rotate(refreshToken);
    expect(typeof pair.accessToken).toBe("string");
  });
});

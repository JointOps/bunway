import { describe, expect, it, jest } from "bun:test";
import {
  cors, errorHandler, HttpError, MemoryStore, rateLimit, tokenVault, upload, VaultMemoryStore, type RateLimitStore,
} from "../../../src";
import { serve } from "../../utils/serve";

describe("cors()", () => {
  it("needs an explicit origin with credentials", () => {
    const message = "cors: credentials requires an explicit origin";
    expect(() => cors({ credentials: true })).toThrow(message);
    expect(() => cors({ credentials: true, origin: "*" })).toThrow(message);
    expect(() => cors({ credentials: true, origin: "https://a.test" })).not.toThrow();
    expect(() => cors({ credentials: true, origin: true })).not.toThrow();
  });
});

describe("errorHandler() in production", () => {
  const answer = async (err: unknown) => {
    const { url } = serve((app) => {
      app.get("/", () => { throw err; });
      app.use(errorHandler({ development: false }));
    });
    const res = await fetch(url);
    return [res.status, await res.json()];
  };

  it("hides the message of server errors", async () => {
    expect(await answer(new Error("password=1"))).toEqual([500, { error: "Internal Server Error" }]);
    expect(await answer(new HttpError(503, "db at 10.0.0.1"))).toEqual([503, { error: "Service Unavailable" }]);
    expect(await answer(Object.assign(new Error("x"), { statusCode: 502 }))).toEqual([502, { error: "Bad Gateway" }]);
  });

  it("shows client errors and errors marked with expose", async () => {
    expect(await answer(Object.assign(new Error("Bad id"), { status: 400 }))).toEqual([400, { error: "Bad id" }]);
    expect(await answer(new HttpError(404, "No such user"))).toEqual([404, { error: "No such user" }]);
    expect(await answer(Object.assign(new Error("Come back at 5"), { status: 503, expose: true }))).toEqual([503, { error: "Come back at 5" }]);
  });
});

describe("tokenVault()", () => {
  const secrets = { accessSecret: "a".repeat(32), refreshSecret: "b".repeat(32), accessExpiresIn: 60, refreshExpiresIn: 600 };

  it("rejects equal secrets", () => {
    expect(() => tokenVault({ ...secrets, refreshSecret: secrets.accessSecret })).toThrow("must differ");
  });

  it("revokes the whole family when a rotated token comes back", async () => {
    const vault = tokenVault({ ...secrets, store: new VaultMemoryStore() });
    const first = await vault.issue({ sub: "1" });
    const second = await vault.rotate(first.refreshToken);
    await expect(vault.rotate(first.refreshToken)).rejects.toThrow("already used");
    await expect(vault.rotate(second.refreshToken)).rejects.toThrow("revoked");
  });

  it("keeps the family with revokeOnReuse: false", async () => {
    const vault = tokenVault({ ...secrets, revokeOnReuse: false });
    const first = await vault.issue({ sub: "1" });
    const second = await vault.rotate(first.refreshToken);
    await expect(vault.rotate(first.refreshToken)).rejects.toThrow("already used");
    expect((await vault.rotate(second.refreshToken)).refreshToken).toBeString();
  });
});

describe("upload()", () => {
  const send = async (handler: any, fill: (form: FormData) => void) => {
    const { url } = serve((app) => app.post("/", handler, (q: any, s: any) => s.json((q.files as any[])?.length ?? 0)));
    const form = new FormData();
    fill(form);
    return (await fetch(url, { method: "POST", body: form })).status;
  };
  const files = (count: number, size = 1) => (form: FormData) => {
    for (let i = 0; i < count; i++) form.append("f", new File([new Uint8Array(size)], `${i}.bin`));
  };

  it("limits size, files and fields by default", async () => {
    expect(await send(upload().any(), files(10))).toBe(200);
    expect(await send(upload().any(), files(11))).toBe(413);
    expect(await send(upload().any(), files(1, 10 * 1024 * 1024 + 1))).toBe(413);
    const fields = (count: number) => (form: FormData) => { for (let i = 0; i < count; i++) form.append("a" + i, "1"); };
    expect(await send(upload().none(), fields(100))).toBe(200);
    expect(await send(upload().none(), fields(101))).toBe(413);
  });

  it("follows explicit limits and maxCount", async () => {
    expect(await send(upload({ limits: { files: 12 } }).any(), files(12))).toBe(200);
    expect(await send(upload().array("f", 12), files(12))).toBe(200);
    expect(await send(upload().fields([{ name: "f", maxCount: 12 }]), files(12))).toBe(200);
  });
});

describe("rateLimit({ store })", () => {
  it("counts in the given store", async () => {
    const calls: unknown[] = [];
    const store: RateLimitStore = {
      async increment(key, windowMs) {
        calls.push([key, windowMs]);
        return { count: calls.length, resetAt: Date.now() + 5000 };
      },
    };
    const { url } = serve((app) => {
      app.use(rateLimit({ store, max: 1, windowMs: 5000, keyGenerator: () => "k" }));
      app.get("/", (_q: any, s: any) => s.send("ok"));
    });
    expect((await fetch(url)).status).toBe(200);
    const second = await fetch(url);
    expect([second.status, second.headers.get("retry-after")]).toEqual([429, "5"]);
    expect(calls).toEqual([["k", 5000], ["k", 5000]]);
  });

  it("lets requests through and logs when the store fails", async () => {
    const errors: string[] = [];
    const { url } = serve((app) => {
      app.set("logger", { info() {}, warn() {}, error: (m: string) => errors.push(m) });
      app.use(rateLimit({ store: { increment: async () => { throw new Error("redis down"); } } }));
      app.get("/", (_q: any, s: any) => s.send("ok"));
    });
    expect((await fetch(url)).status).toBe(200);
    expect(errors.join()).toContain("redis down");
  });
});

describe("session MemoryStore", () => {
  it("removes expired sessions every minute", async () => {
    jest.useFakeTimers();
    try {
      const store = new MemoryStore();
      await store.set("short", {} as any, 1000);
      await store.set("long", {} as any, 600_000);
      jest.advanceTimersByTime(61_000);
      expect(store.size).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

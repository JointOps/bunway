/**
 * logger() credential-leak regression test (December 2026 audit).
 *
 * `:remote-user` must only decode `Basic` credentials (Morgan behaviour).
 * Decoding any Authorization header made Bearer tokens recoverable from logs.
 */
import { describe, expect, it } from "bun:test";
import bunway, { logger } from "../../../src";

async function remoteUser(authorization?: string): Promise<string> {
  const lines: string[] = [];
  const app = bunway();
  app.use(logger(":remote-user", { stream: { write: (m: string) => lines.push(m) } }));
  app.get("/", (_req, res) => res.send("ok"));
  const headers: Record<string, string> = authorization ? { authorization } : {};
  await (await app.handle(new Request("http://localhost/", { headers }))).text();
  return (lines[0] ?? "").trim();
}

describe("logger :remote-user", () => {
  it("decodes the user name from Basic credentials", async () => {
    expect(await remoteUser("Basic " + btoa("alice:hunter2"))).toBe("alice");
    expect(await remoteUser("basic " + btoa("bob:pw"))).toBe("bob");
  });

  it("never decodes a Bearer token", async () => {
    // Bearer tokens of every length mod 4 — at least one of these used to
    // decode into readable text (and some of the token) in the log line.
    for (let pad = 0; pad < 4; pad++) {
      const token = "a".repeat(pad) + btoa("admin:hunter2");
      expect(await remoteUser("Bearer " + token)).toBe("-");
    }
  });

  it("never decodes other schemes or a bare value", async () => {
    expect(await remoteUser("Digest " + btoa("carol:pw"))).toBe("-");
    expect(await remoteUser(btoa("dave:pw"))).toBe("-");
  });

  it("prints - without an Authorization header", async () => {
    expect(await remoteUser()).toBe("-");
  });
});

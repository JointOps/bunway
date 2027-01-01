import { describe, expect, it } from "bun:test";
import { BunRequest } from "../../../src";

const make = (headers: Record<string, string>) => new BunRequest(new Request("http://localhost/", { headers })) as any;

describe("req.headers", () => {
  it("reads headers as properties, as in Express, and through get()", () => {
    const req = make({ Authorization: "Basic x", "X-Token": "t" });
    expect([req.headers.authorization, req.headers["x-token"], req.headers.get("X-Token"), req.headers.nope]).toEqual(["Basic x", "t", "t", undefined]);
    expect({ ...req.headers }).toMatchObject({ authorization: "Basic x", "x-token": "t" });
    expect(Object.keys(req.headers).sort()).toEqual(["authorization", "x-token"]);
    expect(new Headers(req.headers).get("x-token")).toBe("t");
  });

  it("keeps its methods and prototype whatever a client sends", () => {
    const req = make({ get: "1", has: "2", constructor: "3", __proto__x: "4", ["__proto__"]: "5" });
    expect(req.headers.get("get")).toBe("1");
    expect(req.headers.has("has")).toBe(true);
    expect(req.headers).toBeInstanceOf(Headers);
    expect(req.headers["__proto__x"]).toBe("4");
  });

  it("follows a change to the header", () => {
    const req = make({ a: "1" });
    req.headers.a = "2";
    expect(req.headers.a).toBe("2");
    expect(req.get("a")).toBe("2");
    delete req.headers.a;
    expect(req.get("a")).toBeUndefined();
  });
});

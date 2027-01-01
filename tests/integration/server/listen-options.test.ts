import { afterEach, describe, expect, it } from "bun:test";
import { connect } from "node:net";
import { bunway, json, text } from "../../../src";

const running: Array<{ stop(force?: boolean): unknown }> = [];
afterEach(() => { for (const server of running.splice(0)) server.stop(true); });

describe("listen() options", () => {
  it.if(process.platform === "linux")("lets two apps share a port with reusePort", () => {
    const first = bunway().listen({ port: 0, reusePort: true });
    running.push(first);
    expect(() => running.push(bunway().listen({ port: first.port, reusePort: true }))).not.toThrow();
    expect(() => bunway().listen({ port: first.port })).toThrow();
  });

  it("passes maxRequestBodySize", async () => {
    const app = bunway();
    app.post("/", text(), (_req, res) => { res.send("ok"); });
    const server = app.listen({ port: 0, maxRequestBodySize: 10 });
    running.push(server);
    const post = (body: string) => fetch(`http://localhost:${server.port}/`, { method: "POST", body, headers: { "content-type": "text/plain" } });
    expect((await post("short")).status).toBe(200);
    expect((await post("far more than ten bytes")).status).toBe(413);
  });

  it("closes idle connections after idleTimeout", async () => {
    const server = bunway().listen({ port: 0, idleTimeout: 1 });
    running.push(server);
    const closed = await new Promise((resolve) => {
      const socket = connect(server.port!, "127.0.0.1", () => socket.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n"));
      socket.resume();
      socket.on("close", () => resolve(true));
      setTimeout(() => { socket.destroy(); resolve(false); }, 9000);
    });
    expect(closed).toBe(true);
  }, 12_000);

  it("passes development", () => {
    const server = bunway().listen({ port: 0, development: false });
    running.push(server);
    expect(server.development).toBe(false);
  });
});

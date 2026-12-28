import { afterEach } from "bun:test";
import bunway from "../../src";

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

/** Start an app on a free port. It is stopped after the current test. */
export function serve(setup: (app: any) => void, options?: Parameters<typeof bunway>[0]): { url: string; port: number } {
  const app: any = bunway(options);
  setup(app);
  const server: any = app.listen({ port: 0 });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, port: server.port };
}

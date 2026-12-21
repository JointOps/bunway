import { PathMatcher } from "../../src/core/path-match";
import { Router } from "../../src/core/router";
import type { Handler } from "../../src";

type BenchCase = { name: string; fn: () => unknown };
const cases: BenchCase[] = [];

function group(name: string, fn: () => void): void {
  cases.push({ name: `\n${name}`, fn: () => {} });
  fn();
}

function bench(name: string, fn: () => unknown): void {
  cases.push({ name: `  ${name}`, fn });
}

async function run(): Promise<void> {
  for (const c of cases) {
    if (c.name.startsWith("\n")) {
      console.log(c.name.slice(1));
      continue;
    }
    const end = performance.now() + 500;
    let iterations = 0;
    while (performance.now() < end) {
      const r = c.fn();
      if (r instanceof Promise) await r;
      iterations++;
    }
    console.log(`${c.name}: ${Math.round(iterations * 2).toLocaleString()} ops/sec`);
  }
}

const ok: Handler = (_req, res) => res.send("ok");

group("PathMatcher", () => {
  const literal = new PathMatcher("/users/profile", true);
  const dynamic = new PathMatcher("/users/:id/posts/:postId", true);
  const mount = new PathMatcher("/api", false);

  bench("literal hit", () => literal.match("/users/profile", false, false));
  bench("literal miss", () => literal.match("/users/other", false, false));
  bench("dynamic hit", () => dynamic.match("/users/42/posts/7", false, false));
  bench("mount prefix hit", () => mount.match("/api/users", false, false));
});

group("Router.handle - 100 routes registered", () => {
  const statics = new Router();
  for (let i = 0; i < 100; i++) statics.get(`/r${i}`, ok);
  const dynamics = new Router();
  for (let i = 0; i < 100; i++) dynamics.get(`/r${i}/:id`, ok);

  bench("static first", () => statics.handle(new Request("http://localhost/r0")));
  bench("static last", () => statics.handle(new Request("http://localhost/r99")));
  bench("dynamic last", () => dynamics.handle(new Request("http://localhost/r99/abc")));
  bench("404 miss", () => statics.handle(new Request("http://localhost/notfound")));
});

group("route registration", () => {
  bench("add 100 mixed", () => {
    const r = new Router();
    for (let i = 0; i < 50; i++) r.get(`/s${i}`, ok);
    for (let i = 0; i < 50; i++) r.get(`/d${i}/:id`, ok);
  });
});

await run();

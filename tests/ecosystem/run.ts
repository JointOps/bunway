#!/usr/bin/env bun
/**
 * Runs real Express and bunWay side by side and compares them with expected.json.
 *
 *   bun run compat            check against the recorded results
 *   bun run compat --update   record the current results
 *
 * Fails when something that worked stops working, when something new works (so the
 * list stays true), or when Express itself fails a check, which means the check is wrong.
 */
import { join } from "path";

const dir = import.meta.dir;
const env = { ...process.env, NODE_ENV: "production", BETTER_AUTH_TELEMETRY: "0" };

async function lastLine(script: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn([process.execPath, script, ...args], { cwd: dir, env, stdout: "pipe", stderr: "ignore" });
  const killer = setTimeout(() => child.kill(), 15_000);
  const out = await new Response(child.stdout).text();
  clearTimeout(killer);
  return out.trim().split("\n").at(-1) || "FAIL no output";
}

// The charset spelling and the order of cookie attributes carry no meaning here.
const normalise = (value: unknown) => String(value).replace(/; charset=utf-8/gi, "").replace("; Path=/", "");

const names = (await new Response(
  Bun.spawn([process.execPath, "packages.mjs", "express", "--list"], { cwd: dir, env }).stdout
).text()).trim().split("\n");

const packages: Record<string, { express: string; bunway: string }> = {};
const queue = [...names];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    packages[name] = {
      express: await lastLine("packages.mjs", "express", name),
      bunway: await lastLine("packages.mjs", "bunway", name),
    };
  }
}));

const [express, bunway, expressMode] = (
  await Promise.all(["express", "bunway", "bunway-express-mode"].map((name) => lastLine("core.mjs", name)))
).map((line) => JSON.parse(line));
const sameIn = (answers: Record<string, unknown>) =>
  Object.keys(express).filter((k) => normalise(express[k]) === normalise(answers[k])).sort();

const passing = {
  core: sameIn(bunway),
  expressMode: sameIn(expressMode),
  packages: names.filter((n) => packages[n]!.bunway === "PASS").sort(),
};
const results = {
  core: Object.fromEntries(Object.keys(express).map((k) => [k, { same: passing.core.includes(k), sameInExpressMode: passing.expressMode.includes(k), express: express[k], bunway: bunway[k] }])),
  packages: Object.fromEntries(names.map((n) => [n, packages[n]])),
};
await Bun.write(join(dir, "results.json"), JSON.stringify(results, null, 2) + "\n");
console.log(`packages ${passing.packages.length}/${names.length}, core ${passing.core.length}/${Object.keys(express).length}, in express mode ${passing.expressMode.length}/${Object.keys(express).length}`);

const expectedFile = join(dir, "expected.json");
if (process.argv.includes("--update")) {
  await Bun.write(expectedFile, JSON.stringify(passing, null, 2) + "\n");
  process.exit(0);
}

const expected = await Bun.file(expectedFile).json();
const problems: string[] = [];
for (const name of names) {
  if (packages[name]!.express !== "PASS") problems.push(`Express itself fails "${name}": ${packages[name]!.express}`);
}
for (const kind of ["core", "expressMode", "packages"] as const) {
  const now = new Set(passing[kind]);
  const before = new Set<string>(expected[kind] ?? []);
  for (const name of before) {
    if (now.has(name)) continue;
    const detail = kind === "packages" ? packages[name]?.bunway : `express ${express[name]}, bunway ${(kind === "core" ? bunway : expressMode)[name]}`;
    problems.push(`${kind}: "${name}" stopped working (${detail})`);
  }
  for (const name of now) if (!before.has(name)) problems.push(`${kind}: "${name}" now works; run bun run compat --update`);
}
for (const problem of problems) console.error("✖ " + problem);
process.exit(problems.length ? 1 : 0);

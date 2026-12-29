import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, isAbsolute, join, resolve } from "node:path";

export type EngineFn = (path: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void) => void;

export interface ViewContext {
  get(setting: string): unknown;
  getEngine(ext: string): EngineFn | undefined;
  engine(ext: string, fn: EngineFn): unknown;
  getSettings?(): Readonly<Record<string, unknown>>;
  locals: Record<string, any>;
}

/** As in Express, `app.set("view engine", "ejs")` is enough: the package of that name is loaded. */
function loadEngine(app: ViewContext, ext: string): EngineFn {
  const registered = app.getEngine(ext);
  if (registered) return registered;

  const name = ext.slice(1);
  let engine: EngineFn | undefined;
  try {
    engine = createRequire(join(process.cwd(), "index.js"))(name).__express;
  } catch (cause) {
    throw new Error(`No engine registered for extension "${ext}", and the package "${name}" could not be loaded`, { cause });
  }
  if (typeof engine !== "function") {
    throw new Error(`No engine registered for extension "${ext}", and the package "${name}" is not a view engine`);
  }
  app.engine(ext, engine);
  return engine;
}

function locate(app: ViewContext, view: string): { path: string; render: EngineFn } {
  const given = extname(view);
  const engine = app.get("view engine") as string | undefined;
  const ext = given || (engine ? (engine.startsWith(".") ? engine : `.${engine}`) : "");
  if (!ext) throw new Error("No view engine specified and no file extension provided");

  const render = loadEngine(app, ext);
  const file = given ? view : view + ext;
  const folders = [(app.get("views") as string | string[] | undefined) || "./views"].flat();
  for (const folder of folders) {
    const base = isAbsolute(file) ? file : resolve(folder, file);
    for (const path of [base, join(base.slice(0, -ext.length), `index${ext}`)]) if (existsSync(path)) return { path, render };
  }
  throw new Error(`View "${view}" not found at ${folders.map((folder) => resolve(folder, file)).join(" or ")}`);
}

/** Render a view with the settings and the locals of `app`. */
export async function renderView(app: ViewContext, view: string, options: Record<string, unknown> = {}): Promise<string> {
  const values: Record<string, unknown> = { settings: app.getSettings?.(), ...app.locals, ...options };
  values.cache ??= app.get("view cache") === true;

  const setting = app.get("view");
  const View = (typeof setting === "function" ? setting : undefined) as (new (name: string, options: object) => { path?: string; render(options: object, callback: (err: Error | null, html?: string) => void): void }) | undefined;
  return new Promise((done, fail) => {
    const callback = (err: Error | null | undefined, html?: string) => (err ? fail(err) : done(html ?? ""));
    if (View) {
      const custom = new View(view, { defaultEngine: app.get("view engine"), root: app.get("views"), engines: {} });
      if (!custom.path) throw new Error(`Failed to lookup view "${view}"`);
      custom.render(values, callback);
      return;
    }
    const { path, render } = locate(app, view);
    render(path, values, callback);
  });
}

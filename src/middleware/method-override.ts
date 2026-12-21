import type { BunRequest } from "../core/request";
import type { Handler } from "../types";

export interface MethodOverrideOptions {
  /**
   * Where to read the override from (default `"X-HTTP-Method-Override"`).
   * - A name starting with `X-` is read from that request header only.
   * - Any other name (e.g. `"_method"`) is read from the query string, then
   *   the parsed body — use this only together with CSRF protection.
   * - A function receives the request and returns the method.
   */
  getter?: string | ((req: BunRequest) => string | undefined);
  /**
   * Original request methods that may be overridden (default `["POST"]`).
   * `null` allows any method, like the `method-override` npm package.
   */
  methods?: string[] | null;
}

const ALLOWED_METHODS = new Set(["GET", "HEAD", "PUT", "DELETE", "PATCH", "OPTIONS"]);

function getBodyOverride(req: BunRequest, key: string): string | undefined {
  if (!req.body || typeof req.body !== "object") return undefined;
  const value = (req.body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function getQueryOverride(req: BunRequest, key: string): string | undefined {
  const value = req.query[key];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : undefined;
}

function normalizeMethod(value: string | undefined): string | null {
  if (!value) return null;
  const method = value.toUpperCase();
  return ALLOWED_METHODS.has(method) ? method : null;
}

function getHeaderOverride(req: BunRequest, name: string): string | undefined {
  const value = req.get(name);
  if (!value) return undefined;
  // Multiple values (proxies may join them) — use the first, like method-override.
  const comma = value.indexOf(",");
  return (comma === -1 ? value : value.slice(0, comma)).trim();
}

function createGetter(getter: string | ((req: BunRequest) => string | undefined)) {
  if (typeof getter === "function") return getter;
  // Header getters are header-only: a cross-site HTML form can put anything in
  // the query string or body, but cannot set a custom request header.
  if (getter.slice(0, 2).toUpperCase() === "X-") {
    return (req: BunRequest) => getHeaderOverride(req, getter);
  }
  return (req: BunRequest) => getQueryOverride(req, getter) ?? getBodyOverride(req, getter);
}

export function methodOverride(options: MethodOverrideOptions = {}): Handler {
  const getter = createGetter(options.getter ?? "X-HTTP-Method-Override");
  const methods =
    options.methods === null
      ? null
      : new Set((options.methods ?? ["POST"]).map((m) => m.toUpperCase()));

  return (req, _res, next) => {
    if (methods !== null && !methods.has(req.method)) {
      next();
      return;
    }

    const override = getter(req);

    const method = normalizeMethod(override);
    if (method) {
      Object.defineProperty(req, "_originalMethod", {
        configurable: true,
        enumerable: false,
        value: req.method,
        writable: true,
      });
      Object.defineProperty(req, "method", {
        configurable: true,
        enumerable: true,
        value: method,
        writable: true,
      });
    }

    next();
  };
}

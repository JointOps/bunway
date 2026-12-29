import type { BunRequest } from "../core/request";
import type { Handler } from "../types";
import { warnUnknownOptions } from "./options";

type Path = string | RegExp | { url: string | RegExp; method?: string | string[]; methods?: string | string[] };

export interface UnlessOptions {
  /** Whole paths, patterns, or `{ url, methods }`. */
  path?: Path | Path[];
  method?: string | string[];
  /** Ends of paths, such as ".css". */
  ext?: string | string[];
  custom?: (req: BunRequest) => boolean | Promise<boolean>;
  /** Compare the path of the original URL and not the one a mounted router sees. Default: true. */
  useOriginalUrl?: boolean;
}

export interface UnlessHandler extends Handler {
  /** The same middleware, but requests that match are let through without it. */
  unless(options: UnlessOptions | ((req: BunRequest) => boolean | Promise<boolean>)): UnlessHandler;
}

const list = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

function matchesUrl(url: string | RegExp, path: string): boolean {
  if (typeof url === "string") return url === path;
  url.lastIndex = 0;
  return url.test(path);
}

/** Give a middleware the unless() method of the express-unless package. */
export function withUnless(handler: Handler): UnlessHandler {
  return Object.assign(((req, res, next) => handler(req, res, next)) as Handler, {
    unless(given: UnlessOptions | ((req: BunRequest) => boolean | Promise<boolean>)): UnlessHandler {
      const options = typeof given === "function" ? { custom: given } : given;
      warnUnknownOptions("unless", options, { path: 1, method: 1, ext: 1, custom: 1, useOriginalUrl: 1 });
      const { custom, useOriginalUrl = true } = options;

      return withUnless(async (req, res, next) => {
        const path = useOriginalUrl ? req.originalUrl.split("?")[0]! : req.path;
        const open =
          list(options.path).some((entry) =>
            typeof entry === "string" || entry instanceof RegExp
              ? matchesUrl(entry, path)
              : matchesUrl(entry.url, path) && ((methods) => methods.length === 0 || methods.includes(req.method))(list(entry.methods ?? entry.method))) ||
          list(options.ext).some((ext) => path.endsWith(ext)) ||
          list(options.method).includes(req.method) ||
          (custom !== undefined && (await custom(req)));
        if (open) return next();
        return handler(req, res, next);
      });
    },
  });
}

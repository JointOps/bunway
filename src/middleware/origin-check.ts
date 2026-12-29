import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import { HttpError } from "../core/errors";
import { warnUnknownOptions } from "../utils/options";

export interface OriginCheckOptions {
  /** Other origins that may send requests, such as "https://app.example.com". */
  origin?: string | RegExp | (string | RegExp)[] | ((origin: string, req: BunRequest) => boolean);
  /** Methods that change nothing and are not checked. Default: GET, HEAD, OPTIONS. */
  ignoreMethods?: string[];
}

/**
 * CSRF protection without tokens. Browsers say where a request comes from, in Sec-Fetch-Site
 * and Origin; one that another site caused is refused. A request with neither header does not
 * come from a current browser, so no visitor's cookies can be abused with it.
 */
export function originCheck(options: OriginCheckOptions = {}): Handler {
  warnUnknownOptions("originCheck", options, { origin: 1, ignoreMethods: 1 });
  const safe = new Set((options.ignoreMethods ?? ["GET", "HEAD", "OPTIONS"]).map((method) => method.toUpperCase()));
  const { origin: trusted = [] } = options;

  const isTrusted = (origin: string, req: BunRequest) =>
    typeof trusted === "function"
      ? trusted(origin, req) === true
      : [trusted].flat().some((entry) => {
          if (typeof entry === "string") return entry === origin;
          entry.lastIndex = 0;
          return entry.test(origin);
        });

  return (req, _res, next) => {
    // methodOverride() keeps the real method here
    const realMethod = (req as unknown as { _originalMethod?: string })._originalMethod ?? req.method;
    if (safe.has(req.method) && safe.has(realMethod)) return next();

    const site = req.get("sec-fetch-site");
    const origin = req.get("origin");
    if (site === "same-origin" || site === "none") return next();
    if (origin === undefined && site === undefined) return next();
    // Older browsers send Origin alone
    if (site === undefined && URL.parse(origin!)?.host === req.host) return next();
    if (origin !== undefined && isTrusted(origin, req)) return next();
    next(new HttpError(403, "Request from another site refused"));
  };
}

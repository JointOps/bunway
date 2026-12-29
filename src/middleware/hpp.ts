import type { Handler, NextFunction } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { warnUnknownOptions } from "../utils/options";

export interface HppOptions {
  /**
   * Parameters that are allowed to have multiple values (arrays).
   * All other duplicated parameters will be reduced to their last value.
   * A field in a nested form is written `a[b]`; `a` covers everything below it.
   * Default: [] (no whitelist — all duplicates reduced)
   */
  whitelist?: string | string[];

  /**
   * If true, reduce repeated query parameters and keep the originals in req.queryPolluted.
   * Default: true
   */
  checkQuery?: boolean;

  /**
   * If true, also sanitize req.body (for urlencoded bodies with duplicate keys).
   * Default: true
   */
  checkBody?: boolean;

  /**
   * Check only bodies of this type, for example "urlencoded", so that lists in JSON stay lists.
   * Default: bodies of every type.
   */
  checkBodyOnlyForContentType?: string;
}

export function hpp(options: HppOptions = {}): Handler {
  warnUnknownOptions("hpp", options, { whitelist: 1, checkQuery: 1, checkBody: 1, checkBodyOnlyForContentType: 1 });
  const whitelist = new Set([options.whitelist ?? []].flat());
  const bodyType = options.checkBodyOnlyForContentType;
  const checkQuery = options.checkQuery !== false;
  const checkBody = options.checkBody !== false;

  return (req: BunRequest, res: BunResponse, next: NextFunction) => {
    if (checkQuery) {
      sanitizeQuery(req, whitelist);
    }

    if (checkBody && req.body && typeof req.body === "object" && !Array.isArray(req.body) && (!bodyType || req.is(bodyType))) {
      sanitizeBody(req, whitelist);
    }

    next();
  };
}

function sanitizeQuery(req: BunRequest, whitelist: Set<string>): void {
  const polluted = keepLast(req.query, whitelist);
  if (!polluted) return;
  req.locals.queryPolluted = polluted;
  (req as { queryPolluted?: unknown }).queryPolluted = polluted; // where the "hpp" package puts it
}

function sanitizeBody(req: BunRequest, whitelist: Set<string>): void {
  const polluted = keepLast(req.body as Record<string, unknown>, whitelist);
  if (!polluted) return;
  req.locals.bodyPolluted = polluted;
  (req as { bodyPolluted?: unknown }).bodyPolluted = polluted;
}

/** Replace arrays by their last value. Returns the original arrays, or null if there were none. */
function keepLast(
  values: Record<string, unknown>,
  whitelist: Set<string>,
  polluted: Record<string, unknown[]> | null = null,
  parent?: string
): Record<string, unknown[]> | null {
  for (const [key, value] of Object.entries(values)) {
    const name = parent === undefined ? key : `${parent}[${key}]`;
    if (typeof value !== "object" || value === null || whitelist.has(name)) continue;
    if (Array.isArray(value)) {
      (polluted ??= {})[name] = value;
      values[key] = value.at(-1);
    } else {
      polluted = keepLast(value as Record<string, unknown>, whitelist, polluted, name);
    }
  }
  return polluted;
}

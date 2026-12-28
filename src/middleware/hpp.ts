import type { Handler, NextFunction } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";

export interface HppOptions {
  /**
   * Parameters that are allowed to have multiple values (arrays).
   * All other duplicated parameters will be reduced to their last value.
   * Default: [] (no whitelist — all duplicates reduced)
   */
  whitelist?: string[];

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
}

export function hpp(options: HppOptions = {}): Handler {
  const whitelist = new Set(options.whitelist ?? []);
  const checkQuery = options.checkQuery !== false;
  const checkBody = options.checkBody !== false;

  return (req: BunRequest, res: BunResponse, next: NextFunction) => {
    if (checkQuery) {
      sanitizeQuery(req, whitelist);
    }

    if (checkBody && req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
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
function keepLast(values: Record<string, unknown>, whitelist: Set<string>): Record<string, unknown[]> | null {
  let polluted: Record<string, unknown[]> | null = null;
  for (const [name, value] of Object.entries(values)) {
    if (!Array.isArray(value) || whitelist.has(name)) continue;
    (polluted ??= {})[name] = value;
    values[name] = value.at(-1);
  }
  return polluted;
}

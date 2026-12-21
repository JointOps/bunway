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
   * If true, reduce duplicated query parameters to their last value and store
   * the original arrays in req.queryPolluted (and req.locals.queryPolluted).
   * Default: true
   */
  checkQuery?: boolean;

  /**
   * If true, also reduce array values in an object req.body to their last value
   * and store the originals in req.bodyPolluted (and req.locals.bodyPolluted).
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

/**
 * Reduce duplicated query parameters to their last value (hpp npm behaviour).
 * Works on the already-parsed `req.query` object, so it never re-decodes the
 * raw URL (malformed escapes such as `%E0` cannot throw here), and assigns
 * keys in place so every later `req.query.x` read sees the reduced value.
 */
function sanitizeQuery(req: BunRequest, whitelist: Set<string>): void {
  const query = req.query as unknown as Record<string, unknown>;
  if (!query || typeof query !== "object") return;

  let polluted: Record<string, unknown[]> | null = null;

  for (const key of Object.keys(query)) {
    const value = query[key];
    if (!Array.isArray(value) || whitelist.has(key)) continue;
    if (polluted === null) polluted = {};
    polluted[key] = value;
    query[key] = value[value.length - 1];
  }

  if (polluted !== null) {
    (req as unknown as { queryPolluted?: Record<string, unknown[]> }).queryPolluted = polluted;
    req.locals.queryPolluted = polluted;
  }
}

function sanitizeBody(req: BunRequest, whitelist: Set<string>): void {
  const body = req.body as Record<string, unknown>;
  const polluted: Record<string, unknown[]> = {};
  let hasPollution = false;

  for (const [key, value] of Object.entries(body)) {
    if (Array.isArray(value) && !whitelist.has(key)) {
      polluted[key] = value;
      hasPollution = true;
      // Take last value (Express hpp behavior)
      body[key] = value[value.length - 1];
    }
  }

  if (hasPollution) {
    (req as unknown as { bodyPolluted?: Record<string, unknown[]> }).bodyPolluted = polluted;
    req.locals.bodyPolluted = polluted;
  }
}

import type { Handler } from "../types";

/** Where hits are counted. Share one between several servers to share the limit. */
export interface RateLimitStore {
  /** Add one hit and return the total in the current window, and when that window ends (ms since 1970). */
  increment(key: string, windowMs: number): Promise<{ count: number; resetAt: number }>;
  reset?(key: string): Promise<void>;
}

export interface RateLimitOptions {
  /** Default: the memory of this process. If the store fails, requests are let through and the error is logged. */
  store?: RateLimitStore;
  windowMs?: number;
  max?: number;
  message?: string | object;
  statusCode?: number;
  headers?: boolean;
  keyGenerator?: (req: { ip: string; path: string; method: string }) => string;
  skip?: (req: { ip: string; path: string; method: string }) => boolean;
  onLimitReached?: (req: { ip: string; path: string; method: string }) => void;
}

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

export interface RateLimitHandler extends Handler {
  /** Clear the cleanup interval and reset the store */
  reset: () => void;
  /** Get the current store size (for monitoring) */
  readonly size: number;
}

export function rateLimit(options: RateLimitOptions = {}): RateLimitHandler {
  const {
    windowMs = 60 * 1000,
    max = 100,
    message = { error: "Too many requests, please try again later." },
    statusCode = 429,
    headers = true,
  } = options;

  const defaultKeyGen = options.keyGenerator ?? ((r: { ip: string }) => r.ip);
  const skipFn = options.skip ?? null;
  const onLimitReached = options.onLimitReached ?? null;

  const store = new Map<string, RateLimitEntry>();

  // Cleanup interval with unref() so it doesn't prevent process exit
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetTime <= now) {
        store.delete(key);
      }
    }
  }, windowMs);

  // Allow the process to exit even if interval is running
  if (cleanupInterval.unref) {
    cleanupInterval.unref();
  }

  const apply = (
    req: Parameters<Handler>[0],
    res: Parameters<Handler>[1],
    next: Parameters<Handler>[2],
    entry: RateLimitEntry
  ): void => {
    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.ceil((entry.resetTime - Date.now()) / 1000);

    if (headers) {
      res.set("X-RateLimit-Limit", String(max));
      res.set("X-RateLimit-Remaining", String(remaining));
      res.set("X-RateLimit-Reset", String(resetSeconds));
    }

    if (entry.count > max) {
      if (onLimitReached) {
        onLimitReached(req);
      }

      if (headers) {
        res.set("Retry-After", String(resetSeconds));
      }

      res.status(statusCode);
      if (typeof message === "string") {
        res.json({ error: message });
      } else {
        res.json(message);
      }
      return;
    }

    next();
  };

  const handler: RateLimitHandler = Object.assign(
    (req: Parameters<Handler>[0], res: Parameters<Handler>[1], next: Parameters<Handler>[2]) => {
      // Use req directly — BunRequest structurally satisfies { ip, path, method }
      if (skipFn && skipFn(req)) {
        next();
        return;
      }

      const key = defaultKeyGen(req);

      if (options.store) {
        return options.store.increment(key, windowMs).then(
          ({ count, resetAt }) => apply(req, res, next, { count, resetTime: resetAt }),
          (err) => {
            (req.app?.getLogger() ?? console).error(`rateLimit: store failed, request let through: ${err instanceof Error ? err.message : err}`);
            next();
          }
        );
      }

      const now = Date.now();
      let entry = store.get(key);
      if (!entry || entry.resetTime <= now) {
        entry = { count: 0, resetTime: now + windowMs };
        store.set(key, entry);
      }
      entry.count++;
      apply(req, res, next, entry);
    },
    {
      reset: () => {
        clearInterval(cleanupInterval);
        store.clear();
      },
      get size() {
        return store.size;
      },
    }
  );

  return handler;
}

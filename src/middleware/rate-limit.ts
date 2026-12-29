import { createHash } from "node:crypto";
import type { Handler, NextFunction } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { subnetOf } from "../utils/ip";
import { warnUnknownOptions, whenReady } from "../utils/options";

/** Where hits are counted. Share one between several servers to share the limit. */
export interface RateLimitStore {
  /** Add one hit and return the total in the current window, and when that window ends (ms since 1970). */
  increment(key: string, windowMs: number): Promise<{ count: number; resetAt: number }>;
  /** Take one hit back. Needed for `skipFailedRequests` and `skipSuccessfulRequests`. */
  decrement?(key: string): unknown;
  reset?(key: string): Promise<void>;
}

/** A store written for express-rate-limit, such as rate-limit-redis. */
export interface ExpressRateLimitStore {
  init?(options: any): unknown;
  increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> | { totalHits: number; resetTime: Date | undefined };
  decrement(key: string): unknown;
  resetKey(key: string): unknown;
}

type Awaitable<T> = T | Promise<T>;

/** What is known about the client, as `req.rateLimit`. */
export interface RateLimitInfo {
  limit: number;
  used: number;
  remaining: number;
  resetTime: Date;
  key: string;
}

export interface RateLimitOptions {
  /** Default: the memory of this process. Stores for express-rate-limit work too. */
  store?: RateLimitStore | ExpressRateLimitStore;
  /** When the store fails, let requests through and log the error. Default: true. False refuses them with a 500. */
  passOnStoreError?: boolean;
  /** Length of the window in milliseconds. Default: one minute. */
  windowMs?: number;
  /** Requests allowed per window. 0 blocks all. Default: 100. */
  limit?: number | ((req: BunRequest, res: BunResponse) => Awaitable<number>);
  /** The same as `limit`. */
  max?: number | ((req: BunRequest, res: BunResponse) => Awaitable<number>);
  message?: string | object | ((req: BunRequest, res: BunResponse) => Awaitable<string | object>);
  statusCode?: number | ((req: BunRequest, res: BunResponse) => Awaitable<number>);
  /** Send X-RateLimit-Limit, -Remaining and -Reset (seconds left). Default: true. */
  headers?: boolean;
  /** The same as `headers`. */
  legacyHeaders?: boolean;
  /** Send the IETF RateLimit headers. `true` means "draft-6". Default: false. */
  standardHeaders?: boolean | "draft-6" | "draft-7" | "draft-8";
  /** Name of this limit in the "draft-8" headers. Default: such as "100-in-1min". */
  identifier?: string | ((req: BunRequest, res: BunResponse) => Awaitable<string>);
  keyGenerator?: (req: BunRequest, res: BunResponse) => Awaitable<string>;
  /**
   * Without a keyGenerator: count IPv6 clients by network, because one of them can use every
   * address in it. Length of the prefix, or false to count single addresses. Default: 56.
   */
  ipv6Subnet?: number | false;
  skip?: (req: BunRequest, res: BunResponse) => Awaitable<boolean>;
  /** Count only requests that succeed. */
  skipFailedRequests?: boolean;
  /** Count only requests that fail, for example wrong passwords. */
  skipSuccessfulRequests?: boolean;
  /** Decides for the two options above. Default: the status is below 400. */
  requestWasSuccessful?: (req: BunRequest, res: BunResponse) => Awaitable<boolean>;
  /** Property of the request that holds the RateLimitInfo. Default: "rateLimit". */
  requestPropertyName?: string;
  /** Answer requests over the limit yourself. */
  handler?: (req: BunRequest, res: BunResponse, next: NextFunction, options: RateLimitOptions & { limit: number; statusCode: number }) => unknown;
  onLimitReached?: (req: BunRequest) => void;
}

interface Hit {
  count: number;
  resetTime: number;
}

export interface RateLimitHandler extends Handler {
  /** Clear the cleanup interval and reset the store */
  reset: () => void;
  /** Forget what one client has used. */
  resetKey: (key: string) => Promise<void>;
  /** Get the current store size (for monitoring) */
  readonly size: number;
}

const DRAFTS = ["draft-6", "draft-7", "draft-8"];

function assertLimit(limit: unknown): asserts limit is number {
  if (typeof limit !== "number" || Number.isNaN(limit)) throw new TypeError(`rateLimit(): the limit must be a number, got ${typeof limit === "number" ? limit : typeof limit}`);
}

/** "15min", "1h": the largest unit that divides the window. */
function windowName(ms: number): string {
  for (const [name, size] of [["day", 86_400_000], ["hr", 3_600_000], ["min", 60_000], ["sec", 1000]] as const) {
    if (ms >= size && ms % size === 0) return `${ms / size}${name}`;
  }
  return `${ms}ms`;
}

function readHit(result: any, windowMs: number): Hit {
  const count = result?.count ?? result?.totalHits;
  if (typeof count !== "number" || Number.isNaN(count)) throw new TypeError("the store gave no number of hits");
  const reset = Number(result.resetAt ?? result.resetTime ?? NaN);
  return { count, resetTime: Number.isFinite(reset) ? reset : Date.now() + windowMs };
}

export function rateLimit(options: RateLimitOptions = {}): RateLimitHandler {
  warnUnknownOptions("rateLimit", options, {
    store: 1, passOnStoreError: 1, windowMs: 1, limit: 1, max: 1, message: 1, statusCode: 1, headers: 1, legacyHeaders: 1,
    standardHeaders: 1, identifier: 1, keyGenerator: 1, ipv6Subnet: 1, skip: 1, skipFailedRequests: 1, skipSuccessfulRequests: 1,
    requestWasSuccessful: 1, requestPropertyName: 1, handler: 1, onLimitReached: 1,
  });
  const {
    windowMs = 60 * 1000,
    limit: allowed = options.max ?? 100,
    message = { error: "Too many requests, please try again later." },
    statusCode = 429,
    headers = options.legacyHeaders ?? true,
    standardHeaders = false,
    ipv6Subnet = 56,
    skip,
    skipFailedRequests = false,
    skipSuccessfulRequests = false,
    requestWasSuccessful = (_req: BunRequest, res: BunResponse) => res.statusCode < 400,
    requestPropertyName = "rateLimit",
    passOnStoreError = true,
    onLimitReached,
  } = options;

  if (typeof allowed !== "function") assertLimit(allowed);
  const draft = standardHeaders === true ? "draft-6" : standardHeaders;
  if (draft && !DRAFTS.includes(draft)) throw new TypeError(`rateLimit(): standardHeaders must be one of ${DRAFTS.join(", ")}`);

  const keyOf = options.keyGenerator ?? ((req: BunRequest) => (ipv6Subnet === false ? req.ip : subnetOf(req.ip, ipv6Subnet)));
  const windowSeconds = Math.ceil(windowMs / 1000);

  const memory = new Map<string, Hit>();
  const external = options.store as (Partial<RateLimitStore> & Partial<ExpressRateLimitStore>) | undefined;
  external?.init?.({ ...options, windowMs, limit: allowed, max: allowed });

  // unref() lets the process exit while the interval is running
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of memory) if (entry.resetTime <= now) memory.delete(key);
  }, windowMs);
  cleanupInterval.unref?.();

  const countInMemory = (key: string): Hit => {
    const now = Date.now();
    let entry = memory.get(key);
    if (!entry || entry.resetTime <= now) {
      entry = { count: 0, resetTime: now + windowMs };
      memory.set(key, entry);
    }
    entry.count++;
    return entry;
  };

  const logError = (req: BunRequest, text: string, err: unknown) =>
    (req.app?.getLogger() ?? console).error(`rateLimit: ${text}: ${err instanceof Error ? err.message : err}`);

  const setHeaders = (req: BunRequest, res: BunResponse, info: RateLimitInfo, resetSeconds: number): unknown => {
    if (headers) {
      res.set("X-RateLimit-Limit", String(info.limit));
      res.set("X-RateLimit-Remaining", String(info.remaining));
      res.set("X-RateLimit-Reset", String(resetSeconds));
    }
    if (!draft) return undefined;
    if (draft !== "draft-8") {
      res.set("RateLimit-Policy", `${info.limit};w=${windowSeconds}`);
      if (draft === "draft-7") {
        res.set("RateLimit", `limit=${info.limit}, remaining=${info.remaining}, reset=${resetSeconds}`);
        return undefined;
      }
      res.set("RateLimit-Limit", String(info.limit));
      res.set("RateLimit-Remaining", String(info.remaining));
      res.set("RateLimit-Reset", String(resetSeconds));
      return undefined;
    }
    const { identifier = `${info.limit}-in-${windowName(windowMs)}` } = options;
    return whenReady(typeof identifier === "function" ? identifier(req, res) : identifier, (given) => {
      const name = `"${given.replace(/["\\]/g, "\\$&")}"`;
      // Tells clients sharing a limit apart from others without revealing the key
      const partition = Buffer.from(createHash("sha256").update(info.key).digest("hex").slice(0, 12)).toString("base64");
      res.append("RateLimit", `${name}; r=${info.remaining}; t=${resetSeconds}`);
      res.append("RateLimit-Policy", `${name}; q=${info.limit}; w=${windowSeconds}; pk=:${partition}:`);
    });
  };

  const refuse = async (req: BunRequest, res: BunResponse, next: NextFunction, limit: number, resetSeconds: number) => {
    onLimitReached?.(req);
    if (headers || draft) res.set("Retry-After", String(resetSeconds));
    const status = typeof statusCode === "function" ? await statusCode(req, res) : statusCode;
    if (options.handler) return options.handler(req, res, next, { ...options, limit, max: limit, message, statusCode: status });
    const body = typeof message === "function" ? await message(req, res) : message;
    res.status(status).json(typeof body === "string" ? { error: body } : body);
  };

  /** Take the hit back once the outcome is known, if this kind of request does not count. */
  const watchOutcome = (req: BunRequest, res: BunResponse, key: string, entry: Hit) => {
    let finished = false;
    const settle = async () => {
      try {
        // A client that leaves early has not succeeded
        const success = finished && (await requestWasSuccessful(req, res));
        if (success ? !skipSuccessfulRequests : !skipFailedRequests) return;
        if (Date.now() >= entry.resetTime) return;
        if (external) await external.decrement?.(key);
        else if (entry.count > 0) entry.count--;
      } catch (err) {
        logError(req, "could not take a hit back", err);
      }
    };
    res.once("finish", () => { finished = true; });
    res.once("close", () => void settle());
  };

  const apply = (req: BunRequest, res: BunResponse, next: NextFunction, key: string, entry: Hit): unknown =>
    whenReady(typeof allowed === "function" ? allowed(req, res) : allowed, (limit): unknown => {
      assertLimit(limit);
      const used = entry.count;
      const info = { limit, used, remaining: Math.max(0, limit - used), resetTime: new Date(entry.resetTime), key };
      (req as unknown as Record<string, unknown>)[requestPropertyName] = info;
      const resetSeconds = Math.max(0, Math.ceil((entry.resetTime - Date.now()) / 1000));
      if (skipFailedRequests || skipSuccessfulRequests) watchOutcome(req, res, key, entry);
      return whenReady(setHeaders(req, res, info, resetSeconds), () => {
        if (used > limit) return refuse(req, res, next, limit, resetSeconds);
        next();
      });
    });

  const count = async (req: BunRequest, key: string): Promise<Hit | null> => {
    try {
      return readHit(await external!.increment!(key, windowMs), windowMs);
    } catch (err) {
      if (!passOnStoreError) throw err;
      logError(req, "store failed, request let through", err);
      return null;
    }
  };

  const limitRequest: Handler = (req, res, next) =>
    whenReady(skip ? skip(req, res) : false, (skipped): unknown => {
      if (skipped) return next();
      return whenReady(keyOf(req, res), (key): unknown => {
        if (!external) return apply(req, res, next, key, countInMemory(key));
        return count(req, key).then((hit) => (hit ? apply(req, res, next, key, hit) : next()));
      });
    }) as void;

  const handler = Object.assign(limitRequest, {
    reset: () => {
      clearInterval(cleanupInterval);
      memory.clear();
    },
    resetKey: async (key: string) => {
      if (external) await (external.resetKey ?? external.reset)?.call(external, key);
      else memory.delete(key);
    },
  });
  // Object.assign() would copy the size of this moment
  return Object.defineProperty(handler, "size", { get: () => memory.size }) as RateLimitHandler;
}

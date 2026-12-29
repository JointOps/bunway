import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { isPromise, warnUnknownOptions, whenReady } from "../utils/options";

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"];
const DEFAULT_MAX_AGE = 600;

/** `false` allows nothing, `true` the origin that asks, a string or list the origins it names. */
type OriginAnswer = boolean | string | RegExp | (string | RegExp)[] | null | undefined;
export type OriginCallback = (err: unknown, origin?: OriginAnswer) => void;
/** Return the answer, or give it to `callback` as with the cors package. */
type OriginFn =
  | ((origin: string, req: BunRequest) => OriginAnswer | Promise<OriginAnswer>)
  | ((origin: string | undefined, callback: OriginCallback) => void);
type OriginOption = boolean | string | RegExp | (string | RegExp)[] | OriginFn;

export interface CorsOptions {
  /** Allowed origins. Required with `credentials: true`; `true` allows every origin. Default: "*". */
  origin?: OriginOption;
  /** A list, or text such as "GET,PUT". */
  methods?: string | string[];
  allowedHeaders?: string | string[];
  exposedHeaders?: string | string[];
  credentials?: boolean;
  maxAge?: number;
  preflightContinue?: boolean;
  /** Status of the answer to a preflight request. Default: 204. */
  optionsSuccessStatus?: number;
}

/** Gives the options for one request: `callback(null, options)`, or return them. */
export type CorsOptionsDelegate = (
  req: BunRequest,
  callback: (err: unknown, options?: CorsOptions) => void
) => CorsOptions | Promise<CorsOptions> | void;

function matchOrigin(origin: string, allowed: OriginAnswer): string | null {
  if (!allowed) return null;
  if (allowed === true) return origin;
  if (typeof allowed === "string") return allowed === origin ? origin : null;
  if (allowed instanceof RegExp) {
    allowed.lastIndex = 0; // the user's expression may have the "g" flag
    return allowed.test(origin) ? origin : null;
  }
  return allowed.some((entry) => matchOrigin(origin, entry)) ? origin : null;
}

/** What a function answers is sent as given, except that credentials rule out "*". */
function answerOrigin(origin: string, answer: OriginAnswer, credentials: boolean): string | null {
  if (typeof answer !== "string" || !answer) return matchOrigin(origin, answer);
  return answer === "*" && credentials ? origin : answer;
}

/** Call a function that answers through a callback or by returning. */
function ask<T>(call: (callback: (err: unknown, value?: T) => void) => unknown): T | undefined | Promise<T | undefined> {
  let resolve!: (value: T | undefined) => void;
  let reject!: (reason: unknown) => void;
  let answer: { err: unknown; value?: T } | undefined;
  let waiting = false;

  const returned = call((err, value) => {
    if (!waiting) answer ??= { err, value };
    else if (err) reject(err);
    else resolve(value);
  });
  // Answered at once: no reason to delay the request
  if (answer) {
    if (answer.err) throw answer.err;
    return answer.value;
  }
  if (returned !== undefined && !isPromise(returned)) return returned as T;

  waiting = true;
  return new Promise((done, fail) => {
    [resolve, reject] = [done, fail];
    returned?.then((value) => { if (value !== undefined) done(value as T); }, fail);
  });
}

/** The request, which can also be called: `origin` functions take either as second argument. */
function callableRequest(req: BunRequest, callback: OriginCallback): BunRequest & OriginCallback {
  return new Proxy(callback, {
    get: (_target, name) => Reflect.get(req, name),
    set: (_target, name, value) => Reflect.set(req, name, value),
    has: (_target, name) => name in req,
    getPrototypeOf: () => Object.getPrototypeOf(req),
  }) as BunRequest & OriginCallback;
}

const listText = (list: string | string[] | undefined) => (Array.isArray(list) ? list.join(", ") : list) || null;

export function cors(options: CorsOptions | CorsOptionsDelegate = {}): Handler {
  if (typeof options === "function") {
    return (req, res, next) =>
      whenReady(ask<CorsOptions>((callback) => options(req, callback)), (chosen) => compile(chosen ?? {})(req, res, next));
  }
  warnUnknownOptions("cors", options, {
    origin: 1, methods: 1, allowedHeaders: 1, exposedHeaders: 1, credentials: 1, maxAge: 1, preflightContinue: 1, optionsSuccessStatus: 1,
  });
  return compile(options);
}

function compile(options: CorsOptions): Handler {
  const {
    origin: allowed = "*",
    methods = DEFAULT_METHODS,
    credentials = false,
    maxAge = DEFAULT_MAX_AGE,
    preflightContinue = false,
    optionsSuccessStatus = 204,
  } = options;

  if (credentials && allowed === "*") {
    // Any site could then read responses made with the visitor's cookies
    throw new Error("cors: credentials requires an explicit origin");
  }

  const methodsText = listText(methods);
  const allowedHeaders = listText(options.allowedHeaders);
  const exposedHeaders = listText(options.exposedHeaders);
  const anyOrigin = allowed === "*";

  /** Set the headers. True when the request was a preflight and has been answered. */
  const apply = (req: BunRequest, res: BunResponse, origin: string): boolean => {
    res.vary("Origin");
    res.set("Access-Control-Allow-Origin", origin);
    if (credentials) res.set("Access-Control-Allow-Credentials", "true");

    if (req.method === "OPTIONS" && (anyOrigin || req.get("access-control-request-method"))) {
      if (methodsText) res.set("Access-Control-Allow-Methods", methodsText);
      const headers = allowedHeaders ?? req.get("access-control-request-headers");
      if (headers) res.set("Access-Control-Allow-Headers", headers);
      res.set("Access-Control-Max-Age", String(maxAge));
      if (!preflightContinue) {
        res.status(optionsSuccessStatus).send(null);
        return true;
      }
    }

    if (exposedHeaders) res.set("Access-Control-Expose-Headers", exposedHeaders);
    return false;
  };

  return (req, res, next) => {
    const origin = req.get("origin");
    // Not a cross-origin request: nothing to do
    if (!origin) return next();

    if (typeof allowed === "function") {
      return whenReady(ask<OriginAnswer>((callback) => (allowed as Function)(origin, callableRequest(req, callback))), (answer) => {
        const resolved = answerOrigin(origin, answer, credentials);
        if (!resolved) res.vary("Origin");
        if (!resolved || !apply(req, res, resolved)) next();
      });
    }

    const resolved = anyOrigin ? "*" : matchOrigin(origin, allowed);
    if (!resolved || !apply(req, res, resolved)) next();
  };
}

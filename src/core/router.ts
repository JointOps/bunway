import type { Server as BunServer } from "bun";
import { BunRequest } from "./request";
import { BunResponse } from "./response";
import type {
  Handler,
  RouterOptions,
  WebSocketHandlers,
  WebSocketRouteDefinition,
} from "../types";
import { isHttpError } from "./errors";
import { getPathname } from "../utils/url";
import { Route } from "./route";
import { PathMatcher } from "./path-match";

interface GroupOptions {
  middleware?: Handler[];
}

type GroupCallback = (router: Router) => void;

type ParamHandler = (
  req: BunRequest,
  res: BunResponse,
  next: (err?: unknown) => void,
  value: string,
  name: string
) => void;

// Any middleware, route handler or error handler. Arity 4 means error handler.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyHandler = (...args: any[]) => unknown;

const MIDDLEWARE = 0;
const ROUTE = 1;
const ROUTER = 2;

/**
 * One entry in a router's stack. Middleware, routes and mounted routers all
 * live in the same ordered stack, so they run in registration order — the
 * Express model.
 */
interface Layer {
  kind: typeof MIDDLEWARE | typeof ROUTE | typeof ROUTER;
  matcher: PathMatcher;
  /** ROUTE only: HTTP method, or "ALL". */
  method: string | null;
  /** ROUTE: the route's handlers. MIDDLEWARE: a single function. */
  handlers: AnyHandler[];
  /** ROUTER only. */
  router: Router | null;
  /** MIDDLEWARE: this is an error handler. ROUTE: at least one handler is. */
  handlesErrors: boolean;
}

interface SkipIndex {
  flags: number;
  /** Stack length the index was built for. */
  length: number;
  /** For each stack index, the first index at or after it whose layer has no segment key. */
  nextOther: Int32Array;
  /** Segment key (see PathMatcher.segmentKey) to the stack indices of its layers, ascending. */
  byPath: Map<string, number[]>;
  /** The stack holds only routes: no middleware or mounted routers. */
  routesOnly: boolean;
}

/** State shared by every router a single request passes through. */
interface RequestContext {
  /** Methods of routes whose path matched but whose method did not (for 405 / OPTIONS). */
  allowed: Set<string> | null;
  finished(): boolean;
  respondWith(response: Response): void;
}

const ROUTE_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"] as const;

const JSON_HEADERS = { "Content-Type": "application/json" };

function make404Body(method: string, pathname: string): string {
  // Same output as JSON.stringify({ error, message }), without the object.
  return `{"error":"Not Found","message":${JSON.stringify(`Cannot ${method} ${pathname}`)}}`;
}

function make405Body(method: string, pathname: string, allow: string): string {
  return JSON.stringify({
    error: "Method Not Allowed",
    message: `${method} is not allowed for ${pathname}`,
    allowedMethods: allow,
  });
}

function formatAllow(methods: Set<string>): string {
  if (methods.has("GET")) methods.add("HEAD");
  return [...methods].sort().join(", ");
}

/** Copy headers set on `res` (e.g. by middleware) onto a Response a handler returned. */
function withResponseHeaders(direct: Response, res: BunResponse): Response {
  const extra = res.getHeaders();
  let missing = false;
  extra.forEach((_value, key) => {
    if (!direct.headers.has(key)) missing = true;
  });
  if (!missing) return direct;
  const headers = new Headers(direct.headers);
  extra.forEach((value, key) => {
    if (key === "set-cookie") return;
    if (!headers.has(key)) headers.set(key, value);
  });
  for (const cookie of extra.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(direct.body, { status: direct.status, statusText: direct.statusText, headers });
}

/** The response sent when an error reaches the end of the stack unhandled. */
function defaultErrorResponse(err: unknown): Response {
  if (isHttpError(err)) {
    const headers = new Headers(err.headers);
    if (err.body !== undefined) {
      headers.set("Content-Type", "application/json");
      return new Response(JSON.stringify(err.body), { status: err.status, headers });
    }
    return new Response(err.message, { status: err.status, headers });
  }

  const e = err as { status?: unknown; statusCode?: unknown; expose?: unknown } | null;
  let status =
    typeof e?.status === "number" ? e.status : typeof e?.statusCode === "number" ? e.statusCode : 500;
  if (!Number.isInteger(status) || status < 400 || status > 599) status = 500;

  const expose = e?.expose === true || status < 500;
  const message = expose && err instanceof Error ? err.message : "Internal Server Error";

  return new Response(JSON.stringify({ error: message }), { status, headers: JSON_HEADERS });
}

/** Turn the BunResponse into a Response, never throwing (a bad status or header becomes a 500). */
function buildResponse(res: BunResponse, direct?: Response): Response | Promise<Response> {
  try {
    if (direct) return withResponseHeaders(direct, res);
    if (res.isStreaming()) return res.toStreamingResponse().catch(defaultErrorResponse);
    return res.toResponse();
  } catch (err) {
    return defaultErrorResponse(err);
  }
}

function finalizeResponse(res: BunResponse, direct?: Response): Response | Promise<Response> {
  if (res.hasPending()) return res.settlePending().then(() => buildResponse(res, direct));
  return buildResponse(res, direct);
}

export class Router {
  /** Middleware, routes and mounted routers, in registration order. */
  protected stack: Layer[] = [];
  protected routerOptions: RouterOptions;
  protected paramHandlers: Map<string, ParamHandler[]> = new Map();
  protected wsRoutes: WebSocketRouteDefinition[] = [];
  private readonly _mergeParams: boolean;

  // App context for direct injection (set by BunWayApp)
  protected _appContext: {
    setApp: (req: BunRequest, res: BunResponse) => void;
  } | null = null;

  constructor(opts: RouterOptions = {}) {
    this.routerOptions = opts;
    this._mergeParams = opts.mergeParams === true;
  }

  /**
   * Set the app context for direct injection (used by BunWayApp)
   */
  setAppContext(context: { setApp: (req: BunRequest, res: BunResponse) => void }): void {
    this._appContext = context;
  }

  /** Strict and case-sensitive routing for this router. BunWayApp reads its settings instead. */
  protected routingFlags(): { strict: boolean; sensitive: boolean } {
    return {
      strict: this.routerOptions.strict === true,
      sensitive: this.routerOptions.caseSensitive === true,
    };
  }

  /** Global (path-less) non-error middleware, in order. Used for WebSocket upgrades. */
  protected getMiddlewares(): Handler[] {
    const result: Handler[] = [];
    for (const layer of this.stack) {
      if (layer.kind === MIDDLEWARE && !layer.handlesErrors && layer.matcher.matchAll) {
        result.push(layer.handlers[0] as Handler);
      }
    }
    return result;
  }

  private skipIndex: SkipIndex | null = null;

  /**
   * Index of the stack's layers by their fixed leading path, so dispatch can
   * jump over runs of layers that cannot match instead of testing each one.
   * Rebuilt when the stack or the routing flags change.
   */
  private getSkipIndex(strict: boolean, sensitive: boolean): SkipIndex {
    const flags = (strict ? 1 : 0) | (sensitive ? 2 : 0);
    const stack = this.stack;
    const cached = this.skipIndex;
    if (cached !== null && cached.flags === flags && cached.length === stack.length) return cached;

    const nextOther = new Int32Array(stack.length + 1);
    const byPath = new Map<string, number[]>();
    nextOther[stack.length] = stack.length;
    let routesOnly = true;
    for (let i = stack.length - 1; i >= 0; i--) {
      const layer = stack[i]!;
      if (layer.kind !== ROUTE) routesOnly = false;
      const literal = layer.matcher.segmentKey(strict, sensitive);
      if (literal === null) {
        nextOther[i] = i;
        continue;
      }
      nextOther[i] = nextOther[i + 1]!;
      const list = byPath.get(literal);
      if (list) list.unshift(i);
      else byPath.set(literal, [i]);
    }
    return (this.skipIndex = { flags, length: stack.length, nextOther, byPath, routesOnly });
  }

  param(name: string, handler: ParamHandler): this {
    const handlers = this.paramHandlers.get(name) || [];
    handlers.push(handler);
    this.paramHandlers.set(name, handlers);
    return this;
  }

  private addRoute(method: string, path: string | RegExp, handlers: unknown[]): this {
    if (path === "*") path = "/*";
    const fns = (handlers as unknown[]).flat(Infinity) as AnyHandler[];
    if (fns.length === 0 || fns.some((fn) => typeof fn !== "function")) {
      throw new TypeError(`Route.${method.toLowerCase()}() requires handler functions`);
    }
    this.stack.push({
      kind: ROUTE,
      matcher: new PathMatcher(path, true),
      method,
      handlers: fns,
      router: null,
      handlesErrors: fns.some((fn) => fn.length === 4),
    });
    return this;
  }

  get(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("GET", path, handlers);
  }

  post(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("POST", path, handlers);
  }

  put(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("PUT", path, handlers);
  }

  delete(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("DELETE", path, handlers);
  }

  patch(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("PATCH", path, handlers);
  }

  options(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("OPTIONS", path, handlers);
  }

  head(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("HEAD", path, handlers);
  }

  all(path: string | RegExp, ...handlers: Handler[]): this {
    return this.addRoute("ALL", path, handlers);
  }

  route(path: string): Route {
    return new Route(path, this);
  }

  use(handler: Handler | Router): this;
  use(...handlers: Array<Handler | Router>): this;
  use(paths: string[], router: Router): this;
  use(paths: string[], ...handlers: Array<Handler | Router>): this;
  use(path: string | RegExp, router: Router): this;
  use(path: string | RegExp, ...handlers: Array<Handler | Router>): this;
  use(...args: unknown[]): this {
    let paths: Array<string | RegExp> = ["/"];
    let start = 0;
    const first = args[0];
    if (typeof first === "string" || first instanceof RegExp) {
      paths = [first];
      start = 1;
    } else if (
      Array.isArray(first) &&
      (first.length === 0 || typeof first[0] === "string" || first[0] instanceof RegExp)
    ) {
      paths = first as Array<string | RegExp>;
      start = 1;
      if (paths.length === 0) return this; // use([], fn): no paths, nothing to register
    }

    const fns = args.slice(start).flat(Infinity);
    if (fns.length === 0) {
      throw new TypeError("app.use() requires a middleware function or router");
    }

    for (const path of paths) {
      for (const fn of fns) {
        if (fn instanceof Router) {
          // Set mountpath and parent for sub-apps (Express compat: app.mountpath, app.path())
          if ("mountpath" in fn && "_parent" in fn) {
            (fn as unknown as Record<string, unknown>).mountpath = start === 0 ? "/" : first;
            (fn as unknown as Record<string, unknown>)._parent = this;
          }
          this.stack.push({
            kind: ROUTER,
            matcher: new PathMatcher(path, false),
            method: null,
            handlers: [],
            router: fn,
            handlesErrors: false,
          });
        } else if (typeof fn === "function") {
          this.stack.push({
            kind: MIDDLEWARE,
            matcher: new PathMatcher(path, false),
            method: null,
            handlers: [fn as AnyHandler],
            router: null,
            handlesErrors: fn.length === 4,
          });
        } else {
          throw new TypeError(`app.use() requires a middleware function but got a ${typeof fn}`);
        }
      }
    }
    return this;
  }

  group(prefix: string, callbackOrOptions?: GroupCallback | GroupOptions, callback?: GroupCallback): this {
    const subRouter = new Router({ ...this.routerOptions, mergeParams: true });

    if (typeof callbackOrOptions === "function") {
      callbackOrOptions(subRouter);
    } else if (callbackOrOptions && callback) {
      if (callbackOrOptions.middleware) {
        for (const mw of callbackOrOptions.middleware) {
          subRouter.use(mw);
        }
      }
      callback(subRouter);
    }

    return this.use(prefix, subRouter);
  }

  ws(path: string, handlers: WebSocketHandlers): this;
  ws(path: string, ...args: [...Handler[], WebSocketHandlers]): this;
  ws(path: string, ...args: (Handler | WebSocketHandlers)[]): this {
    const matcher = new PathMatcher(path, true);
    const keys = matcher.keys();

    // Last argument is always WebSocketHandlers
    const handlersObj = args[args.length - 1] as WebSocketHandlers;
    // Everything before is middleware
    const middlewares = args.slice(0, -1) as Handler[];

    this.wsRoutes.push({
      path,
      // Kept for the public WebSocketRouteDefinition shape; matching uses PathMatcher.
      regex: new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, "\\$&")}$`),
      keys,
      handlers: handlersObj,
      middlewares,
    });
    (this.wsMatchers ??= new Map()).set(this.wsRoutes[this.wsRoutes.length - 1]!, matcher);

    return this;
  }

  private wsMatchers: Map<WebSocketRouteDefinition, PathMatcher> | null = null;

  getWsRoutes(): WebSocketRouteDefinition[] {
    return this.wsRoutes;
  }

  matchWebSocketRoute(pathname: string): { route: WebSocketRouteDefinition; params: Record<string, string> } | null {
    const { strict, sensitive } = this.routingFlags();
    for (const route of this.wsRoutes) {
      const m = this.wsMatchers?.get(route)?.match(pathname, strict, sensitive);
      if (m) return { route, params: { ...m.params } };
    }

    // Check mounted routers
    for (const layer of this.stack) {
      if (layer.kind !== ROUTER) continue;
      const m = layer.matcher.match(pathname, strict, sensitive);
      if (!m) continue;
      const childMatch = layer.router!.matchWebSocketRoute(pathname.slice(m.matched.length) || "/");
      if (childMatch) return childMatch;
    }

    return null;
  }

  /**
   * Print all registered routes for debugging.
   * Useful during development to see what routes are available.
   *
   * @example
   * app.printRoutes();
   * // Output:
   * // GET     /
   * // GET     /users
   * // POST    /users
   * // GET     /users/:id
   * // WS      /chat
   */
  printRoutes(prefix = ""): void {
    const methodColors: Record<string, string> = {
      GET: "\x1b[32m",    // Green
      POST: "\x1b[33m",   // Yellow
      PUT: "\x1b[34m",    // Blue
      DELETE: "\x1b[31m", // Red
      PATCH: "\x1b[35m",  // Magenta
      OPTIONS: "\x1b[36m",// Cyan
      HEAD: "\x1b[90m",   // Gray
      ALL: "\x1b[37m",    // White
      WS: "\x1b[95m",     // Light Magenta
    };
    const reset = "\x1b[0m";
    const dim = "\x1b[2m";

    for (const layer of this.stack) {
      if (layer.kind === ROUTE) {
        const color = methodColors[layer.method!] || reset;
        console.log(`${color}${layer.method!.padEnd(7)}${reset} ${prefix}${pathToString(layer.matcher.path)}`);
      } else if (layer.kind === ROUTER) {
        const childPrefix = layer.matcher.matchAll ? "" : pathToString(layer.matcher.path);
        console.log(`${dim}── Router: ${prefix}${childPrefix}${reset}`);
        layer.router!.printRoutes(prefix + childPrefix);
      }
    }

    for (const route of this.wsRoutes) {
      console.log(`${methodColors.WS}WS     ${reset} ${prefix}${route.path}`);
    }
  }

  /**
   * Get all registered routes as an array (for programmatic access).
   * Routes registered with all() are listed once per standard method.
   *
   * @example
   * const routes = app.getRegisteredRoutes();
   * // [{ method: 'GET', path: '/', ... }, ...]
   */
  getRegisteredRoutes(prefix = ""): Array<{ method: string; path: string; fullPath: string }> {
    const result: Array<{ method: string; path: string; fullPath: string }> = [];
    const children: Array<{ prefix: string; router: Router }> = [];

    for (const layer of this.stack) {
      if (layer.kind === ROUTE) {
        const path = pathToString(layer.matcher.path);
        const methods = layer.method === "ALL" ? ROUTE_METHODS : [layer.method!];
        for (const method of methods) {
          result.push({ method, path, fullPath: prefix + path });
        }
      } else if (layer.kind === ROUTER) {
        const childPrefix = layer.matcher.matchAll ? "" : pathToString(layer.matcher.path);
        children.push({ prefix: childPrefix, router: layer.router! });
      }
    }

    for (const route of this.wsRoutes) {
      result.push({ method: "WS", path: route.path, fullPath: prefix + route.path });
    }

    for (const child of children) {
      result.push(...child.router.getRegisteredRoutes(prefix + child.prefix));
    }

    return result;
  }

  /**
   * Handle a request and produce a Response.
   *
   * The promise resolves when a handler sends a response (or starts
   * streaming one), returns a `Response`, or the stack is exhausted (404/405
   * or an unhandled error). Like Express, a handler that never responds and
   * never calls `next()` leaves the request pending.
   */
  handle(original: Request, server?: BunServer<unknown>): Promise<Response> {
    const pathname = getPathname(original.url);

    // A stack of routes only, none of which matches the path: nothing can
    // run, so answer 404 without building req/res.
    if (this.cannotMatch(pathname)) {
      return Promise.resolve(
        new Response(make404Body(original.method, pathname), { status: 404, headers: JSON_HEADERS })
      );
    }
    const req = new BunRequest(original, pathname);
    const res = new BunResponse();
    res.setReq(req);

    if (server?.requestIP) {
      const socketAddr = server.requestIP(original);
      req.setSocketIp(socketAddr?.address ?? null);
    }

    if (this._appContext) {
      this._appContext.setApp(req, res);
    }

    return new Promise<Response>((resolve) => {
      let settled = false;
      const ctx: RequestContext = {
        allowed: null,
        finished: () => settled,
        respondWith: (direct) => {
          if (settled) return;
          settled = true;
          resolve(finalizeResponse(res, direct));
        },
      };

      res._onFinish(() => {
        if (settled) return;
        settled = true;
        resolve(finalizeResponse(res));
      });

      this.dispatch(req, res, ctx, null, (err) => {
        if (settled) return;
        settled = true;
        resolve(this.finalHandler(err, req, res, ctx, pathname));
      });
    });
  }

  /** True when the stack holds only routes and no route's path matches `pathname`. */
  private cannotMatch(pathname: string): boolean {
    const { strict, sensitive } = this.routingFlags();
    const skip = this.getSkipIndex(strict, sensitive);
    if (!skip.routesOnly) return false;
    if (keyedCandidates(skip, pathname, sensitive).length > 0) return false;
    const stack = this.stack;
    const lower = sensitive ? pathname : pathname.toLowerCase();
    try {
      for (let i = skip.nextOther[0]!; i < stack.length; i = skip.nextOther[i + 1]!) {
        if (stack[i]!.matcher.match(pathname, strict, sensitive, lower) !== null) return false;
      }
    } catch {
      return false; // e.g. bad percent-encoding: let dispatch produce the 400
    }
    return true;
  }

  /** What to send when the stack is exhausted without a response. */
  private finalHandler(
    err: unknown,
    req: BunRequest,
    res: BunResponse,
    ctx: RequestContext,
    pathname: string
  ): Response {
    if (err !== undefined && err !== null && err !== "route" && err !== "router") {
      return defaultErrorResponse(err);
    }

    const method = req.method;
    let response: Response;
    if (ctx.allowed !== null && ctx.allowed.size > 0) {
      const allow = formatAllow(ctx.allowed);
      response =
        method === "OPTIONS"
          ? new Response(allow, { status: 200, headers: { Allow: allow, "Content-Type": "text/plain; charset=utf-8" } })
          : new Response(make405Body(method, pathname, allow), {
              status: 405,
              headers: { ...JSON_HEADERS, Allow: allow },
            });
    } else {
      response = new Response(make404Body(method, pathname), { status: 404, headers: JSON_HEADERS });
    }
    // Keep headers middleware already set (e.g. CORS) on the automatic response.
    return withResponseHeaders(response, res);
  }

  /**
   * @internal Enter this router as a mounted child of another router.
   * Sub-apps take over req.app / res.app while the request is inside them.
   */
  protected enter(
    req: BunRequest,
    res: BunResponse,
    ctx: RequestContext,
    inherited: Record<string, string> | null,
    out: (err?: unknown) => void
  ): void {
    if (this._appContext === null) {
      this.dispatch(req, res, ctx, inherited, out);
      return;
    }
    const prevReqApp = req.app;
    const prevResApp = res.app;
    this._appContext.setApp(req, res);
    this.dispatch(req, res, ctx, inherited, (err) => {
      if (prevReqApp) req.setApp(prevReqApp);
      if (prevResApp) res.setApp(prevResApp);
      out(err);
    });
  }

  /** Build app.param() callbacks for a matched route, once per param value per request. */
  private paramCallbacks(params: Record<string, string>, called: Record<string, string>): AnyHandler[] | null {
    let callbacks: AnyHandler[] | null = null;
    for (const name in params) {
      const handlers = this.paramHandlers.get(name);
      if (!handlers) continue;
      const value = params[name]!;
      if (called[name] === value) continue;
      called[name] = value;
      for (const handler of handlers) {
        (callbacks ??= []).push((rq: BunRequest, rs: BunResponse, nx: (err?: unknown) => void) =>
          handler(rq, rs, nx, value, name)
        );
      }
    }
    return callbacks;
  }

  /**
   * @internal Run this router's stack for a request, then call `out` if the
   * request was not answered (with the pending error, if any).
   *
   * Handlers run synchronously one after another while they call next()
   * synchronously; the loop only suspends when a handler has not called
   * next() by the time it returns, and resumes whenever it does — from a
   * promise, timer or callback.
   */
  dispatch(
    req: BunRequest,
    res: BunResponse,
    ctx: RequestContext,
    inherited: Record<string, string> | null,
    out: (err?: unknown) => void
  ): void {
    const stack = this.stack;
    const { strict, sensitive } = this.routingFlags();
    const entryPath = req.path;
    const entryBase = req.baseUrl;
    const hasParamHandlers = this.paramHandlers.size > 0;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;

    let idx = 0;
    let routeHandlers: AnyHandler[] | null = null;
    let handlerIdx = 0;
    let trimmed = false;
    let paramCalled: Record<string, string> | null = null;
    // Lower-cased request path, recomputed only when the path changes.
    let lowerFor: string | null = null;
    let lowerPath = "";
    const skip = stack.length > 8 ? this.getSkipIndex(strict, sensitive) : null;
    // Ascending stack indices of keyed layers whose key fits this request's path.
    let candidates: number[] | null = null;
    let candidateIdx = 0;
    // Whether a handler ran since the last "already responded?" check.
    let mustCheck = true;

    // Re-entrancy bookkeeping: `token` identifies the handler currently
    // allowed to call next(); `running` is true while the loop below is on
    // the stack, so a synchronous next() just records its argument.
    let token = 0;
    let running = false;
    let calledSync = false;
    let syncErr: unknown = undefined;

    const nextFor = (t: number) => (err?: unknown): void => {
      if (t !== token) return; // called twice, or after a later handler took over
      token++;
      if (running) {
        calledSync = true;
        syncErr = err;
        return;
      }
      run(err);
    };

    const exit = (err: unknown): void => {
      out(err === "router" ? undefined : err);
    };

    function run(initialErr: unknown): void {
      let err = initialErr;
      running = true;
      try {
        for (;;) {
          if (mustCheck) {
            if (ctx.finished() || res.isSent() || res.isStreaming()) return;
            mustCheck = false;
          }

          if (trimmed) {
            req._setPath(entryPath);
            req.baseUrl = entryBase;
            trimmed = false;
          }

          let fn: AnyHandler;
          let isErrorHandler: boolean;

          if (routeHandlers !== null && err !== "route" && err !== "router" && handlerIdx < routeHandlers.length) {
            // Continue through the current route's handlers.
            fn = routeHandlers[handlerIdx++]!;
            isErrorHandler = fn.length === 4;
            if ((err !== undefined) !== isErrorHandler) continue;
          } else {
            routeHandlers = null;
            if (err === "route") err = undefined;
            if (err === "router") {
              exit(undefined);
              return;
            }
            if (skip !== null && idx < skip.length && skip.nextOther[idx] !== idx) {
              // A run of keyed layers: jump to the next one whose key fits
              // this request's path, or past the run.
              if (candidates === null) candidates = keyedCandidates(skip, req.path, sensitive);
              while (candidateIdx < candidates.length && candidates[candidateIdx]! < idx) candidateIdx++;
              const runEnd = skip.nextOther[idx]!;
              const hit = candidateIdx < candidates.length ? candidates[candidateIdx]! : runEnd;
              idx = hit < runEnd ? hit : runEnd;
            }
            if (idx >= stack.length) {
              exit(err);
              return;
            }

            const layer = stack[idx++]!;
            const hasError = err !== undefined;
            if (hasError) {
              // Errors skip routers (their error handlers only see their own
              // errors) and every layer that cannot handle an error.
              if (layer.kind === ROUTER || !layer.handlesErrors) continue;
            } else if (layer.kind === MIDDLEWARE && layer.handlesErrors) {
              continue;
            }

            const path = req.path;
            if (!sensitive && lowerFor !== path) {
              lowerFor = path;
              lowerPath = path.toLowerCase();
            }

            let match;
            try {
              match = layer.matcher.match(path, strict, sensitive, lowerPath);
            } catch (decodeErr) {
              err = decodeErr;
              continue;
            }
            if (match === null) continue;

            if (layer.kind === ROUTE) {
              const method = req.method;
              const routeMethod = layer.method!;
              if (routeMethod !== "ALL" && routeMethod !== method && !(method === "HEAD" && routeMethod === "GET")) {
                if (!hasError) (ctx.allowed ??= new Set()).add(routeMethod);
                continue;
              }
              req.params = inherited ? { ...inherited, ...match.params } : { ...match.params };
              req.route = { path: pathToString(layer.matcher.path), method };
              routeHandlers = layer.handlers;
              handlerIdx = 0;
              if (hasParamHandlers && !hasError) {
                const callbacks = self.paramCallbacks(match.params, (paramCalled ??= {}));
                if (callbacks) routeHandlers = callbacks.concat(layer.handlers);
              }
              continue;
            }

            // Middleware and mounted routers see the path below their mount point.
            req.params = inherited ? { ...inherited, ...match.params } : { ...match.params };
            if (match.matched.length > 0) {
              trimmed = true;
              req._setPath(req.path.slice(match.matched.length) || "/");
              req.baseUrl = entryBase + match.matched;
            }

            if (layer.kind === ROUTER) {
              const child = layer.router!;
              const childInherited = child._mergeParams ? req.params : null;
              fn = (rq: BunRequest, rs: BunResponse, nx: (err?: unknown) => void) =>
                child.enter(rq, rs, ctx, childInherited, nx);
              isErrorHandler = false;
            } else {
              fn = layer.handlers[0]!;
              isErrorHandler = layer.handlesErrors;
            }
          }

          // Invoke the handler.
          mustCheck = true;
          const t = ++token;
          calledSync = false;
          let result: unknown;
          try {
            result = isErrorHandler ? fn(err, req, res, nextFor(t)) : fn(req, res, nextFor(t));
          } catch (thrown) {
            token++;
            err = thrown === undefined || thrown === null ? new Error("Handler threw " + String(thrown)) : thrown;
            continue;
          }

          if (calledSync) {
            // An async handler that already called next() may still reject
            // later; that error has nowhere to go, but must not surface as
            // an unhandled rejection.
            if (result !== null && typeof result === "object" && typeof (result as Promise<unknown>).catch === "function") {
              (result as Promise<unknown>).catch(() => {});
            }
            err = syncErr;
            continue;
          }

          // The handler has not called next() yet: wait for it, or for a response.
          if (result instanceof Response) {
            token++;
            ctx.respondWith(result);
            return;
          }
          if (result !== null && typeof result === "object" && typeof (result as PromiseLike<unknown>).then === "function") {
            (result as PromiseLike<unknown>).then(
              (value) => {
                if (value instanceof Response && !ctx.finished()) {
                  token++;
                  ctx.respondWith(value);
                }
              },
              (rejection) => {
                if (t !== token) return;
                token++;
                run(rejection ?? new Error("Handler promise rejected"));
              }
            );
          }
          return;
        }
      } finally {
        running = false;
      }
    }

    run(undefined);
  }
}

const NO_CANDIDATES: number[] = [];

/**
 * Stack indices, ascending, of keyed layers that may match `path`: those whose
 * key is the path itself or one of its leading segments ("/a", "/a/b" for
 * "/a/b/c"). Layers without a key are not included; dispatch visits them anyway.
 */
function keyedCandidates(skip: SkipIndex, path: string, sensitive: boolean): number[] {
  const key = sensitive ? path : path.toLowerCase();
  const byPath = skip.byPath;
  let found: number[] | null = null;
  let lists = 0;
  let slash = key.indexOf("/", 1);
  for (;;) {
    const list = byPath.get(slash === -1 ? key : key.slice(0, slash));
    if (list !== undefined) {
      found = lists === 0 ? list : found!.concat(list);
      lists++;
    }
    if (slash === -1) break;
    slash = key.indexOf("/", slash + 1);
  }
  if (found === null) return NO_CANDIDATES;
  return lists > 1 ? found.sort((a, b) => a - b) : found;
}

function pathToString(path: string | RegExp): string {
  return typeof path === "string" ? path : path.source;
}

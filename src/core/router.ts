import { canonicalPath } from "../utils/path";
import type { Server as BunServer } from "bun";
import { BunRequest } from "./request";
import { BunResponse } from "./response";
import type {
  Handler,
  HandlerArgument,
  ErrorHandler,
  QueryValues,
  RouteDefinition,
  RouteMethod,
  RoutePath,
  RouterOptions,
  WebSocketHandlers,
  WebSocketRouteDefinition,
} from "../types";
import { errorStatus, explicitBody, isHttpError, publicMessage } from "./errors";
import { FastMatcher, type MatchResult } from "./fast-matcher";
import { getPathname } from "../utils/url";
import { compilePath, compilePrefix, decodeParams, readParams, regexKeys, type Params, type PrefixMatch } from "./path-pattern";
import { Route } from "./route";
import type { RouteParams } from "./route-params";

/** Middleware or a mounted router, as registered with use(). */
interface Layer {
  /** Position among everything registered on this router, routes included. */
  order: number;
  path: string | RegExp | null;
  /** Null for middleware that runs on every path. */
  match: ((pathname: string) => PrefixMatch | null) | null;
  handlers: Handler[];
  router?: Router;
}

/** Middleware that must pass before a WebSocket upgrade, with the path each group sees. */
export interface WebSocketGuard {
  handlers: Handler[];
  pathname: string;
  params: Params;
}

type ErrorBubble = (err: unknown) => Promise<Response>;

/**
 * "done": every handler called next(). "stopped": the response has been sent or started.
 * A Response means a handler returned one to short-circuit the request.
 */
type PipelineResult = "done" | "stopped" | Response;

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

const ROUTE_SIGNAL = Symbol("skip route");
const ROUTER_SIGNAL = Symbol("skip router");
const METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"];
const HANGING_AFTER = 5000;

const isPath = (value: unknown): value is string | RegExp => typeof value === "string" || value instanceof RegExp;
const isPromise = (value: unknown): value is Promise<unknown> => typeof (value as Promise<unknown> | undefined)?.then === "function";
const joinPath = (parent: string, child: string) => (parent.endsWith("/") ? parent.slice(0, -1) + child : parent + child);

/** Split a handler list into normal handlers and error handlers, which take four arguments. */
function sortHandlers(name: string, args: HandlerArgument[]): { handlers: Handler[]; errorHandlers: ErrorHandler[] } {
  const handlers: Handler[] = [];
  const errorHandlers: ErrorHandler[] = [];
  for (const handler of (args as unknown[]).flat(Infinity)) {
    if (typeof handler !== "function") {
      throw new TypeError(`${name} requires handler functions but got ${handler === null ? "null" : typeof handler}`);
    }
    if (handler.length === 4) errorHandlers.push(handler as unknown as ErrorHandler);
    else handlers.push(handler as Handler);
  }
  return { handlers, errorHandlers };
}

export class Router {
  protected routes: RouteDefinition[] = [];
  protected errorHandlers: ErrorHandler[] = [];
  protected layers: Layer[] = [];
  private runs: MergedLayer[] | null = null;
  private order = 0;
  protected routerOptions: RouterOptions;
  protected paramHandlers: Map<string, ParamHandler[]> = new Map();
  protected wsRoutes: WebSocketRouteDefinition[] = [];
  private readonly _mergeParams: boolean;

  protected fastMatcher: FastMatcher;

  // App context for direct injection (set by BunWayApp)
  protected _appContext: {
    setApp: (req: BunRequest, res: BunResponse) => void;
  } | null = null;

  constructor(opts: RouterOptions = {}) {
    this.routerOptions = { ...opts };
    this._mergeParams = opts.mergeParams === true;
    this.fastMatcher = new FastMatcher(this.routerOptions);
  }

  /**
   * Set the app context for direct injection (used by BunWayApp)
   */
  setAppContext(context: { setApp: (req: BunRequest, res: BunResponse) => void }): void {
    this._appContext = context;
  }

  param(name: string, handler: ParamHandler): this {
    const handlers = this.paramHandlers.get(name) || [];
    handlers.push(handler);
    this.paramHandlers.set(name, handlers);
    return this;
  }

  /** Internal: register one or more paths for the given methods. */
  _addRoutes(methods: string[], path: RoutePath, args: HandlerArgument[]): this {
    const { handlers, errorHandlers } = sortHandlers("A route", args);
    for (const one of (Array.isArray(path) ? path : [path])) {
      const order = this.order++;
      if (one instanceof RegExp) {
        const keys = regexKeys(one);
        for (const method of methods) {
          this.routes.push({ method, path: one.source, regex: one, keys, handlers });
          this.fastMatcher.addRegexRoute(method, one, keys, handlers, order, errorHandlers);
        }
        continue;
      }
      const full = one === "*" ? "/*" : one;
      const { source, keys } = compilePath(full);
      const regex = new RegExp(`^${source}$`, this.routerOptions.caseSensitive ? "" : "i");
      for (const method of methods) {
        this.routes.push({ method, path: full, regex, keys, handlers });
        this.fastMatcher.add(method, full, handlers, order, errorHandlers);
      }
    }
    return this;
  }

  // Assigned to the prototype below the class
  declare get: RouteMethod<this>;
  declare post: RouteMethod<this>;
  declare put: RouteMethod<this>;
  declare delete: RouteMethod<this>;
  declare patch: RouteMethod<this>;
  declare options: RouteMethod<this>;
  declare head: RouteMethod<this>;
  declare all: RouteMethod<this>;

  route<const P extends RoutePath>(path: P): Route<RouteParams<P>> {
    return new Route(path, this);
  }

  use(...handlers: Array<HandlerArgument<Record<string, string>, unknown, QueryValues> | Router>): this;
  use(...handlers: ErrorHandler[]): this;
  use(path: RoutePath, ...handlers: Array<HandlerArgument<Record<string, string>, unknown, QueryValues> | Router>): this;
  use(path: RoutePath, ...handlers: ErrorHandler[]): this;
  use(...args: any[]): this {
    const first = args[0];
    const hasPath = isPath(first) || (Array.isArray(first) && first.every(isPath));
    const paths = (hasPath ? [first].flat() : [null]) as Array<string | RegExp | null>;
    const items = args.slice(hasPath ? 1 : 0).flat(Infinity);

    for (const path of paths) {
      let group: Handler[] = [];
      const flush = () => {
        if (group.length > 0) this.addLayer(path, group);
        group = [];
      };
      for (const item of items) {
        if (item instanceof Router) {
          flush();
          this.mount(path ?? "/", item);
          continue;
        }
        const { handlers, errorHandlers } = sortHandlers("use()", [item as Handler]);
        group.push(...handlers);
        for (const handler of errorHandlers) this.addErrorHandler(path, handler);
      }
      flush();
    }
    return this;
  }

  private addErrorHandler(path: string | RegExp | null, handler: ErrorHandler): void {
    if (path === null) {
      this.errorHandlers.push(handler);
      return;
    }
    // Compiled per error, so that a later change of the routing settings applies here too
    this.errorHandlers.push((err, req, res, next) =>
      compilePrefix(path, this.routerOptions)(req.pathname) ? handler(err, req, res, next) : next(err));
  }

  private addLayer(path: string | RegExp | null, handlers: Handler[], router?: Router): void {
    this.layers.push({
      order: this.order++,
      path,
      match: path === null ? null : compilePrefix(path, this.routerOptions),
      handlers,
      router,
    });
    this.runs = null;
  }

  private mount(path: string | RegExp, router: Router): void {
    // Set mountpath and parent for sub-apps (Express compat: app.mountpath, app.path())
    if ("mountpath" in router && "_parent" in router) {
      (router as Record<string, unknown>).mountpath = path;
      (router as Record<string, unknown>)._parent = this;
    }
    this.addLayer(path, [], router);
  }

  /** Change how paths are compared. Applies to everything already registered as well. */
  protected setPathOptions(options: Pick<RouterOptions, "caseSensitive" | "strict">): void {
    Object.assign(this.routerOptions, options);
    this.fastMatcher.setStrict(this.routerOptions.strict === true);
    this.fastMatcher.setCaseSensitive(this.routerOptions.caseSensitive === true);
    for (const layer of this.layers) {
      if (layer.path !== null) layer.match = compilePrefix(layer.path, this.routerOptions);
    }
  }

  group(prefix: string, callbackOrOptions?: GroupCallback | GroupOptions, callback?: GroupCallback): this {
    const router = new Router({ ...this.routerOptions, mergeParams: true });
    if (typeof callbackOrOptions === "function") {
      callbackOrOptions(router);
    } else if (callbackOrOptions && callback) {
      if (callbackOrOptions.middleware?.length) router.use(callbackOrOptions.middleware);
      callback(router);
    }
    this.addLayer(prefix, [], router);
    return this;
  }

  ws(path: string, handlers: WebSocketHandlers): this;
  ws(path: string, ...args: [...Handler[], WebSocketHandlers]): this;
  ws(path: string, ...args: (Handler | WebSocketHandlers)[]): this {
    const { source, keys } = compilePath(path);
    const regex = new RegExp(`^${source}$`, this.routerOptions.caseSensitive ? "" : "i");

    // Last argument is always WebSocketHandlers
    const handlersObj = args[args.length - 1] as WebSocketHandlers;
    // Everything before is middleware
    const middlewares = args.slice(0, -1) as Handler[];

    this.wsRoutes.push({
      path,
      regex,
      keys,
      handlers: handlersObj,
      middlewares,
    });

    return this;
  }

  getWsRoutes(): WebSocketRouteDefinition[] {
    return this.wsRoutes;
  }

  /**
   * Find the WebSocket route for a path, plus every middleware group that guards it:
   * those of this router and of each router on the way down, in order.
   */
  matchWebSocketRoute(
    pathname: string
  ): { route: WebSocketRouteDefinition; params: Params; guards: WebSocketGuard[] } | null {
    for (const route of this.wsRoutes) {
      const match = route.regex.exec(pathname);
      if (match) {
        const params = decodeParams(readParams(compilePath(route.path), match));
        return { route, params, guards: this.collectGuards(pathname, Infinity) };
      }
    }

    for (const layer of this.layers) {
      const mounted = layer.router && layer.match?.(pathname);
      if (!mounted) continue;
      const found = layer.router!.matchWebSocketRoute(pathname.slice(mounted.length) || "/");
      if (found) {
        return {
          route: found.route,
          params: { ...decodeParams(mounted.params), ...found.params },
          guards: [...this.collectGuards(pathname, layer.order), ...found.guards],
        };
      }
    }

    return null;
  }

  private collectGuards(pathname: string, before: number): WebSocketGuard[] {
    const guards: WebSocketGuard[] = [];
    for (const layer of this.layers) {
      if (layer.router || layer.order >= before) continue;
      const found = this.matchLayer(layer, pathname);
      if (!found) continue;
      const { path, length, params } = found;
      guards.push({ handlers: layer.handlers, pathname: path.slice(length) || "/", params: decodeParams(params) });
    }
    return guards;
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

    // Print HTTP routes
    for (const route of this.routes) {
      const color = methodColors[route.method] || reset;
      const fullPath = prefix + route.path;
      const method = route.method.padEnd(7);
      console.log(`${color}${method}${reset} ${fullPath}`);
    }

    // Print WebSocket routes
    for (const route of this.wsRoutes) {
      const color = methodColors.WS;
      const fullPath = prefix + route.path;
      console.log(`${color}WS     ${reset} ${fullPath}`);
    }

    // Print child router routes
    for (const { path, router } of this.layers) {
      if (!router) continue;
      const childPrefix = String(path);
      console.log(`${dim}── Router: ${prefix}${childPrefix}${reset}`);
      router.printRoutes(prefix + childPrefix);
    }
  }

  /**
   * Get all registered routes as an array (for programmatic access).
   *
   * @example
   * const routes = app.getRegisteredRoutes();
   * // [{ method: 'GET', path: '/', ... }, ...]
   */
  getRegisteredRoutes(prefix = ""): Array<{ method: string; path: string; fullPath: string }> {
    const result: Array<{ method: string; path: string; fullPath: string }> = [];

    // HTTP routes
    for (const route of this.routes) {
      result.push({
        method: route.method,
        path: route.path,
        fullPath: prefix + route.path,
      });
    }

    // WebSocket routes
    for (const route of this.wsRoutes) {
      result.push({
        method: "WS",
        path: route.path,
        fullPath: prefix + route.path,
      });
    }

    // Child router routes
    for (const { path, router } of this.layers) {
      if (!router) continue;
      const childPrefix = String(path);
      result.push(...router.getRegisteredRoutes(prefix + childPrefix));
    }

    return result;
  }

  async handle(original: Request, server?: BunServer<unknown>): Promise<Response> {
    const req = new BunRequest(original, getPathname(original.url));
    const res = new BunResponse();
    res.setReq(req);
    if (server?.requestIP) req.setSocketIp(server.requestIP(original)?.address ?? null);

    return (await this.dispatch(req, res)) ?? this.unmatched(req, res);
  }

  /**
   * Run everything registered on this router that matches, in registration order.
   * Returns null when all of it called next(), so the parent router can carry on.
   *
   * Mounted routers receive the same req/res as their parent, so whatever parent
   * middleware set (user, body, headers, session) carries over.
   */
  protected async dispatch(
    req: BunRequest,
    res: BunResponse,
    parentParams?: Params,
    bubble?: ErrorBubble
  ): Promise<Response | null> {
    this._appContext?.setApp(req, res);
    const inherited = this._mergeParams && parentParams ? parentParams : undefined;
    req.params = { ...inherited };

    const layers: MergedLayer[] = (this.runs ??= this.mergeLayers());
    let position = 0;
    let done = -1; // order of the last thing that ran
    let method = req.method;
    let pathname = req.pathname;
    let route: MatchResult | null | undefined; // undefined: not looked up yet
    let seenParams: Map<string, string> | undefined;

    for (;;) {
      let errorHandlers: ErrorHandler[] | undefined;
      try {
        // Middleware may change either one: methodOverride(), URL rewriting
        if (route === undefined || req.method !== method || req.pathname !== pathname) {
          method = req.method;
          pathname = req.pathname;
          route = this.fastMatcher.match(method, pathname, done);
        }

        const layer = layers[position];
        let result: PipelineResult;

        if (layer && (!route || layer.order < route.order)) {
          position++;
          done = layer.last;
          if (!layer.match) {
            const pending = this.runPipeline(layer.handlers, req, res);
            result = isPromise(pending) ? await pending : pending;
          } else {
            const found = this.matchLayer(layer, pathname);
            if (!found) continue;
            result = await this.runLayer(layer, found, req, res, inherited, bubble);
            if (layer.router && result instanceof Response) return result;
          }
        } else if (route) {
          done = route.order;
          errorHandlers = route.errorHandlers;
          const params = decodeParams(route.params);
          req.params = inherited ? { ...inherited, ...params } : params;
          req.route = { path: route.path, method };

          let handlers = route.handlers;
          if (this.paramHandlers.size > 0 && route.keys.length > 0) {
            handlers = [...this.paramSteps(params, (seenParams ??= new Map())), ...handlers];
          }
          const pending = this.runPipeline(handlers, req, res);
          result = isPromise(pending) ? await pending : pending;
          route = undefined;
          if (result === "done") req.params = { ...inherited };
        } else {
          return null;
        }

        if (result === "stopped") return this.finish(res);
        if (result !== "done") return this.withResponseHeaders(result, res);
      } catch (err) {
        if (err === ROUTER_SIGNAL) return null;
        if (err !== ROUTE_SIGNAL) return this.handleError(err, req, res, bubble, errorHandlers);
        route = undefined;
        req.params = { ...inherited };
      }
    }
  }

  /** Neighbouring middleware that runs on every path becomes one pipeline. */
  private mergeLayers(): MergedLayer[] {
    const merged: MergedLayer[] = [];
    for (const layer of this.layers) {
      const previous = merged.at(-1);
      if (previous && !layer.match && !previous.match && previous.last === layer.order - 1) {
        previous.handlers = [...previous.handlers, ...layer.handlers];
        previous.last = layer.order;
      } else {
        merged.push({ ...layer, last: layer.order });
      }
    }
    return merged;
  }

  private matchLayer(layer: Layer, pathname: string): (PrefixMatch & { path: string }) | null {
    if (!layer.match) return { path: pathname, length: 0, params: {} };
    const match = layer.match(pathname);
    if (match) return { ...match, path: pathname };
    if (layer.router) return null;
    // "/%61dmin" or "//admin" must not slip past a guard on "/admin", because
    // serveStatic() resolves them to the same file
    const path = canonicalPath(pathname);
    const canonical = path === pathname ? null : layer.match(path);
    return canonical && { ...canonical, path };
  }

  /** Run a mounted router or prefix middleware, which see the path without the prefix. */
  private async runLayer(
    layer: Layer,
    { path, length, params }: PrefixMatch & { path: string },
    req: BunRequest,
    res: BunResponse,
    inherited: Params | undefined,
    bubble: ErrorBubble | undefined
  ): Promise<PipelineResult> {
    const { pathname, baseUrl, params: savedParams } = req;
    const inner = path.slice(length) || "/";
    decodeParams(params);

    const restore = () => {
      // A URL rewritten inside the prefix stays rewritten
      req.pathname = req.pathname === inner ? pathname : joinPath(path.slice(0, length), req.pathname);
      req.baseUrl = baseUrl;
      req.params = savedParams;
      if (layer.router) this._appContext?.setApp(req, res);
    };

    req.pathname = inner;
    req.baseUrl = baseUrl + path.slice(0, length);

    let result: PipelineResult;
    try {
      if (layer.router) {
        // The router's own error handlers come first, then ours, then our parent's
        const childBubble = this.errorHandlers.length > 0
          ? (err: unknown) => { restore(); return this.handleError(err, req, res, bubble); }
          : bubble;
        result = (await layer.router.dispatch(req, res, inherited ? { ...inherited, ...params } : params, childBubble)) ?? "done";
      } else {
        req.params = { ...savedParams, ...params };
        result = await this.runPipeline(layer.handlers, req, res);
      }
    } catch (err) {
      restore();
      throw err;
    }
    // After "stopped" the handler may still be running, so leave its view of the URL alone
    if (result === "done") restore();
    return result;
  }

  /** param() callbacks for a route. Each runs once per value, even when several routes match. */
  private paramSteps(params: Params, seen: Map<string, string>): Handler[] {
    const steps: Handler[] = [];
    for (const [name, raw] of Object.entries(params)) {
      const value = raw as string;
      const handlers = this.paramHandlers.get(name);
      if (!handlers || seen.get(name) === String(value)) continue;
      seen.set(name, String(value));
      for (const handler of handlers) steps.push((req, res, next) => handler(req, res, next, value, name));
    }
    return steps;
  }

  private finish(res: BunResponse): Response | Promise<Response> {
    return res.isStreaming() ? res.toStreamingResponse() : res.toResponse();
  }

  /** Nothing answered: OPTIONS gets the allowed methods, a known path 405, anything else 404. */
  private unmatched(req: BunRequest, res: BunResponse): Response | Promise<Response> {
    if (res.headersSent) return this.finish(res);
    const { method, pathname } = req;
    const allowed = this.allowedMethods(pathname);

    if (allowed.size > 0 && !allowed.has(method)) {
      const allow = [...allowed].sort().join(", ");
      res.set("Allow", allow);
      if (method === "OPTIONS") return this.answer(res, 200, allow, "text/plain; charset=utf-8");
      return this.answer(res, 405, JSON.stringify({
        error: "Method Not Allowed",
        message: `${method} is not allowed for ${pathname}`,
        allowedMethods: allow,
      }));
    }
    return this.answer(res, 404, JSON.stringify({ error: "Not Found", message: `Cannot ${method} ${pathname}` }));
  }

  private allowedMethods(pathname: string, allowed = new Set<string>()): Set<string> {
    for (const method of this.fastMatcher.getMatchingMethods(pathname)) {
      allowed.add(method);
      if (method === "GET") allowed.add("HEAD");
    }
    for (const layer of this.layers) {
      const mounted = layer.router && layer.match?.(pathname);
      if (mounted) layer.router!.allowedMethods(pathname.slice(mounted.length) || "/", allowed);
    }
    return allowed;
  }

  /** Replace whatever a handler prepared with a framework answer, keeping headers such as CORS. */
  private answer(
    res: BunResponse,
    status: number,
    body: string,
    type = "application/json; charset=utf-8"
  ): Response | Promise<Response> {
    if (res.hasAnyHeader) for (const name of BODY_HEADERS) res.removeHeader(name);
    res.status(status);
    res.setHeader("content-type", type);
    res.end(body);
    return this.finish(res);
  }

  /** Add headers set through `res` (CORS, security, cookies) to a Response a handler returned. */
  private withResponseHeaders(response: Response, res: BunResponse): Response {
    // Goes through toResponse() so session() and timeout() hooks run as for any other reply
    res.status(response.status);
    res.end();
    const extra = res.toResponse().headers;
    const headers = new Headers(response.headers);
    extra.forEach((value, name) => {
      if (name === "set-cookie") headers.append(name, value);
      else if (name !== "content-type" && name !== "etag" && !headers.has(name)) headers.set(name, value);
    });
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  /**
   * Run handlers in order. A handler is finished when it calls next(), when the response is
   * sent or its stream starts, or when it throws, whichever comes first. Until then the
   * request waits, as in Express: an answer from a callback must not be lost, and nothing
   * may pass callback-style middleware such as an auth check before it has decided.
   *
   * Synchronous handlers complete without creating a promise.
   */
  protected runPipeline(
    handlers: Handler[],
    req: BunRequest,
    res: BunResponse,
    start = 0
  ): PipelineResult | Promise<PipelineResult> {
    for (let i = start; i < handlers.length; i++) {
      if (res.isSent()) return "stopped";

      let called = false;
      let error: unknown;
      let wake: (() => void) | undefined;
      const next = (err?: unknown): void => {
        if (called) return;
        called = true;
        error = err;
        wake?.();
      };

      let result: unknown;
      try {
        result = handlers[i]!(req, res, next);
      } catch (err) {
        if (!res.headersSent) throw err;
        this.reportLate(err, req, res);
        return "stopped";
      }

      if (called || res.headersSent) {
        if (isPromise(result)) result.then(undefined, (err) => this.reportLate(err, req, res));
        if (!called) return "stopped";
      } else if (result instanceof Response) {
        return result;
      } else {
        return this.waitFor(result, req, res, (fn) => { wake = fn; }).then((returned) => {
          if (returned) return returned;
          if (!called) return "stopped";
          raise(error);
          return this.runPipeline(handlers, req, res, i + 1);
        });
      }
      raise(error);
    }
    return res.isSent() ? "stopped" : "done";
  }

  /** Wait for next(), the response, a returned Response or a rejection. */
  private waitFor(
    result: unknown,
    req: BunRequest,
    res: BunResponse,
    onNext: (wake: () => void) => void
  ): Promise<Response | undefined> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const stopWatching = this.watchForHang(req, res);
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        stopWatching?.();
        finish();
      };
      const wake = () => settle(() => resolve(undefined));
      onNext(wake);
      res._onSent(wake);
      if (isPromise(result)) {
        result.then(
          (value) => { if (value instanceof Response) settle(() => resolve(value)); },
          (err) => { if (settled) this.reportLate(err, req, res); else settle(() => reject(err)); }
        );
      }
    });
  }

  /** Outside production, say so when a handler neither responds nor calls next(). */
  private watchForHang(req: BunRequest, res: BunResponse): (() => void) | undefined {
    if ((req.app?.get("env") ?? process.env.NODE_ENV) === "production") return undefined;
    const signal = req.signal;
    const stop = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    };
    const timer = setTimeout(() => {
      stop();
      if (!res.headersSent) {
        logOf(req).warn(`${req.method} ${req.originalUrl.split("?")[0]} has not responded after ${HANGING_AFTER / 1000}s`);
      }
    }, HANGING_AFTER);
    timer.unref();
    signal.addEventListener("abort", stop);
    return stop;
  }

  /** An error after the response was sent has nowhere to go but the log. */
  private reportLate(err: unknown, req: BunRequest, res: BunResponse): void {
    logOf(req).error(`Error after the response to ${req.method} ${req.originalUrl.split("?")[0]} was sent: ${describe(err)}`);
    if (!res.isSent()) res._abort(err);
  }

  private async handleError(
    err: unknown,
    req: BunRequest,
    res: BunResponse,
    bubble?: ErrorBubble,
    routeHandlers: ErrorHandler[] = []
  ): Promise<Response> {
    for (const handler of [...routeHandlers, ...this.errorHandlers]) {
      try {
        const current = err;
        const step: Handler = (rq, rs, next) => handler(current, rq, rs, next);
        const result = await this.runPipeline([step], req, res);
        if (result === "stopped") return this.finish(res);
        if (result !== "done") return this.withResponseHeaders(result, res);
      } catch (next) {
        if (next !== ROUTE_SIGNAL && next !== ROUTER_SIGNAL) err = next;
      }
    }

    // No local handler handled it — bubble to parent if available
    if (bubble) return bubble(err);

    if (res.headersSent) {
      this.reportLate(err, req, res);
      return this.finish(res);
    }

    const env = req.app?.get("env") ?? process.env.NODE_ENV;
    const status = errorStatus(err) ?? (res.statusCode >= 400 ? res.statusCode : 500);
    if (status >= 500 && env !== "test") logOf(req).error(describe(err));

    if (isHttpError(err)) {
      new Headers(err.headers).forEach((value, name) => res.set(name, value));
      const type = res.get("content-type");
      const body = status >= 500 && env === "production" ? explicitBody(err) : err.body;
      if (body !== undefined) return this.answer(res, status, JSON.stringify(body));
      if (err.body === undefined) return this.answer(res, status, err.message, type ?? "text/plain; charset=utf-8");
    }
    return this.answer(res, status, JSON.stringify({ error: publicMessage(err, status) }));
  }
}

for (const method of ["get", "post", "put", "delete", "patch", "options", "head", "all"] as const) {
  const methods = method === "all" ? METHODS : [method.toUpperCase()];
  Router.prototype[method] = function (this: Router, path: RoutePath, ...handlers: HandlerArgument[]) {
    return this._addRoutes(methods, path, handlers);
  } as RouteMethod<Router>;
}

/** Headers that describe a body which is being replaced. */
const BODY_HEADERS = ["content-encoding", "content-language", "content-range", "content-length", "etag", "last-modified", "cache-control"];

interface MergedLayer extends Layer {
  /** Order of the last middleware merged into this one. */
  last: number;
}

/** next(value): "route" and "router" skip ahead, null and undefined continue, the rest is an error. */
function raise(value: unknown): void {
  if (!value) return;
  if (value === "route") throw ROUTE_SIGNAL;
  if (value === "router") throw ROUTER_SIGNAL;
  throw value;
}

const describe = (err: unknown) => (err instanceof Error ? err.stack ?? err.message : String(err));

function logOf(req: BunRequest): Pick<Console, "warn" | "error"> {
  return req.app?.getLogger() ?? console;
}

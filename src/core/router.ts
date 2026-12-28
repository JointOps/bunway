import { canonicalPath } from "../utils/path";
import type { Server as BunServer } from "bun";
import { BunRequest } from "./request";
import { BunResponse } from "./response";
import type {
  Handler,
  ErrorHandler,
  RouteDefinition,
  RouterOptions,
  WebSocketHandlers,
  WebSocketRouteDefinition,
} from "../types";
import { isHttpError } from "./errors";
import { FastMatcher, type MatchResult } from "./fast-matcher";
import { getPathname } from "../utils/url";
import { Route } from "./route";

interface SubRouter {
  prefix: string;
  router: Router;
  prefixRegex?: RegExp;
  prefixKeys?: string[];
  /** Number of parent middleware entries registered before this router was mounted. */
  stackIndex: number;
}

/** One `use()` registration. `match` is null for middleware that runs on every path. */
interface StackEntry {
  match: ((pathname: string) => { length: number; params: Record<string, string> } | null) | null;
  handlers: Handler[];
}

/** Middleware that must pass before a WebSocket upgrade, with the path each group sees. */
export interface WebSocketGuard {
  handlers: Handler[];
  pathname: string;
  params: Record<string, string>;
}

type ErrorBubble = (err: unknown, req: BunRequest, res: BunResponse) => Promise<Response>;

/**
 * "done": every handler called next(). "stopped": a handler ended the pipeline.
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

const ROUTE_SIGNAL = "__bunway_route_skip__";
const ROUTER_SIGNAL = "__bunway_router_skip__";

function make404Body(method: string, pathname: string): string {
  return JSON.stringify({ error: "Not Found", message: `Cannot ${method} ${pathname}` });
}
function make405Body(method: string, pathname: string, allow: string): string {
  return JSON.stringify({
    error: "Method Not Allowed",
    message: `${method} is not allowed for ${pathname}`,
    allowedMethods: allow,
  });
}
const JSON_HEADERS = { "Content-Type": "application/json" };
const JSON_ALLOW_HEADER = (allow: string): Record<string, string> => ({
  "Content-Type": "application/json",
  "Allow": allow,
});

export class Router {
  protected routes: RouteDefinition[] = [];
  protected middlewares: Handler[] = [];
  protected prefixMiddlewares: Array<{ prefix: string; handlers: Handler[] }> = [];
  protected errorHandlers: ErrorHandler[] = [];
  protected children: SubRouter[] = [];
  // Global and prefix middleware together, in registration order.
  protected stack: StackEntry[] = [];
  protected routerOptions: RouterOptions;
  protected paramHandlers: Map<string, ParamHandler[]> = new Map();
  protected wsRoutes: WebSocketRouteDefinition[] = [];
  private readonly _mergeParams: boolean;

  // Fast matcher for O(1) static routes and compiled regex for dynamic routes
  protected fastMatcher: FastMatcher = new FastMatcher();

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

  protected getRoutes(): RouteDefinition[] {
    return this.routes;
  }

  protected getMiddlewares(): Handler[] {
    return this.middlewares;
  }

  protected getErrorHandlers(): ErrorHandler[] {
    return this.errorHandlers;
  }

  protected getChildren(): SubRouter[] {
    return this.children;
  }

  param(name: string, handler: ParamHandler): this {
    const handlers = this.paramHandlers.get(name) || [];
    handlers.push(handler);
    this.paramHandlers.set(name, handlers);
    return this;
  }

  private collectRouteMatches(
    method: string,
    pathname: string
  ): Array<{ route: RouteDefinition; params: Record<string, string> }> {
    const methods = method === "HEAD" ? ["HEAD", "GET"] : [method];
    const pathnames = (pathname === "/" || this.routerOptions.strict)
      ? [pathname]
      : [pathname, pathname.endsWith("/") ? pathname.slice(0, -1) : pathname + "/"];
    const matches: Array<{ route: RouteDefinition; params: Record<string, string> }> = [];
    let matchedHead = false;

    for (const route of this.routes) {
      if (!methods.includes(route.method) && route.method !== "ALL") continue;
      if (method === "HEAD" && matchedHead && route.method === "GET") continue;

      let match: RegExpExecArray | null = null;
      for (const candidate of pathnames) {
        route.regex.lastIndex = 0;
        match = route.regex.exec(candidate);
        if (match) break;
      }
      if (!match) continue;

      if (method === "HEAD" && route.method === "HEAD") matchedHead = true;

      const params: Record<string, string> = {};
      route.keys.forEach((key, i) => {
        params[key] = match[i + 1] ?? "";
      });
      matches.push({ route, params });
    }

    return matches.filter(({ route }) => {
      if (method !== "HEAD") return true;
      return matchedHead ? route.method === "HEAD" || route.method === "ALL" : true;
    });
  }

  private async dispatchMatchingRoutes(
    req: BunRequest,
    res: BunResponse,
    method: string,
    pathname: string,
    mergeWith?: Record<string, string>,
    calledParams: Set<string> = new Set(),
    errorBubble?: (err: unknown, req: BunRequest, res: BunResponse) => Promise<Response>
  ): Promise<Response | null> {
    const matches = this.collectRouteMatches(method, pathname);

    for (const { route, params } of matches) {
      req.params = mergeWith ? { ...mergeWith, ...params } : params;
      req.route = { path: route.path, method };

      const paramMiddleware: Handler[] = [];
      for (const [name, value] of Object.entries(params)) {
        if (calledParams.has(name)) continue;
        const handlers = this.paramHandlers.get(name);
        if (handlers) {
          calledParams.add(name);
          for (const handler of handlers) {
            paramMiddleware.push((r, s, n) => handler(r, s, n, value, name));
          }
        }
      }

      try {
        const result = await this.runPipeline([...paramMiddleware, ...route.handlers], req, res);
        if (result instanceof Response) return this.withResponseHeaders(result, res);
      } catch (err) {
        if (err === ROUTE_SIGNAL) continue;
        if (err === ROUTER_SIGNAL) break;
        return await this.handleError(err, req, res, errorBubble);
      }

      if (res.isSent()) {
        if (res.isStreaming()) {
          return res.toStreamingResponse();
        }
        return res.toResponse();
      }

      return new Response(null, { status: 200 });
    }

    return null;
  }

  private async dispatchFromMatch(
    req: BunRequest,
    res: BunResponse,
    method: string,
    match: MatchResult,
    mergeWith?: Record<string, string>,
    calledParams?: Set<string>,
    errorBubble?: (err: unknown, req: BunRequest, res: BunResponse) => Promise<Response>
  ): Promise<Response | null> {
    req.params = mergeWith ? { ...mergeWith, ...match.params } : match.params;
    req.route = { path: match.path, method };

    // Build param middleware only if there are param handlers registered
    // and the match has params — avoids allocation in the common case
    let pipeline: Handler[];
    if (this.paramHandlers.size > 0 && match.keys.length > 0) {
      const paramMiddleware: Handler[] = [];
      for (const [name, value] of Object.entries(match.params)) {
        const handlers = this.paramHandlers.get(name);
        if (handlers) {
          calledParams?.add(name);
          for (const h of handlers) {
            paramMiddleware.push((r, s, n) => h(r, s, n, value, name));
          }
        }
      }
      pipeline = paramMiddleware.length > 0
        ? paramMiddleware.concat(match.handlers)
        : match.handlers; // zero-alloc hot path: reference, no copy
    } else {
      pipeline = match.handlers; // zero-alloc hot path
    }

    try {
      const result = await this.runPipeline(pipeline, req, res);
      if (result instanceof Response) return this.withResponseHeaders(result, res);
    } catch (err) {
      if (err === ROUTE_SIGNAL || err === ROUTER_SIGNAL) return null;
      return await this.handleError(err, req, res, errorBubble);
    }

    if (res.isSent()) {
      return res.isStreaming() ? res.toStreamingResponse() : res.toResponse();
    }

    return new Response(null, { status: 200 });
  }

  private matchChild(
    child: SubRouter,
    pathname: string
  ): { childPathname: string; parentParams: Record<string, string> } | null {
    if (child.prefixRegex && child.prefixKeys) {
      const match = child.prefixRegex.exec(pathname);
      if (!match) return null;
      const params: Record<string, string> = {};
      for (let i = 0; i < child.prefixKeys.length; i++) {
        const key = child.prefixKeys[i];
        if (key) params[key] = match[i + 1] ?? "";
      }
      const childPathname = pathname.slice(match[0].length) || "/";
      return { childPathname, parentParams: params };
    }
    // Match whole segments only: "/api" must not capture "/apikeys".
    const prefix = child.prefix.endsWith("/") ? child.prefix.slice(0, -1) : child.prefix;
    if (pathname === prefix || pathname.startsWith(prefix + "/")) {
      return { childPathname: pathname.slice(prefix.length) || "/", parentParams: {} };
    }
    return null;
  }

  private addStackEntry(path: string | null, handlers: Handler[]): void {
    if (path === null) {
      this.stack.push({ match: null, handlers });
      return;
    }

    // "/admin/*" and "*" cover the same requests as "/admin" and "/" do in use().
    const prefix = path.replace(/\/?\*\w*$/, "").replace(/\/$/, "");

    if (prefix.includes(":")) {
      const { regex, keys } = this.prefixToRegex(prefix);
      this.stack.push({
        handlers,
        match: (pathname) => {
          const m = regex.exec(pathname);
          if (!m) return null;
          const params: Record<string, string> = {};
          keys.forEach((key, i) => { params[key] = m[i + 1] ?? ""; });
          return { length: m[0].length, params };
        },
      });
      return;
    }

    this.stack.push({
      handlers,
      match: (pathname) =>
        pathname === prefix || pathname.startsWith(prefix + "/")
          ? { length: prefix.length, params: {} }
          : null,
    });
  }

  private prefixToRegex(prefix: string): { regex: RegExp; keys: string[] } {
    const keys: string[] = [];
    const pattern = prefix
      .replace(/[.+^${}|[\]\\]/g, "\\$&")
      .replace(/\/:(\w+)/g, (_, paramName) => {
        keys.push(paramName);
        return "/([^/]+)";
      })
      .replace(/\//g, "\\/");
    return { regex: new RegExp(`^${pattern}(?=/|$)`), keys };
  }

  private pathToRegex(path: string): { regex: RegExp; keys: string[] } {
    const keys: string[] = [];
    let wildcardIndex = 0;

    const pattern = path
      .replace(/\/(\*(\w*)|:(\w+)(\?)?)/g, (_, _full, wildcardName, paramName, optional) => {
        if (wildcardName !== undefined) {
          keys.push(wildcardName || String(wildcardIndex++));
          return "/(.*)";
        }
        keys.push(paramName);
        if (optional) {
          return "(?:/([^/]+))?";
        }
        return "/([^/]+)";
      })
      .replace(/\//g, "\\/");

    return { regex: new RegExp(`^${pattern}$`), keys };
  }

  private addRoute(method: string, path: string, handlers: Handler[]): void {
    const { regex, keys } = this.pathToRegex(path);
    this.routes.push({ method, path, regex, keys, handlers });

    // Also register with fast matcher for O(1) lookup
    this.fastMatcher.add(method, path, handlers);
  }

  private addRegexRoute(method: string, regex: RegExp, handlers: Handler[]): void {
    // Extract named capture groups if any
    const keys: string[] = [];
    const source = regex.source;
    const namedGroupRegex = /\(\?<(\w+)>/g;
    let match: RegExpExecArray | null;
    while ((match = namedGroupRegex.exec(source)) !== null) {
      keys.push(match[1]!);
    }

    const route: RouteDefinition = {
      method,
      path: regex.source,
      regex,
      keys,
      handlers,
    };

    this.routes.push(route);

    // Also add to fast matcher
    this.fastMatcher.addRegexRoute(method, regex, keys, handlers);
  }

  get(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("GET", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("GET", path, handlers);
    return this;
  }

  post(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("POST", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("POST", path, handlers);
    return this;
  }

  put(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("PUT", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("PUT", path, handlers);
    return this;
  }

  delete(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("DELETE", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("DELETE", path, handlers);
    return this;
  }

  patch(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("PATCH", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("PATCH", path, handlers);
    return this;
  }

  options(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("OPTIONS", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("OPTIONS", path, handlers);
    return this;
  }

  head(path: string | RegExp, ...handlers: Handler[]): this {
    if (path instanceof RegExp) {
      this.addRegexRoute("HEAD", path, handlers);
      return this;
    }
    if (path === "*") path = "/*";
    this.addRoute("HEAD", path, handlers);
    return this;
  }

  all(path: string | RegExp, ...handlers: Handler[]): this {
    // Normalize bare '*' to '/*' for catch-all (Express compat)
    if (path === "*") path = "/*";
    if (path instanceof RegExp) {
      const methods = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"];
      for (const method of methods) {
        this.addRegexRoute(method, path, handlers);
      }
      return this;
    }
    const methods = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"];
    for (const method of methods) {
      this.addRoute(method, path, handlers);
    }
    return this;
  }

  route(path: string): Route {
    return new Route(path, this);
  }

  use(handler: Handler): this;
  use(paths: string[], router: Router): this;
  use(paths: string[], ...handlers: Handler[]): this;
  use(path: string, router: Router): this;
  use(path: string, ...handlers: Handler[]): this;
  use(pathOrHandler: string | string[] | Handler, routerOrHandler?: Router | Handler, ...rest: Handler[]): this {
    // Array of paths — register for each path
    if (Array.isArray(pathOrHandler)) {
      for (const path of pathOrHandler) {
        if (routerOrHandler instanceof Router) {
          this.use(path, routerOrHandler);
        } else if (routerOrHandler !== undefined) {
          this.use(path, routerOrHandler as Handler, ...rest);
        }
      }
      return this;
    }

    if (typeof pathOrHandler === "function") {
      if (pathOrHandler.length === 4) {
        this.errorHandlers.push(pathOrHandler as unknown as ErrorHandler);
      } else {
        this.middlewares.push(pathOrHandler);
        this.addStackEntry(null, [pathOrHandler]);
      }
      return this;
    }

    if (routerOrHandler instanceof Router) {
      // Set mountpath and parent for sub-apps (Express compat: app.mountpath, app.path())
      if ("mountpath" in routerOrHandler && "_parent" in routerOrHandler) {
        (routerOrHandler as Record<string, unknown>).mountpath = pathOrHandler;
        (routerOrHandler as Record<string, unknown>)._parent = this;
      }
      if (pathOrHandler.includes(":")) {
        const { regex, keys } = this.prefixToRegex(pathOrHandler);
        this.children.push({ prefix: pathOrHandler, router: routerOrHandler, prefixRegex: regex, prefixKeys: keys, stackIndex: this.stack.length });
      } else {
        this.children.push({ prefix: pathOrHandler, router: routerOrHandler, stackIndex: this.stack.length });
      }
      return this;
    }

    if (typeof routerOrHandler === "function") {
      const handlers = [routerOrHandler, ...rest];
      this.prefixMiddlewares.push({ prefix: pathOrHandler, handlers });
      this.addStackEntry(pathOrHandler, handlers);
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

    if (prefix.includes(":")) {
      const { regex, keys } = this.prefixToRegex(prefix);
      this.children.push({ prefix, router: subRouter, prefixRegex: regex, prefixKeys: keys, stackIndex: this.stack.length });
    } else {
      this.children.push({ prefix, router: subRouter, stackIndex: this.stack.length });
    }
    return this;
  }

  ws(path: string, handlers: WebSocketHandlers): this;
  ws(path: string, ...args: [...Handler[], WebSocketHandlers]): this;
  ws(path: string, ...args: (Handler | WebSocketHandlers)[]): this {
    const { regex, keys } = this.pathToRegex(path);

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
  ): { route: WebSocketRouteDefinition; params: Record<string, string>; guards: WebSocketGuard[] } | null {
    for (const route of this.wsRoutes) {
      const match = route.regex.exec(pathname);
      if (match) {
        const params: Record<string, string> = {};
        route.keys.forEach((key, i) => {
          params[key] = match[i + 1] ?? "";
        });
        return { route, params, guards: this.collectGuards(pathname, this.stack.length) };
      }
    }

    // Check child routers
    for (const child of this.children) {
      const delegated = this.matchChild(child, pathname);
      if (!delegated) continue;
      const childMatch = child.router.matchWebSocketRoute(delegated.childPathname);
      if (childMatch) {
        return {
          route: childMatch.route,
          params: { ...delegated.parentParams, ...childMatch.params },
          guards: [...this.collectGuards(pathname, child.stackIndex), ...childMatch.guards],
        };
      }
    }

    return null;
  }

  private collectGuards(pathname: string, end: number): WebSocketGuard[] {
    const guards: WebSocketGuard[] = [];
    for (const entry of this.stack.slice(0, end)) {
      if (!entry.match) {
        guards.push({ handlers: entry.handlers, pathname, params: {} });
        continue;
      }
      const m = entry.match(pathname);
      if (m) guards.push({ handlers: entry.handlers, pathname: pathname.slice(m.length) || "/", params: m.params });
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
    for (const { prefix: childPrefix, router } of this.children) {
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
    for (const { prefix: childPrefix, router } of this.children) {
      result.push(...router.getRegisteredRoutes(prefix + childPrefix));
    }

    return result;
  }

  async handle(original: Request, server?: BunServer<unknown>): Promise<Response> {
    // Fast pathname extraction - avoids full URL parsing
    const pathname = getPathname(original.url);
    const method = original.method;

    const hasMiddleware = this.stack.length > 0 || this.errorHandlers.length > 0;
    const hasChild = this.children.some((child) => this.matchChild(child, pathname) !== null);

    // FAST PATH: no middleware and no route, so answer without creating req/res
    if (!hasMiddleware && !hasChild && !this.fastMatcher.match(method, pathname)) {
      return this.notFound(method, pathname);
    }

    const req = new BunRequest(original, pathname);
    const res = new BunResponse();
    res.setReq(req);

    if (server?.requestIP) {
      const socketAddr = server.requestIP(original);
      req.setSocketIp(socketAddr?.address ?? null);
    }

    return this.handleInternal(req, res, pathname);
  }

  /**
   * Run this router for a request. Mounted routers receive the same req/res as their
   * parent, so whatever parent middleware set (user, body, headers, session) carries over.
   */
  protected async handleInternal(
    req: BunRequest,
    res: BunResponse,
    pathname: string,
    parentParams?: Record<string, string>,
    baseUrl?: string,
    errorBubble?: ErrorBubble
  ): Promise<Response> {
    // Inject app context directly (avoids middleware overhead)
    if (this._appContext) {
      this._appContext.setApp(req, res);
    }

    (req as any)._pathname = pathname;
    if (baseUrl !== undefined) req.setBaseUrl(baseUrl);

    const mergeWith = this._mergeParams && parentParams ? parentParams : undefined;
    req.params = mergeWith ? { ...mergeWith } : {};

    for (const child of this.children) {
      const delegated = this.matchChild(child, pathname);
      if (!delegated) continue;

      // Middleware registered before the mount guards everything below it
      const early = await this.runStack(req, res, pathname, child.stackIndex, errorBubble);
      if (early) return early;

      // Bubble: child's own handlers first, then this router's handlers, then parent's bubble
      const childBubble: ErrorBubble | undefined = this.errorHandlers.length > 0
        ? (e, rq, rs) => this.handleError(e, rq, rs, errorBubble)
        : errorBubble;
      return child.router.handleInternal(
        req,
        res,
        delegated.childPathname,
        mergeWith ? { ...mergeWith, ...delegated.parentParams } : delegated.parentParams,
        (baseUrl ?? "") + child.prefix,
        childBubble
      );
    }

    const early = await this.runStack(req, res, pathname, this.stack.length, errorBubble);
    if (early) return early;

    // Read method after middleware — e.g. methodOverride may have changed it
    const method = req.method;

    // Fast route matching - O(1) for static routes, single regex for dynamic
    const matchResult = this.fastMatcher.match(method, pathname);
    if (!matchResult) return this.notFound(method, pathname);

    const paramsSeen = new Set<string>();
    try {
      const routed = await this.dispatchFromMatch(req, res, method, matchResult, mergeWith, paramsSeen, errorBubble);
      if (routed) return routed;

      const fallback = await this.dispatchMatchingRoutes(req, res, method, pathname, mergeWith, paramsSeen, errorBubble);
      if (fallback) return fallback;
    } catch (err) {
      return await this.handleError(err, req, res, errorBubble);
    }

    return new Response(make404Body(method, pathname), { status: 404, headers: JSON_HEADERS });
  }

  /** 405 when the path exists under another method, 404 otherwise. */
  private notFound(method: string, pathname: string): Response {
    const matchingMethods = this.fastMatcher.getMatchingMethods(pathname);
    if (matchingMethods.length > 0) {
      const allowedMethods = matchingMethods.join(", ");
      return new Response(make405Body(method, pathname, allowedMethods), {
        status: 405,
        headers: JSON_ALLOW_HEADER(allowedMethods),
      });
    }
    return new Response(make404Body(method, pathname), { status: 404, headers: JSON_HEADERS });
  }

  /**
   * Run the first `end` middleware entries in registration order.
   * Returns a Response if one of them ended the request, or null to continue.
   */
  private async runStack(
    req: BunRequest,
    res: BunResponse,
    pathname: string,
    end: number,
    errorBubble?: ErrorBubble
  ): Promise<Response | null> {
    for (let i = 0; i < end; ) {
      const entry = this.stack[i]!;
      const savedParams = req.params;
      let handlers = entry.handlers;
      i++;

      if (entry.match) {
        // "/%61dmin" or "//admin" must not slip past a guard on "/admin", because
        // serveStatic() resolves them to the same file
        let matched = pathname;
        let m = entry.match(matched);
        if (!m) {
          matched = canonicalPath(pathname);
          m = matched === pathname ? null : entry.match(matched);
        }
        if (!m) continue;
        (req as any)._pathname = matched.slice(m.length) || "/";
        req.params = { ...savedParams, ...m.params };
      } else if (i < end && !this.stack[i]!.match) {
        // Run neighbouring global middleware as one pipeline
        handlers = [...handlers];
        while (i < end && !this.stack[i]!.match) handlers.push(...this.stack[i++]!.handlers);
      }

      try {
        const result = await this.runPipeline(handlers, req, res, true);
        if (result instanceof Response) return this.withResponseHeaders(result, res);
      } catch (err) {
        return await this.handleError(err, req, res, errorBubble);
      } finally {
        if (entry.match) {
          (req as any)._pathname = pathname;
          req.params = savedParams;
        }
      }

      if (res.isSent()) {
        return res.isStreaming() ? res.toStreamingResponse() : res.toResponse();
      }
    }
    return null;
  }

  /** Add headers set through `res` (CORS, security, cookies) to a Response a handler returned. */
  private withResponseHeaders(response: Response, res: BunResponse): Response {
    // Goes through toResponse() so session() and timeout() hooks run as for any other reply
    const extra = res.toResponse().headers;
    const headers = new Headers(response.headers);
    extra.forEach((value, name) => {
      if (name === "set-cookie") headers.append(name, value);
      else if (name !== "content-type" && name !== "etag" && !headers.has(name)) headers.set(name, value);
    });
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  /**
   * Run handlers in order. A handler that has neither called next() nor responded is
   * waited for: treating it as finished would let the request past callback-style
   * middleware, such as an auth check, before it has decided. The last handler is only
   * waited for when `waitForLast` is set, i.e. when something else runs after it.
   */
  protected async runPipeline(
    pipeline: Handler[],
    req: BunRequest,
    res: BunResponse,
    waitForLast = false
  ): Promise<PipelineResult> {
    const len = pipeline.length;

    for (let idx = 0; idx < len; idx++) {
      if (res.isSent()) return "stopped";

      let nextCalled = false;
      let nextErr: unknown = undefined;
      let wake: (() => void) | undefined;

      const done = (error?: unknown): void => {
        if (nextCalled) return;
        nextCalled = true;
        nextErr = error;
        wake?.();
      };

      let result: unknown = pipeline[idx]!(req, res, done);

      if (!nextCalled && typeof (result as Promise<unknown> | undefined)?.then === "function") {
        result = await result;
      }

      if (!nextCalled && !res.isSent()) {
        if (result instanceof Response) return result;
        const last = !waitForLast && idx === len - 1;
        await new Promise<void>((resolve) => {
          wake = resolve;
          res._onSent(resolve);
          // A final handler that never responds gets an empty 200, after one turn of
          // the event loop so callbacks that are already due can still respond.
          if (last) setImmediate(resolve);
        });
      }

      if (!nextCalled) return "stopped";
      if (nextErr !== undefined) {
        if (nextErr === "route") throw ROUTE_SIGNAL;
        if (nextErr === "router") throw ROUTER_SIGNAL;
        throw nextErr;
      }
    }

    return res.isSent() ? "stopped" : "done";
  }

  private async handleError(
    err: unknown,
    req: BunRequest,
    res: BunResponse,
    errorBubble?: (err: unknown, req: BunRequest, res: BunResponse) => Promise<Response>
  ): Promise<Response> {
    for (const handler of this.errorHandlers) {
      try {
        const result = handler(err, req, res, () => {}) as unknown;
        if (result instanceof Promise) await result;
        if (res.isSent()) {
          return res.toResponse();
        }
      } catch {
        continue;
      }
    }

    // No local handler handled it — bubble to parent if available
    if (errorBubble) {
      return errorBubble(err, req, res);
    }

    if (isHttpError(err)) {
      const headers = new Headers(err.headers);
      if (err.body !== undefined) {
        headers.set("Content-Type", "application/json");
        return new Response(JSON.stringify(err.body), { status: err.status, headers });
      }
      return new Response(err.message, { status: err.status, headers });
    }

    const errStatus =
      typeof (err as any)?.status === "number" ? (err as any).status :
      typeof (err as any)?.statusCode === "number" ? (err as any).statusCode : 500;

    const expose = (err as any)?.expose === true || errStatus < 500;
    const message = expose && err instanceof Error ? err.message : "Internal Server Error";

    return new Response(JSON.stringify({ error: message }), {
      status: errStatus,
      headers: { "Content-Type": "application/json" },
    });
  }
}

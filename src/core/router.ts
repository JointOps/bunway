import { canonicalPath } from "../utils/path";
import type { Server as BunServer } from "bun";
import { METHODS, ServerResponse, type IncomingMessage } from "node:http";
import { adoptSocket, handleNodeRequest, type NodeExchange } from "./node-server";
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
import { errorPage, errorPageText } from "./error-page";
import { errorStatus, explicitBody, isHttpError, publicMessage } from "./errors";
import { FastMatcher, type MatchResult } from "./fast-matcher";
import { getPathname } from "../utils/url";
import { compilePath, compilePrefix, decodeParams, readParams, regexKeys, type Params, type PrefixMatch } from "./path-pattern";
import { Route } from "./route";
import type { ParamsOf } from "./route-params";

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

/** One entry of `router.stack`, as in Express. */
export interface RouterLayer {
  /** The function's name, "router" or "mounted_app", or "handle" for a route. */
  readonly name: string;
  readonly handle: Function;
  /** Where it is mounted; undefined for middleware that runs on every path. */
  readonly path: string | RegExp | undefined;
  readonly route?: {
    readonly path: RoutePath;
    /** Such as `{ get: true }`, or `{ _all: true }`. */
    readonly methods: Readonly<Record<string, boolean>>;
    readonly stack: ReadonlyArray<{ readonly name: string; readonly method: string | undefined; readonly handle: Function }>;
  };
}

/** What express-ws passes to the functions of `app.ws()`: a socket of the "ws" package. */
export type SocketHandler = (socket: any, req: BunRequest<any, any, any>, next: (err?: unknown) => void) => unknown;

/** Middleware that must pass before a WebSocket upgrade, with the path each group sees. */
export interface WebSocketGuard {
  handlers: Handler[];
  pathname: string;
  params: Params;
}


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

type Middleware = HandlerArgument<Record<string, string>, any, QueryValues> | Middleware[];

const ROUTE_SIGNAL = Symbol("skip route");
const ROUTER_SIGNAL = Symbol("skip router");
/** Methods that app.all() stands for in lists of routes and in Allow. It answers every other one, too. */
const COMMON_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"];
const ALL = ["ALL"];
const HANGING_AFTER = 5000;

const isPath = (value: unknown): value is string | RegExp => typeof value === "string" || value instanceof RegExp;
const isPromise = (value: unknown): value is Promise<unknown> => typeof (value as Promise<unknown> | undefined)?.then === "function";
const nameOf = (handler: Function) => handler.name || "<anonymous>";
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

/** Objects of a class that extends this can be called, as in Express: `router(req, res, next)`. */
class Callable {
  constructor() {
    const self = function (this: unknown, ...args: unknown[]) { return (self as unknown as { _call(...args: unknown[]): unknown })._call(...args); };
    // A length of 3 marks middleware, 4 would be an error handler
    Object.defineProperty(self, "length", { value: 3, configurable: true });
    return Object.setPrototypeOf(self, new.target.prototype);
  }
}
Object.setPrototypeOf(Callable.prototype, Function.prototype);

/** Routers and apps are functions: middleware, and the listener of a Node server. */
export interface RouterClass<Inherited> {
  (req: BunRequest<any, any, any>, res: BunResponse, next?: (err?: unknown) => void): void;
  (req: IncomingMessage, res: ServerResponse): void;
}

/** `Inherited`: parameters a parent router may add. Any name, unless this is the app itself. */
export class RouterClass<Inherited = Record<string, string>> extends Callable {
  protected routes: RouteDefinition[] = [];
  protected errorHandlers: ErrorHandler[] = [];
  private errorHandlerOrder: number[] = []; // where each of them was registered
  protected layers: Layer[] = [];
  private runs: MergedLayer[] | null = null;
  private readonly listed: RouterLayer[] = [];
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
    super();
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

  /** Everything registered here, in order. To look at only: changing the list would change nothing. */
  get stack(): readonly RouterLayer[] {
    return Object.freeze([...this.listed]);
  }

  get params(): Record<string, ParamHandler[]> {
    return Object.fromEntries(this.paramHandlers);
  }

  get mergeParams(): boolean {
    return this._mergeParams;
  }

  get caseSensitive(): boolean {
    return this.routerOptions.caseSensitive === true;
  }

  get strict(): boolean {
    return this.routerOptions.strict === true;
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
    const listed = methods === ALL ? COMMON_METHODS : methods;
    const names = methods === ALL ? ["_all"] : methods.map((method) => method.toLowerCase());
    this.listed.push({
      name: "handle",
      handle: (req: BunRequest, res: BunResponse, next: (err?: unknown) => void) => handlers.length > 0 ? handlers[0]!(req, res, next) : next(),
      path: undefined,
      route: {
        path,
        methods: Object.fromEntries(names.map((name) => [name, true])),
        stack: names.flatMap((name) => (args as unknown[]).flat(Infinity).map((handle) => ({
          name: nameOf(handle as Function), method: name === "_all" ? undefined : name, handle: handle as Function,
        }))),
      },
    });
    for (const one of (Array.isArray(path) ? path : [path])) {
      const order = this.order++;
      if (one instanceof RegExp) {
        const keys = regexKeys(one);
        for (const method of listed) this.routes.push({ method, path: one.source, regex: one, keys, handlers });
        for (const method of methods) {
          this.fastMatcher.addRegexRoute(method, one, keys, handlers, order, errorHandlers);
        }
        continue;
      }
      const full = one === "*" ? "/*" : one;
      const { source, keys } = compilePath(full);
      const regex = new RegExp(`^${source}$`, this.routerOptions.caseSensitive ? "" : "i");
      for (const method of listed) this.routes.push({ method, path: full, regex, keys, handlers });
      for (const method of methods) {
        this.fastMatcher.add(method, full, handlers, order, errorHandlers);
      }
    }
    return this;
  }

  // Assigned to the prototype below the class
  declare get: RouteMethod<this, Inherited>;
  declare post: RouteMethod<this, Inherited>;
  declare put: RouteMethod<this, Inherited>;
  declare delete: RouteMethod<this, Inherited>;
  declare patch: RouteMethod<this, Inherited>;
  declare options: RouteMethod<this, Inherited>;
  declare head: RouteMethod<this, Inherited>;
  declare all: RouteMethod<this, Inherited>;
  declare acl: RouteMethod<this, Inherited>;
  declare checkout: RouteMethod<this, Inherited>;
  declare connect: RouteMethod<this, Inherited>;
  declare copy: RouteMethod<this, Inherited>;
  declare link: RouteMethod<this, Inherited>;
  declare lock: RouteMethod<this, Inherited>;
  declare "m-search": RouteMethod<this, Inherited>;
  declare merge: RouteMethod<this, Inherited>;
  declare mkactivity: RouteMethod<this, Inherited>;
  declare mkcalendar: RouteMethod<this, Inherited>;
  declare mkcol: RouteMethod<this, Inherited>;
  declare move: RouteMethod<this, Inherited>;
  declare notify: RouteMethod<this, Inherited>;
  declare propfind: RouteMethod<this, Inherited>;
  declare proppatch: RouteMethod<this, Inherited>;
  declare purge: RouteMethod<this, Inherited>;
  declare query: RouteMethod<this, Inherited>;
  declare rebind: RouteMethod<this, Inherited>;
  declare report: RouteMethod<this, Inherited>;
  declare search: RouteMethod<this, Inherited>;
  declare source: RouteMethod<this, Inherited>;
  declare subscribe: RouteMethod<this, Inherited>;
  declare trace: RouteMethod<this, Inherited>;
  declare unbind: RouteMethod<this, Inherited>;
  declare unlink: RouteMethod<this, Inherited>;
  declare unlock: RouteMethod<this, Inherited>;
  declare unsubscribe: RouteMethod<this, Inherited>;
  /** A route for BIND requests, or Function.prototype.bind() when the first argument is no path. */
  declare bind: any;

  route<const P extends RoutePath>(path: P): Route<ParamsOf<P, Inherited>> {
    return new Route(path, this);
  }

  use(...handlers: Middleware[]): this;
  use(...handlers: ErrorHandler[]): this;
  use(path: RoutePath, ...handlers: Middleware[]): this;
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
        if (item instanceof RouterClass) {
          flush();
          this.mount(path ?? "/", item);
          this.listed.push({ name: "mountpath" in item ? "mounted_app" : "router", handle: item, path: path ?? undefined });
          continue;
        }
        const { handlers, errorHandlers } = sortHandlers("use()", [item as Handler]);
        this.listed.push({ name: nameOf(item), handle: item, path: path ?? undefined });
        group.push(...handlers);
        for (const handler of errorHandlers) this.addErrorHandler(path, handler);
      }
      flush();
    }
    return this;
  }

  private addErrorHandler(path: string | RegExp | null, handler: ErrorHandler): void {
    this.errorHandlerOrder.push(this.order++);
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
      (router as unknown as { _mounted(parent: RouterClass<any>): void })._mounted(this);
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
    const router = new RouterClass({ ...this.routerOptions, mergeParams: true });
    if (typeof callbackOrOptions === "function") {
      callbackOrOptions(router);
    } else if (callbackOrOptions && callback) {
      if (callbackOrOptions.middleware?.length) router.use(callbackOrOptions.middleware);
      callback(router);
    }
    this.addLayer(prefix, [], router);
    this.listed.push({ name: "router", handle: router, path: prefix });
    return this;
  }

  ws(path: string, handlers: WebSocketHandlers): this;
  ws(path: string, ...args: [...Handler[], WebSocketHandlers]): this;
  /** With functions alone: a route for the express-ws package, which passes sockets of "ws". */
  ws(path: string, ...handlers: SocketHandler[]): this;
  ws(path: string, ...args: (Handler | WebSocketHandlers | SocketHandler)[]): this {
    if (typeof args[args.length - 1] === "function") {
      const steps = (args as SocketHandler[]).map((handler): Handler => (req, _res, next) => {
        const { ws } = req as { ws?: unknown };
        if (!ws) return next();
        (req as { wsHandled?: boolean }).wsHandled = true;
        return handler(ws, req, next) as ReturnType<Handler>;
      });
      return this._addRoutes(["GET"], `${path.replace(/\/$/, "")}/.websocket`, steps);
    }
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

  /** Internal: `router(req, res, next)`, or `app(req, res)` as the listener of a Node server. */
  _call(req: BunRequest | IncomingMessage, res: BunResponse | ServerResponse, next?: (err?: unknown) => void): Promise<unknown> {
    if (!(req instanceof BunRequest) || !(res instanceof BunResponse)) {
      return this.handle(req as IncomingMessage, res as ServerResponse, next);
    }
    const { app, params } = req;
    const work = this.dispatch(req, res, params as Params, true).then((response) => {
      if (response) return response;
      if (app) {
        req.setApp(app);
        res.setApp(app as Parameters<BunResponse["setApp"]>[0]);
      }
      req.params = params;
      return next ? next() : this.unmatched(req, res);
    });
    return next ? work.catch(next) : work;
  }

  /** Called before anything else runs for a request. */
  protected begin(_res: BunResponse): void {}

  handle(request: Request, server?: BunServer<unknown>): Promise<Response>;
  /** Answer a request of node:http. `done` runs instead of a 404 when nothing here answers. */
  handle(message: IncomingMessage, out: ServerResponse, done?: () => void): Promise<void>;
  handle(request: Request | IncomingMessage, server?: BunServer<unknown> | ServerResponse, done?: () => void): Promise<Response | void> {
    if (!("rawHeaders" in request)) return this.respond(request, server as BunServer<unknown> | undefined) as Promise<Response>;
    return handleNodeRequest((...args) => this.respond(...args), request, server as ServerResponse, done);
  }

  private async respond(original: Request, server?: BunServer<unknown>, node?: NodeExchange): Promise<Response | null> {
    const req = new BunRequest(original, getPathname(original.url));
    const res = new BunResponse();
    res.setReq(req);
    if (node) {
      res._out = node.out;
      if (node.message.ws) adoptSocket(req, node.message);
    }
    this.begin(res);
    if (server?.requestIP) req.setSocketIp(req.setServer(server)?.address ?? null);

    try {
      const response = await this.dispatch(req, res);
      if (response) return response;
      if (node?.done && !res.headersSent) {
        node.done();
        return null;
      }
      return await this.unmatched(req, res);
    } catch (err) {
      // The response itself could not be built. Without this, Bun would show its own error
      // page, which includes source code when NODE_ENV is not "production".
      logOf(req).error(describe(err));
      return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
  }

  /**
   * Run everything registered on this router that matches, in registration order.
   * Returns null when all of it called next(), so the parent router can carry on.
   *
   * With `nested`, an error nobody here handles is thrown for the parent router to handle.
   *
   * Mounted routers receive the same req/res as their parent, so whatever parent
   * middleware set (user, body, headers, session) carries over.
   */
  protected async dispatch(
    req: BunRequest,
    res: BunResponse,
    parentParams?: Params,
    nested = false
  ): Promise<Response | null> {
    this._appContext?.setApp(req, res);
    const inherited = this._mergeParams && parentParams ? parentParams : undefined;
    // A new request already owns an empty params object. Mounted routers
    // still need to isolate their parameters from those of their parent.
    if (nested) req.params = inherited ? { ...inherited } : {};

    const layers: MergedLayer[] = (this.runs ??= this.mergeLayers());
    let position = 0;
    let done = -1; // order of the last thing that ran
    let method = req.method;
    let pathname = req.pathname;
    let route: MatchResult | null | undefined; // undefined: not looked up yet
    let seenParams: SeenParams | undefined;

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
            result = await this.runLayer(layer, found, req, res, inherited);
            if (layer.router && result instanceof Response) return result;
          }
        } else if (route) {
          done = route.order;
          errorHandlers = route.errorHandlers;
          const params = route.keys.length ? decodeParams(route.params) : route.params;
          req.params = inherited ? { ...inherited, ...params } : params;
          req.route = { path: route.path, method };

          let handlers = route.handlers;
          if (this.paramHandlers.size > 0 && route.keys.length > 0) {
            handlers = [...this.paramSteps(params, (seenParams ??= new Map())), ...handlers];
          }
          const pending = this.runPipeline(handlers, req, res, 0, true);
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
        if (err !== ROUTE_SIGNAL) {
          const outcome = await this.handleError(err, req, res, done, nested, errorHandlers);
          if (outcome instanceof Response) return outcome;
          done = outcome;
          while (layers[position] && layers[position]!.last <= done) position++;
        }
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
    inherited: Params | undefined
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
        result = (await layer.router.dispatch(req, res, inherited ? { ...inherited, ...params } : params, true)) ?? "done";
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

  /**
   * param() callbacks for a route. Each runs once per value, even when several routes match.
   * Later routes get the same outcome: the value it left behind, or being skipped.
   */
  private paramSteps(params: Params, seen: SeenParams): Handler[] {
    const steps: Handler[] = [];
    for (const [name, raw] of Object.entries(params)) {
      const value = raw as string;
      const handlers = this.paramHandlers.get(name);
      if (!handlers) continue;
      const earlier = seen.get(name);
      if (earlier?.value === String(value)) {
        steps.push((req, _res, next) => {
          if (!earlier.passed) return next("route");
          (req.params as Record<string, unknown>)[name] = earlier.result;
          next();
        });
        continue;
      }
      const outcome: ParamOutcome = { value: String(value), passed: false, result: undefined };
      steps.push((_req, _res, next) => { seen.set(name, outcome); next(); });
      for (const handler of handlers) steps.push((req, res, next) => handler(req, res, next, value, name));
      steps.push((req, _res, next) => {
        outcome.passed = true;
        outcome.result = req.params[name];
        next();
      });
    }
    return steps;
  }

  protected finish(res: BunResponse): Response | Promise<Response> {
    return (res._built ??= res.isStreaming() ? res.toStreamingResponse() : res.toResponse());
  }

  /** Nothing answered: OPTIONS gets the allowed methods, a known path 405, anything else 404. */
  private unmatched(req: BunRequest, res: BunResponse): Response | Promise<Response> {
    if (res.headersSent) return this.finish(res);
    const { method, pathname } = req;
    const allowed = this.allowedMethods(pathname);

    const express = req.app?.get("express mode") === true;

    if (allowed.size > 0 && !allowed.has(method) && !(express && method !== "OPTIONS")) {
      const allow = [...allowed].sort().join(", ");
      res.set("Allow", allow);
      if (method === "OPTIONS") return this.answer(res, 200, allow, "text/plain; charset=utf-8");
      return this.answer(res, 405, JSON.stringify({
        error: "Method Not Allowed",
        message: `${method} is not allowed for ${pathname}`,
        allowedMethods: allow,
      }));
    }
    if (express) return this.answerPage(res, 404, `Cannot ${method} ${req.originalUrl.split("?")[0]}`);
    return this.answer(res, 404, JSON.stringify({ error: "Not Found", message: `Cannot ${method} ${pathname}` }));
  }

  private allowedMethods(pathname: string, allowed = new Set<string>()): Set<string> {
    for (const method of this.fastMatcher.getMatchingMethods(pathname)) {
      if (method === "ALL") {
        for (const one of COMMON_METHODS) allowed.add(one);
        continue;
      }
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

  /** Express mode: errors are HTML pages. */
  private answerPage(res: BunResponse, status: number, message: string): Response | Promise<Response> {
    res.set({ "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff" });
    return this.answer(res, status, errorPage(message), "text/html; charset=utf-8");
  }

  /** Add headers set through `res` (CORS, security, cookies) to a Response a handler returned. */
  private withResponseHeaders(response: Response, res: BunResponse): Response {
    if (response.bodyUsed || response.body?.locked) {
      throw new TypeError("This Response has been sent before. To send one several times, return response.clone()");
    }
    // Goes through toResponse() so session() and timeout() hooks run as for any other reply
    res.status(response.status);
    res.end();
    const extra = res.toResponse().headers;
    const headers = new Headers(response.headers);
    extra.forEach((value, name) => {
      if (name === "set-cookie") headers.append(name, value);
      else if (name !== "content-type" && name !== "etag" && !headers.has(name)) headers.set(name, value);
    });
    return (res._built = new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
  }

  /**
   * Run handlers in order. A handler is finished when it calls next(), when the response is
   * sent or its stream starts, or when it throws, whichever comes first. Until then the
   * request waits, as in Express: an answer from a callback must not be lost, and nothing
   * may pass callback-style middleware such as an auth check before it has decided.
   *
   * next("route") skips the rest of a route (`isRoute`). In middleware it is a plain next(),
   * as in Express, so it cannot skip the middleware that follows.
   *
   * Synchronous handlers complete without creating a promise.
   */
  protected runPipeline(
    handlers: Handler[],
    req: BunRequest,
    res: BunResponse,
    start = 0,
    isRoute = false
  ): PipelineResult | Promise<PipelineResult> {
    for (let i = start; i < handlers.length; i++) {
      if (res.isSent()) return "stopped";

      let called = false;
      let error: unknown;
      let wake: (() => void) | undefined;
      const next = (err?: unknown): void => {
        if (called) {
          // connect-timeout and the like: next() first, and an error when it takes too long
          if (err && err !== "route" && err !== "router") res._fail(err);
          return;
        }
        called = true;
        error = err;
        wake?.();
      };

      let result: unknown;
      try {
        result = handlers[i]!(req, res, next);
      } catch (err) {
        if (!res.headersSent) throw err;
        this.reportLate(err, req, res, !called);
        return "stopped";
      }

      // Synchronous next() with no return value needs neither a thenable
      // check nor an error continuation. Keep each next closure independent
      // so a delayed second call cannot advance a later handler.
      if (called && result === undefined && !error) continue;

      if (called || res.headersSent) {
        if (isPromise(result)) result.then(undefined, (err) => this.reportLate(err, req, res, !called));
        if (!called) return "stopped";
      } else if (result instanceof Response) {
        return result;
      } else {
        return this.waitFor(result, req, res, (fn) => { wake = fn; }, () => !called).then((returned) => {
          if (returned) return returned;
          if (!called) return "stopped";
          raise(error, isRoute);
          return this.runPipeline(handlers, req, res, i + 1, isRoute);
        });
      }
      raise(error, isRoute);
    }
    return res.isSent() ? "stopped" : "done";
  }

  /** Wait for next(), the response, a returned Response or a rejection. */
  private waitFor(
    result: unknown,
    req: BunRequest,
    res: BunResponse,
    onNext: (wake: () => void) => void,
    ownsResponse: () => boolean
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
      res._onSent((err) => (err === undefined ? wake() : settle(() => reject(err))));
      if (isPromise(result)) {
        result.then(
          (value) => { if (value instanceof Response) settle(() => resolve(value)); },
          (err) => { if (settled) this.reportLate(err, req, res, ownsResponse()); else settle(() => reject(err)); }
        );
      }
    });
  }

  /** Outside production, say so when a handler neither responds nor calls next(). */
  private watchForHang(req: BunRequest, res: BunResponse): (() => void) | undefined {
    if ((req.app?.get("env") ?? process.env.NODE_ENV) === "production" || "ws" in req) return undefined;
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

  /**
   * An error that comes too late to answer with goes to the log. If the handler that failed
   * was the one writing the response, its stream is broken off. If it had called next(),
   * the response belongs to a later handler and is left alone.
   */
  private reportLate(err: unknown, req: BunRequest, res: BunResponse, ownsResponse: boolean): void {
    const when = res.headersSent ? "the response was sent" : "next() was called";
    logOf(req).error(`Error after ${when} for ${req.method} ${req.originalUrl.split("?")[0]}: ${describe(err)}`);
    if (ownsResponse && res.isStreaming() && !res.isSent()) res._abort(err);
  }

  /**
   * Answer an error. Returns the position to go on from instead when an error handler calls
   * next() without an error. Only a handler registered after the failing one can do that:
   * going on from an earlier one would skip whatever stands between, such as an auth check.
   */
  private async handleError(
    err: unknown,
    req: BunRequest,
    res: BunResponse,
    failedAt: number,
    nested: boolean,
    routeHandlers: ErrorHandler[] = []
  ): Promise<Response | number> {
    const handlers = [
      ...routeHandlers.map((handler) => ({ handler, order: -1 })),
      ...this.errorHandlers.map((handler, i) => ({ handler, order: this.errorHandlerOrder[i]! })),
    ];
    for (const { handler, order } of handlers) {
      try {
        const current = err;
        const step: Handler = (rq, rs, next) => handler(current, rq, rs, next);
        const result = await this.runPipeline([step], req, res);
        if (result === "stopped") return await this.finish(res);
        if (result !== "done") return this.withResponseHeaders(result, res);
        if (order > failedAt) return order;
      } catch (next) {
        if (next !== ROUTER_SIGNAL) err = next;
      }
    }

    if (nested) throw err;

    if (res.headersSent) {
      this.reportLate(err, req, res, true);
      return this.finish(res);
    }

    const env = req.app?.get("env") ?? process.env.NODE_ENV;
    const status = errorStatus(err) ?? (res.statusCode >= 400 ? res.statusCode : 500);
    if (status >= 500 && env !== "test") logOf(req).error(describe(err));

    if (req.app?.get("express mode") === true) {
      const { headers } = (err ?? {}) as { headers?: Record<string, string> };
      if (headers && typeof headers === "object") new Headers(headers).forEach((value, name) => res.set(name, value));
      return this.answerPage(res, status, errorPageText(err, status, env));
    }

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

for (const name of [...METHODS, "ALL"]) {
  const methods = name === "ALL" ? ALL : [name];
  (RouterClass.prototype as unknown as Record<string, unknown>)[name.toLowerCase()] = function (this: Router, path: RoutePath, ...handlers: HandlerArgument[]) {
    if (name === "BIND" && !isPath(path) && !Array.isArray(path)) return Function.prototype.bind.call(this as unknown as Function, path, ...handlers);
    return this._addRoutes(methods, path, handlers);
  };
}

/** `new Router()` and, as in Express, `Router()`. */
export interface RouterConstructor {
  new <Inherited = Record<string, string>>(options?: RouterOptions): RouterClass<Inherited>;
  <Inherited = Record<string, string>>(options?: RouterOptions): RouterClass<Inherited>;
  prototype: RouterClass;
}

export type Router<Inherited = Record<string, string>> = RouterClass<Inherited>;
export const Router: RouterConstructor = function (options?: RouterOptions) {
  if (!new.target) return new Router(options);
  return Reflect.construct(RouterClass, [options], new.target);
} as unknown as RouterConstructor;
Router.prototype = RouterClass.prototype;

/** Headers that describe a body which is being replaced. */
const BODY_HEADERS = ["content-encoding", "content-language", "content-range", "content-length", "etag", "last-modified", "cache-control", "content-disposition"];

interface MergedLayer extends Layer {
  /** Order of the last middleware merged into this one. */
  last: number;
}

interface ParamOutcome {
  value: string;
  /** False until every callback has called next(). */
  passed: boolean;
  result: unknown;
}

type SeenParams = Map<string, ParamOutcome>;

/** next(value): "route" and "router" skip ahead, null and undefined continue, the rest is an error. */
function raise(value: unknown, isRoute: boolean): void {
  if (!value) return;
  if (value === "route") {
    if (isRoute) throw ROUTE_SIGNAL;
    return;
  }
  if (value === "router") throw ROUTER_SIGNAL;
  throw value;
}

const describe = (err: unknown) => (err instanceof Error ? err.stack ?? err.message : String(err));

function logOf(req: BunRequest): Pick<Console, "warn" | "error"> {
  return req.app?.getLogger() ?? console;
}

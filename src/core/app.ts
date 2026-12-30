import type { Server as BunServer } from "bun";
import { EventEmitter } from "node:events";
import { RouterClass } from "./router";
import { renderView, type EngineFn } from "./view";
import { BunRequest } from "./request";
import { BunResponse } from "./response";
import type { OwnParamsOnly } from "./route-params";
import type { Handler, HandlerArgument, RouteMethod, RoutePath, ListenOptions, RouterOptions, WebSocketData, BunWebSocket, BunWayLogger } from "../types";
import { BUNWAY_DEFAULT_PORT } from "../types";
import { generateBodyETag } from "../utils/crypto";
import { parseFlat, parseNested } from "../utils/qs";
import { trustsHop, type TrustProxyValue } from "../utils/trust-proxy";

export interface BunWayOptions extends RouterOptions {
  settings?: Record<string, unknown>;
}

export type { TrustProxyValue };

type MountListener = (parent: BunWayApp) => void;

export interface AppSettings {
  "view engine"?: string;
  "views"?: string;
  "trust proxy"?: TrustProxyValue;
  "json spaces"?: number;
  "case sensitive routing"?: boolean;
  "strict routing"?: boolean;
  "etag"?: boolean | "weak" | "strong" | ((body: string | Buffer, encoding?: string) => string);
  /** Name the framework in a header. Only in express mode. */
  "x-powered-by"?: boolean;
  /** Behave like Express where bunWay deliberately does not: error pages, 404 for a wrong method, a 100 KB body limit. */
  "express mode"?: boolean;
  "env"?: string;
  "logger"?: BunWayLogger;
  [key: string]: unknown;
}

type NodeServerEvents = "close" | "error" | "listening" | (string & {});

/** Bun's server, with the methods of a Node http.Server that programs use. */
export type BunWayServer = Omit<ReturnType<typeof Bun.serve>, "address"> & {
  address: (() => { address: string; family: string; port: number } | null) & { address: string; family: string; port: number };
  close(callback?: () => void): BunWayServer;
  closeAllConnections(): void;
  readonly listening: boolean;
  on(event: NodeServerEvents, listener: (...args: any[]) => void): BunWayServer;
  once(event: NodeServerEvents, listener: (...args: any[]) => void): BunWayServer;
  off(event: NodeServerEvents, listener: (...args: any[]) => void): BunWayServer;
  emit(event: NodeServerEvents, ...args: unknown[]): boolean;
};

// Default console-based logger
const defaultLogger: BunWayLogger = {
  info: (msg, meta) => console.log(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
  warn: (msg, meta) => console.warn(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
  error: (msg, meta) => console.error(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
  debug: (msg, meta) => console.debug(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
};

const DEFAULT_SETTINGS: AppSettings = {
  "views": "./views",
  "trust proxy": false,
  "json spaces": 0,
  "case sensitive routing": false,
  "strict routing": false,
  "etag": "weak",
  "x-powered-by": true,
  "env": process.env.NODE_ENV || "development",
  "jsonp callback name": "callback",
  "subdomain offset": 2,
  "query parser": "simple",
};

/** Settings that Express also offers in compiled form, as "etag fn" and so on. */
const COMPILED: Record<string, (value: any) => unknown> = {
  etag(value) {
    if (typeof value === "function") return value;
    if (value === false) return undefined;
    if (value !== true && value !== "weak" && value !== "strong") throw new TypeError(`unknown value for etag: ${value}`);
    return (body: string | Buffer) => generateBodyETag(String(body), value === "strong");
  },
  "query parser"(value) {
    if (typeof value === "function") return value;
    if (value === false) return undefined;
    if (value !== true && value !== "simple" && value !== "extended") throw new TypeError(`unknown value for query parser: ${value}`);
    return value === "extended" ? parseNested : parseFlat;
  },
  "trust proxy": (value: TrustProxyValue) => (ip: string, hop: number) => trustsHop(value, ip, hop),
};

/** Whether any app adds members to its requests or responses. Until then they need no own prototype. */
let customPrototypes = false;

for (const [name, compile] of Object.entries(COMPILED)) DEFAULT_SETTINGS[`${name} fn`] = compile(DEFAULT_SETTINGS[name]);

/** process.env.PORT is a string */
function toPort(value: number | string): number {
  const port = typeof value === "string" && !/^\d+$/.test(value.trim()) ? NaN : Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`listen() needs a port from 0 to 65535, got ${JSON.stringify(value)}`);
  }
  return port;
}

export class BunWayApp extends RouterClass<OwnParamsOnly> {
  private settings: AppSettings = { ...DEFAULT_SETTINGS };
  public locals: Record<string, any> = {};
  private engines: Map<string, EngineFn> = new Map();
  private _server: ReturnType<typeof Bun.serve> | null = null;
  private readonly sockets = new Set<BunWebSocket>();
  private _mountpath: string = "/";
  private _parent?: BunWayApp;
  private trustProxySet = false;
  private events: EventEmitter | null = null;
  private requestPrototype: BunRequest | null = null;
  private responsePrototype: BunResponse | null = null;

  constructor(options?: BunWayOptions) {
    super(options);
    if (options?.settings) {
      for (const [name, value] of Object.entries(options.settings)) this.set(name, value);
    }

    // Set up direct app context injection (avoids middleware overhead)
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.setAppContext({
      setApp: (req, res) => {
        req.setApp(self);
        req.setRes(res);
        res.setApp(self);
        res.setReq(req);
        if (customPrototypes) {
          Object.setPrototypeOf(req, self.prototypeOf("requestPrototype") ?? BunRequest.prototype);
          Object.setPrototypeOf(res, self.prototypeOf("responsePrototype") ?? BunResponse.prototype);
        }
      },
    });
  }

  /**
   * The path pattern(s) on which a sub-app was mounted.
   * Express compat: app.mountpath
   */
  get mountpath(): string {
    return this._mountpath;
  }

  set mountpath(value: string) {
    this._mountpath = value;
  }

  /**
   * Returns the canonical path of the app, based on mountpath.
   * Express compat: app.path()
   */
  path(): string {
    const parent = this._parent;
    if (!parent) return this._mountpath;
    const parentPath = parent.path();
    if (parentPath.endsWith("/")) return parentPath + this._mountpath.slice(1);
    return parentPath + this._mountpath;
  }

  /** Members added here exist on every request of this app and of the apps mounted on it. */
  get request(): BunRequest & Record<string, any> {
    customPrototypes = true;
    return (this.requestPrototype ??= Object.create(this._parent?.request ?? BunRequest.prototype));
  }

  /** The same for responses. */
  get response(): BunResponse & Record<string, any> {
    customPrototypes = true;
    return (this.responsePrototype ??= Object.create(this._parent?.response ?? BunResponse.prototype));
  }

  private prototypeOf(name: "requestPrototype" | "responsePrototype"): object | null {
    return this[name] ?? this._parent?.prototypeOf(name) ?? null;
  }

  /** As in Express, the app itself. */
  get router(): this {
    return this;
  }

  /** `app.on("mount", (parent) => {})` runs when another app uses this one. */
  on(event: "mount", listener: MountListener): this;
  on(event: string, listener: (...args: any[]) => void): this;
  on(event: string, listener: (...args: any[]) => void): this {
    (this.events ??= new EventEmitter()).on(event, listener);
    return this;
  }

  once(event: string, listener: (...args: any[]) => void): this {
    (this.events ??= new EventEmitter()).once(event, listener);
    return this;
  }

  off(event: string, listener: (...args: any[]) => void): this {
    this.events?.off(event, listener);
    return this;
  }

  addListener(event: string, listener: (...args: any[]) => void): this {
    return this.on(event, listener);
  }

  removeListener(event: string, listener: (...args: any[]) => void): this {
    return this.off(event, listener);
  }

  removeAllListeners(event?: string): this {
    this.events?.removeAllListeners(event);
    return this;
  }

  prependListener(event: string, listener: (...args: any[]) => void): this {
    (this.events ??= new EventEmitter()).prependListener(event, listener);
    return this;
  }

  prependOnceListener(event: string, listener: (...args: any[]) => void): this {
    (this.events ??= new EventEmitter()).prependOnceListener(event, listener);
    return this;
  }

  listeners(event: string): Function[] {
    return this.events?.listeners(event) ?? [];
  }

  rawListeners(event: string): Function[] {
    return this.events?.rawListeners(event) ?? [];
  }

  eventNames(): Array<string | symbol> {
    return this.events?.eventNames() ?? [];
  }

  setMaxListeners(count: number): this {
    (this.events ??= new EventEmitter()).setMaxListeners(count);
    return this;
  }

  getMaxListeners(): number {
    return this.events?.getMaxListeners() ?? EventEmitter.defaultMaxListeners;
  }

  listenerCount(event: string): number {
    return this.events?.listenerCount(event) ?? 0;
  }

  emit(event: string, ...args: unknown[]): boolean {
    return this.events?.emit(event, ...args) ?? false;
  }

  /** Internal: another app uses this one. What was not set here comes from there. */
  _mounted(parent: RouterClass<any>): void {
    if (parent instanceof BunWayApp) {
      if (!this.trustProxySet) {
        delete this.settings["trust proxy"];
        delete this.settings["trust proxy fn"];
      }
      Object.setPrototypeOf(this.settings, parent.settings);
      if (this.requestPrototype) Object.setPrototypeOf(this.requestPrototype, parent.request);
      if (this.responsePrototype) Object.setPrototypeOf(this.responsePrototype, parent.response);
    }
    this.emit("mount", parent);
  }

  protected override begin(res: BunResponse): void {
    if (this.settings["express mode"] === true && this.settings["x-powered-by"]) res.setHeader("X-Powered-By", "bunWay");
  }

  set(setting: string, value: unknown): this {
    if (Object.hasOwn(COMPILED, setting)) this.settings[`${setting} fn`] = COMPILED[setting]!(value);
    if (setting === "trust proxy") this.trustProxySet = true;
    this.settings[setting] = value;
    if (setting === "strict routing") this.setPathOptions({ strict: value === true });
    if (setting === "case sensitive routing") this.setPathOptions({ caseSensitive: value === true });
    return this;
  }

  /** `app.get(name)` reads a setting, `app.get(path, ...handlers)` adds a route. */
  declare get: ((setting: string) => any) & RouteMethod<this, OwnParamsOnly>;

  enable(setting: string): this {
    return this.set(setting, true);
  }

  disable(setting: string): this {
    return this.set(setting, false);
  }

  enabled(setting: string): boolean {
    return !!this.settings[setting];
  }

  disabled(setting: string): boolean {
    return !this.settings[setting];
  }

  engine(ext: string, fn: EngineFn): this {
    const extension = ext.startsWith(".") ? ext.slice(1) : ext;
    this.engines.set(extension, fn);
    return this;
  }

  getEngine(ext: string): EngineFn | undefined {
    const extension = ext.startsWith(".") ? ext.slice(1) : ext;
    return this.engines.get(extension) ?? this._parent?.getEngine?.(extension);
  }

  /** Render a view without sending it. */
  render(view: string, options?: Record<string, unknown>): Promise<string>;
  render(view: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void): void;
  render(view: string, callback: (err: Error | null, html?: string) => void): void;
  render(view: string, options?: any, callback?: (err: Error | null, html?: string) => void): Promise<string> | void {
    if (typeof options === "function") [options, callback] = [undefined, options];
    const work = renderView(this, view, options);
    if (!callback) return work;
    work.then((html) => callback(null, html), callback);
  }

  getSettings(): Readonly<AppSettings> {
    return this.settings;
  }

  getLogger(): BunWayLogger {
    return (this.settings.logger as BunWayLogger) || defaultLogger;
  }

  get server(): ReturnType<typeof Bun.serve> | null {
    return this._server;
  }

  /**
   * Stop accepting connections, close WebSockets with code 1001 and wait for running requests.
   * A response that never ends, such as an open event stream, keeps it waiting:
   * `server.stop(true)` on what `listen()` returned ends everything at once.
   */
  async close(callback?: () => void): Promise<void> {
    if (!this._server) {
      if (callback) callback();
      return;
    }
    const server = this._server;
    this._server = null;
    // stop() would wait for open sockets for as long as their clients stay
    const stopped = server.stop();
    for (const socket of this.sockets) socket.close(1001, "Server closing");
    await stopped;
    if (callback) callback();
  }

  listen(port?: number | string, callback?: () => void): BunWayServer;
  listen(port: number | string, hostname: string, callback?: () => void): BunWayServer;
  listen(options?: ListenOptions, callback?: () => void): BunWayServer;
  listen(callback: () => void): BunWayServer;
  listen(...args: Array<number | string | ListenOptions | (() => void) | undefined>): BunWayServer {
    const callback = args.find((arg): arg is () => void => typeof arg === "function");
    const [first, second] = args;
    const options: ListenOptions =
      typeof first === "object" ? { ...first } : typeof first === "function" ? {} : { port: first };
    if (typeof second === "string") options.hostname = second;

    const { port: givenPort, ...serveOptions } = options;
    const port = givenPort === undefined ? BUNWAY_DEFAULT_PORT : toPort(givenPort);

    const express = this.get("express mode") === true;
    let server: BunServer<WebSocketData>;
    try {
      server = this.start(port, serveOptions);
    } catch (error) {
      if (!express) throw error;
      return this.failedServer(error, callback);
    }
    this._server = server;
    return this.withNodeMethods(server, callback, express);
  }

  private start(port: number, options: Omit<ListenOptions, "port">): BunServer<WebSocketData> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return Bun.serve<WebSocketData>({
      ...options,
      port,
      fetch: (req: Request, server: BunServer<WebSocketData>) => {
        if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
          return self.handleWebSocketUpgrade(req, server);
        }
        return self.handle(req, server);
      },
      websocket: {
        open(ws) {
          self.sockets.add(ws);
          ws.data.handlers.open?.(ws);
        },
        message(ws, message) {
          ws.data.handlers.message?.(ws, message);
        },
        close(ws, code, reason) {
          self.sockets.delete(ws);
          ws.data.handlers.close?.(ws, code, reason);
        },
        drain(ws) {
          ws.data.handlers.drain?.(ws);
        },
      },
    } as Parameters<typeof Bun.serve<WebSocketData>>[0]);
  }

  /** Express mode: a port in use is an "error" event, as with a server of Node. */
  private failedServer(error: unknown, callback?: (error?: unknown) => void): BunWayServer {
    const events = new EventEmitter();
    if (callback) events.once("error", callback);
    process.nextTick(() => events.emit("error", error));
    return Object.assign(events, {
      address: () => null,
      listening: false,
      close: (done?: () => void) => void done?.(),
      closeAllConnections() {},
      stop: async () => {},
    }) as unknown as BunWayServer;
  }

  /** What programs written for Node call on the server they got from listen(). */
  private withNodeMethods(server: BunServer<WebSocketData>, callback: (() => void) | undefined, later: boolean): BunWayServer {
    const { address } = server as unknown as { address: { address: string; family: string; port: number } | null };
    const events = new EventEmitter();
    const own = {
      address: Object.assign(() => address && { address: address.address, family: address.family, port: address.port }, address),
      close: (done?: () => void) => {
        void (this._server === server ? this.close() : server.stop()).then(() => {
          done?.();
          events.emit("close");
        });
        return server;
      },
      closeAllConnections: () => void server.stop(true),
      listening: true,
    };
    for (const [name, value] of Object.entries(own)) Object.defineProperty(server, name, { value, configurable: true });
    for (const name of ["on", "once", "off", "addListener", "removeListener", "removeAllListeners"] as const) {
      const method = (...args: [string, () => void]) => { events[name](...args); return server; };
      Object.defineProperty(server, name, { value: method, configurable: true });
    }
    Object.defineProperty(server, "emit", { value: events.emit.bind(events), configurable: true });

    if (callback && later) events.once("listening", callback);
    process.nextTick(() => events.emit("listening"));
    if (!later) callback?.();
    return server as unknown as BunWayServer;
  }

  private async handleWebSocketUpgrade(req: Request, server: BunServer<WebSocketData>): Promise<Response | undefined> {
    const pathname = new URL(req.url).pathname;
    let matched: ReturnType<typeof this.matchWebSocketRoute>;
    try {
      matched = this.matchWebSocketRoute(pathname);
    } catch {
      return new Response("Bad Request", { status: 400 }); // malformed escape in a parameter
    }

    if (!matched) {
      return new Response("WebSocket route not found", { status: 404 });
    }

    const { route, params, guards } = matched;
    const bunReq = new BunRequest(req);
    bunReq.params = params;
    bunReq.setApp(this);

    // Set socket IP for rate limiting and logging
    if (server.requestIP) {
      const socketAddr = server.requestIP(req);
      bunReq.setSocketIp(socketAddr?.address ?? null);
    }

    // Run pre-upgrade middlewares
    const res = new BunResponse();
    res.setApp(this);

    res.setReq(bunReq);
    bunReq.setRes(res);

    try {
      for (const guard of [...guards, { handlers: route.middlewares, pathname, params: {} }]) {
        bunReq.pathname = guard.pathname;
        bunReq.params = { ...params, ...guard.params };
        // A route's own middleware may skip the route, which must not end in an upgrade
        const rejected = await this.runUpgradePipeline(guard.handlers, bunReq, res, guard.handlers === route.middlewares);
        if (rejected) return rejected;
      }
    } catch {
      // Middleware rejected the upgrade
      return new Response("Upgrade rejected", { status: 403 });
    }
    bunReq.pathname = pathname;
    bunReq.params = params;

    // Perform the upgrade
    const upgraded = server.upgrade(req, {
      data: {
        routePath: route.path,
        params: bunReq.params,
        handlers: route.handlers,
        req: bunReq,
      },
    });

    if (!upgraded) {
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    return undefined; // Signals successful upgrade to Bun
  }

  /** Returns the guard's answer, complete or streamed, or null when all of them called next(). */
  private async runUpgradePipeline(
    pipeline: Handler[],
    req: BunRequest,
    res: BunResponse,
    isRoute = false
  ): Promise<Response | null> {
    const result = await this.runPipeline(pipeline, req, res, 0, isRoute);
    if (result === "done") return null;
    return result instanceof Response ? result : await this.finish(res);
  }
}

const addRoute = RouterClass.prototype.get;
BunWayApp.prototype.get = function (this: BunWayApp, path: RoutePath, ...handlers: HandlerArgument[]) {
  if (handlers.length === 0 && typeof path === "string") return this.getSettings()[path];
  return addRoute.call(this, path, ...handlers);
} as BunWayApp["get"];

export function bunway(options?: BunWayOptions): BunWayApp {
  return new BunWayApp(options);
}

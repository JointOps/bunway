import type { Server as BunServer } from "bun";
import { Router } from "./router";
import { BunRequest } from "./request";
import { BunResponse } from "./response";
import type { OwnParamsOnly } from "./route-params";
import type { Handler, HandlerArgument, RouteMethod, RoutePath, ListenOptions, RouterOptions, WebSocketData, BunWebSocket, BunWayLogger } from "../types";
import { BUNWAY_DEFAULT_PORT } from "../types";

export interface BunWayOptions extends RouterOptions {
  settings?: Record<string, unknown>;
}

export type TrustProxyValue = boolean | number | string | string[] | ((ip: string, i: number) => boolean);

export interface AppSettings {
  "view engine"?: string;
  "views"?: string;
  "trust proxy"?: TrustProxyValue;
  "json spaces"?: number;
  "case sensitive routing"?: boolean;
  "strict routing"?: boolean;
  "etag"?: boolean | "weak" | "strong" | ((body: string | Buffer, encoding?: string) => string);
  "x-powered-by"?: boolean;
  "env"?: string;
  "logger"?: BunWayLogger;
  [key: string]: unknown;
}

// Default console-based logger
const defaultLogger: BunWayLogger = {
  info: (msg, meta) => console.log(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
  warn: (msg, meta) => console.warn(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
  error: (msg, meta) => console.error(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
  debug: (msg, meta) => console.debug(meta ? `${msg} ${JSON.stringify(meta)}` : msg),
};

const DEFAULT_SETTINGS: AppSettings = {
  "view engine": undefined,
  "views": "./views",
  "trust proxy": false,
  "json spaces": 0,
  "case sensitive routing": false,
  "strict routing": false,
  "etag": "weak",
  "x-powered-by": true,
  "env": process.env.NODE_ENV || "development",
  "jsonp callback name": "callback",
};

/** process.env.PORT is a string */
function toPort(value: number | string): number {
  const port = typeof value === "string" && !/^\d+$/.test(value.trim()) ? NaN : Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`listen() needs a port from 0 to 65535, got ${JSON.stringify(value)}`);
  }
  return port;
}

export class BunWayApp extends Router<OwnParamsOnly> {
  private settings: AppSettings = { ...DEFAULT_SETTINGS };
  public locals: Record<string, any> = {};
  private engines: Map<string, (path: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void) => void> = new Map();
  private _server: ReturnType<typeof Bun.serve> | null = null;
  private readonly sockets = new Set<BunWebSocket>();
  private _mountpath: string = "/";
  private _parent?: BunWayApp;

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

  set(setting: string, value: unknown): this {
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

  engine(ext: string, fn: (path: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void) => void): this {
    const extension = ext.startsWith(".") ? ext.slice(1) : ext;
    this.engines.set(extension, fn);
    return this;
  }

  getEngine(ext: string): ((path: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void) => void) | undefined {
    const extension = ext.startsWith(".") ? ext.slice(1) : ext;
    return this.engines.get(extension);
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

  listen(port?: number | string, callback?: () => void): ReturnType<typeof Bun.serve>;
  listen(port: number | string, hostname: string, callback?: () => void): ReturnType<typeof Bun.serve>;
  listen(options?: ListenOptions, callback?: () => void): ReturnType<typeof Bun.serve>;
  listen(callback: () => void): ReturnType<typeof Bun.serve>;
  listen(...args: Array<number | string | ListenOptions | (() => void) | undefined>): ReturnType<typeof Bun.serve> {
    const callback = args.find((arg): arg is () => void => typeof arg === "function");
    const [first, second] = args;
    const options: ListenOptions =
      typeof first === "object" ? { ...first } : typeof first === "function" ? {} : { port: first };
    if (typeof second === "string") options.hostname = second;

    const { port: givenPort, ...serveOptions } = options;
    const port = givenPort === undefined ? BUNWAY_DEFAULT_PORT : toPort(givenPort);

    const self = this;

    const server = Bun.serve<WebSocketData>({
      ...serveOptions,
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

    this._server = server;

    if (callback) callback();

    return server;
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

const addRoute = Router.prototype.get;
BunWayApp.prototype.get = function (this: BunWayApp, path: RoutePath, ...handlers: HandlerArgument[]) {
  if (handlers.length === 0 && typeof path === "string") return this.getSettings()[path];
  return addRoute.call(this, path, ...handlers);
} as BunWayApp["get"];

export function bunway(options?: BunWayOptions): BunWayApp {
  return new BunWayApp(options);
}

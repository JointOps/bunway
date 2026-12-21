import type { Server as BunServer } from "bun";
import { Router } from "./router";
import { BunRequest } from "./request";
import { BunResponse } from "./response";
import type { Handler, ListenOptions, RouterOptions, WebSocketData, BunWayLogger } from "../types";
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

export class BunWayApp extends Router {
  private settings: AppSettings = { ...DEFAULT_SETTINGS };
  public locals: Record<string, unknown> = {};
  private engines: Map<string, (path: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void) => void> = new Map();
  private _server: ReturnType<typeof Bun.serve> | null = null;
  private _mountpath: string = "/";
  private _parent?: BunWayApp;

  constructor(options?: BunWayOptions) {
    super(options);
    if (options?.settings) {
      Object.assign(this.settings, options.settings);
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
        res.setAcceptHeader(req.get("accept"));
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
    return this;
  }

  protected override routingFlags(): { strict: boolean; sensitive: boolean } {
    return {
      strict: this.settings["strict routing"] === true || this.routerOptions.strict === true,
      sensitive: this.settings["case sensitive routing"] === true || this.routerOptions.caseSensitive === true,
    };
  }

  override get(setting: string): unknown;
  override get(path: string | RegExp, ...handlers: Handler[]): this;
  override get(pathOrSetting: string | RegExp, ...handlers: Handler[]): this | unknown {
    if (handlers.length === 0 && typeof pathOrSetting === "string") {
      return this.settings[pathOrSetting];
    }
    return super.get(pathOrSetting as string | RegExp, ...handlers);
  }

  enable(setting: string): this {
    this.settings[setting] = true;
    return this;
  }

  disable(setting: string): this {
    this.settings[setting] = false;
    return this;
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

  async close(callback?: () => void): Promise<void> {
    if (!this._server) {
      if (callback) callback();
      return;
    }
    this._server.stop();
    this._server = null;
    if (callback) callback();
  }

  listen(port?: number, callback?: () => void): ReturnType<typeof Bun.serve>;
  listen(options?: ListenOptions, callback?: () => void): ReturnType<typeof Bun.serve>;
  listen(
    portOrOptions?: number | ListenOptions,
    callback?: () => void
  ): ReturnType<typeof Bun.serve> {
    const options =
      typeof portOrOptions === "number"
        ? { port: portOrOptions }
        : portOrOptions ?? {};

    const port = options.port ?? BUNWAY_DEFAULT_PORT;
    const hostname = options.hostname;

    const self = this;

    const server = Bun.serve<WebSocketData>({
      port,
      hostname,
      fetch: async (req: Request, server: BunServer<WebSocketData>) => {
        if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
          return self.handleWebSocketUpgrade(req, server);
        }
        return self.handle(req, server);
      },
      websocket: {
        open(ws) {
          ws.data.handlers.open?.(ws);
        },
        message(ws, message) {
          ws.data.handlers.message?.(ws, message);
        },
        close(ws, code, reason) {
          ws.data.handlers.close?.(ws, code, reason);
        },
        drain(ws) {
          ws.data.handlers.drain?.(ws);
        },
      },
      ...(options.tls ? { tls: options.tls } : {}),
    } as Parameters<typeof Bun.serve<WebSocketData>>[0]);

    this._server = server;

    if (callback) callback();

    return server;
  }

  private async handleWebSocketUpgrade(req: Request, server: BunServer<WebSocketData>): Promise<Response | undefined> {
    const pathname = new URL(req.url).pathname;
    const matched = this.matchWebSocketRoute(pathname);

    if (!matched) {
      return new Response("WebSocket route not found", { status: 404 });
    }

    const { route, params } = matched;
    const bunReq = new BunRequest(req);
    bunReq.params = params;
    bunReq.setApp(this);

    // Set socket IP for rate limiting and logging
    if (server.requestIP) {
      const socketAddr = server.requestIP(req);
      bunReq.setSocketIp(socketAddr?.address ?? null);
    }

    // Run pre-upgrade middlewares (global app middleware, then the route's own).
    // They go through the normal dispatcher, so asynchronous next(err) or a
    // response sent later (e.g. an auth check) correctly blocks the upgrade.
    const res = new BunResponse();
    res.setApp(this);
    res.setReq(bunReq);
    bunReq.setRes(res);

    const gate = new Router();
    for (const handler of [...this.getMiddlewares(), ...route.middlewares]) gate.use(handler);

    const outcome = await new Promise<{ error: unknown } | "responded">((resolve) => {
      let settled = false;
      const settle = (value: { error: unknown } | "responded") => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      res._onFinish(() => settle("responded"));
      gate.dispatch(
        bunReq,
        res,
        {
          allowed: null,
          finished: () => settled,
          respondWith: () => settle("responded"),
        },
        params,
        (error) => settle({ error })
      );
    });

    if (outcome === "responded") {
      // Middleware answered instead of letting the upgrade through.
      try {
        return res.toResponse();
      } catch {
        return new Response("Upgrade rejected", { status: 403 });
      }
    }

    if (outcome.error !== undefined) {
      return new Response("Upgrade rejected", { status: 403 });
    }

    // Perform the upgrade
    const upgraded = server.upgrade(req, {
      data: {
        routePath: route.path,
        params,
        handlers: route.handlers,
        req: bunReq,
      },
    });

    if (!upgraded) {
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    return undefined; // Signals successful upgrade to Bun
  }
}

export function bunway(options?: BunWayOptions): BunWayApp {
  return new BunWayApp(options);
}

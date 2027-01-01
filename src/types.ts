import type { ServerWebSocket } from "bun";
import type { ParamsOf } from "./core/route-params";
import type { BunRequest } from "./core/request";
import type { BunResponse } from "./core/response";

export type NextFunction = (err?: unknown) => void;

/** A route or middleware function. The type arguments describe `req.params`, `req.body` and `req.query`. */
export type Handler<P = Record<string, string>, B = any, Q = QueryValues> = (
  req: BunRequest<P, B, Q>,
  res: BunResponse,
  next: NextFunction
) => void;

/** What `req.query` holds: the parameters, plus the URLSearchParams methods. */
export type QueryValues = URLSearchParams & Record<string, any>;

/** A handler, or a list of them nested to any depth. */
export type HandlerArgument<P = any, B = any, Q = any> = Handler<P, B, Q> | HandlerArgument<P, B, Q>[];

declare const VALIDATED: unique symbol;

/** What a validating middleware guarantees about the request. */
export interface Validated {
  params?: unknown;
  query?: unknown;
  body?: unknown;
}

/** Middleware from validate(): handlers after it on the same route see the validated types. */
export type ValidatingHandler<V extends Validated = Validated> = Handler<any, any, any> & { readonly [VALIDATED]: V };

type Get<V, Key extends string, Fallback> = V extends { readonly [K in Key]: infer Type } ? Type : Fallback;

/** `app.get()`, `router.post()` and so on. The path gives `req.params` its type. */
export interface RouteMethod<Self, Inherited = Record<string, string>> {
  <const P extends RoutePath, V extends Validated>(
    path: P,
    validator: ValidatingHandler<V>,
    ...handlers: HandlerArgument<Get<V, "params", ParamsOf<P, Inherited>>, Get<V, "body", any>, Get<V, "query", QueryValues>>[]
  ): Self;
  <const P extends RoutePath>(path: P, ...handlers: HandlerArgument<ParamsOf<P, Inherited>, any, QueryValues>[]): Self;
  (path: RoutePath, ...handlers: HandlerArgument[]): Self;
}

/** The same for `app.route(path).get()`, where the path is already given. */
export interface RouteHandlers<P, Self> {
  (...handlers: HandlerArgument<P, any, QueryValues>[]): Self;
  (...handlers: HandlerArgument[]): Self;
}

export type RoutePath = string | RegExp | Array<string | RegExp>;

export type ErrorHandler = (
  err: unknown,
  req: BunRequest,
  res: BunResponse,
  next: NextFunction
) => void;

export interface RouteDefinition {
  method: string;
  path: string;
  regex: RegExp;
  keys: string[];
  handlers: Handler[];
}

export interface RouterOptions {
  caseSensitive?: boolean;
  strict?: boolean;
  mergeParams?: boolean;
}

export interface TlsOptions {
  key: string | Buffer;
  cert: string | Buffer;
  ca?: string | Buffer | (string | Buffer)[];
  passphrase?: string;
}

export interface ListenOptions {
  /** Seconds before an idle connection is closed. Bun's default: 10. 0 turns it off. */
  idleTimeout?: number;
  /** Let several processes listen on the same port (Linux). */
  reusePort?: boolean;
  /** Largest request body in bytes, for every route. Bun's default: 128 MB. */
  maxRequestBodySize?: number;
  /** Bun's development mode. Default: on unless NODE_ENV is "production". */
  development?: boolean;
  port?: number | string;
  hostname?: string;
  tls?: TlsOptions;
}

export interface CookieOptions {
  domain?: string;
  expires?: Date;
  httpOnly?: boolean;
  maxAge?: number;  // milliseconds — res.cookie() converts to seconds in Set-Cookie
  path?: string;
  sameSite?: "strict" | "lax" | "none" | boolean;
  secure?: boolean;
  signed?: boolean;
}

export interface SendFileOptions {
  /** Milliseconds, or text such as "1d". */
  maxAge?: number | string;
  etag?: boolean;
  root?: string;
  headers?: Record<string, string>;
  dotfiles?: "allow" | "deny" | "ignore";
  lastModified?: boolean;
  cacheControl?: boolean;
  immutable?: boolean;
  acceptRanges?: boolean;
}

export interface UploadedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer?: Buffer;
  destination?: string;
  filename?: string;
  path?: string;
}

export const BUNWAY_DEFAULT_PORT = 3000;

// WebSocket Types
export interface WebSocketData {
  routePath: string;
  params: Record<string, string>;
  handlers: WebSocketHandlers;
  req: BunRequest;
}

export type BunWebSocket = ServerWebSocket<WebSocketData>;

export interface WebSocketHandlers {
  open?: (ws: BunWebSocket) => void;
  message?: (ws: BunWebSocket, message: string | Buffer) => void;
  close?: (ws: BunWebSocket, code: number, reason: string) => void;
  drain?: (ws: BunWebSocket) => void;
}

export interface WebSocketRouteDefinition {
  path: string;
  regex: RegExp;
  keys: string[];
  handlers: WebSocketHandlers;
  middlewares: Handler[];
}

// Unified Logger Interface
// Users provide their own logger implementation (Pino, Winston, console, etc.)
export interface BunWayLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug?(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Extend this interface to type req.user for your application.
 * @example
 * declare module "bunway" {
 *   interface AuthUser {
 *     id: string;
 *     email: string;
 *     role: "admin" | "user";
 *     scope?: string[];
 *   }
 * }
 */
export interface AuthUser {
  [key: string]: unknown;
}

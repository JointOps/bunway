import type { BunRequest } from "../core/request";
import type { CookieOptions, Handler } from "../types";
import { warnUnknownOptions } from "../utils/options";
import { sign, unsign, generateToken, timingSafeCompare } from "../utils/crypto";
import { HttpError } from "../core/errors";

export interface CsrfOptions {
  secret: string;
  cookie?: {
    name?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: "strict" | "lax" | "none";
    maxAge?: number;
  };
  ignoreMethods?: string[];
  headerName?: string;
  bodyField?: string;
  tokenLength?: number;
  /** The same as `ignoreMethods`. */
  ignoredMethods?: string[];
  /** Ties tokens to a session, so that one made for a visitor is of no use to another: `(req) => req.sessionID`. */
  getSessionIdentifier?: (req: BunRequest) => string | undefined;
  /** Let a request through without a token. */
  skipCsrfProtection?: (req: BunRequest) => boolean;
  /** Read the token yourself. Never from the cookie: that would accept every request. */
  getCsrfTokenFromRequest?: (req: BunRequest) => string | null | undefined;
  /** What a refused request gets. */
  errorConfig?: { statusCode?: number; message?: string; code?: string };
}

export function csrf(options: CsrfOptions): Handler {
  if (!options?.secret) throw new Error("csrf(): `secret` is required");
  warnUnknownOptions("csrf", options, {
    secret: 1, cookie: 1, ignoreMethods: 1, ignoredMethods: 1, headerName: 1, bodyField: 1, tokenLength: 1, getSessionIdentifier: 1,
    skipCsrfProtection: 1, getCsrfTokenFromRequest: 1, errorConfig: 1,
  });

  const refuse = (message: string) =>
    Object.assign(new HttpError(errorConfig?.statusCode ?? 403, errorConfig?.message ?? message), { code: errorConfig?.code ?? "EBADCSRFTOKEN" });
  const secretFor = (req: BunRequest) => {
    const session = options.getSessionIdentifier?.(req);
    return session === undefined ? options.secret : `${options.secret}\0${session}`;
  };

  const {
    cookie = {},
    errorConfig,
    ignoreMethods = options.ignoredMethods ?? ["GET", "HEAD", "OPTIONS"],
    headerName = "x-csrf-token",
    bodyField = "_csrf",
    tokenLength = 32,
  } = options;

  const cookieName = cookie.name ?? "_csrf";
  const cookiePath = cookie.path ?? "/";
  const cookieSecure = cookie.secure ?? true;
  const cookieHttpOnly = cookie.httpOnly ?? false;
  const cookieSameSite = cookie.sameSite ?? "strict";
  const cookieMaxAge = cookie.maxAge;

  return (req, res, next) => {
    let rawToken = req.cookies[cookieName] as string | undefined;

    if (!rawToken || typeof rawToken !== "string") {
      rawToken = generateToken(tokenLength);
      const cookieOpts: CookieOptions = {
        path: cookiePath,
        secure: cookieSecure,
        httpOnly: cookieHttpOnly,
        sameSite: cookieSameSite,
      };
      if (cookieMaxAge !== undefined) cookieOpts.maxAge = cookieMaxAge;
      res.cookie(cookieName, rawToken, cookieOpts);
    }

    const capturedRaw = rawToken;

    (req as unknown as Record<string, unknown>).csrfToken = () => sign(capturedRaw, secretFor(req));

    if (options.skipCsrfProtection?.(req)) {
      next();
      return;
    }

    // methodOverride() keeps the real method here. A POST that claims to be a GET is
    // still a POST from the browser's point of view and needs a token.
    const realMethod = (req as unknown as { _originalMethod?: string })._originalMethod ?? req.method;

    if (
      ignoreMethods.includes(req.method.toUpperCase()) &&
      ignoreMethods.includes(realMethod.toUpperCase())
    ) {
      next();
      return;
    }

    const headerToken = req.get(headerName) ?? undefined;
    const bodyToken =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)[bodyField]
        : undefined;

    const submitted = options.getCsrfTokenFromRequest
      ? options.getCsrfTokenFromRequest(req)
      : headerToken ?? (typeof bodyToken === "string" ? bodyToken : undefined);

    if (!submitted) {
      next(refuse("CSRF token missing"));
      return;
    }

    const extracted = unsign(submitted, [secretFor(req)]);
    if (extracted === false || !timingSafeCompare(extracted, capturedRaw)) {
      next(refuse("Invalid CSRF token"));
      return;
    }

    next();
  };
}

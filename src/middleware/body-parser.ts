import type { Handler, NextFunction } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { HttpError } from "../core/errors";

const DEFAULT_LIMIT = 1024 * 1024;

export interface JsonOptions {
  /** Max body size: bytes, or a string such as "100kb" or "10mb". */
  limit?: number | string;
  type?: string | RegExp | ((contentType: string) => boolean);
}

export interface UrlencodedOptions {
  /** Max body size: bytes, or a string such as "100kb" or "10mb". */
  limit?: number | string;
  extended?: boolean;
  type?: string | RegExp | ((contentType: string) => boolean);
}

export interface TextOptions {
  /** Max body size: bytes, or a string such as "100kb" or "10mb". */
  limit?: number | string;
  type?: string | RegExp | ((contentType: string) => boolean);
}

export interface RawOptions {
  limit?: number | string;
  type?: string | RegExp | ((contentType: string) => boolean);
  verify?: (req: any, res: any, buf: Buffer, encoding: string) => void;
}

function matchesType(contentType: string, matcher: string | RegExp | ((ct: string) => boolean)): boolean {
  if (typeof matcher === "string") {
    // Match against the media type only, never its parameters: matching the
    // whole header would let e.g. "text/plain; x=application/json" (a CORS
    // "simple" request that skips preflight) be parsed as JSON.
    const baseType = contentType.split(";")[0]!.trim().toLowerCase();
    if (!matcher.includes("*")) return baseType.includes(matcher.toLowerCase());
    const [matchType, matchSub] = matcher.split("/");
    const [ctType, ctSub] = baseType.split("/");
    if (matchType !== "*" && matchType !== ctType) return false;
    if (matchSub === "*") return true;
    return matchSub === ctSub;
  }
  if (matcher instanceof RegExp) return matcher.test(contentType);
  return matcher(contentType);
}

/** True when the body has not been parsed yet and the content type matches. */
function shouldParse(req: BunRequest, typeMatcher: string | RegExp | ((ct: string) => boolean)): boolean {
  if (req.isBodyParsed()) return false;
  const contentType = req.get("content-type");
  return !!contentType && matchesType(contentType, typeMatcher);
}

function parseLimit(limit: number | string): number {
  if (typeof limit === "number") return limit;

  const units: Record<string, number> = {
    b: 1,
    kb: 1024,
    mb: 1024 * 1024,
    gb: 1024 * 1024 * 1024,
  };

  const match = limit.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
  if (!match || !match[1]) {
    throw new TypeError(`Invalid body size limit: ${JSON.stringify(limit)} (expected bytes or a string like "100kb")`);
  }

  const value = parseFloat(match[1]);
  const unitStr = match[2] || "b";
  const unit = unitStr as keyof typeof units;
  return Math.floor(value * (units[unit] ?? 1));
}

export function json(options: JsonOptions = {}): Handler {
  const limit = parseLimit(options.limit ?? DEFAULT_LIMIT);
  const typeMatcher = options.type ?? "application/json";

  async function parse(req: BunRequest, next: NextFunction): Promise<void> {
    try {
      await req.parseJson(limit);
      next();
    } catch (err) {
      const status = (err as { status?: number }).status || 400;
      const message = err instanceof Error ? err.message : "Invalid JSON";
      next(new HttpError(status, message));
    }
  }

  // Synchronous fast path: no promise is created unless there is a body to read.
  return (req, _res, next) => {
    if (!shouldParse(req, typeMatcher)) {
      next();
      return;
    }
    return parse(req, next);
  };
}

export function urlencoded(options: UrlencodedOptions = {}): Handler {
  const limit = parseLimit(options.limit ?? DEFAULT_LIMIT);
  const typeMatcher = options.type ?? "application/x-www-form-urlencoded";

  async function parse(req: BunRequest, next: NextFunction): Promise<void> {
    try {
      await req.parseUrlencoded(limit);
      next();
    } catch (err) {
      const status = (err as { status?: number }).status || 400;
      const message = err instanceof Error ? err.message : "Invalid form data";
      next(new HttpError(status, message));
    }
  }

  return (req, _res, next) => {
    if (!shouldParse(req, typeMatcher)) {
      next();
      return;
    }
    return parse(req, next);
  };
}

export function text(options: TextOptions = {}): Handler {
  const limit = parseLimit(options.limit ?? DEFAULT_LIMIT);
  const typeMatcher = options.type ?? "text/plain";

  async function parse(req: BunRequest, next: NextFunction): Promise<void> {
    try {
      await req.parseText(limit);
      next();
    } catch (err) {
      const status = (err as { status?: number }).status || 400;
      const message = err instanceof Error ? err.message : "Invalid text";
      next(new HttpError(status, message));
    }
  }

  return (req, _res, next) => {
    if (!shouldParse(req, typeMatcher)) {
      next();
      return;
    }
    return parse(req, next);
  };
}

export function raw(options: RawOptions = {}): Handler {
  const limit = parseLimit(options.limit ?? "100kb");
  const typeMatcher = options.type ?? "application/octet-stream";
  const verify = options.verify;

  async function parse(req: BunRequest, res: BunResponse, next: NextFunction): Promise<void> {
    try {
      let rawBody: Uint8Array;
      try {
        rawBody = await req.rawBody(limit);
      } catch (err) {
        if ((err as { status?: number }).status === 413) {
          next(new HttpError(413, "Payload too large"));
          return;
        }
        throw err;
      }

      const buffer = Buffer.from(rawBody);

      if (verify) {
        try {
          verify(req, res, buffer, "binary");
        } catch (verifyErr) {
          const message = verifyErr instanceof Error ? verifyErr.message : "Verification failed";
          next(new HttpError(403, message));
          return;
        }
      }

      req.body = buffer;
      next();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to parse raw body";
      next(new HttpError(400, message));
    }
  }

  return (req, res, next) => {
    if (!shouldParse(req, typeMatcher)) {
      next();
      return;
    }
    return parse(req, res, next);
  };
}

import type { Handler } from "../types";
import { HttpError } from "../core/errors";

const DEFAULT_LIMIT = 1024 * 1024;

export interface JsonOptions {
  limit?: number;
  type?: string | RegExp | ((contentType: string) => boolean);
}

export interface UrlencodedOptions {
  limit?: number;
  /** Turn `a[b]=1` into nested objects. Default: false, as in Express 5. */
  extended?: boolean;
  /** Most levels of brackets, for extended forms. Default: 32. */
  depth?: number;
  /** Most fields in a form. Default: 1000. */
  parameterLimit?: number;
  type?: string | RegExp | ((contentType: string) => boolean);
}

export interface TextOptions {
  limit?: number;
  type?: string | RegExp | ((contentType: string) => boolean);
}

export interface RawOptions {
  limit?: number | string;
  type?: string | RegExp | ((contentType: string) => boolean);
  verify?: (req: any, res: any, buf: Buffer, encoding: string) => void;
}

function matchesType(contentType: string, matcher: string | RegExp | ((ct: string) => boolean)): boolean {
  if (typeof matcher === "string") {
    if (!matcher.includes("*")) return contentType.includes(matcher);
    const baseType = contentType.split(";")[0]!.trim();
    const [matchType, matchSub] = matcher.split("/");
    const [ctType, ctSub] = baseType.split("/");
    if (matchType !== "*" && matchType !== ctType) return false;
    if (matchSub === "*") return true;
    return matchSub === ctSub;
  }
  if (matcher instanceof RegExp) return matcher.test(contentType);
  return matcher(contentType);
}

function parseLimit(limit: number | string): number {
  if (typeof limit === "number") return limit;

  const units: Record<string, number> = {
    b: 1,
    kb: 1024,
    mb: 1024 * 1024,
    gb: 1024 * 1024 * 1024,
  };

  const match = limit.toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
  if (!match || !match[1]) return DEFAULT_LIMIT;

  const value = parseFloat(match[1]);
  const unitStr = match[2] || "b";
  const unit = unitStr as keyof typeof units;
  return Math.floor(value * (units[unit] ?? 1));
}

export function json(options: JsonOptions = {}): Handler {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const typeMatcher = options.type ?? "application/json";

  return (req, _res, next) => {
    if (req.isBodyParsed()) {
      next();
      return;
    }

    const contentType = req.get("content-type");
    if (!contentType || !matchesType(contentType, typeMatcher)) {
      next();
      return;
    }

    return req.parseJson(limit).then(
      () => next(),
      (err) => next(new HttpError(err?.status || 400, err instanceof Error ? err.message : "Invalid JSON"))
    );
  };
}

export function urlencoded(options: UrlencodedOptions = {}): Handler {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const typeMatcher = options.type ?? "application/x-www-form-urlencoded";

  return (req, _res, next) => {
    if (req.isBodyParsed()) {
      next();
      return;
    }

    const contentType = req.get("content-type");
    if (!contentType || !matchesType(contentType, typeMatcher)) {
      next();
      return;
    }

    return req.parseUrlencoded(limit, options).then(
      () => next(),
      (err) => next(new HttpError(err?.status || 400, err instanceof Error ? err.message : "Invalid form data"))
    );
  };
}

export function text(options: TextOptions = {}): Handler {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const typeMatcher = options.type ?? "text/plain";

  return (req, _res, next) => {
    if (req.isBodyParsed()) {
      next();
      return;
    }

    const contentType = req.get("content-type");
    if (!contentType || !matchesType(contentType, typeMatcher)) {
      next();
      return;
    }

    return req.parseText(limit).then(
      () => next(),
      (err) => next(new HttpError(err?.status || 400, err instanceof Error ? err.message : "Invalid text"))
    );
  };
}

export function raw(options: RawOptions = {}): Handler {
  const limit = parseLimit(options.limit ?? "100kb");
  const typeMatcher = options.type ?? "application/octet-stream";
  const verify = options.verify;

  return async (req, res, next) => {
    if (req.isBodyParsed()) {
      next();
      return;
    }

    const contentType = req.get("content-type");
    if (!contentType || !matchesType(contentType, typeMatcher)) {
      next();
      return;
    }

    try {
      const rawBody = await req.rawBody(limit);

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
      if ((err as { status?: number }).status === 413) {
        next(new HttpError(413, "Payload too large"));
        return;
      }
      const message = err instanceof Error ? err.message : "Failed to parse raw body";
      next(new HttpError(400, message));
    }
  };
}

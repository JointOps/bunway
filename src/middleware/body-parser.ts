import type { BunRequest, ReadOptions } from "../core/request";
import type { BunResponse } from "../core/response";
import type { Handler } from "../types";
import { errorStatus, HttpError } from "../core/errors";
import { charsetOf } from "../utils/body";
import { toBytes } from "../utils/size";
import { warnUnknownOptions, type KnownOptions } from "../utils/options";

const DEFAULT_LIMIT = 1024 * 1024;
const EXPRESS_LIMIT = 100 * 1024; // "100kb", as in Express

export interface BodyOptions {
  /** Largest body, after decompression: bytes, or text such as "100kb" or "10mb". Default: 1 MB (raw: 100 KB). */
  limit?: number | string;
  type?: BodyType;
  /** Accept bodies compressed with gzip, deflate or br. Default: true. */
  inflate?: boolean;
  /**
   * Check the bytes before they are parsed, for example a webhook signature. When it throws
   * or its promise rejects, the request is refused with the error's status, or 403.
   */
  verify?: (req: BunRequest<any, any, any>, res: BunResponse, body: Buffer, encoding: string) => unknown;
}

export interface JsonOptions extends BodyOptions {
  /** Accept only objects and arrays. Default: false (true in Express mode). */
  strict?: boolean;
  /** Passed to JSON.parse(). */
  reviver?: (this: any, key: string, value: any) => any;
}

export interface UrlencodedOptions extends BodyOptions {
  /** Turn `a[b]=1` into nested objects. Default: false, as in Express 5. */
  extended?: boolean;
  /** Most levels of brackets, for extended forms. Default: 32. */
  depth?: number;
  /** Most fields in a form. Default: 1000. */
  parameterLimit?: number;
  /** Used when the client names no charset. Default: "utf-8". */
  defaultCharset?: string;
}

export interface TextOptions extends BodyOptions {
  /** Used when the client names no charset. Default: "utf-8". */
  defaultCharset?: string;
}

export type RawOptions = BodyOptions;

const COMMON: KnownOptions<BodyOptions> = { limit: 1, type: 1, inflate: 1, verify: 1 };

/** What `type` accepts: a media type such as "text/*", a pattern, a function, or a list of media types. */
export type BodyType = string | string[] | RegExp | ((contentType: string, req: BunRequest) => boolean);

function matchesType(contentType: string, matcher: BodyType, req: BunRequest): boolean {
  if (Array.isArray(matcher)) return matcher.some((type) => matchesType(contentType, type, req));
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
  return matcher(contentType, req);
}

/** What the four parsers share: when to parse, how to read, and how a failure is reported. */
function parser(
  name: string,
  options: BodyOptions,
  known: Record<string, 1>,
  defaultType: string,
  parse: (req: BunRequest, limit: number, read: ReadOptions) => Promise<unknown>,
  defaultLimit = DEFAULT_LIMIT
): Handler {
  warnUnknownOptions(name, options, known as KnownOptions<BodyOptions>);
  const { type = defaultType, verify, inflate } = options;
  const limit = options.limit === undefined ? undefined : toBytes(options.limit, DEFAULT_LIMIT);

  const plain: ReadOptions = { inflate };

  return (req, res, next) => {
    const contentType = req.isBodyParsed() ? undefined : req.get("content-type");
    if (!contentType || !matchesType(contentType, type, req)) {
      next();
      return;
    }

    let read = plain;
    if (verify) {
      read = { inflate };
      read.verify = async (bytes) => {
        const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        try {
          await verify(req, res, body, charsetOf(contentType) ?? (name === "raw" ? "binary" : "utf-8"));
        } catch (err) {
          const message = err instanceof Error ? err.message : "Verification failed";
          throw new HttpError(errorStatus(err) ?? 403, message, { cause: err });
        }
      };
    }
    const largest = limit ?? (req.app?.get("express mode") ? EXPRESS_LIMIT : defaultLimit);
    return parse(req, largest, read).then(
      () => next(),
      (err) => next(err instanceof HttpError ? err : new HttpError(err?.status || 400, err instanceof Error ? err.message : `Invalid ${name} body`))
    );
  };
}

export function json(options: JsonOptions = {}): Handler {
  const { strict, reviver } = options;
  return parser("json", options, { ...COMMON, strict: 1, reviver: 1 }, "application/json", (req, limit, read) => {
    const onlyObjects = strict ?? req.app?.get("express mode") === true;
    return req.parseJson(limit, onlyObjects || reviver ? { ...read, reviver, strict: onlyObjects } : read);
  });
}

export function urlencoded(options: UrlencodedOptions = {}): Handler {
  const { extended, depth, parameterLimit, defaultCharset } = options;
  const known = { ...COMMON, extended: 1, depth: 1, parameterLimit: 1, defaultCharset: 1 } as const;
  return parser("urlencoded", options, known, "application/x-www-form-urlencoded", (req, limit, read) =>
    req.parseUrlencoded(limit, { ...read, extended, depth, parameterLimit, defaultCharset }));
}

export function text(options: TextOptions = {}): Handler {
  const { defaultCharset } = options;
  return parser("text", options, { ...COMMON, defaultCharset: 1 }, "text/plain", (req, limit, read) =>
    req.parseText(limit, { ...read, defaultCharset }));
}

export function raw(options: RawOptions = {}): Handler {
  return parser("raw", options, COMMON, "application/octet-stream", (req, limit, read) => req.parseRaw(limit, read), EXPRESS_LIMIT);
}

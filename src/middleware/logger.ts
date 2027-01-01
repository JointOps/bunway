import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { warnUnknownOptions } from "../utils/options";

// Marks a response that already has a logger
const LOGGER_APPLIED = Symbol("loggerApplied");

/** `argument` is what stands in brackets in a format: `:req[host]`. */
export type TokenFn = (req: BunRequest, res: BunResponse, argument?: any) => string | null | undefined;

// Request metadata captured during logging
export interface RequestMeta {
  startTime: number;
  responseTime: number;
  contentLength: number | null;
}

// Logger options
export interface LoggerOptions {
  skip?: (req: BunRequest, res: BunResponse) => boolean;
  stream?: { write: (message: string) => void };
  immediate?: boolean;
  useAppLogger?: boolean; // When true, uses app.getLogger() instead of stream
}

// Custom format function type
export type FormatFn = (
  tokens: TokenRegistry,
  req: BunRequest,
  res: BunResponse,
  meta: RequestMeta
) => string | null | undefined;

// Pre-compiled format segment
interface FormatSegment {
  type: "literal" | "token";
  value: string;
  argument?: string;
}

// Token registry interface
export interface TokenRegistry {
  method: TokenFn;
  url: TokenFn;
  path: TokenFn;
  status: TokenFn;
  "response-time": TokenFn;
  "content-length": TokenFn;
  date: TokenFn;
  referrer: TokenFn;
  "user-agent": TokenFn;
  "remote-addr": TokenFn;
  "remote-user": TokenFn;
  "http-version": TokenFn;
  [key: string]: TokenFn;
}

// Predefined format strings
const FORMATS: Record<string, string | FormatFn> = {
  combined:
    ':remote-addr - :remote-user [:date] ":method :url HTTP/:http-version" :status :content-length ":referrer" ":user-agent"',
  common:
    ':remote-addr - :remote-user [:date] ":method :url HTTP/:http-version" :status :content-length',
  dev: ":method :url :status :response-time ms - :content-length",
  short:
    ":remote-addr :remote-user :method :url HTTP/:http-version :status :content-length - :response-time ms",
  tiny: ":method :url :status :content-length - :response-time ms",
};

const started = new WeakMap<BunResponse, number>();

const elapsed = (res: BunResponse) => {
  const start = started.get(res);
  return start === undefined ? 0 : performance.now() - start;
};
const digits = (argument: unknown) => (typeof argument === "string" && /^\d{1,2}$/.test(argument) ? Number(argument) : 3);

// Format date in CLF format
function formatDate(format: unknown): string {
  const now = new Date();
  if (format === "iso") return now.toISOString();
  if (format === "web") return now.toUTCString();
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const pad = (n: number) => String(n).padStart(2, "0");
  const tz = -now.getTimezoneOffset();
  const tzSign = tz >= 0 ? "+" : "-";
  const tzHours = pad(Math.floor(Math.abs(tz) / 60));
  const tzMins = pad(Math.abs(tz) % 60);
  return `${pad(now.getDate())}/${months[now.getMonth()]}/${now.getFullYear()}:${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} ${tzSign}${tzHours}${tzMins}`;
}

// Built-in tokens, and those added with logger.token()
const tokens: TokenRegistry = {
  method: (req) => req.method,
  url: (req) => req.originalUrl,
  path: (req) => req.path,
  status: (_, res) => (res.headersSent ? String(res.statusCode) : "-"), // "-": no answer (yet)
  "response-time": (_, res, argument) => (argument?.responseTime ?? elapsed(res)).toFixed(digits(argument)),
  "total-time": (_, res, argument) => elapsed(res).toFixed(digits(argument)),
  req: (req, _, name) => req.get(String(name)),
  res: (_, res, name) => res.get(String(name)),
  "content-length": (_, res) => res.get("content-length") ?? "-",
  date: (_, __, format) => formatDate(format),
  referrer: (req) => req.get("referer") ?? req.get("referrer") ?? "-",
  "user-agent": (req) => req.get("user-agent") ?? "-",
  "remote-addr": (req) => req.ip,
  "remote-user": (req) => {
    const auth = req.get("authorization");
    if (!auth) return "-";
    try {
      const decoded = atob(auth.replace("Basic ", ""));
      return decoded.split(":")[0] || "-";
    } catch {
      return "-";
    }
  },
  "http-version": () => "1.1",
  pid: () => String(process.pid),
};

// Parse format string once at registration time into literal/token segments
function parseFormatString(format: string): FormatSegment[] {
  const segments: FormatSegment[] = [];
  let last = 0;
  const re = /:(\w[-\w]*)(?:\[([^\]]+)\])?/g;
  let match: RegExpExecArray | null;

  while ((match = re.exec(format)) !== null) {
    if (match.index > last) {
      segments.push({ type: "literal", value: format.slice(last, match.index) });
    }
    segments.push({ type: "token", value: match[1]!, argument: match[2] });
    last = match.index + match[0].length;
  }
  if (last < format.length) {
    segments.push({ type: "literal", value: format.slice(last) });
  }
  return segments;
}

// Per-request: iterate pre-compiled segments — no regex, no String.replace
function buildLogLine(
  segments: FormatSegment[],
  tokens: TokenRegistry,
  req: BunRequest,
  res: BunResponse
): string {
  let line = "";
  for (const seg of segments) {
    if (seg.type === "literal") {
      line += seg.value;
    } else {
      const token = Object.hasOwn(tokens, seg.value) ? tokens[seg.value] : undefined;
      line += token ? (token(req, res, seg.argument) ?? "-") : `:${seg.value}`;
    }
  }
  return line;
}

// Compile format string to format function — regex runs once here, not per-request
function compileFormat(format: string): FormatFn {
  const segments = parseFormatString(format);
  return (t, req, res) => buildLogLine(segments, t, req, res);
}

// Get ANSI color code for status
function getStatusColor(status: number): string {
  if (status >= 500) return "\x1b[31m"; // Red
  if (status >= 400) return "\x1b[33m"; // Yellow
  if (status >= 300) return "\x1b[36m"; // Cyan
  if (status >= 200) return "\x1b[32m"; // Green
  return "\x1b[0m"; // Reset
}

/**
 * Request logging middleware similar to morgan
 *
 * @param format - Predefined format name ('combined', 'common', 'dev', 'short', 'tiny')
 *                 or custom format string using tokens like :method :url :status
 *                 or custom format function
 * @param options - Logger options
 *
 * @example
 * // Using predefined format
 * app.use(logger('dev'));
 *
 * @example
 * // Using custom format string
 * app.use(logger(':method :url :status :response-time ms'));
 *
 * @example
 * // Using custom format function
 * app.use(logger((tokens, req, res, meta) => {
 *   return `${req.method} ${req.path} ${res.statusCode} ${meta.responseTime}ms`;
 * }));
 *
 * @example
 * // With options
 * app.use(logger('combined', {
 *   skip: (req) => req.path === '/health',
 *   stream: { write: (msg) => appendFileSync('access.log', msg) }
 * }));
 */
function createLogger(
  format?: string | FormatFn,
  options: LoggerOptions = {}
): Handler {
  warnUnknownOptions("logger", options, { skip: 1, stream: 1, immediate: 1, useAppLogger: 1 });
  const {
    skip,
    stream,
    immediate = false,
    useAppLogger = false,
  } = options;

  // Helper to get the write function - uses app logger if available and no custom stream
  const getWriter = (req: BunRequest) => {
    if (stream) {
      return stream.write.bind(stream);
    }
    if (useAppLogger && req.app) {
      const appLogger = req.app.getLogger();
      return (msg: string) => appLogger.info(msg.trimEnd());
    }
    return (msg: string) => console.log(msg.trimEnd());
  };

  const chosen = typeof format === "string" && Object.hasOwn(FORMATS, format) ? FORMATS[format]! : format || FORMATS.dev!;
  const formatFn = typeof chosen === "function" ? chosen : compileFormat(chosen);

  return (req, res, next) => {
    // Prevent double-wrapping if logger middleware is applied multiple times
    if ((res as any)[LOGGER_APPLIED]) {
      next();
      return;
    }
    (res as any)[LOGGER_APPLIED] = true;

    const startTime = performance.now();
    if (!immediate) started.set(res, startTime);

    // For immediate logging (on request)
    if (immediate) {
      const meta: RequestMeta = {
        startTime,
        responseTime: 0,
        contentLength: null,
      };
      const line = skip?.(req, res) ? null : formatFn(tokens, req, res, meta);
      if (line !== null && line !== undefined) getWriter(req)(line + "\n");
      next();
      return;
    }

    const logRequest = () => {
      if (skip && skip(req, res)) return;

      const endTime = performance.now();
      const meta: RequestMeta = {
        startTime,
        responseTime: endTime - startTime,
        contentLength: parseInt(res.get("content-length") || "0", 10) || null,
      };

      let line = formatFn(tokens, req, res, meta);
      if (line === null || line === undefined) return;

      // Add color for dev format in TTY (only when writing to stdout, not custom streams)
      const isUsingStdout = !stream && !useAppLogger;
      if (
        isUsingStdout &&
        process.stdout.isTTY &&
        (format === "dev" || format === undefined)
      ) {
        const color = getStatusColor(res.statusCode);
        const reset = "\x1b[0m";
        line = line.replace(/(\d{3})/, `${color}$1${reset}`);
      }

      const write = getWriter(req);
      write(line + "\n");
    };

    // Comes after every kind of answer, and when the client leaves before there is one
    res.once("close", logRequest);

    next();
  };
}

export const logger = Object.assign(createLogger, {
  /** Define a token for formats: `logger.token("id", (req) => req.id)` is `:id`. */
  token(name: string, fn: TokenFn) {
    tokens[name] = fn;
    return logger;
  },
  /** Name a format, given as text or as a function. */
  format(name: string, format: string | FormatFn) {
    FORMATS[name] = format;
    return logger;
  },
  /** Turn format text into a function. */
  compile: compileFormat,
}) as Logger;

export interface Logger {
  (format?: string | FormatFn, options?: LoggerOptions): Handler;
  token(name: string, fn: TokenFn): Logger;
  format(name: string, format: string | FormatFn): Logger;
  compile(format: string): FormatFn;
}

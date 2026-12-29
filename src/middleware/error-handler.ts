import type { ErrorHandler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { warnUnknownOptions } from "../utils/options";
import { errorStatus, explicitBody, isHttpError, publicMessage } from "../core/errors";

export interface ErrorHandlerOptions {
  logger?: (error: any, req: BunRequest) => void;
  includeStack?: boolean;
  useAppLogger?: boolean; // When true, uses app.getLogger() for error logging
  development?: boolean; // When true, includes detailed error info. Default: the app's env is not "production"
  /** As in the errorhandler package: a function that receives the error and its text, or false to log nothing. */
  log?: boolean | ((error: any, text: string, req: BunRequest, res: BunResponse) => void);
  showRequestInfo?: boolean; // Include request method/path in error response
}

// ANSI color codes for console output
const colors = {
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  dim: "\x1b[2m",
  reset: "\x1b[0m",
};

/**
 * Format error for console output with colors (development mode)
 */
function formatConsoleError(err: unknown, req: BunRequest): string {
  const timestamp = new Date().toISOString();
  const method = req.method;
  const path = req.path;
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;

  let output = `\n${colors.red}ERROR${colors.reset} ${colors.dim}${timestamp}${colors.reset}\n`;
  output += `${colors.cyan}${method} ${path}${colors.reset}\n`;
  output += `${colors.yellow}${message}${colors.reset}\n`;

  if (stack) {
    // Format stack trace with dimmed file paths
    const stackLines = stack.split("\n").slice(1);
    output += `${colors.dim}${stackLines.join("\n")}${colors.reset}\n`;
  }

  return output;
}

/**
 * Error handling middleware with improved developer experience
 *
 * @example
 * // Basic usage
 * app.use(errorHandler());
 *
 * @example
 * // Development mode with full details
 * app.use(errorHandler({ development: true }));
 *
 * @example
 * // With app logger integration
 * app.use(errorHandler({ useAppLogger: true }));
 */
export function errorHandler(options: ErrorHandlerOptions = {}): ErrorHandler {
  warnUnknownOptions("errorHandler", options, { logger: 1, log: 1, includeStack: 1, useAppLogger: 1, development: 1, showRequestInfo: 1 });
  const { log } = options;
  const logger = options.logger ?? (typeof log === "function"
    ? (err: unknown, req: BunRequest) => log(err, err instanceof Error ? err.stack ?? err.message : String(err), req, req.res!)
    : log === false ? () => {} : undefined);
  const {
    includeStack = false,
    useAppLogger = false,
    showRequestInfo = false,
  } = options;

  return (err, req, res, next) => {
    const development = options.development ?? (req.app?.get("env") ?? process.env.NODE_ENV) !== "production";
    const shouldIncludeStack = includeStack || development;

    // Log the error to console in development mode with colors
    if (development && process.stdout.isTTY && !logger && !useAppLogger) {
      console.error(formatConsoleError(err, req));
    }

    // Log the error using custom logger, app logger, or skip
    if (logger) {
      try {
        logger(err, req);
      } catch {}
    } else if (useAppLogger && req.app) {
      try {
        const appLogger = req.app.getLogger();
        const message = err instanceof Error ? err.message : String(err);
        const stack = err instanceof Error ? err.stack : undefined;
        appLogger.error(message, {
          path: req.path,
          method: req.method,
          ...(stack && { stack }),
        });
      } catch {}
    }

    const status = errorStatus(err) ?? 500;
    const hidden = !development && status >= 500 && publicMessage(err, status) !== (err as Error)?.message;
    if (hidden && !logger && !useAppLogger && process.env.NODE_ENV !== "test") {
      // The client no longer sees the message, so it has to be somewhere
      (req.app?.getLogger() ?? console).error(err instanceof Error ? err.stack ?? err.message : String(err));
    }
    const message = development && err instanceof Error ? err.message : publicMessage(err, status);

    if (isHttpError(err)) {
      for (const [key, value] of Object.entries(err.headers)) {
        res.set(key, value);
      }
      res.status(status);
      const body = hidden ? explicitBody(err) : err.body;
      if (body !== undefined) {
        res.json(body);
      } else {
        const response: Record<string, unknown> = { error: message };
        if (showRequestInfo || development) {
          response.method = req.method;
          response.path = req.path;
        }
        res.json(response);
      }
      return;
    }

    const stack = shouldIncludeStack && err instanceof Error ? err.stack : undefined;

    const response: Record<string, unknown> = {
      error: message,
    };

    if (showRequestInfo || development) {
      response.method = req.method;
      response.path = req.path;
      response.timestamp = new Date().toISOString();
    }

    if (stack) {
      response.stack = stack;
    }

    // Add error type in development
    if (development && err instanceof Error) {
      response.type = err.constructor.name;
    }

    res.status(status).json(response);
  };
}

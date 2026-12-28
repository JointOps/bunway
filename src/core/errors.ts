import { STATUS_CODES } from "node:http";

export interface HttpErrorOptions {
  cause?: unknown;
  headers?: Record<string, string>;
  body?: unknown;
}

export class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body?: unknown;

  constructor(status: number, message?: string, options: HttpErrorOptions = {}) {
    super(message ?? `HTTP ${status}`, options.cause ? { cause: options.cause } : undefined);
    this.name = "HttpError";
    this.status = status;
    this.headers = options.headers ? { ...options.headers } : {};
    this.body = options.body ?? (message ? { error: message } : undefined);
  }

  get statusCode(): number {
    return this.status;
  }
}

export function isHttpError(value: unknown): value is HttpError {
  return value instanceof HttpError;
}

/** The 4xx or 5xx status an error asks for through `status` or `statusCode`, or undefined. */
export function errorStatus(err: unknown): number | undefined {
  const { status, statusCode } = (err ?? {}) as { status?: unknown; statusCode?: unknown };
  return [status, statusCode].find((s): s is number => typeof s === "number" && s >= 400 && s < 600);
}

/**
 * The message a client may see. Messages of server errors can hold connection strings or
 * SQL, so they are replaced by the standard text unless the error has `expose: true`.
 */
export function publicMessage(err: unknown, status: number): string {
  const fallback = STATUS_CODES[status] ?? "Internal Server Error";
  if (!(err instanceof Error)) return fallback;
  const { expose } = err as { expose?: unknown };
  // The error must carry the 4xx status itself. res.status(404) followed by an
  // unexpected error says nothing about whether its message is safe to show.
  const isClientError = status < 500 && errorStatus(err) !== undefined;
  return expose === true || (isClientError && expose !== false) ? err.message : fallback;
}

/** The body the developer gave an HttpError, as opposed to the default one made from its message. */
export function explicitBody(err: HttpError): unknown {
  const body = err.body as { error?: unknown } | null | undefined;
  const isDefault = typeof body === "object" && body !== null && body.error === err.message && Object.keys(body).length === 1;
  return isDefault ? undefined : body;
}

import type { Handler } from "../types";
import { warnUnknownOptions } from "../utils/options";

export interface ResponseTimeOptions {
  header?: string;
  digits?: number;
  suffix?: boolean;
}

export function responseTime(options: ResponseTimeOptions = {}): Handler {
  warnUnknownOptions("responseTime", options, { header: 1, digits: 1, suffix: 1 });
  const header = options.header ?? "X-Response-Time";
  const digits = options.digits ?? 3;
  const suffix = options.suffix !== false;

  if (digits < 0) {
    throw new RangeError(`responseTime: digits must be >= 0, got ${digits}`);
  }

  return (_req, res, next) => {
    const start = performance.now();
    res._beforeSend(() => {
      const elapsed = (performance.now() - start).toFixed(digits);
      res.set(header, suffix ? `${elapsed}ms` : elapsed);
    });

    next();
  };
}

import type { Handler } from "../types";
import { warnUnknownOptions } from "../utils/options";

export interface RequestIdOptions {
  header?: string;
  generator?: () => string;
  setHeader?: boolean;
}

export function requestId(options: RequestIdOptions = {}): Handler {
  warnUnknownOptions("requestId", options, { header: 1, generator: 1, setHeader: 1 });
  const header = options.header ?? "X-Request-Id";
  const generator = options.generator ?? (() => crypto.randomUUID());
  const setHeader = options.setHeader !== false;

  return (req, res, next) => {
    const id = req.get(header) ?? generator();
    Object.defineProperty(req, "id", {
      configurable: true,
      enumerable: true,
      value: id,
      writable: true,
    });
    if (setHeader) res.set(header, id);
    next();
  };
}

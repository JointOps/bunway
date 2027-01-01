import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { warnUnknownOptions } from "../utils/options";

export interface ServerTimingOptions {
  /** Send the header. The times tell others about your server. Default: outside production. */
  enabled?: boolean | ((req: BunRequest, res: BunResponse) => boolean);
  /** Add the time of the whole request. Default: true. */
  total?: boolean;
  /** Digits after the decimal point. Default: 1. */
  precision?: number;
}

const TOKEN = /^[!#$%&'*+.^_`|~\w-]+$/;

/** Times shown in the browser's developer tools: `res.startTime("db")`, `res.endTime("db")`, `res.setMetric(name, ms)`. */
export function serverTiming(options: ServerTimingOptions = {}): Handler {
  warnUnknownOptions("serverTiming", options, { enabled: 1, total: 1, precision: 1 });
  const { total = true, precision = 1 } = options;

  return (req, res, next) => {
    const start = performance.now();
    const metrics: string[] = [];
    const running = new Map<string, { start: number; description?: string }>();

    res.setMetric = (name, value, description) => {
      if (!TOKEN.test(name)) throw new TypeError(`Invalid metric name "${name}"`);
      const text = description?.replace(/[^\t\x20-\x7e]/g, "").replace(/["\\]/g, "\\$&");
      metrics.push(`${name}${text ? `;desc="${text}"` : ""};dur=${Number(value.toFixed(precision))}`);
    };
    res.startTime = (name, description) => {
      running.set(name, { start: performance.now(), description });
    };
    res.endTime = (name) => {
      const timer = running.get(name);
      if (!timer) return;
      running.delete(name);
      res.setMetric(name, performance.now() - timer.start, timer.description);
    };

    res._beforeSend(() => {
      const { enabled = (req.app?.get("env") ?? process.env.NODE_ENV) !== "production" } = options;
      if (!(typeof enabled === "function" ? enabled(req, res) : enabled)) return;
      if (total) res.setMetric("total", performance.now() - start, "Total");
      if (metrics.length > 0) res.append("Server-Timing", metrics.join(", "));
    });
    next();
  };
}

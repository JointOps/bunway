import type { BunWayApp } from "../core/app";
import type { Handler } from "../types";
import { warnUnknownOptions } from "../utils/options";

export interface SseOptions {
  heartbeatInterval?: number;
}

/** An id or event name is one line: a line break would start a new, injected field. */
function singleLine(value: string): string {
  return String(value).replace(/[\r\n\0]/g, "");
}

export function sse(options: SseOptions = {}): Handler {
  warnUnknownOptions("sse", options, { heartbeatInterval: 1 });
  return (req, res, next) => {
    res.set("Content-Type", "text/event-stream");
    res.set("Cache-Control", "no-cache");
    res.set("Connection", "keep-alive");
    res.set("X-Accel-Buffering", "no");

    // Bun closes a connection that is quiet for idleTimeout (10 s by default), an event stream may be
    (req.app as BunWayApp | null)?.server?.timeout(req.original, 0);

    const heartbeat = options.heartbeatInterval ?? 15_000;
    let timer: ReturnType<typeof setInterval> | null = null;

    const clearHeartbeat = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    if (heartbeat > 0) {
      timer = setInterval(() => res.write(": ping\n\n"), heartbeat);
      if (typeof (timer as { unref?: () => void }).unref === "function") {
        (timer as { unref: () => void }).unref();
      }
    }

    const originalEnd = res.end.bind(res);
    res.end = (chunk, encoding, callback) => {
      clearHeartbeat();
      return originalEnd(chunk, encoding, callback);
    };

    res.sendEvent = (event, data, id) => {
      if (id) res.write(`id: ${singleLine(id)}\n`);
      res.write(`event: ${singleLine(event)}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    req.original.signal.addEventListener("abort", () => {
      clearHeartbeat();
      res.end();
    }, { once: true });

    next();
  };
}

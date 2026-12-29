import { EventEmitter } from "node:events";
import { ServerResponse, STATUS_CODES, type IncomingMessage } from "node:http";

export type HeaderValue = string | number | readonly string[];
export type OutgoingHeaders = Record<string, HeaderValue | undefined>;

type Listener = (...args: any[]) => void;

/** The part of Node's ServerResponse that Express middleware and stream.pipe() rely on. */
export abstract class NodeResponse {
  // Created by the first listener, so requests without listeners pay nothing
  private emitter: EventEmitter | null = null;
  private closed = false;
  private reason: string | null = null;

  abstract statusCode: number;
  abstract setHeader(name: string, value: HeaderValue): this;
  abstract hasHeader(name: string): boolean;
  /** Break the response off, so that the client sees an error. */
  protected abstract breakOff(error?: Error): void;
  protected abstract isEnded(): boolean;
  protected abstract closeSignal(): AbortSignal | undefined;

  get statusMessage(): string {
    return this.reason ?? STATUS_CODES[this.statusCode] ?? "";
  }

  set statusMessage(message: string) {
    this.reason = message;
  }

  /** The reason phrase, if one was set. */
  protected customReason(): string | undefined {
    return this.reason ?? undefined;
  }

  writeHead(status: number, headers?: OutgoingHeaders | readonly HeaderValue[]): this;
  writeHead(status: number, reason: string, headers?: OutgoingHeaders | readonly HeaderValue[]): this;
  writeHead(
    status: number,
    reason?: string | OutgoingHeaders | readonly HeaderValue[],
    headers?: OutgoingHeaders | readonly HeaderValue[]
  ): this {
    this.statusCode = status;
    if (typeof reason === "string") this.statusMessage = reason;
    else headers = reason;

    if (Array.isArray(headers)) {
      const pairs = Array.isArray(headers[0]) ? headers.flat() : headers;
      for (let i = 0; i + 1 < pairs.length; i += 2) this.setHeader(String(pairs[i]), pairs[i + 1] as HeaderValue);
    } else if (headers) {
      for (const [name, value] of Object.entries(headers)) if (value !== undefined) this.setHeader(name, value);
    }
    return this;
  }

  on(event: "finish" | "close" | (string & {}), listener: Listener): this {
    this.events().on(event, listener);
    return this;
  }

  once(event: "finish" | "close" | (string & {}), listener: Listener): this {
    this.events().once(event, listener);
    return this;
  }

  off(event: string, listener: Listener): this {
    this.emitter?.off(event, listener);
    return this;
  }

  removeListener(event: string, listener: Listener): this {
    return this.off(event, listener);
  }

  addListener(event: string, listener: Listener): this {
    return this.on(event, listener);
  }

  prependListener(event: string, listener: Listener): this {
    this.events().prependListener(event, listener);
    return this;
  }

  prependOnceListener(event: string, listener: Listener): this {
    this.events().prependOnceListener(event, listener);
    return this;
  }

  removeAllListeners(event?: string): this {
    this.emitter?.removeAllListeners(event);
    return this;
  }

  listeners(event: string): Function[] {
    return this.emitter?.listeners(event) ?? [];
  }

  rawListeners(event: string): Function[] {
    return this.emitter?.rawListeners(event) ?? [];
  }

  eventNames(): (string | symbol)[] {
    return this.emitter?.eventNames() ?? [];
  }

  setMaxListeners(count: number): this {
    this.events().setMaxListeners(count);
    return this;
  }

  getMaxListeners(): number {
    return this.emitter?.getMaxListeners() ?? EventEmitter.defaultMaxListeners;
  }

  get writable(): boolean {
    return !this.closed && !this.isEnded();
  }

  get writableFinished(): boolean {
    return this.isEnded();
  }

  get destroyed(): boolean {
    return this.closed;
  }

  destroy(error?: Error): this {
    if (!this.isEnded()) this.breakOff(error);
    this.announceClose();
    return this;
  }

  /** Chunks are sent as they come, so there is nothing to hold back. */
  cork(): void {}
  uncork(): void {}

  setHeaders(headers: Headers | Map<string, HeaderValue>): this {
    for (const [name, value] of headers) {
      if (headers instanceof Headers && name === "set-cookie") continue;
      this.setHeader(name, value);
    }
    const cookies = headers instanceof Headers ? headers.getSetCookie() : [];
    if (cookies.length > 0) this.setHeader("set-cookie", cookies);
    return this;
  }

  emit(event: string, ...args: unknown[]): boolean {
    return this.emitter?.emit(event, ...args) ?? false;
  }

  listenerCount(event: string): number {
    return this.emitter?.listenerCount(event) ?? 0;
  }

  private events(): EventEmitter {
    if (this.emitter) return this.emitter;
    this.emitter = new EventEmitter();
    if (this.isEnded()) this.announceEnd();
    else this.closeSignal()?.addEventListener("abort", () => this.announceClose(), { once: true });
    return this.emitter;
  }

  /** The response is complete: "finish", then "close". */
  protected announceEnd(): void {
    if (!this.emitter || this.closed) return;
    this.closed = true;
    setImmediate(() => {
      this.emit("finish");
      this.emit("close");
    });
  }

  /** The client left before the response was complete. */
  protected announceClose(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
  }
}

/**
 * The "cookies" package, and cookie-session with it, sets headers with the setHeader() of
 * Node's own class. That one keeps them under a private symbol, so here is something
 * under that symbol which hands them on.
 */
const outgoing = new ServerResponse({ method: "GET" } as IncomingMessage);
for (let level: object | null = outgoing; level; level = Object.getPrototypeOf(level)) {
  const symbol = Object.getOwnPropertySymbols(level).find((one) => one.description === "kOutHeaders" || one.description === "outHeadersKey");
  if (!symbol) continue;
  Object.defineProperty(NodeResponse.prototype, symbol, {
    configurable: true,
    get(this: NodeResponse) {
      return new Proxy({}, {
        set: (_target, _name, [name, value]: [string, HeaderValue]) => { this.setHeader(name, value); return true; },
      });
    },
  });
  break;
}
Object.defineProperty(NodeResponse.prototype, "_isLenientHeaderValidation", { configurable: true, value: () => false });

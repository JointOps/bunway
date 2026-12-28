import { EventEmitter } from "node:events";
import { STATUS_CODES } from "node:http";

export type HeaderValue = string | number | readonly string[];
export type OutgoingHeaders = Record<string, HeaderValue | undefined>;

type Listener = (...args: any[]) => void;

/**
 * The part of Node's ServerResponse that Express middleware relies on: header methods,
 * writeHead(), and the "finish" and "close" events. Stream methods are left out on
 * purpose, because half a stream fails in stranger ways than a missing method.
 */
export abstract class NodeResponse {
  // Created by the first listener, so requests without listeners pay nothing
  private emitter: EventEmitter | null = null;
  private closed = false;
  private reason: string | null = null;

  abstract statusCode: number;
  abstract setHeader(name: string, value: HeaderValue): this;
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

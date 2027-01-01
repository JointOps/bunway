import type { Server as BunServer } from "bun";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { BunResponse } from "./response";

const STREAM_METHODS = [
  "on", "once", "off", "addListener", "removeListener", "removeAllListeners", "prependListener", "prependOnceListener",
  "emit", "listeners", "rawListeners", "listenerCount", "eventNames", "setMaxListeners", "getMaxListeners",
  "pipe", "unpipe", "pause", "resume", "isPaused", "read", "unshift", "setEncoding", "wrap",
  "compose", "drop", "every", "filter", "find", "flatMap", "forEach", "iterator", "map", "push", "reduce", "some", "take", "toArray",
] as const;
const STREAM_PROPERTIES = [
  "readableEnded", "readableFlowing", "readableLength", "readableHighWaterMark", "readableObjectMode", "readableEncoding",
  "readableAborted", "readableDidRead", "destroyed", "closed", "errored",
] as const;

/** Where the client is, as `server.requestIP()` gives it. */
export interface PeerAddress {
  address: string;
  port: number;
  family: string;
}

/** The members of net.Socket that middleware looks at. Bun keeps the real socket to itself. */
export class NodeSocket extends EventEmitter {
  readable = true;
  writable = true;
  destroyed = false;
  readonly encrypted: boolean;
  readonly remoteAddress: string;
  readonly remotePort: number | undefined;
  readonly remoteFamily: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly request: NodeRequest, address: string, peer: PeerAddress | null, private readonly server: BunServer<unknown> | null) {
    super();
    this.encrypted = request._source.url.startsWith("https:");
    this.remoteAddress = address;
    this.remotePort = peer?.port;
    this.remoteFamily = peer?.family;
    request._source.signal.addEventListener("abort", () => this.closed(), { once: true });
  }

  /** Allow the connection to be idle for this long. 0: without limit, as event streams need. */
  setTimeout(milliseconds: number, listener?: () => void): this {
    clearTimeout(this.timer);
    this.server?.timeout?.(this.request.original, Math.min(Math.ceil(milliseconds / 1000), 255));
    if (listener) this.once("timeout", listener);
    if (milliseconds > 0) {
      this.timer = setTimeout(() => { if (!this.request.res?.writableEnded) this.emit("timeout"); }, milliseconds);
      this.timer.unref();
    }
    return this;
  }

  setNoDelay(): this { return this; }
  setKeepAlive(): this { return this; }
  ref(): this { return this; }
  unref(): this { return this; }
  address(): object { return {}; }

  destroy(error?: Error): this {
    this.request.res?.destroy(error);
    this.closed();
    return this;
  }

  private closed(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.readable = this.writable = false;
    clearTimeout(this.timer);
    this.emit("close", false);
  }
}

/**
 * The part of Node's IncomingMessage that Express middleware relies on: the body as a
 * stream, events, and the connection. All of it is created on first use, so a request
 * that only uses bunWay's own methods pays nothing.
 */
export abstract class NodeRequest {
  private _stream: Readable | null = null;
  private _socket: NodeSocket | null = null;
  private _reading = false;
  private _peer: PeerAddress | null = null;
  private _server: BunServer<unknown> | null = null;
  aborted = false;

  abstract get original(): Request;
  /** Internal: `original`, or what stands in for it. */
  abstract get _source(): Request;
  abstract get res(): BunResponse | undefined;
  /** The address the connection comes from, whatever a proxy says. */
  protected abstract peerIp(): string;
  /** Whether a body parser has read the body. */
  protected abstract bodyTaken(): boolean;

  /** Internal: the server the request came in on. */
  setServer(server: BunServer<unknown>): PeerAddress | null {
    this._server = server;
    return (this._peer = server.requestIP(this._source));
  }

  /** Whether someone reads the body as a stream, so that it cannot be read in another way. */
  protected get streaming(): Readable | null {
    return this._stream && (this._reading || this._stream.readableFlowing !== null) ? this._stream : null;
  }

  private stream(): Readable {
    if (this._stream) return this._stream;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

    // The body is touched only when someone reads: listening for "close" must not take it from json()
    const stream = (this._stream = new Readable({
      read() {
        if (!self._reading) {
          if (!self.bodyTaken()) reader = self._source.body?.getReader() as typeof reader;
          self._reading = true;
        }
        if (!reader) {
          this.push(null);
          return;
        }
        reader.read().then(
          ({ done, value }) => this.push(done ? null : Buffer.from(value.buffer, value.byteOffset, value.byteLength)),
          (error) => fail(error)
        );
      },
      destroy(error, callback) {
        reader?.cancel().catch(() => {});
        callback(error);
      },
    }));
    // As in Node: without a listener, a client that left is no reason to end the process
    const fail = (error: Error) => stream.destroy(stream.listenerCount("error") > 0 ? error : undefined);

    this._source.signal.addEventListener("abort", () => {
      if (stream.destroyed || self.res?.writableEnded) return;
      self.aborted = true;
      stream.emit("aborted");
      fail(Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
    }, { once: true });
    this.res?.once("close", () => { if (!self._reading) stream.destroy(); });
    return stream;
  }

  get socket(): NodeSocket {
    return (this._socket ??= new NodeSocket(this, this.peerIp(), this._peer, this._server));
  }

  get connection(): NodeSocket {
    return this.socket;
  }

  get complete(): boolean {
    return this.bodyTaken() || this._source.body === null || this._stream?.readableEnded === true;
  }

  get readable(): boolean {
    return !this.bodyTaken() && this.stream().readable;
  }

  /** Read by the functions of node:stream to recognise a stream. */
  get _readableState(): unknown {
    return (this.stream() as unknown as { _readableState: unknown })._readableState;
  }

  get rawHeaders(): string[] {
    return [...this._source.headers].flat();
  }

  get headersDistinct(): Record<string, string[]> {
    const distinct: Record<string, string[]> = {};
    for (const [name, value] of this._source.headers) (distinct[name] ??= []).push(value);
    return distinct;
  }

  destroy(error?: Error): this {
    this.stream().destroy(error);
    return this;
  }

  setTimeout(milliseconds: number, listener?: () => void): this {
    this.socket.setTimeout(milliseconds, listener);
    return this;
  }

  [Symbol.asyncIterator](): AsyncIterator<any> {
    return this.stream()[Symbol.asyncIterator]();
  }
}

export interface NodeRequest extends Pick<Readable, (typeof STREAM_METHODS)[number] | (typeof STREAM_PROPERTIES)[number]> {
  readonly httpVersion: string;
  readonly httpVersionMajor: number;
  readonly httpVersionMinor: number;
  readonly trailers: Record<string, string>;
  readonly rawTrailers: string[];
  readonly trailersDistinct: Record<string, string[]>;
}

const prototype = NodeRequest.prototype as unknown as Record<string, unknown> & { stream(): any };
for (const name of STREAM_METHODS) {
  prototype[name] = function (this: { stream(): any }, ...args: unknown[]) {
    const stream = this.stream();
    const result = stream[name](...args);
    return result === stream ? this : result;
  };
}
for (const name of STREAM_PROPERTIES) {
  Object.defineProperty(prototype, name, { configurable: true, get(this: { stream(): any }) { return this.stream()[name]; } });
}
for (const [name, value] of Object.entries({ httpVersion: "1.1", httpVersionMajor: 1, httpVersionMinor: 1 })) {
  Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
}
for (const [name, empty] of [["trailers", () => ({})], ["trailersDistinct", () => ({})], ["rawTrailers", () => []]] as const) {
  Object.defineProperty(prototype, name, { configurable: true, get: empty });
}

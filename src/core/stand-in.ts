/**
 * Bases for objects that pass for a Request or Response and create the real one when someone
 * needs more than a subclass answers itself. Native objects are the most expensive part of
 * answering a request of node:http, which has no use for them.
 */
function standInFor<T extends object>(prototype: T): abstract new () => T & { real(): T } {
  abstract class StandIn {
    private made: T | undefined;
    protected abstract create(): T;

    real(): T {
      return (this.made ??= this.create());
    }

    protected get isReal(): boolean {
      return this.made !== undefined;
    }
  }
  Object.setPrototypeOf(StandIn.prototype, prototype);
  for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
    if (name === "constructor") continue;
    const read = (self: StandIn) => (self.real() as Record<string, any>)[name];
    Object.defineProperty(StandIn.prototype, name, typeof value === "function"
      ? { configurable: true, writable: true, value(this: StandIn, ...args: unknown[]) { return read(this).apply(this.real(), args); } }
      : { configurable: true, get(this: StandIn) { return read(this); } });
  }
  return StandIn as unknown as abstract new () => T & { real(): T };
}

const RequestStandIn = standInFor<Request>(Request.prototype);
const ResponseStandIn = standInFor<Response>(Response.prototype);

/** A request of which the url, method, headers and signal are known. */
export class LazyRequest extends RequestStandIn {
  private controller: AbortController | undefined;
  private left = false;
  declare readonly isReal: boolean;

  constructor(
    private readonly known: { url: string; method: string; headers: Headers },
    private readonly openBody: (() => ReadableStream) | null
  ) {
    super();
  }

  protected create(): Request {
    const { url, method, headers } = this.known;
    const body = this.openBody && { body: this.openBody(), duplex: "half" };
    return new Request(url, { method, headers, signal: this.signal, ...body } as RequestInit);
  }

  /** The client is gone. */
  abort(): void {
    this.left = true;
    this.controller?.abort();
  }

  override get url(): string { return this.known.url; }
  override get method(): string { return this.known.method; }
  override get headers(): Headers { return this.known.headers as Request["headers"]; }
  override get body(): Request["body"] { return this.openBody ? this.real().body : null; }
  override get bodyUsed(): boolean { return this.isReal && this.real().bodyUsed; }

  override get signal(): AbortSignal {
    if (!this.controller) {
      this.controller = new AbortController();
      if (this.left) this.controller.abort();
    }
    return this.controller.signal;
  }
}

export type CompleteBody = string | Uint8Array | ArrayBuffer | null;

export interface CompleteParts {
  body: CompleteBody;
  status: number;
  statusText: string | undefined;
  headers: Map<string, string> | null;
  cookies: string[] | undefined;
}

/** A complete response, kept in parts. */
export class LazyResponse extends ResponseStandIn {
  constructor(readonly parts: CompleteParts, private readonly build: () => Response) {
    super();
  }

  protected create(): Response {
    return this.build();
  }

  override get status(): number { return this.parts.status; }
}

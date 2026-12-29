import type { BunWayLogger, CookieOptions, SendFileOptions } from "../types";
import type { BunRequest } from "./request";
import { NodeResponse, type HeaderValue } from "./node-compat";
import { STATUS_CODES } from "node:http";
import { existsSync, statSync } from "fs";
import { join, extname, basename, resolve, relative, isAbsolute } from "path";
import { hasDotSegment, isInside } from "../utils/path";
import { getBaseMimeType, getMimeType } from "../utils/mime";
import { generateBodyETag, sign } from "../utils/crypto";
import { brotliCompressSync } from "zlib";

export interface RenderOptions {
  [key: string]: unknown;
}

type ResponseBody = string | ArrayBuffer | Uint8Array | Blob | null;

// brotliCompressSync's cost grows much faster with input size than gzip's —
// past this size the event-loop-blocking time isn't worth brotli's ratio gain,
// so large bodies fall back to gzip instead.
const BROTLI_SYNC_MAX_BYTES = 256 * 1024;

/** Escape a filename for a quoted header parameter so it cannot add parameters of its own. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

/** Encode what may not appear in a URL and leave existing escapes alone. */
const encodeUrl = (url: string) => String(url).toWellFormed().replace(/[^\x21\x23-\x3b\x3d\x3f-\x7e]+/g, encodeURIComponent);

/** The message holds a server path, so clients get the standard text. */
const notFound = (message: string) => Object.assign(new Error(message), { status: 404, code: "ENOENT", expose: false });

/** A promise whose rejection goes to `report` when nobody has asked for the result by then. */
class ReportedPromise extends Promise<void> {
  static override get [Symbol.species]() { return Promise; }
  private used = false;

  constructor(work: Promise<void>, report: (err: unknown) => void) {
    super((resolve, reject) => { work.then(resolve, reject); });
    super.then(undefined, (err) => {
      // "await" and "return" attach themselves a moment after the call
      setImmediate(() => { if (!this.used) report(err); });
    });
  }

  override then<A = void, B = never>(
    onFulfilled?: ((value: void) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: any) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    this.used = true;
    return super.then(onFulfilled, onRejected);
  }
}

function quoteFilename(name: string): string {
  return name.replace(/[\x00-\x1f\x7f]/g, "").replace(/["\\]/g, "\\$&");
}

function assertCookieAttribute(name: string, value: string | undefined): void {
  if (value !== undefined && /[;\x00-\x1f\x7f]/.test(value)) {
    throw new TypeError(`Invalid cookie ${name}`);
  }
}

export interface AppContext {
  get(setting: string): unknown;
  getLogger?(): BunWayLogger;
  getEngine(ext: string): ((path: string, options: Record<string, unknown>, callback: (err: Error | null, html?: string) => void) => void) | undefined;
  locals: Record<string, any>;
}

export type FormatHandlers = {
  [contentType: string]: (() => void) | undefined;
};

export class BunResponse extends NodeResponse {
  private _statusCode = 200;
  private _headersMap: Map<string, string> | null = null;
  private _multiHeaders: Map<string, string[]> | null = null;
  private _body: ResponseBody = null;
  private _isSent = false;
  private _sentListener: ((err?: unknown) => void) | null = null;
  private _app?: AppContext;
  private _acceptHeader?: string;
  private _req?: BunRequest;

  /** Added by the sse() middleware: send one event. `data` is written as JSON. */
  declare sendEvent: (event: string, data: unknown, id?: string) => void;

  // Compression support (internal only — not in public API)
  _compressionEncoding: string | null = null;
  _compressionThreshold = 1024;
  _compressionLevel = 6;
  _compressionFilter: ((contentType: string) => boolean) | null = null;

  // Streaming support
  private _streaming = false;
  private _streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  private _streamPromise: Promise<ReadableStream<Uint8Array>> | null = null;

  locals: Record<string, any> = {};

  private get _sent(): boolean {
    return this._isSent;
  }

  private set _sent(value: boolean) {
    this._isSent = value;
    if (!value) return;
    this.wakeRouter();
    this.announceEnd();
  }

  /** Internal: call `listener` once, when the response is sent, its stream starts, or it fails. */
  _onSent(listener: (err?: unknown) => void): void {
    this._sentListener = listener;
  }

  private wakeRouter(err?: unknown): void {
    const listener = this._sentListener;
    this._sentListener = null;
    listener?.(err);
  }

  /**
   * Handlers often call `res.sendFile(path)` without using the promise. A failure then goes
   * to the router, as in Express, because an unhandled rejection would end the process.
   */
  private reportUnused(work: Promise<void>): Promise<void> {
    return new ReportedPromise(work, (err) => {
      if (this._sentListener) this.wakeRouter(err);
      else (this._app?.getLogger?.() ?? console).error(err instanceof Error ? err.stack ?? err.message : String(err));
    });
  }

  protected isEnded(): boolean {
    return this._isSent;
  }

  protected closeSignal(): AbortSignal | undefined {
    return this._req?.signal;
  }

  /**
   * True once a response has been sent, in which case the caller must do nothing: the
   * first response wins. Express throws here, which takes the process down when it
   * happens in a callback.
   */
  private alreadySent(): boolean {
    if (!this._isSent) return false;
    const env = this._app?.get("env");
    if (this._app && env !== "production" && env !== "test") {
      const path = this._req?.originalUrl.split("?")[0];
      (this._app.getLogger?.() ?? console).warn(`Response already sent for ${this._req?.method} ${path}`);
    }
    return true;
  }

  /** Complete the response. Goes through end(), which middleware such as express-session wraps. */
  private complete(body: ResponseBody): void {
    if (body instanceof Blob) {
      this.beforeHeaders();
      this._body = body;
      this._sent = true;
      return;
    }
    this.end(body ?? undefined);
  }

  /** The "on-headers" package replaces writeHead() to add headers at the last moment. */
  private beforeHeaders(): void {
    if (Object.hasOwn(this, "writeHead")) this.writeHead(this._statusCode);
  }

  /** Node compat: called by middleware that needs the headers to be final. */
  _implicitHeader(): void {
    this.writeHead(this._statusCode);
  }

  private headersMap(): Map<string, string> {
    if (this._headersMap === null) this._headersMap = new Map();
    return this._headersMap;
  }

  private multiHeaders(): Map<string, string[]> {
    if (this._multiHeaders === null) this._multiHeaders = new Map();
    return this._multiHeaders;
  }

  private headerKey(name: string): string {
    return name.toLowerCase();
  }

  hasHeader(name: string): boolean {
    const key = this.headerKey(name);
    return (this._headersMap?.has(key) ?? false) || (this._multiHeaders?.has(key) ?? false);
  }

  private toHeaders(): Headers | undefined {
    if (!this._headersMap && !this._multiHeaders) return undefined;

    const headers = new Headers();
    if (this._headersMap) {
      for (const [name, value] of this._headersMap) {
        headers.set(name, value);
      }
    }
    if (this._multiHeaders) {
      for (const [name, values] of this._multiHeaders) {
        for (const value of values) {
          headers.append(name, value);
        }
      }
    }

    return headers;
  }

  setApp(app: AppContext): void {
    this._app = app;
  }

  setAcceptHeader(accept: string | undefined): void {
    this._acceptHeader = accept;
  }

  setReq(req: BunRequest): void {
    this._req = req;
  }

  get req(): BunRequest | undefined {
    return this._req;
  }

  get app(): AppContext | undefined {
    return this._app;
  }

  get statusCode(): number {
    return this._statusCode;
  }

  set statusCode(code: number) {
    if (this.headersSent) return;
    const status = Number(code);
    if (!Number.isInteger(status) || ((status < 200 || status > 599) && status !== 101)) {
      throw new RangeError(`Invalid status code: ${code}`);
    }
    this._statusCode = status;
  }

  get headersSent(): boolean {
    return this._sent || this._streaming;
  }

  /** Node compat: true once the response is complete. */
  get finished(): boolean {
    return this._sent;
  }

  get writableEnded(): boolean {
    return this._sent;
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  set(name: string | Record<string, HeaderValue>, value?: HeaderValue): this {
    if (typeof name === "object") {
      for (const [k, v] of Object.entries(name)) this.setHeader(k, v);
    } else {
      this.setHeader(name, value!);
    }
    return this;
  }

  header(name: string | Record<string, HeaderValue>, value?: HeaderValue): this {
    return this.set(name as string, value!);
  }

  get(name: string): string | undefined {
    const value = this.getHeader(name);
    return Array.isArray(value) ? value.join(", ") : value;
  }

  /** Node compat: several Set-Cookie headers come back as an array. */
  getHeader(name: string): string | string[] | undefined {
    const key = this.headerKey(name);
    const single = this._headersMap?.get(key);
    const multi = this._multiHeaders?.get(key);
    if (multi) {
      const all = single === undefined ? [...multi] : [single, ...multi];
      return key === "set-cookie" ? all : all.join(", ");
    }
    if (single === undefined && key === "content-length" && this._sent && typeof this._body === "string") {
      return String(Buffer.byteLength(this._body)); // access logs read it on "finish"
    }
    return single;
  }

  setHeader(name: string, value: HeaderValue): this {
    if (!this.acceptsHeader(name, value)) return this;
    const key = this.headerKey(name);
    this._multiHeaders?.delete(key);
    if (Array.isArray(value)) {
      this._headersMap?.delete(key);
      this.multiHeaders().set(key, value.map(String));
    } else {
      this.headersMap().set(key, String(value));
    }
    return this;
  }

  /**
   * Throws for a header that cannot be sent, so that the handler's mistake reaches the error
   * handler. After the response is sent it is ignored instead: that response is still good.
   */
  private acceptsHeader(name: string, value: HeaderValue): boolean {
    const valid = HEADER_NAME.test(name) &&
      (Array.isArray(value) ? value.every((one) => HEADER_VALUE.test(String(one))) : HEADER_VALUE.test(String(value)));
    if (!valid && !this._sent) throw new TypeError(`Invalid character in header "${name}"`);
    return valid;
  }

  /** Internal: whether any header has been set. */
  get hasAnyHeader(): boolean {
    return Boolean(this._headersMap?.size || this._multiHeaders?.size);
  }

  removeHeader(name: string): void {
    const key = this.headerKey(name);
    this._headersMap?.delete(key);
    this._multiHeaders?.delete(key);
  }

  getHeaderNames(): string[] {
    return [...new Set([...(this._headersMap?.keys() ?? []), ...(this._multiHeaders?.keys() ?? [])])];
  }

  appendHeader(name: string, value: string | readonly string[]): this {
    return this.append(name, value);
  }

  append(name: string, value: string | readonly string[]): this {
    if (!this.acceptsHeader(name, value)) return this;
    const key = this.headerKey(name);
    const map = this.multiHeaders();
    map.set(key, (map.get(key) ?? []).concat(value));
    return this;
  }

  type(mimeType: string): this {
    // Express: shorthand like "json" → look up MIME type, full type "a/b" used as-is
    const resolved = mimeType.includes("/")
      ? mimeType
      : getMimeType("x." + mimeType);
    return this.setHeader("content-type", resolved);
  }

  contentType(type: string): this {
    return this.type(type);
  }

  vary(field: string | string[]): this {
    const fields = Array.isArray(field) ? field : [field];
    const existing = this.get("Vary");

    if (existing) {
      const existingFields = existing.split(",").map((f) => f.trim().toLowerCase());
      const newFields = fields.filter((f) => !existingFields.includes(f.toLowerCase()));
      if (newFields.length > 0) {
        this.setHeader("vary", `${existing}, ${newFields.join(", ")}`);
      }
    } else {
      this.setHeader("vary", fields.join(", "));
    }

    return this;
  }

  location(url: string): this {
    return this.setHeader("location", encodeUrl(url));
  }

  links(links: Record<string, string>): this {
    const linkHeader = Object.entries(links)
      .map(([rel, url]) => `<${url}>; rel="${rel}"`)
      .join(", ");
    return this.setHeader("link", linkHeader);
  }

  attachment(filename?: string): this {
    if (filename) {
      this.headersMap().set("content-disposition", `attachment; filename="${quoteFilename(filename)}"`);
      // Set Content-Type based on extension (Express behavior)
      const mimeType = getBaseMimeType(filename);
      if (mimeType && mimeType !== "application/octet-stream") {
        this.headersMap().set("content-type", mimeType);
      }
    } else {
      this.headersMap().set("content-disposition", "attachment");
    }
    return this;
  }

  json(data: unknown): this {
    if (this.alreadySent()) return this;
    const spaces = this._app?.get("json spaces") as number | undefined;
    // Keep a type the handler chose, such as "application/problem+json"
    const type = this._headersMap?.get("content-type");
    if (!type?.includes("json") || type === "application/json") {
      this.headersMap().set("content-type", "application/json; charset=utf-8");
    }
    this.complete(spaces ? JSON.stringify(data, null, spaces) : JSON.stringify(data));
    return this;
  }

  jsonp(data: unknown): void {
    if (this.alreadySent()) return;
    const callbackName = (this._app?.get("jsonp callback name") as string) ?? "callback";

    const spaces = this._app?.get("json spaces") as number | undefined;
    const replacer = this._app?.get("json replacer") as ((key: string, value: unknown) => unknown) | undefined;

    let body = replacer || spaces
      ? JSON.stringify(data, replacer, spaces)
      : JSON.stringify(data);

    let callback: string | undefined;
    const rawCallback = this._req?.query.get(callbackName) ?? undefined;
    if (rawCallback !== undefined) {
      callback = rawCallback;
    }

    if (!this.hasHeader("Content-Type")) {
      this.headersMap().set("x-content-type-options", "nosniff");
      this.headersMap().set("content-type", "application/json; charset=utf-8");
    }

    if (typeof callback === "string" && callback.length !== 0) {
      this.headersMap().set("x-content-type-options", "nosniff");
      this.headersMap().set("content-type", "text/javascript; charset=utf-8");

      callback = callback.replace(/[^\[\]\w$.]/g, "");

      if (callback && body !== undefined) {
        if (typeof body === "string") {
          body = body
            .replace(/\u2028/g, "\\u2028")
            .replace(/\u2029/g, "\\u2029");
        }

        body = `/**/ typeof ${callback} === 'function' && ${callback}(${body});`;
      } else if (!body) {
        body = "";
      }
    }

    this.complete(body ?? "");
  }

  send(body?: unknown): this {
    if (this.alreadySent()) return this;
    // Express auto-detection: object → json(), string → text/html, Buffer/Uint8Array → octet-stream
    if (body === undefined || body === null) {
      this.complete("");
      return this;
    }

    if (typeof body === "object" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer) && !(body instanceof Blob)) {
      // Object/array → delegate to json()
      this.json(body);
      return this;
    }

    if (typeof body === "string") {
      // Only set Content-Type if not already set
      if (!this.hasHeader("Content-Type")) {
        // Express sets text/html for strings
        this.headersMap().set("content-type", "text/html; charset=utf-8");
      }
    } else if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
      if (!this.hasHeader("Content-Type")) {
        this.headersMap().set("content-type", "application/octet-stream");
      }
      const len = body instanceof Uint8Array ? body.byteLength : body.byteLength;
      this.headersMap().set("content-length", String(len));
    }

    this.complete(body as ResponseBody);
    return this;
  }

  text(data: string): void {
    if (this.alreadySent()) return;
    this.headersMap().set("content-type", "text/plain");
    this.complete(data);
  }

  html(data: string): void {
    if (this.alreadySent()) return;
    this.headersMap().set("content-type", "text/html");
    this.complete(data);
  }

  sendStatus(code: number): void {
    if (this.alreadySent()) return;
    this.statusCode = code;
    this.headersMap().set("content-type", "text/plain; charset=utf-8");
    this.complete(STATUS_CODES[code] ?? String(code));
  }

  format(handlers: FormatHandlers): void {
    if (this.alreadySent()) return;
    const accept = this._acceptHeader ?? this._req?.get("accept") ?? "*/*";
    const types = Object.keys(handlers).filter((k) => k !== "default");

    // Map short types to full MIME types
    const typeMap: Record<string, string> = {
      html: "text/html",
      text: "text/plain",
      json: "application/json",
      xml: "application/xml",
    };

    // Find the best matching type
    for (const type of types) {
      const mimeType = typeMap[type] || type;
      if (accept.includes(mimeType) || accept.includes("*/*") || accept.includes(type)) {
        const handler = handlers[type];
        if (handler) {
          this.headersMap().set("content-type", mimeType);
          handler();
          return;
        }
      }
    }

    // Check for specific MIME type matches
    for (const type of types) {
      const mimeType = typeMap[type] || type;
      const acceptParts = accept.split(",").map((p) => p.trim().split(";")[0]);
      for (const acceptType of acceptParts) {
        if (acceptType === mimeType || acceptType === `${mimeType.split("/")[0]}/*`) {
          const handler = handlers[type];
          if (handler) {
            this.headersMap().set("content-type", mimeType);
            handler();
            return;
          }
        }
      }
    }

    // Fall back to default handler
    const defaultHandler = handlers["default"];
    if (defaultHandler) {
      defaultHandler();
      return;
    }

    // No acceptable format found
    this._statusCode = 406;
    this.complete("Not Acceptable");
  }

  redirect(urlOrStatus: string | number, url?: string): void {
    if (this.alreadySent()) return;
    if (typeof urlOrStatus === "number" && url) {
      this.statusCode = urlOrStatus;
      this.location(url);
    } else if (typeof urlOrStatus === "string") {
      this._statusCode = 302;
      this.location(urlOrStatus);
    }
    this.complete(null);
  }

  cookie(name: string, value: string | Record<string, unknown>, options: CookieOptions = {}): this {
    let strValue: string = typeof value === "object"
      ? "j:" + JSON.stringify(value)
      : String(value);

    if (options.signed) {
      const secret = this._req?.secret;
      if (!secret) {
        throw new Error(
          'cookieParser("secret") required for signed cookies — mount cookieParser before res.cookie({ signed: true })'
        );
      }
      strValue = "s:" + sign(strValue, secret);
    }

    let cookie = `${encodeURIComponent(name)}=${encodeURIComponent(strValue)}`;

    if (options.maxAge != null) {
      const maxAgeMs = options.maxAge;
      const maxAgeSec = Math.floor(maxAgeMs / 1000);
      cookie += `; Max-Age=${maxAgeSec}`;
      if (!options.expires) {
        cookie += `; Expires=${new Date(Date.now() + maxAgeMs).toUTCString()}`;
      }
    }
    if (options.expires) {
      cookie += `; Expires=${options.expires.toUTCString()}`;
    }
    assertCookieAttribute("path", options.path);
    assertCookieAttribute("domain", options.domain);
    cookie += `; Path=${options.path ?? "/"}`;
    if (options.domain) {
      cookie += `; Domain=${options.domain}`;
    }
    if (options.secure) {
      cookie += "; Secure";
    }
    if (options.httpOnly) {
      cookie += "; HttpOnly";
    }
    if (options.sameSite) {
      const sameSite =
        options.sameSite === true ? "Strict" : options.sameSite.charAt(0).toUpperCase() + options.sameSite.slice(1);
      cookie += `; SameSite=${sameSite}`;
    }

    this.append("Set-Cookie", cookie);
    return this;
  }

  clearCookie(name: string, options: CookieOptions = {}): this {
    const { maxAge: _dropped, ...rest } = options;
    return this.cookie(name, "", {
      ...rest,
      expires: new Date(0),
    });
  }

  sendFile(filePath: string, options?: SendFileOptions): Promise<void>;
  sendFile(filePath: string, callback: (err?: Error) => void): Promise<void>;
  sendFile(filePath: string, options: SendFileOptions, callback: (err?: Error) => void): Promise<void>;
  sendFile(
    filePath: string,
    optionsOrCallback?: SendFileOptions | ((err?: Error) => void),
    maybeCallback?: (err?: Error) => void
  ): Promise<void> {
    return this.reportUnused(this.sendFileNow(filePath, optionsOrCallback, maybeCallback));
  }

  private async sendFileNow(
    filePath: string,
    optionsOrCallback?: SendFileOptions | ((err?: Error) => void),
    maybeCallback?: (err?: Error) => void
  ): Promise<void> {
    if (this.alreadySent()) return;
    let options: SendFileOptions = {};
    let callback: ((err?: Error) => void) | undefined;

    if (typeof optionsOrCallback === "function") {
      callback = optionsOrCallback;
    } else if (optionsOrCallback) {
      options = optionsOrCallback;
      callback = maybeCallback;
    }

    try {
      let fullPath: string;
      let checked: string; // the part of the path the dotfiles option applies to

      if (options.root) {
        // `root` is a boundary: nothing outside it may be served, whatever filePath holds
        const root = resolve(options.root);
        const absolute = resolve(filePath);
        fullPath = isAbsolute(filePath) && isInside(root, absolute) ? absolute : resolve(join(root, filePath));
        if (filePath.includes("\0") || !isInside(root, fullPath)) {
          throw Object.assign(new Error("Forbidden"), { status: 403 });
        }
        checked = relative(root, fullPath);
      } else {
        fullPath = isAbsolute(filePath) ? filePath : join(process.cwd(), filePath);
        checked = isAbsolute(filePath) ? basename(filePath) : relative(process.cwd(), fullPath);
      }

      if (options.dotfiles !== "allow" && hasDotSegment(checked)) {
        if (options.dotfiles === "deny") {
          this._statusCode = 403;
          this.json({ error: "Forbidden" });
          if (callback) callback();
          return;
        }
        this._statusCode = 404;
        this.json({ error: "Not Found" });
        if (callback) callback();
        return;
      }

      if (!existsSync(fullPath)) {
        throw notFound(`ENOENT: no such file or directory, stat '${fullPath}'`);
      }

      const stat = statSync(fullPath);
      if (!stat.isFile()) {
        throw notFound(`ENOENT: not a file, stat '${fullPath}'`);
      }

      const fileSize = stat.size;
      const mimeType = getBaseMimeType(fullPath);
      this.headersMap().set("content-type", mimeType);

      // Add Accept-Ranges if acceptRanges !== false
      if (options.acceptRanges !== false) {
        this.headersMap().set("accept-ranges", "bytes");
      }

      // Add Last-Modified header if lastModified !== false
      if (options.lastModified !== false) {
        const file = Bun.file(fullPath);
        if (file.lastModified) {
          this.headersMap().set("last-modified", new Date(file.lastModified).toUTCString());
        }
      }

      // Add Cache-Control header if cacheControl !== false
      if (options.cacheControl !== false) {
        const maxAge = options.maxAge !== undefined ? Math.floor(options.maxAge / 1000) : 0;
        let cacheValue = `public, max-age=${maxAge}`;
        if (options.immutable) cacheValue += ", immutable";
        this.headersMap().set("cache-control", cacheValue);
      }

      if (options.headers) {
        for (const [key, value] of Object.entries(options.headers)) {
          this.setHeader(key, value);
        }
      }

      // Check for Range header
      const rangeHeader = this._req?.get("range");
      if (rangeHeader && fileSize > 0) {
        const index = rangeHeader.indexOf("=");
        if (index !== -1 && rangeHeader.slice(0, index) === "bytes") {
          const rangesStr = rangeHeader.slice(index + 1);
          const firstRange = rangesStr.split(",")[0]?.trim();

          if (firstRange) {
            const dashIndex = firstRange.indexOf("-");
            if (dashIndex !== -1) {
              const startStr = firstRange.slice(0, dashIndex);
              const endStr = firstRange.slice(dashIndex + 1);

              let start: number;
              let end: number;

              if (startStr === "") {
                const suffixLength = parseInt(endStr, 10);
                if (!isNaN(suffixLength) && suffixLength > 0) {
                  start = Math.max(0, fileSize - suffixLength);
                  end = fileSize - 1;
                } else {
                  start = 0;
                  end = fileSize - 1;
                }
              } else {
                start = parseInt(startStr, 10);
                end = endStr === "" ? fileSize - 1 : parseInt(endStr, 10);
              }

              if (!isNaN(start) && !isNaN(end) && start <= end && start < fileSize) {
                if (end >= fileSize) end = fileSize - 1;

                const file = Bun.file(fullPath);
                this._statusCode = 206;
                this.headersMap().set("content-range", `bytes ${start}-${end}/${fileSize}`);
                this.headersMap().set("content-length", String(end - start + 1));
                this.complete(await file.slice(start, end + 1).arrayBuffer());
                if (callback) callback();
                return;
              }

              // Unsatisfiable range
              this._statusCode = 416;
              this.headersMap().set("content-range", `bytes */${fileSize}`);
              this.complete(null);
              if (callback) callback();
              return;
            }
          }
        }
      }

      // No range or non-bytes range — send full file
      this.headersMap().set("content-length", String(fileSize));
      const file = Bun.file(fullPath);
      this.complete(await file.arrayBuffer());
      if (callback) callback();
    } catch (err) {
      if (callback) {
        callback(err instanceof Error ? err : new Error(String(err)));
      } else {
        throw err;
      }
    }
  }

  download(filePath: string, filename?: string, options?: SendFileOptions | ((err?: Error) => void), callback?: (err?: Error) => void): Promise<void> {
    return this.reportUnused(this.downloadNow(filePath, filename, options, callback));
  }

  private async downloadNow(filePath: string, filename?: string, options?: SendFileOptions | ((err?: Error) => void), callback?: (err?: Error) => void): Promise<void> {
    let downloadName: string;
    let opts: SendFileOptions = {};
    let cb: ((err?: Error) => void) | undefined;

    // Handle overloads: download(path), download(path, fn), download(path, name),
    // download(path, name, fn), download(path, name, opts, fn)
    if (typeof filename === "function") {
      cb = filename as unknown as (err?: Error) => void;
      downloadName = basename(filePath);
    } else if (typeof filename === "object" && filename !== null) {
      opts = filename as SendFileOptions;
      downloadName = basename(filePath);
    } else {
      downloadName = filename || basename(filePath);
      if (typeof options === "function") {
        cb = options;
      } else if (options) {
        opts = options;
        cb = callback;
      }
    }

    this.headersMap().set("content-disposition", `attachment; filename="${quoteFilename(downloadName)}"`);

    if (cb) {
      await this.sendFile(filePath, opts, cb);
    } else {
      await this.sendFile(filePath, opts);
    }
  }

  ok(data?: unknown): void {
    if (this.alreadySent()) return;
    this._statusCode = 200;
    if (data !== undefined) {
      this.json(data);
    } else {
      this.complete("");
    }
  }

  created(data?: unknown): void {
    if (this.alreadySent()) return;
    this._statusCode = 201;
    if (data !== undefined) {
      this.json(data);
    } else {
      this.complete("");
    }
  }

  noContent(): void {
    if (this.alreadySent()) return;
    this._statusCode = 204;
    this.complete(null);
  }

  badRequest(message = "Bad Request"): void {
    if (this.alreadySent()) return;
    this._statusCode = 400;
    this.json({ error: message });
  }

  unauthorized(message = "Unauthorized"): void {
    if (this.alreadySent()) return;
    this._statusCode = 401;
    this.json({ error: message });
  }

  forbidden(message = "Forbidden"): void {
    if (this.alreadySent()) return;
    this._statusCode = 403;
    this.json({ error: message });
  }

  notFound(message = "Not Found"): void {
    if (this.alreadySent()) return;
    this._statusCode = 404;
    this.json({ error: message });
  }

  /**
   * Initialize streaming mode and return the stream for the response.
   * Call this internally when write() is first called.
   */
  private _initStream(): void {
    if (this._streaming) return;

    this.beforeHeaders();
    this._streaming = true;

    // Create the stream with a stored controller
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        self._streamController = controller;
      },
      cancel() {
        self._streamController = null;
        self.announceClose();
      },
    });

    // Store the stream directly as a resolved promise
    this._streamPromise = Promise.resolve(stream);
    this.wakeRouter(); // the client gets the headers now, and chunks as they are written
  }

  /**
   * Write a chunk to the response stream (Express-compatible).
   * This enables streaming responses for large data.
   *
   * @example
   * app.get('/stream', (req, res) => {
   *   res.set('Content-Type', 'text/plain');
   *   res.write('Hello ');
   *   res.write('World');
   *   res.end('!');
   * });
   */
  write(chunk: string | Uint8Array | ArrayBuffer): boolean {
    if (this.alreadySent()) return false;

    this._initStream();

    if (!this._streamController) {
      return false;
    }

    let data: Uint8Array;
    if (typeof chunk === "string") {
      data = Buffer.from(chunk);
    } else if (chunk instanceof ArrayBuffer) {
      data = new Uint8Array(chunk);
    } else {
      data = chunk;
    }

    try {
      this._streamController.enqueue(data);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * End the response stream (Express-compatible).
   * Optionally write final data before closing.
   *
   * @example
   * res.end(); // Just close
   * res.end('Final chunk'); // Write and close
   */
  end(chunk?: string | Uint8Array | ArrayBuffer, encoding?: string | (() => void), callback?: () => void): void {
    // Handle overloads: end(), end(chunk), end(chunk, encoding), end(chunk, cb), end(chunk, encoding, cb)
    if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }

    if (this._sent) {
      if (callback) callback();
      return;
    }

    if (this._streaming) {
      // Write final chunk if provided
      if (chunk !== undefined) {
        this.write(chunk);
      }
      // Close the stream
      try {
        this._streamController?.close();
      } catch {
        // Stream may already be closed
      }
      this._sent = true;
    } else {
      this.beforeHeaders();
      this._body = chunk ?? null;
      this._sent = true;
    }

    if (callback) callback();
  }

  /**
   * Flush the response headers immediately (Express-compatible).
   * Useful for SSE or when you want headers sent before body.
   */
  flushHeaders(): void {
    if (!this._sent) this._initStream();
  }

  /** Internal: break off a stream that cannot be completed, so the client sees an error. */
  _abort(reason: unknown): void {
    try {
      this._streamController?.error(reason);
    } catch {
      // already closed
    }
    this._streamController = null;
    this._sent = true;
  }

  /**
   * Check if response is in streaming mode
   */
  isStreaming(): boolean {
    return this._streaming;
  }

  /**
   * Get the stream promise for streaming responses
   */
  getStream(): Promise<ReadableStream<Uint8Array>> | null {
    return this._streamPromise;
  }

  toResponse(): Response {
    let body: ResponseBody = this._body;

    // Auto-ETag: add weak ETag for 200 string-body responses when enabled (Express default)
    if (
      this._statusCode === 200 &&
      typeof body === "string" &&
      body.length > 0 &&
      !this.hasHeader("etag")
    ) {
      const etagSetting = this._app?.get("etag");
      if (etagSetting !== false) {
        this.headersMap().set("etag", generateBodyETag(body));
      }
    }

    // The client's copy is still good, so send the headers alone
    if (this._statusCode === 200 && this._req?.fresh) {
      this._statusCode = 304;
      this.removeHeader("content-type");
      this.removeHeader("content-length");
      this.removeHeader("transfer-encoding");
      body = null;
    }

    if (
      this._compressionEncoding &&
      typeof body === "string" &&
      body.length >= this._compressionThreshold
    ) {
      const contentType = this._headersMap?.get("content-type") || "";
      if (!this._compressionFilter || this._compressionFilter(contentType)) {
        const buf = Buffer.from(body, "utf-8");
        let compressed: Buffer;
        let encoding = this._compressionEncoding;

        if (encoding === "br" && buf.byteLength > BROTLI_SYNC_MAX_BYTES) {
          // Brotli's sync cost scales poorly with size and would block the
          // event loop for too long on large bodies — gzip is far cheaper.
          encoding = "gzip";
        }

        if (encoding === "br") {
          compressed = Buffer.from(brotliCompressSync(buf));
        } else if (encoding === "gzip") {
          compressed = Buffer.from(Bun.gzipSync(buf, { level: this._compressionLevel } as Parameters<typeof Bun.gzipSync>[1]));
        } else {
          compressed = Buffer.from(Bun.deflateSync(buf, { level: this._compressionLevel } as Parameters<typeof Bun.deflateSync>[1]));
        }

        body = compressed;
        this.headersMap().set("content-encoding", encoding);
        this.headersMap().set("content-length", String(compressed.byteLength));
        this.vary("Accept-Encoding");
      }
    }

    return new Response(body, {
      status: this._statusCode,
      statusText: this.customReason(),
      headers: this.toHeaders(),
    });
  }

  /**
   * Create a streaming response. Used internally by the router.
   */
  async toStreamingResponse(): Promise<Response> {
    if (!this._streaming || !this._streamPromise) {
      return this.toResponse();
    }

    const stream = await this._streamPromise;
    return new Response(stream, {
      status: this._statusCode,
      statusText: this.customReason(),
      headers: this.toHeaders(),
    });
  }

  getHeaders(): Headers {
    return this.toHeaders() ?? new Headers();
  }

  isSent(): boolean {
    return this._sent;
  }

  render(view: string, options?: RenderOptions, callback?: (err: Error | null, html?: string) => void): Promise<void> {
    return this.reportUnused(this.renderNow(view, options, callback));
  }

  private async renderNow(view: string, options?: RenderOptions, callback?: (err: Error | null, html?: string) => void): Promise<void> {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }

    const opts = options || {};

    if (!this._app) {
      const err = new Error("No app context available for render. Use BunWayApp instead of Router for template rendering.");
      if (callback) {
        callback(err);
        return;
      }
      throw err;
    }

    const viewEngine = this._app.get("view engine") as string | undefined;
    const viewsDir = this._app.get("views") as string || "./views";

    // Determine file extension
    let viewPath = view;
    let ext = extname(view);

    if (!ext && viewEngine) {
      ext = `.${viewEngine}`;
      viewPath = `${view}${ext}`;
    }

    if (!ext) {
      const err = new Error("No view engine specified and no file extension provided");
      if (callback) {
        callback(err);
        return;
      }
      throw err;
    }

    // Get the engine
    const engine = this._app.getEngine(ext);
    if (!engine) {
      const err = new Error(`No engine registered for extension "${ext}"`);
      if (callback) {
        callback(err);
        return;
      }
      throw err;
    }

    // Resolve view path
    const fullPath = resolve(viewsDir, viewPath);

    if (!existsSync(fullPath)) {
      const err = new Error(`View "${view}" not found at ${fullPath}`);
      if (callback) {
        callback(err);
        return;
      }
      throw err;
    }

    // Merge locals
    const renderOptions: Record<string, unknown> = {
      ...this._app.locals,
      ...this.locals,
      ...opts,
    };

    return new Promise((resolvePromise, rejectPromise) => {
      engine(fullPath, renderOptions, (err, html) => {
        if (err) {
          if (callback) {
            callback(err);
            resolvePromise();
            return;
          }
          rejectPromise(err);
          return;
        }

        if (html) {
          this.headersMap().set("content-type", "text/html");
          this.complete(html);
        }

        if (callback) {
          callback(null, html);
        }
        resolvePromise();
      });
    });
  }
}

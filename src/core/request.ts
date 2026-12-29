import { getPathname, getQueryString } from "../utils/url";
import { NodeRequest } from "./node-request";
import { headerView, type HeaderView } from "./header-view";
import { parseFlat, parseNested, Query, type NestedOptions } from "../utils/qs";
import type { Readable } from "node:stream";
import type { UploadedFile, AuthUser, QueryValues } from "../types";
import type { BunResponse } from "./response";
import type { Session, SessionData, SessionStore } from "../middleware/session";
import { charsetOf, decodeText, decompress } from "../utils/body";
import { compileRanges } from "../utils/ip";
import { negotiateAccept, negotiateSimple, languageMatch, typeIs } from "../utils/content-negotiation";

const DEFAULT_BODY_LIMIT = 1024 * 1024;
/** Compiled "trust proxy" lists. They come from settings, so there are only a few. */
const proxyRanges = new Map<string, (ip: string) => boolean>();

export type TrustProxyValue = boolean | number | string | string[] | ((ip: string, i: number) => boolean);

export interface BunWayLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  debug?(message: string, meta?: Record<string, unknown>): void;
}

export interface RequestAppContext {
  get(setting: string): unknown;
  getLogger(): BunWayLogger;
}

export interface RangeSpec {
  start: number;
  end: number;
}

export type RangeResult = RangeSpec[] & { type: string } | -1 | -2;

/** What is left of a body that other middleware listens to as well. */
function toWebStream(stream: Readable): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      if (stream.readableEnded) return controller.close();
      stream.on("data", (chunk) => controller.enqueue(typeof chunk === "string" ? Buffer.from(chunk) : chunk));
      stream.once("end", () => controller.close());
      stream.once("error", (error) => controller.error(error));
    },
  });
}

function payloadTooLarge(): Error {
  return Object.assign(new Error("Payload Too Large"), { status: 413 });
}

export class BunRequest<P = Record<string, string>, B = any, Q = QueryValues> extends NodeRequest {
  private _original: Request;
  private _url: URL | null = null; // Lazy - only parsed when needed
  private _pathname: string; // Pre-computed or extracted
  private _search: string | null = null; // Set when middleware rewrites req.url
  private _method: string | null = null;
  private _params: Record<string, string> = {};
  private _body: unknown = undefined;
  private _rawBody: Uint8Array | null = null;
  private _bodyParsed = false;
  private _cookies: Record<string, string> | null = null;
  private _signedCookies: Record<string, string | false> = {};
  private _app?: RequestAppContext;
  private _secret: string | undefined = undefined;
  private _socketIp: string | null = null;
  private _file: UploadedFile | null = null;
  private _files: UploadedFile[] | Record<string, UploadedFile[]> | null = null;
  private _res?: BunResponse;
  private _headers: HeaderView | null = null;
  private _queryObj: Query | null = null;
  private _acceptCache: Map<string, string | false> | null = null;
  private _acceptCharsetCache: Map<string, string | false> | null = null;
  private _acceptEncodingCache: Map<string, string | false> | null = null;
  private _acceptLanguageCache: Map<string, string | false> | null = null;

  locals: Record<string, any> = {};
  timedout: boolean = false;
  private _baseUrl: string = "";

  // Populated by session() middleware
  declare session: Session & SessionData;
  declare sessionID: string;
  declare sessionStore: SessionStore;
  // Populated by jwt(), passport.initialize(), or any auth middleware
  declare user: AuthUser | undefined;
  // express-jwt compatibility alias — same reference as req.user
  declare auth: AuthUser | undefined;
  // Populated by passport.initialize()
  declare isAuthenticated: () => boolean;
  declare isUnauthenticated: () => boolean;
  declare login: (user: AuthUser, options?: Record<string, unknown>) => Promise<void>;
  declare logout: (options?: Record<string, unknown>) => Promise<void>;
  // Populated by requestId() middleware
  declare id: string;
  /** Added by the detectLanguage() middleware. */
  declare language: string;
  // Populated by csrf() middleware
  declare csrfToken: () => string;

  get secret(): string | undefined {
    return this._secret;
  }

  set secret(value: string | undefined) {
    this._secret = value;
  }

  /**
   * Create a new BunRequest.
   * @param original - The original Request object
   * @param pathname - Optional pre-computed pathname (avoids URL parsing)
   */
  constructor(original: Request, pathname?: string) {
    super();
    this._original = original;
    // Use pre-computed pathname if provided, otherwise extract lazily
    this._pathname = pathname ?? getPathname(original.url);
  }

  /**
   * Get the parsed URL object (lazy initialization)
   */
  private get parsedUrl(): URL {
    if (this._url === null) {
      this._url = new URL(this._original.url);
    }
    return this._url;
  }

  /**
   * Set the direct socket IP address (from Bun.serve's server.requestIP).
   * This should be called by the server when creating the request.
   */
  setSocketIp(ip: string | null): void {
    this._socketIp = ip;
  }

  setBaseUrl(baseUrl: string): void {
    this._baseUrl = baseUrl;
  }

  setApp(app: RequestAppContext): void {
    this._app = app;
  }

  setRes(res: BunResponse): void {
    this._res = res;
  }

  get app(): RequestAppContext | undefined {
    return this._app;
  }

  get res(): BunResponse | undefined {
    return this._res;
  }

  private getTrustProxy(): TrustProxyValue {
    return (this._app?.get("trust proxy") as TrustProxyValue) ?? false;
  }

  private shouldTrustProxy(ip: string, hopIndex: number): boolean {
    const trust = this.getTrustProxy();

    if (trust === false) return false;
    if (trust === true) return true;

    if (typeof trust === "number") {
      return hopIndex < trust;
    }

    if (typeof trust === "string") {
      return this.matchesProxyIp(ip, [trust]);
    }

    if (Array.isArray(trust)) {
      return this.matchesProxyIp(ip, trust);
    }

    if (typeof trust === "function") {
      return trust(ip, hopIndex);
    }

    return false;
  }

  private matchesProxyIp(ip: string, trusted: string[]): boolean {
    const key = trusted.join();
    let matches = proxyRanges.get(key);
    if (!matches) {
      // As in Express, a string may hold a list. An entry that is no address matches nothing.
      const entries = trusted.flatMap((entry) => entry.split(",")).map((entry) => entry.trim());
      const compiled = entries.map((entry) => compileRanges([entry]) ?? (() => false));
      matches = (one) => compiled.some((test) => test(one));
      proxyRanges.set(key, matches);
    }
    return matches(ip);
  }

  /**
   * Whether the peer that opened the connection is a trusted proxy (hop 0). Its
   * X-Forwarded-* headers mean nothing otherwise. With no known peer address (unix
   * socket, or app.handle() called directly) any enabled "trust proxy" accepts it.
   */
  private trustsPeer(): boolean {
    if (this.getTrustProxy() === false) return false;
    return this._socketIp === null || this.shouldTrustProxy(this._socketIp, 0);
  }

  /**
   * X-Forwarded-For from the nearest hop outwards, ending at the first untrusted
   * address: that one is the client, and anything beyond it is the client's own claim.
   */
  private forwardedChain(): string[] {
    if (!this.trustsPeer()) return [];
    const forwarded = this.get("x-forwarded-for");
    if (!forwarded) return [];

    const chain: string[] = [];
    const hops = forwarded.split(",").map((ip) => ip.trim()).filter(Boolean).reverse();
    for (const [i, ip] of hops.entries()) {
      chain.push(ip);
      if (!this.shouldTrustProxy(ip, i + 1)) break; // hop 0 is the socket peer
    }
    return chain;
  }

  get method(): string {
    return this._method ?? this._original.method;
  }

  set method(value: string) {
    this._method = value;
  }

  get url(): string {
    // Express: req.url is relative to the mount point (prefix stripped)
    return this._pathname + this.search;
  }

  /** Rewriting the URL in middleware changes which routes match from here on. */
  set url(value: string) {
    const query = value.indexOf("?");
    this._pathname = (query === -1 ? value : value.slice(0, query)) || "/";
    this._search = query === -1 ? "" : value.slice(query);
    this._queryObj = null;
  }

  private get search(): string {
    if (this._search !== null) return this._search;
    const query = getQueryString(this._original.url);
    return query && "?" + query;
  }

  /** Aborted when the client disconnects. */
  get signal(): AbortSignal {
    return this._original.signal;
  }

  get path(): string {
    return this._pathname;
  }

  get pathname(): string {
    return this._pathname;
  }

  /** Internal: the router points this at the part of the path a mounted router sees. */
  set pathname(value: string) {
    this._pathname = value;
  }

  get originalUrl(): string {
    const query = getQueryString(this._original.url);
    return getPathname(this._original.url) + (query && "?" + query);
  }

  get baseUrl(): string {
    return this._baseUrl;
  }

  /** The query parameters. Repeated ones are arrays, and get(), getAll() and has() work too. */
  get query(): Q {
    if (this._queryObj === null) {
      const parser = this._app?.get("query parser");
      const search = this.search.slice(1);
      this._queryObj = new Query(
        typeof parser === "function" ? parser(search) : parser === "extended" ? parseNested(search) : parseFlat(search)
      );
    }
    return this._queryObj as Q;
  }

  set query(value: any) {
    this._queryObj = value instanceof Query ? value : new Query(value);
  }

  /** Request headers, as properties (`req.headers.authorization`) or with the Headers methods. */
  get headers(): HeaderView {
    return (this._headers ??= headerView(this._original.headers));
  }

  /** Decoded values. A `*name` wildcard gives an array of segments. */
  get params(): P {
    return this._params as P;
  }

  set params(value: any) {
    this._params = value;
  }

  get body(): B {
    return this._body as B;
  }

  set body(value: any) {
    this._body = value;
    this._bodyParsed = true;
  }

  /** The Host header, with the port if it has one. */
  get host(): string {
    const forwarded = this.trustsPeer() && this.get("x-forwarded-host")?.split(",")[0]!.trim();
    return forwarded || (this.get("host") ?? this.parsedUrl.host);
  }

  get hostname(): string {
    const forwarded = this.trustsPeer() && this.get("x-forwarded-host")?.split(",")[0]!.trim();
    return forwarded ? forwarded.replace(/:\d+$/, "") : this.parsedUrl.hostname;
  }

  get subdomains(): string[] {
    const hostname = this.hostname;
    // Skip IP addresses
    if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname === "localhost") {
      return [];
    }
    const parts = hostname.split(".");
    // Remove TLD and domain (last 2 parts typically)
    // e.g., "foo.bar.example.com" -> ["bar", "foo"]
    if (parts.length <= 2) return [];
    return parts.slice(0, -2).reverse();
  }

  set baseUrl(value: string) {
    this._baseUrl = value;
  }

  private _route: { path: string; method: string } | null = null;
  get route(): { path: string; method: string } | null {
    return this._route;
  }

  set route(value: { path: string; method: string } | null) {
    this._route = value;
  }

  get protocol(): string {
    if (this.trustsPeer()) {
      const proto = this.get("x-forwarded-proto");
      if (proto) {
        return proto.split(",")[0]!.trim();
      }
    }
    return this.parsedUrl.protocol.replace(":", "");
  }

  get secure(): boolean {
    return this.protocol === "https";
  }

  get fresh(): boolean {
    const method = this.method;
    const statusCode = this._res?.statusCode ?? 0;

    if (method !== "GET" && method !== "HEAD") return false;

    if (statusCode < 200 || (statusCode >= 300 && statusCode !== 304)) return false;

    const ifNoneMatch = this.get("if-none-match");
    const ifModifiedSince = this.get("if-modified-since");

    if (!ifNoneMatch && !ifModifiedSince) return false;

    const cacheControl = this.get("cache-control");
    if (cacheControl && /(?:^|,)\s*?no-cache\s*?(?:,|$)/.test(cacheControl)) return false;

    if (ifNoneMatch) {
      if (ifNoneMatch.trim() === "*") return true;

      const etag = this._res?.get("etag");
      if (!etag) return false;

      const tags = ifNoneMatch.split(",").map(t => t.trim());
      const normalizedEtag = etag.replace(/^W\//, "");
      return tags.some(t => {
        const normalized = t.replace(/^W\//, "");
        return normalized === normalizedEtag;
      });
    }

    if (ifModifiedSince) {
      const lastModified = this._res?.get("last-modified");
      if (!lastModified) return false;

      const clientDate = Date.parse(ifModifiedSince);
      const serverDate = Date.parse(lastModified);
      if (isNaN(clientDate) || isNaN(serverDate)) return false;

      return serverDate <= clientDate;
    }

    return false;
  }

  get stale(): boolean {
    return !this.fresh;
  }

  get ip(): string {
    return this.forwardedChain().at(-1) ?? this._socketIp ?? "127.0.0.1";
  }

  get ips(): string[] {
    return this.forwardedChain().reverse();
  }

  get xhr(): boolean {
    const requested = this.get("x-requested-with");
    return requested?.toLowerCase() === "xmlhttprequest";
  }

  get original(): Request {
    return this._original;
  }

  get cookies(): Record<string, string> {
    if (this._cookies === null) {
      this._cookies = this.parseCookies();
    }
    return this._cookies;
  }

  set cookies(value: Record<string, string>) {
    this._cookies = value;
  }

  get signedCookies(): Record<string, string | false> {
    return this._signedCookies;
  }

  set signedCookies(value: Record<string, string | false>) {
    this._signedCookies = value;
  }

  get file(): UploadedFile | null {
    return this._file;
  }

  set file(value: UploadedFile | null) {
    this._file = value;
  }

  get files(): UploadedFile[] | Record<string, UploadedFile[]> | null {
    return this._files;
  }

  set files(value: UploadedFile[] | Record<string, UploadedFile[]> | null) {
    this._files = value;
  }

  private parseCookies(): Record<string, string> {
    const cookieHeader = this.get("cookie");
    if (!cookieHeader) return {};

    const cookies: Record<string, string> = {};
    const pairs = cookieHeader.split(";");

    for (const pair of pairs) {
      const idx = pair.indexOf("=");
      if (idx === -1) continue;

      const key = pair.slice(0, idx).trim();
      let value = pair.slice(idx + 1).trim();

      if (value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
      }

      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        cookies[key] = value;
      }
    }

    return cookies;
  }

  param(name: string): string | undefined {
    // Express order: params → body → query
    if (this._params[name] !== undefined) return this._params[name];
    if (this._bodyParsed && this._body && typeof this._body === "object" && !Array.isArray(this._body)) {
      const bodyVal = (this._body as Record<string, unknown>)[name];
      if (bodyVal !== undefined && bodyVal !== null) return String(bodyVal);
    }
    return (this.query as QueryValues).get(name) ?? undefined;
  }

  get(header: string): string | undefined {
    return this._original.headers.get(header) ?? undefined;
  }

  header(name: string): string | undefined {
    return this.get(name);
  }

  is(...types: string[]): string | false {
    return typeIs(this.get("content-type"), types);
  }

  accepts(...types: string[]): string | false {
    const key = types.join("\x00");
    if (this._acceptCache) {
      const hit = this._acceptCache.get(key);
      if (hit !== undefined) return hit;
    } else {
      this._acceptCache = new Map();
    }
    const result = negotiateAccept(this._original.headers.get("accept") ?? undefined, types);
    this._acceptCache.set(key, result);
    return result;
  }

  acceptsCharsets(...charsets: string[]): string | false {
    const key = charsets.join("\x00");
    if (this._acceptCharsetCache) {
      const hit = this._acceptCharsetCache.get(key);
      if (hit !== undefined) return hit;
    } else {
      this._acceptCharsetCache = new Map();
    }
    const result = negotiateSimple(this._original.headers.get("accept-charset") ?? undefined, charsets);
    this._acceptCharsetCache.set(key, result);
    return result;
  }

  acceptsEncodings(...encodings: string[]): string | false {
    const key = encodings.join("\x00");
    if (this._acceptEncodingCache) {
      const hit = this._acceptEncodingCache.get(key);
      if (hit !== undefined) return hit;
    } else {
      this._acceptEncodingCache = new Map();
    }
    const result = negotiateSimple(this._original.headers.get("accept-encoding") ?? undefined, encodings);
    this._acceptEncodingCache.set(key, result);
    return result;
  }

  acceptsLanguages(...languages: string[]): string | false {
    const key = languages.join("\x00");
    if (this._acceptLanguageCache) {
      const hit = this._acceptLanguageCache.get(key);
      if (hit !== undefined) return hit;
    } else {
      this._acceptLanguageCache = new Map();
    }
    const result = negotiateSimple(this._original.headers.get("accept-language") ?? undefined, languages, languageMatch);
    this._acceptLanguageCache.set(key, result);
    return result;
  }

  range(size: number, options?: { combine?: boolean }): RangeResult | undefined {
    const rangeHeader = this.get("range");
    if (!rangeHeader) return undefined;

    const index = rangeHeader.indexOf("=");
    if (index === -1) return -2;

    const type = rangeHeader.slice(0, index);
    const rangesStr = rangeHeader.slice(index + 1);
    const parts = rangesStr.split(",");
    const ranges: Array<{ start: number; end: number }> = [];

    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      const dashIndex = trimmed.indexOf("-");
      if (dashIndex === -1) continue;

      const startStr = trimmed.slice(0, dashIndex);
      const endStr = trimmed.slice(dashIndex + 1);

      let start: number;
      let end: number;

      if (startStr === "") {
        const suffixLength = parseInt(endStr, 10);
        if (isNaN(suffixLength) || suffixLength <= 0) continue;
        start = size - suffixLength;
        end = size - 1;
      } else {
        start = parseInt(startStr, 10);
        if (isNaN(start)) continue;

        if (endStr === "") {
          end = size - 1;
        } else {
          end = parseInt(endStr, 10);
          if (isNaN(end)) continue;
        }
      }

      if (end > size - 1) end = size - 1;

      if (start > end || start < 0) continue;

      ranges.push({ start, end });
    }

    if (ranges.length === 0) return -1;

    if (options?.combine && ranges.length > 1) {
      ranges.sort((a, b) => a.start - b.start);
      const combined: Array<{ start: number; end: number }> = [ranges[0]!];
      for (let i = 1; i < ranges.length; i++) {
        const current = ranges[i]!;
        const last = combined[combined.length - 1]!;
        if (current.start <= last.end + 1) {
          last.end = Math.max(last.end, current.end);
        } else {
          combined.push(current);
        }
      }
      const result = combined as RangeSpec[] & { type: string };
      result.type = type;
      return result;
    }

    const result = ranges as RangeSpec[] & { type: string };
    result.type = type;
    return result;
  }

  protected peerIp(): string {
    return this._socketIp ?? "127.0.0.1";
  }

  protected bodyTaken(): boolean {
    return this._rawBody !== null || this._original.bodyUsed;
  }

  isBodyParsed(): boolean {
    return this._bodyParsed;
  }

  /**
   * Read the request body. With `limit`, a larger body is rejected with a 413 as soon
   * as that is known, rather than after all of it has been buffered.
   */
  async rawBody(limit = Infinity): Promise<Uint8Array> {
    if (!this._rawBody) {
      const length = this.get("content-length");
      if (length !== undefined && Number(length) > limit) throw payloadTooLarge();

      const stream = (this.streaming && toWebStream(this.streaming)) ?? this._original.body;
      if (!this.streaming && (limit === Infinity || length !== undefined || !stream)) {
        this._rawBody = await this._original.bytes();
      } else {
        // No declared length (chunked): count while reading
        const chunks: Uint8Array[] = [];
        let size = 0;
        const reader = stream!.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > limit) {
            await reader.cancel().catch(() => {});
            throw payloadTooLarge();
          }
          chunks.push(value);
        }
        this._rawBody = new Uint8Array(Buffer.concat(chunks));
      }
    }
    if (this._rawBody.byteLength > limit) throw payloadTooLarge();
    return this._rawBody;
  }

  async rawText(): Promise<string> {
    return decodeText(await this.rawBody());
  }

  /** The body after Content-Encoding is undone, for the body parsers. */
  private async readBody(limit: number, options: ReadOptions): Promise<Uint8Array> {
    const raw = await BunRequest.prototype.rawBody.call(this, limit); // verify() callbacks like to replace req.rawBody
    const bytes = await decompress(raw, this.get("content-encoding"), limit, options.inflate);
    await options.verify?.(bytes);
    return bytes;
  }

  private async readText(limit: number, options: ReadOptions): Promise<string> {
    const charset = charsetOf(this.get("content-type")) ?? options.defaultCharset?.toLowerCase() ?? "utf-8";
    if (options.charsets && !options.charsets.test(charset)) {
      throw Object.assign(new Error(`Unsupported charset "${charset}"`), { status: 415 });
    }
    return decodeText(await this.readBody(limit, options), charset);
  }

  async parseJson(limit = DEFAULT_BODY_LIMIT, options: JsonReadOptions = {}): Promise<unknown> {
    if (this._bodyParsed) return this._body;
    const text = await this.readText(limit, { ...options, charsets: /^utf-/ });
    if (!text) {
      this.body = {};
      return this._body;
    }
    if (options.strict && !/^[\x20\t\n\r]*[[{]/.test(text)) {
      throw Object.assign(new Error("Invalid JSON: expected an object or an array"), { status: 400, type: "JsonParseError" });
    }
    try {
      this.body = options.reviver ? JSON.parse(text, options.reviver) : JSON.parse(text);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      throw Object.assign(new Error("Invalid JSON: " + err.message), { status: 400, type: "JsonParseError" });
    }
    return this._body;
  }

  async parseUrlencoded(
    limit = DEFAULT_BODY_LIMIT,
    options: NestedOptions & ReadOptions & { extended?: boolean } = {}
  ): Promise<Record<string, unknown>> {
    if (this._bodyParsed) return this._body as Record<string, unknown>;
    const text = await this.readText(limit, options);
    this.body = options.extended ? parseNested(text, options) : parseFlat(text, options.parameterLimit ?? 1000);
    return this._body as Record<string, unknown>;
  }

  async parseText(limit = DEFAULT_BODY_LIMIT, options: ReadOptions = {}): Promise<string> {
    if (this._bodyParsed) return this._body as string;
    this.body = await this.readText(limit, options);
    return this._body as string;
  }

  /** Internal: the body as bytes, for raw(). */
  async parseRaw(limit = DEFAULT_BODY_LIMIT, options: ReadOptions = {}): Promise<Buffer> {
    if (!this._bodyParsed) this.body = Buffer.from(await this.readBody(limit, options));
    return this._body as Buffer;
  }
}

/** How a body parser reads the body. */
export interface ReadOptions {
  /** False: refuse compressed bodies with a 415. */
  inflate?: boolean;
  /** Called with the body before it is parsed. */
  verify?: (bytes: Uint8Array) => unknown;
  /** Used when the client names no charset. Default: "utf-8". */
  defaultCharset?: string;
  /** Internal: charsets this parser accepts. */
  charsets?: RegExp;
}

export interface JsonReadOptions extends ReadOptions {
  strict?: boolean;
  reviver?: (this: any, key: string, value: any) => any;
}

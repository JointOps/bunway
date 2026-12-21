import type { UploadedFile, AuthUser } from "../types";
import type { BunResponse } from "./response";
import type { Session, SessionData, SessionStore } from "../middleware/session";
import { negotiateAccept, negotiateSimple, languageMatch, typeIs } from "../utils/content-negotiation";

const DEFAULT_BODY_LIMIT = 1024 * 1024;

function payloadTooLarge(): Error {
  return Object.assign(new Error("Payload Too Large"), { status: 413 });
}
const _decoder = new TextDecoder();

/**
 * Parse an IPv4 address into a 32-bit integer.
 * @returns The integer representation, or null if invalid
 */
function parseIPv4(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;

  let result = 0;
  for (const part of parts) {
    const num = parseInt(part, 10);
    if (isNaN(num) || num < 0 || num > 255) return null;
    result = (result << 8) | num;
  }
  return result >>> 0; // Convert to unsigned 32-bit
}

/**
 * Check if an IPv4 address is within a CIDR range.
 * @param ip - The IP address to check
 * @param cidr - The CIDR notation (e.g., "192.168.1.0/24")
 * @returns true if IP is within the range
 */
function isIPv4InCIDR(ip: string, cidr: string): boolean {
  const [subnet, bitsStr] = cidr.split("/");
  if (!subnet || !bitsStr) return false;

  const bits = parseInt(bitsStr, 10);
  if (isNaN(bits) || bits < 0 || bits > 32) return false;

  const ipNum = parseIPv4(ip);
  const subnetNum = parseIPv4(subnet);
  if (ipNum === null || subnetNum === null) return false;

  // Create mask: e.g., /24 = 0xFFFFFF00
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;

  return (ipNum & mask) === (subnetNum & mask);
}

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

export class BunRequest {
  private _original: Request;
  private _url: URL | null = null; // Lazy - only parsed when needed
  private _pathname: string; // Pre-computed or extracted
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
  private _queryObj: (URLSearchParams & Record<string, string | string[]>) | null = null;
  private _acceptCache: Map<string, string | false> | null = null;
  private _acceptCharsetCache: Map<string, string | false> | null = null;
  private _acceptEncodingCache: Map<string, string | false> | null = null;
  private _acceptLanguageCache: Map<string, string | false> | null = null;

  locals: Record<string, unknown> = {};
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
    this._original = original;
    // Use pre-computed pathname if provided, otherwise extract lazily
    this._pathname = pathname ?? this.extractPathname(original.url);
  }

  /**
   * Fast pathname extraction without full URL parsing
   */
  private extractPathname(url: string): string {
    const protocolEnd = url.indexOf("://");
    let pathStart: number;

    if (protocolEnd !== -1) {
      pathStart = url.indexOf("/", protocolEnd + 3);
      if (pathStart === -1) return "/";
    } else {
      pathStart = url.indexOf("/");
      if (pathStart === -1) return "/";
    }

    let pathEnd = url.length;
    const queryIndex = url.indexOf("?", pathStart);
    if (queryIndex !== -1) pathEnd = queryIndex;
    const hashIndex = url.indexOf("#", pathStart);
    if (hashIndex !== -1 && hashIndex < pathEnd) pathEnd = hashIndex;

    return url.slice(pathStart, pathEnd) || "/";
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

  /** @internal Set the path as seen by the current router (mount prefix removed). */
  _setPath(path: string): void {
    this._pathname = path;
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
    for (const pattern of trusted) {
      if (pattern === "loopback" && (ip === "127.0.0.1" || ip === "::1" || ip.startsWith("127."))) {
        return true;
      }
      if (pattern === "linklocal" && (ip.startsWith("169.254.") || ip.startsWith("fe80:"))) {
        return true;
      }
      if (pattern === "uniquelocal" && (ip.startsWith("10.") || ip.startsWith("172.16.") || ip.startsWith("192.168.") || ip.startsWith("fc") || ip.startsWith("fd"))) {
        return true;
      }
      if (pattern === ip) {
        return true;
      }
      // Proper CIDR matching for IPv4 only — an IPv6 CIDR (e.g. "2001:db8::/32")
      // never matches here. Use an exact address or the loopback/linklocal/
      // uniquelocal keywords above for IPv6 ranges until this is implemented.
      if (pattern.includes("/") && isIPv4InCIDR(ip, pattern)) {
        return true;
      }
    }
    return false;
  }

  get method(): string {
    return this._original.method;
  }

  get url(): string {
    // Express: req.url is relative to the mount point (prefix stripped)
    return this._pathname + this.parsedUrl.search;
  }

  get path(): string {
    return this._pathname;
  }

  get pathname(): string {
    return this._pathname;
  }

  get originalUrl(): string {
    const parsed = this.parsedUrl;
    return parsed.pathname + parsed.search;
  }

  get baseUrl(): string {
    return this._baseUrl;
  }

  get query(): URLSearchParams & Record<string, string | string[]> {
    if (this._queryObj === null) {
      const params = this.parsedUrl.searchParams;
      const obj: Record<string, string | string[]> = {};
      // Express-style property access
      for (const key of new Set<string>(params.keys())) {
        const all = params.getAll(key);
        obj[key] = all.length === 1 ? all[0]! : all;
      }
      // Bind URLSearchParams methods so .get(), .has(), .toString(), iteration all work
      const methodNames = [
        "get", "getAll", "has", "set", "append", "delete", "keys", "values",
        "entries", "forEach", "toString", "sort",
      ] as const;
      for (const name of methodNames) {
        (obj as Record<string, unknown>)[name] = (params[name] as Function).bind(params);
      }
      // Enable for...of iteration
      (obj as Record<string | symbol, unknown>)[Symbol.iterator] = params[Symbol.iterator].bind(params);
      // Expose size if available
      Object.defineProperty(obj, "size", { get: () => params.size, enumerable: false });
      this._queryObj = obj as URLSearchParams & Record<string, string | string[]>;
    }
    return this._queryObj;
  }

  get headers(): Headers {
    return this._original.headers;
  }

  get params(): Record<string, string> {
    return this._params;
  }

  set params(value: Record<string, string>) {
    this._params = value;
  }

  get body(): unknown {
    return this._body;
  }

  set body(value: unknown) {
    this._body = value;
    this._bodyParsed = true;
  }

  get hostname(): string {
    return this.parsedUrl.hostname;
  }

  get subdomains(): string[] {
    const hostname = this.parsedUrl.hostname;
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
    const trust = this.getTrustProxy();
    if (trust !== false) {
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
    const trust = this.getTrustProxy();
    // Use socket IP as the default fallback (set by server via setSocketIp)
    const fallbackIp = this._socketIp || "127.0.0.1";

    // If trust proxy is disabled, return the direct socket IP
    if (trust === false) {
      return fallbackIp;
    }

    const forwarded = this.get("x-forwarded-for");
    if (!forwarded) {
      return fallbackIp;
    }

    const ips = forwarded.split(",").map((ip) => ip.trim());

    // Find the first untrusted IP (working backwards)
    for (let i = ips.length - 1; i >= 0; i--) {
      const ip = ips[i];
      if (ip && !this.shouldTrustProxy(ip, ips.length - 1 - i)) {
        return ip;
      }
    }

    // If all are trusted, return the leftmost (client)
    return ips[0] || fallbackIp;
  }

  get ips(): string[] {
    const trust = this.getTrustProxy();

    // If trust proxy is disabled, return empty array
    if (trust === false) {
      return [];
    }

    const forwarded = this.get("x-forwarded-for");
    if (!forwarded) return [];

    const allIps = forwarded.split(",").map((ip) => ip.trim());

    // Filter to only trusted IPs
    const trustedIps: string[] = [];
    for (let i = 0; i < allIps.length; i++) {
      const ip = allIps[i];
      if (ip && this.shouldTrustProxy(ip, allIps.length - 1 - i)) {
        trustedIps.push(ip);
      }
    }

    return trustedIps.length > 0 ? allIps : [];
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
    return this.parsedUrl.searchParams.get(name) ?? undefined;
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

  isBodyParsed(): boolean {
    return this._bodyParsed;
  }

  /**
   * Read the raw request body. With a `limit` (bytes), the request is rejected
   * with a 413 as soon as the limit is known to be exceeded: up front from a
   * declared Content-Length, or while streaming once enough bytes have arrived,
   * so an oversized body is never buffered in full.
   */
  async rawBody(limit = Infinity): Promise<Uint8Array> {
    if (this._rawBody) {
      if (this._rawBody.byteLength > limit) throw payloadTooLarge();
      return this._rawBody;
    }

    const declared = this._original.headers.get("content-length");
    if (declared !== null && Number(declared) > limit) throw payloadTooLarge();

    const stream = this._original.body;
    if (limit === Infinity || !stream || declared !== null) {
      const raw = new Uint8Array(await this._original.arrayBuffer());
      if (raw.byteLength > limit) throw payloadTooLarge();
      this._rawBody = raw;
      return raw;
    }

    // No Content-Length (e.g. chunked): read incrementally and stop at the limit.
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        reader.cancel().catch(() => {});
        throw payloadTooLarge();
      }
      chunks.push(value);
    }

    let raw: Uint8Array;
    if (chunks.length === 1) {
      raw = chunks[0]!;
    } else {
      raw = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        raw.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
    this._rawBody = raw;
    return raw;
  }

  async rawText(): Promise<string> {
    const raw = await this.rawBody();
    return _decoder.decode(raw);
  }

  async parseJson(limit = DEFAULT_BODY_LIMIT): Promise<unknown> {
    if (this._bodyParsed) return this._body;
    const raw = await this.rawBody(limit);
    const text = _decoder.decode(raw);
    if (!text) {
      this._body = {};
      this._bodyParsed = true;
      return this._body;
    }
    try {
      this._body = JSON.parse(text);
    } catch (err) {
      // Improve JSON parse error messages
      if (err instanceof SyntaxError) {
        // Try to extract position from error message
        const posMatch = err.message.match(/position (\d+)/i);
        const pos = posMatch && posMatch[1] ? parseInt(posMatch[1], 10) : null;

        let message = "Invalid JSON: " + err.message;

        // Add context around the error position
        if (pos !== null && pos < text.length) {
          const start = Math.max(0, pos - 20);
          const end = Math.min(text.length, pos + 20);
          const context = text.slice(start, end);
          const pointer = " ".repeat(Math.min(20, pos - start)) + "^";
          message += `\n  Near: "${context}"\n        ${pointer}`;
        }

        throw Object.assign(new Error(message), { status: 400, type: "JsonParseError" });
      }
      throw err;
    }
    this._bodyParsed = true;
    return this._body;
  }

  async parseUrlencoded(limit = DEFAULT_BODY_LIMIT): Promise<Record<string, string>> {
    if (this._bodyParsed) return this._body as Record<string, string>;
    const raw = await this.rawBody(limit);
    const text = _decoder.decode(raw);
    const params = new URLSearchParams(text);
    this._body = Object.fromEntries(params.entries());
    this._bodyParsed = true;
    return this._body as Record<string, string>;
  }

  async parseText(limit = DEFAULT_BODY_LIMIT): Promise<string> {
    if (this._bodyParsed) return this._body as string;
    const raw = await this.rawBody(limit);
    this._body = _decoder.decode(raw);
    this._bodyParsed = true;
    return this._body as string;
  }
}

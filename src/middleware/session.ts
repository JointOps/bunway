import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import { generateSessionId, signSessionId, unsignSessionId } from "../utils/crypto";
import { createHash } from "crypto";
import { warnUnknownOptions } from "../utils/options";

/**
 * Extend this interface to add typed session data fields with full autocomplete.
 * @example
 * declare module "bunway" {
 *   interface SessionData {
 *     user: User;
 *     cart: CartItem[];
 *   }
 * }
 */
export interface SessionData {
  [key: string]: any;
}

export interface Session extends SessionData {
  id: string;
  cookie: SessionCookieData;
  regenerate(callback?: (err?: Error) => void): void;
  destroy(callback?: (err?: Error) => void): void;
  reload(callback?: (err?: Error) => void): void;
  save(callback?: (err?: Error) => void): void;
  touch(): void;
  flash(type: string, message?: string): string | string[] | undefined;
}

type SameSite = "strict" | "lax" | "none" | boolean;

/** Settings of this session's cookie. Changes are sent to the browser and kept with the session. */
export interface SessionCookieData {
  /** Milliseconds the session lasts, or null until the browser is closed. */
  maxAge?: number | null;
  /** The same as a date. `false` and null mean until the browser is closed. */
  expires?: Date | false | null;
  readonly originalMaxAge?: number | null;
  secure?: boolean;
  httpOnly?: boolean;
  path?: string;
  domain?: string;
  sameSite?: SameSite;
}

class SessionCookie implements SessionCookieData {
  originalMaxAge: number | null = null;
  private expiry: Date | null = null;
  declare secure: boolean;
  declare httpOnly: boolean;
  declare path: string;
  declare domain: string | undefined;
  declare sameSite: SameSite;

  constructor(maxAge: number | null, attributes: Pick<SessionCookieData, "secure" | "httpOnly" | "path" | "domain" | "sameSite">) {
    Object.assign(this, attributes);
    this.maxAge = maxAge;
  }

  get maxAge(): number | null {
    return this.originalMaxAge;
  }

  set maxAge(value: number | null | undefined) {
    this.originalMaxAge = value ?? null;
    this.renew();
  }

  get expires(): Date | null {
    return this.expiry;
  }

  set expires(value: Date | false | null | undefined) {
    this.expiry = value || null;
    this.originalMaxAge = value ? value.getTime() - Date.now() : null;
  }

  /** Count from now again. */
  renew(): void {
    this.expiry = this.originalMaxAge === null ? null : new Date(Date.now() + this.originalMaxAge);
  }

  /** What the browser would have to be told about. */
  get state(): string {
    return JSON.stringify([this.originalMaxAge, this.secure, this.httpOnly, this.path, this.domain, this.sameSite]);
  }
}

export interface SessionStore {
  get(sid: string): Promise<SessionData | null>;
  set(sid: string, session: SessionData, maxAge?: number): Promise<void>;
  destroy(sid: string): Promise<void>;
  touch?(sid: string, session: SessionData, maxAge?: number): Promise<void>;
  // Utility methods — optional, never called by session() core
  all?(): Promise<SessionData[]>;
  length?(): Promise<number>;
  clear?(): Promise<void>;
  // EventEmitter subset — optional, forwarded by fromExpressStore()
  on?(event: string, listener: (...args: any[]) => void): this;
  emit?(event: string, ...args: any[]): boolean;
}

export interface LegacySessionStore {
  get(sid: string, cb: (err: any, session?: SessionData | null) => void): void;
  set(sid: string, session: SessionData, cb?: (err?: any) => void): void;
  destroy(sid: string, cb?: (err?: any) => void): void;
  touch?(sid: string, session: SessionData, cb?: (err?: any) => void): void;
}

/** Stores for express-session read the lifetime from `session.cookie`. */
function withCookie(session: SessionData, maxAge?: number): SessionData {
  if (maxAge === undefined) return session;
  return { ...session, cookie: { originalMaxAge: maxAge, expires: new Date(Date.now() + maxAge), ...session.cookie } };
}

export function fromExpressStore(store: LegacySessionStore): SessionStore {
  const adapted: SessionStore = {
    get: (sid) =>
      new Promise((resolve, reject) =>
        store.get(sid, (err, session) => {
          if (err) reject(err);
          else resolve(session ?? null);
        })
      ),
    set: (sid, session, maxAge) =>
      new Promise((resolve, reject) =>
        store.set(sid, withCookie(session, maxAge), (err) => {
          if (err) reject(err);
          else resolve();
        })
      ),
    destroy: (sid) =>
      new Promise((resolve, reject) =>
        store.destroy(sid, (err) => {
          if (err) reject(err);
          else resolve();
        })
      ),
  };

  if (store.touch) {
    adapted.touch = (sid, session, maxAge) =>
      new Promise((resolve, reject) =>
        store.touch!(sid, withCookie(session, maxAge), (err) => {
          if (err) reject(err);
          else resolve();
        })
      );
  }

  if (typeof (store as any).on === "function") {
    adapted.on = function(this: SessionStore, event: string, listener: (...args: any[]) => void) {
      (store as any).on(event, listener);
      return this;
    };
  }
  if (typeof (store as any).emit === "function") {
    adapted.emit = (event: string, ...args: any[]) => (store as any).emit(event, ...args);
  }

  return adapted;
}

export interface SessionOptions {
  secret: string | string[];
  name?: string;
  /** The same as `name`. */
  key?: string;
  cookie?: {
    /** Milliseconds, or null for a cookie that ends with the browser session. Default: one day. */
    maxAge?: number | null;
    /** "auto": only on HTTPS connections. Default: false. */
    secure?: boolean | "auto";
    httpOnly?: boolean;
    path?: string;
    domain?: string;
    sameSite?: SameSite;
  };
  /** Whether X-Forwarded-Proto counts for `secure: "auto"`. Default: as the app's "trust proxy" says. */
  proxy?: boolean;
  /** What happens to the stored session when a handler sets req.session to null. Default: "keep". */
  unset?: "keep" | "destroy";
  store?: SessionStore;
  resave?: boolean;
  saveUninitialized?: boolean;
  rolling?: boolean;
  genid?: (req: BunRequest) => string;
}

const DEFAULT_MAX_AGE = 86_400_000;

function isSecure(req: BunRequest, proxy: boolean | undefined): boolean {
  if (proxy === undefined) return req.secure;
  if (new URL(req.original.url).protocol === "https:") return true;
  return proxy && req.get("x-forwarded-proto")?.split(",")[0]!.trim().toLowerCase() === "https";
}

function hashSession(data: SessionData): string {
  return createHash("sha1")
    .update(
      JSON.stringify(data, (key, val) =>
        key === "_flash" ? undefined : val
      )
    )
    .digest("hex");
}

export class MemoryStore implements SessionStore {
  private sessions = new Map<string, { data: SessionData; expires?: number; ttl?: number }>();

  constructor() {
    // Visitors who never return would otherwise stay in memory for good. The timer holds
    // the store weakly and stops once the store is gone.
    const store = new WeakRef(this);
    const timer = setInterval(() => {
      const live = store.deref();
      if (live) live.sweep();
      else clearInterval(timer);
    }, 60_000);
    timer.unref();
  }

  private sweep(): void {
    const now = Date.now();
    for (const [sid, entry] of this.sessions) {
      if (entry.expires && now > entry.expires) this.sessions.delete(sid);
    }
  }

  async get(sid: string): Promise<SessionData | null> {
    const entry = this.sessions.get(sid);
    if (!entry) return null;

    if (entry.expires && Date.now() > entry.expires) {
      this.sessions.delete(sid);
      return null;
    }

    return { ...entry.data };
  }

  async set(sid: string, session: SessionData, maxAge?: number): Promise<void> {
    const expires = maxAge ? Date.now() + maxAge : undefined;
    this.sessions.set(sid, { data: { ...session }, expires, ttl: maxAge });
  }

  async destroy(sid: string): Promise<void> {
    this.sessions.delete(sid);
  }

  async touch(sid: string, _session: SessionData): Promise<void> {
    const entry = this.sessions.get(sid);
    if (entry && entry.ttl) {
      entry.expires = Date.now() + entry.ttl;
    }
  }

  async all(): Promise<SessionData[]> {
    const now = Date.now();
    const result: SessionData[] = [];
    for (const entry of this.sessions.values()) {
      if (!entry.expires || now <= entry.expires) {
        result.push({ ...entry.data });
      }
    }
    return result;
  }

  async length(): Promise<number> {
    const now = Date.now();
    let count = 0;
    for (const entry of this.sessions.values()) {
      if (!entry.expires || now <= entry.expires) count++;
    }
    return count;
  }

  async clear(): Promise<void> {
    this.sessions.clear();
  }

  get size(): number {
    return this.sessions.size;
  }
}

export interface FileStoreOptions {
  path: string;
  ttl?: number;
}

export class FileStore implements SessionStore {
  private path: string;
  private ttl: number;

  constructor(options: FileStoreOptions) {
    this.path = options.path;
    this.ttl = options.ttl ?? 86400000; // 24 hours default
  }

  private getFilePath(sid: string): string {
    // Sanitize session ID to prevent directory traversal
    const safeSid = sid.replace(/[^a-zA-Z0-9-]/g, "");
    return `${this.path}/${safeSid}.json`;
  }

  async get(sid: string): Promise<SessionData | null> {
    try {
      const filePath = this.getFilePath(sid);
      const file = Bun.file(filePath);

      if (!(await file.exists())) {
        return null;
      }

      const content = await file.json() as { data: SessionData; expires?: number };

      if (content.expires && Date.now() > content.expires) {
        await this.destroy(sid);
        return null;
      }

      return content.data;
    } catch {
      return null;
    }
  }

  async set(sid: string, session: SessionData, maxAge?: number): Promise<void> {
    const filePath = this.getFilePath(sid);
    const ttl = maxAge ?? this.ttl;
    const expires = Date.now() + ttl;
    await Bun.write(filePath, JSON.stringify({ data: session, expires, ttl }));
  }

  async destroy(sid: string): Promise<void> {
    try {
      const filePath = this.getFilePath(sid);
      const file = Bun.file(filePath);

      if (await file.exists()) {
        const fs = await import("fs/promises");
        await fs.unlink(filePath);
      }
    } catch {
      // Ignore errors during deletion
    }
  }

  async touch(sid: string, session: SessionData): Promise<void> {
    const filePath = this.getFilePath(sid);
    try {
      const file = Bun.file(filePath);
      if (!(await file.exists())) return;
      const content = await file.json() as { data: SessionData; expires?: number; ttl?: number };
      if (content.expires && Date.now() > content.expires) {
        await this.destroy(sid);
        return;
      }
      const originalTtl = content.ttl ?? this.ttl;
      await this.set(sid, session, originalTtl);
    } catch {
      // Ignore — session may have been deleted concurrently
    }
  }

  async clear(): Promise<void> {
    try {
      const fs = await import("fs/promises");
      const files = await fs.readdir(this.path);

      for (const file of files) {
        if (file.endsWith(".json")) {
          await fs.unlink(`${this.path}/${file}`);
        }
      }
    } catch {
      // Ignore errors during clear
    }
  }

  async length(): Promise<number> {
    try {
      const fs = await import("fs/promises");
      const files = await fs.readdir(this.path);
      return files.filter((f) => f.endsWith(".json")).length;
    } catch {
      return 0;
    }
  }
}

function reportStoreError(req: BunRequest, err: unknown): void {
  const message = `session store error: ${err instanceof Error ? err.message : String(err)}`;
  if (req.app) req.app.getLogger().error(message);
  else console.error(message);
}

export function session(options: SessionOptions): Handler {
  warnUnknownOptions("session", options, {
    secret: 1, name: 1, key: 1, cookie: 1, store: 1, resave: 1, saveUninitialized: 1, rolling: 1, genid: 1, proxy: 1, unset: 1,
  });
  if (options.unset !== undefined && options.unset !== "keep" && options.unset !== "destroy") {
    throw new TypeError('session(): unset must be "keep" or "destroy"');
  }
  const {
    secret: secretOrSecrets,
    name = options.key ?? "connect.sid",
    cookie = {},
    store = new MemoryStore(),
    resave = true,
    saveUninitialized = true,
    rolling = false,
    genid = (_req: BunRequest) => generateSessionId(),
  } = options;

  if (store instanceof MemoryStore && process.env.NODE_ENV === "production") {
    console.warn(
      "Warning: bunway session() MemoryStore is not designed for production. " +
      "Sessions are lost at a restart and are not shared between processes. " +
      "Use a Redis, SQLite, or other persistent store instead."
    );
  }

  const secrets = Array.isArray(secretOrSecrets)
    ? secretOrSecrets
    : [secretOrSecrets];
  const secret = secrets[0]!;

  const cookieMaxAge = cookie.maxAge === undefined ? DEFAULT_MAX_AGE : cookie.maxAge;
  const cookiePrefix = `${encodeURIComponent(name)}=`;

  return async (req, res, next) => {
    let sessionId: string | null = null;
    let isNew = false;

    const cookieData = new SessionCookie(cookieMaxAge, {
      secure: cookie.secure === "auto" ? isSecure(req, options.proxy) : cookie.secure ?? false,
      httpOnly: cookie.httpOnly ?? true,
      path: cookie.path ?? "/",
      domain: cookie.domain,
      sameSite: cookie.sameSite ?? "lax",
    });
    const defaultLifetime = cookieData.originalMaxAge;
    // The store must forget the session some time, also when the browser decides when it ends
    const lifetime = () => cookieData.originalMaxAge ?? DEFAULT_MAX_AGE;

    const setCookie = (value: string, maxAge: number | null) => {
      const others = [res.getHeader("set-cookie") ?? []].flat().filter((one) => !one.startsWith(cookiePrefix));
      res.removeHeader("set-cookie");
      if (others.length > 0) res.append("set-cookie", others);
      const { secure, httpOnly, path, domain, sameSite } = cookieData;
      res.cookie(name, value, { maxAge: maxAge ?? undefined, secure, httpOnly, path, domain, sameSite });
    };
    const sendCookie = () => {
      sentState = cookieData.state;
      setCookie(signSessionId(sessionId!, secret), cookieData.originalMaxAge);
    };

    // req.cookies is lazy-parsed and cached by BunRequest — no re-parse needed
    const signedSid = req.cookies[name];
    if (signedSid) {
      const unsigned = unsignSessionId(signedSid, secrets);
      if (unsigned) {
        sessionId = unsigned;
      }
    }

    let sessionData: SessionData | null = null;

    if (sessionId) {
      try {
        sessionData = await store.get(sessionId);
      } catch (err) {
        return next(err);
      }
    }

    if (!sessionData) {
      sessionId = genid(req);
      sessionData = {};
      isNew = true;
    }

    const flashData: Record<string, string[]> = (sessionData._flash as Record<string, string[]>) || {};
    delete sessionData._flash;

    // A lifetime this session was given earlier
    const kept = (sessionData.cookie as SessionCookieData | undefined)?.originalMaxAge;
    if (kept === null || typeof kept === "number") cookieData.maxAge = kept;
    delete sessionData.cookie;
    let sentState = cookieData.state;

    const internalData: SessionData = sessionData;
    const originalHash = hashSession(internalData);
    let destroyed = false;
    let dirty = false;

    // Write queue to ensure session writes happen in order
    let pendingWrite: Promise<void> = Promise.resolve();

    const dataToStore = (): SessionData => {
      const data = { ...internalData };
      if (Object.keys(flashData).length > 0) data._flash = flashData;
      if (cookieData.originalMaxAge !== defaultLifetime) data.cookie = { originalMaxAge: cookieData.originalMaxAge, expires: cookieData.expires };
      return data;
    };

    const queueWrite = () => {
      if (destroyed) return;
      dirty = true;

      const data = dataToStore();
      const maxAge = lifetime();
      // Chain writes to ensure they complete in order. The rejection must be handled:
      // an unhandled one ends the process, so a store outage would take the app down.
      const sid = sessionId!;
      pendingWrite = pendingWrite
        .then(() => (destroyed ? undefined : store.set(sid, data, maxAge)))
        .catch((err) => reportStoreError(req, err));
    };

    const sess: Session = {
      id: sessionId!,
      cookie: cookieData,

      regenerate(callback?: (err?: Error) => void) {
        // Let queued writes land first, or they would recreate the session just destroyed
        pendingWrite.then(() => store.destroy(sessionId!)).then(() => {
          sessionId = genid(req);
          sess.id = sessionId;
          (req as any).sessionID = sessionId;
          Object.keys(internalData).forEach((k) => delete internalData[k]);
          isNew = true;
          sendCookie();
          return store.set(sessionId, {}, lifetime()).then(() => callback?.());
        })
          .catch((err: Error) => callback?.(err));
      },

      destroy(callback?: (err?: Error) => void): Promise<void> | void {
        destroyed = true;
        // A write under way must not bring the session back
        const promise = pendingWrite.then(() => store.destroy(sessionId!)).then(() => {
          setCookie("", 0);
          callback?.();
        });
        if (!callback) {
          return promise;
        }
        promise.catch((err: Error) => callback(err));
      },

      reload(callback?: (err?: Error) => void) {
        store.get(sessionId!).then((data) => {
          if (data) {
            Object.keys(internalData).forEach((k) => delete internalData[k]);
            const { cookie: _cookie, _flash, ...rest } = data;
            Object.assign(internalData, rest);
          }
          callback?.();
        }).catch((err: Error) => callback ? callback(err) : reportStoreError(req, err));
      },

      save(callback?: (err?: Error) => void) {
        store.set(sessionId!, dataToStore(), lifetime())
          .then(() => callback?.())
          .catch((err: Error) => callback ? callback(err) : reportStoreError(req, err));
      },

      touch() {
        cookieData.renew();
        if (store.touch) {
          store.touch(sessionId!, dataToStore(), lifetime()).catch((err) => reportStoreError(req, err));
        }
      },

      flash(type: string, message?: string): string | string[] | undefined {
        if (message === undefined) {
          const messages = flashData[type] || [];
          delete flashData[type];
          return messages.length === 1 ? messages[0] : messages.length > 0 ? messages : undefined;
        }

        if (!flashData[type]) {
          flashData[type] = [];
        }
        flashData[type].push(message);

        // Schedule debounced write
        queueWrite();

        return undefined;
      },
    };

    const handler: ProxyHandler<Session> = {
      get(target, prop) {
        if (prop in target) {
          return (target as any)[prop];
        }
        return internalData[prop as string];
      },
      set(target, prop, value) {
        if (prop === "cookie") {
          Object.assign(cookieData, value);
        } else if (prop === "id") {
          (target as any)[prop] = value;
        } else {
          internalData[prop as string] = value;
          queueWrite();
        }
        return true;
      },
      deleteProperty(_target, prop) {
        delete internalData[prop as string];
        queueWrite();
        return true;
      },
      has(_target, prop) {
        return prop in internalData || prop in sess;
      },
      ownKeys() {
        return [...Object.keys(internalData), "id", "cookie", "regenerate", "destroy", "reload", "save", "touch", "flash"];
      },
      getOwnPropertyDescriptor(_target, prop) {
        if (prop in internalData || prop in sess) {
          return { enumerable: true, configurable: true, writable: true };
        }
        return undefined;
      },
    };

    const sessionProxy = new Proxy(sess, handler);

    (req as any).session = sessionProxy;
    (req as any).sessionID = sessionId;
    (req as any).sessionStore = store;

    if (isNew && saveUninitialized) {
      sendCookie();
      try {
        await store.set(sessionId!, {}, lifetime());
      } catch (err) {
        return next(err);
      }
    }

    // Patch toResponse/toStreamingResponse — the real lifecycle termination point in Bunway.
    // res.end() only sets a flag; the router calls toResponse() after all middleware resolve.
    const originalToResponse = res.toResponse.bind(res);
    const originalToStreaming = res.toStreamingResponse.bind(res);

    const postResponse = async (): Promise<void> => {
      // The handler took the session away: req.session = null
      if (!destroyed && !(req as { session?: unknown }).session) {
        destroyed = true;
        if (options.unset === "destroy") {
          await pendingWrite.then(() => store.destroy(sessionId!)).catch((err) => reportStoreError(req, err));
        }
        return;
      }

      // The handler changed the cookie: "remember me" and the like
      if (!destroyed && cookieData.state !== sentState && (!isNew || saveUninitialized || dirty)) {
        sendCookie();
        queueWrite();
      }

      // saveUninitialized: false + new session + mutation → session WAS saved by queueWrite,
      // but Set-Cookie was skipped at middleware entry. Send it now so the client can retrieve
      // the session on the next request. Without this, the stored session is unreachable.
      if (!destroyed && isNew && dirty && !saveUninitialized) {
        sendCookie();
      }

      // resave: true → force-save even if nothing changed (only when data actually differs)
      if (!destroyed && !isNew && resave && !dirty) {
        const currentHash = hashSession(internalData);
        if (currentHash !== originalHash) {
          // Data changed but queueWrite was somehow not triggered — save now
          try {
            await store.set(sessionId!, dataToStore(), lifetime());
          } catch { /* non-fatal at response time */ }
        } else if (!store.touch) {
          // No touch() available: resave must save to extend the store TTL
          try {
            await store.set(sessionId!, dataToStore(), lifetime());
          } catch { /* non-fatal */ }
        }
      }

      // rolling: true → re-send Set-Cookie and extend store TTL on every response
      if (!destroyed && !isNew && rolling) {
        sendCookie();
        if (store.touch) {
          try {
            await store.touch(sessionId!, dataToStore(), lifetime());
          } catch { /* non-fatal */ }
        }
        return;
      }

      if (!destroyed && !isNew && !dirty && store.touch) {
        try {
          await store.touch(sessionId!, dataToStore(), lifetime());
        } catch {
          // Non-fatal — session will expire naturally in store
        }
      }
    };

    res.toResponse = () => {
      // Fire-and-forget; errors are non-fatal
      postResponse();
      return originalToResponse();
    };

    res.toStreamingResponse = async () => {
      await postResponse();
      return originalToStreaming();
    };

    next();
  };
}

import type { Handler } from "../types";

export interface RateLimitOptions {
  windowMs?: number;
  max?: number;
  message?: string | object;
  statusCode?: number;
  headers?: boolean;
  keyGenerator?: (req: { ip: string; path: string; method: string }) => string;
  /**
   * Prefix length used to group IPv6 clients in the default key generator.
   * A single client usually controls a whole /64, so keying on the full
   * address would let it rotate addresses to bypass the limit. Set `false`
   * to key on the full address. IPv4 addresses are always keyed as-is.
   * Ignored when `keyGenerator` is provided. Default: 64.
   */
  ipv6Subnet?: number | false;
  skip?: (req: { ip: string; path: string; method: string }) => boolean;
  onLimitReached?: (req: { ip: string; path: string; method: string }) => void;
}

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

export interface RateLimitHandler extends Handler {
  /** Clear the cleanup interval and reset the store */
  reset: () => void;
  /** Get the current store size (for monitoring) */
  readonly size: number;
}

const HEX_GROUP = /^[0-9a-f]{1,4}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Parse an IPv6 address into 8 16-bit groups, or null if it isn't one. */
function parseIPv6(address: string): number[] | null {
  let text = address.toLowerCase();
  const v4 = text.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (v4) {
    const octets = v4[2]!.match(IPV4)!.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return null;
    text = v4[1]! + ((octets[0]! << 8) | octets[1]!).toString(16) + ":" + ((octets[2]! << 8) | octets[3]!).toString(16);
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;

  const groups: number[] = [];
  for (const g of head) {
    if (!HEX_GROUP.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  for (let i = 0; i < missing; i++) groups.push(0);
  for (const g of tail) {
    if (!HEX_GROUP.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

/**
 * Default rate-limit key: IPv4 as-is; IPv6 masked to its `subnet` prefix
 * (e.g. "2001:db8:abcd:12:0:0:0:0/64"). IPv4-mapped IPv6 ("::ffff:1.2.3.4")
 * is keyed as the IPv4 address. Unparseable values are returned unchanged.
 */
export function ipKey(ip: string, subnet: number | false = 64): string {
  if (subnet === false || !ip.includes(":")) return ip;

  let address = ip;
  if (address.startsWith("[") && address.endsWith("]")) address = address.slice(1, -1);
  const zone = address.indexOf("%");
  if (zone !== -1) address = address.slice(0, zone);

  const groups = parseIPv6(address);
  if (!groups) return ip;

  // IPv4-mapped (::ffff:a.b.c.d) — key on the IPv4 address.
  if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff) {
    return `${groups[6]! >> 8}.${groups[6]! & 0xff}.${groups[7]! >> 8}.${groups[7]! & 0xff}`;
  }

  const bits = Math.min(Math.max(Math.floor(subnet), 0), 128);
  for (let i = 0; i < 8; i++) {
    const keep = Math.min(Math.max(bits - 16 * i, 0), 16);
    groups[i] = keep === 0 ? 0 : groups[i]! & ((0xffff << (16 - keep)) & 0xffff);
  }
  return groups.map((g) => g.toString(16)).join(":") + "/" + bits;
}

export function rateLimit(options: RateLimitOptions = {}): RateLimitHandler {
  const {
    windowMs = 60 * 1000,
    max = 100,
    message = { error: "Too many requests, please try again later." },
    statusCode = 429,
    headers = true,
  } = options;

  const ipv6Subnet = options.ipv6Subnet ?? 64;
  const defaultKeyGen = options.keyGenerator ?? ((r: { ip: string }) => ipKey(r.ip, ipv6Subnet));
  const skipFn = options.skip ?? null;
  const onLimitReached = options.onLimitReached ?? null;

  const store = new Map<string, RateLimitEntry>();

  // Cleanup interval with unref() so it doesn't prevent process exit
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetTime <= now) {
        store.delete(key);
      }
    }
  }, windowMs);

  // Allow the process to exit even if interval is running
  if (cleanupInterval.unref) {
    cleanupInterval.unref();
  }

  // Note: Object.assign would snapshot a `get size()` accessor once (always 0),
  // so the live accessor is defined with Object.defineProperty below.
  const handler = Object.assign(
    (req: Parameters<Handler>[0], res: Parameters<Handler>[1], next: Parameters<Handler>[2]) => {
      // Use req directly — BunRequest structurally satisfies { ip, path, method }
      if (skipFn && skipFn(req)) {
        next();
        return;
      }

      const key = defaultKeyGen(req);
      const now = Date.now();

      let entry = store.get(key);

      if (!entry || entry.resetTime <= now) {
        entry = {
          count: 0,
          resetTime: now + windowMs,
        };
        store.set(key, entry);
      }

      entry.count++;

      const remaining = Math.max(0, max - entry.count);
      const resetSeconds = Math.ceil((entry.resetTime - now) / 1000);

      if (headers) {
        res.set("X-RateLimit-Limit", String(max));
        res.set("X-RateLimit-Remaining", String(remaining));
        res.set("X-RateLimit-Reset", String(resetSeconds));
      }

      if (entry.count > max) {
        if (onLimitReached) {
          onLimitReached(req);
        }

        if (headers) {
          res.set("Retry-After", String(resetSeconds));
        }

        res.status(statusCode);
        if (typeof message === "string") {
          res.json({ error: message });
        } else {
          res.json(message);
        }
        return;
      }

      next();
    },
    {
      reset: () => {
        clearInterval(cleanupInterval);
        store.clear();
      },
    }
  );
  Object.defineProperty(handler, "size", { get: () => store.size, enumerable: true });

  return handler as RateLimitHandler;
}

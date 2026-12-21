import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { statSync, realpathSync, type Stats } from "fs";
import { join, relative, resolve, sep } from "path";
import { getMimeType, generateETag } from "../utils";

/** A cached lookup result. `filePath`/`stat` are null for a cached miss. */
interface StatCacheEntry {
  filePath: string | null;
  stat: Stats | null;
  expires: number;
}

/** Upper bound on stat-cache entries per serveStatic() instance. */
const MAX_STAT_CACHE_ENTRIES = 5000;

/** stat() that returns null instead of throwing (missing file, NUL byte, EACCES...). */
function statOrNull(path: string): Stats | null {
  try {
    return (statSync(path, { throwIfNoEntry: false }) as Stats | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * Check if the resolved file path is safely within the root directory.
 * Prevents path traversal attacks including encoded sequences.
 */
function isPathSafe(filePath: string, rootPath: string): boolean {
  try {
    // Normalize and resolve to absolute paths
    const normalizedRoot = resolve(rootPath);
    const normalizedFile = resolve(filePath);

    // Check the file is within root (must start with root + separator or equal root)
    if (!normalizedFile.startsWith(normalizedRoot + "/") && normalizedFile !== normalizedRoot) {
      return false;
    }

    // If the file exists, also verify via realpath to catch symlink attacks
    let realFile: string;
    try {
      realFile = realpathSync(normalizedFile);
    } catch {
      return true; // does not exist: the lexical check above is enough
    }
    const realRoot = realpathSync(normalizedRoot);
    if (!realFile.startsWith(realRoot + "/") && realFile !== realRoot) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/** Weak ETag comparison (RFC 9110 §8.8.3.2) against an If-None-Match list. */
function etagMatches(ifNoneMatch: string, etagValue: string): boolean {
  if (ifNoneMatch.trim() === "*") return true;
  const current = etagValue.startsWith("W/") ? etagValue.slice(2) : etagValue;
  for (const raw of ifNoneMatch.split(",")) {
    let tag = raw.trim();
    if (tag.startsWith("W/")) tag = tag.slice(2);
    if (tag === current) return true;
  }
  return false;
}

function containsDotSegment(relativePath: string): boolean {
  const segments = relativePath.split(sep);
  for (let i = 0; i < segments.length; i++) {
    if (segments[i]!.startsWith(".")) return true;
  }
  return false;
}

export interface StaticOptions {
  index?: string | string[] | false;
  dotfiles?: "allow" | "deny" | "ignore";
  maxAge?: number;
  immutable?: boolean;
  etag?: boolean;
  lastModified?: boolean;
  fallthrough?: boolean;
  extensions?: string[];
  /**
   * How long (ms) to cache file lookups, including misses. Default 5000 (5s).
   * New, changed or deleted files may take this long to be noticed.
   * Set 0 to disable.
   */
  statCacheTtl?: number;
}

export function serveStatic(root: string, options: StaticOptions = {}): Handler {
  const {
    index = "index.html",
    dotfiles = "ignore",
    maxAge = 0,
    immutable = false,
    etag = true,
    lastModified = true,
    fallthrough = true,
    extensions = [],
    statCacheTtl = 5000,
  } = options;

  const indexFiles = index === false ? [] : Array.isArray(index) ? index : [index];
  const rootPath = root.startsWith("/") ? root : join(process.cwd(), root);
  // Keyed on the resolved file path, so URL spellings such as "//a.txt" and
  // "/./a.txt" share one entry. Misses are cached too, so a global
  // serveStatic() doesn't hit the filesystem on every non-static request.
  // Entries are inserted in expiry order (all share one TTL), so the oldest
  // entry is always first in the Map: expired entries are pruned from the
  // front and the size is capped by evicting the oldest.
  const fileStatCache = statCacheTtl > 0 ? new Map<string, StatCacheEntry>() : null;

  function getCachedStat(key: string, now: number): StatCacheEntry | null {
    if (!fileStatCache) return null;
    const cached = fileStatCache.get(key);
    if (cached === undefined) return null;
    if (cached.expires > now) return cached;
    fileStatCache.delete(key);
    return null;
  }

  function setCachedStat(key: string, filePath: string | null, stat: Stats | null, now: number): void {
    if (!fileStatCache) return;
    for (const [k, entry] of fileStatCache) {
      if (entry.expires > now) break;
      fileStatCache.delete(k);
    }
    fileStatCache.delete(key); // re-insert at the end to keep expiry order
    while (fileStatCache.size >= MAX_STAT_CACHE_ENTRIES) {
      const oldest = fileStatCache.keys().next().value as string;
      fileStatCache.delete(oldest);
    }
    fileStatCache.set(key, { filePath, stat, expires: now + statCacheTtl });
  }

  function notFound(res: BunResponse, next: (err?: unknown) => void): void {
    if (fallthrough) {
      next();
      return;
    }
    res.status(404).json({ error: "Not Found" });
  }

  function serveFile(
    filePath: string,
    stat: Stats,
    req: BunRequest,
    res: BunResponse,
    next: (err?: unknown) => void,
  ): void {
    // Check every segment below the root (not just the file name), so files
    // inside dot-directories such as /.git/config are covered too.
    if (containsDotSegment(relative(rootPath, filePath))) {
      if (dotfiles === "deny") {
        res.status(403).json({ error: "Forbidden" });
        return;
      }
      if (dotfiles === "ignore") {
        if (fallthrough) {
          next();
          return;
        }
        res.status(404).json({ error: "Not Found" });
        return;
      }
    }

    const mimeType = getMimeType(filePath);
    res.set("Content-Type", mimeType);
    res.set("Content-Length", String(stat.size));

    let cacheControl = `max-age=${maxAge}`;
    if (immutable) {
      cacheControl += ", immutable";
    }
    res.set("Cache-Control", cacheControl);
    res.set("Accept-Ranges", "bytes");

    const etagValue = etag ? generateETag(stat.size, stat.mtimeMs) : null;
    if (etagValue) res.set("ETag", etagValue);
    if (lastModified) res.set("Last-Modified", stat.mtime.toUTCString());

    // RFC 9110 §13.2.2: If-None-Match is evaluated first; when present,
    // If-Modified-Since is ignored.
    const ifNoneMatch = req.get("if-none-match");
    if (ifNoneMatch) {
      if (etagValue && etagMatches(ifNoneMatch, etagValue)) {
        res.status(304).send(null);
        return;
      }
    } else if (lastModified) {
      const ifModifiedSince = req.get("if-modified-since");
      if (ifModifiedSince) {
        const since = Date.parse(ifModifiedSince);
        // HTTP dates have 1-second resolution; compare mtime at that precision.
        if (!Number.isNaN(since) && Math.floor(stat.mtimeMs / 1000) * 1000 <= since) {
          res.status(304).send(null);
          return;
        }
      }
    }

    if (req.method === "HEAD") {
      res.status(200).send(null);
      return;
    }

    res.status(200).send(Bun.file(filePath));
  }

  /** Resolve a request path to a servable file, or null for a miss. */
  function lookup(filePath: string): { filePath: string; stat: Stats } | null {
    let stat = statOrNull(filePath);

    if (stat) {
      if (stat.isDirectory()) {
        for (const indexFile of indexFiles) {
          const indexPath = join(filePath, indexFile);
          const indexStat = statOrNull(indexPath);
          if (indexStat) {
            filePath = indexPath;
            stat = indexStat;
            break;
          }
        }
      }
    } else {
      for (const ext of extensions) {
        const extPath = filePath + (ext.startsWith(".") ? ext : `.${ext}`);
        const extStat = statOrNull(extPath);
        if (extStat) {
          filePath = extPath;
          stat = extStat;
          break;
        }
      }
    }

    if (!stat || !stat.isFile()) return null;
    return { filePath, stat };
  }

  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (fallthrough) {
        next();
        return;
      }
      res.status(405).json({ error: "Method Not Allowed" });
      return;
    }

    let urlPath: string;
    try {
      urlPath = decodeURIComponent(req.path);
    } catch {
      // Malformed percent-escape: not a file we could serve.
      if (fallthrough) {
        next();
        return;
      }
      res.status(400).json({ error: "Bad Request" });
      return;
    }

    // Construct the file path; it is also the cache key.
    const requestedPath = join(rootPath, urlPath);
    const now = Date.now();

    // Check stat cache (hits and misses) before hitting the filesystem
    const cached = getCachedStat(requestedPath, now);
    if (cached) {
      if (cached.filePath === null || cached.stat === null) {
        notFound(res, next);
        return;
      }
      serveFile(cached.filePath, cached.stat, req, res, next);
      return;
    }

    // Security: Verify path is within root directory (prevents traversal attacks).
    // Unsafe paths are never cached.
    if (!isPathSafe(requestedPath, rootPath)) {
      if (fallthrough) {
        next();
        return;
      }
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const found = lookup(requestedPath);
    setCachedStat(requestedPath, found?.filePath ?? null, found?.stat ?? null, now);
    if (!found) {
      notFound(res, next);
      return;
    }
    serveFile(found.filePath, found.stat, req, res, next);
  };
}

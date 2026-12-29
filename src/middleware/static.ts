import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { existsSync, statSync, realpathSync, type Stats } from "fs";
import { join, relative, resolve } from "path";
import { hasDotSegment } from "../utils/path";
import { getMimeType, generateETag } from "../utils";
import { toMilliseconds } from "../utils/duration";
import { warnUnknownOptions } from "../utils/options";

interface StatCache {
  stat: Stats;
  filePath: string;
  expires: number;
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

    // If file exists, also verify via realpath to catch symlink attacks
    if (existsSync(normalizedFile)) {
      const realFile = realpathSync(normalizedFile);
      const realRoot = realpathSync(normalizedRoot);
      if (!realFile.startsWith(realRoot + "/") && realFile !== realRoot) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

export interface StaticOptions {
  index?: string | string[] | false;
  dotfiles?: "allow" | "deny" | "ignore";
  /** How long browsers may cache a file: milliseconds, or text such as "1d". Default: 0. */
  maxAge?: number | string;
  /** Send Cache-Control. Default: true. */
  cacheControl?: boolean;
  /** Answer range requests, for example for video. Default: true. */
  acceptRanges?: boolean;
  /** Change the headers of a file before it is sent. */
  setHeaders?: (res: BunResponse, path: string, stat: Stats) => void;
  immutable?: boolean;
  etag?: boolean;
  lastModified?: boolean;
  fallthrough?: boolean;
  extensions?: string[];
  /** Redirect a directory to its path with a trailing slash. Default: true. */
  redirect?: boolean;
  statCacheTtl?: number; // milliseconds, default 5000 (5s). Set 0 to disable.
}

export function serveStatic(root: string, options: StaticOptions = {}): Handler {
  warnUnknownOptions("serveStatic", options, {
    index: 1, dotfiles: 1, maxAge: 1, cacheControl: 1, acceptRanges: 1, setHeaders: 1, immutable: 1, etag: 1, lastModified: 1,
    fallthrough: 1, extensions: 1, redirect: 1, statCacheTtl: 1,
  });
  const {
    index = "index.html",
    dotfiles = "ignore",
    cacheControl = true,
    acceptRanges = true,
    setHeaders,
    immutable = false,
    etag = true,
    lastModified = true,
    fallthrough = true,
    extensions = [],
    redirect = true,
    statCacheTtl = 5000,
  } = options;

  const maxAge = Math.floor(toMilliseconds(options.maxAge ?? 0, "serveStatic(): maxAge") / 1000);
  const indexFiles = index === false ? [] : Array.isArray(index) ? index : [index];
  const rootPath = root.startsWith("/") ? root : join(process.cwd(), root);
  const fileStatCache = statCacheTtl > 0 ? new Map<string, StatCache>() : null;

  // Keyed by normalized path: "/a", "//a" and "/%61" share one entry, so request
  // variations cannot grow the cache beyond the files that exist.
  function getCachedStat(key: string): { filePath: string; stat: Stats } | null {
    if (!fileStatCache) return null;
    const cached = fileStatCache.get(key);
    if (cached && cached.expires > Date.now()) {
      return { filePath: cached.filePath, stat: cached.stat };
    }
    return null;
  }

  function setCachedStat(key: string, filePath: string, stat: Stats): void {
    if (!fileStatCache) return;
    fileStatCache.set(key, { stat, filePath, expires: Date.now() + statCacheTtl });
  }

  async function serveFile(
    filePath: string,
    stat: Stats,
    req: BunRequest,
    res: BunResponse,
    next: (err?: unknown) => void,
  ): Promise<void> {
    // Every segment below the root counts, so files in .git or .aws are dotfiles too
    if (hasDotSegment(relative(rootPath, filePath))) {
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
    if (cacheControl) res.set("Cache-Control", `max-age=${maxAge}${immutable ? ", immutable" : ""}`);
    if (acceptRanges) res.set("Accept-Ranges", "bytes");
    if (lastModified) res.set("Last-Modified", stat.mtime.toUTCString());
    if (etag) res.set("ETag", generateETag(stat.size, stat.mtimeMs));
    setHeaders?.(res, filePath, stat);

    if (etag) {
      const ifNoneMatch = req.get("if-none-match");
      if (ifNoneMatch !== undefined && ifNoneMatch.replace(/^W\//, "") === res.get("ETag")?.replace(/^W\//, "")) {
        res.status(304).send(null);
        return;
      }
    }

    if (lastModified) {
      const ifModifiedSince = req.get("if-modified-since");
      if (ifModifiedSince) {
        const clientDate = new Date(ifModifiedSince);
        if (stat.mtime <= clientDate) {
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

  return async (req, res, next) => {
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
      if (fallthrough) {
        next();
        return;
      }
      res.status(400).json({ error: "Bad Request" });
      return;
    }

    const cacheKey = join(rootPath, urlPath);

    // Check stat cache before hitting the filesystem
    const cached = getCachedStat(cacheKey);
    if (cached) {
      await serveFile(cached.filePath, cached.stat, req, res, next);
      return;
    }

    // Construct initial file path
    let filePath = cacheKey;

    // Security: Verify path is within root directory (prevents traversal attacks)
    if (!isPathSafe(filePath, rootPath)) {
      if (fallthrough) {
        next();
        return;
      }
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    let stat: Stats | null = null;

    if (existsSync(filePath)) {
      stat = statSync(filePath) as Stats;

      if (stat.isDirectory()) {
        const [path = "/", query] = req.originalUrl.split("?");
        const hidden = dotfiles !== "allow" && hasDotSegment(relative(rootPath, filePath));
        if (redirect && !path.endsWith("/") && !hidden) {
          // One leading slash only: "//host/" would send the visitor to another site
          res.redirect(301, path.replace(/^[/\\]+/, "/") + "/" + (query === undefined ? "" : "?" + query));
          return;
        }

        for (const indexFile of indexFiles) {
          const indexPath = join(filePath, indexFile);
          if (existsSync(indexPath)) {
            filePath = indexPath;
            stat = statSync(filePath) as Stats;
            break;
          }
        }

        if (stat.isDirectory()) {
          if (fallthrough) {
            next();
            return;
          }
          res.status(404).json({ error: "Not Found" });
          return;
        }
      }
    } else {
      for (const ext of extensions) {
        const extPath = filePath + (ext.startsWith(".") ? ext : `.${ext}`);
        if (existsSync(extPath)) {
          filePath = extPath;
          stat = statSync(filePath) as Stats;
          break;
        }
      }
    }

    if (!stat || !stat.isFile()) {
      if (fallthrough) {
        next();
        return;
      }
      res.status(404).json({ error: "Not Found" });
      return;
    }

    // The index or extension lookup may have landed on a symlink that leaves the root
    if (!isPathSafe(filePath, rootPath)) {
      if (fallthrough) {
        next();
        return;
      }
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    // Cache the resolved stat for future requests
    setCachedStat(cacheKey, filePath, stat);
    await serveFile(filePath, stat, req, res, next);
  };
}

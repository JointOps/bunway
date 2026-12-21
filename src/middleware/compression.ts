import type { Handler } from "../types";

export interface CompressionOptions {
  level?: number;
  threshold?: number;
  filter?: (contentType: string) => boolean;
}

const COMPRESSION_APPLIED = Symbol("compressionApplied");

const COMPRESSIBLE_TYPES = [
  "text/",
  "application/json",
  "application/javascript",
  "application/xml",
  "application/xhtml+xml",
  "image/svg+xml",
];

function isCompressible(contentType: string): boolean {
  return COMPRESSIBLE_TYPES.some((type) => contentType.includes(type));
}

type Encoding = "br" | "gzip" | "deflate";

/** Server preference order, used to break ties between equal q-values. */
const PREFERRED_ENCODINGS: readonly Encoding[] = ["br", "gzip", "deflate"];

/**
 * Pick a content-coding from an Accept-Encoding header (RFC 9110 §12.5.3).
 * Parses q-values instead of matching substrings: an encoding with q=0 is
 * never chosen, `*` covers codings not listed explicitly, and nothing is
 * chosen when identity is preferred over every compression the client accepts.
 */
export function negotiateEncoding(header: string | null | undefined): Encoding | null {
  if (!header) return null;

  const explicit: Record<string, number> = {};
  let star = -1;
  let identity = -1;

  for (const part of header.split(",")) {
    const semi = part.indexOf(";");
    let name = (semi === -1 ? part : part.slice(0, semi)).trim().toLowerCase();
    if (!name) continue;
    if (name === "x-gzip") name = "gzip";

    let q = 1;
    if (semi !== -1) {
      for (const param of part.slice(semi + 1).split(";")) {
        const eq = param.indexOf("=");
        if (eq === -1 || param.slice(0, eq).trim().toLowerCase() !== "q") continue;
        const value = Number(param.slice(eq + 1).trim());
        // An unparseable q-value is treated as "not acceptable".
        q = Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;
      }
    }

    if (name === "*") star = Math.max(star, q);
    else if (name === "identity") identity = Math.max(identity, q);
    else explicit[name] = Math.max(explicit[name] ?? 0, q);
  }

  let best: Encoding | null = null;
  let bestQ = 0;
  for (const encoding of PREFERRED_ENCODINGS) {
    const q = explicit[encoding] ?? (star >= 0 ? star : 0);
    if (q > bestQ) {
      best = encoding;
      bestQ = q;
    }
  }

  if (best === null) return null;
  // identity is implicitly acceptable at the lowest priority unless listed.
  const identityQ = identity >= 0 ? identity : star >= 0 ? star : 0;
  return bestQ >= identityQ ? best : null;
}

export function compression(options: CompressionOptions = {}): Handler {
  const { level = 6, threshold = 1024, filter = isCompressible } = options;

  return (req, res, next) => {
    if ((res as any)[COMPRESSION_APPLIED]) { next(); return; }
    (res as any)[COMPRESSION_APPLIED] = true;

    const encoding = negotiateEncoding(req.get("accept-encoding"));

    if (encoding) {
      (res as any)._compressionEncoding = encoding;
      (res as any)._compressionThreshold = threshold;
      (res as any)._compressionLevel = level;
      (res as any)._compressionFilter = filter;
    }

    next();
  };
}

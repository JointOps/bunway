export interface ByteRange {
  start: number;
  end: number;
}

/**
 * The part of a file a Range header asks for. Null: send all of it, which is also the
 * answer to several ranges at once and to headers that make no sense.
 */
export function parseByteRange(header: string | undefined, size: number): ByteRange | "unsatisfiable" | null {
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header ?? "");
  if (!match || size === 0) return null;
  const [, first, last] = match;
  if (first === "") {
    if (last === "") return null;
    const length = Number(last);
    return length === 0 ? "unsatisfiable" : { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(first);
  if (start >= size) return "unsatisfiable";
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return end < start ? null : { start, end };
}

/** If-Range: the part is only wanted if the file is still the one the client knows. */
export function rangeStillValid(ifRange: string | undefined, etag: string | undefined, lastModified: string | undefined): boolean {
  if (ifRange === undefined) return true;
  if (ifRange.includes('"')) return !!etag && ifRange.replace(/^W\//, "") === etag.replace(/^W\//, "");
  return !!lastModified && Date.parse(lastModified) <= Date.parse(ifRange);
}

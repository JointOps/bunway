import { relative, isAbsolute, posix, sep } from "path";

/** True if any segment of a relative path starts with a dot, e.g. ".git/config". */
export function hasDotSegment(relativePath: string): boolean {
  return relativePath
    .split(/[/\\]/)
    .some((part) => part.startsWith(".") && part !== "." && part !== "..");
}

/** True if the resolved path `file` is `root` itself or below it. */
export function isInside(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

/**
 * The path a file lookup would end up with: escapes decoded, "//" and ".." resolved.
 * The result is encoded again, so decoding it later cannot turn "%2573" into "s".
 */
export function canonicalPath(pathname: string): string {
  if (!pathname.includes("%") && !pathname.includes("//")) return pathname;
  try {
    const decoded = decodeURIComponent(pathname).replace(/\\/g, "/");
    return posix.normalize("/" + decoded).split("/").map(encodeURIComponent).join("/");
  } catch {
    return pathname;
  }
}

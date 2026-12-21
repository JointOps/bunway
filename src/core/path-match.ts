import { HttpError } from "./errors";

/**
 * Path matching for routes (`end: true`) and mount points (`end: false`).
 *
 * Supported syntax (Express 4 + 5):
 *   /users/:id          named parameter
 *   /users/:id?         optional parameter (with its leading slash)
 *   /users/:id(\\d+)    parameter with a custom pattern
 *   /items{/:id}        optional group (Express 5)
 *   /files/*  /files/*path   wildcard (rest of the path)
 *   RegExp              named groups become params, unnamed groups 0, 1, ...
 */

export interface PathMatch {
  /** The part of the path that matched (used as the mount prefix for middleware/routers). */
  matched: string;
  params: Record<string, string>;
}

interface Compiled {
  regex: RegExp | null;
  keys: string[];
  /** Static path, when the pattern has no parameters (compared without a regex). */
  literal: string | null;
  /**
   * Fixed text every match must start with (case-folded unless case-sensitive),
   * checked before running the regex. Empty when there is nothing useful.
   */
  prefix: string;
  /**
   * True when `prefix` ends on a segment boundary of the pattern, so every
   * match is either exactly `prefix` or starts with `prefix + "/"`.
   */
  aligned: boolean;
}

const LITERAL_RE = /^[^:*{}()\\?]*$/;
const NAME_CHAR = /[A-Za-z0-9_$]/;

function escapeRegex(ch: string): string {
  return /[.+*?^${}()|[\]\\/]/.test(ch) ? "\\" + ch : ch;
}

function compileSource(path: string, keys: string[], counter: { wildcard: number }): string {
  let src = "";
  let i = 0;
  while (i < path.length) {
    const ch = path[i]!;

    if (ch === "{") {
      let depth = 1;
      let j = i + 1;
      for (; j < path.length && depth > 0; j++) {
        if (path[j] === "{") depth++;
        else if (path[j] === "}") depth--;
      }
      const inner = path.slice(i + 1, j - 1);
      src += `(?:${compileSource(inner, keys, counter)})?`;
      i = j;
      continue;
    }

    if (ch === ":" && i + 1 < path.length && NAME_CHAR.test(path[i + 1]!)) {
      let j = i + 1;
      while (j < path.length && NAME_CHAR.test(path[j]!)) j++;
      const name = path.slice(i + 1, j);
      let pattern = "[^\\/]+?";
      if (path[j] === "(") {
        let depth = 1;
        let k = j + 1;
        for (; k < path.length && depth > 0; k++) {
          if (path[k] === "\\") {
            k++;
            continue;
          }
          if (path[k] === "(") depth++;
          else if (path[k] === ")") depth--;
        }
        pattern = path.slice(j + 1, k - 1);
        j = k;
      }
      keys.push(name);
      if (path[j] === "?") {
        // Legacy optional param: the preceding slash is optional too.
        if (src.endsWith("\\/")) {
          src = src.slice(0, -2) + `(?:\\/(${pattern}))?`;
        } else {
          src += `(${pattern})?`;
        }
        i = j + 1;
      } else {
        src += `(${pattern})`;
        i = j;
      }
      continue;
    }

    if (ch === "*") {
      let j = i + 1;
      while (j < path.length && NAME_CHAR.test(path[j]!)) j++;
      const name = path.slice(i + 1, j);
      keys.push(name || String(counter.wildcard++));
      if (src.endsWith("\\/")) {
        // "/files/*" also matches "/files" (the wildcard is then "").
        src = src.slice(0, -2) + "(?:\\/(.*))?";
      } else {
        src += "(.*)";
      }
      i = j;
      continue;
    }

    if (ch === "\\" && i + 1 < path.length) {
      src += escapeRegex(path[i + 1]!);
      i += 2;
      continue;
    }

    src += escapeRegex(ch);
    i++;
  }
  return src;
}

function normalize(path: string, strict: boolean): string {
  // Non-strict: a trailing slash in the pattern is optional (Express behaviour).
  if (!strict && path.length > 1 && path.endsWith("/")) return path.slice(0, -1);
  return path;
}

function compile(path: string | RegExp, end: boolean, strict: boolean, sensitive: boolean): Compiled {
  if (path instanceof RegExp) {
    return { regex: path, keys: [], literal: null, prefix: "", aligned: false };
  }

  const pattern = normalize(path, strict);

  if (LITERAL_RE.test(pattern)) {
    return { regex: null, keys: [], literal: sensitive ? pattern : pattern.toLowerCase(), prefix: "", aligned: false };
  }

  const keys: string[] = [];
  const source = compileSource(pattern, keys, { wildcard: 0 });
  const tail = end ? (strict ? "$" : "\\/?$") : "(?=\\/|$)";
  const prefix = literalPrefix(pattern, sensitive);
  return {
    regex: new RegExp(`^${source}${tail}`, sensitive ? "" : "i"),
    keys,
    literal: null,
    prefix,
    // e.g. "/users/:id" -> "/users" is followed by "/"; "/files-:id" -> "/files-" is not.
    aligned: prefix !== "" && pattern.charAt(prefix.length) === "/",
  };
}

/**
 * The fixed text at the start of a pattern, up to its first special character.
 * Conservative: stops one character early when that character may be made
 * optional, drops a trailing slash, and gives up on non-ASCII text (where
 * toLowerCase() and the regex "i" flag can disagree).
 */
function literalPrefix(pattern: string, sensitive: boolean): string {
  const stop = pattern.search(/[:*{}()\\?]/);
  let prefix = stop === -1 ? pattern : pattern.slice(0, stop);
  if (stop !== -1 && "?(*".includes(pattern[stop]!)) prefix = prefix.slice(0, -1);
  if (prefix.endsWith("/")) prefix = prefix.slice(0, -1);
  if (prefix.length < 2 || !/^[\x20-\x7e]*$/.test(prefix)) return "";
  return sensitive ? prefix : prefix.toLowerCase();
}

function decodeParam(value: string): string {
  if (value.indexOf("%") === -1) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    throw new HttpError(400, `Failed to decode param '${value}'`);
  }
}

const EMPTY: Record<string, string> = Object.freeze({}) as Record<string, string>;

/**
 * A compiled path pattern. Compilation is lazy and redone if the router's
 * case-sensitivity or strict-routing settings change after registration.
 */
export class PathMatcher {
  readonly path: string | RegExp;
  readonly end: boolean;
  /** Matches every path without consuming anything (mount at "/"). */
  readonly matchAll: boolean;
  private compiled: Compiled | null = null;
  private compiledFlags = -1;

  constructor(path: string | RegExp, end: boolean) {
    this.path = path;
    this.end = end;
    this.matchAll = !end && (path === "/" || path === "" || path === "*" || path === "/*");
  }

  /**
   * A fixed leading path (case-folded unless case-sensitive) that every
   * matching request path either equals or continues with "/" (ignoring a
   * trailing slash). Null when there is none. Routers use it to skip layers.
   */
  segmentKey(strict: boolean, sensitive: boolean): string | null {
    if (this.matchAll || this.path instanceof RegExp) return null;
    const c = this.get(strict, sensitive);
    if (c.literal !== null) return c.literal;
    return c.aligned ? c.prefix : null;
  }

  /** Parameter names, in order (empty for literal paths). */
  keys(strict = false, sensitive = false): string[] {
    return this.get(strict, sensitive).keys;
  }

  private get(strict: boolean, sensitive: boolean): Compiled {
    const flags = (strict ? 1 : 0) | (sensitive ? 2 : 0);
    if (this.compiled === null || this.compiledFlags !== flags) {
      this.compiled = compile(this.path, this.end, strict, sensitive);
      this.compiledFlags = flags;
    }
    return this.compiled;
  }

  /**
   * Match `path` (the request path as seen by this router).
   * `lowerPath` may be passed to avoid lower-casing the path for every layer.
   * Throws HttpError(400) if a parameter is not valid percent-encoding.
   */
  match(path: string, strict: boolean, sensitive: boolean, lowerPath?: string): PathMatch | null {
    if (this.matchAll) return { matched: "", params: EMPTY };

    const c = this.get(strict, sensitive);

    if (c.literal !== null) {
      const lit = c.literal;
      const candidate = sensitive ? path : (lowerPath ?? path.toLowerCase());
      if (this.end) {
        if (candidate === lit || (!strict && lit !== "/" && candidate === lit + "/")) {
          return { matched: path, params: EMPTY };
        }
        return null;
      }
      if (candidate === lit || candidate.startsWith(lit === "/" ? "/" : lit + "/")) {
        return { matched: lit === "/" ? "" : path.slice(0, lit.length), params: EMPTY };
      }
      return null;
    }

    if (c.prefix !== "") {
      const candidate = sensitive ? path : (lowerPath ?? path.toLowerCase());
      if (!candidate.startsWith(c.prefix)) return null;
    }

    const regex = c.regex!;
    regex.lastIndex = 0;
    const m = regex.exec(path);
    if (m === null) return null;
    // User RegExps match anywhere (as in Express); compiled patterns are anchored.

    let params: Record<string, string> = EMPTY;
    if (this.path instanceof RegExp) {
      params = {};
      if (m.groups) {
        for (const name in m.groups) {
          const v = m.groups[name];
          if (v !== undefined) params[name] = decodeParam(v);
        }
      } else {
        for (let i = 1; i < m.length; i++) {
          if (m[i] !== undefined) params[String(i - 1)] = decodeParam(m[i]!);
        }
      }
    } else if (c.keys.length > 0) {
      params = {};
      for (let i = 0; i < c.keys.length; i++) {
        const v = m[i + 1];
        const key = c.keys[i]!;
        if (v !== undefined) params[key] = decodeParam(v);
        else if (/^\d+$/.test(key)) params[key] = ""; // unnamed wildcard with nothing after it
      }
    }

    let matched = m[0];
    // A non-strict route may have consumed a trailing slash; a mount prefix never should.
    if (!this.end && matched.length > 1 && matched.endsWith("/")) matched = matched.slice(0, -1);
    return { matched, params };
  }
}

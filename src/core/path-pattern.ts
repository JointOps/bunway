/**
 * Turns an Express path into a regular expression. Routes, middleware prefixes, mounted
 * routers and WebSocket routes all compile here, so a guard and the route behind it can
 * never disagree about which URLs they cover.
 *
 *   /users/:id      one segment             /users/:id?  or  /users{/:id}   optional
 *   /files/*path    an array of segments    /files/*                        the rest, as params["0"]
 *   /:id(\\d+)      a custom pattern        /:from-:to                      several in one segment
 */
export interface PathPattern {
  /** Regular expression source, without anchors. One capture group per key. */
  source: string;
  keys: string[];
  /** Keys written as `*name`, whose value is an array of segments. */
  lists: Set<string>;
  /** The exact path, when the pattern has no variable parts. */
  literal: string | null;
}

export interface PathOptions {
  caseSensitive?: boolean;
  strict?: boolean;
}

export type Params = Record<string, string | string[]>;

const escapeRegex = (text: string) => text.replace(/[.+*?^${}()|[\]\\/]/g, "\\$&");

/** Index of the parenthesis that closes the one at `open`. */
function closingParen(path: string, open: number): number {
  let depth = 0;
  for (let i = open; i < path.length; i++) {
    if (path[i] === "\\") i++;
    else if (path[i] === "(") depth++;
    else if (path[i] === ")" && --depth === 0) return i;
  }
  throw new TypeError(`Unbalanced parenthesis in path "${path}"`);
}

/** Groups inside a custom pattern must not add captures of their own. */
function withoutCaptures(pattern: string): string {
  return pattern.replace(/\\k<|\\.|\[(?:\\.|[^\]\\])*\]|\((?!\?)|\(\?<(?![=!])\w+>/g, (part) => {
    if (/^\\(?:k<|[1-9])/.test(part)) {
      throw new TypeError(`"${pattern}" refers back to a group, which only a path given as a regular expression can do`);
    }
    return part[0] === "(" ? "(?:" : part;
  });
}

export function compilePath(path: string): PathPattern {
  const keys: string[] = [];
  const lists = new Set<string>();
  let source = "";
  let literal: string | null = "";
  let unnamed = 0;
  let depth = 0;
  // Text since the previous parameter in this segment. A later parameter may not contain
  // it, which keeps "/:a-:b-:c" from backtracking over long URLs.
  let separator: string | null = null;
  // Whether the previous thing is a parameter that takes any text up to the next "/"
  let greedy = false;

  const addLiteral = (char: string) => {
    source += escapeRegex(char);
    greedy = false;
    if (literal !== null) literal += char;
    if (char === "/") separator = null;
    else if (separator !== null) separator += char;
  };

  for (let i = 0; i < path.length; i++) {
    const char = path[i]!;

    if (char === "\\" && i + 1 < path.length) {
      addLiteral(path[++i]!);
      continue;
    }

    if (char === "{" || char === "}") {
      depth += char === "{" ? 1 : -1;
      if (depth < 0) throw new TypeError(`Unbalanced brace in path "${path}"`);
      source += char === "{" ? "(?:" : ")?";
      literal = null;
      continue;
    }

    const name = char === ":" || char === "*" ? /^\w+/.exec(path.slice(i + 1))?.[0] : undefined;

    if (char === ":" && name) {
      i += name.length;
      // Right after such a parameter, one character is all that is left. Saying so avoids
      // trying every way to split a long segment.
      let value = greedy ? "[^/]" : separator ? `(?:(?!${escapeRegex(separator)})[^/])+` : "[^/]+";
      greedy ||= !separator;
      if (path[i + 1] === "(") {
        greedy = false;
        const end = closingParen(path, i + 1);
        value = withoutCaptures(path.slice(i + 2, end));
        i = end;
      }
      keys.push(name);
      if (path[i + 1] === "?") {
        i++;
        source = source.endsWith("\\/") ? `${source.slice(0, -2)}(?:\\/(${value}))?` : `${source}(${value})?`;
      } else {
        source += `(${value})`;
      }
      literal = null;
      separator = "";
      continue;
    }

    if (char === "*") {
      if (name) {
        i += name.length;
        keys.push(name);
        lists.add(name);
        source += "(.+)";
      } else {
        keys.push(String(unnamed++));
        source += "(.*)";
      }
      literal = null;
      continue;
    }

    if (char === "(") {
      const end = closingParen(path, i);
      keys.push(String(unnamed++));
      source += `(${withoutCaptures(path.slice(i + 1, end))})`;
      literal = null;
      i = end;
      continue;
    }

    if (char === "?" && i > 0) {
      source += "?"; // "/colou?r": the previous character is optional
      literal = null;
      continue;
    }

    addLiteral(char);
  }

  if (depth !== 0) throw new TypeError(`Unbalanced brace in path "${path}"`);
  return { source, keys, lists, literal };
}

/** The values captured by `match`, starting at group `offset`. Optional parts that are absent are left out. */
export function readParams(pattern: Pick<PathPattern, "keys" | "lists">, match: RegExpExecArray, offset = 1): Params {
  const params: Params = {};
  for (let i = 0; i < pattern.keys.length; i++) {
    const value = match[offset + i];
    if (value === undefined) continue;
    const key = pattern.keys[i]!;
    params[key] = pattern.lists.has(key) ? value.split("/") : value;
  }
  return params;
}

/** Decode percent escapes once. A malformed escape is the client's mistake: 400. */
export function decodeParams(params: Params): Params {
  for (const key in params) {
    const value = params[key]!;
    if (typeof value === "string") {
      if (value.includes("%")) params[key] = decode(value);
    } else {
      params[key] = value.map(decode);
    }
  }
  return params;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw Object.assign(new Error(`Failed to decode param '${value}'`), { status: 400 });
  }
}

export interface PrefixMatch {
  /** How much of the path the prefix covers. */
  length: number;
  params: Params;
}

/** Match the start of a path on whole segments: "/api" covers "/api/x" but not "/apikeys". */
export function compilePrefix(path: string | RegExp, options: PathOptions): (pathname: string) => PrefixMatch | null {
  if (path instanceof RegExp) {
    const keys = regexKeys(path);
    return (pathname) => {
      path.lastIndex = 0;
      const match = path.exec(pathname);
      if (!match || match.index !== 0) return null;
      const length = match[0].endsWith("/") ? match[0].length - 1 : match[0].length;
      const next = pathname[length];
      return next === undefined || next === "/" ? { length, params: readParams({ keys, lists: NO_LISTS }, match) } : null;
    };
  }

  // "/admin/*" and "*" cover the same requests as "/admin" and "/"
  const base = path.replace(/(^|\/)\*\w*$/, "").replace(/\/$/, "");
  // "/admin*" also covers "/admin-panel": the star is the rest of that segment
  const star = /[^\\/]\*(\w*)$/.exec(base);
  const pattern = compilePath(star ? base.slice(0, star.index + 1) : base);
  if (star) {
    pattern.source += "([^\\/]*)";
    pattern.keys.push(star[1] || String(pattern.keys.filter((key) => /^\d+$/.test(key)).length));
    pattern.literal = null;
  }
  const sensitive = options.caseSensitive === true;

  if (pattern.literal !== null) {
    const prefix = sensitive ? pattern.literal : pattern.literal.toLowerCase();
    const length = prefix.length;
    return (pathname) => {
      if (pathname.length < length) return null;
      if (pathname.length > length && pathname.charCodeAt(length) !== 47) return null;
      const start = pathname.slice(0, length);
      return (sensitive ? start : start.toLowerCase()) === prefix ? { length, params: {} } : null;
    };
  }

  const regex = new RegExp(`^${pattern.source}(?=\\/|$)`, sensitive ? "" : "i");
  return (pathname) => {
    const match = regex.exec(pathname);
    return match && { length: match[0].length, params: readParams(pattern, match) };
  };
}

export const NO_LISTS: Set<string> = new Set();

/** Names for the captures of a user's own RegExp: the group's name, otherwise its position. */
export function regexKeys(regex: RegExp): string[] {
  const keys: string[] = [];
  let unnamed = 0;
  for (const [, name] of regex.source.replace(/\\.|\[(?:\\.|[^\\\]])*\]/g, "").matchAll(/\((?!\?)|\(\?<(?![=!])(\w+)>/g)) {
    keys.push(name ?? String(unnamed++));
  }
  return keys;
}

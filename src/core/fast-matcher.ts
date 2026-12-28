import type { ErrorHandler, Handler } from "../types";
import { compilePath, NO_LISTS, readParams, regexKeys, type Params, type PathOptions } from "./path-pattern";

export interface MatchResult {
  handlers: Handler[];
  /** Raw values: percent escapes are decoded when the route runs, see decodeParams(). */
  params: Params;
  path: string;
  keys: string[];
  /** Position of the route among everything registered on its router. */
  order: number;
  errorHandlers?: ErrorHandler[];
}

interface Entry {
  method: string;
  path: string;
  order: number;
  handlers: Handler[];
  errorHandlers?: ErrorHandler[];
  keys: string[];
  lists: Set<string>;
  literal: string | null;
  /** Source for the combined expression, or null when `regex` is the user's own. */
  source: string | null;
  regex: RegExp | null;
}

/** The routes that can answer one method. */
interface Table {
  /** Routes without parameters, by normalised path. */
  literals: Map<string, { entries: Entry[]; first: boolean | undefined }>;
  /** Every other route, in registration order. */
  patterns: Entry[];
  /** All of our own patterns as one expression, with the position of each one's first group. */
  combined: RegExp | null;
  combinedEntries: Array<{ entry: Entry; offset: number; marker: number }>;
  /** Patterns the user wrote as a RegExp, which cannot be combined. */
  custom: Entry[];
}

/**
 * Finds routes in the order they were registered.
 *
 * Paths without parameters are found with one Map lookup, and the rest with one combined
 * regular expression. Only when a handler calls next() are the later routes tried one by one.
 */
export class FastMatcher {
  private entries: Entry[] = [];
  private methods = new Set<string>();
  private tables = new Map<string, Table>();
  private strict = false;
  private caseSensitive = false;
  private nextOrder = 0;

  constructor(options: PathOptions = {}) {
    this.strict = options.strict === true;
    this.caseSensitive = options.caseSensitive === true;
  }

  setStrict(strict: boolean): void {
    this.strict = strict;
    this.reset();
  }

  setCaseSensitive(caseSensitive: boolean): void {
    this.caseSensitive = caseSensitive;
    this.reset();
  }

  private reset(): void {
    this.tables.clear();
    for (const entry of this.entries) if (entry.source !== null) entry.regex = null;
  }

  add(method: string, path: string, handlers: Handler[], order = this.nextOrder, errorHandlers?: ErrorHandler[]): void {
    const { source, keys, lists, literal } = compilePath(path);
    this.push({ method, path, order, handlers: [...handlers], errorHandlers, keys, lists, literal, source, regex: null });
  }

  addRegexRoute(
    method: string,
    regex: RegExp,
    keys: string[],
    handlers: Handler[],
    order = this.nextOrder,
    errorHandlers?: ErrorHandler[]
  ): void {
    this.push({
      method, path: regex.source, order, handlers: [...handlers], errorHandlers,
      keys: keys.length > 0 ? keys : regexKeys(regex), lists: NO_LISTS, literal: null, source: null, regex,
    });
  }

  private push(entry: Entry): void {
    this.entries.push(entry);
    this.methods.add(entry.method);
    this.nextOrder = Math.max(this.nextOrder, entry.order) + 1;
    this.tables.clear();
  }

  private normalise(pathname: string): string {
    const path = this.caseSensitive ? pathname : pathname.toLowerCase();
    return !this.strict && path.length > 1 && path.charCodeAt(path.length - 1) === 47 ? path.slice(0, -1) : path;
  }

  /** Unless routing is strict, "/x/:id" and "/x/:id/" are the same route. */
  private sourceOf(entry: Entry): string {
    return this.strict ? entry.source! : entry.source!.replace(/\\\/$/, "") + "\\/?";
  }

  private regexOf(entry: Entry): RegExp {
    return (entry.regex ??= new RegExp(`^${this.sourceOf(entry)}$`, this.caseSensitive ? "" : "i"));
  }

  private table(method: string): Table {
    // Methods nobody registered share one table, so clients cannot grow the map
    const key = this.methods.has(method) || method === "HEAD" ? method : "ALL";
    const cached = this.tables.get(key);
    if (cached) return cached;

    const table: Table = { literals: new Map(), patterns: [], combined: null, combinedEntries: [], custom: [] };
    const sources: string[] = [];
    let offset = 1;

    for (const entry of this.entries) {
      if (entry.method !== key && entry.method !== "ALL" && !(key === "HEAD" && entry.method === "GET")) continue;
      if (entry.literal !== null) {
        const path = this.normalise(entry.literal);
        const slot = table.literals.get(path);
        if (slot) slot.entries.push(entry);
        else table.literals.set(path, { entries: [entry], first: undefined });
        continue;
      }
      table.patterns.push(entry);
      if (entry.source === null) {
        table.custom.push(entry);
        continue;
      }
      const marker = offset + entry.keys.length;
      table.combinedEntries.push({ entry, offset, marker });
      sources.push(`${this.sourceOf(entry)}($)`);
      offset = marker + 1;
    }

    if (sources.length > 0) {
      table.combined = new RegExp(`^(?:${sources.join("|")})`, this.caseSensitive ? "" : "i");
    }
    this.tables.set(key, table);
    return table;
  }

  /** The first route registered after position `after` that matches, or null. */
  match(method: string, pathname: string, after = -1): MatchResult | null {
    const table = this.table(method);
    const slot = table.literals.get(this.normalise(pathname));
    if (after >= 0) return this.matchAfter(table, slot?.entries, pathname, after);

    const literal = slot?.entries[0];
    if (literal) {
      // Decided once per path. A pattern that might come first, for any spelling of the
      // path (letter case, trailing slash), sends every request through the full check.
      slot.first ??= !table.patterns.some((e) =>
        e.order < literal.order && (e.source === null || this.exec(e, literal.literal!) || this.exec(e, literal.literal! + "/")));
      if (slot.first) return this.result(literal, {});
    }

    let found: MatchResult | null = null;
    const match = table.combined?.exec(pathname);
    if (match) {
      const hit = table.combinedEntries.find(({ marker }) => match[marker] !== undefined);
      if (hit) found = this.result(hit.entry, readParams(hit.entry, match, hit.offset));
    }
    for (const entry of table.custom) {
      if (found && found.order < entry.order) break;
      const own = this.exec(entry, pathname);
      if (own) {
        found = this.result(entry, readParams(entry, own));
        break;
      }
    }
    return literal && (!found || literal.order < found.order) ? this.result(literal, {}) : found;
  }

  private matchAfter(table: Table, literals: Entry[] | undefined, pathname: string, after: number): MatchResult | null {
    const literal = literals?.find((entry) => entry.order > after);
    for (const entry of table.patterns) {
      if (entry.order <= after) continue;
      if (literal && literal.order < entry.order) break;
      const match = this.exec(entry, pathname);
      if (match) return this.result(entry, readParams(entry, match));
    }
    return literal ? this.result(literal, {}) : null;
  }

  private exec(entry: Entry, pathname: string): RegExpExecArray | null {
    const regex = this.regexOf(entry);
    regex.lastIndex = 0; // the user's own expression may have the "g" flag
    return regex.exec(pathname);
  }

  private result(entry: Entry, params: Params): MatchResult {
    return {
      handlers: entry.handlers,
      params,
      path: entry.path,
      keys: entry.keys,
      order: entry.order,
      errorHandlers: entry.errorHandlers,
    };
  }

  /** Methods with a route for this path, for 405 and OPTIONS answers. */
  getMatchingMethods(pathname: string): string[] {
    const matching: string[] = [];
    for (const method of this.methods) if (this.match(method, pathname) !== null) matching.push(method);
    return matching;
  }

  hasRoutes(): boolean {
    return this.entries.length > 0;
  }

  clear(): void {
    this.entries = [];
    this.methods.clear();
    this.tables.clear();
  }
}

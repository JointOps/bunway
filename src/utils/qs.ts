export interface NestedOptions {
  /** How many levels of brackets are allowed. */
  depth?: number;
  parameterLimit?: number;
}

/** Above this, `a[123456]=x` gives an object, so a short request cannot create a huge array. */
const MAX_INDEX = 1000;

const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });

function decode(text: string): string {
  const spaced = text.replaceAll("+", " ");
  if (!spaced.includes("%")) return spaced;
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** Names that exist on every object are ignored: assigning them could reach a prototype. */
const isUnsafe = (name: string) => name in Object.prototype;

/** Values under one name, before it is known whether they form an array or an object. */
class Branch {
  readonly values = new Map<string, string | Branch>();
  private isList = true;
  private nextIndex = 0;

  add(name: string, value: string | Branch): void {
    let key = name;
    if (name === "") key = String(this.nextIndex);
    if (/^\d{1,4}$/.test(key) && Number(key) <= MAX_INDEX) this.nextIndex = Math.max(this.nextIndex, Number(key) + 1);
    else this.isList = false;

    const existing = this.values.get(key);
    if (existing === undefined) this.values.set(key, value);
    else if (existing instanceof Branch) existing.add("", value);
    else {
      const both = new Branch();
      both.add("", existing);
      both.add("", value);
      this.values.set(key, both);
    }
  }

  /** The branch called `name`, created if needed. */
  child(name: string): Branch {
    const existing = name === "" ? undefined : this.values.get(name);
    if (existing instanceof Branch) return existing;
    const branch = new Branch();
    if (existing === undefined) {
      this.add(name, branch);
    } else {
      branch.add("", existing);
      this.values.set(name, branch);
    }
    return branch;
  }

  build(root = false): Record<string, unknown> | unknown[] {
    const entries = [...this.values].map(([key, value]) => [key, value instanceof Branch ? value.build() : value] as const);
    if (this.isList && !root) return entries.sort(([a], [b]) => Number(a) - Number(b)).map(([, value]) => value);
    return Object.fromEntries(entries);
  }
}

/** "a[b][c]" as ["a", "b", "c"]. Anything that is not well-formed is one literal name. */
function splitName(name: string, depth: number): string[] {
  const open = name.indexOf("[");
  if (open === -1 || !name.endsWith("]")) return [name];
  const parts = open === 0 ? [] : [name.slice(0, open)];
  for (let i = open; i < name.length; ) {
    const close = name.indexOf("]", i);
    if (name[i] !== "[" || close === -1) return [name];
    parts.push(name.slice(i + 1, close));
    if (parts.length > depth + 1) throw badRequest(`Form fields may not be nested deeper than ${depth} levels`);
    i = close + 1;
  }
  return parts;
}

/**
 * Parse a query string or form with bracket notation, as the "qs" package does:
 * "a[b]=1&c[]=2&c[]=3" gives { a: { b: "1" }, c: ["2", "3"] }.
 */
export function parseNested(input: string, options: NestedOptions = {}): Record<string, unknown> {
  const { depth = 32, parameterLimit = 1000 } = options;
  const root = new Branch();
  let count = 0;

  for (let start = 0; start < input.length; ) {
    let end = input.indexOf("&", start);
    if (end === -1) end = input.length;
    const pair = input.slice(start, end);
    start = end + 1;
    if (!pair) continue;
    if (++count > parameterLimit) throw badRequest(`Form may not have more than ${parameterLimit} fields`);

    const equals = pair.indexOf("=");
    const name = decode(equals === -1 ? pair : pair.slice(0, equals));
    const value = equals === -1 ? "" : decode(pair.slice(equals + 1));
    if (!name) continue;

    const parts = splitName(name, depth);
    if (parts.some(isUnsafe)) continue;
    let branch = root;
    for (const part of parts.slice(0, -1)) branch = branch.child(part);
    branch.add(parts.at(-1)!, value);
  }

  return root.build(true) as Record<string, unknown>;
}

/** Flat pairs. A repeated name gives an array. */
export function parseFlat(input: string, parameterLimit = Infinity): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  let count = 0;
  for (const [name, value] of new URLSearchParams(input)) {
    if (++count > parameterLimit) throw badRequest(`Form may not have more than ${parameterLimit} fields`);
    if (name === "__proto__") continue;
    const existing = Object.hasOwn(result, name) ? result[name] : undefined;
    if (existing === undefined) result[name] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else result[name] = [existing, value];
  }
  return result;
}

const toList = (value: unknown): unknown[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

const ALWAYS_METHODS = new Set(["get", "getAll", "has"]);
const HIDDEN = Symbol("parameters named like a method");

/** Assign a parameter as an own property, even when the prototype has a member of that name. */
function assign(query: Query, name: string, value: unknown): void {
  if (ALWAYS_METHODS.has(name)) (query[HIDDEN] as Map<string, unknown>).set(name, value);
  else if (name in query) Object.defineProperty(query, name, { value, enumerable: true, configurable: true, writable: true });
  else query[name] = value;
}

function own(query: Query, name: string): unknown {
  return Object.hasOwn(query, name) ? query[name] : (query[HIDDEN] as Map<string, unknown>).get(name);
}

/** Every value, one entry per repeat. A plain function, so a parameter called "entries" cannot replace it. */
function* pairs(query: Query): IterableIterator<[string, any]> {
  for (const name of Object.keys(query)) for (const value of toList(query[name])) yield [name, value];
}

/**
 * The object behind `req.query`: its own keys are the parameters. The URLSearchParams
 * methods live on the prototype, so they never show up as parameters, and a parameter
 * called "sort" or "keys" is a value rather than a function. Only get(), getAll() and has()
 * cannot be replaced by a parameter; read "?get=x" with req.query.get("get").
 */
export class Query {
  [name: string | symbol]: any;

  constructor(values: Record<string, unknown>) {
    Object.defineProperty(this, HIDDEN, { value: new Map() });
    for (const name of Object.keys(values)) assign(this, name, values[name]);
  }

  get(name: string): any {
    return toList(own(this, name))[0] ?? null;
  }
  getAll(name: string): any[] {
    return toList(own(this, name));
  }
  has(name: string): boolean {
    return own(this, name) !== undefined;
  }
  set(name: string, value: unknown): void {
    assign(this, name, value);
  }
  append(name: string, value: unknown): void {
    const existing = own(this, name);
    assign(this, name, existing === undefined ? value : [...toList(existing), value]);
  }
  delete(name: string): void {
    this[HIDDEN].delete(name);
    delete this[name];
  }
  entries(): IterableIterator<[string, any]> {
    return pairs(this);
  }
  keys(): IterableIterator<string> {
    return [...pairs(this)].map(([name]) => name).values();
  }
  values(): IterableIterator<any> {
    return [...pairs(this)].map(([, value]) => value).values();
  }
  forEach(callback: (value: any, name: string, query: Query) => void): void {
    for (const [name, value] of pairs(this)) callback(value, name, this);
  }
  toString(): string {
    return new URLSearchParams([...pairs(this)].map(([name, value]): [string, string] => [name, String(value)])).toString();
  }
  sort(): void {
    for (const name of Object.keys(this).sort()) {
      const value = this[name];
      delete this[name];
      assign(this, name, value);
    }
  }
  get size(): number {
    return [...pairs(this)].length;
  }
  [Symbol.iterator](): IterableIterator<[string, any]> {
    return pairs(this);
  }
}

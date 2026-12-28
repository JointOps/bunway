/** Headers that can also be read, written and listed as properties: `req.headers.authorization`. */
export type HeaderView = Headers & { [name: string]: any };

const read = (headers: Headers, name: string): string | undefined => {
  try {
    return headers.get(name) ?? undefined;
  } catch {
    return undefined; // not a valid header name
  }
};

/** Members of Headers win over a header of the same name; read that one with get(). */
const isMember = (name: string | symbol): boolean => typeof name === "symbol" || name in Headers.prototype;

const handler: ProxyHandler<Headers> = {
  get(headers, name) {
    if (!isMember(name)) return read(headers, name as string);
    const member = Reflect.get(headers, name, headers);
    return typeof member === "function" && name !== "constructor" ? member.bind(headers) : member;
  },
  set(headers, name, value) {
    if (isMember(name)) return false;
    if (value === undefined) headers.delete(name as string);
    else headers.set(name as string, Array.isArray(value) ? value.join(", ") : String(value));
    return true;
  },
  deleteProperty(headers, name) {
    if (!isMember(name)) headers.delete(name as string);
    return true;
  },
  has: (headers, name) => isMember(name) || read(headers, name as string) !== undefined,
  ownKeys: (headers) => [...headers.keys()].filter((name) => !isMember(name)),
  getOwnPropertyDescriptor(headers, name) {
    const value = isMember(name) ? undefined : read(headers, name as string);
    return value === undefined ? undefined : { value, writable: true, enumerable: true, configurable: true };
  },
};

export const headerView = (headers: Headers): HeaderView => new Proxy(headers, handler) as HeaderView;

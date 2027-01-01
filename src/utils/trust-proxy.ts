import { compileRanges } from "./ip";

export type TrustProxyValue = boolean | number | string | string[] | ((ip: string, i: number) => boolean);

/** Compiled lists. They come from settings, so there are only a few. */
const compiled = new Map<string, (ip: string) => boolean>();

function matcherOf(entries: string[]): (ip: string) => boolean {
  const key = entries.join();
  let matches = compiled.get(key);
  if (!matches) {
    // As in Express, a string may hold a list. An entry that is no address matches nothing.
    const tests = key.split(",").map((entry) => compileRanges([entry.trim()]) ?? (() => false));
    matches = (ip) => tests.some((test) => test(ip));
    compiled.set(key, matches);
  }
  return matches;
}

/** Whether "trust proxy" trusts the address at `hop`. Hop 0 is the peer that opened the connection. */
export function trustsHop(trust: TrustProxyValue | undefined, ip: string, hop: number): boolean {
  if (typeof trust === "number") return hop < trust;
  if (typeof trust === "function") return trust(ip, hop);
  if (typeof trust === "string" || Array.isArray(trust)) return matcherOf([trust].flat())(ip);
  return trust === true;
}

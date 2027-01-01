import { isIP } from "node:net";
import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import { HttpError } from "../core/errors";
import { compileRanges } from "../utils/ip";
import { warnUnknownOptions } from "../utils/options";

export interface IpFilterOptions {
  /** Only these get in: addresses, ranges such as "10.0.0.0/8", or "loopback", "linklocal", "uniquelocal". */
  allow?: string[];
  /** These do not get in, even when `allow` covers them. */
  deny?: string[];
  /** Default: "Forbidden". */
  message?: string;
}

function compile(list: string[] | undefined): ((ip: string) => boolean) | null {
  if (!list) return null;
  for (const entry of list) {
    if (!compileRanges([entry])) throw new TypeError(`ipFilter(): "${entry}" is not an address or a range`);
  }
  return compileRanges(list);
}

/** Decide by client address. Behind a proxy, set "trust proxy", or every client has the proxy's address. */
export function ipFilter(options: IpFilterOptions): Handler {
  warnUnknownOptions("ipFilter", options, { allow: 1, deny: 1, message: 1 });
  const allow = compile(options.allow);
  const deny = compile(options.deny);
  if (!allow && !deny) throw new TypeError("ipFilter() needs a list of addresses to allow or deny");

  const admits = ({ ip }: BunRequest) => isIP(ip.replace(/%.*$/, "")) !== 0 && !deny?.(ip) && (allow === null || allow(ip));

  return (req, _res, next) => next(admits(req) ? undefined : new HttpError(403, options.message ?? "Forbidden"));
}

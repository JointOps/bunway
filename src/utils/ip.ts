import { isIP } from "node:net";

export interface IpAddress {
  bits: 32 | 128;
  value: bigint;
}

function parseIPv4(ip: string): bigint {
  return ip.split(".").reduce((value, part) => (value << 8n) | BigInt(part), 0n);
}

/** Read an address. An IPv4 address written as IPv6 ("::ffff:127.0.0.1") counts as IPv4. */
export function parseIp(text: string): IpAddress | null {
  const zone = text.indexOf("%");
  const ip = zone < 0 ? text : text.slice(0, zone);
  const version = isIP(ip);
  if (version === 0) return null;
  if (version === 4) return { bits: 32, value: parseIPv4(ip) };

  let hex = ip;
  if (ip.includes(".")) {
    const start = ip.lastIndexOf(":") + 1;
    const v4 = parseIPv4(ip.slice(start));
    hex = ip.slice(0, start) + (v4 >> 16n).toString(16) + ":" + (v4 & 0xffffn).toString(16);
  }
  const [head = "", tail] = hex.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = Array<string>(8 - left.length - right.length).fill("0");
  const value = [...left, ...zeros, ...right].reduce((all, group) => (all << 16n) | BigInt(`0x${group}`), 0n);
  return value >> 32n === 0xffffn ? { bits: 32, value: value & 0xffffffffn } : { bits: 128, value };
}

const NAMED_RANGES: Record<string, string[]> = {
  loopback: ["127.0.0.0/8", "::1"],
  linklocal: ["169.254.0.0/16", "fe80::/10"],
  uniquelocal: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
};

/** Compile addresses, CIDR ranges and the names Express knows. Null when one of them is neither. */
export function compileRanges(entries: readonly string[]): ((ip: string) => boolean) | null {
  const ranges: Array<IpAddress & { shift: bigint }> = [];
  for (const entry of entries.flatMap((name) => NAMED_RANGES[name] ?? [name])) {
    const [address = "", prefix, extra] = entry.trim().split("/");
    const parsed = parseIp(address);
    if (!parsed || extra !== undefined || (prefix !== undefined && !/^\d{1,3}$/.test(prefix))) return null;
    // "::ffff:10.0.0.0/104" counts from the start of the IPv6 form
    const length = prefix === undefined ? parsed.bits : Number(prefix) - (parsed.bits === 32 && address.includes(":") ? 96 : 0);
    if (length < 0 || length > parsed.bits) return null;
    const shift = BigInt(parsed.bits - length);
    ranges.push({ bits: parsed.bits, value: parsed.value >> shift, shift });
  }
  return (text) => {
    const ip = parseIp(text);
    return ip !== null && ranges.some((range) => range.bits === ip.bits && ip.value >> range.shift === range.value);
  };
}

/** The network an IPv6 address belongs to. One subscriber usually has 2^64 addresses or more. */
export function subnetOf(text: string, prefix: number): string {
  if (!text.includes(":")) return text;
  const ip = parseIp(text);
  if (!ip) return text;
  if (ip.bits === 32) return [24n, 16n, 8n, 0n].map((shift) => (ip.value >> shift) & 255n).join(".");
  return `${(ip.value >> BigInt(128 - prefix)).toString(16)}/${prefix}`;
}

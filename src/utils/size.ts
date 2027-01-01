const UNITS: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };

/** Bytes, given as a number or as text such as "100kb". */
export function toBytes(size: number | string, fallback: number): number {
  if (typeof size === "number") return size;
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/.exec(size.toLowerCase());
  return match ? Math.floor(Number(match[1]) * UNITS[match[2] ?? "b"]!) : fallback;
}

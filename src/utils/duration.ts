const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000, y: 31_557_600_000 };
const NAMES: Record<string, string> = {
  msec: "ms", msecs: "ms", millisecond: "ms", milliseconds: "ms", sec: "s", secs: "s", second: "s", seconds: "s",
  min: "m", mins: "m", minute: "m", minutes: "m", hr: "h", hrs: "h", hour: "h", hours: "h", day: "d", days: "d",
  week: "w", weeks: "w", yr: "y", yrs: "y", year: "y", years: "y",
};

/** Milliseconds, given as a number or as text such as "1d", "2 hours" or "90s". */
export function toMilliseconds(value: number | string, option: string): number {
  if (typeof value === "number" && !Number.isNaN(value)) return value;
  const [, amount, name = "ms"] = /^(\d+(?:\.\d+)?)(?:\s*([a-z]+))?$/i.exec(String(value).trim()) ?? [];
  const unit = UNITS[NAMES[name.toLowerCase()] ?? name.toLowerCase()];
  if (amount === undefined || unit === undefined) throw new TypeError(`${option} must be milliseconds or text such as "1d", got ${JSON.stringify(value)}`);
  return Number(amount) * unit;
}

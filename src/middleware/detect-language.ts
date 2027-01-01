import type { CookieOptions, Handler } from "../types";
import { warnUnknownOptions } from "../utils/options";

type Source = "query" | "cookie" | "header";

export interface DetectLanguageOptions {
  /** What you offer, such as `["en", "de", "pt-BR"]`. */
  languages: string[];
  /** Default: the first language. */
  fallback?: string;
  /** Where to look, in this order. Default: query, cookie, header. */
  order?: Source[];
  /** Name of the query parameter. Default: "lang". */
  query?: string;
  /** Name of the cookie. Default: "language". */
  cookie?: string;
  /** Keep a language chosen in the query in the cookie. Default: false. */
  remember?: boolean | CookieOptions;
}

/** Choose a language for `req.language` and send it as Content-Language. */
export function detectLanguage(options: DetectLanguageOptions): Handler {
  warnUnknownOptions("detectLanguage", options, { languages: 1, fallback: 1, order: 1, query: 1, cookie: 1, remember: 1 });
  const { languages, order = ["query", "cookie", "header"], query = "lang", cookie = "language", remember = false } = options;
  const { fallback = languages[0] } = options;
  if (fallback === undefined) throw new TypeError("detectLanguage() needs at least one language");
  if (!languages.includes(fallback)) throw new TypeError(`detectLanguage(): the fallback "${fallback}" is not one of the languages`);

  const known = languages.map((name) => ({ name, lower: name.toLowerCase() }));
  /** "de-AT" is served by "de", and "pt" by "pt-BR". */
  const find = (wanted: unknown): string | undefined => {
    if (typeof wanted !== "string" || wanted === "") return undefined;
    const lower = wanted.toLowerCase();
    return (
      known.find((one) => one.lower === lower) ??
      known.find((one) => lower.startsWith(one.lower + "-")) ??
      known.find((one) => one.lower.startsWith(lower + "-"))
    )?.name;
  };

  const vary = (["header", "cookie"] as const).filter((source) => order.includes(source)).map((source) => (source === "header" ? "Accept-Language" : "Cookie"));

  return (req, res, next) => {
    const sources: Record<Source, () => string | undefined> = {
      query: () => find(req.query[query]),
      cookie: () => find(req.cookies[cookie]),
      header: () => {
        const accepted = (req.get("accept-language") ?? "").split(",").map((entry) => {
          const [tag = "", ...params] = entry.trim().split(";");
          const quality = params.map((param) => /^\s*q=([\d.]+)\s*$/i.exec(param)?.[1]).find((q) => q !== undefined);
          return { tag: tag.trim(), quality: quality === undefined ? 1 : Number(quality) };
        });
        for (const { tag } of accepted.filter((entry) => entry.quality > 0).sort((a, b) => b.quality - a.quality)) {
          const language = tag === "*" ? fallback : find(tag);
          if (language) return language;
        }
        return undefined;
      },
    };

    let language: string | undefined;
    for (const source of order) {
      language = sources[source]();
      if (language === undefined) continue;
      if (source === "query" && remember) {
        res.cookie(cookie, language, { maxAge: 365 * 86_400_000, sameSite: "lax", ...(remember === true ? {} : remember) });
      }
      break;
    }
    req.language = language ?? fallback;
    res.set("Content-Language", req.language);
    if (vary.length > 0) res.vary(vary);
    next();
  };
}

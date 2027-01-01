import type { Handler } from "../types";

/**
 * Give every page one address, by redirecting GET and HEAD requests: "remove" sends "/about/"
 * to "/about", "add" the other way round. Paths that end in a file name are never extended.
 */
export function trailingSlash(mode: "remove" | "add" = "remove"): Handler {
  if (mode !== "remove" && mode !== "add") throw new TypeError('trailingSlash(): mode must be "remove" or "add"');

  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const [path = "/", ...query] = req.originalUrl.split("?");
    const slash = path.endsWith("/");
    const wrong = mode === "remove" ? slash && path !== "/" : !slash && !/\.[^/]+$/.test(path);
    if (!wrong) return next();

    // One leading slash only: "//host" would send the visitor to another site
    const clean = "/" + path.replace(/^[/\\]+/, "").replace(/\/+$/, "") + (mode === "add" ? "/" : "");
    res.redirect(301, [clean, ...query].join("?"));
  };
}

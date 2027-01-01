import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import type { Handler } from "../types";
import { METHODS } from "node:http";
import { warnUnknownOptions } from "../utils/options";

export interface MethodOverrideOptions {
  getter?: Getter;
  /** Methods that may be overridden, or null for all. Default: ["POST"]. */
  methods?: string[] | null;
}

type Getter = string | ((req: BunRequest, res: BunResponse) => string | undefined);

// CONNECT and TRACE are for proxies and debugging, never for an application
const ALLOWED_METHODS = new Set(METHODS.filter((method) => method !== "CONNECT" && method !== "TRACE"));

function getBodyOverride(req: BunRequest, key: string): string | undefined {
  if (!req.body || typeof req.body !== "object") return undefined;
  const value = (req.body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function getQueryOverride(req: BunRequest, key: string): string | undefined {
  const value = req.query[key];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : undefined;
}

function normalizeMethod(value: string | undefined): string | null {
  if (!value) return null;
  const method = value.toUpperCase();
  return ALLOWED_METHODS.has(method) ? method : null;
}

/** `methodOverride("_method", { methods })` or `methodOverride({ getter: "_method", methods })`. */
export function methodOverride(first: Getter | MethodOverrideOptions = {}, second: Omit<MethodOverrideOptions, "getter"> = {}): Handler {
  const options: MethodOverrideOptions = typeof first === "object" ? first : { ...second, getter: first };
  warnUnknownOptions("methodOverride", options, { getter: 1, methods: 1 });
  const { getter = "X-HTTP-Method-Override", methods = ["POST"] } = options;
  const from = methods && new Set(methods.map((method) => method.toUpperCase()));

  return (req, res, next) => {
    if (from && !from.has(req.method)) {
      next();
      return;
    }

    let override: string | undefined;
    if (typeof getter === "string") {
      override = req.get(getter) ?? getQueryOverride(req, getter) ?? getBodyOverride(req, getter);
    } else {
      override = getter(req, res);
    }

    const method = normalizeMethod(override);
    if (method) {
      Object.defineProperty(req, "_originalMethod", {
        configurable: true,
        enumerable: false,
        value: req.method,
        writable: true,
      });
      req.method = method;
    }

    next();
  };
}

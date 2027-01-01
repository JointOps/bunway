import type { Handler } from "../types";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";
import { warnUnknownOptions, type KnownOptions } from "../utils/options";

type DirectiveFn = (req: BunRequest, res: BunResponse) => string;
type DirectiveItem = string | DirectiveFn;
/** `null` or `false` leaves the directive out, `true` or `[]` writes it without a value. */
export type DirectiveValue = string | DirectiveFn | readonly DirectiveItem[] | boolean | null;

export interface HelmetOptions {
  contentSecurityPolicy?: boolean | ContentSecurityPolicyOptions;
  crossOriginEmbedderPolicy?: boolean | { policy?: string };
  crossOriginOpenerPolicy?: boolean | { policy?: string };
  crossOriginResourcePolicy?: boolean | { policy?: string };
  originAgentCluster?: boolean;
  referrerPolicy?: boolean | { policy?: string | string[] };
  dnsPrefetchControl?: boolean | { allow?: boolean };
  frameguard?: boolean | { action?: FrameAction };
  hidePoweredBy?: boolean;
  hsts?: boolean | HstsOptions;
  ieNoOpen?: boolean;
  noSniff?: boolean;
  permittedCrossDomainPolicies?: boolean | { permittedPolicies?: string };
  xssFilter?: boolean;
  /** The same as `hsts`. */
  strictTransportSecurity?: boolean | HstsOptions;
  /** The same as `noSniff`. */
  xContentTypeOptions?: boolean;
  /** The same as `dnsPrefetchControl`. */
  xDnsPrefetchControl?: boolean | { allow?: boolean };
  /** The same as `ieNoOpen`. */
  xDownloadOptions?: boolean;
  /** The same as `frameguard`. */
  xFrameOptions?: boolean | { action?: FrameAction };
  /** The same as `permittedCrossDomainPolicies`. */
  xPermittedCrossDomainPolicies?: boolean | { permittedPolicies?: string };
  /** The same as `hidePoweredBy`. */
  xPoweredBy?: boolean;
  /** The same as `xssFilter`. */
  xXssProtection?: boolean;
  /** Browser features a page may use. Sent only when given. */
  permissionsPolicy?: false | PermissionsPolicyOptions;
}

type FrameAction = "deny" | "sameorigin" | "DENY" | "SAMEORIGIN";

export interface ContentSecurityPolicyOptions {
  /** Names may be written `scriptSrc` or `script-src`. */
  directives?: Record<string, DirectiveValue>;
  /** Add the directives to the default policy instead of replacing it. Default: false. */
  useDefaults?: boolean;
  reportOnly?: boolean;
}

export interface HstsOptions {
  maxAge?: number;
  includeSubDomains?: boolean;
  preload?: boolean;
}

export interface PermissionsPolicyOptions {
  /** `{ camera: [], geolocation: ["self", "https://maps.example"], fullscreen: "*" }` */
  features: Record<string, readonly string[] | "*">;
}

type HeaderName = keyof typeof ALIASES;

/** Newer name of each option that has one. */
const ALIASES = {
  contentSecurityPolicy: null,
  crossOriginEmbedderPolicy: null,
  crossOriginOpenerPolicy: null,
  crossOriginResourcePolicy: null,
  dnsPrefetchControl: "xDnsPrefetchControl",
  frameguard: "xFrameOptions",
  hidePoweredBy: "xPoweredBy",
  hsts: "strictTransportSecurity",
  ieNoOpen: "xDownloadOptions",
  noSniff: "xContentTypeOptions",
  originAgentCluster: null,
  permittedCrossDomainPolicies: "xPermittedCrossDomainPolicies",
  referrerPolicy: null,
  xssFilter: "xXssProtection",
  permissionsPolicy: null,
} as const satisfies { [Name in keyof HelmetOptions]?: keyof HelmetOptions | null };

const KNOWN = Object.fromEntries(
  Object.entries(ALIASES).flatMap(([name, alias]) => (alias ? [[name, 1], [alias, 1]] : [[name, 1]]))
) as KnownOptions<HelmetOptions>;

const DEFAULT_DIRECTIVES: Readonly<Record<string, string[]>> = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "font-src": ["'self'", "https:", "data:"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'self'"],
  "img-src": ["'self'", "data:"],
  "object-src": ["'none'"],
  "script-src": ["'self'"],
  "script-src-attr": ["'none'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "upgrade-insecure-requests": [],
};

const kebabCase = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** A policy, as text or, when it has functions, as something to call for each request. */
function compilePolicy({ directives, useDefaults }: ContentSecurityPolicyOptions): string | DirectiveFn {
  const policy = new Map<string, readonly DirectiveItem[]>(!directives || useDefaults ? Object.entries(DEFAULT_DIRECTIVES) : []);
  const given = new Set<string>();
  for (const [key, value] of Object.entries(directives ?? {})) {
    const name = kebabCase(key);
    if (!/^[a-z-]+$/.test(name)) throw new TypeError(`helmet(): invalid directive name "${key}"`);
    if (given.has(name)) throw new TypeError(`helmet(): the directive "${name}" is given twice`);
    given.add(name);
    if (value === null || value === undefined || value === false) policy.delete(name);
    else policy.set(name, value === true ? [] : typeof value === "string" || typeof value === "function" ? [value] : value);
  }

  const write = (resolve: (item: DirectiveItem, name: string) => string) =>
    [...policy].map(([name, items]) => [name, ...items.map((item) => resolve(item, name))].join(" ")).join("; ");

  if (![...policy.values()].flat().some((item) => typeof item === "function")) return write(String);
  return (req, res) =>
    write((item, name) => {
      if (typeof item !== "function") return item;
      const value = String(item(req, res));
      if (/[;,]/.test(value)) throw new Error(`helmet(): the function for "${name}" gave an invalid value`);
      return value;
    });
}

const permissionsPolicy = ({ features }: PermissionsPolicyOptions) =>
  Object.entries(features)
    .map(([name, allowed]) => {
      if (allowed === "*") return `${kebabCase(name)}=*`;
      const sources = allowed.map((source) => (source === "self" || source === "*" ? source : `"${source.replace(/["\\]/g, "")}"`));
      return `${kebabCase(name)}=(${sources.join(" ")})`;
    })
    .join(", ");

type Header = [name: string, value: string | DirectiveFn];

/** Header of each option. `options` is the object given for it, or an empty one. */
const HEADERS: Record<HeaderName, (options: any) => Header> = {
  contentSecurityPolicy: (options: ContentSecurityPolicyOptions) => [
    options.reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy",
    compilePolicy(options),
  ],
  crossOriginEmbedderPolicy: ({ policy = "require-corp" }) => ["Cross-Origin-Embedder-Policy", policy],
  crossOriginOpenerPolicy: ({ policy = "same-origin" }) => ["Cross-Origin-Opener-Policy", policy],
  crossOriginResourcePolicy: ({ policy = "same-origin" }) => ["Cross-Origin-Resource-Policy", policy],
  dnsPrefetchControl: ({ allow }) => ["X-DNS-Prefetch-Control", allow ? "on" : "off"],
  frameguard: ({ action = "sameorigin" }) => ["X-Frame-Options", action.toUpperCase()],
  hidePoweredBy: () => ["X-Powered-By", ""],
  hsts: ({ maxAge = 15552000, includeSubDomains, preload }: HstsOptions) => [
    "Strict-Transport-Security",
    `max-age=${maxAge}${includeSubDomains === false ? "" : "; includeSubDomains"}${preload ? "; preload" : ""}`,
  ],
  ieNoOpen: () => ["X-Download-Options", "noopen"],
  noSniff: () => ["X-Content-Type-Options", "nosniff"],
  originAgentCluster: () => ["Origin-Agent-Cluster", "?1"],
  permittedCrossDomainPolicies: ({ permittedPolicies = "none" }) => ["X-Permitted-Cross-Domain-Policies", permittedPolicies],
  referrerPolicy: ({ policy = "no-referrer" }) => ["Referrer-Policy", [policy].flat().join(", ")],
  xssFilter: () => ["X-XSS-Protection", "0"],
  permissionsPolicy: (options: PermissionsPolicyOptions) => ["Permissions-Policy", permissionsPolicy(options)],
};

const compileHeader = (name: HeaderName, value: unknown) => HEADERS[name](typeof value === "object" && value !== null ? value : {});

function apply(headers: Header[]): Handler {
  return (req, res, next) => {
    for (const [name, value] of headers) res.set(name, typeof value === "function" ? value(req, res) : value);
    next();
  };
}

function createHelmet(options: HelmetOptions = {}): Handler {
  warnUnknownOptions("helmet", options, KNOWN);
  // Compiled here, once, so that a request only copies them
  const headers: Header[] = [];
  for (const [name, alias] of Object.entries(ALIASES) as [HeaderName, keyof HelmetOptions | null][]) {
    if (alias && options[name] !== undefined && options[alias] !== undefined) {
      throw new TypeError(`helmet(): "${name}" and "${alias}" are the same option, give one of them`);
    }
    const value = options[name] ?? (alias ? options[alias] : undefined);
    if (value === false || (name === "permissionsPolicy" && !value)) continue;
    headers.push(compileHeader(name, value));
  }
  return apply(headers);
}

type Standalone = { [Name in HeaderName]: (options?: Extract<HelmetOptions[Name], object>) => Handler };
type Aliases = { [Name in HeaderName as Exclude<(typeof ALIASES)[Name], null>]: Standalone[Name] };

/** Each header is also available on its own, as `helmet.hsts()`. */
const standalone = Object.fromEntries(
  (Object.entries(ALIASES) as [HeaderName, string | null][]).flatMap(([name, alias]) => {
    const middleware = (options?: object) => apply([compileHeader(name, options)]);
    return alias ? [[name, middleware], [alias, middleware]] : [[name, middleware]];
  })
) as Standalone & Aliases;

export const helmet = Object.assign(createHelmet, standalone, {
  contentSecurityPolicy: Object.assign(standalone.contentSecurityPolicy, {
    getDefaultDirectives: (): Record<string, string[]> => structuredClone(DEFAULT_DIRECTIVES),
  }),
});

---
title: Helmet — Security Headers
description: Set HTTP security headers in bunWay with the built-in helmet() middleware — content security policy, HSTS, XSS protection, and more.
---

# Helmet — Security Headers

`helmet()` sets HTTP headers that tell browsers to be stricter with your pages.

::: warning Differences to the `helmet` package
- `Cross-Origin-Embedder-Policy: require-corp` is on. Images and scripts from other sites that do not allow it are blocked. Turn it off with `crossOriginEmbedderPolicy: false`.
- `Strict-Transport-Security` lasts 180 days, not 365.
- Your CSP directives replace the default ones completely. Set `useDefaults: true` to add to them, as the package does.

Option names of both kinds work (`hsts` and `strictTransportSecurity`, `frameguard` and `xFrameOptions`), and so do both ways to write directives (`scriptSrc` and `"script-src"`).

The `helmet` package itself runs on bunWay too.
:::

## Quick Start

```ts
import { bunway, helmet } from 'bunway';

const app = bunway();
app.use(helmet());
```

## Default Headers

Helmet sets these headers on every response:

| Header | Default Value | Purpose |
|--------|--------------|---------|
| Content-Security-Policy | see below | Limit where scripts and other content come from |
| Cross-Origin-Embedder-Policy | `require-corp` | Isolate resources |
| Cross-Origin-Opener-Policy | `same-origin` | Isolate browsing context |
| Cross-Origin-Resource-Policy | `same-origin` | Prevent cross-origin reads |
| X-DNS-Prefetch-Control | `off` | Disable DNS prefetching |
| X-Frame-Options | `SAMEORIGIN` | Prevent clickjacking |
| Strict-Transport-Security | `max-age=15552000; includeSubDomains` | Force HTTPS |
| Origin-Agent-Cluster | `?1` | Keep origins in separate processes |
| X-Download-Options | `noopen` | IE download protection |
| X-Content-Type-Options | `nosniff` | Prevent MIME sniffing |
| X-Permitted-Cross-Domain-Policies | `none` | Adobe cross-domain |
| Referrer-Policy | `no-referrer` | Control referrer |
| X-XSS-Protection | `0` | Disable legacy XSS filter |

`X-Powered-By` is set to an empty value; bunWay sends one only in [express mode](/guide/express-migration#express-mode), where `helmet()` empties it. The default content policy is:

```
default-src 'self';
base-uri 'self';
font-src 'self' https: data:;
form-action 'self';
frame-ancestors 'self';
img-src 'self' data:;
object-src 'none';
script-src 'self';
script-src-attr 'none';
style-src 'self' 'unsafe-inline';
upgrade-insecure-requests
```

## Customization

```ts
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "default-src": ["'self'"],
      "script-src":  ["'self'", "'unsafe-inline'", "cdn.example.com"],
      "style-src":   ["'self'", "'unsafe-inline'"],
      "img-src":     ["'self'", "data:", "*.example.com"]
    }
  },
  crossOriginEmbedderPolicy: false,
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  },
  frameguard: { action: 'deny' }
}));
```

### Nonces

A directive value may be a function. It runs for each request:

```ts
app.use((req, res, next) => {
  res.locals.nonce = crypto.randomUUID();
  next();
});
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: { scriptSrc: ["'self'", (req, res) => `'nonce-${res.locals.nonce}'`] },
  },
}));
```

### Permissions-Policy

Say which browser features a page may use. This header is sent only when you set it, and the `helmet` package does not have it:

```ts
app.use(helmet({
  permissionsPolicy: {
    features: { camera: [], microphone: [], geolocation: ["self", "https://maps.example.com"], fullscreen: "*" },
  },
}));
// Permissions-Policy: camera=(), microphone=(), geolocation=(self "https://maps.example.com"), fullscreen=*
```

## Options

```ts
interface HelmetOptions {
  contentSecurityPolicy?: boolean | { directives?: Record<string, DirectiveValue>, useDefaults?: boolean, reportOnly?: boolean };
  crossOriginEmbedderPolicy?: boolean | { policy?: string };
  crossOriginOpenerPolicy?: boolean | { policy?: string };
  crossOriginResourcePolicy?: boolean | { policy?: string };
  dnsPrefetchControl?: boolean | { allow?: boolean };
  frameguard?: boolean | { action?: 'deny' | 'sameorigin' };
  hidePoweredBy?: boolean;
  hsts?: boolean | { maxAge?: number, includeSubDomains?: boolean, preload?: boolean };
  ieNoOpen?: boolean;
  noSniff?: boolean;
  originAgentCluster?: boolean;
  permissionsPolicy?: false | { features: Record<string, string[] | '*'> };
  permittedCrossDomainPolicies?: boolean | { permittedPolicies?: string };
  referrerPolicy?: boolean | { policy?: string | string[] };
  xssFilter?: boolean;
}
```

## Full Security Stack

With the other security middleware:

```ts
import {
  bunway,
  helmet,
  csrf,
  rateLimit,
  compression,
  session,
  urlencoded
} from 'bunway';

const envCsrfSecret = process.env.CSRF_SECRET;
if (!envCsrfSecret) throw new Error("Set CSRF_SECRET");
const envSessionSecret = process.env.SESSION_SECRET;
if (!envSessionSecret) throw new Error("Set SESSION_SECRET");


const app = bunway();

app.use(helmet());
app.use(compression());
app.use(rateLimit({ windowMs: 60000, max: 100 }));
app.use(urlencoded());
app.use(session({ secret: envSessionSecret }));
app.use(csrf({ secret: envCsrfSecret }));

app.get('/', (req, res) => res.json({ secure: true }));
app.listen(3000);
```

## Related

- [CSRF Protection](./csrf) — prevent cross-site request forgery
- [Rate Limiting](./rate-limit) — protect against abuse and brute force
- [Session](./session) — stateful sessions with signing support
- [HPP Protection](./hpp) — prevent HTTP parameter pollution

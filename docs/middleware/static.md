---
title: Static File Middleware
description: Serve static files like express.static() with caching, ETags, and security.
---

# Static File Middleware

`serveStatic()` serves the files of a directory, with caching headers and `Range` requests.

## Quick Start

```ts
import { bunway, serveStatic } from 'bunway';

const app = bunway();

app.use(serveStatic('public'));

app.listen(3000);
```

Now files in `./public` are served:
- `public/index.html` → `http://localhost:3000/`
- `public/css/style.css` → `http://localhost:3000/css/style.css`
- `public/js/app.js` → `http://localhost:3000/js/app.js`

## Mount Path

Serve from a specific URL path:

```ts
// Serve ./assets at /static
app.use('/static', serveStatic('assets'));

// assets/logo.png → http://localhost:3000/static/logo.png
```

## Options

```ts
interface StaticOptions {
  index?: string | string[] | false;  // Index files (default: 'index.html')
  dotfiles?: 'allow' | 'deny' | 'ignore';  // Dotfile handling (default: 'ignore')
  maxAge?: number | string;  // Browser cache time: ms, or '1d' (default: 0)
  cacheControl?: boolean;    // Send Cache-Control (default: true)
  acceptRanges?: boolean;    // Answer Range requests (default: true)
  setHeaders?: (res, path, stat) => void;  // Change the headers of a file
  immutable?: boolean;  // Add immutable to Cache-Control (default: false)
  etag?: boolean;       // Generate ETags (default: true)
  lastModified?: boolean;  // Set Last-Modified header (default: true)
  fallthrough?: boolean;   // Pass to next middleware if not found (default: true)
  extensions?: string[];   // Try these extensions (default: [])
  redirect?: boolean;      // Redirect /dir to /dir/ (default: true)
  statCacheTtl?: number;   // How long to remember file details, in ms (default: 5000)
}
```

## Caching

### Cache Headers

```ts
// Cache for 1 day
app.use(serveStatic('public', {
  maxAge: 86400000  // 1 day in ms
}));

// Cache forever (use with hashed filenames)
app.use('/assets', serveStatic('dist/assets', {
  maxAge: 31536000000,  // 1 year
  immutable: true
}));
```

### Headers per file

```ts
app.use(serveStatic('public', {
  setHeaders: (res, path) => {
    if (path.endsWith('.html')) res.set('Cache-Control', 'no-cache');
  }
}));
```

### ETags

After a change, the old `ETag` can be sent for up to `statCacheTtl` milliseconds. Set it to `0` if you replace files while the server runs.

ETags are enabled by default. The server returns `304 Not Modified` when the file hasn't changed:

```ts
app.use(serveStatic('public', {
  etag: true,        // Default
  lastModified: true // Default
}));
```

To turn both off:

```ts
app.use(serveStatic('public', {
  etag: false,
  lastModified: false
}));
```

## Index Files

### Default

By default, `index.html` is served for directory requests:

```
GET /           → public/index.html
GET /about/     → public/about/index.html
```

### Multiple Index Files

```ts
app.use(serveStatic('public', {
  index: ['index.html', 'index.htm', 'default.html']
}));
```

### Disable Index

```ts
app.use(serveStatic('public', {
  index: false  // Don't serve index files
}));
```

## File Extensions

Automatically try extensions:

```ts
app.use(serveStatic('public', {
  extensions: ['html', 'htm']
}));

// GET /about → tries public/about, then public/about.html, then public/about.htm
```

## Dotfiles

Control access to dotfiles (`.gitignore`, `.env`, etc.):

```ts
// Ignore (default) - as if the file did not exist
app.use(serveStatic('public', { dotfiles: 'ignore' }));

// Deny - return 403
app.use(serveStatic('public', { dotfiles: 'deny' }));

// Allow - serve them
app.use(serveStatic('public', { dotfiles: 'allow' }));
```

The setting applies to every segment of the path, so files inside a dot directory (`/.git/config`) are covered too. That includes `/.well-known`. To publish it, mount it on its own:

```ts
app.use('/.well-known', serveStatic('public/.well-known'));
app.use(serveStatic('public'));
```

## Fallthrough

When a file isn't found:

```ts
// Pass to next middleware (default)
app.use(serveStatic('public', { fallthrough: true }));

// Return 404 immediately
app.use(serveStatic('public', { fallthrough: false }));
```

With fallthrough enabled:

```ts
app.use(serveStatic('public'));
app.get('/{*path}', (req, res) => {
  // Handle SPA routing
  res.sendFile('public/index.html');
});
```

## Security

### Path Traversal Protection

A path that leaves the directory, such as `/..%2F..%2Fetc/passwd`, is never served. It goes on to the next middleware, usually a 404, or gets `403` with `fallthrough: false`.

### Symlink Protection

Symlinks that point outside the root directory are blocked.

### Recommendations

```ts
// Secure static file setup
app.use(helmet());
app.use(serveStatic('public', {
  dotfiles: 'deny',      // 403 instead of passing on
  maxAge: 86400000
}));
```

## Examples

### SPA with Client-Side Routing

```ts
const app = bunway();

// Files with a hash in their name never change
app.use('/assets', serveStatic('dist/assets', { maxAge: 31536000000, immutable: true }));
app.use(serveStatic('dist'));

// SPA fallback
app.get('/{*path}', (req, res) => {
  res.sendFile('dist/index.html');
});
```

### Multiple Static Directories

```ts
// Serve uploads with no caching
app.use('/uploads', serveStatic('uploads', {
  maxAge: 0,
  dotfiles: 'deny'
}));

// Serve assets with long caching
app.use('/assets', serveStatic('public/assets', {
  maxAge: 31536000000,
  immutable: true
}));

// Serve other static files
app.use(serveStatic('public'));
```

### Development vs Production

```ts
const isDev = process.env.NODE_ENV !== 'production';

app.use(serveStatic('public', {
  maxAge: isDev ? 0 : 86400000,
  statCacheTtl: isDev ? 0 : 5000
}));
```

## Migration from express.static()

The options are the same. `statCacheTtl` is an addition of bunWay.

```js
// Express
app.use(express.static('public'));
app.use('/assets', express.static('assets', { maxAge: '1d' }));

// bunWay
app.use(serveStatic('public'));
app.use('/assets', serveStatic('assets', { maxAge: '1d' }));
```

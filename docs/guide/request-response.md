---
title: Request & Response
description: Cache validation, range requests, files, JSONP, and cross-references.
---

# Request & Response

This page covers caching, ranges and files. For the list of properties and methods, see [Primitives](./core-primitives.md).

Simple JSON responses avoid intermediate header copies. The [JSON benchmark](./performance.md) measures the full HTTP request, including serialization.

## Cache Validation

### `req.fresh` / `req.stale`

Check if the client's cached version is still valid:

```typescript
app.get("/data", (req, res) => {
  // Set cache headers
  res.set("ETag", '"v1"');

  // Check if client cache is fresh
  if (req.fresh) {
    res.status(304).end();
    return;
  }

  res.json({ data: computeExpensiveData() });
});
```

**How it works:**
- Only GET and HEAD requests can be fresh
- Compares `If-None-Match` against response `ETag` (weak comparison)
- Compares `If-Modified-Since` against response `Last-Modified`
- When `If-None-Match` is present, it takes full precedence — `If-Modified-Since` is ignored
- `Cache-Control: no-cache` always returns stale
- `req.stale` is the inverse of `req.fresh`

## Range Requests

### `req.range(size, options?)`

Parse the `Range` header when you build the data yourself. Files need none of this, see below.

```typescript
app.get("/export", (req, res) => {
  const data = buildExport(); // a Buffer
  const ranges = req.range(data.length);

  if (ranges === -1) return res.status(416).end(); // Unsatisfiable
  if (ranges === undefined || ranges === -2) return res.send(data); // None, or malformed

  const { start, end } = ranges[0];
  res
    .status(206)
    .set("Content-Range", `bytes ${start}-${end}/${data.length}`)
    .send(data.subarray(start, end + 1));
});
```

**Return values:**
- `undefined` — no Range header present
- `-2` — malformed Range header
- `-1` — unsatisfiable range (all ranges invalid)
- `Array<{ start, end }>` — parsed ranges with `.type` property (`"bytes"`)

**Options:**
- `combine: true` — merge overlapping/adjacent ranges

### Automatic Range Support in `res.sendFile()`

`res.sendFile()` automatically handles Range requests:

```typescript
app.get("/download/:file", (req, res) => {
  res.sendFile(req.params.file, { root: "./files" });
  // Automatically:
  // - Sets Accept-Ranges: bytes
  // - Returns 206 with Content-Range for range requests (a single range; a list of ranges gets the full file)
  // - Returns 416 for unsatisfiable ranges
  // - Returns 200 with full file when no Range header
});
```

::: danger Always set `root` for names from the request
`root` is a boundary: `../` and absolute paths are refused with `403`. Without it, ``res.sendFile(`./files/${req.params.file}`)`` lets a client read any file the process can read.
:::

| Option | Default | Description |
|---|---|---|
| `root` | — | Folder the path is relative to and may not leave. Without it, paths are relative to the working directory |
| `maxAge` | `0` | Browser cache time in **milliseconds**, or text such as `"1d"` |
| `immutable` | `false` | Add `immutable` to `Cache-Control` |
| `cacheControl` | `true` | Send `Cache-Control` |
| `lastModified` | `true` | Send `Last-Modified` |
| `acceptRanges` | `true` | Answer range requests |
| `dotfiles` | `"ignore"` | `"ignore"` gives 404, `"deny"` 403, `"allow"` sends them |
| `headers` | — | Extra headers |

A missing file gives `404`, or reaches the callback if there is one: `res.sendFile(path, options, (err) => { })`. `res.download(path, name)` does the same and makes the browser save the file.

## JSONP

### `res.jsonp(data)`

Send a JSONP response for legacy cross-domain clients:

```typescript
app.get("/api/data", (req, res) => {
  res.jsonp({ name: "bunway" });
});
// GET /api/data?callback=myFunc → /**/ typeof myFunc === 'function' && myFunc({"name":"bunway"});
// GET /api/data → {"name":"bunway"} (plain JSON fallback)
```

**Configure callback parameter name:**

```typescript
app.set("jsonp callback name", "cb");
// Now: GET /api/data?cb=myFunc
```

Default callback parameter name is `"callback"`.

## Streaming

```typescript
app.get("/numbers", async (req, res) => {
  res.type("text/plain");
  for (let i = 0; i < 3; i++) {
    res.write(`${i}\n`);
    await Bun.sleep(1000);
  }
  res.end();
});
```

The first `write()` sends the headers. `write()` returns `false` when the client is slow; wait for the `drain` event, or let `stream.pipe(res)` do it. For Server-Sent Events use [`sse()`](/middleware/sse). A returned `new Response(stream)` works as well.

## Cross-References

### `req.res` / `res.req` / `res.app`

Access the paired objects from either side:

```typescript
app.get("/test", (req, res) => {
  req.res === res;    // true — access response from request
  res.req === req;    // true — access request from response
  res.app !== undefined; // true — access app from response
});
```

These are set automatically during request dispatch.

## Array Paths

### `app.use([path1, path2], handler)`

Register middleware or routers for multiple paths at once:

```typescript
// Middleware on multiple paths
app.use(["/api", "/rest"], corsMiddleware);

// Sub-router on multiple paths
const apiRouter = Router();
apiRouter.get("/health", (req, res) => res.json({ ok: true }));
app.use(["/v1", "/v2"], apiRouter);
// Both /v1/health and /v2/health work
```

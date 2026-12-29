---
title: Compression Middleware
description: Brotli, gzip and deflate compression for text and JSON responses in bunWay.
---

# Compression Middleware

`compression()` compresses text that you send with `res.json()`, `res.text()`, `res.html()` or `res.send()`, if the client's `Accept-Encoding` allows it.

::: warning Not compressed
Files from `serveStatic()` and `res.sendFile()`, Buffers, streams and `Response` objects that a handler returns are sent as they are. Let your proxy or CDN compress those.
:::

::: tip Coming from Express?
`threshold` and `level` mean the same as in the `compression` package. `filter` gets the content type, not `(req, res)`, and the `compression` package also compresses files and streams.
:::

## Basic usage

```ts
import { compression } from "bunway";

app.use(compression());
```

Clients that send `Accept-Encoding: br, gzip` receive Brotli-compressed responses. Clients that only send `gzip` receive gzip. Responses below the threshold (default 1 KB) are sent uncompressed.

## Encoding priority

1. Brotli (`br`). Bodies too large to compress quickly with it get gzip instead
2. gzip
3. deflate

## Threshold

Responses smaller than the threshold are never compressed:

```ts
app.use(compression({ threshold: 2048 })); // 2 KB minimum
```

Default: `1024` bytes.

## Compression level

Controls the gzip/deflate compression level (1–9). Brotli uses its own default:

```ts
app.use(compression({ level: 9 })); // maximum compression
```

Default: `6`.

## Custom filter

Skip compression for specific content types:

```ts
app.use(compression({
  filter: (contentType) => contentType.includes("text/"),
}));
```

The default filter compresses: `text/*`, `application/json`, `application/javascript`, `application/xml`, `application/xhtml+xml`, `image/svg+xml`.

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `level` | `number` | `6` | gzip/deflate compression level (1–9). |
| `threshold` | `number` | `1024` | Minimum response size in bytes to compress. |
| `filter` | `(contentType: string) => boolean` | compressible types | Return `true` to compress this content type. |

For type details see `CompressionOptions` in the API Reference.

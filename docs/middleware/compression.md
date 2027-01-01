---
title: Compression Middleware
description: Brotli, gzip and deflate compression for responses in bunWay.
---

# Compression Middleware

`compression()` compresses what you send through `res`, if the client's `Accept-Encoding` allows it: text, JSON, Buffers, files from `res.sendFile()` and `serveStatic()`, and streams from `res.write()`.

::: warning Not compressed
- `Response` objects that a handler returns
- Types that are compressed already, such as images and video
- Answers to `Range` requests, and answers with `Cache-Control: no-transform`
- Server-Sent Events
:::

::: tip Coming from Express?
The options are those of the `compression` package. `res.flush()` sends what a stream has written so far. A `filter` with one parameter gets the content type instead of `(req, res)`.
:::

## Basic usage

```ts
import { compression } from "bunway";

app.use(compression());
```

Clients that send `Accept-Encoding: br, gzip` receive Brotli-compressed responses. Clients that only send `gzip` receive gzip. Responses below the threshold (default 1 KB) are sent uncompressed.

## Encoding priority

1. Brotli (`br`)
2. gzip
3. deflate

The client's preferences come first. Large answers are compressed in the background, so other requests do not wait.

## Threshold

Responses smaller than the threshold are never compressed:

```ts
app.use(compression({ threshold: "2kb" }));
```

Default: `1024` bytes.

## Compression level

For gzip and deflate, from 0 to 9. Brotli has its own `quality`, from 0 to 11:

```ts
app.use(compression({ level: 9, brotli: { quality: 5 } }));
```

Default: `6`.

## Custom filter

```ts
app.use(compression({
  filter: (req, res) => !req.path.startsWith("/exports"),
}));
```

## Options reference

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `level` | `number` | `6` | gzip/deflate compression level (0–9). |
| `threshold` | `number \| string` | `1024` | Smallest size to compress: bytes, or `"1kb"`. |
| `filter` | `(req, res) => boolean` or `(contentType) => boolean` | compressible types | Return `true` to compress. |
| `brotli` | `false \| { quality?, … }` | on | Options for Brotli, or `false` to leave it out. |
| `enforceEncoding` | `string` | none | Encoding for clients that send no `Accept-Encoding`. |
| `chunkSize`, `memLevel`, `strategy`, `windowBits` | `number` | those of zlib | Passed to zlib. |

For type details see `CompressionOptions` in the API Reference.

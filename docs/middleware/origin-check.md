---
title: Origin Check
description: CSRF protection without tokens, from the headers in which browsers say where a request comes from.
---

# Origin Check

`originCheck()` refuses requests that another website caused in your visitor's browser. It needs no token, cookie or secret: browsers name the source of a request in `Sec-Fetch-Site` and `Origin`, and a page cannot change these headers.

## Usage

```ts
import bunway, { originCheck } from "bunway";

const app = bunway();

app.use(originCheck());

// A front end on another origin
app.use("/api", originCheck({ origin: "https://app.example.com" }));
```

A refused request gets `403` through your error middleware.

## What gets through

- `GET`, `HEAD` and `OPTIONS`. They should not change anything
- Requests from your own origin, and those the visitor started, for example from a bookmark
- Origins in the `origin` option
- Requests with neither header. They come from servers, scripts and tools such as `curl`, not from a current browser, so nobody's cookies can be abused

A subdomain is another origin: list `https://app.example.com` if it posts to `https://example.com`.

## `originCheck()` or `csrf()`?

| | `originCheck()` | [`csrf()`](./csrf) |
|---|---|---|
| Needs a token in each form | no | yes |
| Browsers without `Origin` and `Sec-Fetch-Site` on `POST` | not protected | protected |

You can use both. Neither replaces a login check.

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `origin` | `string`, `RegExp`, a list of them, or `(origin, req) => boolean` | none | Other origins that may send requests |
| `ignoreMethods` | `string[]` | `["GET", "HEAD", "OPTIONS"]` | Methods that are not checked |

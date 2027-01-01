---
title: Language Detection
description: Choose the visitor's language from the query, a cookie or Accept-Language.
---

# Language Detection

`detectLanguage()` picks one of the languages you offer and puts it in `req.language`. It also sends `Content-Language` and `Vary`.

## Usage

```ts
import bunway, { detectLanguage } from "bunway";

const app = bunway();

app.use(detectLanguage({ languages: ["en", "de", "pt-BR"] }));

app.get("/", (req, res) => {
  res.json({ language: req.language });
});
```

It looks at `?lang=de`, then the cookie `language`, then the `Accept-Language` header. A visitor who asks for `de-AT` gets `de`, and one who asks for `pt` gets `pt-BR`. If nothing fits, `req.language` is the fallback.

`req.language` is always one of your languages, so it is safe to use in a file name.

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `languages` | `string[]` | required | What you offer |
| `fallback` | `string` | the first language | Used when nothing fits |
| `order` | list of `"query"`, `"cookie"`, `"header"` | in this order | Where to look |
| `query` | `string` | `"lang"` | Name of the query parameter |
| `cookie` | `string` | `"language"` | Name of the cookie |
| `remember` | `boolean \| CookieOptions` | `false` | Keep a language chosen in the query in the cookie, for a year |

It does not translate anything. For that, use a library such as `i18next`; `i18next-http-middleware` runs on bunWay.

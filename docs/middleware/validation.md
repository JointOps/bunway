---
title: Request Validation
description: Validate request body, query parameters, and route params in bunWay with the built-in validate() middleware — no external dependencies required.
---

# Request Validation

`validate()` checks the body, query and route parameters of a request, with simple rules or with a schema from Zod, Valibot or ArkType. Failures get `422` with the details.

::: tip Coming from Express?
An alternative to `express-validator`, with other syntax. That package runs on bunWay too.
:::

## Quick Start

```typescript
import bunway, { validate, json } from "bunway";

const app = bunway();
app.use(json());

app.post("/users",
  validate({
    body: {
      name: { required: true, type: "string", min: 2, max: 50 },
      email: { required: true, type: "email" },
      age: { type: "number", min: 18 },
    },
  }),
  (req, res) => {
    res.status(201).json({ created: true });
  }
);
```

A failure looks like this:

```json
{ "errors": [{ "field": "age", "source": "body", "message": "age must be of type number", "value": "12" }] }
```

`value` repeats what the client sent. Use `errorFormatter` to leave it out for fields such as passwords.

Rules only check the fields they name. Other fields stay in `req.body`; a schema removes them.

## Validation Sources

| Source | Validates | Example |
|--------|-----------|---------|
| `body` | `req.body` | POST/PUT JSON or form data |
| `query` | `req.query` | URL query parameters |
| `params` | `req.params` | Route parameters (`:id`) |

## Field Rules

| Rule | Type | Description |
|------|------|-------------|
| `required` | `boolean` | Field must be present and non-empty |
| `type` | `string` | `"string"`, `"number"`, `"integer"`, `"boolean"`, `"email"`, `"url"`, `"uuid"` |
| `min` | `number` | Min length (strings) or min value (numbers) |
| `max` | `number` | Max length (strings) or max value (numbers) |
| `pattern` | `RegExp` | Regex the value must match |
| `enum` | `unknown[]` | Allowed values list |
| `custom` | `(value, req) => boolean \| string \| Promise<...>` | Custom validator function |
| `message` | `string` | Custom error message |
| `trim` | `boolean` | Trim whitespace before validation |
| `toLowerCase` | `boolean` | Convert to lowercase before validation |
| `toNumber` | `boolean` | Convert string to number before validation |

## Examples

### Route parameter validation

```typescript
app.get("/users/:id",
  validate({
    params: { id: { required: true, pattern: /^\d+$/ } },
  }),
  (req, res) => res.json({ id: req.params.id })
);
```

### Query parameter validation

```typescript
app.get("/search",
  validate({
    query: {
      q: { required: true, min: 1 },
      page: { toNumber: true, type: "number", min: 1 },
      limit: { toNumber: true, type: "number", min: 1, max: 100 },
    },
  }),
  (req, res) => res.json({ results: [] })
);
```

### Async custom validators

```typescript
app.post("/register",
  validate({
    body: {
      username: {
        required: true,
        custom: async (value) => {
          const exists = await db.users.findByUsername(value);
          return exists ? "Username is already taken" : true;
        },
      },
    },
  }),
  (req, res) => res.status(201).json({ ok: true })
);
```

### Custom error format

```typescript
app.post("/api",
  validate(schema, {
    statusCode: 400,
    errorFormatter: (errors) => ({
      success: false,
      issues: errors.map(e => ({
        path: `${e.source}.${e.field}`,
        message: e.message,
      })),
    }),
  }),
  handler
);
```

### Custom error handler

```typescript
app.post("/api",
  validate(schema, {
    onError: (errors, req, res, next) => {
      next(new HttpError(400, "Invalid input", { body: { error: "Invalid input", errors } }));
    },
  }),
  handler
);
```

## Using Zod, Valibot or ArkType

Pass the schema itself. Any [Standard Schema](https://standardschema.dev) library works, with async rules too:

```typescript
import { z } from "zod";

app.post("/users/:id",
  validate({
    params: z.object({ id: z.coerce.number() }),
    body: z.object({ email: z.email(), name: z.string().trim() }),
  }),
  (req, res) => {
    req.params.id;  // number
    req.body.email; // string
    res.status(201).json(req.body);
  }
);
```

Handlers get the parsed values: converted, trimmed and without unknown fields. Nothing is replaced unless every part passes. A failure gives `422` with the path in dot notation:

```json
{ "errors": [{ "field": "user.email", "source": "body", "message": "Invalid email address" }] }
```

The types reach the handlers when `validate()` directly follows the path. A schema and rule objects can be combined, one per source.

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `abortEarly` | `boolean` | `false` | Stop at first error |
| `statusCode` | `number` | `422` | HTTP status for validation errors |
| `errorFormatter` | `(errors) => unknown` | `{ errors: [...] }` | Custom error response shape |
| `onError` | `(errors, req, res, next) => void` | — | Custom error handler |

## Related

- [Error Handling](./error-handler)
- [Body Parsing](./body-parsing) — parse request bodies before validating
- [Timeout](./timeout) — reject slow requests before validation completes

---
title: Request Validation
description: Validate request body, query parameters, and route params in bunWay with the built-in validate() middleware — no external dependencies required.
---

# Request Validation

`validate()` enforces schemas on incoming requests — body, query parameters, and route params. Returns 422 with structured error details on failure. No external dependencies.

::: tip Coming from Express?
Replaces `express-validator`. Declarative schema API, same middleware position in the chain.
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

Unknown keys (for example `minLength`) are silently ignored, so stick to the rules above. Rules other than `required` only run when the field is present and non-empty.

Sanitized values (`trim`, `toLowerCase`, `toNumber`) are written back to `req.body` and `req.params`. For `query`, the converted value is written back as a string through `req.query.set()`, so read it with `Number(req.query.get('page'))` rather than expecting a number.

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
      next(errors);
    },
  }),
  handler
);
```

## Using with Zod / Yup / Joi

For complex schemas, use the `custom` validator or write a standalone middleware:

```typescript
import { z } from "zod";

const UserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
});

// Option A: use Zod for a single field inside bunWay's custom validator
app.post("/users",
  validate({
    body: {
      email: {
        required: true,
        custom: (value) => {
          const result = z.string().email().safeParse(value);
          return result.success ? true : result.error.issues[0].message;
        },
      },
    },
  }),
  handler
);

// Option B: validate the whole body with a standalone Zod middleware.
// (A `custom` rule only runs when its field is present, so it can't check the body as a whole.)
app.post("/users", (req, res, next) => {
  const result = UserSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(422).json({ errors: result.error.issues });
  }
  next();
}, handler);
```

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `abortEarly` | `boolean` | `false` | Stop at first error |
| `statusCode` | `number` | `422` | HTTP status for validation errors |
| `errorFormatter` | `(errors) => unknown` | `{ errors: [...] }` | Custom error response shape |
| `onError` | `(errors, req, res, next) => void` | — | Custom error handler |

## Related

- [Error Handling](./error-handler) — catch validation errors globally
- [Body Parsing](./body-parsing) — parse request bodies before validating
- [Timeout](./timeout) — reject slow requests before validation completes

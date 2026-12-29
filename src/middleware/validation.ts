import { warnUnknownOptions } from "../utils/options";
import type { NextFunction, Validated, ValidatingHandler } from "../types";
import { isStandardSchema, issueField, runSchema, type SchemaOutput, type StandardSchema } from "../utils/standard-schema";
import type { BunRequest } from "../core/request";
import type { BunResponse } from "../core/response";

// --- Validation Schema Types ---

export type ValidationSource = "body" | "query" | "params";

export interface FieldRule {
  /** Mark field as required. Default: false */
  required?: boolean;
  /** Field type: "string", "number", "boolean", "email", "url", "uuid", "integer" */
  type?: string;
  /** Minimum length (strings) or minimum value (numbers) */
  min?: number;
  /** Maximum length (strings) or maximum value (numbers) */
  max?: number;
  /** Regex pattern the value must match */
  pattern?: RegExp;
  /** Enumeration of allowed values */
  enum?: unknown[];
  /** Custom validator function. Return true if valid, false or string (error message) if invalid. */
  custom?: (value: unknown, req: BunRequest) => boolean | string | Promise<boolean | string>;
  /** Custom error message for this field */
  message?: string;
  /** Trim whitespace before validation (strings only). Default: false */
  trim?: boolean;
  /** Convert to lowercase before validation (strings only). Default: false */
  toLowerCase?: boolean;
  /** Convert to number before validation. Default: false */
  toNumber?: boolean;
}

/** Rules per field, or a schema from Zod, Valibot, ArkType or any other Standard Schema library. */
export interface ValidationSchema {
  body?: Record<string, FieldRule> | StandardSchema;
  query?: Record<string, FieldRule> | StandardSchema;
  params?: Record<string, FieldRule> | StandardSchema;
}

/** The request types a schema guarantees. Rule objects check values but add no types. */
export type ValidatedBy<S extends ValidationSchema> = {
  [Source in keyof S as S[Source] extends StandardSchema<any, any> ? Source : never]: SchemaOutput<S[Source]>;
} & Validated;

export interface ValidationError {
  field: string;
  source: ValidationSource;
  message: string;
  value?: unknown;
}

export interface ValidationOptions {
  /**
   * If true, abort on first error. If false, collect all errors.
   * Default: false (collect all)
   */
  abortEarly?: boolean;

  /**
   * HTTP status code for validation errors. Default: 422.
   */
  statusCode?: number;

  /**
   * Custom error formatter. Receives the array of errors and returns the response body.
   * Default: returns `{ errors: [...] }`
   */
  errorFormatter?: (errors: ValidationError[]) => unknown;

  /**
   * Custom error handler. If provided, called instead of sending automatic response.
   * Allows full control over error handling (e.g., pass to next(err)).
   */
  onError?: (errors: ValidationError[], req: BunRequest, res: BunResponse, next: NextFunction) => void | Promise<void>;
}

// --- Built-in Validators ---

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const URL_REGEX = /^https?:\/\/.+/;

function validateType(value: unknown, type: string): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && !isNaN(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "email":
      return typeof value === "string" && EMAIL_REGEX.test(value);
    case "url":
      return typeof value === "string" && URL_REGEX.test(value);
    case "uuid":
      return typeof value === "string" && UUID_REGEX.test(value);
    default:
      return true;
  }
}

// --- Core Validation Function ---

async function validateField(
  field: string,
  rawValue: unknown,
  rule: FieldRule,
  source: ValidationSource,
  req: BunRequest
): Promise<{ error: ValidationError | null; sanitized: unknown }> {
  const customMsg = rule.message;
  let value: unknown = rawValue;

  // Apply sanitizers
  if (typeof value === "string") {
    if (rule.trim) value = value.trim();
    if (rule.toLowerCase) value = (value as string).toLowerCase();
  }
  if (rule.toNumber && typeof value === "string") {
    const num = Number(value);
    if (!isNaN(num)) value = num;
  }

  // Required check
  if (rule.required) {
    if (value === undefined || value === null || value === "") {
      return { error: { field, source, message: customMsg ?? `${field} is required`, value }, sanitized: value };
    }
  }

  // Skip remaining validations if value is not present and not required
  if (value === undefined || value === null || value === "") return { error: null, sanitized: value };

  // Type check
  if (rule.type && !validateType(value, rule.type)) {
    return { error: { field, source, message: customMsg ?? `${field} must be of type ${rule.type}`, value }, sanitized: value };
  }

  // Min/Max for strings (length) and numbers (value)
  if (rule.min !== undefined) {
    if (typeof value === "string" && value.length < rule.min) {
      return { error: { field, source, message: customMsg ?? `${field} must be at least ${rule.min} characters`, value }, sanitized: value };
    }
    if (typeof value === "number" && value < rule.min) {
      return { error: { field, source, message: customMsg ?? `${field} must be at least ${rule.min}`, value }, sanitized: value };
    }
  }

  if (rule.max !== undefined) {
    if (typeof value === "string" && value.length > rule.max) {
      return { error: { field, source, message: customMsg ?? `${field} must be at most ${rule.max} characters`, value }, sanitized: value };
    }
    if (typeof value === "number" && value > rule.max) {
      return { error: { field, source, message: customMsg ?? `${field} must be at most ${rule.max}`, value }, sanitized: value };
    }
  }

  // Pattern check
  if (rule.pattern && typeof value === "string" && !rule.pattern.test(value)) {
    return { error: { field, source, message: customMsg ?? `${field} does not match the required pattern`, value }, sanitized: value };
  }

  // Enum check
  if (rule.enum && !rule.enum.includes(value)) {
    return { error: { field, source, message: customMsg ?? `${field} must be one of: ${rule.enum.join(", ")}`, value }, sanitized: value };
  }

  // Custom validator
  if (rule.custom) {
    const result = await rule.custom(value, req);
    if (result === false) {
      return { error: { field, source, message: customMsg ?? `${field} is invalid`, value }, sanitized: value };
    }
    if (typeof result === "string") {
      return { error: { field, source, message: result, value }, sanitized: value };
    }
  }

  return { error: null, sanitized: value };
}

function getSourceData(req: BunRequest, source: ValidationSource): Record<string, unknown> {
  switch (source) {
    case "body":
      return (req.body as Record<string, unknown>) ?? {};
    case "query":
      return req.query;
    case "params":
      return req.params ?? {};
  }
}

// --- Middleware Factory ---

/**
 * Check `req.params`, `req.query` and `req.body`. With a schema library, later handlers get
 * the parsed values, typed when validate() directly follows the path:
 *
 * app.post("/users/:id", validate({ body: z.object({ age: z.coerce.number() }) }), (req, res) => {
 *   req.body.age; // number
 * });
 */
export function validate<const S extends ValidationSchema>(
  schema: S,
  options: ValidationOptions = {}
): ValidatingHandler<ValidatedBy<S>> {
  warnUnknownOptions("validate", options, { abortEarly: 1, statusCode: 1, errorFormatter: 1, onError: 1 });
  const statusCode = options.statusCode ?? 422;
  const abortEarly = options.abortEarly ?? false;
  const errorFormatter = options.errorFormatter ?? ((errors: ValidationError[]) => ({ errors }));

  const handler = async (req: BunRequest, res: BunResponse, next: NextFunction) => {
    const errors: ValidationError[] = [];
    const parsed: Partial<Record<ValidationSource, unknown>> = {};

    const sources: ValidationSource[] = ["params", "query", "body"];

    for (const source of sources) {
      const rules = schema[source];
      if (!rules) continue;

      if (isStandardSchema(rules)) {
        // A plain copy: some libraries reject objects with a prototype of their own
        const input = source === "query" ? { ...req.query } : req[source];
        const result = await runSchema(rules, input);
        if (result.issues) {
          errors.push(...result.issues.map((issue) => ({ field: issueField(issue), source, message: issue.message })));
          if (abortEarly) errors.length = 1;
        } else {
          parsed[source] = result.value;
        }
        if (abortEarly && errors.length > 0) break;
        continue;
      }

      const data = getSourceData(req, source);

      for (const [field, rule] of Object.entries(rules)) {
        const { error, sanitized } = await validateField(field, data[field], rule, source, req);

        if (sanitized !== data[field]) {
          data[field] = sanitized;
        }

        if (error) {
          errors.push(error);
          if (abortEarly) break;
        }
      }

      if (abortEarly && errors.length > 0) break;
    }

    if (errors.length > 0) {
      if (options.onError) {
        await options.onError(errors, req, res, next);
        return;
      }

      res.status(statusCode).json(errorFormatter(errors));
      return;
    }

    Object.assign(req, parsed);
    next();
  };
  return handler as unknown as ValidatingHandler<ValidatedBy<S>>;
}

/**
 * The Standard Schema v1 interface (https://standardschema.dev), which Zod, Valibot,
 * ArkType and others implement. Copied, because the package holds nothing but these types.
 */
export interface StandardSchema<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
}

export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

export interface StandardIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export type SchemaOutput<Schema> =
  Schema extends { readonly "~standard": { readonly types?: infer Types } }
    ? NonNullable<Types> extends { readonly output: infer Output } ? Output : unknown
    : unknown;

export function isStandardSchema(value: unknown): value is StandardSchema {
  return (typeof value === "object" || typeof value === "function") && value !== null && "~standard" in value;
}

/** The path of an issue in dot notation, "" for the value as a whole. */
export function issueField(issue: StandardIssue): string {
  return (issue.path ?? []).map((part) => String(typeof part === "object" ? part.key : part)).join(".");
}

/** Run a schema. Rejects if the schema itself throws. */
export async function runSchema(schema: StandardSchema, value: unknown): Promise<StandardResult<unknown>> {
  // Zod's "~standard" tries synchronously first. With an async rule that runs the rule
  // twice, and if the rule throws, the first attempt is an unhandled rejection.
  const zod = schema as { safeParseAsync?: (value: unknown) => Promise<{ data?: unknown; error?: { issues: StandardIssue[] } }> };
  if (schema["~standard"].vendor === "zod" && typeof zod.safeParseAsync === "function") {
    const { data, error } = await zod.safeParseAsync(value);
    return error ? { issues: error.issues } : { value: data };
  }
  return schema["~standard"].validate(value);
}

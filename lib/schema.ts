import { z } from "zod";

/**
 * Single source of truth for a user-defined extraction schema.
 *
 * A FieldSpec[] compiles to two artifacts:
 *   1. buildResponseFormat()  -> JSON Schema for OpenAI structured outputs (strict mode)
 *   2. buildValueSchema()     -> Zod validators for the response and the exported payload
 *
 * We hand-write the JSON Schema instead of running Zod through zod-to-json-schema because
 * strict mode has non-negotiable requirements (every object needs additionalProperties:false,
 * every property must be in `required`, optionality is expressed only as a nullable union,
 * and `format`/`pattern`/`minLength` are rejected). Generating it directly is less code than
 * post-processing a generated schema into compliance.
 */

export const FIELD_TYPES = [
  "string",
  "number",
  "boolean",
  "date",
  "enum",
  "string_list",
  "table",
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

/** A cell holds one value, so types that hold several, or need their own options, are out. */
export const COLUMN_TYPES = ["string", "number", "date", "boolean"] as const;

export type ColumnType = (typeof COLUMN_TYPES)[number];

export const MAX_FIELDS = 25;
export const MAX_TABLE_FIELDS = 2;
export const MAX_TABLE_COLUMNS = 8;

// Becomes a JSON key and a column id. Keep it boring. Having no "." in it matters: table
// cells are keyed `field.row.column`.
const keySchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,47}$/,
    "key must be snake_case, start with a letter, max 48 chars",
  );

export const columnSpecSchema = z.object({
  key: keySchema,
  label: z.string().min(1).max(80),
  type: z.enum(COLUMN_TYPES),
  description: z.string().max(300).default(""),
});

export type ColumnSpec = z.infer<typeof columnSpecSchema>;

export const fieldSpecSchema = z
  .object({
    key: keySchema,
    label: z.string().min(1).max(80),
    type: z.enum(FIELD_TYPES),
    // Fed to the model verbatim. This is the highest-leverage field in the whole app.
    description: z.string().max(300).default(""),
    enumValues: z.array(z.string().min(1).max(60)).min(2).max(20).optional(),
    columns: z
      .array(columnSpecSchema)
      .max(MAX_TABLE_COLUMNS, `max ${MAX_TABLE_COLUMNS} columns per table`)
      .optional(),
  })
  .superRefine((spec, ctx) => {
    if (spec.type === "table" && !spec.columns?.length) {
      ctx.addIssue({
        code: "custom",
        path: ["columns"],
        message: "table fields need at least 1 column",
      });
    }
    if (spec.type !== "table" && spec.columns) {
      ctx.addIssue({
        code: "custom",
        path: ["columns"],
        message: "only table fields can have columns",
      });
    }
    const columnKeys = new Set<string>();
    for (const [i, column] of (spec.columns ?? []).entries()) {
      if (columnKeys.has(column.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["columns", i, "key"],
          message: `duplicate column key "${column.key}"`,
        });
      }
      columnKeys.add(column.key);
    }
    if (spec.type === "enum" && (!spec.enumValues || spec.enumValues.length < 2)) {
      ctx.addIssue({
        code: "custom",
        path: ["enumValues"],
        message: "enum fields need at least 2 allowed values",
      });
    }
    if (spec.type === "enum" && spec.enumValues) {
      const seen = new Set(spec.enumValues.map((v) => v.toLowerCase()));
      if (seen.size !== spec.enumValues.length) {
        ctx.addIssue({
          code: "custom",
          path: ["enumValues"],
          message: "enum values must be unique (case-insensitive)",
        });
      }
    }
  });

export type FieldSpec = z.infer<typeof fieldSpecSchema>;

export const schemaSpecSchema = z
  .array(fieldSpecSchema)
  .min(1, "define at least one field")
  .max(MAX_FIELDS, `max ${MAX_FIELDS} fields on the demo path`)
  .superRefine((specs, ctx) => {
    const seen = new Set<string>();
    for (const [i, s] of specs.entries()) {
      if (seen.has(s.key)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "key"],
          message: `duplicate field key "${s.key}"`,
        });
      }
      seen.add(s.key);
    }
    if (specs.filter((s) => s.type === "table").length > MAX_TABLE_FIELDS) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: `max ${MAX_TABLE_FIELDS} table fields per schema`,
      });
    }
  });

/* -------------------------------------------------------------------------- */
/* JSON Schema (OpenAI structured outputs, strict: true)                       */
/* -------------------------------------------------------------------------- */

type JsonSchema = Record<string, unknown>;

/** What a field and a table column share: enough to describe and check one value. */
type ValueSpec = Pick<FieldSpec, "label" | "description" | "enumValues"> & {
  type: Exclude<FieldType, "table">;
};

const TYPE_HINTS: Record<FieldType, string> = {
  string: "Plain text as it appears in the document.",
  number: "A number only — no currency symbols, thousands separators, or units.",
  boolean: "true or false.",
  date: "An ISO 8601 calendar date, YYYY-MM-DD.",
  enum: "Exactly one of the allowed values.",
  string_list: "An array of short strings, one per distinct item.",
  table: "One entry per row the document lists, in document order.",
};

function describe(spec: Pick<FieldSpec, "label" | "type" | "description">): string {
  const parts = [spec.label, spec.description?.trim(), TYPE_HINTS[spec.type]].filter(
    Boolean,
  ) as string[];
  return `${parts.join(" — ")} Use null if the document does not state this.`;
}

function valueJsonSchema(spec: ValueSpec): JsonSchema {
  const description = describe(spec);
  switch (spec.type) {
    case "string":
    case "date":
      return { type: ["string", "null"], description };
    case "number":
      return { type: ["number", "null"], description };
    case "boolean":
      return { type: ["boolean", "null"], description };
    case "enum":
      // Strict mode expresses "nullable enum" by putting null in the enum list too.
      return {
        type: ["string", "null"],
        enum: [...(spec.enumValues ?? []), null],
        description,
      };
    case "string_list":
      return {
        type: ["array", "null"],
        items: { type: "string" },
        description,
      };
  }
}

const QUOTE_DESCRIPTION =
  "The exact contiguous substring of the document that supports `value`, copied character for character. " +
  "Must be null if and only if `value` is null.";

const ROW_QUOTE_DESCRIPTION =
  "The shortest contiguous substring of the document that contains this whole row, copied " +
  "character for character. Every cell quote in the row must be a substring of it.";

function strictObject(properties: Record<string, JsonSchema>): JsonSchema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function cellJsonSchema(spec: ValueSpec): JsonSchema {
  return strictObject({
    value: valueJsonSchema(spec),
    quote: { type: ["string", "null"], description: QUOTE_DESCRIPTION },
  });
}

/** No `maxItems` on rows: the cap is enforced in verifyTable(), where hitting it is counted. */
function tableJsonSchema(spec: FieldSpec): JsonSchema {
  return strictObject({
    rows: {
      type: ["array", "null"],
      description: describe(spec),
      items: strictObject({
        row_quote: { type: "string", description: ROW_QUOTE_DESCRIPTION },
        cells: strictObject(
          Object.fromEntries((spec.columns ?? []).map((c) => [c.key, cellJsonSchema(c)])),
        ),
      }),
    },
  });
}

/**
 * Every cell is {value, quote} rather than a bare value, inside tables too. This is what makes the
 * citation feature structural instead of a bolt-on: the model cannot return a value
 * without also committing to where it came from.
 */
export function buildResponseFormat(specs: FieldSpec[], name = "extraction") {
  const properties: Record<string, JsonSchema> = {};

  for (const spec of specs) {
    const { type } = spec;
    properties[spec.key] =
      type === "table" ? tableJsonSchema(spec) : cellJsonSchema({ ...spec, type });
  }

  return {
    type: "json_schema" as const,
    json_schema: {
      name,
      strict: true,
      schema: strictObject({ fields: strictObject(properties) }),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Zod validators                                                              */
/* -------------------------------------------------------------------------- */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(v: string): boolean {
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

/** Strict per-field validator, applied with safeParse so one bad cell can't nuke the run. */
export function buildValueSchema(
  spec: Pick<FieldSpec, "type" | "enumValues" | "columns">,
): z.ZodTypeAny {
  switch (spec.type) {
    case "string":
      return z.string().trim().min(1);
    case "number":
      return z.number().finite();
    case "boolean":
      return z.boolean();
    case "date":
      return z.string().regex(ISO_DATE).refine(isRealDate, "not a real calendar date");
    case "enum":
      return z.enum(spec.enumValues as [string, ...string[]]);
    case "string_list":
      return z.array(z.string().trim().min(1)).min(1);
    case "table":
      return z
        .array(
          z.object(
            Object.fromEntries(
              (spec.columns ?? []).map((c) => [c.key, buildValueSchema(c).nullable()]),
            ),
          ),
        )
        .min(1);
  }
}

/**
 * Deliberately loose. Structured outputs makes the shape near-certain, but a demo that
 * runs unattended for months should degrade one cell at a time, not 500 the whole request
 * because the model emitted a number where a string was declared.
 *
 * A table arrives as `rows` instead of a value and quote. It stays unknown here and is
 * narrowed one row at a time in verifyTable(), so a malformed row only costs that row.
 */
export const cellEnvelopeSchema = z.object({
  value: z.unknown().optional(),
  quote: z.union([z.string(), z.null()]).catch(null),
  rows: z.unknown().optional(),
});

export const extractionEnvelopeSchema = z.object({
  fields: z.record(z.string(), cellEnvelopeSchema),
});

/** Validates the flat {key: value|null} payload used by the JSON/CSV export. */
export function buildOutputSchema(specs: FieldSpec[]) {
  return z.object(
    Object.fromEntries(
      specs.map((s) => [s.key, buildValueSchema(s).nullable()]),
    ) as Record<string, z.ZodTypeAny>,
  );
}

/**
 * Stable serialization used for cache keys. Order- and formatting-independent, except for a
 * table's columns: they are displayed in the order given, so that order counts.
 */
export function canonicalizeSchema(specs: FieldSpec[]): string {
  return JSON.stringify(
    specs
      .map((s) => ({
        k: s.key,
        t: s.type,
        d: (s.description ?? "").trim(),
        e: s.enumValues ?? null,
        c:
          s.columns?.map((c) => ({
            k: c.key,
            t: c.type,
            d: (c.description ?? "").trim(),
          })) ?? null,
      }))
      .sort((a, b) => a.k.localeCompare(b.k)),
  );
}

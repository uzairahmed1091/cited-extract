import { describe, expect, it } from "vitest";
import { buildUserPrompt, maxCompletionTokens } from "../extract";
import {
  MAX_TABLE_COLUMNS,
  buildOutputSchema,
  buildResponseFormat,
  canonicalizeSchema,
  extractionEnvelopeSchema,
  fieldSpecSchema,
  schemaSpecSchema,
  type ColumnSpec,
  type FieldSpec,
} from "../schema";
import { INVOICE_FIELDS, TABLE_SPEC } from "./fixtures";

const column = (key: string): ColumnSpec => ({
  key,
  label: key,
  type: "string",
  description: "",
});
const table = (key: string, columns: ColumnSpec[]): FieldSpec => ({
  key,
  label: key,
  type: "table",
  description: "",
  columns,
});

describe("table field specs", () => {
  it("accepts a table with columns", () => {
    expect(schemaSpecSchema.safeParse(INVOICE_FIELDS).success).toBe(true);
  });

  it("needs between 1 and the maximum number of columns", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => column(`c${i}`));
    expect(fieldSpecSchema.safeParse(table("t", [])).success).toBe(false);
    expect(fieldSpecSchema.safeParse({ ...table("t", []), columns: undefined }).success).toBe(
      false,
    );
    expect(fieldSpecSchema.safeParse(table("t", many(MAX_TABLE_COLUMNS))).success).toBe(true);
    expect(fieldSpecSchema.safeParse(table("t", many(MAX_TABLE_COLUMNS + 1))).success).toBe(
      false,
    );
  });

  it("rejects duplicate, badly named and unsupported columns", () => {
    const parse = (columns: unknown[]) =>
      fieldSpecSchema.safeParse({ ...table("t", []), columns }).success;
    expect(parse([column("a"), column("a")])).toBe(false);
    expect(parse([column("a.b")])).toBe(false);
    expect(parse([{ ...column("a"), type: "enum" }])).toBe(false);
    expect(parse([{ ...column("a"), type: "string_list" }])).toBe(false);
    expect(parse([{ ...column("a"), type: "table" }])).toBe(false);
  });

  it("rejects columns on anything that is not a table", () => {
    const spec = { key: "a", label: "a", type: "string", columns: [column("b")] };
    expect(fieldSpecSchema.safeParse(spec).success).toBe(false);
  });

  it("allows two tables per schema, not three", () => {
    const tables = ["a", "b", "c"].map((key) => table(key, [column("x")]));
    expect(schemaSpecSchema.safeParse(tables.slice(0, 2)).success).toBe(true);
    expect(schemaSpecSchema.safeParse(tables).success).toBe(false);
  });
});

describe("buildResponseFormat", () => {
  it("matches the snapshot for a schema with a table", () => {
    const scalar = INVOICE_FIELDS.find((f) => f.key === "subtotal")!;
    const small = { ...TABLE_SPEC, columns: TABLE_SPEC.columns!.slice(1, 3) };
    expect(buildResponseFormat([scalar, small])).toMatchSnapshot();
  });

  it("follows strict mode on every object it contains", () => {
    let objects = 0;
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node !== "object" || node === null) return;
      const schema = node as Record<string, unknown>;
      if (schema.type === "object") {
        objects++;
        expect(schema.additionalProperties).toBe(false);
        expect(schema.required).toEqual(Object.keys(schema.properties as object));
      }
      Object.values(schema).forEach(walk);
    };
    walk(buildResponseFormat(INVOICE_FIELDS).json_schema.schema);
    // Root, fields, 8 scalars, the table, its row, its cells, and 5 columns.
    expect(objects).toBe(18);
  });
});

describe("table validation and export", () => {
  it("accepts rows of nullable cells, and a null table", () => {
    const output = buildOutputSchema([TABLE_SPEC]);
    const row = { sku: null, description: "Fee", quantity: 1, unit_price: 120, amount: 120 };
    expect(output.safeParse({ line_items: [row] }).success).toBe(true);
    expect(output.safeParse({ line_items: null }).success).toBe(true);
    expect(output.safeParse({ line_items: [] }).success).toBe(false);
    expect(output.safeParse({ line_items: [{ ...row, amount: "120" }] }).success).toBe(false);
  });

  it("lets a malformed table through the envelope", () => {
    const parse = (line_items: unknown) =>
      extractionEnvelopeSchema.safeParse({ fields: { line_items } }).success;
    expect(parse({ rows: [null, 4, { cells: "?" }] })).toBe(true);
    expect(parse({ rows: "nonsense" })).toBe(true);
    expect(parse({ rows: null })).toBe(true);
  });
});

describe("canonicalizeSchema", () => {
  it("ignores field order but not column order, type or description", () => {
    const key = (spec: FieldSpec) => canonicalizeSchema([spec]);
    const base = table("t", [column("a"), column("b")]);
    expect(canonicalizeSchema([...INVOICE_FIELDS].reverse())).toBe(
      canonicalizeSchema(INVOICE_FIELDS),
    );
    expect(key(table("t", [column("b"), column("a")]))).not.toBe(key(base));
    expect(key(table("t", [{ ...column("a"), type: "number" }, column("b")]))).not.toBe(
      key(base),
    );
    expect(key(table("t", [{ ...column("a"), description: "x" }, column("b")]))).not.toBe(
      key(base),
    );
  });
});

describe("prompt and token budget", () => {
  it("lists a table's columns under it", () => {
    const spec = table("items", [{ ...column("qty"), type: "number", description: "Units." }]);
    expect(buildUserPrompt([spec], "doc")).toContain(
      "- items (table) — items\n  - qty (number) — qty — Units.\n",
    );
  });

  it("raises the budget, and its ceiling, only for tables", () => {
    const scalars = (n: number) =>
      Array.from({ length: n }, (_, i): FieldSpec => ({ ...column(`f${i}`) }));
    expect(maxCompletionTokens(scalars(7))).toBe(256 + 7 * 150);
    expect(maxCompletionTokens(scalars(30))).toBe(4096);
    expect(maxCompletionTokens([table("t", [column("a"), column("b")])])).toBe(
      256 + 150 + 30 * (2 * 45 + 60),
    );
    expect(maxCompletionTokens(INVOICE_FIELDS)).toBe(8192);
  });
});

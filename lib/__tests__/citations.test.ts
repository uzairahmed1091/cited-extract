import { describe, expect, it } from "vitest";
import { checkTable } from "../checks";
import {
  describeCitation,
  highlightState,
  nestCitations,
  numberCitations,
  rowOf,
  type TextNode,
} from "../citations";
import { verifyCells, type Cell } from "../extract";
import { formatValue } from "../format";
import type { FieldSpec } from "../schema";
import { INVOICE_FIELDS, INVOICE_TEXT, TABLE_SPEC, rawInvoice, rawRow, rawRows } from "./fixtures";

const invoice = (rows: unknown = rawRows()) =>
  verifyCells(
    INVOICE_FIELDS,
    { ...rawInvoice(), line_items: { rows, quote: null } },
    INVOICE_TEXT,
  );
const tableIn = (cells: Cell[]) => cells.find((c) => c.key === "line_items")!;
const fakeRow = () => rawRow(["LP-9999", "Gold foil stamping", "2", "50.00", "100.00"]);

/** Every character of the source exactly once, in order, children included. */
function flatten(source: string, nodes: TextNode[]): string {
  return nodes
    .map((n) => (n.citation ? flatten(source, n.children) : source.slice(n.start, n.end)))
    .join("");
}

describe("numberCitations", () => {
  it("numbers scalars and tables in reading order, with rows inside the table", () => {
    const { order, numbers } = numberCitations(INVOICE_TEXT, invoice());
    expect(order).toHaveLength(12);
    expect(numbers.get("vendor_name")).toBe("1");
    expect(numbers.get("line_items")).toBe("6");
    expect(order.slice(5, 10).map((key) => numbers.get(key))).toEqual([
      "6.1",
      "6.2",
      "6.3",
      "6.4",
      "6.5",
    ]);
    expect(numbers.get("subtotal")).toBe("7");
    expect(numbers.get("total")).toBe("8");
    expect(numbers.has("po_number")).toBe(false);
  });

  it("gives no number to a row that was discarded", () => {
    const { order, numbers } = numberCitations(INVOICE_TEXT, invoice([fakeRow(), ...rawRows()]));
    expect(numbers.has("line_items.0")).toBe(false);
    expect(numbers.get("line_items.1")).toBe("6.1");
    expect(order).toHaveLength(12);
  });

  it("numbers both a scalar and a table when the scalar's quote sits in the first row", () => {
    const text = "Widget   2   5.00   10.00\nSubtotal 10.00";
    const subtotal = INVOICE_FIELDS.find((f) => f.key === "subtotal")!;
    const cells = verifyCells(
      [subtotal, TABLE_SPEC],
      {
        subtotal: { value: 10, quote: "10.00" },
        line_items: { rows: [rawRow([null, "Widget", "2", "5.00", "10.00"])], quote: null },
      },
      text,
    );
    const { numbers, order } = numberCitations(text, cells);
    expect(order).toEqual(["line_items.0", "subtotal"]);
    expect(numbers.get("subtotal")).toBe("2");

    const row = nestCitations(text, cells)[0];
    expect(row.citation?.key).toBe("line_items.0");
    const scalar = row.citation && row.children.find((n) => n.citation?.key === "subtotal");
    expect(scalar?.citation && scalar.children[0].citation?.key).toBe("line_items.0.amount");
    expect(flatten(text, nestCitations(text, cells))).toBe(text);
  });
});

describe("nestCitations", () => {
  it("covers the source exactly, with each row's cells inside the row", () => {
    const nodes = nestCitations(INVOICE_TEXT, invoice());
    expect(flatten(INVOICE_TEXT, nodes)).toBe(INVOICE_TEXT);
    const rows = nodes.filter((n) => n.citation?.kind === "row");
    expect(
      rows.map((n) => (n.citation ? n.children.filter((c) => c.citation).length : 0)),
    ).toEqual([5, 5, 5, 4, 5]);
  });

  it("splits a scalar that runs past the end of a row", () => {
    const text = "Alpha one\nBeta two";
    const spec: FieldSpec = { key: "note", label: "note", type: "string", description: "" };
    const table: FieldSpec = {
      ...TABLE_SPEC,
      columns: [{ key: "name", label: "name", type: "string", description: "" }],
    };
    const cells = verifyCells(
      [spec, table],
      {
        note: { value: "x", quote: "one\nBeta" },
        line_items: {
          rows: [{ row_quote: "Alpha one", cells: { name: { value: "Alpha", quote: "Alpha" } } }],
          quote: null,
        },
      },
      text,
    );
    const nodes = nestCitations(text, cells);
    expect(flatten(text, nodes)).toBe(text);
    expect(nodes[1]).toMatchObject({ citation: { key: "note" }, continued: true });
  });
});

describe("highlightState", () => {
  const cell = { key: "t.1.a", kind: "cell" } as const;
  const row = { key: "t.1", kind: "row" } as const;
  const scalar = { key: "s", kind: "scalar" } as const;

  it("hides cells until their row is focused", () => {
    expect(highlightState(cell, null, null)).toBe("off");
    expect(highlightState(cell, "t.10.a", null)).toBe("off");
    expect(highlightState(cell, "t.1.b", null)).toBe("soft");
    expect(highlightState(cell, "t.1", null)).toBe("active");
    expect(highlightState(cell, "t.1.a", null)).toBe("active");
    expect(highlightState(cell, "t.1.a", "t.1.a")).toBe("pinned");
  });

  it("frames a focused row and leaves scalars to themselves", () => {
    expect(highlightState(row, null, null)).toBe("rest");
    expect(highlightState(row, "t.1.b", null)).toBe("frame");
    expect(highlightState(row, "t.1", "t.1")).toBe("frame");
    expect(highlightState(row, "s", "s")).toBe("rest");
    expect(highlightState(scalar, "t.1", null)).toBe("rest");
    expect(highlightState(scalar, "s", null)).toBe("active");
    expect(highlightState(scalar, "s", "s")).toBe("pinned");
  });

  it("reads the row out of a key", () => {
    expect([rowOf("t.10.a"), rowOf("t.1"), rowOf("s"), rowOf(null)]).toEqual([
      "t.10",
      "t.1",
      null,
      null,
    ]);
  });
});

describe("describeCitation", () => {
  const label = (key: string, cells = invoice()) => {
    const { numbers } = numberCitations(INVOICE_TEXT, cells);
    const d = describeCitation(key, cells, INVOICE_FIELDS, numbers);
    return d && `${d.number} ${d.name} = ${d.value}`;
  };

  it("names cells, rows and scalars", () => {
    expect(label("line_items.1.unit_price")).toBe("6.2 line_items[1].unit_price = 38.50");
    expect(label("line_items.0.quantity")).toBe("6.1 line_items[0].quantity = 2,000");
    expect(label("line_items.3")).toBe("6.4 line_items[3] = Rush production fee · 120.00");
    expect(label("total")).toBe("8 total = 1,787.00");
    expect(label("missing")).toBeNull();
  });

  it("uses the row's index in the exported JSON, not in the response", () => {
    const cells = invoice([fakeRow(), ...rawRows()]);
    expect(label("line_items.2.unit_price", cells)).toBe(
      "6.2 line_items[1].unit_price = 38.50",
    );
    expect(label("line_items.0", cells)).toBeNull();
  });
});

describe("formatValue", () => {
  it("writes a number the way its quote does", () => {
    expect(formatValue(38.5, "38.50")).toBe("38.50");
    expect(formatValue(148500, "$148,500")).toBe("148,500");
    expect(formatValue(2026, "2026")).toBe("2026");
    expect(formatValue(-5, "-5.0")).toBe("-5.0");
  });

  it("ignores a quote that does not read as the number", () => {
    expect(formatValue(1723, "1.723,00")).toBe("1723");
    expect(formatValue(30, "thirty (30) days")).toBe("30");
    expect(formatValue(30, "thirty days")).toBe("30");
    expect(formatValue(1.5)).toBe("1.5");
  });

  it("formats everything else", () => {
    expect(formatValue(true)).toBe("yes");
    expect(formatValue(["a", "b"])).toBe("a, b");
    expect(formatValue({ a: 1 })).toBe('{"a":1}');
  });
});

describe("checkTable", () => {
  it("passes both checks on the invoice", () => {
    const cells = invoice();
    expect(checkTable(tableIn(cells), cells)).toEqual([
      {
        kind: "product",
        ok: true,
        quantity: "quantity",
        unitPrice: "unit_price",
        amount: "amount",
        matched: 5,
        total: 5,
        failed: [],
      },
      { kind: "sum", ok: true, sum: 1723, subtotal: 1723, subtotalKey: "subtotal" },
    ]);
  });

  it("names the rows that differ, and changes nothing", () => {
    const cells = invoice();
    tableIn(cells).rows![1].cells[4].value = 230;
    const before = structuredClone(cells);
    expect(checkTable(tableIn(cells), cells)).toMatchObject([
      { kind: "product", ok: false, matched: 4, total: 5, failed: [1] },
      { kind: "sum", ok: false, sum: 1722, subtotal: 1723 },
    ]);
    expect(cells).toEqual(before);
  });

  it("allows half a cent of rounding and no more", () => {
    const cells = invoice();
    const amount = tableIn(cells).rows![0].cells[4];
    amount.value = 840.005;
    expect(checkTable(tableIn(cells), cells)[0].ok).toBe(true);
    amount.value = 840.01;
    expect(checkTable(tableIn(cells), cells)[0].ok).toBe(false);
  });

  it("counts only rows with all three cells, and skips discarded rows", () => {
    const rows = rawRows();
    rows[0].cells.quantity = { value: null, quote: null };
    const cells = invoice([...rows, fakeRow()]);
    expect(checkTable(tableIn(cells), cells)).toMatchObject([
      { kind: "product", ok: true, matched: 4, total: 4 },
      { kind: "sum", ok: true, sum: 1723 },
    ]);
  });

  it("returns nothing when neither check applies", () => {
    const cells = invoice().filter((c) => c.key !== "subtotal");
    const table = tableIn(cells);
    for (const row of table.rows!) row.cells = row.cells.slice(0, 2);
    expect(checkTable(table, cells)).toEqual([]);
    expect(checkTable({ ...table, rows: undefined }, cells)).toEqual([]);
  });
});

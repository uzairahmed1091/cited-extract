import { describe, expect, it } from "vitest";
import {
  MAX_TABLE_ROWS,
  MAX_UNCITED_IN_ROW,
  summarize,
  toPlainRecord,
  verifyCells,
  verifyTable,
  type Cell,
} from "../extract";
import { createLocator } from "../locate";
import { buildOutputSchema } from "../schema";
import {
  INVOICE_FIELDS,
  INVOICE_ROWS,
  INVOICE_TEXT,
  TABLE_SPEC,
  rawInvoice,
  rawRow,
  rawRows,
} from "./fixtures";

const verify = (rows: unknown, text = INVOICE_TEXT) =>
  verifyTable(TABLE_SPEC, rows, createLocator(text), text);
const cellOf = (table: Cell, row: number, column: string) =>
  table.rows![row].cells.find((c) => c.key === `line_items.${row}.${column}`)!;
const statuses = (cells: Cell[]) => cells.map((c) => c.status);

describe("verifyTable on the invoice", () => {
  const table = verify(rawRows());

  it("locates every cell the rows state, each inside its own row", () => {
    expect(table.status).toBe("found");
    expect(table.rows).toHaveLength(5);

    INVOICE_ROWS.forEach((quotes, i) => {
      const row = table.rows![i];
      expect(row.status).toBe("found");
      quotes.forEach((quote, c) => {
        const cell = row.cells[c];
        expect(cell.quote).toBe(quote);
        if (quote === null) return;
        expect(cell.status).toBe("found");
        expect(INVOICE_TEXT.slice(cell.span!.start, cell.span!.end)).toBe(quote);
        expect(cell.span!.start).toBeGreaterThanOrEqual(row.span!.start);
        expect(cell.span!.end).toBeLessThanOrEqual(row.span!.end);
      });
    });
  });

  it("leaves the missing SKU not found", () => {
    expect(cellOf(table, 3, "sku")).toMatchObject({
      status: "not_found",
      value: null,
      span: null,
    });
    expect(statuses(table.rows!.flatMap((r) => r.cells)).filter((s) => s === "found")).toHaveLength(
      24,
    );
  });

  it("gives an equal unit price and amount different spans, in column order", () => {
    const unit = cellOf(table, 3, "unit_price").span!;
    const amount = cellOf(table, 3, "amount").span!;
    expect(unit.end).toBeLessThanOrEqual(amount.start);
  });

  it("puts quantity 4 on the quantity, not inside 4 × 6 or 46.75", () => {
    const quantity = cellOf(table, 4, "quantity").span!;
    expect(quantity.start).toBe(INVOICE_TEXT.indexOf("set of 250      4") + 16);
    expect(cellOf(table, 4, "unit_price").span!.start).toBeGreaterThan(quantity.end);
  });
});

describe("verifyTable when the model gets it wrong", () => {
  it("demotes a fabricated row and every cell in it", () => {
    const fake = rawRow(["LP-9999", "Gold foil stamping", "2", "50.00", "100.00"]);
    const table = verify([...rawRows(), fake]);
    const row = table.rows![5];
    expect(table.status).toBe("found");
    expect(row).toMatchObject({
      status: "unverified",
      reason: "not_located",
      span: null,
      rejected: fake,
    });
    expect(statuses(row.cells)).toEqual(Array(5).fill("unverified"));
    expect(row.cells.every((c) => c.value === null && c.span === null)).toBe(true);
    expect(row.cells[1].rejected).toEqual({
      value: "Gold foil stamping",
      quote: "Gold foil stamping",
    });
  });

  it("demotes a cell quoted from a different row", () => {
    const rows = rawRows();
    rows[1].cells.amount = { value: 345, quote: "345.00" };
    const table = verify(rows);
    expect(table.rows![1].status).toBe("found");
    expect(cellOf(table, 1, "amount")).toMatchObject({
      status: "unverified",
      value: null,
      rejected: { value: 345, quote: "345.00" },
    });
    expect(cellOf(table, 1, "unit_price").status).toBe("found");
  });

  it("demotes a value that arrives without a quote", () => {
    const rows = rawRows();
    rows[3].cells.sku = { value: "LP-0000", quote: null };
    expect(cellOf(verify(rows), 3, "sku").status).toBe("unverified");
  });

  it("marks a cell of the wrong type invalid and keeps the rest of the row", () => {
    const rows = rawRows();
    rows[0].cells.quantity = { value: "two thousand", quote: "2,000" };
    const table = verify(rows);
    expect(cellOf(table, 0, "quantity")).toMatchObject({
      status: "invalid",
      value: null,
      rejected: { value: "two thousand", quote: "2,000" },
    });
    expect(cellOf(table, 0, "amount").status).toBe("found");
  });

  it("does not accept punctuation as evidence, but does accept a tick", () => {
    const text = "Widget - 4 | \u2713";
    const spec = {
      ...TABLE_SPEC,
      columns: [
        { key: "name", label: "name", type: "string" as const, description: "" },
        { key: "in_stock", label: "in_stock", type: "boolean" as const, description: "" },
      ],
    };
    const cells = (nameQuote: string) =>
      verifyTable(
        spec,
        [
          {
            row_quote: text,
            cells: {
              name: { value: "Sprocket", quote: nameQuote },
              in_stock: { value: true, quote: "\u2713" },
            },
          },
        ],
        createLocator(text),
        text,
      ).rows![0].cells;
    for (const quote of ["-", "|", "- ", "\u00ad"]) {
      expect(statuses(cells(quote))).toEqual(["unverified", "found"]);
    }
  });

  it("treats an omitted column as not found, even one named like a built-in", () => {
    const spec = {
      ...TABLE_SPEC,
      columns: [
        { key: "constructor", label: "c", type: "string" as const, description: "" },
      ],
    };
    const check = (rowQuote: string) =>
      verifyTable(
        spec,
        [{ row_quote: rowQuote, cells: {} }],
        createLocator(INVOICE_TEXT),
        INVOICE_TEXT,
      ).rows![0].cells[0].status;
    expect(check("Rush production fee")).toBe("not_found");
    expect(check("not in the document")).toBe("not_found");
  });

  it("rejects a row quote that covers the whole table", () => {
    const rows = rawRows();
    const start = INVOICE_TEXT.indexOf("LP-1150");
    const end = INVOICE_TEXT.indexOf("187.00") + "187.00".length;
    // Real quotes from three different rows, stitched into one that doesn't exist.
    const mixed = {
      row_quote: INVOICE_TEXT.slice(start, end),
      cells: {
        ...rows[0].cells,
        quantity: rows[1].cells.quantity,
        amount: rows[4].cells.amount,
      },
    };
    const table = verify([mixed, ...rows]);
    expect(table.rows![0]).toMatchObject({
      status: "unverified",
      reason: "too_much_text",
      span: null,
      rejected: mixed,
    });
    expect(statuses(table.rows![0].cells)).toEqual(Array(5).fill("unverified"));
    // It gave its text back, so the real rows are all still found.
    expect(table.rows!.slice(1).map((r) => r.status)).toEqual(Array(5).fill("found"));
  });

  it("limits uncited text, not the length of a row", () => {
    const row = (description: string, cited: boolean) =>
      verify(
        [
          {
            row_quote: `${description} 4`,
            cells: {
              description: cited
                ? { value: description, quote: description }
                : { value: null, quote: null },
              quantity: { value: 4, quote: "4" },
            },
          },
        ],
        `${description} 4`,
      ).rows![0].status;

    const limit = "x".repeat(MAX_UNCITED_IN_ROW);
    expect(row(limit, false)).toBe("found");
    expect(row(`${limit}x`, false)).toBe("unverified");
    expect(row("A long wrapped\ndescription ".repeat(40).trim(), true)).toBe("found");
    // Dot leaders, rules and gaps are layout, not text.
    expect(row(`Fee ${". ".repeat(300)}-----\n\n     |`, false)).toBe("found");
  });

  it("rejects a row with no verified cell, and gives its text back", () => {
    const real = rawRow([null, "Rush production fee", "1", "120.00", "120.00"]);
    const none = { value: null, quote: null };
    const blank = {
      ...real,
      cells: {
        sku: none,
        description: none,
        quantity: none,
        unit_price: none,
        amount: none,
      },
    };
    const wrong = {
      ...real,
      cells: {
        ...blank.cells,
        description: { value: "Gold foil", quote: "Gold foil" },
        amount: { value: "lots", quote: "120.00" },
      },
    };
    const table = verify([blank, wrong, real]);
    expect(table.rows!.map((r) => [r.status, r.reason])).toEqual([
      ["unverified", "no_cells"],
      ["unverified", "no_cells"],
      ["found", undefined],
    ]);
    expect(table.rows!.slice(0, 2).every((r) => r.span === null)).toBe(true);
    // Each cell keeps its own reason.
    expect(statuses(table.rows![1].cells)).toEqual([
      "not_found",
      "unverified",
      "not_found",
      "not_found",
      "invalid",
    ]);
    expect(verify([blank]).status).toBe("unverified");

    const record = toPlainRecord([verify([blank, wrong])]);
    expect(record.line_items).toBeNull();
  });

  it("does not let the same text back two rows", () => {
    const rows = rawRows();
    const table = verify([rows[0], rows[0], rows[1]]);
    expect(table.rows!.map((r) => r.status)).toEqual(["found", "unverified", "found"]);
  });

  it("finds rows returned out of order, still without reusing a line", () => {
    const rows = rawRows();
    const table = verify([rows[2], rows[0], rows[2], rows[1]]);
    expect(table.rows!.map((r) => r.status)).toEqual([
      "found",
      "found",
      "unverified",
      "found",
    ]);
  });

  it("accepts several rows written on one line", () => {
    const text = "Items: Widget 4 2.50 10.00; Gadget 2 4.00 8.00";
    const table = verify(
      [
        rawRow([null, "Widget", "4", "2.50", "10.00"]),
        rawRow([null, "Gadget", "2", "4.00", "8.00"]),
      ],
      text,
    );
    expect(table.rows!.map((r) => r.status)).toEqual(["found", "found"]);
    expect(cellOf(table, 1, "amount").quote).toBe("8.00");
  });

  it("gives identical lines a row each, in order", () => {
    const line = "Widget   2   5.00   10.00";
    const text = `${line}\n${line}`;
    const raw = rawRow([null, "Widget", "2", "5.00", "10.00"]);
    const table = verify([raw, raw, raw], text);
    expect(table.rows!.map((r) => r.span?.start ?? null)).toEqual([0, line.length + 1, null]);
  });

  it("only loses the malformed rows", () => {
    const rows = rawRows();
    const table = verify([
      null,
      "row",
      { row_quote: 5, cells: {} },
      { row_quote: rows[0].row_quote, cells: "?" },
      { row_quote: rows[1].row_quote, cells: { ...rows[1].cells, amount: 231 } },
      rows[2],
    ]);
    expect(table.status).toBe("found");
    expect(table.rows!.map((r) => r.status)).toEqual([
      "unverified",
      "unverified",
      "unverified",
      "unverified",
      "found",
      "found",
    ]);
    // The right type, but nothing to cite it with.
    expect(cellOf(table, 4, "amount").status).toBe("unverified");
  });

  it("is unverified when rows came back but none were located", () => {
    const table = verify([rawRow(["X-1", "Nothing like this", "9", "9.99", "89.91"])]);
    expect(table.status).toBe("unverified");
  });

  it("is not found for null or empty rows, and invalid for anything else", () => {
    for (const rows of [null, undefined, []]) {
      const table = verify(rows);
      expect(table.status).toBe("not_found");
      expect(table.rows).toBeUndefined();
    }
    expect(verify("nonsense").status).toBe("invalid");
  });

  it("caps the rows and counts what it dropped", () => {
    const lines = Array.from({ length: MAX_TABLE_ROWS + 3 }, (_, i) => `Item-${100 + i}   7`);
    const rows = lines.map((l, i) => rawRow([null, `Item-${100 + i}`, "7", null, null]));
    const table = verify(rows, lines.join("\n"));
    expect(table.rows).toHaveLength(MAX_TABLE_ROWS);
    expect(table.truncatedRows).toBe(3);
    expect(verify(rawRows()).truncatedRows).toBeUndefined();
  });
});

describe("the whole invoice", () => {
  const cells = verifyCells(INVOICE_FIELDS, rawInvoice(), INVOICE_TEXT);

  it("counts table cells individually", () => {
    expect(summarize(cells)).toEqual({ found: 31, not_found: 2, unverified: 0, invalid: 0 });
  });

  it("counts a table with no rows once", () => {
    const raw = { ...rawInvoice(), line_items: { rows: null, quote: null } };
    expect(summarize(verifyCells(INVOICE_FIELDS, raw, INVOICE_TEXT))).toMatchObject({
      found: 7,
      not_found: 2,
    });
  });

  it("exports tables as plain rows that pass the output schema", () => {
    const record = toPlainRecord(cells);
    expect(buildOutputSchema(INVOICE_FIELDS).safeParse(record).success).toBe(true);
    expect((record.line_items as unknown[])[3]).toEqual({
      sku: null,
      description: "Rush production fee",
      quantity: 1,
      unit_price: 120,
      amount: 120,
    });
  });

  it("never exports a row it could not verify", () => {
    const fake = rawRow(["LP-9999", "Gold foil stamping", "2", "50.00", "100.00"]);
    const exported = (rows: unknown) =>
      toPlainRecord(
        verifyCells(
          INVOICE_FIELDS,
          { ...rawInvoice(), line_items: { rows, quote: null } },
          INVOICE_TEXT,
        ),
      ).line_items;
    expect(exported([fake, ...rawRows()])).toHaveLength(5);
    expect(exported([fake])).toBeNull();
    expect(exported(null)).toBeNull();
  });
});

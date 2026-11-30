import { SAMPLES } from "../samples";

// The sample itself, so these tests cover the text the PDF really produces.
const invoice = SAMPLES.find((s) => s.id === "commercial-invoice")!;

export const INVOICE_FIELDS = invoice.fields;
export const INVOICE_TEXT = invoice.text;
export const TABLE_SPEC = INVOICE_FIELDS.find((f) => f.type === "table")!;

/** What each row says, in column order. A null is a cell the row does not state. */
export const INVOICE_ROWS: Array<Array<string | null>> = [
  ["LP-1150", "Kraft coffee bags, 12 oz, 2-color print", "2,000", "0.42", "840.00"],
  ["LP-2210", "Matte labels, 3 × 4 in, roll of 500", "6", "38.50", "231.00"],
  ["LP-0920", "Recycled shipping boxes, 10 × 8 × 4 in", "300", "1.15", "345.00"],
  [null, "Rush production fee", "1", "120.00", "120.00"],
  ["LP-3305", "Postcards, 4 × 6, double-sided, set of 250", "4", "46.75", "187.00"],
];

type RawCell = { value: unknown; quote: string | null };
export type RawRow = { row_quote: string; cells: Record<string, RawCell> };

/**
 * A row the way the model returns one. Quotes are joined with single spaces, not the run of
 * spaces in the text, because that is what models actually send back.
 */
export function rawRow(quotes: Array<string | null>): RawRow {
  const cells: Record<string, RawCell> = {};
  TABLE_SPEC.columns!.forEach((column, i) => {
    const quote = quotes[i];
    cells[column.key] = {
      value:
        quote !== null && column.type === "number" ? Number(quote.replace(/,/g, "")) : quote,
      quote,
    };
  });
  return { row_quote: quotes.filter((q) => q !== null).join(" "), cells };
}

export const rawRows = (): RawRow[] => INVOICE_ROWS.map(rawRow);

/** A complete, well-behaved model response for the invoice. */
export function rawInvoice() {
  return {
    vendor_name: { value: "Lantern & Oak Printworks", quote: "LANTERN & OAK PRINTWORKS" },
    invoice_number: { value: "LO-2026-0418", quote: "LO-2026-0418" },
    issue_date: { value: "2026-11-03", quote: "November 3, 2026" },
    due_date: { value: "2026-12-03", quote: "December 3, 2026" },
    bill_to: { value: "Fernbrook Coffee Roasters", quote: "Fernbrook Coffee Roasters" },
    line_items: { rows: rawRows() as unknown, quote: null },
    subtotal: { value: 1723, quote: "1,723.00" },
    total: { value: 1787, quote: "1,787.00" },
    po_number: { value: null, quote: null },
  };
}

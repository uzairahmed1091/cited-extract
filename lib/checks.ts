import { columnKey, verifiedRows, type Cell, type TableRow } from "./extract";

/**
 * Arithmetic a reader would otherwise do by hand. Display only: a check never changes a
 * cell's status. An invoice can be wrong and still be quoted correctly, and the job here is
 * to report what the document says, not to correct it.
 */
export type TableCheck =
  | {
      kind: "product";
      ok: boolean;
      /** Column keys, for the label. */
      quantity: string;
      unitPrice: string;
      amount: string;
      matched: number;
      /** Rows where all three cells were found. The rest can't be checked. */
      total: number;
      /** TableRow.index of each row that differs. */
      failed: number[];
    }
  | { kind: "sum"; ok: boolean; sum: number; subtotal: number; subtotalKey: string };

const QUANTITY = /^(qty|quantity)$/;
const UNIT_PRICE = /^(unit_?price|rate|price)$/;
const AMOUNT = /^(amount|line_?total|total)$/;
const SUBTOTAL = /^subtotal/;

// Half a cent, plus room for binary fractions to land on either side of it.
const TOLERANCE = 0.005 + 1e-9;
const same = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;

function numberIn(row: TableRow, pattern: RegExp): { key: string; value: number } | null {
  const cell = row.cells.find((c) => pattern.test(columnKey(c)));
  return cell?.status === "found" && typeof cell.value === "number"
    ? { key: columnKey(cell), value: cell.value }
    : null;
}

/** The cell holding a row's amount, if it has one that was found. */
export function amountCell(row: TableRow): Cell | undefined {
  return row.cells.find((c) => AMOUNT.test(columnKey(c)) && c.status === "found");
}

export function checkTable(table: Cell, cells: Cell[]): TableCheck[] {
  const rows = verifiedRows(table);
  const checks: TableCheck[] = [];

  const complete = rows.flatMap((row) => {
    const quantity = numberIn(row, QUANTITY);
    const unitPrice = numberIn(row, UNIT_PRICE);
    const amount = numberIn(row, AMOUNT);
    return quantity && unitPrice && amount ? [{ row, quantity, unitPrice, amount }] : [];
  });
  if (complete.length > 0) {
    const failed = complete.filter(
      (r) => !same(r.quantity.value * r.unitPrice.value, r.amount.value),
    );
    checks.push({
      kind: "product",
      ok: failed.length === 0,
      quantity: complete[0].quantity.key,
      unitPrice: complete[0].unitPrice.key,
      amount: complete[0].amount.key,
      matched: complete.length - failed.length,
      total: complete.length,
      failed: failed.map((r) => r.row.index),
    });
  }

  const subtotal = cells.find(
    (c) => SUBTOTAL.test(c.key) && c.status === "found" && typeof c.value === "number",
  );
  const amounts = rows.flatMap((row) => numberIn(row, AMOUNT)?.value ?? []);
  if (subtotal && amounts.length > 0) {
    const sum = amounts.reduce((total, amount) => total + amount, 0);
    checks.push({
      kind: "sum",
      ok: same(sum, subtotal.value as number),
      sum,
      subtotal: subtotal.value as number,
      subtotalKey: subtotal.key,
    });
  }

  return checks;
}

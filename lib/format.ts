/**
 * A number the way its quote writes it: the same decimals, and thousands separators only if
 * the document used them. 38.5 quoted as "38.50" reads "38.50", while a year stays "2026".
 * A quote that doesn't read as this number (say, "1.723,00") decides nothing.
 */
function formatNumber(value: number, quote: string | null | undefined): string {
  const digits = quote?.replace(/[^\d.,-]/g, "") ?? "";
  if (digits === "" || Number(digits.replace(/,/g, "")) !== value) return String(value);

  const decimals = /\.(\d+)$/.exec(digits)?.[1].length ?? 0;
  return value.toLocaleString("en-US", {
    useGrouping: digits.includes(","),
    minimumFractionDigits: Math.min(decimals, 20),
    maximumFractionDigits: 20,
  });
}

export function formatValue(value: unknown, quote?: string | null): string {
  if (Array.isArray(value)) return value.map((v) => formatValue(v)).join(", ");
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return formatNumber(value, quote);
  // Only a rejected value can be an object: whatever the model sent instead of a cell.
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

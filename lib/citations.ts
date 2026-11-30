import { amountCell } from "./checks";
import { columnKey, rowKey, verifiedRows, type Cell, type TableRow } from "./extract";
import { formatValue } from "./format";
import { citationOrder, segmentByCitations, type Span } from "./locate";
import type { FieldSpec } from "./schema";

/**
 * What the result pane and both document views have to agree on: which things can be
 * cited, what number each one wears, and how each looks for a given hover and pin.
 *
 * A key is `field` for a scalar, `field.row` for a table row, `field.row.column` for a cell.
 */
export type CitationKind = "scalar" | "row" | "cell";

export type Citation = { key: string; kind: CitationKind; span: Span };

/** The row a key is, or is in. Null for a scalar. */
export function rowOf(key: string | null): string | null {
  return key?.match(/^[^.]+\.\d+/)?.[0] ?? null;
}

function located(cell: Cell): cell is Cell & { span: Span } {
  return cell.status === "found" && cell.span !== null;
}

/** Every citation in a result. Rows, then scalars, then cells: bottom layer to top. */
export function listCitations(cells: Cell[]): Citation[] {
  const rows: Citation[] = [];
  const scalars: Citation[] = [];
  const inRows: Citation[] = [];

  for (const cell of cells) {
    if (located(cell)) scalars.push({ key: cell.key, kind: "scalar", span: cell.span });
    for (const row of verifiedRows(cell)) {
      if (!row.span) continue;
      rows.push({ key: rowKey(cell.key, row.index), kind: "row", span: row.span });
      for (const c of row.cells) {
        if (located(c)) inRows.push({ key: c.key, kind: "cell", span: c.span });
      }
    }
  }
  return [...rows, ...scalars, ...inRows];
}

/**
 * Footnote numbers in reading order. A table takes one number, where its first row starts,
 * and its rows count up inside it: 6.1, 6.2. `order` is what the stepper walks, which is
 * scalars and rows but not single cells.
 *
 * Tables are slotted in after the scalars are ordered, not ranked alongside them. A scalar
 * often quotes text that also sits in a row (a subtotal equal to the only amount), and
 * ranking them together would drop one of the two as an overlap.
 */
export function numberCitations(
  source: string,
  cells: Cell[],
): { order: string[]; numbers: Map<string, string> } {
  const spans = new Map(cells.filter(located).map((c) => [c.key, c.span]));
  const scalars = citationOrder(
    source,
    [...spans].map(([key, span]) => ({ key, span })),
  ).map((key) => ({ key, start: spans.get(key)!.start, rows: [] as TableRow[] }));
  const tables = cells.flatMap((cell) => {
    const rows = verifiedRows(cell);
    return rows[0]?.span ? [{ key: cell.key, start: rows[0].span.start, rows }] : [];
  });

  const order: string[] = [];
  const numbers = new Map<string, string>();
  [...scalars, ...tables]
    .sort((a, b) => a.start - b.start)
    .forEach(({ key, rows }, i) => {
      numbers.set(key, String(i + 1));
      if (rows.length === 0) order.push(key);
      rows.forEach((row, r) => {
        const id = rowKey(key, row.index);
        numbers.set(id, `${i + 1}.${r + 1}`);
        order.push(id);
      });
    });
  return { order, numbers };
}

/**
 * - `rest`: a scalar or row nobody is pointing at
 * - `off`: a cell whose row isn't focused. Cells only show inside a focused row.
 * - `frame`: a focused row, outlined so that its cells carry the colour
 * - `soft`: a cell in the focused row, but not the one being pointed at
 * - `active` and `pinned`: the thing itself
 */
export type HighlightState = "rest" | "off" | "frame" | "soft" | "active" | "pinned";

export function highlightState(
  { key, kind }: Pick<Citation, "key" | "kind">,
  activeKey: string | null,
  pinnedKey: string | null,
): HighlightState {
  const row = rowOf(key);
  const focused = row !== null && row === rowOf(activeKey);

  if (kind === "row") return focused ? "frame" : "rest";
  if (kind === "cell" && !focused) return "off";
  if (key === pinnedKey) return "pinned";
  if (key === activeKey) return "active";
  if (kind === "scalar") return "rest";
  // Pointing at the whole row lights all of its cells.
  return activeKey === row ? "active" : "soft";
}

/** A description and an amount is how a person would name a line item. */
function rowSummary(row: TableRow): string {
  const found = row.cells.filter((c) => c.status === "found");
  const name =
    found.find((c) => columnKey(c) === "description") ??
    found.find((c) => typeof c.value === "string");
  const parts = [name, amountCell(row)].filter((c): c is Cell => c !== undefined);
  const shown = parts.length > 0 ? parts : found.slice(0, 2);
  return shown.map((c) => formatValue(c.value, c.quote)).join(" · ") || "—";
}

/**
 * The footer's "6.2 line_items[1].unit_price = 38.50". The index counts verified rows, so
 * it is the row's index in the exported JSON even when an earlier row was discarded.
 */
export function describeCitation(
  key: string,
  cells: Cell[],
  fields: FieldSpec[],
  numbers: Map<string, string>,
): { number: string | undefined; name: string; value: string } | null {
  const [fieldKey, , column] = key.split(".");
  const field = fields.find((f) => f.key === fieldKey);
  const cell = cells.find((c) => c.key === fieldKey);
  if (!cell) return null;

  const name = field?.label || fieldKey;
  const id = rowOf(key);
  if (!id) {
    return { number: numbers.get(key), name, value: formatValue(cell.value, cell.quote) };
  }

  const rows = verifiedRows(cell);
  const at = rows.findIndex((r) => rowKey(fieldKey, r.index) === id);
  if (at < 0) return null;

  const number = numbers.get(id);
  if (!column) return { number, name: `${name}[${at}]`, value: rowSummary(rows[at]) };

  const target = rows[at].cells.find((c) => c.key === key);
  if (!target) return null;
  const label = field?.columns?.find((c) => c.key === column)?.label || column;
  return {
    number,
    name: `${name}[${at}].${label}`,
    value: formatValue(target.value, target.quote),
  };
}

/** A stretch of the source: plain text, or a citation that may have others inside it. */
export type TextNode =
  | { citation: null; start: number; end: number }
  | {
      citation: Citation;
      start: number;
      end: number;
      /** The rest of a citation that had to be split around the end of another. */
      continued: boolean;
      children: TextNode[];
    };

type Piece = { citation: Citation; start: number; end: number; continued: boolean };

function nest(start: number, end: number, pieces: Piece[]): TextNode[] {
  const nodes: TextNode[] = [];
  let cursor = start;
  // Outermost first. The sort is stable, so equal spans keep listCitations()'s layer order.
  let rest = [...pieces].sort((a, b) => a.start - b.start || b.end - a.end);

  while (rest.length > 0) {
    const [head, ...others] = rest;
    const inside: Piece[] = [];
    const after: Piece[] = [];
    for (const piece of others) {
      if (piece.start >= head.end) {
        after.push(piece);
        continue;
      }
      inside.push({ ...piece, end: Math.min(piece.end, head.end) });
      if (piece.end > head.end) after.push({ ...piece, start: head.end, continued: true });
    }

    if (head.start > cursor) nodes.push({ citation: null, start: cursor, end: head.start });
    nodes.push({ ...head, children: nest(head.start, head.end, inside) });
    cursor = head.end;
    rest = after.sort((a, b) => a.start - b.start || b.end - a.end);
  }

  if (cursor < end) nodes.push({ citation: null, start: cursor, end });
  return nodes;
}

/**
 * The source as a tree for the text view: cells sit inside rows, and a scalar that quotes
 * text in a row sits inside it as well. Scalars that overlap each other are still settled
 * the old way, where the first one keeps the contested characters.
 */
export function nestCitations(source: string, cells: Cell[]): TextNode[] {
  const citations = listCitations(cells).filter(
    ({ span }) => span.start < span.end && span.end <= source.length,
  );

  const pieces: Piece[] = [];
  const add = (citation: Citation, start: number, end: number) =>
    pieces.push({ citation, start, end, continued: false });

  for (const c of citations) if (c.kind === "row") add(c, c.span.start, c.span.end);

  const scalars = new Map(
    citations.filter((c) => c.kind === "scalar").map((c) => [c.key, c] as const),
  );
  let offset = 0;
  for (const segment of segmentByCitations(source, [...scalars.values()])) {
    const citation = scalars.get(segment.keys[0]);
    if (citation) add(citation, offset, offset + segment.text.length);
    offset += segment.text.length;
  }

  for (const c of citations) if (c.kind === "cell") add(c, c.span.start, c.span.end);

  return nest(0, source.length, pieces);
}

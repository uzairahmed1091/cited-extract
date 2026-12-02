"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { checkTable, type TableCheck } from "@/lib/checks";
import { rowOf } from "@/lib/citations";
import {
  columnKey,
  rowKey,
  summarize,
  verifiedRows,
  type Cell,
  type CellStatus,
  type RowRejection,
  type TableRow,
} from "@/lib/extract";
import { formatValue } from "@/lib/format";
import type { FieldSpec, FieldType } from "@/lib/schema";
import { scrollPaneTo } from "@/lib/scroll";

/**
 * Four statuses render as four visibly different things. This is the point of the table:
 * a viewer should be able to tell at a glance which values are backed by the document,
 * which are absent from it, and which the model made up and we threw away.
 */
const STATUS_LABEL: Record<CellStatus, string> = {
  found: "cited",
  not_found: "not found",
  unverified: "citation not found",
  invalid: "type mismatch",
};

/** Short forms for the eyebrow beside a field name; the schema builder has the long ones. */
const TYPE_SHORT: Record<FieldType, string> = {
  string: "Text",
  number: "Number",
  boolean: "Yes / no",
  date: "Date",
  enum: "One of",
  string_list: "List",
  table: "Table",
};

export function StatusChip({ status, label }: { status: CellStatus; label?: string }) {
  const tone =
    status === "found"
      ? "bg-mark px-1.5 py-0.5 text-on-mark"
      : status === "not_found"
        ? "border border-dashed border-ink-3 px-[5px] py-px text-ink-2"
        : "bg-flag px-1.5 py-0.5 text-paper";
  return (
    <span className={`eyebrow inline-block rounded-[3px] whitespace-nowrap ${tone}`}>
      {label ?? STATUS_LABEL[status]}
    </span>
  );
}

type LinkedProps = {
  cells: Cell[];
  /** Footnote number per field and row key, matching the numbers on the highlights. */
  numbers: Map<string, string>;
  activeKey: string | null;
  pinnedKey: string | null;
  onHoverKey: (key: string | null) => void;
  onSelectKey: (key: string | null) => void;
  /** The pane these rows scroll inside. */
  scrollPane: RefObject<HTMLElement | null>;
  /**
   * Whether that pane is on screen. On a phone only one pane shows at a time, so a pin made
   * while this one was hidden has to be caught up on when it comes back.
   */
  shown: boolean;
};

/**
 * The other half of the two-way link. The document scrolls to a span when its row is
 * pinned; this scrolls the row into view when the pin came from the document or the
 * stepper. Returns a ref callback to hang on each row.
 */
function usePinnedRow(
  pinnedKey: string | null,
  scrollPane: RefObject<HTMLElement | null>,
  shown: boolean,
) {
  const rows = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    if (pinnedKey && shown) scrollPaneTo(scrollPane.current, rows.current.get(pinnedKey));
  }, [pinnedKey, scrollPane, shown]);

  return (key: string) => (el: HTMLElement | null) => {
    if (el) rows.current.set(key, el);
    else rows.current.delete(key);
  };
}

type RowRef = (key: string) => (el: HTMLElement | null) => void;

const ROW_REJECTED: Record<RowRejection, string> = {
  not_located: "This row is not in the document. Discarded.",
  too_much_text: "The quote for this row covers too much text to be one row. Discarded.",
  no_cells: "No value in this row could be verified. Discarded.",
};

function TableCellValue({ cell, row }: { cell: Cell; row: TableRow }) {
  if (cell.status === "not_found") {
    return (
      <span className="block px-1 py-[5px] text-ink-3">
        <span className="inline-block rounded-[2px] border border-dashed border-ink-3 px-[3px] py-0.5 text-[9px] leading-none font-medium tracking-[0.06em] whitespace-nowrap uppercase">
          not found
        </span>
      </span>
    );
  }
  // In a "no_cells" row it was the cells that failed, so each one gives its own reason.
  const why =
    row.status === "unverified" && row.reason !== "no_cells"
      ? ROW_REJECTED[row.reason ?? "not_located"]
      : cell.status === "unverified"
        ? "The quote for this value is not in this row. Discarded."
        : "This value does not match the declared type. Discarded.";
  return (
    <del className="block px-1 py-[5px] text-flag line-through" title={why}>
      {formatValue(cell.rejected?.value, cell.rejected?.quote)}
    </del>
  );
}

function CheckLine({ check, rowNumber }: { check: TableCheck; rowNumber: (i: number) => string }) {
  const money = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const figure = "font-mono text-ink";

  return (
    <li className="flex items-start gap-1.5">
      <svg
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        role="img"
        aria-label={check.ok ? "Passed:" : "Failed:"}
        className={`mt-0.5 shrink-0 ${check.ok ? "text-ok" : "text-flag"}`}
      >
        <path d={check.ok ? "M20 6L9 17l-5-5" : "M6 6l12 12M18 6L6 18"} />
      </svg>
      {check.kind === "product" ? (
        <span>
          {check.quantity} × {check.unitPrice} = {check.amount} on{" "}
          <span className={figure}>
            {check.matched} of {check.total}
          </span>{" "}
          rows
          {!check.ok && (
            <span className="text-flag"> · differs on {check.failed.map(rowNumber).join(", ")}</span>
          )}
        </span>
      ) : (
        <span>
          amounts add up to {check.subtotalKey}: <span className={figure}>{money(check.sum)}</span>{" "}
          {check.ok ? "=" : "≠"} <span className={figure}>{money(check.subtotal)}</span>
        </span>
      )}
    </li>
  );
}

/** Longest value a column can show and still share a phone's width with another column. */
const SHORT_VALUE = 14;

/*
 * Below sm, a table is too narrow to read as a table: on a phone the pane leaves about 300px
 * for every column. So each row becomes a card. Its number sits on the left, the long text
 * columns come first at full width, and the rest follow two to a line, each under its
 * column name. It is the same markup restyled, so pinning works exactly as it does on a
 * wider screen.
 */
const PHONE_ROW =
  "max-sm:relative max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-2 max-sm:py-1.5 max-sm:pr-1.5 max-sm:pl-10";
const PHONE_ROW_TAG = "max-sm:absolute max-sm:top-1.5 max-sm:left-1";
const PHONE_CELL_LABEL =
  "max-sm:before:block max-sm:before:px-1 max-sm:before:pt-1 max-sm:before:text-[10px] " +
  "max-sm:before:leading-none max-sm:before:tracking-[0.06em] max-sm:before:text-ink-3 " +
  "max-sm:before:uppercase max-sm:before:content-[attr(data-label)]";

function TableField({
  cell,
  cells,
  spec,
  numbers,
  activeKey,
  pinnedKey,
  onHoverKey,
  onSelectKey,
  rowRef,
}: Omit<LinkedProps, "scrollPane" | "shown"> & {
  cell: Cell;
  spec: FieldSpec | undefined;
  rowRef: RowRef;
}) {
  const columns = spec?.columns ?? [];
  const verified = verifiedRows(cell);
  const discarded = (cell.rows ?? []).filter((r) => r.status === "unverified");
  const inRows = verified.flatMap((r) => r.cells);
  const cited = inRows.filter((c) => c.status === "found").length;
  const checks = checkTable(cell, cells);
  const number = numbers.get(cell.key);
  const isNumber = new Set(columns.filter((c) => c.type === "number").map((c) => c.key));
  const focusRow = rowOf(activeKey);

  // A column is wide when any of its values would be cramped in half a phone's width.
  const shown = (c: Cell) =>
    c.status === "found" ? formatValue(c.value, c.quote) : formatValue(c.rejected?.value ?? "");
  const wide = new Set(
    columns
      .filter((column) =>
        (cell.rows ?? []).some((row) =>
          row.cells.some((c) => columnKey(c) === column.key && shown(c).length > SHORT_VALUE),
        ),
      )
      .map((column) => column.key),
  );
  const cellClass = (key: string) =>
    `p-0.5 ${isNumber.has(key) ? "sm:text-right" : ""} ${
      wide.has(key) ? "max-sm:order-first max-sm:col-span-2" : ""
    } ${PHONE_CELL_LABEL}`;
  const align = (key: string) => (isNumber.has(key) ? "text-right" : "text-left");

  return (
    <div className="px-3 py-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
        <span className="text-sm font-medium tracking-tight">
          {number !== undefined && (
            <span className="cite-tag mr-2 align-[1px]" aria-label={`Citation ${number}`}>
              {number}
            </span>
          )}
          {cell.key}
          <span className="eyebrow ml-2 font-normal whitespace-nowrap text-ink-3">
            Table · {verified.length} {verified.length === 1 ? "row" : "rows"}
          </span>
        </span>
        {verified.length > 0 ? (
          <StatusChip status="found" label={`${cited} / ${inRows.length} cited`} />
        ) : (
          <StatusChip status={cell.status} />
        )}
      </div>

      {/* relative: the sr-only header inside is absolutely positioned and would otherwise
          escape this box's clipping and widen the pane. */}
      <div className="relative overflow-x-auto rounded border border-rule">
        <table
          data-table={cell.key}
          className="w-full border-collapse font-mono text-[12.5px] leading-[1.35] max-sm:block sm:min-w-[440px]"
        >
          <thead className="max-sm:sr-only">
            <tr className="border-b border-rule bg-raise text-[10px] leading-none text-ink-3">
              <th className="px-1.5 py-2">
                <span className="sr-only">Row</span>
              </th>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={`px-1.5 py-2 align-top font-medium whitespace-nowrap ${align(c.key)}`}
                >
                  <span className="tracking-[0.06em] uppercase">{c.key}</span>
                  <span className="mt-[3px] block font-normal">{TYPE_SHORT[c.type]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule max-sm:block">
            {verified.map((row) => {
              const id = rowKey(cell.key, row.index);
              const rowPinned = pinnedKey === id;
              const rowNumber = numbers.get(id);
              return (
                <tr
                  key={id}
                  data-focus={focusRow === id}
                  className={`align-top ${PHONE_ROW} ${focusRow === id ? "bg-raise" : ""}`}
                >
                  <td className={`p-0.5 ${PHONE_ROW_TAG}`}>
                    <button
                      type="button"
                      ref={rowRef(id)}
                      aria-pressed={rowPinned}
                      aria-label={`Row ${rowNumber}`}
                      onMouseEnter={() => onHoverKey(id)}
                      onMouseLeave={() => onHoverKey(null)}
                      onClick={() => onSelectKey(rowPinned ? null : id)}
                      className="cursor-pointer rounded-[3px] px-0.5 py-1"
                    >
                      <span
                        className={`cite-tag min-w-[26px] ${
                          rowPinned ? "outline-[1.5px] outline-offset-1 outline-ink" : ""
                        }`}
                      >
                        {rowNumber}
                      </span>
                    </button>
                  </td>
                  {row.cells.map((c) => {
                    const isPinned = pinnedKey === c.key;
                    return (
                      <td
                        key={c.key}
                        data-label={columnKey(c)}
                        className={cellClass(columnKey(c))}
                      >
                        {c.status === "found" ? (
                          <button
                            type="button"
                            ref={rowRef(c.key)}
                            data-cell={c.key}
                            data-active={activeKey === c.key || activeKey === id}
                            data-pinned={isPinned}
                            aria-pressed={isPinned}
                            onMouseEnter={() => onHoverKey(c.key)}
                            onMouseLeave={() => onHoverKey(null)}
                            onClick={() => onSelectKey(isPinned ? null : c.key)}
                            className="cell-btn"
                          >
                            {formatValue(c.value, c.quote)}
                          </button>
                        ) : (
                          <TableCellValue cell={c} row={row} />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {discarded.map((row) => (
              <tr
                key={rowKey(cell.key, row.index)}
                data-discarded
                className={`align-top ${PHONE_ROW}`}
              >
                <td
                  className={`p-0.5 text-center text-flag ${PHONE_ROW_TAG}`}
                  title={ROW_REJECTED[row.reason ?? "not_located"]}
                >
                  <span className="sr-only">
                    {ROW_REJECTED[row.reason ?? "not_located"]}
                  </span>
                  <span className="block py-[5px]" aria-hidden="true">
                    ×
                  </span>
                </td>
                {row.cells.map((c) => (
                  <td
                    key={c.key}
                    data-label={columnKey(c)}
                    className={cellClass(columnKey(c))}
                  >
                    <TableCellValue cell={c} row={row} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cell.truncatedRows !== undefined && (
        <p className="mt-2 text-xs text-flag">
          Only the first {cell.rows?.length} rows were kept. {cell.truncatedRows} more{" "}
          {cell.truncatedRows === 1 ? "was" : "were"} dropped.
        </p>
      )}

      {checks.length > 0 && (
        <ul data-checks className="mt-2.5 flex flex-col gap-1 text-xs text-ink-2">
          {checks.map((check) => (
            <CheckLine
              key={check.kind}
              check={check}
              rowNumber={(i) => numbers.get(rowKey(cell.key, i)) ?? String(i + 1)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

export function ResultsTable({
  cells,
  fields,
  numbers,
  activeKey,
  pinnedKey,
  onHoverKey,
  onSelectKey,
  scrollPane,
  shown,
}: LinkedProps & { fields: FieldSpec[] }) {
  const specs = new Map(fields.map((f) => [f.key, f]));
  const rowRef = usePinnedRow(pinnedKey, scrollPane, shown);

  return (
    <ul data-results className="flex flex-col">
      {cells.map((cell) => {
        const isActive = activeKey === cell.key;
        const isPinned = pinnedKey === cell.key;
        // Only a located citation has somewhere to jump to. Rows with no span stay inert
        // rather than offering a click that does nothing.
        const citable = cell.status === "found" && cell.span !== null;
        const spec = specs.get(cell.key);
        const number = numbers.get(cell.key);

        if (cell.rows) {
          return (
            <li key={cell.key} className="border-t border-rule py-1">
              <TableField
                cell={cell}
                cells={cells}
                spec={spec}
                numbers={numbers}
                activeKey={activeKey}
                pinnedKey={pinnedKey}
                onHoverKey={onHoverKey}
                onSelectKey={onSelectKey}
                rowRef={rowRef}
              />
            </li>
          );
        }

        const heading = (
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium tracking-tight">
              {number !== undefined && (
                <span className="cite-tag mr-2 align-[1px]" aria-label={`Citation ${number}`}>
                  {number}
                </span>
              )}
              {spec?.label || cell.key}
              {spec && (
                <span className="eyebrow ml-2 font-normal text-ink-3">
                  {TYPE_SHORT[spec.type]}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {isPinned && <span className="eyebrow text-ink-2">pinned</span>}
              <StatusChip status={cell.status} />
            </span>
          </span>
        );

        const rowClass =
          "block w-full rounded-md border p-3 text-left transition-colors " +
          (isPinned ? "border-ink " : "border-transparent ") +
          (isActive ? "bg-raise" : "");

        return (
          <li key={cell.key} className="border-t border-rule py-1">
            {citable ? (
              <button
                type="button"
                ref={rowRef(cell.key)}
                aria-pressed={isPinned}
                onMouseEnter={() => onHoverKey(cell.key)}
                onMouseLeave={() => onHoverKey(null)}
                onClick={() => onSelectKey(isPinned ? null : cell.key)}
                className={`${rowClass} cursor-pointer hover:bg-raise`}
              >
                {heading}
                <span className="mt-1.5 block font-mono text-[15px] font-medium break-words">
                  {formatValue(cell.value, cell.quote)}
                </span>
                {cell.quote && (
                  <span className="mt-1.5 block text-[12.5px] leading-[1.7]">
                    <mark className="cite" data-active={isActive}>
                      {cell.quote}
                    </mark>
                  </span>
                )}
              </button>
            ) : (
              <div className={rowClass}>
                {heading}

                {cell.status === "found" && (
                  <>
                    <p className="mt-1.5 font-mono text-[15px] font-medium break-words">
                      {formatValue(cell.value, cell.quote)}
                    </p>
                    {cell.quote && (
                      <p className="mt-1.5 text-[12.5px] leading-[1.7]">
                        <mark className="cite">{cell.quote}</mark>
                      </p>
                    )}
                  </>
                )}

                {cell.status !== "found" && (
                  <p className="mt-1.5 font-mono text-[15px] font-medium text-ink-3">null</p>
                )}

                {cell.status === "not_found" && (
                  <p className="mt-1.5 text-[12.5px] text-ink-2">
                    The document never states it.
                  </p>
                )}

                {(cell.status === "unverified" || cell.status === "invalid") &&
                  cell.rejected != null && (
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">
                      Model proposed{" "}
                      <span className="font-mono text-flag line-through">
                        {formatValue(cell.rejected.value)}
                      </span>
                      {cell.status === "unverified"
                        ? " but its quote is not in the document. Discarded."
                        : " which does not match the declared type. Discarded."}
                    </p>
                  )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const INDENT = ["", "pl-4", "pl-8"];

/**
 * The result as JSON with its citations: a value and where it came from, one per field and
 * one per table cell, and null for anything not found or discarded. Cited lines are linked
 * to the document exactly like result rows. Copy gives the plain values on their own.
 */
export function JsonView({
  cells,
  numbers,
  activeKey,
  pinnedKey,
  onHoverKey,
  onSelectKey,
  scrollPane,
  shown,
  pageOf,
}: LinkedProps & {
  /** The page an offset is on. Absent unless the document is a PDF that has pages. */
  pageOf?: (offset: number) => number | null;
}) {
  const rowRef = usePinnedRow(pinnedKey, scrollPane, shown);

  /** `id` is what the line pins. Lines without one have nothing in the document to show. */
  const line = (
    key: string,
    content: ReactNode,
    {
      id,
      depth = 0,
      tag,
      note,
    }: { id?: string; depth?: number; tag?: string; note?: ReactNode } = {},
  ) => {
    const base =
      "flex w-full items-baseline gap-2 rounded border px-2.5 py-[3px] text-left";
    const inner = (
      <>
        {tag !== undefined ? (
          <span className="cite-tag min-w-[26px]" aria-label={`Citation ${tag}`}>
            {tag}
          </span>
        ) : (
          <span className="w-[26px] shrink-0" />
        )}
        <span className={`min-w-0 flex-1 break-words ${INDENT[depth]}`}>{content}</span>
        {note}
      </>
    );
    if (!id) {
      return (
        <div key={key} className={`${base} border-transparent`}>
          {inner}
        </div>
      );
    }
    const isPinned = pinnedKey === id;
    return (
      <button
        key={key}
        type="button"
        ref={rowRef(id)}
        aria-pressed={isPinned}
        onMouseEnter={() => onHoverKey(id)}
        onMouseLeave={() => onHoverKey(null)}
        onClick={() => onSelectKey(isPinned ? null : id)}
        className={`${base} cursor-pointer transition-colors hover:bg-paper ${
          isPinned ? "border-ink" : "border-transparent"
        } ${activeKey === id ? "bg-paper" : ""}`}
      >
        {inner}
      </button>
    );
  };

  const name = (key: string) => <span className="text-ink-3">{JSON.stringify(key)}: </span>;

  const valueLine = (cell: Cell, key: string, comma: string, depth: number) => {
    const cited = cell.status === "found" && cell.span !== null;
    const discarded = cell.status === "unverified" || cell.status === "invalid";
    const page = cell.span && pageOf?.(cell.span.start);
    const cite = cited ? { ...(page && { page }), quote: cell.quote } : null;
    return line(
      cell.key,
      <>
        {name(key)}
        <span className="text-ink-3">{'{ "value": '}</span>
        <span className={cited ? "" : "text-ink-3"}>{JSON.stringify(cell.value)}</span>
        <span className="text-ink-3">{', "cite": '}</span>
        <span className={cited ? "" : "text-ink-3"}>
          {cite
            ? `{ ${Object.entries(cite)
                .map(([k, v]) => `"${k}": ${JSON.stringify(v)}`)
                .join(", ")} }`
            : "null"}
        </span>
        <span className="text-ink-3">{` }${comma}`}</span>
      </>,
      {
        id: cited ? cell.key : undefined,
        depth,
        tag: numbers.get(cell.key),
        note: discarded && <StatusChip status={cell.status} label="discarded" />,
      },
    );
  };

  const tableLines = (cell: Cell, comma: string) => {
    const rows = verifiedRows(cell);
    const dropped = (cell.rows?.length ?? 0) - rows.length;
    const note = dropped > 0 && (
      <StatusChip
        status="unverified"
        label={`${dropped} ${dropped === 1 ? "row" : "rows"} discarded`}
      />
    );
    if (rows.length === 0) {
      return line(
        cell.key,
        <>
          {name(cell.key)}
          <span className="text-ink-3">null{comma}</span>
        </>,
        { note },
      );
    }
    return [
      line(
        cell.key,
        <>
          {name(cell.key)}
          <span className="text-ink-3">[</span>
        </>,
        { note },
      ),
      ...rows.flatMap((row, r) => {
        const id = rowKey(cell.key, row.index);
        return [
          line(id, <span className="text-ink-3">{"{"}</span>, {
            id,
            depth: 1,
            tag: numbers.get(id),
          }),
          ...row.cells.map((c, i) =>
            valueLine(c, columnKey(c), i < row.cells.length - 1 ? "," : "", 2),
          ),
          line(
            `${id}-end`,
            <span className="text-ink-3">{r < rows.length - 1 ? "}," : "}"}</span>,
            { depth: 1 },
          ),
        ];
      }),
      line(`${cell.key}-end`, <span className="text-ink-3">]{comma}</span>),
    ];
  };

  return (
    <div
      data-json
      className="flex flex-col gap-px rounded-md border border-rule bg-raise px-1.5 py-3 font-mono text-[13px] leading-[1.6]"
    >
      <span className="px-[11px] text-ink-3">{"{"}</span>
      {cells.map((cell, i) => {
        const comma = i < cells.length - 1 ? "," : "";
        return cell.rows ? tableLines(cell, comma) : valueLine(cell, cell.key, comma, 0);
      })}
      <span className="px-[11px] text-ink-3">{"}"}</span>
    </div>
  );
}

export function StatsBar({ cells }: { cells: Cell[] }) {
  const counts = summarize(cells);
  const tableCells = cells.reduce(
    (sum, c) => sum + (c.rows ?? []).reduce((n, row) => n + row.cells.length, 0),
    0,
  );

  const items: Array<[CellStatus, string, string]> = [
    ["found", "cited", "bg-mark"],
    ["not_found", "not found", "bg-rule"],
    ["unverified", "discarded", "bg-flag"],
    ["invalid", "invalid", "bg-flag"],
  ];
  const present = items.filter(([status]) => counts[status]);

  return (
    <div className="flex flex-col gap-2">
      {/* Proportions only. The counts underneath carry the meaning for anyone who can't
          tell the segments apart. */}
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {present.map(([status, , tone]) => (
          <div key={status} className={tone} style={{ flexGrow: counts[status], flexBasis: 0 }} />
        ))}
      </div>
      <div className="eyebrow flex flex-wrap gap-x-4 gap-y-1 text-ink-2">
        {present.map(([status, label]) => (
          <span key={status}>
            {counts[status]} {label}
          </span>
        ))}
        {tableCells > 0 && (
          <span className="text-ink-3">· {tableCells} of them table cells</span>
        )}
      </div>
    </div>
  );
}

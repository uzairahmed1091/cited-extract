"use client";

import { useId, useState } from "react";
import {
  COLUMN_TYPES,
  FIELD_TYPES,
  MAX_FIELDS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_FIELDS,
  type ColumnSpec,
  type ColumnType,
  type FieldSpec,
  type FieldType,
} from "@/lib/schema";

const TYPE_LABELS: Record<FieldType, string> = {
  string: "Text",
  number: "Number",
  boolean: "Yes / no",
  date: "Date",
  enum: "One of…",
  string_list: "List of text",
  table: "Table (rows)",
};

function toKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 48);
}

function blankField(index: number): FieldSpec {
  return {
    key: `field_${index + 1}`,
    label: "",
    type: "string",
    description: "",
  };
}

function blankColumn(columns: ColumnSpec[]): ColumnSpec {
  // Counting up from the length can land on a key that survived an earlier removal.
  const used = new Set(columns.map((c) => c.key));
  let n = columns.length + 1;
  while (used.has(`column_${n}`)) n++;
  return { key: `column_${n}`, label: "", type: "string", description: "" };
}

/** The key a label derives, unless it is empty or taken. Then the current key stays. */
function keyFor(label: string, current: string, used: Set<string>): string {
  const derived = toKey(label);
  return derived && (!used.has(derived) || derived === current) ? derived : current;
}

/**
 * Width is deliberately not baked in here. Every control sits in a flex row, so its width
 * comes from the flex properties at the call site — a `w-full` carried in the shared class
 * is what let the type select squeeze the name input down to an unusable square.
 */
const controlClass =
  "h-[38px] rounded border border-rule bg-paper px-2.5 text-sm text-ink transition-colors " +
  "placeholder:text-ink-3 hover:border-ink focus:border-ink focus-visible:outline-2 " +
  "focus-visible:outline-offset-0 focus-visible:outline-ink disabled:opacity-50 " +
  "disabled:hover:border-rule";

/** Secondary inputs sit back as tinted strips so the field name stays the loudest thing. */
const quietClass =
  "h-[38px] rounded border border-transparent bg-raise px-2.5 text-[13px] text-ink-2 " +
  "transition-colors placeholder:text-ink-3 hover:border-ink focus:border-ink " +
  "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink " +
  "disabled:opacity-50 disabled:hover:border-transparent";

function RemoveIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

function ColumnEditor({
  table,
  columns,
  onChange,
  disabled,
}: {
  /** The table's name, for labels. */
  table: string;
  columns: ColumnSpec[];
  onChange: (columns: ColumnSpec[]) => void;
  disabled?: boolean;
}) {
  const atMax = columns.length >= MAX_TABLE_COLUMNS;
  const used = new Set(columns.map((c) => c.key));
  const update = (i: number, patch: Partial<ColumnSpec>) =>
    onChange(columns.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));

  return (
    <div
      data-columns
      className="rounded-r border-l-2 border-mark-deep bg-raise px-2.5 pt-2.5 pb-2"
    >
      <p className="eyebrow mb-2 text-ink-3">Columns · one object per row</p>

      <ul className="flex flex-col gap-2">
        {columns.map((column, i) => {
          const name = column.label || `column ${i + 1}`;
          const description = column.description?.trim();
          return (
            <li key={i} className="flex items-start gap-1">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-col gap-1.5 sm:flex-row">
                  <input
                    aria-label={`Column ${i + 1} name in ${table}`}
                    className={`${controlClass} w-full min-w-0 sm:w-auto sm:flex-1`}
                    value={column.label}
                    disabled={disabled}
                    placeholder="Column name, e.g. Unit price"
                    onChange={(e) => {
                      const label = e.target.value;
                      update(i, { label, key: keyFor(label, column.key, used) });
                    }}
                  />
                  <select
                    aria-label={`Type of ${name} in ${table}`}
                    className={`${controlClass} w-full shrink-0 text-ink-2 sm:w-28`}
                    value={column.type}
                    disabled={disabled}
                    onChange={(e) => update(i, { type: e.target.value as ColumnType })}
                  >
                    {COLUMN_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Closed by default: eight open descriptions would bury the columns. */}
                <details>
                  <summary className="cursor-pointer truncate py-1 text-xs text-ink-3 hover:text-ink">
                    {description ? `Description: ${description}` : "Add a description"}
                  </summary>
                  <input
                    aria-label={`Description of ${name} in ${table}`}
                    className={`${controlClass} mt-1 w-full text-[13px]`}
                    value={column.description ?? ""}
                    disabled={disabled}
                    placeholder="What goes in this column? (sent to the model verbatim)"
                    onChange={(e) => update(i, { description: e.target.value })}
                  />
                </details>
              </div>

              <button
                type="button"
                disabled={disabled || columns.length === 1}
                onClick={() => onChange(columns.filter((_, idx) => idx !== i))}
                className="-my-[3px] -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded text-ink-3 hover:text-ink disabled:opacity-30 disabled:hover:text-ink-3"
                aria-label={`Remove column ${name}`}
              >
                <RemoveIcon />
              </button>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={() => onChange([...columns, blankColumn(columns)])}
        disabled={disabled || atMax}
        className={`mt-1 min-h-9 rounded border border-dashed border-ink-3 px-2.5 text-xs hover:border-ink disabled:opacity-40 disabled:hover:border-ink-3 ${
          atMax ? "text-warn" : "text-ink-2 hover:text-ink disabled:hover:text-ink-2"
        }`}
      >
        {atMax ? `Column limit reached (${MAX_TABLE_COLUMNS})` : "+ Add column"}
      </button>

      <p className="mt-1.5 text-xs leading-normal text-ink-2">
        Every cell comes back with its own citation. Rows the document doesn&apos;t list are
        never invented, and a cell a row doesn&apos;t state comes back{" "}
        <code className="font-mono">null</code>.
      </p>
    </div>
  );
}

export function SchemaBuilder({
  fields,
  onChange,
  disabled,
}: {
  fields: FieldSpec[];
  onChange: (fields: FieldSpec[]) => void;
  disabled?: boolean;
}) {
  const uid = useId();

  /**
   * Clearing is one click and wipes work, so it can be taken back. The offer stands only
   * while the list is still the exact blank this component produced: any edit, or the
   * parent loading a different schema, replaces that array and the offer goes with it.
   */
  const [cleared, setCleared] = useState<{ before: FieldSpec[]; blank: FieldSpec[] } | null>(
    null,
  );
  const canUndo = cleared !== null && cleared.blank === fields;

  const update = (i: number, patch: Partial<FieldSpec>) => {
    onChange(fields.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  };

  const usedKeys = new Set(fields.map((f) => f.key));
  const atMax = fields.length >= MAX_FIELDS;
  const atMaxTables = fields.filter((f) => f.type === "table").length >= MAX_TABLE_FIELDS;
  const isBlank =
    fields.length === 1 &&
    !fields[0].label &&
    !fields[0].description &&
    fields[0].type === "string";

  const addField = () => {
    if (atMax) return;
    onChange([...fields, blankField(fields.length)]);
  };

  const clearAll = () => {
    const blank = [blankField(0)];
    setCleared({ before: fields, blank });
    onChange(blank);
  };
  const undoClear = () => {
    if (!cleared) return;
    onChange(cleared.before);
    setCleared(null);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-3 border-b border-rule">
        <span className={`eyebrow ${atMax ? "text-warn" : "text-ink-3"}`}>
          {fields.length} / {MAX_FIELDS} fields
        </span>
        {canUndo ? (
          <button
            type="button"
            onClick={undoClear}
            disabled={disabled}
            className="-mr-2 min-h-11 px-2 text-[13px] text-ink underline underline-offset-[3px] disabled:opacity-40"
          >
            Undo clear
          </button>
        ) : (
          <button
            type="button"
            onClick={clearAll}
            disabled={disabled || isBlank}
            className="-mr-2 min-h-11 px-2 text-[13px] text-ink-2 underline underline-offset-[3px] hover:text-ink disabled:no-underline disabled:opacity-40 disabled:hover:text-ink-2"
          >
            Clear all
          </button>
        )}
      </div>

      <ul className="divide-y divide-rule">
        {fields.map((field, i) => {
          const nameId = `${uid}-name-${i}`;
          const typeId = `${uid}-type-${i}`;
          const descId = `${uid}-desc-${i}`;
          const enumId = `${uid}-enum-${i}`;
          const name = field.label || `field ${i + 1}`;

          return (
            <li key={i} className="flex items-start gap-2 py-3">
              <span className="eyebrow w-5 shrink-0 pt-[11px] text-ink-3" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>

              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                {/* The name is the primary input: it takes the row's remaining width and
                    the heavier face. min-w-0 is what stops the select from crushing it.
                    On a phone there is no width to share, so the type drops underneath. */}
                <div className="flex flex-col gap-1.5 sm:flex-row sm:gap-2">
                  <label htmlFor={nameId} className="sr-only">
                    Field {i + 1} name
                  </label>
                  <input
                    id={nameId}
                    className={`${controlClass} w-full min-w-0 font-medium sm:w-auto sm:flex-1`}
                    value={field.label}
                    disabled={disabled}
                    placeholder="Field name, e.g. Invoice total"
                    onChange={(e) => {
                      const label = e.target.value;
                      update(i, { label, key: keyFor(label, field.key, usedKeys) });
                    }}
                  />

                  <label htmlFor={typeId} className="sr-only">
                    Type of {name}
                  </label>
                  <select
                    id={typeId}
                    className={`${controlClass} w-full shrink-0 text-ink-2 sm:w-32`}
                    value={field.type}
                    disabled={disabled}
                    onChange={(e) => {
                      const type = e.target.value as FieldType;
                      update(i, {
                        type,
                        enumValues:
                          type === "enum" ? (field.enumValues ?? ["", ""]) : undefined,
                        columns:
                          type === "table" ? (field.columns ?? [blankColumn([])]) : undefined,
                      });
                    }}
                  >
                    {FIELD_TYPES.map((t) => {
                      const full = t === "table" && atMaxTables && field.type !== "table";
                      return (
                        <option
                          key={t}
                          value={t}
                          disabled={full}
                          className={full ? "text-warn" : undefined}
                        >
                          {full ? `Table limit reached (${MAX_TABLE_FIELDS})` : TYPE_LABELS[t]}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <label htmlFor={descId} className="sr-only">
                  Description of {name}
                </label>
                <input
                  id={descId}
                  className={`${quietClass} w-full`}
                  value={field.description ?? ""}
                  disabled={disabled}
                  placeholder="What counts as this field? (sent to the model verbatim)"
                  onChange={(e) => update(i, { description: e.target.value })}
                />

                {field.type === "enum" && (
                  <>
                    <label htmlFor={enumId} className="sr-only">
                      Allowed values for {name}
                    </label>
                    <input
                      id={enumId}
                      className={`${controlClass} w-full font-mono text-xs`}
                      value={(field.enumValues ?? []).join(", ")}
                      disabled={disabled}
                      placeholder="Allowed values, comma separated"
                      onChange={(e) =>
                        update(i, {
                          enumValues: e.target.value
                            .split(",")
                            .map((v) => v.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </>
                )}

                {field.type === "table" && (
                  <ColumnEditor
                    table={name}
                    columns={field.columns ?? []}
                    onChange={(columns) => update(i, { columns })}
                    disabled={disabled}
                  />
                )}

                <p className="eyebrow text-ink-3">key · {field.key}</p>
              </div>

              {/* 44px hit area around a 14px glyph — the target is the button box, not
                  the icon it draws. */}
              <button
                type="button"
                disabled={disabled || fields.length === 1}
                onClick={() => onChange(fields.filter((_, idx) => idx !== i))}
                className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded text-ink-3 hover:bg-raise hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-3"
                aria-label={`Remove ${name}`}
              >
                <RemoveIcon />
              </button>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={addField}
        disabled={disabled || atMax}
        className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded border border-dashed border-rule text-sm hover:border-ink hover:text-ink disabled:opacity-40 disabled:hover:border-rule ${
          atMax ? "text-warn disabled:hover:text-warn" : "text-ink-2 disabled:hover:text-ink-2"
        }`}
      >
        {!atMax && (
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M8 3v10M3 8h10" />
          </svg>
        )}
        {atMax ? `Field limit reached (${MAX_FIELDS})` : "Add field"}
      </button>
    </div>
  );
}

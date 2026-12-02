"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { highlightState, nestCitations, type TextNode } from "@/lib/citations";
import type { Cell } from "@/lib/extract";
import { scrollPaneTo } from "@/lib/scroll";

/**
 * Read-only render of the document with every located citation lit up.
 *
 * The offsets in cell.span index into the exact string that was sent to the model, so this
 * component must be handed that same string. Re-parsing or re-normalizing the text before
 * rendering will drift the spans off by however many characters the normalizer moved.
 */
export function SourceView({
  text,
  cells,
  numbers,
  activeKey,
  pinnedKey,
  onHoverKey,
  onSelectKey,
}: {
  text: string;
  cells: Cell[];
  /** Footnote number per field and row key, in reading order. */
  numbers: Map<string, string>;
  activeKey: string | null;
  pinnedKey: string | null;
  onHoverKey: (key: string | null) => void;
  onSelectKey: (key: string | null) => void;
}) {
  const nodes = useMemo(() => nestCitations(text, cells), [text, cells]);

  const marks = useRef(new Map<string, HTMLElement>());
  const container = useRef<HTMLDivElement>(null);

  /**
   * Bring a pinned citation into view — and only a *pinned* one. Scrolling on hover means
   * the page moves under the pointer while someone is reading the results list, which on a
   * stacked layout makes the list impossible to scroll at all: every row you pass yanks
   * you somewhere else.
   */
  useEffect(() => {
    if (pinnedKey) scrollPaneTo(container.current, marks.current.get(pinnedKey));
  }, [pinnedKey]);

  const render = (node: TextNode): ReactNode => {
    if (!node.citation) {
      return <span key={node.start}>{text.slice(node.start, node.end)}</span>;
    }

    const { key, kind } = node.citation;
    const number = node.continued ? undefined : numbers.get(key);
    const state = highlightState(node.citation, activeKey, pinnedKey);
    const isPinned = key === pinnedKey;
    const toggle = () => onSelectKey(isPinned ? null : key);

    return (
      <mark
        key={`${key}-${node.start}`}
        ref={(el) => {
          if (node.continued) return;
          if (el) marks.current.set(key, el);
          else marks.current.delete(key);
        }}
        data-key={key}
        data-state={state}
        // Marks nest, so each event stops at the innermost one. mouseover rather than
        // mouseenter, because moving from a cell back onto its row only fires the former.
        onMouseOver={(e) => {
          e.stopPropagation();
          onHoverKey(key);
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
        // A row holds buttons, so it can't be one. It is a group that can be clicked, and
        // its number in the result pane is the keyboard's way to pin it.
        {...(kind === "row"
          ? { role: "group", "aria-label": `Row ${number ?? ""}`.trim() }
          : {
              role: "button",
              tabIndex: 0,
              "aria-pressed": isPinned,
              "aria-label": number ? `Citation ${number} for ${key}` : `Citation for ${key}`,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                e.stopPropagation();
                toggle();
              },
            })}
        {...(kind === "scalar" && {
          "data-active": state === "active" || state === "pinned",
          "data-pinned": isPinned,
        })}
        className={
          kind === "scalar"
            ? "cite cursor-pointer"
            : kind === "row"
              ? "cite-row"
              : "cite-cell"
        }
      >
        {/* Absolutely positioned on the mark's corner, so it never shifts the text. */}
        {number !== undefined && (
          <span className="cite-num" aria-hidden="true">
            {number}
          </span>
        )}
        {node.children.map(render)}
      </mark>
    );
  };

  return (
    <div
      ref={container}
      data-text-view
      className="min-h-0 flex-1 overflow-auto px-5 py-5 font-mono text-[12.5px] leading-[1.75] break-words whitespace-pre-wrap text-ink"
      onMouseOver={() => onHoverKey(null)}
      onMouseLeave={() => onHoverKey(null)}
    >
      {nodes.map(render)}
    </div>
  );
}

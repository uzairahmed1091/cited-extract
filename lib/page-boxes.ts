import { rowOf, type Citation, type CitationKind } from "./citations";
import type { Span } from "./locate";
import type { PageLayout } from "./pdf";

/**
 * Character spans to rectangles on the page. Pure, and no model call: the span was already
 * verified, and the layout says where the characters in it were drawn.
 */

export type Rect = { x: number; y: number; w: number; h: number };

/** A point on page `page` (from 1), from PDF units to pixels on its canvas. */
export type ToPixels = (page: number, x: number, y: number) => [number, number];

export type HighlightBox = Rect & {
  key: string;
  kind: CitationKind;
  page: number;
  /** A citation can need several boxes. Only its first one wears the number. */
  first: boolean;
};

/** How far a box reaches past its text, in pixels on a page at full size or larger. */
const CELL_PAD = 1.5;
const ROW_PAD = 2.5;

function union(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
}

function pad(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

type PageRect = Rect & { page: number };

/** One rectangle per line the span touches, in reading order. */
function spanRects(layout: PageLayout[], span: Span, toPixels: ToPixels): PageRect[] {
  const rects: PageRect[] = [];

  for (const { page, items } of layout) {
    let line: { y: number; height: number; rects: Rect[] } | null = null;
    const flush = () => {
      if (line) rects.push({ page, ...union(line.rects) });
      line = null;
    };

    for (const item of items) {
      const start = Math.max(span.start, item.start);
      const end = Math.min(span.end, item.end);
      if (start >= end) continue;

      // pdf.js gives a width per item, not per character, so a partial overlap takes its
      // share of the width. Exact for monospace, and close enough to read for the rest.
      const perChar = item.width / (item.end - item.start);
      const left = item.x + (start - item.start) * perChar;
      const right = item.x + (end - item.start) * perChar;
      // Two opposite corners, sorted afterwards: a rotated page can swap either pair.
      const [x1, y1] = toPixels(page, left, item.y - item.height * 0.2);
      const [x2, y2] = toPixels(page, right, item.y + item.height * 0.8);
      const rect = {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        w: Math.abs(x2 - x1),
        h: Math.abs(y2 - y1),
      };

      const current = line as { y: number; height: number; rects: Rect[] } | null;
      if (current && Math.abs(current.y - item.y) <= current.height / 2) {
        current.rects.push(rect);
      } else {
        flush();
        line = { y: item.y, height: item.height, rects: [rect] };
      }
    }
    flush();
  }
  return rects;
}

/**
 * Every highlight to draw, in the order the citations came in, which is the order they
 * stack. A row is one block per page around the cells that were located, not its whole
 * span, so it stays tight to what is actually cited.
 *
 * `shrink` is how far below full size a page is drawn, at most 1. Padding shrinks with it,
 * or on a phone the rows of a table would run into each other.
 */
export function highlightBoxes(
  layout: PageLayout[],
  citations: Citation[],
  toPixels: ToPixels,
  shrink: (page: number) => number = () => 1,
): HighlightBox[] {
  const rects = new Map<string, PageRect[]>();
  const cellsByRow = new Map<string, PageRect[]>();

  for (const { key, kind, span } of citations) {
    if (kind === "row") continue;
    const padded = spanRects(layout, span, toPixels).map((r) => ({
      page: r.page,
      ...pad(r, CELL_PAD * shrink(r.page)),
    }));
    rects.set(key, padded);
    const row = rowOf(key);
    if (row) cellsByRow.set(row, [...(cellsByRow.get(row) ?? []), ...padded]);
  }

  for (const { key, kind, span } of citations) {
    if (kind !== "row") continue;
    const cells = cellsByRow.get(key) ?? [];
    const parts = cells.length > 0 ? cells : spanRects(layout, span, toPixels);
    const pages = [...new Set(parts.map((r) => r.page))].sort((a, b) => a - b);
    rects.set(
      key,
      pages.map((page) => ({
        page,
        ...pad(union(parts.filter((r) => r.page === page)), ROW_PAD * shrink(page)),
      })),
    );
  }

  return citations.flatMap(({ key, kind }) =>
    (rects.get(key) ?? []).map((rect, i) => ({ ...rect, key, kind, first: i === 0 })),
  );
}

/** The page a character was drawn on, or null if it has no place on any of them. */
export function pageAt(layout: PageLayout[], offset: number): number | null {
  return layout.find((p) => p.items.some((item) => item.end > offset))?.page ?? null;
}

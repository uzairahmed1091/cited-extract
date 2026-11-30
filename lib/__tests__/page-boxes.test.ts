import { describe, expect, it } from "vitest";
import type { Citation } from "../citations";
import { highlightBoxes, pageAt, type ToPixels } from "../page-boxes";
import type { PageLayout, PlacedItem } from "../pdf";

const placed = (start: number, end: number, x: number, y: number, width: number): PlacedItem => ({
  start,
  end,
  x,
  y,
  width,
  height: 10,
});

// Page 1: a ten-character item at 100, a second on the same line, and one on the next line.
// Page 2: one item.
const LAYOUT: PageLayout[] = [
  {
    page: 1,
    width: 600,
    height: 800,
    items: [
      placed(0, 10, 100, 700, 50),
      placed(12, 16, 300, 700, 20),
      placed(17, 27, 100, 680, 50),
    ],
  },
  { page: 2, width: 600, height: 800, items: [placed(29, 39, 100, 750, 50)] },
];

/** An unrotated page at scale 2: y flips, because PDF counts up from the bottom. */
const upright: ToPixels = (_page, x, y) => [x * 2, (800 - y) * 2];

const scalar = (start: number, end: number, key = "s"): Citation => ({
  key,
  kind: "scalar",
  span: { start, end },
});

describe("highlightBoxes", () => {
  it("covers an item from 0.2 below its baseline to 0.8 above, plus padding", () => {
    expect(highlightBoxes(LAYOUT, [scalar(0, 10)], upright)).toEqual([
      {
        key: "s",
        kind: "scalar",
        page: 1,
        first: true,
        x: 200 - 1.5,
        y: (800 - 708) * 2 - 1.5,
        w: 100 + 3,
        h: 20 + 3,
      },
    ]);
  });

  it("takes a proportional share of a partly covered item", () => {
    const [box] = highlightBoxes(LAYOUT, [scalar(2, 5)], upright);
    expect(box.x + 1.5).toBeCloseTo((100 + 2 * 5) * 2);
    expect(box.w - 3).toBeCloseTo(3 * 5 * 2);
  });

  it("merges items on a line, and splits lines and pages", () => {
    const boxes = highlightBoxes(LAYOUT, [scalar(0, 39)], upright);
    expect(boxes.map((b) => [b.page, b.first])).toEqual([
      [1, true],
      [1, false],
      [2, false],
    ]);
    expect(boxes[0].w - 3).toBeCloseTo((320 - 100) * 2);
  });

  it("still gives a positive box on a rotated page", () => {
    const quarterTurn: ToPixels = (_page, x, y) => [y, x];
    const [box] = highlightBoxes(LAYOUT, [scalar(0, 10)], quarterTurn);
    expect(box).toMatchObject({ x: 698 - 1.5, y: 100 - 1.5, w: 13, h: 53 });
  });

  it("wraps a row around its cells, keeping the order it was given", () => {
    const boxes = highlightBoxes(
      LAYOUT,
      [
        { key: "t.0", kind: "row", span: { start: 0, end: 27 } },
        { key: "t.0.a", kind: "cell", span: { start: 0, end: 10 } },
        { key: "t.0.b", kind: "cell", span: { start: 12, end: 16 } },
      ],
      upright,
    );
    expect(boxes.map((b) => b.key)).toEqual(["t.0", "t.0.a", "t.0.b"]);
    const [row, a, b] = boxes;
    expect(row.x).toBeCloseTo(a.x - 2.5);
    expect(row.x + row.w).toBeCloseTo(b.x + b.w + 2.5);
    expect(row.h).toBeCloseTo(a.h + 5);
  });

  it("falls back to the row's own span, with one block per page", () => {
    const boxes = highlightBoxes(
      LAYOUT,
      [{ key: "t.0", kind: "row", span: { start: 12, end: 39 } }],
      upright,
    );
    expect(boxes.map((b) => [b.page, b.first])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it("shrinks the padding along with the page", () => {
    const at = (shrink: number) =>
      highlightBoxes(LAYOUT, [scalar(0, 10)], upright, () => shrink)[0];
    expect(at(1).w).toBeCloseTo(100 + 3);
    expect(at(0.5).w).toBeCloseTo(100 + 1.5);
  });

  it("draws nothing for a span with no placed text", () => {
    expect(highlightBoxes(LAYOUT, [scalar(10, 12)], upright)).toEqual([]);
  });
});

describe("pageAt", () => {
  it("finds the page an offset was drawn on", () => {
    expect([0, 26, 29, 38, 39].map((offset) => pageAt(LAYOUT, offset))).toEqual([
      1,
      1,
      2,
      2,
      null,
    ]);
  });
});

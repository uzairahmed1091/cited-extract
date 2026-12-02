import { describe, expect, it } from "vitest";
import { joinPages, pageToText, type PdfTextItem } from "../pdf";

const CHAR = 6;
const item = (str: string, x: number, y: number, hasEOL = false): PdfTextItem => ({
  str,
  x,
  y,
  width: str.length * CHAR,
  height: 10,
  hasEOL,
});
/** What pdf.js reports where the pen jumps sideways. */
const gap = (chars: number): PdfTextItem => ({
  str: " ",
  x: 0,
  y: 0,
  width: chars * CHAR,
  height: 0,
  hasEOL: false,
});
const eol = (): PdfTextItem => ({ ...gap(0), str: "", hasEOL: true });

// A heading, a paragraph wrapped at the right margin, and a spaced table row.
const PAGE_ONE: PdfTextItem[] = [
  item("Heading  ", 50, 700, true),
  item("This line of prose runs to the margin", 50, 650, true),
  item("and wraps", 50, 638, true),
  item("LP-1150", 50, 600),
  gap(10),
  item("Kraft", 150, 600),
  gap(1),
  item("bags", 190, 600),
  gap(4),
  item("840.00 ", 230, 600),
  eol(),
];
const PAGE_TWO: PdfTextItem[] = [item("\u0000Second", 50, 700), gap(1), item("page", 100, 700)];

/** The words each page should place, as they read in the text: trimmed, with no NULs. */
const PLACED_ONE = [
  "Heading",
  "This line of prose runs to the margin",
  "and wraps",
  "LP-1150",
  "Kraft",
  "bags",
  "840.00",
];
const PLACED_TWO = ["Second", "page"];

const sized = (items: PdfTextItem[]) => ({ ...pageToText(items), width: 612, height: 792 });

describe("pageToText", () => {
  const { text, items } = pageToText(PAGE_ONE);

  it("builds the same text as before", () => {
    expect(text).toBe(
      "Heading\n\n" +
        "This line of prose runs to the margin and wraps\n\n" +
        "LP-1150      Kraft bags    840.00",
    );
  });

  it("places every item where it reads in the text", () => {
    expect(items.map((i) => text.slice(i.start, i.end))).toEqual(PLACED_ONE);
  });

  it("keeps positions, and narrows an item whose trailing spaces were trimmed", () => {
    expect(items[0]).toMatchObject({ x: 50, y: 700, height: 10 });
    expect(items[0].width).toBeCloseTo("Heading".length * CHAR);
    expect(items[3].width).toBe("LP-1150".length * CHAR);
  });

  it("returns nothing for a page without text", () => {
    expect(pageToText([])).toEqual({ text: "", items: [] });
    expect(pageToText([gap(3), eol()])).toEqual({ text: "", items: [] });
  });
});

describe("joinPages", () => {
  it("offsets items across a page break and past a blank page", () => {
    const { text, layout, pages, pagesRead, truncated } = joinPages([
      sized(PAGE_ONE),
      sized([]),
      sized(PAGE_TWO),
    ]);
    expect(text.endsWith("840.00\n\nSecond page")).toBe(true);
    expect({ pages, pagesRead, truncated }).toEqual({ pages: 3, pagesRead: 3, truncated: false });
    expect(layout.map((l) => l.page)).toEqual([1, 2, 3]);
    expect(layout[0]).toMatchObject({ width: 612, height: 792 });
    expect(layout.map((l) => l.items.map((i) => text.slice(i.start, i.end)))).toEqual([
      PLACED_ONE,
      [],
      PLACED_TWO,
    ]);
  });

  it("clips items at the limit and drops the ones past it", () => {
    const full = joinPages([sized(PAGE_ONE), sized(PAGE_TWO)]);
    const limit = full.text.indexOf("Second") + 3;
    const cut = joinPages([sized(PAGE_ONE), sized(PAGE_TWO), sized(PAGE_TWO)], 3, limit);

    expect(cut.text).toBe(full.text.slice(0, limit));
    expect(cut).toMatchObject({ truncated: true, pagesRead: 2 });
    expect(cut.layout).toHaveLength(2);
    expect(cut.layout[1].items.map((i) => cut.text.slice(i.start, i.end))).toEqual(["Sec"]);
    expect(cut.layout[1].items[0].width).toBeCloseTo(
      full.layout[1].items[0].width / 2,
    );
  });
});

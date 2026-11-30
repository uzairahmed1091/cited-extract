/**
 * Turns a PDF into the plain string the rest of the app already works on.
 *
 * This runs in the browser. The file is read locally and only its text is posted for
 * extraction — the same string that fills the editor, so a visitor can see (and fix)
 * exactly what the model will be given, and the citation offsets index into what is on
 * screen. Nothing here re-parses for rendering; see the note at the top of lib/locate.ts.
 * Where each piece of that string sits on its page is recorded while it is being built,
 * which is what lets the page view draw a citation without searching for it again.
 *
 * Only PDFs with a text layer work. A scan is a picture of a page and would need OCR,
 * which this does not do — it says so instead of returning an empty document.
 */

import type { PDFDocumentProxy } from "pdfjs-dist";
import { MAX_TEXT_CHARS } from "./extract";

export const MAX_PDF_BYTES = 15 * 1024 * 1024;

/** The parts of a pdf.js text item this module reads. */
export type PdfTextItem = {
  str: string;
  /** Baseline position, PDF units, origin bottom-left. */
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
};

/** Where `text.slice(start, end)` was drawn. Same units and origin as PdfTextItem. */
export type PlacedItem = {
  start: number;
  end: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PageText = { text: string; items: PlacedItem[] };

/** One page that was read, with item offsets into the whole document's text. */
export type PageLayout = {
  /** From 1. */
  page: number;
  /** Page size at scale 1, after any rotation. */
  width: number;
  height: number;
  items: PlacedItem[];
};

export type PdfText = {
  text: string;
  pages: number;
  /** Pages whose text made it into `text`. Less than `pages` only when truncated. */
  pagesRead: number;
  truncated: boolean;
};

export type PdfErrorCode = "not_pdf" | "too_large" | "encrypted" | "no_text" | "unreadable";

const MESSAGES: Record<PdfErrorCode, string> = {
  not_pdf: "That file is not a PDF.",
  too_large: `That PDF is over ${MAX_PDF_BYTES / 1024 / 1024} MB.`,
  encrypted: "That PDF is password-protected, so its text can't be read.",
  no_text:
    "That PDF has no text layer — it looks like a scan. Reading it would need OCR, which this demo doesn't do.",
  unreadable: "That PDF couldn't be read. It may be damaged.",
};

export class PdfError extends Error {
  constructor(public code: PdfErrorCode) {
    super(MESSAGES[code]);
    this.name = "PdfError";
  }
}

/** Moves an item along by `offset`, then cuts off whatever falls past `limit`. */
function placeItem(item: PlacedItem, offset: number, limit = Infinity): PlacedItem | null {
  const start = item.start + offset;
  const end = Math.min(item.end + offset, limit);
  if (end <= start) return null;
  // Cut the width in step, or the part that is left would be drawn too wide.
  const width = item.width * ((end - start) / (item.end - item.start));
  return { ...item, start, end, width };
}

const isPlaced = (item: PlacedItem | null): item is PlacedItem => item !== null;

type Line = {
  text: string;
  /** Offsets into `text`. */
  items: PlacedItem[];
  y: number;
  height: number;
  left: number;
  right: number;
  /** Holds a widened gap, so it is a table row or a label/value pair, not prose. */
  spaced: boolean;
  /** Separated from the line before it by a vertical jump. */
  blockStart: boolean;
};

/**
 * One page's items to text, in the order the PDF draws them.
 *
 * pdf.js has already done the hard part: it marks line ends and puts a whitespace item
 * wherever the pen jumps sideways. Three things are added on top.
 *
 * A wide jump becomes several spaces rather than one, so the cells of a table row stay
 * visibly apart ("PT-40   12" rather than "PT-40 12"). A vertical jump of more than two
 * line heights becomes a blank line, which keeps paragraphs and blocks separate. And a
 * line of prose that runs to the right margin is joined to the next one: the PDF broke it
 * to fit a page, and keeping that break makes the editor wrap every line twice.
 *
 * None of this can move a citation. Matching collapses whitespace, so a quote locates
 * the same whether a break is a newline, a space, or six of them.
 *
 * Drawing order is trusted rather than re-sorting by position, because sorting by
 * position merges the lines of side-by-side columns into each other.
 *
 * Every step above moves offsets, so each one carries the placed items along with it. The
 * gaps and breaks added between items belong to no item.
 */
export function pageToText(items: PdfTextItem[]): PageText {
  const lines: Line[] = [];
  let text = "";
  let placed: PlacedItem[] = [];
  let y = 0;
  let height = 0;
  let left = 0;
  let right = 0;
  let spaced = false;
  // Width of an average character on the current line, for sizing gaps.
  let charWidth = 0;

  const flush = () => {
    const done = text.replace(/\s+$/, "");
    if (done !== "") {
      const prev = lines.at(-1);
      const drop = prev ? prev.y - y : 0;
      const unit = Math.max(prev?.height ?? 0, height, 1);
      lines.push({
        text: done,
        items: placed.map((item) => placeItem(item, 0, done.length)).filter(isPlaced),
        y,
        height,
        left,
        right,
        spaced,
        // Further down than two line heights, or back up the page (a new column).
        blockStart: prev !== undefined && (drop > unit * 2 || drop < -unit),
      });
    }
    text = "";
    placed = [];
    height = 0;
    spaced = false;
    charWidth = 0;
  };

  for (const item of items) {
    const str = item.str.replace(/\u0000/g, "");
    if (str.trim() === "") {
      // A gap. pdf.js reports its width, so a column gap can be told from a word space.
      if (text !== "" && str !== "") {
        const unit = charWidth || height * 0.5;
        const count = unit > 0 ? Math.round(item.width / unit) : 1;
        if (count >= 2) spaced = true;
        text += " ".repeat(count >= 2 ? Math.min(count, 6) : 1);
      }
    } else {
      if (text === "") {
        y = item.y;
        left = item.x;
      }
      height = Math.max(height, item.height);
      right = item.x + item.width;
      if (item.width > 0) charWidth = item.width / str.length;
      placed.push({
        start: text.length,
        end: text.length + str.length,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
      });
      text += str;
    }
    if (item.hasEOL) flush();
  }
  flush();

  if (lines.length === 0) return { text: "", items: [] };
  const pageLeft = Math.min(...lines.map((l) => l.left));
  const measure = Math.max(...lines.map((l) => l.right)) - pageLeft;

  let out = "";
  const outItems: PlacedItem[] = [];
  lines.forEach((line, i) => {
    if (i > 0) {
      const prev = lines[i - 1];
      const wrapped =
        !line.blockStart &&
        !prev.spaced &&
        !line.spaced &&
        measure > 0 &&
        prev.right - pageLeft >= measure * 0.9;
      out += line.blockStart ? "\n\n" : wrapped ? " " : "\n";
    }
    outItems.push(...line.items.map((item) => placeItem(item, out.length)).filter(isPlaced));
    out += line.text;
  });
  return { text: out, items: outItems };
}

/**
 * Pages to one document, stopping at the character limit the API enforces.
 *
 * A page break is a blank line and nothing more. A visible marker ("— page 2 —") would be
 * text the document does not contain, sitting where a model could quote it; and a quote
 * that runs across a page break still locates, because matching collapses whitespace.
 */
export function joinPages(
  pages: Array<PageText & { width: number; height: number }>,
  totalPages: number = pages.length,
  limit: number = MAX_TEXT_CHARS,
): PdfText & { layout: PageLayout[] } {
  let text = "";
  let pagesRead = 0;
  let truncated = false;
  const layout: PageLayout[] = [];

  for (const { text: page, items, width, height } of pages) {
    pagesRead++;
    if (page.trim() === "") {
      layout.push({ page: pagesRead, width, height, items: [] });
      continue;
    }

    const offset = text === "" ? 0 : text.length + 2;
    const next = text === "" ? page : `${text}\n\n${page}`;
    layout.push({
      page: pagesRead,
      width,
      height,
      items: items.map((item) => placeItem(item, offset, limit)).filter(isPlaced),
    });
    if (next.length > limit) {
      text = next.slice(0, limit);
      truncated = true;
      break;
    }
    text = next;
  }

  if (pagesRead < totalPages) truncated = true;
  return { text, pages: totalPages, pagesRead, truncated, layout };
}

/**
 * An open document to text. Split out of readPdf() because the sample's text has to come
 * from exactly this code, in Node as well as in the browser: the cache key hashes it.
 */
export async function readDocument(
  pdf: PDFDocumentProxy,
): Promise<PdfText & { layout: PageLayout[] }> {
  const pages: Array<PageText & { width: number; height: number }> = [];
  let chars = 0;

  // Stop once the limit is passed: the rest would be cut off anyway.
  for (let n = 1; n <= pdf.numPages && chars <= MAX_TEXT_CHARS; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue; // marked-content markers carry no text
      items.push({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width,
        height: item.height,
        hasEOL: item.hasEOL,
      });
    }
    const { width, height } = page.getViewport({ scale: 1 });
    const result = pageToText(items);
    pages.push({ ...result, width, height });
    chars += result.text.length + 2;
    page.cleanup();
  }

  return joinPages(pages, pdf.numPages);
}

/** Browser only: loads pdf.js on first use, so a visitor without a PDF never pays for it. */
export async function loadPdfjs() {
  // The legacy build is the one that runs on browsers a couple of years old.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  return pdfjs;
}

/** What readPdf() returns: the text, where it sits, and the file for drawing the pages. */
export type PdfFile = PdfText & { layout: PageLayout[]; bytes: Uint8Array };

/** Browser only. */
export async function readPdf(file: File): Promise<PdfFile> {
  const named = /\.pdf$/i.test(file.name);
  if (file.type !== "application/pdf" && !named) throw new PdfError("not_pdf");
  if (file.size > MAX_PDF_BYTES) throw new PdfError("too_large");

  const bytes = new Uint8Array(await file.arrayBuffer());
  // "%PDF-" may sit a little way in; the spec allows leading bytes.
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  if (!head.includes("%PDF-")) throw new PdfError("not_pdf");

  const pdfjs = await loadPdfjs();
  // A copy, because pdf.js may hand the buffer it is given over to its worker, which would
  // leave nothing here to draw the pages from.
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const result = await readDocument(await task.promise);
    if (result.text.trim() === "") throw new PdfError("no_text");
    return { ...result, bytes };
  } catch (err) {
    if (err instanceof PdfError) throw err;
    const name = err instanceof Error ? err.name : "";
    throw new PdfError(name === "PasswordException" ? "encrypted" : "unreadable");
  } finally {
    await task.destroy().catch(() => {});
  }
}

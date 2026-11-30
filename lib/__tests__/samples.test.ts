import { readFileSync } from "node:fs";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { listCitations } from "../citations";
import { verifyCells } from "../extract";
import { highlightBoxes } from "../page-boxes";
import { readDocument } from "../pdf";
import { DEFAULT_SAMPLE, SAMPLES } from "../samples";
import { schemaSpecSchema } from "../schema";
import { INVOICE_FIELDS, INVOICE_TEXT, rawInvoice } from "./fixtures";

async function readSample(pdf: string) {
  const bytes = readFileSync(path.join("public", pdf));
  const task = getDocument({ data: new Uint8Array(bytes) });
  try {
    return await readDocument(await task.promise);
  } finally {
    await task.destroy();
  }
}

describe("samples", () => {
  it("opens on the invoice, and every schema is valid", () => {
    expect(DEFAULT_SAMPLE.id).toBe("commercial-invoice");
    expect(SAMPLES).toHaveLength(3);
    for (const sample of SAMPLES) {
      expect(schemaSpecSchema.safeParse(sample.fields).success).toBe(true);
    }
  });

  // The cache key hashes the text, so any drift would silently miss the cache. If this
  // fails, run `npm run make:samples` and paste its output into lib/samples.ts.
  it.each(SAMPLES.filter((s) => s.pdf).map((s) => [s.id, s] as const))(
    "%s: its text is exactly what its PDF reads as",
    async (_id, sample) => {
      const { text, layout, truncated } = await readSample(sample.pdf!);
      expect(text).toBe(sample.text);
      expect(truncated).toBe(false);
      for (const item of layout.flatMap((l) => l.items)) {
        const str = text.slice(item.start, item.end);
        expect(str).not.toBe("");
        expect(str).not.toContain("\n");
      }
    },
  );

  it("never mentions a PO number on the invoice", () => {
    expect(INVOICE_TEXT).not.toMatch(/\bP\.?O\b|purchase|order/i);
  });

  it("gives every citation on the invoice a box on the page", async () => {
    const { layout } = await readSample(DEFAULT_SAMPLE.pdf!);
    const citations = listCitations(verifyCells(INVOICE_FIELDS, rawInvoice(), INVOICE_TEXT));
    const boxes = highlightBoxes(layout, citations, (_page, x, y) => [x, 792 - y]);

    // 7 scalars, 5 rows and 24 cells, each on a single line.
    expect(boxes).toHaveLength(36);
    expect(new Set(boxes.map((b) => b.key)).size).toBe(36);
    for (const box of boxes) {
      expect(box.w).toBeGreaterThan(0);
      expect(box.x).toBeGreaterThan(0);
      expect(box.x + box.w).toBeLessThan(612);
    }

    // The row without a SKU starts at its description, and the others start at theirs.
    const left = (row: number) => boxes.find((b) => b.key === `line_items.${row}`)!.x;
    expect(left(3)).toBeGreaterThan(left(2) + 50);
    expect(left(0)).toBeCloseTo(left(1), 0);
  });
});

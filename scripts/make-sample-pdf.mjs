/**
 * Prints the sample PDFs from scripts/sample-pdfs/ to public/samples/, then prints the text
 * the app will read out of each one.
 *
 *   npm run make:samples
 *
 * Paste that text into the sample's `text` in lib/samples.ts. It has to match exactly: the
 * cache key hashes it, so any drift means visitors silently miss the cached result.
 * lib/__tests__/samples.test.ts fails if the two ever differ.
 *
 * Environment overrides:
 *   CHROME_PATH  browser executable  (default: Playwright's bundled Chromium)
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { chromium } from "playwright";
import { runnerImport } from "vite";

const SAMPLES = ["commercial-invoice"];
const SOURCE_DIR = path.resolve("scripts/sample-pdfs");
const OUT_DIR = path.resolve("public/samples");

// The app's own reader, not a copy of it. It is TypeScript, so vite loads it. configFile is
// off because all this needs is the TypeScript, not whatever the tests may configure.
const { module: pdf } = await runnerImport(path.resolve("lib/pdf.ts"), {
  configFile: false,
  logLevel: "error",
});

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);

try {
  for (const name of SAMPLES) {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(SOURCE_DIR, `${name}.html`)).href);

    // A font that fails to load falls back to an installed one without any error, and the
    // PDF would then depend on the machine it was made on.
    const missing = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status !== "loaded").map((f) => f.weight);
    });
    if (missing.length > 0) {
      throw new Error(`${name}: fonts did not load (weights ${missing.join(", ")})`);
    }

    const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await page.close();

    const out = path.join(OUT_DIR, `${name}.pdf`);
    writeFileSync(out, bytes);

    const task = getDocument({ data: new Uint8Array(bytes) });
    const { text, pages } = await pdf.readDocument(await task.promise);
    await task.destroy();

    console.log(`${path.relative(process.cwd(), out)}  ${bytes.length} bytes, ${pages} page(s)\n`);
    console.log(text);
  }
} finally {
  await browser.close();
}

/**
 * Records the README demo and encodes it to docs/demo.gif + docs/demo.mp4.
 *
 *   npm run record:demo        (reads overrides from .env.local, if present)
 *
 * Playwright can only emit .webm, which GitHub will not render in a README, so the webm
 * is treated as an intermediate: it lands in a temp directory, gets encoded, and is
 * deleted. ffmpeg comes from the `ffmpeg-static` devDependency rather than the system,
 * so this works on Windows without installing anything.
 *
 * Environment overrides:
 *   DEMO_URL     page to record         (default: the deployed site)
 *   CHROME_PATH  browser executable     (default: Playwright's bundled Chromium)
 *   GIF_WIDTH    output width in px     (default: 800)
 *   GIF_FPS      frames per second      (default: 10)
 *   GIF_COLORS   palette size           (default: 48)
 *   REAL_RUN     JSON {cells:[...]} — when set, /api/extract is answered from this
 *                instead of being called. For recording somewhere the deployment is
 *                unreachable; pass a row from the extraction_runs table so the frames
 *                still show real model output. Its spans index the sample's own text, so
 *                it has to be a run of the invoice sample.
 *
 * What gets recorded, in order: the pitch, the invoice on its page, the extraction, a
 * table cell lighting its box on the page, a box on the page pinning its row, the stepper
 * walking citations, the SKU and PO number that come back null, and the result as JSON.
 *
 * Run each sample once after a deploy that bumps PROMPT_VERSION, before recording. The
 * extraction is then served from cache, instead of taking about ten seconds on camera.
 */

import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";

const URL = process.env.DEMO_URL ?? "https://cited-extract.vercel.app/";
const WIDTH = Number(process.env.GIF_WIDTH ?? 800);
const FPS = Number(process.env.GIF_FPS ?? 10);
const COLORS = Number(process.env.GIF_COLORS ?? 48);

const OUT_DIR = "docs";
const GIF = path.join(OUT_DIR, "demo.gif");
const MP4 = path.join(OUT_DIR, "demo.mp4");

if (!ffmpegPath) {
  console.error("ffmpeg-static did not resolve a binary. Run: npm i -D ffmpeg-static");
  process.exit(1);
}

const workDir = mkdtempSync(path.join(tmpdir(), "cited-extract-demo-"));
mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);

const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  recordVideo: { dir: workDir, size: { width: 1280, height: 800 } },
});

// Playwright's video has no cursor, so clicks look unmotivated. Draw one that follows
// the real mouse position and pulses on click.
await context.addInitScript(() => {
  window.addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.id = "__cursor";
    dot.style.cssText = `
      position:fixed;left:0;top:0;width:18px;height:18px;border-radius:50%;
      background:rgba(15,19,23,.82);border:2px solid #fff;
      box-shadow:0 1px 6px rgba(0,0,0,.45);
      z-index:2147483647;pointer-events:none;
      transform:translate(-50%,-50%);transition:width .12s,height .12s;`;
    document.body.appendChild(dot);
    document.addEventListener("mousemove", (e) => {
      dot.style.left = e.clientX + "px";
      dot.style.top = e.clientY + "px";
    }, true);
    document.addEventListener("mousedown", () => {
      dot.style.width = "30px"; dot.style.height = "30px";
    }, true);
    document.addEventListener("mouseup", () => {
      dot.style.width = "18px"; dot.style.height = "18px";
    }, true);
  });
});

const page = await context.newPage();

if (process.env.REAL_RUN) {
  const replay = JSON.parse(process.env.REAL_RUN);
  await page.route("**/api/extract", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        runId: "replay",
        cached: false,
        model: replay.model ?? "gpt-6-luna",
        cells: replay.cells,
        stats: {},
        durationMs: replay.durationMs ?? 2140,
      }),
    }),
  );
}

/**
 * Scroll a target into view over a fixed duration.
 *
 * Playwright's scrollIntoViewIfNeeded() snaps instantly, which on camera reads as a
 * glitch rather than a movement. CSS `behavior: "smooth"` is the obvious replacement but
 * is unusable for a recording rig: its duration is browser-defined and unknowable, it
 * fires no completion event, and it degrades to an instant jump under
 * prefers-reduced-motion — silently putting the snap back. So tween scrollTop by hand:
 * the duration is ours, the promise resolves exactly when the movement ends, and no
 * media query can switch it off.
 */
async function smoothScrollIntoView(locator, { duration = 450 } = {}) {
  await locator.evaluate((el, ms) => new Promise((resolve) => {
    // scrollIntoView walks to the right container for us; doing it by hand means finding
    // the nearest actually-scrollable ancestor, which here is the results column.
    let scroller = el.parentElement;
    while (scroller) {
      const overflow = getComputedStyle(scroller).overflowY;
      const scrollable = overflow === "auto" || overflow === "scroll";
      if (scrollable && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    scroller ??= document.scrollingElement;

    const view = scroller === document.scrollingElement
      ? { top: 0, height: window.innerHeight }
      : (({ top, height }) => ({ top, height }))(scroller.getBoundingClientRect());
    const box = el.getBoundingClientRect();

    // Already comfortably in frame: don't spend a beat of the recording on a no-op.
    if (box.top >= view.top && box.bottom <= view.top + view.height) return resolve();

    const from = scroller.scrollTop;
    const to = from + box.top - view.top - (view.height - box.height) / 2;
    const started = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    (function frame(now) {
      const t = Math.min(1, (now - started) / ms);
      scroller.scrollTop = from + (to - from) * ease(t);
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    })(started);
  }), duration);
}

/** Move the pointer in small steps so the cursor reads as travelling, not teleporting. */
async function glideTo(locator, { steps = 22 } = {}) {
  await smoothScrollIntoView(locator);
  const box = await locator.boundingBox();
  if (!box) throw new Error("no bounding box for target");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
  return box;
}

const wait = (ms) => page.waitForTimeout(ms);

console.log({
  URL,
  WIDTH,
  FPS,
  COLORS,
  CHROME_PATH: process.env.CHROME_PATH,
  REAL_RUN: process.env.REAL_RUN
});

await page.goto(URL, { waitUntil: "networkidle" });
await page.mouse.move(640, 700);
await wait(1400);

// The page opens on the pitch. Hold it for a beat, then bring the tool up so it fills
// the frame — the workspace is one viewport tall, so centring it is the same as docking it.
await smoothScrollIntoView(page.locator("#workspace"), { duration: 800 });
await wait(700);

// 1. The default sample is a PDF, shown on its own page. Its text is there at once, and
// the page follows when the file has been fetched and drawn.
await page.locator("[data-page-view] canvas").waitFor({ timeout: 30000 });
await wait(1500);

// 2. Run the extraction. The right pane switches to the Result tab by itself, so the
// payoff frame — highlights on the left beside the cited values on the right — arrives
// without any scrolling.
const extract = page.getByRole("button", { name: "Extract", exact: true });
await glideTo(extract);
await wait(500);
await extract.click();
await page.locator("ul[data-results]").waitFor({ timeout: 60000 });
await wait(1500);

// Every step below names something in the result. On a live run any of it can come back
// not found, and then there is nothing to click — so each step is skipped, not failed.
const exists = async (locator) => (await locator.count()) > 0;

// 3. Click a unit price. It pins, and its box lights up on the page inside its row.
const cell = page.locator('[data-cell="line_items.1.unit_price"]');
if (await exists(cell)) {
  await glideTo(cell);
  await wait(700);           // hover preview
  await cell.click();
  await wait(2000);          // pinned cell, framed row
}

// 4. The link runs the other way too: click a row's box on the page and the row pins. Its
// cells stay hidden while another row is pinned, so the whole box belongs to the row.
const box = page.locator('[data-page-view] [data-key="line_items.4"]').first();
if (await exists(box)) {
  await glideTo(box);
  await wait(500);
  await box.click();
  await wait(2000);
}

// 5. Step through the citations in reading order. Both panes follow.
const next = page.getByRole("button", { name: "Next citation" });
if (await exists(next)) {
  await glideTo(next);
  await wait(300);
  for (let i = 0; i < 2; i++) {
    await next.click();
    await wait(1300);
  }
}

// 6. Rest on the two things the invoice doesn't state: one row's SKU, and the PO number.
const nullCell = page
  .locator('[data-table="line_items"] tbody td')
  .filter({ hasText: /^not found$/i })
  .first();
if (await exists(nullCell)) {
  await glideTo(nullCell);
  await wait(1800);
}
const nullRow = page.locator("ul[data-results] > li").filter({ hasText: "po_number" }).first();
if (await exists(nullRow)) {
  await glideTo(nullRow);
  await wait(1800);
}

// 7. The same result as JSON, where every value carries its citation.
const json = page.getByRole("button", { name: "JSON", exact: true });
await glideTo(json);
await wait(400);
await json.click();
await page.mouse.move(640, 760, { steps: 14 });
await wait(2400);

await wait(600);
await page.close();          // the video is only flushed once the page closes
await context.close();
await browser.close();

const webm = readdirSync(workDir).find((f) => f.endsWith(".webm"));
if (!webm) {
  console.error(`No .webm was written to ${workDir} — recording failed.`);
  process.exit(1);
}
const source = path.join(workDir, webm);
const palette = path.join(workDir, "palette.png");

const ff = (args) => execFileSync(ffmpegPath, ["-y", "-v", "error", ...args]);

// Two passes: build a palette tuned to this clip, then map frames onto it. A single-pass
// GIF of a mostly-white page with one accent colour bands badly.
const chain = `fps=${FPS},scale=${WIDTH}:-1:flags=lanczos`;
ff(["-i", source, "-vf", `${chain},palettegen=max_colors=${COLORS}:stats_mode=diff`, palette]);
ff([
  "-i", source, "-i", palette,
  "-lavfi", `${chain}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
  GIF,
]);
ff(["-i", source, "-movflags", "+faststart", "-pix_fmt", "yuv420p",
    "-vf", "scale=1280:-2", "-crf", "26", MP4]);

rmSync(workDir, { recursive: true, force: true });

for (const f of [GIF, MP4]) {
  const { size } = await import("node:fs").then((fs) => fs.statSync(f));
  console.log(`${f}  ${(size / 1024 / 1024).toFixed(1)} MB`);
}

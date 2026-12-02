"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { highlightState, listCitations } from "@/lib/citations";
import type { Cell } from "@/lib/extract";
import { highlightBoxes, type HighlightBox } from "@/lib/page-boxes";
import { loadPdfjs, type PageLayout } from "@/lib/pdf";
import { scrollPaneTo } from "@/lib/scroll";

const MAX_SCALE = 1.3;
/** Paper margin on both sides together, in px. */
const GUTTER = 40;
const RESIZE_DELAY = 150;
/** Badge text, in px. It shrinks with the page, but only as far as it stays visible. */
const BADGE_SIZE = 8;
const MIN_BADGE_SIZE = 5;

export type PdfPages =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; pages: PDFPageProxy[] };

/**
 * The open document behind the page view.
 *
 * It lives with the document, not with the view, so switching between Page and Text doesn't
 * open the file again. Nothing is opened until the page view is first `wanted`, and it is
 * destroyed when the document changes, which is what frees pdf.js's worker.
 */
export function usePdfPages(
  bytes: Uint8Array | null,
  pageCount: number,
  wanted: boolean,
): PdfPages {
  const open = useRef<{ bytes: Uint8Array; close: () => void } | null>(null);
  const [loaded, setLoaded] = useState<{
    bytes: Uint8Array;
    pages: PDFPageProxy[] | null;
  } | null>(null);

  useEffect(() => {
    if (!bytes || !wanted || open.current?.bytes === bytes) return;

    let closed = false;
    let task: PDFDocumentLoadingTask | null = null;
    open.current = {
      bytes,
      close: () => {
        closed = true;
        task?.destroy().catch(() => {});
      },
    };

    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        if (closed) return;
        // A copy, for the same reason as in readPdf().
        task = pdfjs.getDocument({ data: bytes.slice() });
        const pdf = await task.promise;
        const pages = await Promise.all(
          Array.from({ length: pageCount }, (_, i) => pdf.getPage(i + 1)),
        );
        if (!closed) setLoaded({ bytes, pages });
      } catch {
        if (!closed) setLoaded({ bytes, pages: null });
      }
    })();
  }, [bytes, pageCount, wanted]);

  useEffect(
    () => () => {
      open.current?.close();
      open.current = null;
    },
    [bytes],
  );

  if (!loaded || loaded.bytes !== bytes) return { status: "loading" };
  return loaded.pages ? { status: "ready", pages: loaded.pages } : { status: "error" };
}

/** One page's drawing. It waits until the page is close to being on screen. */
function PageCanvas({ page, scale }: { page: PDFPageProxy; scale: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!el || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { root: el.closest("[data-page-view]"), rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !near) return;

    const ratio = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: scale * ratio });
    el.width = Math.floor(viewport.width);
    el.height = Math.floor(viewport.height);

    const task: RenderTask = page.render({ canvas: el, viewport });
    task.promise.then(
      () => setFailed(false),
      (err: unknown) => {
        // Cancelled by the cleanup below, which means a newer render has taken over.
        if (!(err instanceof Error && err.name === "RenderingCancelledException")) {
          setFailed(true);
        }
      },
    );
    return () => task.cancel();
  }, [page, scale, near]);

  return (
    <>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      {failed && (
        <p role="alert" className="absolute inset-x-0 top-0 p-4 text-sm text-[#b8253a]">
          This page couldn&apos;t be drawn. The Text view has everything on it.
        </p>
      )}
    </>
  );
}

/**
 * The PDF's own pages, with a box over everything that was cited.
 *
 * Boxes come from the same verified spans as the text view, placed using the layout
 * recorded while the text was being read (lib/pdf.ts). Nothing is searched for here, so the
 * two views can't disagree about what a citation points at.
 */
export function PageView({
  pdf,
  layout,
  cells,
  numbers,
  activeKey,
  pinnedKey,
  onHoverKey,
  onSelectKey,
}: {
  pdf: PdfPages;
  layout: PageLayout[];
  /** Empty before a run: the pages show on their own. */
  cells: Cell[];
  numbers: Map<string, string>;
  activeKey: string | null;
  pinnedKey: string | null;
  onHoverKey: (key: string | null) => void;
  onSelectKey: (key: string | null) => void;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const boxes = useRef(new Map<string, HTMLElement>());
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const observer = new ResizeObserver(() => {
      const next = el.clientWidth;
      clearTimeout(timer);
      // Hidden, as on a phone showing the other pane. Keep the last real width.
      if (next === 0) return;
      // Only the first measurement is urgent. The rest are someone dragging a window.
      timer = setTimeout(() => setWidth(next), first ? 0 : RESIZE_DELAY);
      first = false;
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const pages = useMemo(() => {
    if (pdf.status !== "ready" || width === 0) return null;
    return layout.flatMap((l) => {
      const proxy = pdf.pages[l.page - 1];
      if (!proxy) return [];
      const scale = Math.min(MAX_SCALE, Math.max(0.1, (width - GUTTER) / l.width));
      return [{ ...l, proxy, scale, viewport: proxy.getViewport({ scale }) }];
    });
  }, [pdf, layout, width]);

  const byPage = useMemo(() => {
    const result = new Map<number, HighlightBox[]>();
    if (!pages) return result;
    const viewports = new Map(pages.map((p) => [p.page, p.viewport]));
    const placeable = layout.filter((l) => viewports.has(l.page));
    const all = highlightBoxes(
      placeable,
      listCitations(cells),
      (page, x, y) => {
        const [px, py] = viewports.get(page)!.convertToViewportPoint(x, y);
        return [px, py];
      },
      (page) => Math.min(1, viewports.get(page)!.scale),
    );
    for (const box of all) result.set(box.page, [...(result.get(box.page) ?? []), box]);
    return result;
  }, [pages, layout, cells]);

  // Pins only, never hovers, for the reason given in source-view.tsx. `ready` is here so a
  // pin made before the pages were laid out still gets scrolled to.
  const ready = pages !== null;
  useEffect(() => {
    if (pinnedKey && ready) scrollPaneTo(pane.current, boxes.current.get(pinnedKey));
  }, [pinnedKey, ready]);

  return (
    <div
      ref={pane}
      data-page-view
      className="relative min-h-0 flex-1 overflow-auto bg-raise [scrollbar-gutter:stable]"
      onMouseLeave={() => onHoverKey(null)}
    >
      {pdf.status === "error" ? (
        <p role="alert" className="px-5 py-5 text-sm text-flag">
          The pages couldn&apos;t be drawn. The Text view has everything on them.
        </p>
      ) : !pages ? (
        <p role="status" className="eyebrow px-5 py-5 text-ink-3">
          Drawing the page…
        </p>
      ) : (
        <div className="flex flex-col items-center gap-5 pt-5 pb-7">
          {pages.map((p) => {
            const onPage = byPage.get(p.page) ?? [];
            return (
              // Always white paper, whatever the theme.
              <div
                key={p.page}
                data-page={p.page}
                role="group"
                aria-label={`Page ${p.page}`}
                className="page-sheet"
                style={{ width: p.viewport.width, height: p.viewport.height }}
              >
                <PageCanvas page={p.proxy} scale={p.scale} />

                {onPage.map((box, i) => {
                  const { key, kind } = box;
                  const number = numbers.get(key);
                  const isPinned = key === pinnedKey;
                  return (
                    <button
                      key={`${key}-${i}`}
                      type="button"
                      ref={(el) => {
                        if (!box.first) return;
                        if (el) boxes.current.set(key, el);
                        else boxes.current.delete(key);
                      }}
                      data-key={key}
                      data-kind={kind}
                      data-state={highlightState(box, activeKey, pinnedKey)}
                      aria-pressed={isPinned}
                      aria-label={
                        number ? `Citation ${number} for ${key}` : `Citation for ${key}`
                      }
                      onMouseEnter={() => onHoverKey(key)}
                      onMouseLeave={() => onHoverKey(null)}
                      onClick={() => onSelectKey(isPinned ? null : key)}
                      className="page-hl"
                      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                    />
                  );
                })}

                {onPage.map((box) => {
                  const number = box.first ? numbers.get(box.key) : undefined;
                  if (number === undefined || box.kind === "cell") return null;
                  // A table's badges share its left edge, so a row with nothing in its
                  // first column still lines up with the others.
                  const field = box.key.split(".")[0];
                  const left =
                    box.kind === "row"
                      ? Math.min(
                          ...onPage
                            .filter((b) => b.kind === "row" && b.key.split(".")[0] === field)
                            .map((b) => b.x),
                        )
                      : box.x;
                  return (
                    <span
                      key={`${box.key}-badge`}
                      aria-hidden="true"
                      className="page-badge"
                      style={{
                        left,
                        top: box.y,
                        fontSize: Math.max(MIN_BADGE_SIZE, BADGE_SIZE * Math.min(1, p.scale)),
                      }}
                    >
                      {number}
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Resolves a model-returned quote to a character span in the original document.
 *
 * The model is asked for a verbatim quote, and usually complies — but PDF text layers
 * introduce soft hyphens, non-breaking spaces, ligatures, and line breaks mid-sentence,
 * and models silently normalize those away. So: try exact indexOf first, then match in a
 * normalized space while keeping an index map back to original offsets.
 *
 * Offsets are into the exact string that was sent to the model. Whatever produces that
 * string (pdf parse, textarea) must hand the *same* string to the highlighter, or spans
 * will drift. Store the extracted text alongside the run; don't re-parse for rendering.
 */

export type Span = { start: number; end: number };

const CHAR_ALIASES: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201a": "'",
  "\u201b": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u201e": '"',
  "\u2013": "-",
  "\u2014": "-",
  "\u2212": "-",
  "\u00ad": "", // soft hyphen
  "\u200b": "", // zero-width space
  "\ufeff": "",
  "\u00a0": " ",
  "\u2026": "...",
};

type Normalized = { text: string; map: number[] };

/**
 * Lowercase, strip accents, expand ligatures, collapse whitespace runs to one space.
 * `map[i]` is the index in `src` that produced normalized character `i`.
 */
function normalizeWithMap(src: string): Normalized {
  const out: string[] = [];
  const map: number[] = [];
  let pendingSpace = false;

  for (let i = 0; i < src.length; i++) {
    const raw = src[i];
    const aliased = CHAR_ALIASES[raw] ?? raw;
    if (aliased === "") continue;

    if (/\s/.test(aliased)) {
      pendingSpace = out.length > 0;
      continue;
    }

    // NFKD + combining-mark strip handles é -> e and ﬁ -> fi.
    const folded = aliased.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    if (!folded) continue;

    if (pendingSpace) {
      out.push(" ");
      map.push(i);
      pendingSpace = false;
    }
    for (const ch of folded) {
      out.push(ch);
      map.push(i);
    }
  }

  return { text: out.join(""), map };
}

function spanFrom(n: Normalized, idx: number, len: number): Span {
  return { start: n.map[idx], end: n.map[idx + len - 1] + 1 };
}

export type LocateOptions = {
  /** Source offsets the match must lie within. */
  from?: number;
  to?: number;
  /** Shortest quote worth trusting. Only lower it along with `from` and `to`. */
  minLength?: number;
  /** Spans already claimed. An occurrence overlapping one is skipped for the next. */
  avoid?: Span[];
  /** Reject an occurrence that touches a letter or digit, so "4" can't match inside "46". */
  boundary?: boolean;
};

export type Locate = (
  quote: string | null | undefined,
  options?: LocateOptions,
) => Span | null;

export function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/**
 * Whether a quote is easy to find inside something else: very short, or a number. Judged
 * without its surrounding punctuation, because locate() may end up matching without it.
 */
export function needsBoundary(quote: string): boolean {
  const core = quote.trim().replace(EDGE_PUNCTUATION, "");
  return core.length < 4 || (/\p{N}/u.test(core) && !/\p{L}/u.test(core));
}

/** First index in `map` whose source offset is at or past `offset`. `map` never decreases. */
function lowerBound(map: number[], offset: number): number {
  let lo = 0;
  let hi = map.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (map[mid] < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Precompute the source normalization once per run — locate() is called once per field,
 * and once per row and cell of a table.
 */
export function createLocator(source: string): Locate {
  let normalized: Normalized | null = null;

  return function locate(quote, options = {}) {
    if (!quote) return null;
    const {
      from = 0,
      to = source.length,
      minLength = 3,
      avoid = [],
      boundary = false,
    } = options;

    const trimmed = quote.trim();
    // Sub-3-char quotes match noise everywhere. Reject rather than highlight the wrong "5".
    // Inside a single located row there is little noise, so cells may go lower.
    if (trimmed.length < minLength) return null;

    const acceptable = (span: Span) => {
      if (avoid.some((taken) => overlaps(span, taken))) return false;
      if (!boundary) return true;
      // Read from the source, not the window: a window edge is not a word edge.
      return !/[\p{L}\p{N}]$/u.test(source.slice(Math.max(0, span.start - 2), span.start)) &&
        !/^[\p{L}\p{N}]/u.test(source.slice(span.end, span.end + 2));
    };

    /** First acceptable occurrence of `needle` lying wholly inside [start, end). */
    const search = (
      haystack: string,
      needle: string,
      start: number,
      end: number,
      toSpan: (idx: number) => Span,
    ): Span | null => {
      let idx = haystack.indexOf(needle, start);
      while (idx !== -1 && idx + needle.length <= end) {
        const span = toSpan(idx);
        if (acceptable(span)) return span;
        idx = haystack.indexOf(needle, idx + 1);
      }
      return null;
    };

    const direct = search(source, trimmed, from, to, (idx) => ({
      start: idx,
      end: idx + trimmed.length,
    }));
    if (direct) return direct;

    const n = (normalized ??= normalizeWithMap(source));
    const q = normalizeWithMap(trimmed);
    if (!q.text) return null;

    const nFrom = lowerBound(n.map, from);
    const nTo = lowerBound(n.map, to);
    const searchNormalized = (needle: string) =>
      search(n.text, needle, nFrom, nTo, (idx) => spanFrom(n, idx, needle.length));

    const loose = searchNormalized(q.text);
    if (loose) return loose;

    // Last resort: models like to append a trailing period or wrap in quotes.
    const stripped = q.text.replace(EDGE_PUNCTUATION, "");
    if (!stripped || stripped === q.text || stripped.length < minLength) return null;

    return searchNormalized(stripped);
  };
}

/**
 * Non-overlapping segments for rendering. Feed it the source and the spans you want lit up;
 * render each segment as a <span> and attach the field key for the click-to-scroll behaviour.
 */
export function segmentByCitations(
  source: string,
  citations: Array<{ key: string; span: Span }>,
): Array<{ text: string; keys: string[] }> {
  const sorted = [...citations].sort(
    (a, b) => a.span.start - b.span.start || b.span.end - a.span.end,
  );

  const segments: Array<{ text: string; keys: string[] }> = [];
  let cursor = 0;

  for (const { key, span } of sorted) {
    if (span.start >= source.length || span.end <= span.start) continue;
    // Overlapping citations: first one wins the contested characters.
    const start = Math.max(span.start, cursor);
    const end = Math.min(span.end, source.length);
    if (start >= end) continue;

    if (start > cursor) segments.push({ text: source.slice(cursor, start), keys: [] });
    segments.push({ text: source.slice(start, end), keys: [key] });
    cursor = end;
  }

  if (cursor < source.length) segments.push({ text: source.slice(cursor), keys: [] });
  return segments;
}

/**
 * Field keys in the order their highlights appear in the source. This is the footnote
 * numbering: citation 1 is the first highlight a reader meets, whatever order the schema
 * lists its fields in. A citation that lost every character to an overlap has no highlight
 * and so gets no number.
 */
export function citationOrder(
  source: string,
  citations: Array<{ key: string; span: Span }>,
): string[] {
  const order: string[] = [];
  for (const segment of segmentByCitations(source, citations)) {
    const key = segment.keys[0];
    if (key && !order.includes(key)) order.push(key);
  }
  return order;
}

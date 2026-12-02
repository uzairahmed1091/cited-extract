import { describe, expect, it } from "vitest";
import { createLocator, needsBoundary } from "../locate";

/** Pins the option-free behaviour every scalar field depends on. */
describe("createLocator without options", () => {
  const source =
    "Total due: $1,500.00 by 8 May 2025.\n" +
    "The “Effective\nDate” is fixed — see the ﬁnal café note. Total due again.";
  const locate = createLocator(source);
  const textAt = (quote: string) => {
    const span = locate(quote);
    return span && source.slice(span.start, span.end);
  };

  it("finds an exact match, and the first one when there are several", () => {
    expect(locate("Total due")).toEqual({ start: 0, end: 9 });
  });

  it("trims the quote before matching", () => {
    expect(locate("  Total due \n")).toEqual({ start: 0, end: 9 });
  });

  it("matches inside a longer word or number", () => {
    expect(textAt("500")).toBe("500");
  });

  it("falls back to a normalized match and maps back to source offsets", () => {
    expect(textAt("8 May 2025")).toBe("8 May 2025");
    expect(textAt('"Effective Date" is fixed - see')).toBe(
      "“Effective\nDate” is fixed — see",
    );
    expect(textAt("FINAL CAFE")).toBe("ﬁnal café");
  });

  it("strips wrapping punctuation the model added", () => {
    expect(textAt('"see the final cafe note!"')).toBe("see the ﬁnal café note");
  });

  it("rejects quotes shorter than three characters", () => {
    expect(locate("8")).toBeNull();
    expect(locate("by")).toBeNull();
    expect(locate(" by ")).toBeNull();
    expect(locate('"by"')).toBeNull();
    expect(textAt("May")).toBe("May");
  });

  it("returns null for an empty or absent quote", () => {
    expect(locate("")).toBeNull();
    expect(locate(null)).toBeNull();
    expect(locate(undefined)).toBeNull();
    expect(locate("not in this document")).toBeNull();
  });
});

describe("createLocator with options", () => {
  it("keeps the exact pass inside the window", () => {
    const locate = createLocator("abc abc abc");
    expect(locate("abc", { from: 1 })).toEqual({ start: 4, end: 7 });
    expect(locate("abc", { from: 5, to: 10 })).toBeNull();
    expect(locate("abc", { from: 8, to: 11 })).toEqual({ start: 8, end: 11 });
  });

  it("keeps the normalized pass inside the window", () => {
    // The soft hyphens and the ligature put normalized offsets out of step with the source.
    const source = "o\u00ado\u00ado \ufb01ne   print | \ufb01ne   print | end";
    const locate = createLocator(source);
    const first = source.indexOf("\ufb01ne");
    const second = source.lastIndexOf("\ufb01ne");
    const length = "\ufb01ne   print".length;

    expect(locate("fine print")).toEqual({ start: first, end: first + length });
    expect(locate("fine print", { from: first + 1 })).toEqual({
      start: second,
      end: second + length,
    });
    expect(locate("fine print", { from: second, to: second + length })).toEqual({
      start: second,
      end: second + length,
    });
    expect(locate("fine print", { from: second, to: second + length - 1 })).toBeNull();
    expect(locate("fine print", { from: second + 1 })).toBeNull();
  });

  it("accepts shorter quotes only when told to", () => {
    const locate = createLocator("qty 6");
    expect(locate("6")).toBeNull();
    expect(locate("6", { minLength: 1 })).toEqual({ start: 4, end: 5 });
    expect(locate("  ", { minLength: 1 })).toBeNull();
  });

  it("skips claimed spans and tries the next occurrence", () => {
    const locate = createLocator("120.00 120.00");
    const first = { start: 0, end: 6 };
    const second = { start: 7, end: 13 };
    expect(locate("120.00", { avoid: [first] })).toEqual(second);
    expect(locate("120.00", { avoid: [{ start: 5, end: 8 }] })).toBeNull();
    expect(locate("120.00", { avoid: [first, second] })).toBeNull();
  });

  it("requires a clean edge on both sides with boundary", () => {
    const at = (source: string, quote: string) =>
      createLocator(source)(quote, { minLength: 1, boundary: true })?.start ?? null;
    expect(at("46.75 34 4", "4")).toBe(9);
    expect(at("LP4 4x 4", "4")).toBe(7);
    expect(at("$4, and more", "4")).toBe(1);
    expect(at("46.75", "4")).toBeNull();
    // A window edge is not a word edge.
    expect(
      createLocator("1234")("23", { from: 1, to: 3, minLength: 1, boundary: true }),
    ).toBeNull();
  });
});

describe("needsBoundary", () => {
  it("covers short and numeric quotes, judged without their punctuation", () => {
    for (const quote of ["4", "ab", "ea.", '"abc"', "1,723.00", "$46.75", "4 \u00d7 6"]) {
      expect(needsBoundary(quote)).toBe(true);
    }
    for (const quote of ["LP-1150", "Rush production fee", "12 oz bags"]) {
      expect(needsBoundary(quote)).toBe(false);
    }
  });
});

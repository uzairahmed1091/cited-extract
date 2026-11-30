import { describe, expect, it } from "vitest";
import { createLocator } from "../locate";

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

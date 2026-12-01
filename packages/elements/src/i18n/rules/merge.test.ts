import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { mergeSection } from "./merge.js";

/** A section of words as a bundle holds one: leaves, a nested section, a function and a list. */
const baseSection = () => ({
  close: "Close",
  count: (total: number) => `${total} results`,
  nested: { empty: "Nothing here", title: "Results" },
  order: ["places", "itineraries"],
});

describe("mergeSection", () => {
  it("writes a stated leaf over the base's and keeps every other", () => {
    const merged = mergeSection(baseSection(), { close: "Fermer" });

    expect(merged.close).toBe("Fermer");
    expect(merged.nested).toEqual({ empty: "Nothing here", title: "Results" });
    expect(merged.order).toEqual(["places", "itineraries"]);
  });

  it("folds a nested section key by key, so a patch states only what it changes", () => {
    const merged = mergeSection(baseSection(), { nested: { title: "Résultats" } });

    expect(merged.nested).toEqual({ empty: "Nothing here", title: "Résultats" });
  });

  it("never writes to the base, nor to a section nested in it", () => {
    const base = baseSection();
    const nested = base.nested;

    const merged = mergeSection(base, { close: "Fermer", nested: { title: "Résultats" } });

    expect(base.close).toBe("Close");
    expect(base.nested).toBe(nested);
    expect(nested).toEqual({ empty: "Nothing here", title: "Results" });
    expect(merged).not.toBe(base);
    expect(merged.nested).not.toBe(nested);
  });

  it("replaces a function and a list whole, never folding into either", () => {
    const count = (total: number): string => `${total} résultats`;
    const merged = mergeSection(baseSection(), { count, order: ["zones"] });

    expect(merged.count).toBe(count);
    expect(merged.order).toEqual(["zones"]);
  });

  it("leaves a leaf the patch states as undefined or as null as the base has it", () => {
    // A JavaScript caller writes `null` where the types take `undefined`.
    const patch: unknown = { close: undefined, nested: null };
    const merged = mergeSection(baseSection(), patch as { close: undefined });

    expect(merged.close).toBe("Close");
    expect(merged.nested).toEqual({ empty: "Nothing here", title: "Results" });
  });

  it("adds a key the base does not hold, at any depth", () => {
    const ranks: Record<string, number | Record<string, number>> = {
      overlays: { slope: 2 },
      poi: 3,
    };

    const merged = mergeSection(ranks, { overlays: { aspect: 4 }, zones: 5 });

    expect(merged).toEqual({ overlays: { aspect: 4, slope: 2 }, poi: 3, zones: 5 });
  });

  it("replaces a leaf with a section, and a section with a leaf, as the patch states them", () => {
    const base: Record<string, string | Record<string, string>> = {
      label: "Slope",
      legend: { low: "Gentle" },
    };

    expect(mergeSection(base, { label: { short: "Slope" }, legend: "Steepness" })).toEqual({
      label: { short: "Slope" },
      legend: "Steepness",
    });
  });

  it("answers a new object for a patch that states nothing, equal to the base", () => {
    const base = baseSection();

    const merged = mergeSection(base, { close: undefined });

    expect(merged).not.toBe(base);
    expect(merged).toEqual(base);
  });
});

describe("mergeSection's patch", () => {
  it("takes no key named __proto__ as a section, so a patch read from JSON re-parents nothing", () => {
    const base = baseSection();
    const patch: unknown = JSON.parse('{"__proto__": {"injected": "yes"}, "close": "Shut"}');
    const merged = mergeSection(base, patch as Parameters<typeof mergeSection<typeof base>>[1]);

    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged.close).toBe("Shut");
    expect("injected" in merged).toBe(false);
  });

  it("is typed by the section it folds onto, so a number over a word does not compile", () => {
    type Patch = Parameters<typeof mergeSection<ReturnType<typeof baseSection>>>[1];

    expectTypeOf<{ close: 42 }>().not.toExtend<Patch>();
    expectTypeOf<{ nested: { title: "Found" } }>().toExtend<Patch>();
  });
});

import { describe, expect, it } from "vite-plus/test";

import { badgeFallback } from "./amenityBadge.js";

describe("badgeFallback", () => {
  it("writes the amenity's name in a table cell", () => {
    expect(badgeFallback("Drop bag", "cell")).toBe("Drop bag");
  });

  it("writes the name's first letter in capitals in a profile's stack", () => {
    expect(badgeFallback("drop bag", "stack")).toBe("D");
  });

  it("writes nothing beside a label of its own", () => {
    expect(badgeFallback("Drop bag", "labelled")).toBeNull();
  });

  it("takes the first character a reader sees, never the first code unit", () => {
    // A letter and the accent written over it are one character, and so is an emoji of two
    // code units: the first code unit alone is a bare letter, or half of a surrogate pair.
    expect(badgeFallback("étape", "stack")).toBe("É");
    expect(badgeFallback("\u{1F6B0} Water", "stack")).toBe("\u{1F6B0}");
    expect(badgeFallback("\u{1F1EB}\u{1F1F7} Relais", "stack")).toBe("\u{1F1EB}\u{1F1F7}");
  });
});

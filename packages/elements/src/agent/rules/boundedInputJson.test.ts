import { describe, expect, test } from "vite-plus/test";

import { boundedInputJson, MAX_TOOL_INPUT_CHARS } from "./boundedInputJson.js";

describe("boundedInputJson", () => {
  test("pretty-prints a plain object with two-space indentation", () => {
    expect(boundedInputJson({ segmentId: "seg-1", terrain: "satellite" })).toBe(
      '{\n  "segmentId": "seg-1",\n  "terrain": "satellite"\n}',
    );
  });

  test("bounds an oversized payload and marks the truncation with an ellipsis", () => {
    const result = boundedInputJson({ note: "x".repeat(MAX_TOOL_INPUT_CHARS * 2) });

    expect(result).not.toBeNull();
    expect(result?.length).toBe(MAX_TOOL_INPUT_CHARS + 1);
    expect(result?.endsWith("…")).toBe(true);
  });

  test("cuts before a character the bound would split in two", () => {
    // An astral character is two units, and a cut between them leaves half of one: a lone
    // surrogate, which renders as a replacement mark and is refused by a strict encoder.
    const isWellFormed = (text: string): boolean => encodeURIComponent(text).length > 0;
    // The quote that opens the string is the first unit, so the pair sits on the bound.
    const astride = boundedInputJson(`${"x".repeat(MAX_TOOL_INPUT_CHARS - 2)}\u{1F600}tail`);
    const within = boundedInputJson(`${"x".repeat(MAX_TOOL_INPUT_CHARS - 3)}\u{1F600}tail`);

    expect(astride).toBe(`"${"x".repeat(MAX_TOOL_INPUT_CHARS - 2)}…`);
    expect(() => isWellFormed(astride ?? "")).not.toThrow();
    // A pair that ends on the bound is kept whole.
    expect(within).toBe(`"${"x".repeat(MAX_TOOL_INPUT_CHARS - 3)}\u{1F600}…`);
    expect(() => isWellFormed(within ?? "")).not.toThrow();
  });

  test("returns null for a cyclic object rather than throwing", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    expect(boundedInputJson(cyclic)).toBeNull();
  });

  test("returns null for a bigint, which JSON cannot serialize", () => {
    expect(boundedInputJson({ big: 1n })).toBeNull();
  });

  test("returns null for a value that serializes to nothing", () => {
    expect(boundedInputJson(undefined)).toBeNull();
    expect(boundedInputJson(() => "noop")).toBeNull();
  });
});

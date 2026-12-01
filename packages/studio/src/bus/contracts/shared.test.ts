import { describe, expect, test, vi } from "vite-plus/test";

import { lngLatSchema } from "./shared.js";

// The pair a Data API tool crosses the bus with (a focus point, a reverse-geocode anchor, a
// route's start and end) is this one declaration.
describe("the coordinate pair the bus accepts", () => {
  test("parses a longitude/latitude pair", () => {
    expect(lngLatSchema.parse([6.8652, 45.8326])).toEqual([6.8652, 45.8326]);
  });

  test("rejects a three-tuple", () => {
    expect(lngLatSchema.safeParse([6.8652, 45.8326, 1024]).success).toBe(false);
  });

  test("rejects a one-tuple", () => {
    expect(lngLatSchema.safeParse([6.8652]).success).toBe(false);
  });

  test("rejects string members", () => {
    expect(lngLatSchema.safeParse(["6.8652", "45.8326"]).success).toBe(false);
  });
});

test("holds a result limit to the ceiling the elements state, read from the entry the contracts already load", async () => {
  // One ceiling, the Data API's, which the elements declare once and their search engine refuses
  // a limit past. Read under another value, the schema follows it, which a second constant here
  // would not. It is read from `@mountaya/elements/geo`, which these contracts load for the
  // bounds of a via list, so a contract loads no entry of the elements for this number alone.
  vi.resetModules();
  vi.doMock("@mountaya/elements/geo", async (original) => ({
    ...(await original<typeof import("@mountaya/elements/geo")>()),
    SEARCH_LIMIT_MAX: 7,
  }));

  try {
    const { limitSchema } = await import("./shared.js");

    expect(limitSchema.safeParse(1).success).toBe(true);
    expect(limitSchema.safeParse(7).success).toBe(true);
    expect(limitSchema.safeParse(8).success).toBe(false);
    expect(limitSchema.safeParse(0).success).toBe(false);
  } finally {
    vi.doUnmock("@mountaya/elements/geo");
    vi.resetModules();
  }
});

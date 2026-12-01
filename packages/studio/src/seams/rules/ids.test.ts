import { afterEach, expect, test, vi } from "vite-plus/test";

import { sequentialStudioIds, systemStudioIds } from "./ids.js";

/**
 * Where a client-side id comes from, and what happens where the platform has no generator.
 *
 * The branches belong here rather than beside `makeWaypointId`, because the platform reach is a
 * seam rather than a line inside that rule, and the seam carries a second implementation, which
 * is the one a conformance fixture and a server-side frame render both want.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the system seam answers with the platform UUID when crypto.randomUUID is available", () => {
  vi.stubGlobal("crypto", { randomUUID: () => "11111111-2222-3333-4444-555555555555" });

  expect(systemStudioIds.next()).toBe("11111111-2222-3333-4444-555555555555");
});

test("the system seam falls back to a timestamp id when crypto is absent", () => {
  // An old Safari without a secure context exposes no crypto; the fallback keeps the mint
  // total rather than throwing, which is what lets every caller treat it as total.
  vi.stubGlobal("crypto", undefined);

  expect(systemStudioIds.next()).toMatch(/^sid-\d+-\d+-\d+$/);
});

test("the system seam falls back when crypto exists but lacks randomUUID", () => {
  // A partial polyfill (subtle present, randomUUID missing) must still take the fallback
  // rather than calling a non-function.
  vi.stubGlobal("crypto", {});

  expect(systemStudioIds.next()).toMatch(/^sid-\d+-\d+-\d+$/);
});

test("the fallback yields distinct ids within one millisecond, whatever the draw", () => {
  // The clock and the draw are both pinned: three mints share a timestamp and a random suffix,
  // which is what a repeated draw inside one millisecond is. The count is what tells them apart.
  vi.stubGlobal("crypto", {});
  vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  vi.spyOn(Math, "random").mockReturnValue(0.5);

  const minted = [systemStudioIds.next(), systemStudioIds.next(), systemStudioIds.next()];

  expect(new Set(minted).size).toBe(3);
  for (const id of minted) {
    expect(id).toMatch(/^sid-1700000000000-500000-\d+$/);
  }
});

test("the sequential seam produces the same ids for the same run, every run", () => {
  // The property that makes it worth publishing: a studio rendered into a video frame twice
  // has to produce the same ids twice, and a conformance suite comparing one language's output
  // against another's cannot compare UUIDs at all.
  const first = sequentialStudioIds();
  const second = sequentialStudioIds();

  expect([first.next(), first.next(), first.next()]).toEqual(["id-1", "id-2", "id-3"]);
  expect([second.next(), second.next(), second.next()]).toEqual(["id-1", "id-2", "id-3"]);
});

test("the sequential seam takes the prefix a caller gives it", () => {
  expect(sequentialStudioIds("seg").next()).toBe("seg-1");
});

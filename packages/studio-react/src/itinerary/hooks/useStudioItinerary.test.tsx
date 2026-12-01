// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, expectTypeOf, test, vi } from "vite-plus/test";

import type { MountayaError } from "@mountaya/client";

/**
 * useStudioItinerary is the read every studio surface makes for one itinerary, with the
 * analysis arrays normalized on the way out. What matters at runtime is two things: that it
 * forwards its arguments to the published read untouched, and that the projection it hands
 * that read is `withItineraryAnalysis` ITSELF rather than a wrapper around it.
 *
 * The second is the load-bearing one. TanStack memoizes a `select` on identity, so a fresh
 * closure per render re-runs the projection on every one: over an itinerary with many
 * segments, on every keystroke in a rename field. A test that only checked the OUTPUT would
 * pass either way, which is why this one compares the reference.
 */
const call = vi.hoisted(() => ({ current: [] as unknown[] }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (...args: unknown[]) => {
    call.current = args;

    return { data: undefined };
  },
}));

const { withItineraryAnalysis } = await import("@mountaya/studio");
const { useStudioItinerary } = await import("./useStudioItinerary.js");

test("the id and the surface reach the published read unchanged", () => {
  renderHook(() => useStudioItinerary("itin-1", "published"));

  expect(call.current[0]).toBe("itin-1");
  expect(call.current[1]).toMatchObject({ surface: "published" });
});

test("an absent id rides through, so the published read owns the enabled gate", () => {
  // The gate lives in one place. A guard here would answer `undefined` for a hook whose
  // caller has nothing to read yet, and the surface would lose the query's own pending
  // state, which is what tells a header to hold its slot rather than jump a row.
  renderHook(() => useStudioItinerary(undefined));

  expect(call.current[0]).toBeUndefined();
  expect((call.current[1] as { surface?: unknown }).surface).toBeUndefined();
});

test("the projection is the module-level normalizer, not a closure over it", () => {
  renderHook(() => useStudioItinerary("itin-1"));

  expect((call.current[1] as { select?: unknown }).select).toBe(withItineraryAnalysis);
});

test("reports the published read's error type, the whole family", () => {
  // A timeout and a dropped connection reach a surface through this read as surely as a refusal
  // the API answered, and they carry no status: the type says so rather than promising one.
  expectTypeOf<
    ReturnType<typeof useStudioItinerary>["error"]
  >().toEqualTypeOf<MountayaError | null>();
});

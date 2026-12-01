import { renderHook } from "@testing-library/react";
// @vitest-environment happy-dom
import { expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/elements/data";

// Hoisted holders back the itinerary-read mock so each test sets the detail the hook
// folds, and whether the query that would have fetched it was refused.
const query = vi.hoisted(() => ({
  data: undefined as ItineraryWithDetails | undefined,
  isError: false,
}));

// The read is published, so the override names the package that owns it; the hook reaches
// it through the studio's own normalizing binding.
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: () => query,
}));

const { useVideoPublication } = await import("./useVideoPublication.js");

/** detail builds only the two publication fields the fold reads. */
const detail = (status: "draft" | "published"): ItineraryWithDetails =>
  ({ has_unpublished_changes: false, status }) as ItineraryWithDetails;

test("the wizard reads the draft's publication state", () => {
  query.data = detail("published");
  query.isError = false;

  expect(renderHook(() => useVideoPublication("itin-1")).result.current).toBe("published");
});

test("a detail still in flight holds the wizard at loading", () => {
  query.data = undefined;
  query.isError = false;

  expect(renderHook(() => useVideoPublication("itin-1")).result.current).toBe("loading");
});

test("a refused detail ends the wait instead of spinning forever", () => {
  // This read and the wizard's route read share one key, so a refusal here means the
  // stage will never resolve. Reported as its own state, the shell can say so; left
  // at "loading" it would show a cover that cannot finish.
  query.data = undefined;
  query.isError = true;

  expect(renderHook(() => useVideoPublication("itin-1")).result.current).toBe("error");
});

import { expect, test } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { ItinerarySelection } from "../../itinerary/stores/itinerary.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";
import { captureStudioState, diffStudioState, type StudioStateFingerprint } from "./stateDelta.js";

/**
 * itineraryOf builds an itinerary carrying the given number of segments and
 * waypoints. Only the counted fields matter here: the fingerprint deliberately
 * carries no geometry, so the contents are irrelevant to what it reports.
 */
const itineraryOf = (segments: number, waypoints: number, name = "Tour"): ItineraryWithDetails =>
  ({
    id: "itin-1",
    name,
    segments: Array.from({ length: segments }, (_, index) => ({ id: `seg-${index}` })),
    waypoints: Array.from({ length: waypoints }, (_, index) => ({ id: `wp-${index}` })),
  }) as unknown as ItineraryWithDetails;

/**
 * contextWith returns a context over a real ui store, so the fingerprint is read
 * through the same store shape the studio drives rather than a hand-shaped stub
 * that could drift from it.
 */
const contextWith = (): StudioToolContext => {
  const ui = createUiStore();

  return { capabilities: new Set(), map: null, ui } as unknown as StudioToolContext;
};

test("an unchanged workspace yields no delta at all", () => {
  // This is the property that keeps the delta free on the overwhelming majority of
  // calls: a read moves none of these fields, so it never carries one.
  const ctx = contextWith();
  ctx.ui.getState().setActiveItinerary(itineraryOf(2, 1));

  const before = captureStudioState(ctx);

  expect(diffStudioState(before, captureStudioState(ctx))).toBeUndefined();
});

test("a delta names only what moved", () => {
  const ctx = contextWith();
  ctx.ui.getState().setActiveItinerary(itineraryOf(2, 1));
  const before = captureStudioState(ctx);

  ctx.ui.getState().setActiveItinerary(itineraryOf(3, 1));
  const delta = diffStudioState(before, captureStudioState(ctx));

  // The segment count moved and nothing else did, so re-stating the itinerary id
  // or the waypoint count would be telling the model what it already knows.
  expect(delta).toEqual({ segmentCount: 3 });
});

test("the fingerprint reports an empty workspace without inventing values", () => {
  // Null rather than a placeholder: "no itinerary is open" and "an itinerary named
  // the empty string is open" are different states, and a model cannot recover the
  // difference from a sentinel.
  const state = captureStudioState(contextWith());

  expect(state).toEqual({
    activeOverlay: null,
    editingId: null,
    editingKind: null,
    itineraryId: null,
    itineraryName: null,
    segmentCount: 0,
    selectionId: null,
    selectionKind: null,
    waypointCount: 0,
  } satisfies StudioStateFingerprint);
});

test("selecting something is a change the model is told about", () => {
  const ctx = contextWith();
  ctx.ui.getState().setActiveItinerary(itineraryOf(2, 1));
  const before = captureStudioState(ctx);

  ctx.ui.getState().select({ id: "seg-1", kind: "segment" });

  expect(diffStudioState(before, captureStudioState(ctx))).toEqual({
    selectionId: "seg-1",
    selectionKind: "segment",
  });
});

test("closing the itinerary reports every field it emptied", () => {
  // The inverse direction matters as much as the forward one: a model that is told
  // a count rose but never that the itinerary closed keeps reasoning about a
  // workspace that is gone.
  const ctx = contextWith();
  ctx.ui.getState().setActiveItinerary(itineraryOf(2, 1, "Tour du Mont Blanc"));
  const before = captureStudioState(ctx);

  ctx.ui.getState().setActiveItinerary(null);

  expect(diffStudioState(before, captureStudioState(ctx))).toEqual({
    itineraryId: null,
    itineraryName: null,
    segmentCount: 0,
    waypointCount: 0,
  });
});

test("the fingerprint carries no geometry", () => {
  // The standing rule for everything that crosses to the model: coordinates are
  // large, they change constantly, and the model is not meant to reason over raw
  // ones. A field that held them would also make every diff a deep compare.
  const ctx = contextWith();
  ctx.ui.getState().setActiveItinerary(itineraryOf(3, 2));

  const serialized = JSON.stringify(captureStudioState(ctx));

  expect(serialized).not.toMatch(/coordinates|geometry|lngLat|\[\s*-?\d+\.\d+/);
});

test("a fingerprint names an armed edit and a selection by their own kinds, which narrow at the reader", () => {
  expect(
    holds<Same<StudioStateFingerprint["editingKind"], "segment" | "waypoint" | "zone" | null>>(
      true,
    ),
  ).toBe(true);
  expect(
    holds<Same<StudioStateFingerprint["selectionKind"], ItinerarySelection["kind"] | null>>(true),
  ).toBe(true);
});

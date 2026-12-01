import type { Geometry } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { isSegmentDraftDirty } from "../../segments/rules/draft.js";
import { isWaypointDraftDirty } from "../../waypoints/rules/draftDirty.js";
import { isZoneWorkUnsaved, selectUnsavedWork } from "./unsavedWork.js";

const line = (coordinates: [number, number][]): Geometry => ({
  geometries: [{ coordinates, type: "LineString" }],
  type: "GeometryCollection",
});

const seed: [number, number][] = [
  [6, 45],
  [6.01, 45.01],
];

describe("isSegmentDraftDirty", () => {
  test("no session and an untouched one hold no change", () => {
    expect(isSegmentDraftDirty(null)).toBe(false);
    expect(isSegmentDraftDirty({ draft: null, savedVias: seed, seedVias: seed })).toBe(false);
  });

  test("a handle moved holds a change, and moved back holds none", () => {
    const moved = line([
      [6, 45],
      [6.02, 45.02],
    ]);
    expect(isSegmentDraftDirty({ draft: moved, savedVias: seed, seedVias: seed })).toBe(true);
    expect(isSegmentDraftDirty({ draft: line(seed), savedVias: seed, seedVias: seed })).toBe(false);
  });

  test("a proposal, saved as nothing, holds a change from the moment it opens", () => {
    expect(isSegmentDraftDirty({ draft: null, savedVias: [], seedVias: seed })).toBe(true);
  });
});

describe("isWaypointDraftDirty", () => {
  const draft = { color: "#123456", icon: "hut", lngLat: null, name: "", poiSeed: null } as const;

  test("an untouched create, unplaced, holds no change", () => {
    expect(isWaypointDraftDirty({ draft, savedDraft: draft })).toBe(false);
  });

  test("a placement, a rename or a restyle is a change", () => {
    expect(isWaypointDraftDirty({ draft: { ...draft, lngLat: [6, 45] }, savedDraft: draft })).toBe(
      true,
    );
    expect(isWaypointDraftDirty({ draft: { ...draft, name: "Hut" }, savedDraft: draft })).toBe(
      true,
    );
    expect(isWaypointDraftDirty({ draft: { ...draft, color: "#000000" }, savedDraft: draft })).toBe(
      true,
    );
  });

  test("a proposal, saved as nothing, holds a change", () => {
    expect(isWaypointDraftDirty({ draft, savedDraft: null })).toBe(true);
  });
});

describe("selectUnsavedWork", () => {
  test("an editor opened and left untouched is no work", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "linestring", seedVias: seed, segmentId: "seg-1" });

    expect(selectUnsavedWork(store.getState())).toBe(false);
  });

  test("a change is work until it is undone back to the start", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "linestring", seedVias: seed, segmentId: "seg-1" });
    store.getState().pushSegmentDraft(
      line([
        [6, 45],
        [6.03, 45.03],
      ]),
    );
    expect(selectUnsavedWork(store.getState())).toBe(true);

    store.getState().undoSegmentDraft();
    expect(selectUnsavedWork(store.getState())).toBe(false);
  });

  test("a save that leaves the edit open moves what is saved", () => {
    const store = createUiStore();
    const sent = line([
      [6, 45],
      [6.03, 45.03],
    ]);
    store.getState().beginSegmentEdit({ mode: "linestring", seedVias: seed, segmentId: "seg-1" });
    store.getState().pushSegmentDraft(sent);
    store.getState().markSegmentDraftSaved(sent);
    expect(selectUnsavedWork(store.getState())).toBe(false);

    // An undo after the save takes the segment off what is saved again.
    store.getState().undoSegmentDraft();
    expect(selectUnsavedWork(store.getState())).toBe(true);
  });

  test("a form holding what the reader typed is work", () => {
    const store = createUiStore();
    store.getState().setFormUnsaved("itinerary", true);
    expect(selectUnsavedWork(store.getState())).toBe(true);

    store.getState().setFormUnsaved("itinerary", false);
    store.getState().setFormUnsaved("waypointDetails", true);
    expect(selectUnsavedWork(store.getState())).toBe(true);
  });

  test("a zone form's unsaved fields are zone work", () => {
    const store = createUiStore();
    expect(isZoneWorkUnsaved(store.getState())).toBe(false);

    store.getState().setZoneFormUnsaved(true);
    expect(isZoneWorkUnsaved(store.getState())).toBe(true);
    expect(selectUnsavedWork(store.getState())).toBe(true);
  });
});

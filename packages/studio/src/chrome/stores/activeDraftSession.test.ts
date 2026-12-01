import { describe, expect, it } from "vite-plus/test";

import { type ItineraryDraft, itineraryDraftSchema } from "../../itinerary/rules/import.js";
import { createUiStore } from "./uiStore.js";

/**
 * The neutral draft mutators write the draft that answers for the editor: the one whose surface
 * shows. The store can hold a draft in each session, as the cases below build it, and a
 * write must never reach the one the reader is not looking at.
 */

/** A draft of one segment, under the activity given, so a case can tell two drafts apart. */
const draftOf = (activityId: string): ItineraryDraft =>
  itineraryDraftSchema.parse({
    activityId,
    segments: [
      {
        color: "#3366ff",
        id: "seg-0",
        linestring: {
          geojson: {
            coordinates: [
              [6.1, 45.1],
              [6.2, 45.2],
            ],
            type: "LineString",
          },
          mode: "linestring",
        },
        mode: "linestring",
        name: "Climb",
        recommendationReason: null,
      },
    ],
    waypoints: [],
  });

/** A store that holds an import's draft and a suggestion's draft, with no surface showing. */
const storeWithBothDrafts = () => {
  const store = createUiStore();
  store.getState().openImport("gpx");
  store.getState().setImportDraft(draftOf("activity-import"));
  store.getState().openSuggest();
  store.getState().setSuggestDraft(draftOf("activity-suggest"));

  return store;
};

describe("a write to the active draft", () => {
  it("replaces the draft of the surface that shows, and leaves the kept one as it was", () => {
    const store = storeWithBothDrafts();
    const kept = store.getState().importSession?.draft;
    store.getState().setOpenContent("suggest");

    store.getState().setActiveDraft(draftOf("activity-edited"));

    expect(store.getState().suggestSession?.draft?.activityId).toBe("activity-edited");
    expect(store.getState().importSession?.draft).toBe(kept);
  });

  it("sets a segment's speed on the draft of the surface that shows", () => {
    const store = storeWithBothDrafts();
    store.getState().setOpenContent("suggest");

    store.getState().setActiveDraftSegmentSpeed("seg-0", 7);

    expect(store.getState().suggestSession?.draft?.segments[0]?.speed).toBe(7);
    expect(store.getState().importSession?.draft?.segments[0]?.speed).toBeNull();
  });

  it("removes a segment from the draft of the surface that shows", () => {
    const store = storeWithBothDrafts();
    store.getState().setOpenContent("suggest");

    store.getState().removeActiveDraftSegment("seg-0");

    expect(store.getState().suggestSession?.draft?.segments).toEqual([]);
    expect(store.getState().importSession?.draft?.segments).toHaveLength(1);
  });

  it("reaches the import's draft while the import surface shows", () => {
    const store = storeWithBothDrafts();
    store.getState().setOpenContent("import");

    store.getState().setActiveDraft(draftOf("activity-edited"));
    store.getState().setActiveDraftSegmentSpeed("seg-0", 5);

    expect(store.getState().importSession?.draft?.activityId).toBe("activity-edited");
    expect(store.getState().importSession?.draft?.segments[0]?.speed).toBe(5);
    expect(store.getState().suggestSession?.draft?.activityId).toBe("activity-suggest");
  });

  it("writes nothing while neither surface shows", () => {
    const store = storeWithBothDrafts();
    const before = store.getState();

    store.getState().setActiveDraft(draftOf("activity-edited"));
    store.getState().setActiveDraftSegmentSpeed("seg-0", 7);
    store.getState().removeActiveDraftSegment("seg-0");

    expect(store.getState().importSession).toBe(before.importSession);
    expect(store.getState().suggestSession).toBe(before.suggestSession);
  });

  it("removes a segment from the import's draft while the import surface shows", () => {
    const store = storeWithBothDrafts();
    store.getState().setOpenContent("import");

    store.getState().removeActiveDraftSegment("seg-0");

    expect(store.getState().importSession?.draft?.segments).toEqual([]);
    expect(store.getState().suggestSession?.draft?.segments).toHaveLength(1);
  });

  it.each(["import", "suggest"] as const)(
    "an id no segment of the %s draft carries changes no segment",
    (surface) => {
      const store = storeWithBothDrafts();
      store.getState().setOpenContent(surface);
      const session = (): ItineraryDraft | null | undefined =>
        surface === "import"
          ? store.getState().importSession?.draft
          : store.getState().suggestSession?.draft;
      const before = session()?.segments;

      store.getState().setActiveDraftSegmentSpeed("seg-9", 7);
      store.getState().removeActiveDraftSegment("seg-9");

      expect(session()?.segments).toEqual(before);
      expect(session()?.segments[0]?.speed).toBeNull();
    },
  );

  it.each(["import", "suggest"] as const)(
    "writes nothing while the %s surface shows a session that staged no draft",
    (surface) => {
      const store = createUiStore();
      store.getState().openImport("gpx");
      store.getState().openSuggest();
      store.getState().setOpenContent(surface);
      const before = store.getState();

      store.getState().setActiveDraft(draftOf("activity-edited"));
      store.getState().setActiveDraftSegmentSpeed("seg-0", 7);
      store.getState().removeActiveDraftSegment("seg-0");

      expect(store.getState().importSession).toBe(before.importSession);
      expect(store.getState().suggestSession).toBe(before.suggestSession);
      expect(store.getState().importSession?.draft ?? null).toBeNull();
      expect(store.getState().suggestSession?.draft ?? null).toBeNull();
    },
  );

  it("a null clears the draft of the surface that shows, and the next write then lands nowhere", () => {
    const store = storeWithBothDrafts();
    store.getState().setOpenContent("suggest");

    store.getState().setActiveDraft(null);

    expect(store.getState().suggestSession?.draft ?? null).toBeNull();
    expect(store.getState().importSession?.draft?.activityId).toBe("activity-import");

    // The session that shows holds no draft any more, so it answers for nothing.
    store.getState().setActiveDraft(draftOf("activity-edited"));

    expect(store.getState().suggestSession?.draft ?? null).toBeNull();
  });

  it("writes nothing while the surface that shows is neither draft's: a zone over both", () => {
    const store = storeWithBothDrafts();
    store.getState().setOpenContent("zone");
    const before = store.getState();

    store.getState().removeActiveDraftSegment("seg-0");
    store.getState().setActiveDraftSegmentSpeed("seg-0", 7);

    expect(store.getState().importSession).toBe(before.importSession);
    expect(store.getState().suggestSession).toBe(before.suggestSession);
  });
});

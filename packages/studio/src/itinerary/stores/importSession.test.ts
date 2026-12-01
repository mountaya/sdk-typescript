import { describe, expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import { type ItineraryDraft, itineraryDraftSchema } from "../rules/import.js";
import {
  createImportSessionSlice,
  type ImportSessionSliceActions,
  type ImportSessionSliceState,
  importSessionInitialState,
} from "./importSession.js";

/**
 * The import session slice composed alone: what an open seeds, what each setter writes, and
 * that nothing is written while no session is open. `sessionIdentity.test.ts` holds the
 * identities a session and its working copy are told apart by.
 */

const importStore = () =>
  createStore<ImportSessionSliceActions & ImportSessionSliceState>()((...args) => ({
    ...importSessionInitialState,
    ...createImportSessionSlice(...args),
  }));

/** twoSegmentDraft is a staged draft of two freehand segments, `seg-0` and `seg-1`. */
const twoSegmentDraft = (): ItineraryDraft =>
  itineraryDraftSchema.parse({
    activityId: "activity-1",
    segments: ["seg-0", "seg-1"].map((id) => ({
      color: "#3366ff",
      id,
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
      name: id,
      recommendationReason: null,
    })),
    waypoints: [],
  });

describe("openImport", () => {
  test("seeds a session on the provider: automatic granularity, private, no owner, nothing staged", () => {
    const store = importStore();

    store.getState().openImport("gpx");

    expect(store.getState().importSession).toEqual({
      activityId: null,
      collectionIds: [],
      draft: null,
      draftGranularity: null,
      draftId: null,
      file: null,
      granularity: "auto",
      isPrivate: true,
      name: "",
      organizationId: null,
      preview: null,
      provider: "gpx",
      sessionId: expect.any(Number),
      status: { kind: "idle" },
    });
  });

  test("over an open session, starts again from the seed and keeps nothing the reader entered", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().setImportName("Tour du Mont Blanc");
    store.getState().setImportPrivate(false);
    store.getState().setImportFile(new File(["<gpx/>"], "tour.gpx"));
    store.getState().stageImportDraft(twoSegmentDraft());
    const first = store.getState().importSession;

    store.getState().openImport("kml");

    const second = store.getState().importSession;
    expect(second?.provider).toBe("kml");
    expect(second?.name).toBe("");
    expect(second?.isPrivate).toBe(true);
    expect(second?.file).toBeNull();
    expect(second?.draft).toBeNull();
    expect(second?.draftId).toBeNull();
    expect(second?.sessionId).not.toBe(first?.sessionId);
  });
});

describe("closeImport", () => {
  test("drops the whole session, the picked file and the staged draft with it", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().setImportFile(new File(["<gpx/>"], "tour.gpx"));
    store.getState().stageImportDraft(twoSegmentDraft());

    store.getState().closeImport();

    expect(store.getState().importSession).toBeNull();
  });

  test("with no session open, leaves none", () => {
    const store = importStore();

    store.getState().closeImport();

    expect(store.getState().importSession).toBeNull();
  });
});

describe("a setter of the open session", () => {
  test("writes its own member and keeps every other one", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    const opened = store.getState().importSession;
    const file = new File(["<gpx/>"], "tour.gpx");

    store.getState().setImportActivity("activity-9");
    store.getState().setImportCollections(["col-1", "col-2"]);
    store.getState().setImportFile(file);
    store.getState().setImportGranularity("single");
    store.getState().setImportName("Tour du Mont Blanc");
    store.getState().setImportOrganization("org-1");
    store.getState().setImportPrivate(false);
    store.getState().setImportProvider("kml");
    store.getState().setImportStatus({ kind: "previewing" });

    expect(store.getState().importSession).toEqual({
      ...opened,
      activityId: "activity-9",
      collectionIds: ["col-1", "col-2"],
      file,
      granularity: "single",
      isPrivate: false,
      name: "Tour du Mont Blanc",
      organizationId: "org-1",
      provider: "kml",
      status: { kind: "previewing" },
    });
    expect(store.getState().importSession?.file).toBe(file);
  });

  test("a status that carries an error keeps its message and its reason", () => {
    const store = importStore();
    store.getState().openImport("gpx");

    store.getState().setImportStatus({ kind: "error", message: "Too large.", reason: "timeout" });

    expect(store.getState().importSession?.status).toEqual({
      kind: "error",
      message: "Too large.",
      reason: "timeout",
    });
  });

  test("a null clears the file, the activity, the owner and the preview", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().setImportFile(new File(["<gpx/>"], "tour.gpx"));
    store.getState().setImportActivity("activity-9");
    store.getState().setImportOrganization("org-1");

    store.getState().setImportFile(null);
    store.getState().setImportActivity(null);
    store.getState().setImportOrganization(null);
    store.getState().setImportPreview(null);

    expect(store.getState().importSession).toMatchObject({
      activityId: null,
      file: null,
      organizationId: null,
      preview: null,
    });
  });
});

describe("with no session open", () => {
  test("every setter writes nothing, and no session appears", () => {
    const store = importStore();
    const actions = store.getState();

    actions.removeImportDraftSegment("seg-0");
    actions.setImportActivity("activity-9");
    actions.setImportCollections(["col-1"]);
    actions.setImportDraft(twoSegmentDraft());
    actions.setImportDraftSegmentSpeed("seg-0", 5);
    actions.setImportFile(new File(["<gpx/>"], "tour.gpx"));
    actions.setImportGranularity("single");
    actions.setImportName("Tour du Mont Blanc");
    actions.setImportOrganization("org-1");
    actions.setImportPreview(null);
    actions.setImportPrivate(false);
    actions.setImportProvider("kml");
    actions.setImportStatus({ kind: "previewing" });
    actions.stageImportDraft(twoSegmentDraft());

    expect(store.getState().importSession).toBeNull();
  });
});

describe("the staged draft's segments", () => {
  test("removeImportDraftSegment drops the segment it names and keeps the others in order", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().stageImportDraft(twoSegmentDraft());

    store.getState().removeImportDraftSegment("seg-0");

    expect(store.getState().importSession?.draft?.segments.map((segment) => segment.id)).toEqual([
      "seg-1",
    ]);
  });

  test("setImportDraftSegmentSpeed sets the speed of the segment it names, and a null clears it", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().stageImportDraft(twoSegmentDraft());

    store.getState().setImportDraftSegmentSpeed("seg-1", 4.5);

    expect(store.getState().importSession?.draft?.segments.map((segment) => segment.speed)).toEqual(
      [null, 4.5],
    );

    store.getState().setImportDraftSegmentSpeed("seg-1", null);

    expect(store.getState().importSession?.draft?.segments[1]?.speed).toBeNull();
  });

  test("an id no segment carries removes nothing and sets no speed", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().stageImportDraft(twoSegmentDraft());
    const before = store.getState().importSession?.draft?.segments;

    store.getState().removeImportDraftSegment("seg-9");
    store.getState().setImportDraftSegmentSpeed("seg-9", 4.5);

    expect(store.getState().importSession?.draft?.segments).toEqual(before);
  });

  test("with no draft staged, neither writes the session", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    const before = store.getState().importSession;

    store.getState().removeImportDraftSegment("seg-0");
    store.getState().setImportDraftSegmentSpeed("seg-0", 4.5);

    expect(store.getState().importSession).toBe(before);
  });

  test("an edit of a segment keeps the working copy's identity, the waypoints and the activity", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().stageImportDraft(twoSegmentDraft());
    const staged = store.getState().importSession;

    store.getState().setImportDraftSegmentSpeed("seg-0", 3);
    store.getState().removeImportDraftSegment("seg-1");

    const edited = store.getState().importSession;
    expect(edited?.draftId).toBe(staged?.draftId);
    expect(edited?.draft?.activityId).toBe("activity-1");
    expect(edited?.draft?.waypoints).toBe(staged?.draft?.waypoints);
  });

  test("setImportDraft with a null clears the draft and the identity of its working copy", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().stageImportDraft(twoSegmentDraft());

    store.getState().setImportDraft(null);

    expect(store.getState().importSession?.draft).toBeNull();
    expect(store.getState().importSession?.draftId).toBeNull();
  });
});

test("the import session slice composed alone tells no listener of a setter while its shell is closed", () => {
  const ui = importStore();
  let told = 0;
  const release = ui.subscribe(() => {
    told += 1;
  });

  ui.getState().setImportName("Imported loop");
  ui.getState().setImportStatus({ kind: "idle" });
  ui.getState().setImportDraft(null);
  release();

  expect(told).toBe(0);
});

describe("the granularity a staged draft was previewed under", () => {
  test("stageImportDraft records it, an edit keeps it and a cleared draft clears it", () => {
    const store = importStore();
    store.getState().openImport("gpx");

    store.getState().stageImportDraft(twoSegmentDraft(), "single");
    expect(store.getState().importSession?.draftGranularity).toBe("single");

    const draft = store.getState().importSession?.draft ?? twoSegmentDraft();
    store.getState().setImportDraft({ ...draft, segments: draft.segments.slice(1) });
    expect(store.getState().importSession?.draftGranularity).toBe("single");

    store.getState().setImportDraft(null);
    expect(store.getState().importSession?.draftGranularity).toBeNull();
  });

  test("a draft staged without one answers for none", () => {
    const store = importStore();
    store.getState().openImport("gpx");
    store.getState().stageImportDraft(twoSegmentDraft(), "auto");

    store.getState().stageImportDraft(twoSegmentDraft());

    expect(store.getState().importSession?.draftGranularity).toBeNull();
  });
});

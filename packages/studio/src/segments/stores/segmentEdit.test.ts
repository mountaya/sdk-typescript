import type { Geometry } from "geojson";
import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import type { RestSchema } from "@mountaya/client";
import { SEGMENT_EDIT_MODES, type SegmentEditMode } from "@mountaya/elements/data";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import type { ItinerarySliceState } from "../../itinerary/stores/itinerary.js";
import {
  createSegmentEditSlice,
  type SegmentEditSliceActions,
  type SegmentEditSliceState,
  segmentEditInitialState,
  segmentEditModeSchema,
  segmentEditSessionMark,
  synthesizeDraftSegment,
} from "./segmentEdit.js";

test("builds the segment mode schema from the elements' tuple, which is the wire SegmentMode", () => {
  // One vocabulary: the schema an agent's mode is parsed by takes exactly the published tuple,
  // and the tuple's type is the contract's, both ways.
  expect(segmentEditModeSchema.options).toEqual([...SEGMENT_EDIT_MODES]);
  holds<Same<SegmentEditMode, RestSchema.SegmentMode>>(true);
});

/**
 * The segment edit history, one gesture at a time.
 *
 * An engine reports a drag as a run of `live` frames closed by one `settled` draft, and the
 * store is where that becomes an undo step. The frames move the draft through
 * `setSegmentEditLiveDraft`, which records nothing and bumps nothing; the settled draft reaches
 * `pushSegmentDraft`, which records the shape the gesture STARTED from. A history that recorded
 * every frame would make a sixty-frame drag sixty undo steps, each holding a copy of the stack
 * before it, and would bump the elevation model's tick once per frame on top of the throttled
 * live-segment writes that exist to pace it.
 *
 * The slice is composed here on its own, beside the two itinerary fields it reads, so a rule
 * about the history cannot pass because some other slice happened to write the same field.
 */

type Store = SegmentEditSliceActions &
  SegmentEditSliceState &
  Pick<ItinerarySliceState, "activeItinerary" | "selection">;

const store = () =>
  createStore<Store>()((...args) => ({
    ...segmentEditInitialState,
    activeItinerary: null,
    selection: null,
    ...createSegmentEditSlice(...args),
  }));

/** lineAt is a two-vertex line starting at the given longitude, one distinct shape per value. */
const lineAt = (longitude: number): Geometry => ({
  coordinates: [
    [longitude, 45],
    [longitude + 0.1, 45.1],
  ],
  type: "LineString",
});

/** routedAs is the live segment a route resolved to, told apart by its distance. */
const routedAs = (distance: number) => ({
  ...synthesizeDraftSegment({
    draftColor: null,
    draftName: null,
    itineraryId: "itin-1",
    mode: "linestring",
    segmentId: "seg-a",
  }),
  distance,
});

/** open begins a linestring edit on a fresh store and returns it. */
const open = () => {
  const ui = store();
  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  return ui;
};

test("a gesture's live frames record nothing, and its settled draft records one step holding the shape it started from", () => {
  const ui = open();
  const state = () => ui.getState();

  state().pushSegmentDraft(lineAt(1));
  const startedFrom = routedAs(100);
  state().setSegmentEditLiveSegment(startedFrom);

  // Sixty frames of one drag, and the throttled live segment the panel plots beside them.
  for (let frame = 1; frame <= 60; frame += 1) {
    state().setSegmentEditLiveDraft(lineAt(1 + frame / 100));
    if (frame % 4 === 0) {
      state().setSegmentEditLiveSegment(routedAs(100 + frame));
    }
  }

  // The frames moved the draft and recorded no step.
  expect(state().segmentEditSession?.draft).toEqual(lineAt(1.6));
  expect(state().segmentEditSession?.past).toHaveLength(1);

  state().pushSegmentDraft(lineAt(1.6));

  // One step for the whole drag, and it is the shape the drag started from, paired with the
  // live segment that shape had then rather than the last frame's.
  const past = state().segmentEditSession?.past ?? [];
  expect(past).toHaveLength(2);
  expect(past[1]?.draft).toEqual(lineAt(1));
  expect(past[1]?.liveSegment).toBe(startedFrom);
  expect(state().segmentEditSession?.gestureStart).toBeNull();

  // So one undo steps over the whole drag, elevation included.
  state().undoSegmentDraft();
  expect(state().segmentEditSession?.draft).toEqual(lineAt(1));
  expect(state().segmentEditSession?.liveSegment).toBe(startedFrom);
});

test("setSegmentEditLiveDraft never touches past, future or editDirtyTick", () => {
  const ui = open();
  const state = () => ui.getState();

  state().pushSegmentDraft(lineAt(1));
  state().pushSegmentDraft(lineAt(2));
  state().undoSegmentDraft();

  const before = state().segmentEditSession;
  const tick = state().editDirtyTick;

  state().setSegmentEditLiveDraft(lineAt(3));
  state().setSegmentEditLiveDraft(lineAt(4));

  const after = state().segmentEditSession;
  // The same arrays, not equal copies: a live frame allocates no history at all.
  expect(after?.past).toBe(before?.past);
  expect(after?.future).toBe(before?.future);
  expect(state().editDirtyTick).toBe(tick);
  expect(after?.draft).toEqual(lineAt(4));
  // The first frame is the one that knows where the gesture started.
  expect(after?.gestureStart).toEqual({ draft: lineAt(1), liveSegment: before?.liveSegment });
});

test("a hundred and one settled gestures leave the hundred most recent on the history", () => {
  const ui = open();
  const state = () => ui.getState();

  for (let gesture = 0; gesture < 101; gesture += 1) {
    state().pushSegmentDraft(lineAt(gesture));
  }

  // The oldest step, the empty seed the edit opened on, is the one that goes.
  const past = state().segmentEditSession?.past ?? [];
  expect(past).toHaveLength(100);
  expect(past[0]?.draft).toEqual(lineAt(0));
  expect(past.at(-1)?.draft).toEqual(lineAt(99));
  expect(state().segmentEditSession?.draft).toEqual(lineAt(100));
});

test("an undo or a redo in the middle of a gesture drops the gesture's start", () => {
  const ui = open();
  const state = () => ui.getState();

  state().pushSegmentDraft(lineAt(1));
  state().pushSegmentDraft(lineAt(2));

  // A frame opens a gesture, and an undo moves the history under it: the shape it started from
  // is no longer the shape before the draft, so the next settled draft records the restored one.
  state().setSegmentEditLiveDraft(lineAt(3));
  state().undoSegmentDraft();
  expect(state().segmentEditSession?.gestureStart).toBeNull();

  state().setSegmentEditLiveDraft(lineAt(4));
  state().redoSegmentDraft();
  expect(state().segmentEditSession?.gestureStart).toBeNull();
});

test("a recolor in the middle of a gesture reaches the step the gesture records", () => {
  const ui = open();
  const state = () => ui.getState();

  state().pushSegmentDraft(lineAt(1));
  state().setSegmentEditLiveSegment(routedAs(100));

  // A frame opens the gesture, keeping the live segment it started from, and the recolor lands
  // before the pointer lets go.
  state().setSegmentEditLiveDraft(lineAt(1.5));
  state().recolorSegmentEditLive("#12ab34");
  state().pushSegmentDraft(lineAt(1.5));

  // The step is the shape the gesture started from, in the new hue, so an undo restores the
  // geometry without bringing back the hue the user replaced.
  const step = state().segmentEditSession?.past.at(-1);
  expect(step?.draft).toEqual(lineAt(1));
  expect(step?.liveSegment?.color).toBe("#12ab34");

  state().undoSegmentDraft();
  expect(state().segmentEditSession?.liveSegment?.color).toBe("#12ab34");
});

test("a session opens with no gesture in progress, and the live setter is a no-op with none open", () => {
  const ui = store();

  ui.getState().setSegmentEditLiveDraft(lineAt(1));
  expect(ui.getState().segmentEditSession).toBeNull();

  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  expect(ui.getState().segmentEditSession?.gestureStart).toBeNull();
});

test("removing the segment under edit closes its session and the handle prompt with it", () => {
  const api = store();
  api.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  api.getState().setSegmentViaPrompt({ index: 1, lngLat: [6.1, 45.1], point: [120, 80] });

  api.getState().removeSegment("seg-a");

  // The prompt names an index into a draft that is gone with the session.
  expect(api.getState().segmentEditSession).toBeNull();
  expect(api.getState().segmentViaPrompt).toBeNull();
});

test("removing another segment leaves the session and its handle prompt open", () => {
  const api = store();
  api.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  api.getState().setSegmentViaPrompt({ index: 1, lngLat: [6.1, 45.1], point: [120, 80] });

  api.getState().removeSegment("seg-b");

  expect(api.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(api.getState().segmentViaPrompt).not.toBeNull();
});

/** markOf reads the mark of the session open in a store, or null with none open. */
const markOf = (ui: ReturnType<typeof store>): object | null => {
  const session = ui.getState().segmentEditSession;

  return session === null ? null : segmentEditSessionMark(session);
};

test("a session keeps one mark through every write of its draft, its colour and its history", () => {
  const ui = open();
  const mark = markOf(ui);

  ui.getState().setSegmentEditLiveDraft(lineAt(1));
  ui.getState().pushSegmentDraft(lineAt(2));
  ui.getState().setSegmentEditLiveSegment(routedAs(1200));
  ui.getState().recolorSegmentEditLive("#1971c2");
  ui.getState().setSegmentEditDraft(lineAt(3));
  ui.getState().acknowledgeRouteHazards(["tollway:1"]);
  ui.getState().undoSegmentDraft();
  ui.getState().redoSegmentDraft();

  expect(mark).not.toBeNull();
  expect(markOf(ui)).toBe(mark);
});

test("a begin the open session absorbs keeps its mark", () => {
  const ui = store();
  const seedVias: [number, number][] = [
    [6, 45],
    [6.1, 45.1],
  ];
  ui.getState().beginSegmentEdit({ mode: "directions", seedVias, segmentId: "seg-a" });
  const mark = markOf(ui);

  // The same segment, mode and seed: the store takes it as the session already open.
  ui.getState().beginSegmentEdit({
    mode: "directions",
    seedVias: [...seedVias],
    segmentId: "seg-a",
  });

  expect(markOf(ui)).toBe(mark);
});

test("a session begun since carries another mark, on the same segment and from the same seed array", () => {
  const ui = store();
  const seedVias: [number, number][] = [
    [6, 45],
    [6.1, 45.1],
  ];
  ui.getState().beginSegmentEdit({ mode: "directions", seedVias, segmentId: "seg-a" });
  const first = markOf(ui);

  ui.getState().cancelSegmentEdit();
  ui.getState().beginSegmentEdit({ mode: "directions", seedVias, segmentId: "seg-a" });
  const second = markOf(ui);

  // A proposal over the open session replaces it in one write, with another seed.
  ui.getState().beginSegmentEdit({ mode: "directions", seedVias: [[6, 45]], segmentId: "seg-a" });
  const third = markOf(ui);

  expect(new Set([first, second, third]).size).toBe(3);
  expect(ui.getState().segmentEditSession?.seedVias).toEqual([[6, 45]]);
});

/** A store with the fixture itinerary open: `itin-1`, with the segments seg-a and seg-b. */
const openOnItinerary = () => {
  const ui = store();
  ui.setState({ activeItinerary: makeItinerary() });

  return ui;
};

test("a begin on a segment the chain lacks projects a live segment in the draft's name, colour, mode and itinerary", () => {
  const ui = openOnItinerary();

  ui.getState().beginSegmentEdit({
    draftColor: "#1971c2",
    draftName: "Ridge",
    mode: "directions",
    segmentId: "seg-new",
  });

  expect(ui.getState().segmentEditSession?.liveSegment).toEqual(
    synthesizeDraftSegment({
      draftColor: "#1971c2",
      draftName: "Ridge",
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-new",
    }),
  );
});

test("a begin on a segment the chain holds projects no live segment: the row reads the saved one", () => {
  const ui = openOnItinerary();

  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

  expect(ui.getState().segmentEditSession?.segmentId).toBe("seg-b");
  expect(ui.getState().segmentEditSession?.liveSegment).toBeNull();
});

test("a begin with no itinerary open projects a live segment that names no itinerary", () => {
  const ui = store();

  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  expect(ui.getState().segmentEditSession?.liveSegment).toMatchObject({
    color: null,
    id: "seg-a",
    itinerary_id: "",
    name: "",
  });
});

test("a begin opens a session that accepted nothing and recorded nothing, from the seed it was given", () => {
  const ui = store();

  ui.getState().beginSegmentEdit({
    activitySlug: "hiking-and-trail",
    insertAnchor: { afterSegmentId: "seg-a" },
    mode: "directions",
    pinnedEnd: [6.2, 45.2],
    pinnedStart: [6, 45],
    seedVias: [[6.1, 45.1]],
    segmentId: "seg-new",
  });

  expect(ui.getState().segmentEditSession).toMatchObject({
    acknowledgedRouteHazards: [],
    activitySlug: "hiking-and-trail",
    draft: null,
    future: [],
    gestureStart: null,
    insertAnchor: { afterSegmentId: "seg-a" },
    mode: "directions",
    past: [],
    pinnedEnd: [6.2, 45.2],
    pinnedStart: [6, 45],
    seedVias: [[6.1, 45.1]],
    segmentId: "seg-new",
  });
});

test("a begin clears the selection and a handle prompt the last session left open, and bumps the tick", () => {
  const ui = store();
  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ui.getState().setSegmentViaPrompt({ index: 1, lngLat: [6.1, 45.1], point: [120, 80] });
  ui.setState({ selection: { id: "wp-a", kind: "waypoint" } });
  const tick = ui.getState().editDirtyTick;

  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });

  expect(ui.getState().selection).toBeNull();
  expect(ui.getState().segmentViaPrompt).toBeNull();
  expect(ui.getState().editDirtyTick).toBe(tick + 1);
});

/** What a begin on a segment states, as the action takes it. */
type SegmentBegin = Parameters<Store["beginSegmentEdit"]>[0];

/**
 * armedBegin is a begin on seg-a with both ends pinned and one seeded via, in arrays of its own.
 */
const armedBegin = (): SegmentBegin => ({
  mode: "directions",
  pinnedEnd: [6.2, 45.2],
  pinnedStart: [6, 45],
  seedVias: [[6.1, 45.1]],
  segmentId: "seg-a",
});

test("a begin the open session absorbs keeps the session object, its prompt, the selection and the tick", () => {
  const ui = store();
  ui.getState().beginSegmentEdit(armedBegin());
  ui.getState().pushSegmentDraft(lineAt(1));
  ui.getState().setSegmentViaPrompt({ index: 0, lngLat: [6.1, 45.1], point: [120, 80] });
  ui.setState({ selection: { id: "seg-a", kind: "segment" } });
  const before = ui.getState();

  // Equal by value, in arrays of its own: a row clicked again dispatches the begin it was armed by.
  ui.getState().beginSegmentEdit(armedBegin());

  expect(ui.getState().segmentEditSession).toBe(before.segmentEditSession);
  expect(ui.getState().segmentViaPrompt).toBe(before.segmentViaPrompt);
  expect(ui.getState().selection).toBe(before.selection);
  expect(ui.getState().editDirtyTick).toBe(before.editDirtyTick);
});

test.each<[what: string, change: Partial<SegmentBegin>]>([
  ["another mode", { mode: "linestring" }],
  ["another seed", { seedVias: [[6.15, 45.15]] }],
  ["a seed of another length", { seedVias: [] }],
  ["another pinned start", { pinnedStart: [6.01, 45] }],
  ["no pinned end", { pinnedEnd: undefined }],
])("a begin on the armed segment with %s opens a session of its own", (_what, change) => {
  const ui = store();
  ui.getState().beginSegmentEdit(armedBegin());
  ui.getState().pushSegmentDraft(lineAt(1));
  const first = ui.getState().segmentEditSession;

  ui.getState().beginSegmentEdit({ ...armedBegin(), ...change });

  // The proposal supersedes the draft in flight: no draft, and a history that starts again.
  expect(ui.getState().segmentEditSession).not.toBe(first);
  expect(ui.getState().segmentEditSession?.draft).toBeNull();
  expect(ui.getState().segmentEditSession?.past).toEqual([]);
});

test("an undo and a redo move the draft and the live segment it routed to together", () => {
  const ui = open();
  const state = () => ui.getState();
  state().pushSegmentDraft(lineAt(1));
  state().setSegmentEditLiveSegment(routedAs(1000));
  state().pushSegmentDraft(lineAt(2));
  state().setSegmentEditLiveSegment(routedAs(2000));

  state().undoSegmentDraft();

  expect(state().segmentEditSession?.draft).toEqual(lineAt(1));
  expect(state().segmentEditSession?.liveSegment?.distance).toBe(1000);
  expect(state().segmentEditSession?.future).toHaveLength(1);

  state().redoSegmentDraft();

  expect(state().segmentEditSession?.draft).toEqual(lineAt(2));
  expect(state().segmentEditSession?.liveSegment?.distance).toBe(2000);
  expect(state().segmentEditSession?.future).toEqual([]);
});

test("an undo back to the start restores no draft and the live segment the session opened with", () => {
  const ui = open();
  const opened = ui.getState().segmentEditSession?.liveSegment;
  ui.getState().pushSegmentDraft(lineAt(1));
  ui.getState().setSegmentEditLiveSegment(routedAs(1000));

  ui.getState().undoSegmentDraft();

  expect(ui.getState().segmentEditSession?.draft).toBeNull();
  expect(ui.getState().segmentEditSession?.liveSegment).toBe(opened);
  expect(ui.getState().segmentEditSession?.past).toEqual([]);
});

test("an undo with nothing behind it and a redo with nothing ahead keep the session and the tick", () => {
  const ui = open();
  const before = ui.getState();

  ui.getState().undoSegmentDraft();
  ui.getState().redoSegmentDraft();

  expect(ui.getState().segmentEditSession).toBe(before.segmentEditSession);
  expect(ui.getState().editDirtyTick).toBe(before.editDirtyTick);

  ui.getState().pushSegmentDraft(lineAt(1));
  const pushed = ui.getState();

  // One step behind and none ahead: the redo is the one with nowhere to go.
  ui.getState().redoSegmentDraft();

  expect(ui.getState().segmentEditSession).toBe(pushed.segmentEditSession);
  expect(ui.getState().editDirtyTick).toBe(pushed.editDirtyTick);
});

test("a new draft after an undo drops what the undo could have redone", () => {
  const ui = open();
  ui.getState().pushSegmentDraft(lineAt(1));
  ui.getState().pushSegmentDraft(lineAt(2));
  ui.getState().undoSegmentDraft();

  ui.getState().pushSegmentDraft(lineAt(3));

  expect(ui.getState().segmentEditSession?.future).toEqual([]);
  expect(ui.getState().segmentEditSession?.draft).toEqual(lineAt(3));

  const before = ui.getState().segmentEditSession;
  ui.getState().redoSegmentDraft();

  expect(ui.getState().segmentEditSession).toBe(before);
});

test("with no session open, the history's actions and the draft's setters write nothing", () => {
  const ui = store();
  const before = ui.getState();

  ui.getState().undoSegmentDraft();
  ui.getState().redoSegmentDraft();
  ui.getState().pushSegmentDraft(lineAt(1));
  ui.getState().setSegmentEditDraft(lineAt(1));
  ui.getState().setSegmentEditLiveSegment(routedAs(1000));
  ui.getState().recolorSegmentEditLive("#1971c2");
  ui.getState().acknowledgeRouteHazards(["tollway:1"]);

  expect(ui.getState().segmentEditSession).toBeNull();
  expect(ui.getState().editDirtyTick).toBe(before.editDirtyTick);
});

test("acknowledgeRouteHazards adds the keys it does not hold, once each, after the ones it holds", () => {
  const ui = open();

  ui.getState().acknowledgeRouteHazards(["tollway:1", "restricted:4"]);
  ui.getState().acknowledgeRouteHazards(["restricted:4", "restricted:9", "restricted:9"]);

  expect(ui.getState().segmentEditSession?.acknowledgedRouteHazards).toEqual([
    "tollway:1",
    "restricted:4",
    "restricted:9",
  ]);
});

test("acknowledgeRouteHazards of keys it already holds, or of none, keeps the session object", () => {
  const ui = open();
  ui.getState().acknowledgeRouteHazards(["tollway:1"]);
  const before = ui.getState().segmentEditSession;

  ui.getState().acknowledgeRouteHazards(["tollway:1"]);
  ui.getState().acknowledgeRouteHazards([]);

  expect(ui.getState().segmentEditSession).toBe(before);
});

test("a handle prompt opens only while a session is armed, and a dismiss always applies", () => {
  const ui = store();
  const prompt = { index: 1, lngLat: [6.1, 45.1], point: [120, 80] } satisfies NonNullable<
    Store["segmentViaPrompt"]
  >;

  ui.getState().setSegmentViaPrompt(prompt);
  expect(ui.getState().segmentViaPrompt).toBeNull();

  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ui.getState().setSegmentViaPrompt(prompt);
  expect(ui.getState().segmentViaPrompt).toEqual(prompt);

  // A slot the teardown order left behind is still cleared once the session is gone.
  ui.setState({ segmentEditSession: null });
  ui.getState().setSegmentViaPrompt(null);
  expect(ui.getState().segmentViaPrompt).toBeNull();
});

test("a cancel and a commit each close the session and its prompt, and bump the tick", () => {
  for (const close of ["cancelSegmentEdit", "commitSegmentEdit"] as const) {
    const ui = open();
    ui.getState().setSegmentViaPrompt({ index: 0, lngLat: [6, 45], point: [10, 10] });
    const tick = ui.getState().editDirtyTick;

    ui.getState()[close]();

    expect(ui.getState().segmentEditSession).toBeNull();
    expect(ui.getState().segmentViaPrompt).toBeNull();
    expect(ui.getState().editDirtyTick).toBe(tick + 1);
  }
});

test("removing the segment under edit drops it from the chain and bumps the tick, and another's removal does not", () => {
  const ui = openOnItinerary();
  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const tick = ui.getState().editDirtyTick;

  ui.getState().removeSegment("seg-b");

  expect(ui.getState().activeItinerary?.segments.map((segment) => segment.id)).toEqual(["seg-a"]);
  expect(ui.getState().editDirtyTick).toBe(tick);

  ui.getState().removeSegment("seg-a");

  expect(ui.getState().activeItinerary?.segments).toEqual([]);
  expect(ui.getState().segmentEditSession).toBeNull();
  expect(ui.getState().editDirtyTick).toBe(tick + 1);
});

test("removing a segment with no itinerary open leaves the slot null", () => {
  const ui = store();

  ui.getState().removeSegment("seg-a");

  expect(ui.getState().activeItinerary).toBeNull();
});

/** savedAs is the segment a create answered, in the open itinerary's chain shape. */
const savedAs = (id: string) => {
  const [first] = makeItinerary().segments;
  if (!first) {
    throw new Error("the fixture holds a segment");
  }

  return { ...first, id, name: "Day 3" };
};

test("adopting a created segment keys the session on the saved id as an edit of a saved segment, with its draft, history and mark", () => {
  const ui = store();
  ui.setState({ activeItinerary: makeItinerary() });
  ui.getState().beginSegmentEdit({
    draftColor: "#1c7ed6",
    draftName: "Day 3",
    mode: "linestring",
    segmentId: "seg-minted",
  });
  ui.getState().pushSegmentDraft(lineAt(6));
  ui.getState().pushSegmentDraft(lineAt(7));
  ui.getState().undoSegmentDraft();
  const before = ui.getState().segmentEditSession;
  if (!before) {
    throw new Error("the session is open");
  }
  const tick = ui.getState().editDirtyTick;

  ui.getState().adoptCreatedSegment(savedAs("seg-saved"));

  const session = ui.getState().segmentEditSession;
  expect(session).toMatchObject({
    draftColor: "#1c7ed6",
    // No draft name and no anchor: the next save is an update of the saved segment.
    draftName: null,
    insertAnchor: null,
    segmentId: "seg-saved",
  });
  expect(session?.draft).toBe(before.draft);
  expect(session?.past.map((step) => step.draft)).toEqual(before.past.map((step) => step.draft));
  expect(session?.future.map((step) => step.draft)).toEqual(
    before.future.map((step) => step.draft),
  );
  // The session is the one that was open: a commit in flight still tells it by its mark.
  expect(session && segmentEditSessionMark(session)).toBe(segmentEditSessionMark(before));
  expect(ui.getState().editDirtyTick).toBe(tick + 1);
});

test("adopting a created segment makes every live segment the session holds answer to the saved id", () => {
  const ui = store();
  ui.getState().beginSegmentEdit({
    draftName: "Day 3",
    mode: "linestring",
    segmentId: "seg-minted",
  });
  // The synthetic live segment a begin from scratch projects, then one step each side of the draft.
  ui.getState().pushSegmentDraft(lineAt(6));
  ui.getState().pushSegmentDraft(lineAt(7));
  ui.getState().undoSegmentDraft();
  ui.getState().setSegmentEditLiveDraft(lineAt(8));

  ui.getState().adoptCreatedSegment(savedAs("seg-saved"));

  const session = ui.getState().segmentEditSession;
  const live = [
    session?.liveSegment,
    session?.gestureStart?.liveSegment,
    ...(session?.past ?? []).map((step) => step.liveSegment),
    ...(session?.future ?? []).map((step) => step.liveSegment),
  ].filter((segment) => segment !== null && segment !== undefined);
  expect(live.length).toBeGreaterThan(2);
  // A live segment under the minted id would match no entry of the chain and draw a second row.
  expect(live.map((segment) => segment.id)).toEqual(live.map(() => "seg-saved"));
});

test("adopting a created segment gives it to the open itinerary where the draw was shown, once", () => {
  const ui = store();
  ui.setState({ activeItinerary: makeItinerary() });
  ui.getState().beginSegmentEdit({
    draftName: "Day 3",
    mode: "linestring",
    segmentId: "seg-minted",
  });

  // A draw with no anchor is an append: it was shown at the tail.
  ui.getState().adoptCreatedSegment(savedAs("seg-saved"));
  expect(ui.getState().activeItinerary?.segments.map((segment) => segment.id)).toEqual([
    "seg-a",
    "seg-b",
    "seg-saved",
  ]);

  // A chain that already holds it, as after the refetch, is left as it is.
  const held = ui.getState().activeItinerary;
  ui.getState().adoptCreatedSegment(savedAs("seg-saved"));
  expect(ui.getState().activeItinerary).toBe(held);
});

test("adopting a segment created in a gap places it after the row its draw was anchored on", () => {
  const ui = store();
  ui.setState({ activeItinerary: makeItinerary() });
  ui.getState().beginSegmentEdit({
    draftName: "Day 3",
    insertAnchor: { afterSegmentId: "seg-a" },
    mode: "linestring",
    segmentId: "seg-minted",
  });

  ui.getState().adoptCreatedSegment(savedAs("seg-saved"));

  expect(ui.getState().activeItinerary?.segments.map((segment) => segment.id)).toEqual([
    "seg-a",
    "seg-saved",
    "seg-b",
  ]);
});

test("adopting a segment of another itinerary than the one open, or with no session open, writes no chain", () => {
  const ui = store();
  const itinerary = makeItinerary();
  ui.setState({ activeItinerary: itinerary });

  // No session: nothing stands for the segment, so nothing is adopted.
  ui.getState().adoptCreatedSegment(savedAs("seg-saved"));
  expect(ui.getState().activeItinerary).toBe(itinerary);
  expect(ui.getState().segmentEditSession).toBeNull();

  ui.getState().beginSegmentEdit({
    draftName: "Day 3",
    mode: "linestring",
    segmentId: "seg-minted",
  });
  ui.getState().adoptCreatedSegment({ ...savedAs("seg-saved"), itinerary_id: "itin-elsewhere" });
  // The session follows the id all the same, and the chain of the open itinerary is not the one
  // the segment belongs to.
  expect(ui.getState().segmentEditSession?.segmentId).toBe("seg-saved");
  expect(ui.getState().activeItinerary).toBe(itinerary);
});

test("a route that lands after a later gesture is paired with the step whose handles it answers", () => {
  // The second gesture recorded its step before the first one's route returned, so that step
  // holds the first handles with the route before them. The route, when it lands, names the
  // handles it was computed for, and an undo back to them restores the profile they route to.
  const ui = store();
  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  ui.getState().pushSegmentDraft(lineAt(6));
  ui.getState().pushSegmentDraft(lineAt(7));

  const firstRoute = routedAs(1_000);
  ui.getState().setSegmentEditLiveSegment(firstRoute, [
    [6, 45],
    [6.1, 45.1],
  ]);

  ui.getState().undoSegmentDraft();

  expect(ui.getState().segmentEditSession?.draft).toEqual(lineAt(6));
  expect(ui.getState().segmentEditSession?.liveSegment).toBe(firstRoute);
});

test("a route that names no handles touches no step of the history", () => {
  const ui = store();
  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  ui.getState().pushSegmentDraft(lineAt(6));
  const before = ui.getState().segmentEditSession?.past;

  ui.getState().setSegmentEditLiveSegment(routedAs(1_000));

  expect(ui.getState().segmentEditSession?.past).toBe(before);
});

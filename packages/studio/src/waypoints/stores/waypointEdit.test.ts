import { expect, test } from "vite-plus/test";

import { WAYPOINT_EDIT_MODES } from "@mountaya/elements/data";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { EDIT_HISTORY_LIMIT } from "../../edit/rules/history.js";
import {
  type WaypointEditBegin,
  waypointEditModeSchema,
  waypointEditSessionMark,
} from "./waypointEdit.js";

test("builds the waypoint mode schema from the elements' tuple", () => {
  expect(waypointEditModeSchema.options).toEqual([...WAYPOINT_EDIT_MODES]);
});

const begin: WaypointEditBegin = {
  initialColor: "#1971c2",
  initialIcon: "map-pin",
  initialLngLat: [6, 45],
  initialName: "Trailhead",
  intent: "update",
  mode: "point",
  waypointId: "wp-a",
};

/** markOf reads the mark of the session a store holds, which the test has just begun. */
const markOf = (store: ReturnType<typeof createUiStore>): object => {
  const session = store.getState().waypointEditSession;
  if (session === null) {
    throw new Error("no waypoint session is open");
  }

  return waypointEditSessionMark(session);
};

test("waypointEditSessionMark is one object through every change to the session's draft", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);
  const mark = markOf(store);

  // Every action that writes a draft, in turn. A commit in flight tells its session by the mark,
  // so an action that rebuilt the array would read as the session closing.
  const changes: Array<() => void> = [
    () => store.getState().setWaypointDraftName("Spring"),
    () => store.getState().setWaypointDraftColor("#e03131"),
    () => store.getState().setWaypointDraftIcon("camping"),
    () => store.getState().setWaypointDraftPosition([7, 46], null),
    () =>
      store.getState().pushWaypointDraft({
        color: "#2f9e44",
        icon: "map-pin",
        lngLat: [8, 47],
        name: "Col",
        poiSeed: null,
      }),
    () => store.getState().undoWaypointDraft(),
    () => store.getState().redoWaypointDraft(),
  ];
  for (const change of changes) {
    const before = store.getState().waypointEditSession?.draft;
    change();

    expect(store.getState().waypointEditSession?.draft).not.toBe(before);
    expect(markOf(store)).toBe(mark);
  }
});

test("waypointEditSessionMark is another object for a session begun again on the same waypoint", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);
  const first = markOf(store);

  // Replaced in one write, with no close between the two.
  store.getState().beginWaypointEdit(begin);
  const replaced = markOf(store);

  store.getState().cancelWaypointEdit();
  store.getState().beginWaypointEdit(begin);
  const reopened = markOf(store);

  expect(replaced).not.toBe(first);
  expect(reopened).not.toBe(replaced);
  expect(reopened).not.toBe(first);
});

/** The waypoint a create answered, in the open itinerary's shape. */
const savedAs = (id: string) => {
  const [first] = makeItinerary().waypoints;
  if (!first) {
    throw new Error("the fixture holds a waypoint");
  }

  return { ...first, id, mode: "point" as const, name: null };
};

test("adoptCreatedWaypoint keys a create session on the saved id as an update, with its draft, history, view and mark", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());
  store.getState().beginWaypointEdit({ ...begin, intent: "create", waypointId: "wp-minted" });
  store.getState().setWaypointDraftName("Spring");
  store.getState().setWaypointDraftPosition([7, 46], null);
  store.getState().undoWaypointDraft();
  const mark = markOf(store);
  const before = store.getState().waypointEditSession;

  store.getState().adoptCreatedWaypoint(savedAs("wp-saved"));

  // A commit in flight tells its session by the mark, so the session is the same one after.
  const after = store.getState().waypointEditSession;
  expect(after).toMatchObject({ intent: "update", waypointId: "wp-saved" });
  expect(after?.draft).toBe(before?.draft);
  expect(after?.past).toBe(before?.past);
  expect(after?.future).toBe(before?.future);
  expect(after?.poiGroupSnapshot).toBe(before?.poiGroupSnapshot);
  expect(markOf(store)).toBe(mark);
});

test("adoptCreatedWaypoint gives the saved waypoint to the open itinerary, after the ones it holds, once", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());
  store.getState().beginWaypointEdit({ ...begin, intent: "create", waypointId: "wp-minted" });

  store.getState().adoptCreatedWaypoint(savedAs("wp-saved"));
  expect(store.getState().activeItinerary?.waypoints.map((waypoint) => waypoint.id)).toEqual([
    "wp-a",
    "wp-b",
    "wp-saved",
  ]);

  // An itinerary that already holds it, as after the refetch, is left as it is.
  const held = store.getState().activeItinerary;
  store.getState().adoptCreatedWaypoint(savedAs("wp-saved"));
  expect(store.getState().activeItinerary).toBe(held);
});

test("adoptCreatedWaypoint writes nothing with no session open, and no waypoint onto another itinerary than its own", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());
  const itinerary = store.getState().activeItinerary;

  store.getState().adoptCreatedWaypoint(savedAs("wp-saved"));
  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary).toBe(itinerary);

  store.getState().beginWaypointEdit({ ...begin, intent: "create", waypointId: "wp-minted" });
  store.getState().adoptCreatedWaypoint({ ...savedAs("wp-saved"), itinerary_id: "itin-elsewhere" });
  // The session follows the id all the same.
  expect(store.getState().waypointEditSession?.waypointId).toBe("wp-saved");
  expect(store.getState().activeItinerary).toBe(itinerary);
});

test("a session keeps the waypoint's saved draft only as the measure of a change", () => {
  // A cancel restores nothing from the session: the open itinerary holds the waypoint as it is
  // saved. What the session keeps is the draft leaving would not lose, so leaving an untouched
  // session asks nothing.
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);

  const session = store.getState().waypointEditSession;
  expect(Object.keys(session ?? {}).sort()).toEqual([
    "draft",
    "enrichmentSnapshot",
    "future",
    "intent",
    "mode",
    "past",
    "poiGroupSnapshot",
    "savedDraft",
    "waypointId",
  ]);
  expect(session?.savedDraft).toEqual(session?.draft);
});

/** A store with the fixture itinerary open: waypoints wp-a at position 0 and wp-b at 1. */
const openOnItinerary = () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  return store;
};

test("a begin seeds the draft from what it is handed, with no history and no POI seed", () => {
  const store = createUiStore();

  store.getState().beginWaypointEdit(begin);

  expect(store.getState().waypointEditSession).toMatchObject({
    draft: {
      color: "#1971c2",
      icon: "map-pin",
      lngLat: [6, 45],
      name: "Trailhead",
      poiSeed: null,
    },
    future: [],
    intent: "update",
    mode: "point",
    past: [],
    waypointId: "wp-a",
  });
});

test("a begin clears the selection and snapshots the enrichments and the POI groups, each in a list of its own", () => {
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  store.getState().setPoiGroups(["water", "viewpoints"]);
  store.getState().select({ id: "seg-a", kind: "segment" });
  const { activeEnrichments, activePoiGroups } = store.getState();

  store.getState().beginWaypointEdit(begin);

  const session = store.getState().waypointEditSession;
  expect(store.getState().selection).toBeNull();
  expect(session?.enrichmentSnapshot).toEqual(activeEnrichments);
  expect(session?.enrichmentSnapshot).not.toBe(activeEnrichments);
  expect(session?.poiGroupSnapshot).toEqual(["water", "viewpoints"]);
  expect(session?.poiGroupSnapshot).not.toBe(activePoiGroups);

  // What the session changes afterwards leaves the snapshots as taken.
  store.getState().setAllPoiGroups(true);
  store.getState().setEnrichment("hillshade", false);

  expect(store.getState().waypointEditSession?.enrichmentSnapshot).toEqual(activeEnrichments);
  expect(store.getState().waypointEditSession?.poiGroupSnapshot).toEqual(["water", "viewpoints"]);
});

test.each([
  [
    "setWaypointDraftName",
    (store: ReturnType<typeof createUiStore>) => store.getState().setWaypointDraftName("Spring"),
    { name: "Spring" },
  ],
  [
    "setWaypointDraftColor",
    (store: ReturnType<typeof createUiStore>) => store.getState().setWaypointDraftColor("#e03131"),
    { color: "#e03131" },
  ],
  [
    "setWaypointDraftIcon",
    (store: ReturnType<typeof createUiStore>) => store.getState().setWaypointDraftIcon("camping"),
    { icon: "camping" },
  ],
  [
    "setWaypointDraftPosition",
    (store: ReturnType<typeof createUiStore>) =>
      store.getState().setWaypointDraftPosition([7, 46], null),
    { lngLat: [7, 46], poiSeed: null },
  ],
] as const)(
  "%s writes its member, records the draft it replaced as one step, and drops what could be redone",
  (_name, write, written) => {
    const store = createUiStore();
    store.getState().beginWaypointEdit(begin);
    store.getState().setWaypointDraftName("First");
    store.getState().undoWaypointDraft();
    const before = store.getState().waypointEditSession;
    expect(before?.future).toHaveLength(1);

    write(store);

    const after = store.getState().waypointEditSession;
    expect(after?.draft).toEqual({ ...before?.draft, ...written });
    expect(after?.past).toEqual([before?.draft]);
    expect(after?.future).toEqual([]);
  },
);

test("pushWaypointDraft replaces the whole draft as one step", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);
  const seeded = store.getState().waypointEditSession?.draft;
  const picked = {
    color: "#e03131",
    icon: "camping",
    lngLat: [7, 46],
    name: "Refuge",
    poiSeed: { category: "lodging", name: "Refuge", sourceFeatureId: "poi-1" },
  } satisfies NonNullable<typeof seeded>;

  store.getState().pushWaypointDraft(picked);

  expect(store.getState().waypointEditSession?.draft).toBe(picked);
  expect(store.getState().waypointEditSession?.past).toEqual([seeded]);
});

test("a POI pick written as a position is one step, and an undo takes the seed back with the place", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit({ ...begin, mode: "poi-pick" });
  const seed = { category: "water", name: "Source", sourceFeatureId: "poi-7" };

  store.getState().setWaypointDraftPosition([7, 46], seed);

  expect(store.getState().waypointEditSession?.draft).toMatchObject({
    lngLat: [7, 46],
    name: "Trailhead",
    poiSeed: seed,
  });
  expect(store.getState().waypointEditSession?.past).toHaveLength(1);

  store.getState().undoWaypointDraft();

  expect(store.getState().waypointEditSession?.draft).toMatchObject({
    lngLat: [6, 45],
    poiSeed: null,
  });
});

test("an undo and a redo walk the drafts in order, and each end of the history is where they stop", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);
  store.getState().setWaypointDraftName("One");
  store.getState().setWaypointDraftName("Two");
  const name = (): string | undefined => store.getState().waypointEditSession?.draft.name;

  store.getState().undoWaypointDraft();
  expect(name()).toBe("One");
  store.getState().undoWaypointDraft();
  expect(name()).toBe("Trailhead");

  // Nothing behind the seed: the session object stands.
  const atStart = store.getState().waypointEditSession;
  store.getState().undoWaypointDraft();
  expect(store.getState().waypointEditSession).toBe(atStart);

  store.getState().redoWaypointDraft();
  expect(name()).toBe("One");
  store.getState().redoWaypointDraft();
  expect(name()).toBe("Two");

  // Nothing ahead of the last draft either.
  const atEnd = store.getState().waypointEditSession;
  store.getState().redoWaypointDraft();
  expect(store.getState().waypointEditSession).toBe(atEnd);
  expect(atEnd?.past.map((draft) => draft.name)).toEqual(["Trailhead", "One"]);
});

test("with no session open, the draft's setters and its history write nothing", () => {
  const store = createUiStore();

  store.getState().setWaypointDraftName("Spring");
  store.getState().setWaypointDraftColor("#e03131");
  store.getState().setWaypointDraftIcon("camping");
  store.getState().setWaypointDraftPosition([7, 46], null);
  store.getState().undoWaypointDraft();
  store.getState().redoWaypointDraft();
  store.getState().cancelWaypointEdit();
  store.getState().commitWaypointEdit();

  expect(store.getState().waypointEditSession).toBeNull();
});

test("a cancel of an update closes the session and leaves the itinerary as it stands", () => {
  const store = openOnItinerary();
  store.getState().beginWaypointEdit(begin);
  // What reaches the open itinerary while the edit is open is saved: a collaborator's change, a
  // refetch, a recolour or a rename the reader made from the row. The draft writes none of it.
  store.getState().renameWaypoint("wp-a", "Renamed by a collaborator");
  store.getState().recolorWaypoint("wp-a", "#e03131");
  store.getState().moveWaypoint("wp-a", { coordinates: [7, 46], type: "Point" });
  store.getState().setWaypointIcon("wp-a", "camping");
  const before = store.getState().activeItinerary;

  store.getState().cancelWaypointEdit();

  // The session held a draft and no copy of the waypoint, so nothing is put back over what the
  // itinerary holds.
  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary).toBe(before);
  expect(store.getState().activeItinerary?.waypoints[0]).toMatchObject({
    color: "#e03131",
    geojson: { coordinates: [7, 46], type: "Point" },
    icon: "camping",
    name: "Renamed by a collaborator",
  });
});

test("a cancel of a create closes the session and writes nothing onto the itinerary", () => {
  const store = openOnItinerary();
  const before = store.getState().activeItinerary;
  store.getState().beginWaypointEdit({ ...begin, intent: "create", waypointId: "wp-new" });

  store.getState().cancelWaypointEdit();

  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary).toBe(before);
});

test("a commit closes the session and leaves the itinerary as the edit wrote it", () => {
  const store = openOnItinerary();
  store.getState().beginWaypointEdit(begin);
  store.getState().renameWaypoint("wp-a", "Renamed");
  const written = store.getState().activeItinerary;

  store.getState().commitWaypointEdit();

  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary).toBe(written);
});

test("removing the waypoint under edit closes its session, and removing another leaves it open", () => {
  const store = openOnItinerary();
  store.getState().beginWaypointEdit(begin);

  store.getState().removeWaypoint("wp-b");

  expect(store.getState().waypointEditSession?.waypointId).toBe("wp-a");
  expect(store.getState().activeItinerary?.waypoints.map((waypoint) => waypoint.id)).toEqual([
    "wp-a",
  ]);

  store.getState().removeWaypoint("wp-a");

  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary?.waypoints).toEqual([]);
});

test("removing a waypoint closes the gap in the positions of the ones after it", () => {
  const store = openOnItinerary();

  store.getState().removeWaypoint("wp-a");

  expect(
    store.getState().activeItinerary?.waypoints.map(({ id, position }) => [id, position]),
  ).toEqual([["wp-b", 0]]);
});

test("removing a waypoint with no itinerary open leaves the slot null and a session on another id open", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);

  store.getState().removeWaypoint("wp-z");

  expect(store.getState().activeItinerary).toBeNull();
  expect(store.getState().waypointEditSession?.waypointId).toBe("wp-a");
});

test("the waypoint session's undo history holds at most the limit every edit history is held to", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(begin);

  for (let step = 0; step < EDIT_HISTORY_LIMIT + 5; step += 1) {
    store.getState().setWaypointDraftColor(`#0000${step.toString(16).padStart(2, "0")}`);
  }

  const past = store.getState().waypointEditSession?.past ?? [];
  expect(past).toHaveLength(EDIT_HISTORY_LIMIT);
  // The oldest steps leave first: the begin's colour and the first changes are gone.
  expect(past[0]?.color).toBe("#000004");
});

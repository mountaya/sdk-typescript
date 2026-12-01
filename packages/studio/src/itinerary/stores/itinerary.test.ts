import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import {
  createItinerarySlice,
  type ItinerarySliceActions,
  type ItinerarySliceState,
  itinerarySelectionSchema,
  mapSegments,
  mapWaypoints,
  renumber,
} from "./itinerary.js";

/** A store with the fixture itinerary open: segments seg-a and seg-b, waypoints wp-a and wp-b. */
const openStore = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(makeItinerary());

  return ui;
};

/**
 * Every optimistic patch of one entity, each as a write on the entity `id` names. The second
 * member reads back what the patch wrote, off the first segment or the first waypoint. What is
 * read and what was written are `unknown`: each patch writes a member of another type, and the
 * cases compare the two by value.
 */
const patches: readonly (readonly [
  name: string,
  write: (ui: UiStoreApi, id: string) => void,
  read: (ui: UiStoreApi) => unknown,
  written: unknown,
  known: string,
])[] = [
  [
    "moveWaypoint",
    (ui, id) => ui.getState().moveWaypoint(id, { coordinates: [7, 46], type: "Point" }),
    (ui) => ui.getState().activeItinerary?.waypoints[0]?.geojson,
    { coordinates: [7, 46], type: "Point" },
    "wp-a",
  ],
  [
    "recolorSegment",
    (ui, id) => ui.getState().recolorSegment(id, "#fa5252"),
    (ui) => ui.getState().activeItinerary?.segments[0]?.color,
    "#fa5252",
    "seg-a",
  ],
  [
    "recolorWaypoint",
    (ui, id) => ui.getState().recolorWaypoint(id, "#000000"),
    (ui) => ui.getState().activeItinerary?.waypoints[0]?.color,
    "#000000",
    "wp-a",
  ],
  [
    "setWaypointDetails",
    (ui, id) => ui.getState().setWaypointDetails(id, { description: "A spring" }),
    (ui) => ui.getState().activeItinerary?.waypoints[0]?.description,
    "A spring",
    "wp-a",
  ],
  [
    "renameSegment",
    (ui, id) => ui.getState().renameSegment(id, "Ridge"),
    (ui) => ui.getState().activeItinerary?.segments[0]?.name,
    "Ridge",
    "seg-a",
  ],
  [
    "renameWaypoint",
    (ui, id) => ui.getState().renameWaypoint(id, "Hut"),
    (ui) => ui.getState().activeItinerary?.waypoints[0]?.name,
    "Hut",
    "wp-a",
  ],
  [
    "setSegmentGeometry",
    (ui, id) => ui.getState().setSegmentGeometry(id, { coordinates: [], type: "LineString" }),
    (ui) => ui.getState().activeItinerary?.segments[0]?.geojson,
    { coordinates: [], type: "LineString" },
    "seg-a",
  ],
  [
    "setSegmentSpeed",
    (ui, id) => ui.getState().setSegmentSpeed(id, 4.5, 3600),
    (ui) => ui.getState().activeItinerary?.segments[0]?.speed,
    4.5,
    "seg-a",
  ],
  [
    "setWaypointIcon",
    (ui, id) => ui.getState().setWaypointIcon(id, "camping"),
    (ui) => ui.getState().activeItinerary?.waypoints[0]?.icon,
    "camping",
    "wp-a",
  ],
];

test.each(patches)(
  "%s of an id the active itinerary does not hold keeps the itinerary and its lists by reference",
  (_name, write) => {
    const ui = openStore();
    const before = ui.getState().activeItinerary;
    let woken = 0;
    ui.subscribe((state, previous) => {
      if (state.activeItinerary !== previous.activeItinerary) {
        woken += 1;
      }
    });

    write(ui, "unknown");

    // Each patch is documented as a no-op here, and a reader that compares the slot by
    // reference (every selector of the editor does) is not woken by one.
    expect(ui.getState().activeItinerary).toBe(before);
    expect(ui.getState().activeItinerary?.segments).toBe(before?.segments);
    expect(ui.getState().activeItinerary?.waypoints).toBe(before?.waypoints);
    expect(woken).toBe(0);
  },
);

test.each(patches)(
  "%s of an entity the active itinerary holds writes it and leaves its siblings by reference",
  (_name, write, read, written, known) => {
    const ui = openStore();
    const before = ui.getState().activeItinerary;

    write(ui, known);

    expect(ui.getState().activeItinerary).not.toBe(before);
    expect(read(ui)).toEqual(written);
    // The entity beside the one patched is the object it was.
    expect(ui.getState().activeItinerary?.segments[1]).toBe(before?.segments[1]);
    expect(ui.getState().activeItinerary?.waypoints[1]).toBe(before?.waypoints[1]);
  },
);

test.each(patches)("%s with no itinerary open leaves the slot null", (_name, write) => {
  const ui = createUiStore();

  write(ui, "seg-a");

  expect(ui.getState().activeItinerary).toBeNull();
});

test("setWaypointDetails folds null amenities to an empty list, and leaves an absent key as it was", () => {
  const ui = openStore();
  ui.getState().setWaypointDetails("wp-a", { amenities: ["water"], description: "A spring" });

  // A patch that names no amenities keeps the list, and one that states null empties it.
  ui.getState().setWaypointDetails("wp-a", { description: "A cold spring" });
  expect(ui.getState().activeItinerary?.waypoints[0]?.amenities).toEqual(["water"]);
  expect(ui.getState().activeItinerary?.waypoints[0]?.description).toBe("A cold spring");

  ui.getState().setWaypointDetails("wp-a", { amenities: null });
  expect(ui.getState().activeItinerary?.waypoints[0]?.amenities).toEqual([]);
  expect(ui.getState().activeItinerary?.waypoints[0]?.description).toBe("A cold spring");
});

test("setWaypointDetails writes a null as stated for every member but the amenities", () => {
  const ui = openStore();
  ui.getState().setWaypointDetails("wp-a", { description: "A spring" });

  ui.getState().setWaypointDetails("wp-a", {
    contact: null,
    description: null,
    media: null,
    properties: null,
    timing: null,
  });

  expect(ui.getState().activeItinerary?.waypoints[0]).toMatchObject({
    amenities: [],
    contact: null,
    description: null,
    media: null,
    properties: null,
    timing: null,
  });
});

test("setSegmentSpeed writes the duration beside the speed, and a null clears both", () => {
  const ui = openStore();

  ui.getState().setSegmentSpeed("seg-a", 4.5, 3600);
  expect(ui.getState().activeItinerary?.segments[0]).toMatchObject({ duration: 3600, speed: 4.5 });

  ui.getState().setSegmentSpeed("seg-a", null, null);
  expect(ui.getState().activeItinerary?.segments[0]).toMatchObject({ duration: null, speed: null });
});

test("renameActiveItinerary renames the open itinerary and keeps its lists by reference", () => {
  const ui = openStore();
  const before = ui.getState().activeItinerary;

  ui.getState().renameActiveItinerary("Haute Route");

  expect(ui.getState().activeItinerary?.name).toBe("Haute Route");
  expect(ui.getState().activeItinerary?.segments).toBe(before?.segments);
  expect(ui.getState().activeItinerary?.waypoints).toBe(before?.waypoints);
});

test("renameActiveItinerary with no itinerary open leaves the slot null", () => {
  const ui = createUiStore();

  ui.getState().renameActiveItinerary("Haute Route");

  expect(ui.getState().activeItinerary).toBeNull();
});

test("setHoveredEntity keeps the object the slot held on a write of the same kind and id", () => {
  const ui = createUiStore();
  const first = { id: "seg-a", kind: "segment" } as const;
  ui.getState().setHoveredEntity(first);

  // The pointer sweeping one line enters it again and again, each time with a new object.
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });

  expect(ui.getState().hoveredEntity).toBe(first);
});

test("setHoveredEntity replaces the slot for another id, for another kind and on a leave", () => {
  const ui = createUiStore();
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });

  ui.getState().setHoveredEntity({ id: "seg-b", kind: "segment" });
  expect(ui.getState().hoveredEntity).toEqual({ id: "seg-b", kind: "segment" });

  ui.getState().setHoveredEntity({ id: "seg-b", kind: "waypoint" });
  expect(ui.getState().hoveredEntity).toEqual({ id: "seg-b", kind: "waypoint" });

  ui.getState().setHoveredEntity(null);
  expect(ui.getState().hoveredEntity).toBeNull();

  // A leave over an empty slot stands, and an enter after it lands.
  ui.getState().setHoveredEntity(null);
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  expect(ui.getState().hoveredEntity).toEqual({ id: "seg-a", kind: "segment" });
});

test("select replaces the selection and a null clears it, the hover left as it was", () => {
  const ui = createUiStore();
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });

  ui.getState().select({ id: "wp-a", kind: "waypoint" });
  expect(ui.getState().selection).toEqual({ id: "wp-a", kind: "waypoint" });

  ui.getState().select(null);
  expect(ui.getState().selection).toBeNull();
  expect(ui.getState().hoveredEntity).toEqual({ id: "seg-a", kind: "segment" });
});

test("itinerarySelectionSchema takes a segment or a waypoint by id, and no other kind", () => {
  expect(itinerarySelectionSchema.safeParse({ id: "seg-a", kind: "segment" }).success).toBe(true);
  expect(itinerarySelectionSchema.safeParse({ id: "wp-a", kind: "waypoint" }).success).toBe(true);
  expect(itinerarySelectionSchema.safeParse({ id: "zone-a", kind: "zone" }).success).toBe(false);
  expect(itinerarySelectionSchema.safeParse({ kind: "segment" }).success).toBe(false);
  expect(itinerarySelectionSchema.safeParse({ id: 7, kind: "segment" }).success).toBe(false);
});

test("renumber writes each item's index as its position, on copies, in the order given", () => {
  const items = [
    { id: "c", position: 7 },
    { id: "a", position: 0 },
    { id: "b", position: 7 },
  ];

  const renumbered = renumber(items);

  expect(renumbered).toEqual([
    { id: "c", position: 0 },
    { id: "a", position: 1 },
    { id: "b", position: 2 },
  ]);
  // The items handed over are left as they were.
  expect(items.map((item) => item.position)).toEqual([7, 0, 7]);
  expect(renumber([])).toEqual([]);
});

test("mapSegments and mapWaypoints answer null for no itinerary, and never run the transform", () => {
  let ran = 0;
  const count = <T>(items: T[]): T[] => {
    ran += 1;

    return items;
  };

  expect(mapSegments(null, count)).toBeNull();
  expect(mapWaypoints(null, count)).toBeNull();
  expect(ran).toBe(0);
});

test("mapSegments and mapWaypoints each replace their own list on a copy of the itinerary", () => {
  const itinerary = makeItinerary();

  const fewer = mapSegments(itinerary, (segments) => segments.slice(1));
  const none = mapWaypoints(itinerary, () => []);

  expect(fewer?.segments.map((segment) => segment.id)).toEqual(["seg-b"]);
  expect(fewer?.waypoints).toBe(itinerary.waypoints);
  expect(none?.waypoints).toEqual([]);
  expect(none?.segments).toBe(itinerary.segments);
  expect(itinerary.segments).toHaveLength(2);
});

/** itineraryStore composes the itinerary slice alone, with no store-wide wrapper around it. */
const itineraryStore = () =>
  createStore<ItinerarySliceActions & ItinerarySliceState>()((...args) => ({
    activeItinerary: null,
    hoveredEntity: null,
    selection: null,
    ...createItinerarySlice(...args),
  }));

test("setHoveredEntity of the entity already hovered tells no listener of the slice composed alone", () => {
  const ui = itineraryStore();
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  let told = 0;
  const release = ui.subscribe(() => {
    told += 1;
  });

  // The pointer sweeping one line fires enter and leave over the same feature.
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  ui.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  release();

  expect(told).toBe(0);
});

test("renameActiveItinerary with no itinerary open tells no listener of the slice composed alone", () => {
  const ui = itineraryStore();
  let told = 0;
  const release = ui.subscribe(() => {
    told += 1;
  });

  ui.getState().renameActiveItinerary("Renamed");
  release();

  expect(told).toBe(0);
});

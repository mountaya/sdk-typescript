import type { Polygon } from "geojson";
import { describe, expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import { ZONE_LEVELS, ZONE_MODES } from "@mountaya/elements/data";

import { holds } from "../../../test/typeProbes.js";
import type { ItinerarySliceState } from "../../itinerary/stores/itinerary.js";
import type { ZoneLevel, ZoneSource } from "../../rules/types.js";
import {
  createZoneEditSlice,
  DEFAULT_ZONE_LEVEL,
  type ZoneDraftSnapshot,
  type ZoneEditLevel,
  type ZoneEditSliceActions,
  type ZoneEditSliceState,
  zoneEditBeginSchema,
  zoneEditInitialState,
  zoneEditLevelSchema,
  zoneEditModeSchema,
  zonePreviewQueryKey,
} from "./zoneEdit.js";

/**
 * The zone severity vocabulary, pinned to the REST contract it restates.
 *
 * `ZoneEditLevel` is the REST contract's vocabulary, the `ZoneLevel` of `@mountaya/client`,
 * whose members are lower case (`danger`). The Data API spells the same levels in capitals
 * (`DANGER`), as `DataSchema.ZoneLevel`. One vocabulary, two wire spellings, deliberately not
 * mutually assignable: a `"danger"` sent where `"DANGER"` is expected is a bug and the
 * compiler should say so.
 *
 * What must not happen is the studio's schema and the contract drifting in MEMBERSHIP. A level
 * added to the contract and not here is silently rejected at the bus boundary, which reads to a
 * caller as their own input being malformed rather than as this package's schema being stale.
 */

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions
 * (identical, not merely one-way assignable), using the conditional-type identity trick so a
 * widened or narrowed member on either side breaks the match.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

test("the edit level's member set is exactly the REST contract's", () => {
  // The real assertion is the type relation, which stops compiling the moment the two value
  // sets diverge. The runtime arm below anchors it: a type-only test file would pass on an
  // empty run, and this one names the members so a rename is visible in the diff.
  holds<Equals<ZoneEditLevel, ZoneLevel>>(true);

  expect([...zoneEditLevelSchema.options].sort()).toEqual([
    "danger",
    "info",
    "resolved",
    "warning",
  ]);
});

test("the edit modes and levels are the ones the elements publish, in their order", () => {
  expect([...zoneEditModeSchema.options]).toEqual([...ZONE_MODES]);
  expect([...zoneEditLevelSchema.options]).toEqual([...ZONE_LEVELS]);
  expect(zoneEditModeSchema.safeParse("square").success).toBe(false);
});

test("the create default is the least-alarming level", () => {
  // A fresh zone opens at `info` rather than at whatever the enum happens to list first: a
  // create that defaulted to `danger` would paint the draft red before the user chose
  // anything, and the severity picker seeds itself from this.
  expect(DEFAULT_ZONE_LEVEL).toBe("info");
  expect(zoneEditLevelSchema.safeParse(DEFAULT_ZONE_LEVEL).success).toBe(true);
});

test("the resolved level is spelled `resolved`, not `success`", () => {
  // The wire spelling, pinned because the two words are interchangeable in prose and are not
  // interchangeable here: `success` parses as invalid and the zone keeps its old colour.
  expect(zoneEditLevelSchema.safeParse("resolved").success).toBe(true);
  expect(zoneEditLevelSchema.safeParse("success").success).toBe(false);
});

/**
 * The zone edit history pairs each shape with the provenance it had.
 *
 * A computed zone carries the reachability query it came from, and a hand reshape detaches it,
 * because the reshaped polygon is not that query's output. An undo that restored the polygon
 * without the query would save the zone as hand-drawn, and the server would stop recomputing a
 * zone whose shape IS the query's output. So a step is `{ geometry, source }`, and undo and redo
 * restore both halves together.
 *
 * The history also records one step per gesture, from the shape the gesture started from, the
 * same rule the segment history keeps: the live frames of a drag move the draft and record
 * nothing, and the settled draft closing it records one step.
 */

type Store = ZoneEditSliceActions & ZoneEditSliceState & Pick<ItinerarySliceState, "selection">;

const zoneStore = () =>
  createStore<Store>()((...args) => ({
    ...zoneEditInitialState,
    selection: null,
    ...createZoneEditSlice(...args),
  }));

/** boxAt is a closed square ring at the given longitude, one distinct shape per value. */
const boxAt = (longitude: number): Polygon => ({
  coordinates: [
    [
      [longitude, 45],
      [longitude + 0.1, 45],
      [longitude + 0.1, 45.1],
      [longitude, 45.1],
      [longitude, 45],
    ],
  ],
  type: "Polygon",
});

/** isochrone is the provenance of a computed zone: ten minutes on foot from a point. */
const isochrone: ZoneSource = {
  activity: "hiking-and-trail",
  kind: "isochrones",
  location: [6.86, 45.83],
  range: 600,
  range_type: "time",
};

/** openComputed opens a create session on a computed zone, seeded with its polygon and source. */
const openComputed = () => {
  const ui = zoneStore();
  ui.getState().beginZoneEdit({
    intent: "create",
    level: "warning",
    mode: "polygon",
    seedGeometry: boxAt(6),
    source: isochrone,
    zoneId: "zone-1",
  });

  return ui;
};

test("an undo after reshaping a computed zone restores its source with the geometry, and a redo detaches it again", () => {
  const ui = openComputed();
  const session = () => ui.getState().zoneEditSession;

  ui.getState().pushZoneDraft(boxAt(7));
  expect(session()?.source).toBeNull();

  // The polygon is the query's output again, so the query comes back with it: a save now
  // persists the source and the server goes on recomputing the zone.
  ui.getState().undoZoneDraft();
  expect(session()?.draft).toEqual(boxAt(6));
  expect(session()?.source).toEqual(isochrone);

  // And the reshape comes back as it was made: detached.
  ui.getState().redoZoneDraft();
  expect(session()?.draft).toEqual(boxAt(7));
  expect(session()?.source).toBeNull();
});

test("setZoneEditName names the session and leaves its draft, its history and its source as they are", () => {
  const ui = openComputed();
  ui.getState().pushZoneDraft(boxAt(7));
  ui.getState().undoZoneDraft();
  const before = ui.getState().zoneEditSession;

  ui.getState().setZoneEditName("Avalanche path");

  expect(ui.getState().zoneEditSession).toEqual({ ...before, name: "Avalanche path" });
  // The steps are the ones recorded, object for object: the name is no step of its own.
  expect(ui.getState().zoneEditSession?.future).toBe(before?.future);
  expect(ui.getState().zoneEditSession?.draft).toBe(before?.draft);

  ui.getState().setZoneEditName(null);
  expect(ui.getState().zoneEditSession?.name).toBeNull();
});

test("setZoneEditName writes nothing with no session open", () => {
  const ui = zoneStore();

  ui.getState().setZoneEditName("Avalanche path");

  expect(ui.getState().zoneEditSession).toBeNull();
});

test("a zone gesture's live frames record nothing, and its settled draft records one step", () => {
  const ui = openComputed();
  const session = () => ui.getState().zoneEditSession;

  for (let frame = 1; frame <= 60; frame += 1) {
    ui.getState().setZoneEditLiveDraft(boxAt(6 + frame / 100));
  }

  expect(session()?.past).toEqual([]);
  // The first frame already detaches the source: the draft on screen is a hand reshape from
  // there on, whether or not the gesture is ever closed.
  expect(session()?.source).toBeNull();

  ui.getState().pushZoneDraft(boxAt(6.6));

  // One step for the whole drag, holding the shape and the source it started from.
  const startedFrom: ZoneDraftSnapshot = {
    fields: null,
    geometry: boxAt(6),
    mode: "polygon",
    source: isochrone,
  };
  expect(session()?.past).toEqual([startedFrom]);
  expect(session()?.gestureStart).toBeNull();
});

test("setZoneEditLiveDraft never touches past or future", () => {
  const ui = openComputed();
  const session = () => ui.getState().zoneEditSession;

  ui.getState().pushZoneDraft(boxAt(7));
  ui.getState().pushZoneDraft(boxAt(8));
  ui.getState().undoZoneDraft();
  const before = session();

  ui.getState().setZoneEditLiveDraft(boxAt(9));

  // The same arrays, not equal copies: a live frame allocates no history at all.
  expect(session()?.past).toBe(before?.past);
  expect(session()?.future).toBe(before?.future);
  expect(session()?.draft).toEqual(boxAt(9));
  expect(session()?.gestureStart).toMatchObject({
    geometry: boxAt(7),
    mode: "polygon",
    source: null,
  });
});

test("a hundred and one settled zone gestures leave the hundred most recent on the history", () => {
  const ui = openComputed();

  for (let gesture = 0; gesture < 101; gesture += 1) {
    ui.getState().pushZoneDraft(boxAt(7 + gesture));
  }

  // The oldest step, the computed seed the edit opened on, is the one that goes.
  const past = ui.getState().zoneEditSession?.past ?? [];
  expect(past).toHaveLength(100);
  expect(past[0]).toMatchObject({ geometry: boxAt(7), mode: "polygon", source: null });
  expect(past.at(-1)).toMatchObject({ geometry: boxAt(106), mode: "polygon", source: null });
});

test("an undo or a redo in the middle of a zone gesture drops the gesture's start", () => {
  const ui = openComputed();
  const session = () => ui.getState().zoneEditSession;

  ui.getState().pushZoneDraft(boxAt(7));

  ui.getState().setZoneEditLiveDraft(boxAt(8));
  ui.getState().undoZoneDraft();
  expect(session()?.gestureStart).toBeNull();

  ui.getState().setZoneEditLiveDraft(boxAt(9));
  ui.getState().redoZoneDraft();
  expect(session()?.gestureStart).toBeNull();
});

test("a zone session opens with no gesture in progress, and the live setter is a no-op with none open", () => {
  const ui = zoneStore();

  ui.getState().setZoneEditLiveDraft(boxAt(6));
  expect(ui.getState().zoneEditSession).toBeNull();

  ui.getState().beginZoneEdit({
    intent: "create",
    level: "info",
    mode: "circle",
    zoneId: "zone-1",
  });
  expect(ui.getState().zoneEditSession?.gestureStart).toBeNull();
});

/** openDrawn opens a create session drawn by hand: no shape yet, no source. */
const openDrawn = () => {
  const ui = zoneStore();
  ui.getState().beginZoneEdit({
    intent: "create",
    level: "info",
    mode: "circle",
    zoneId: "zone-1",
  });

  return ui;
};

test("a create's first shape records no step back to the empty draft", () => {
  // The map has no way to drop a drawn shape, so a step to the empty draft would empty the store
  // and leave the shape on the map.
  const ui = openDrawn();
  const session = () => ui.getState().zoneEditSession;

  ui.getState().pushZoneDraft(boxAt(6));

  expect(session()?.draft).toEqual(boxAt(6));
  expect(session()?.past).toEqual([]);

  ui.getState().undoZoneDraft();

  expect(session()?.draft).toEqual(boxAt(6));
  expect(session()?.future).toEqual([]);
});

test("a create's first drag records no step back to the empty draft either", () => {
  const ui = openDrawn();
  const session = () => ui.getState().zoneEditSession;

  ui.getState().setZoneEditLiveDraft(boxAt(6));
  ui.getState().setZoneEditLiveDraft(boxAt(6.1));
  ui.getState().pushZoneDraft(boxAt(6.2));

  expect(session()?.past).toEqual([]);
  expect(session()?.gestureStart).toBeNull();
});

test("a create's second shape steps back to its first, and no further", () => {
  const ui = openDrawn();
  const session = () => ui.getState().zoneEditSession;

  ui.getState().pushZoneDraft(boxAt(6));
  ui.getState().pushZoneDraft(boxAt(7));
  expect(session()?.past).toMatchObject([{ geometry: boxAt(6), mode: "circle", source: null }]);

  ui.getState().undoZoneDraft();
  ui.getState().undoZoneDraft();

  expect(session()?.draft).toEqual(boxAt(6));
  expect(session()?.past).toEqual([]);
});

const drawSeed = { inheritItinerary: false, method: "draw", origin: null } as const;

test("every entry into the create surface is a create of its own, whatever its seed", () => {
  const ui = zoneStore();
  expect(ui.getState().zoneCreateSerial).toBe(0);

  ui.getState().resetZoneCreate(drawSeed);
  const first = ui.getState().zoneCreateSerial;
  ui.getState().resetZoneCreate(drawSeed);

  // The same seed twice changes no other slot, and the serial is what tells the two apart.
  expect(first).toBe(1);
  expect(ui.getState().zoneCreateSerial).toBe(2);
  expect(ui.getState().zoneCreateMethod).toBe("draw");
});

test("a setter of one create slot starts no create", () => {
  const ui = zoneStore();
  ui.getState().resetZoneCreate(drawSeed);

  ui.getState().setZoneCreateMethod("reachability");
  ui.getState().setZoneCreateOrigin([6, 45]);
  ui.getState().setZoneOriginPicking(true);

  expect(ui.getState().zoneCreateSerial).toBe(1);
});

const bands = {
  activity: "hiking-and-trail",
  bands: [{ geometry: boxAt(6), value: 600 }],
  level: "info",
  origin: [6, 45],
  queryKey: "key-a",
} as const;

test("a question asked of the preview is given a serial, and a later question another", () => {
  const ui = zoneStore();
  expect(ui.getState().zonePreviewSerial).toBe(0);

  const first = ui.getState().beginZonePreviewRequest();
  const second = ui.getState().beginZonePreviewRequest();

  expect(first).toBe(1);
  expect(second).toBe(2);
  expect(ui.getState().zonePreviewSerial).toBe(second);
});

test("every write of the preview moves the serial, a clear of an empty slot included", () => {
  const ui = zoneStore();
  const asked = ui.getState().beginZonePreviewRequest();

  // The slot holds nothing, so the clear changes no bands: the serial is what records it.
  ui.getState().setZonePreview(null);
  expect(ui.getState().zonePreview).toBeNull();
  expect(ui.getState().zonePreviewSerial).not.toBe(asked);

  const again = ui.getState().beginZonePreviewRequest();
  ui.getState().setZonePreview({ ...bands, bands: [...bands.bands], origin: [6, 45] });
  expect(ui.getState().zonePreviewSerial).not.toBe(again);
});

describe("zoneEditBeginSchema reads the shapes the tool contracts read", () => {
  const begin = { intent: "edit", level: "info", mode: "polygon", zoneId: "zone-1" } as const;
  const ring = [
    [6, 45],
    [6.1, 45],
    [6.1, 45.1],
    [6, 45],
  ];
  const source = {
    activity: "hiking-and-trail",
    kind: "isochrones",
    location: [6, 45],
    range: 1800,
    range_type: "time",
  };

  test("a seed geometry that is no drawable polygon is refused", () => {
    for (const seedGeometry of [
      { type: "Polygon" },
      { coordinates: [], type: "Polygon" },
      { coordinates: [[[6, 45]]], type: "Polygon" },
      { coordinates: [6, 45], type: "Point" },
      "Polygon",
    ]) {
      expect(zoneEditBeginSchema.safeParse({ ...begin, seedGeometry }).success).toBe(false);
    }
  });

  test("a source that is no reachability query is refused", () => {
    for (const refused of [
      { kind: "isochrones" },
      { ...source, kind: "buffer" },
      { ...source, range: 0 },
      { ...source, location: [6] },
      { ...source, range_type: "distance", speed: 4 },
      "isochrones",
    ]) {
      expect(zoneEditBeginSchema.safeParse({ ...begin, source: refused }).success).toBe(false);
    }
  });

  test("a polygon and a query the contracts take are taken, and so is neither", () => {
    const seedGeometry = { coordinates: [ring], type: "Polygon" };

    expect(zoneEditBeginSchema.safeParse(begin).success).toBe(true);
    expect(zoneEditBeginSchema.safeParse({ ...begin, source: null }).success).toBe(true);
    expect(zoneEditBeginSchema.safeParse({ ...begin, seedGeometry, source }).success).toBe(true);
  });

  test("a refused seed says what a zone geometry is", () => {
    const refused = zoneEditBeginSchema.safeParse({ ...begin, seedGeometry: { type: "Polygon" } });

    expect(refused.success ? "" : refused.error.issues[0]?.message).toContain(
      "a zone geometry is a GeoJSON Polygon",
    );
  });
});

describe("beginZoneEdit", () => {
  test("seeds the draft and the saved shape from the seed, and carries the name, the owner and the source", () => {
    const ui = zoneStore();
    const seed = boxAt(6);

    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "danger",
      mode: "polygon",
      name: "Col closure",
      organizationId: "org-1",
      seedGeometry: seed,
      source: isochrone,
      zoneId: "zone-1",
    });

    expect(ui.getState().zoneEditSession).toEqual({
      draft: seed,
      future: [],
      gestureStart: null,
      intent: "edit",
      level: "danger",
      mode: "polygon",
      name: "Col closure",
      organizationId: "org-1",
      past: [],
      savedGeometry: seed,
      source: isochrone,
      zoneId: "zone-1",
    });
  });

  test("with no seed, no name, no owner and no source, holds a null for each", () => {
    const ui = zoneStore();

    ui.getState().beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });

    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: null,
      name: null,
      organizationId: null,
      savedGeometry: null,
      source: null,
    });
  });

  test("clears the selection, and replaces a session already open", () => {
    const ui = openComputed();
    ui.setState({ selection: { id: "seg-a", kind: "segment" } });
    ui.getState().pushZoneDraft(boxAt(7));

    ui.getState().beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-2" });

    expect(ui.getState().selection).toBeNull();
    expect(ui.getState().zoneEditSession).toMatchObject({ draft: null, past: [], zoneId: "d-2" });
  });
});

describe("the open session's narrow setters", () => {
  test("rekeyZoneEditSession moves the session onto the saved id as an edit, with its draft and its history", () => {
    const ui = zoneStore();
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      zoneId: "d-1",
    });
    ui.getState().pushZoneDraft(boxAt(6));
    ui.getState().pushZoneDraft(boxAt(7));
    ui.getState().undoZoneDraft();
    const before = ui.getState().zoneEditSession;

    ui.getState().rekeyZoneEditSession("zone-9");

    expect(ui.getState().zoneEditSession).toEqual({ ...before, intent: "edit", zoneId: "zone-9" });
    expect(ui.getState().zoneEditSession?.draft).toBe(before?.draft);
    expect(ui.getState().zoneEditSession?.past).toBe(before?.past);
    expect(ui.getState().zoneEditSession?.future).toBe(before?.future);
  });

  test("setZoneEditDraft replaces the draft and leaves the source, the saved shape and the history", () => {
    const ui = openComputed();
    ui.getState().pushZoneDraft(boxAt(7));
    ui.getState().undoZoneDraft();
    const before = ui.getState().zoneEditSession;
    const drawn = boxAt(8);

    ui.getState().setZoneEditDraft(drawn);

    expect(ui.getState().zoneEditSession).toEqual({ ...before, draft: drawn });
    expect(ui.getState().zoneEditSession?.source).toBe(isochrone);
    expect(ui.getState().zoneEditSession?.past).toBe(before?.past);
    expect(ui.getState().zoneEditSession?.future).toBe(before?.future);
  });

  test("setZoneEditLevel and setZoneSavedGeometry each write their own member alone", () => {
    const ui = openComputed();
    const before = ui.getState().zoneEditSession;
    const saved = boxAt(9);

    ui.getState().setZoneEditLevel("resolved");
    ui.getState().setZoneSavedGeometry(saved);

    expect(ui.getState().zoneEditSession).toEqual({
      ...before,
      level: "resolved",
      savedGeometry: saved,
    });
  });

  test("with no session open, each of them writes nothing and opens none", () => {
    const ui = zoneStore();

    ui.getState().rekeyZoneEditSession("zone-9");
    ui.getState().setZoneEditDraft(boxAt(6));
    ui.getState().setZoneEditLevel("danger");
    ui.getState().setZoneSavedGeometry(boxAt(6));
    ui.getState().pushZoneDraft(boxAt(6));
    ui.getState().undoZoneDraft();
    ui.getState().redoZoneDraft();

    expect(ui.getState().zoneEditSession).toBeNull();
  });

  test("a cancel and a commit each close the session and leave the zone the panel is bound to", () => {
    for (const close of ["cancelZoneEdit", "commitZoneEdit"] as const) {
      const ui = openComputed();
      const { activeZone, zonePreview } = ui.getState();

      ui.getState()[close]();

      expect(ui.getState().zoneEditSession).toBeNull();
      expect(ui.getState().activeZone).toBe(activeZone);
      expect(ui.getState().zonePreview).toBe(zonePreview);
    }
  });
});

describe("the create surface's origin", () => {
  test("setZoneCreateOrigin places the point and disarms the pick in one write", () => {
    const ui = zoneStore();
    ui.getState().setZoneOriginPicking(true);
    const writes: boolean[] = [];
    ui.subscribe((state) => {
      writes.push(state.zoneOriginPicking);
    });

    ui.getState().setZoneCreateOrigin([6.86, 45.83]);

    expect(ui.getState().zoneCreateOrigin).toEqual([6.86, 45.83]);
    expect(ui.getState().zoneOriginPicking).toBe(false);
    // One write: no subscriber sees the point placed with the pick still armed.
    expect(writes).toEqual([false]);
  });

  test("a null origin clears the point, and disarms a pick too", () => {
    const ui = zoneStore();
    ui.getState().setZoneCreateOrigin([6.86, 45.83]);
    ui.getState().setZoneOriginPicking(true);

    ui.getState().setZoneCreateOrigin(null);

    expect(ui.getState().zoneCreateOrigin).toBeNull();
    expect(ui.getState().zoneOriginPicking).toBe(false);
  });

  test("setZoneOriginPicking arms and disarms the pick and leaves the point where it is", () => {
    const ui = zoneStore();
    ui.getState().setZoneCreateOrigin([6.86, 45.83]);

    ui.getState().setZoneOriginPicking(true);

    expect(ui.getState().zoneOriginPicking).toBe(true);
    expect(ui.getState().zoneCreateOrigin).toEqual([6.86, 45.83]);
  });
});

describe("zonePreviewQueryKey", () => {
  const question = {
    activity: "hiking-and-trail",
    location: [6.86, 45.83],
    ranges: [600, 1200],
    rangeType: "time",
    speed: 4.5,
  } satisfies Parameters<typeof zonePreviewQueryKey>[0];

  test("is one key for one question, whatever else its caller hands over beside it", () => {
    // The severity a band is painted in changes no shape, so it is no part of the question.
    const painted = { ...question, level: "danger" };

    expect(zonePreviewQueryKey(painted)).toBe(zonePreviewQueryKey(question));
    expect(zonePreviewQueryKey({ ...question, ranges: [600, 1200] })).toBe(
      zonePreviewQueryKey(question),
    );
  });

  test("reads a pace that is absent, and one stated as undefined, as none", () => {
    const { speed: _speed, ...unpaced } = question;

    expect(zonePreviewQueryKey(unpaced)).toBe(
      zonePreviewQueryKey({ ...unpaced, speed: undefined }),
    );
    expect(zonePreviewQueryKey(unpaced)).not.toBe(zonePreviewQueryKey(question));
    expect(zonePreviewQueryKey(unpaced)).toContain("null");
  });

  test.each([
    ["the activity", { activity: "road-cycling" }],
    ["the origin", { location: [6.87, 45.83] }],
    ["the measure", { rangeType: "distance" }],
    ["a band's value", { ranges: [600, 1800] }],
    ["the bands' order", { ranges: [1200, 600] }],
    ["the number of bands", { ranges: [600] }],
    ["the pace", { speed: 5 }],
  ] as const)("is another key when %s changes", (_what, change) => {
    const changed = {
      ...question,
      ...change,
      location: "location" in change ? [...change.location] : question.location,
      ranges: "ranges" in change ? [...change.ranges] : question.ranges,
    } satisfies Parameters<typeof zonePreviewQueryKey>[0];

    expect(zonePreviewQueryKey(changed)).not.toBe(zonePreviewQueryKey(question));
  });
});

describe("a step that carries a computed source", () => {
  test("pushZoneDraft with a source records the step and attaches the source to the draft", () => {
    const ui = openComputed();
    const session = () => ui.getState().zoneEditSession;
    // The reader reshapes the computed draft by hand, which detaches its query.
    ui.getState().pushZoneDraft(boxAt(7));
    const another: ZoneSource = { ...isochrone, range: 1_200 };

    ui.getState().pushZoneDraft(boxAt(8), { source: another });

    expect(session()?.draft).toEqual(boxAt(8));
    expect(session()?.source).toEqual(another);
    expect(session()?.past).toMatchObject([
      { geometry: boxAt(6), mode: "polygon", source: isochrone },
      { geometry: boxAt(7), mode: "polygon", source: null },
    ]);
    expect(session()?.future).toEqual([]);
  });

  test("an undo of that step lands on the reader's reshape, detached, and a redo attaches the source again", () => {
    const ui = openComputed();
    const session = () => ui.getState().zoneEditSession;
    ui.getState().pushZoneDraft(boxAt(7));
    const another: ZoneSource = { ...isochrone, range: 1_200 };
    ui.getState().pushZoneDraft(boxAt(8), { source: another });

    ui.getState().undoZoneDraft();
    expect(session()?.draft).toEqual(boxAt(7));
    expect(session()?.source).toBeNull();

    ui.getState().redoZoneDraft();
    expect(session()?.draft).toEqual(boxAt(8));
    expect(session()?.source).toEqual(another);
  });

  test("a null source, a statement that names none, and no statement detach the source as a reshape by hand does", () => {
    const stated = openComputed();
    stated.getState().pushZoneDraft(boxAt(7), { source: null });
    const unnamed = openComputed();
    unnamed.getState().pushZoneDraft(boxAt(7), {});
    const omitted = openComputed();
    omitted.getState().pushZoneDraft(boxAt(7));

    expect(stated.getState().zoneEditSession?.source).toBeNull();
    expect(unnamed.getState().zoneEditSession?.source).toBeNull();
    expect(omitted.getState().zoneEditSession?.source).toBeNull();
  });
});

describe("a step that states its mode", () => {
  /** openCircle opens a create drawn as a circle, with one shape in it. */
  const openCircle = () => {
    const ui = openDrawn();
    ui.getState().pushZoneDraft(boxAt(6));

    return ui;
  };

  test("moves the session to that mode, and records the shape it lands over in the mode that shape is drawn in", () => {
    const ui = openCircle();
    const session = () => ui.getState().zoneEditSession;

    ui.getState().pushZoneDraft(boxAt(7), { mode: "polygon", source: isochrone });

    expect(session()).toMatchObject({ draft: boxAt(7), mode: "polygon", source: isochrone });
    expect(session()?.past).toMatchObject([{ geometry: boxAt(6), mode: "circle", source: null }]);
  });

  test("an undo restores the mode with the shape, and a redo moves the session to the step's mode again", () => {
    const ui = openCircle();
    const session = () => ui.getState().zoneEditSession;
    ui.getState().pushZoneDraft(boxAt(7), { mode: "polygon", source: isochrone });

    ui.getState().undoZoneDraft();
    expect(session()).toMatchObject({ draft: boxAt(6), mode: "circle", source: null });
    expect(session()?.future).toMatchObject([
      { geometry: boxAt(7), mode: "polygon", source: isochrone },
    ]);

    ui.getState().redoZoneDraft();
    expect(session()).toMatchObject({ draft: boxAt(7), mode: "polygon", source: isochrone });
    expect(session()?.past).toMatchObject([{ geometry: boxAt(6), mode: "circle", source: null }]);
  });

  test("a step that states none is drawn in the session's mode, as every reshape by hand is", () => {
    const ui = openCircle();
    const session = () => ui.getState().zoneEditSession;
    ui.getState().pushZoneDraft(boxAt(7), { mode: "polygon" });

    // The reader reshapes the step by hand: the shape is drawn in the step's mode.
    ui.getState().pushZoneDraft(boxAt(8));
    ui.getState().pushZoneDraft(boxAt(9), { source: null });

    expect(session()?.mode).toBe("polygon");
    expect(session()?.past.map((entry) => entry.mode)).toEqual(["circle", "polygon", "polygon"]);
  });

  test("a gesture that opened under one mode records its start in that mode", () => {
    const ui = openCircle();
    const session = () => ui.getState().zoneEditSession;

    // The live frames of a drag keep the snapshot the gesture started from, mode included.
    ui.getState().setZoneEditLiveDraft(boxAt(6.1));
    expect(session()?.gestureStart).toMatchObject({
      geometry: boxAt(6),
      mode: "circle",
      source: null,
    });

    ui.getState().pushZoneDraft(boxAt(7), { mode: "polygon" });
    ui.getState().undoZoneDraft();

    expect(session()).toMatchObject({ draft: boxAt(6), mode: "circle" });
  });
});

describe("the severity a create's reader picked", () => {
  test("is none on a fresh store, and the one handed to setZoneCreatePickedLevel after it", () => {
    const ui = zoneStore();

    expect(ui.getState().zoneCreatePickedLevel).toBeNull();

    ui.getState().setZoneCreatePickedLevel("danger");
    expect(ui.getState().zoneCreatePickedLevel).toBe("danger");

    ui.getState().setZoneCreatePickedLevel(null);
    expect(ui.getState().zoneCreatePickedLevel).toBeNull();
  });

  test("is none again on the create that starts next", () => {
    const ui = zoneStore();
    ui.getState().setZoneCreatePickedLevel("danger");

    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });

    expect(ui.getState().zoneCreatePickedLevel).toBeNull();
  });

  test("is no member of the session: a level written on the draft leaves it as it is", () => {
    const ui = openComputed();
    ui.getState().setZoneCreatePickedLevel("danger");

    ui.getState().setZoneEditLevel("info");

    expect(ui.getState().zoneCreatePickedLevel).toBe("danger");
    expect(ui.getState().zoneEditSession?.level).toBe("info");
  });
});

describe("a step that states what a proposal fills", () => {
  /** openNamed opens a create a reader named and filed, with one shape drawn in it. */
  const openNamed = () => {
    const ui = zoneStore();
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      name: "Mine",
      organizationId: "org-reader",
      zoneId: "d-1",
    });
    ui.getState().pushZoneDraft(boxAt(6));

    return ui;
  };

  test("fills the severity, the name and the organization with the shape, as one step", () => {
    const ui = openNamed();

    ui.getState().pushZoneDraft(boxAt(7), {
      level: "danger",
      mode: "polygon",
      name: "Avalanche path",
      organizationId: "org-agent",
    });

    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: boxAt(7),
      level: "danger",
      name: "Avalanche path",
      organizationId: "org-agent",
    });
    expect(ui.getState().zoneEditSession?.past).toEqual([
      {
        fields: { level: "info", name: "Mine", organizationId: "org-reader" },
        geometry: boxAt(6),
        mode: "polygon",
        source: null,
      },
    ]);
  });

  test("an undo restores the name, the severity and the organization of the step, and a redo fills them again", () => {
    const ui = openNamed();
    ui.getState().pushZoneDraft(boxAt(7), {
      level: "danger",
      name: "Avalanche path",
      organizationId: "org-agent",
    });

    ui.getState().undoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: boxAt(6),
      level: "info",
      name: "Mine",
      organizationId: "org-reader",
    });

    ui.getState().redoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: boxAt(7),
      level: "danger",
      name: "Avalanche path",
      organizationId: "org-agent",
    });
  });

  test("a field left out stays as the session holds it, and a null name or organization clears it", () => {
    const kept = openNamed();
    kept.getState().pushZoneDraft(boxAt(7));
    const cleared = openNamed();
    cleared.getState().pushZoneDraft(boxAt(7), { name: null, organizationId: null });

    expect(kept.getState().zoneEditSession).toMatchObject({
      level: "info",
      name: "Mine",
      organizationId: "org-reader",
    });
    expect(cleared.getState().zoneEditSession).toMatchObject({ name: null, organizationId: null });
  });

  test("an undo of a reshape by hand takes back its shape alone, and leaves a severity picked after it", () => {
    const ui = zoneStore();
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "info",
      mode: "polygon",
      seedGeometry: boxAt(6),
      zoneId: "zone-1",
    });
    ui.getState().pushZoneDraft(boxAt(7));
    ui.getState().setZoneEditLevel("danger");

    ui.getState().undoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({ draft: boxAt(6), level: "danger" });

    ui.getState().redoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({ draft: boxAt(7), level: "danger" });
  });

  test("an undo of a reshape by hand after a proposal leaves the name its reader typed, and the proposal's own undo gives back the fields before it", () => {
    const ui = openNamed();
    ui.getState().pushZoneDraft(boxAt(7), {
      level: "danger",
      name: "Proposal",
      organizationId: "org-agent",
    });
    ui.getState().pushZoneDraft(boxAt(8));
    ui.getState().setZoneEditName(null);

    ui.getState().undoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: boxAt(7),
      level: "danger",
      name: null,
      organizationId: "org-agent",
    });

    ui.getState().undoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: boxAt(6),
      level: "info",
      name: "Mine",
      organizationId: "org-reader",
    });

    // The redo returns to what its undo left: the proposal's fields with the name typed over it.
    ui.getState().redoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({
      draft: boxAt(7),
      level: "danger",
      name: null,
      organizationId: "org-agent",
    });

    ui.getState().setZoneEditLevel("warning");
    ui.getState().redoZoneDraft();
    expect(ui.getState().zoneEditSession).toMatchObject({ draft: boxAt(8), level: "warning" });
  });
});

describe("the saved shape a session opens on", () => {
  test("a create opened on a proposal's seed has nothing saved, so its shape is unsaved", () => {
    const ui = zoneStore();

    ui.getState().beginZoneEdit({
      intent: "create",
      level: "danger",
      mode: "polygon",
      seedGeometry: boxAt(6),
      zoneId: "d-1",
    });

    expect(ui.getState().zoneEditSession).toMatchObject({ draft: boxAt(6), savedGeometry: null });
  });

  test("an edit opens on the shape its zone is saved with", () => {
    const ui = zoneStore();

    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "danger",
      mode: "polygon",
      seedGeometry: boxAt(6),
      zoneId: "zone-1",
    });

    expect(ui.getState().zoneEditSession?.savedGeometry).toEqual(boxAt(6));
  });
});

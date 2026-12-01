// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { TileLayer, TileSource } from "@mountaya/elements";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import type {
  FeatureHit,
  FeatureHoverHandlers,
  FeatureSubscriptionOptions,
  MapClient,
} from "@mountaya/elements/editor";
import {
  ITINERARY_RESTRICTION_SOURCE_LAYER,
  roadAccessIconLayerIdOf,
} from "@mountaya/elements/layers";
import { createMapClientSpy } from "@mountaya/elements/testing";
import type {
  StudioToolContext,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolResult,
  Zone,
} from "@mountaya/studio";
import { createUiStore, itineraryClickTarget, type UiStoreApi } from "@mountaya/studio";
import { fakeStudioToolContext } from "@mountaya/studio/testing";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import {
  FIXTURE_ORGANIZATION_ID,
  makeItineraryFixture,
  makeLineSegment,
} from "../../testing/itinerary.js";

/**
 * The layers manifest the hook resolves its layer ids from. It is the MAP's catalogue, fetched
 * per style, so it is stubbed here rather than stood up: what this file is about is which verb a
 * click on a waypoint fires, and the id resolution is asserted by the subscription arriving on
 * `itinerary-points` at all.
 */
vi.mock("@mountaya/elements-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react")>()),
  useMountayaLayersManifest: () => ({
    error: null,
    manifest: {
      itineraries: {
        sources: [
          {
            layers: [
              { id: "itinerary-lines", source_layer: "itinerary_lines" },
              { id: "itinerary-points", source_layer: "itinerary_points" },
            ],
          },
        ],
      },
    },
  }),
}));

// The rule the hook reads a click through, wrapped where the hook imports it: it still decides,
// and a case reads what it was handed or states its answer.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const studio = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...studio, itineraryClickTarget: vi.fn(studio.itineraryClickTarget) };
});

const { useStudioItinerarySelection } = await import("./useStudioItinerarySelection.js");

const dispatch = vi.fn(async (..._args: unknown[]) => ({ ok: true }));

/** What the bus answers a verb a case names; every other verb answers ok. */
const refusals = new Map<string, ToolResult>();

const stubBus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return refusals.get(name) ?? { ok: true, summary: "" };
  },
  dispatchUnsafe: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return refusals.get(name) ?? { ok: true, summary: "" };
  },
};

const ITINERARY_ID = "itin-1";

const itinerary = (): ItineraryWithDetails => ({
  ...makeItineraryFixture(),
  id: ITINERARY_ID,
  segments: [],
  waypoints: [],
});

/** The layer the manifest draws segment lines on. */
const LINE_LAYER_ID = "itinerary-lines";

/** The layer the manifest draws waypoint markers and the start and end flags on. */
const POINT_LAYER_ID = "itinerary-points";

/** Drawn is one feature under the pointer: the layer it is drawn on and what the client reports. */
interface Drawn {
  readonly hit: FeatureHit;
  readonly layerId: string;
}

/**
 * The subscriptions the hook registered, by the layer ids it scoped each to.
 *
 * Hovers are recorded as well as clicks, because the pointer cursor is the map client's
 * answer to a hover subscription, so a hover scoped to a layer that is not on the map is
 * exactly the shape of "the route does not read as clickable".
 */
interface Recorder {
  clicks: {
    accepts: ((hit: FeatureHit) => boolean) | undefined;
    cb: (hit: FeatureHit) => void;
    detached: boolean;
    layerIds: string[];
  }[];
  hovers: {
    accepts: ((hit: FeatureHit) => boolean) | undefined;
    handlers: FeatureHoverHandlers;
    inside: boolean;
    layerIds: string[];
  }[];
}

const fakeClient = (recorder: Recorder): MapClient =>
  createMapClientSpy(vi.fn, {
    onFeatureClick: (
      layerIds: string[],
      cb: (hit: FeatureHit) => void,
      options?: FeatureSubscriptionOptions,
    ) => {
      const entry = { accepts: options?.accepts, cb, detached: false, layerIds };
      recorder.clicks.push(entry);

      // Kept in the record once detached, so a case can count every subscription ever made, and
      // never heard again, as the map client hears it no more.
      return () => {
        entry.detached = true;
      };
    },
    onFeatureHover: (
      layerIds: string[],
      handlers: FeatureHoverHandlers,
      options?: FeatureSubscriptionOptions,
    ) => {
      const entry = { accepts: options?.accepts, handlers, inside: false, layerIds };
      recorder.hovers.push(entry);

      return () => {
        recorder.hovers = recorder.hovers.filter((hover) => hover !== entry);
      };
    },
  });

/**
 * answers is whether a subscription answers one drawn feature, as the map client reads it: the
 * feature is on one of its layers and the subscription accepts it.
 */
const answers = (
  subscription: { accepts: ((hit: FeatureHit) => boolean) | undefined; layerIds: string[] },
  drawn: Drawn,
): boolean =>
  subscription.layerIds.includes(drawn.layerId) &&
  (subscription.accepts === undefined || subscription.accepts(drawn.hit));

/**
 * clickAt delivers one click the way the map client does: `features` are what the renderer finds
 * under the point, topmost first, and each subscription hears the first one it answers, or
 * nothing when it answers none.
 */
const clickAt = (recorder: Recorder, features: readonly Drawn[]): void => {
  for (const click of recorder.clicks.filter((entry) => !entry.detached)) {
    const feature = features.find((drawn) => answers(click, drawn));
    if (feature !== undefined) {
      click.cb(feature.hit);
    }
  }
};

/**
 * hoverAt delivers one hit-test of the pointer the way the map client does: every subscription
 * that lost its feature hears the leave first, then every one that has a feature hears the enter,
 * again on each hit-test that still finds it.
 */
const hoverAt = (recorder: Recorder, features: readonly Drawn[]): void => {
  const hits = recorder.hovers.map((hover) => ({
    feature: features.find((drawn) => answers(hover, drawn)),
    hover,
  }));

  for (const { feature, hover } of hits) {
    if (feature === undefined && hover.inside) {
      hover.inside = false;
      hover.handlers.onLeave();
    }
  }

  for (const { feature, hover } of hits) {
    if (feature !== undefined) {
      hover.inside = true;
      hover.handlers.onEnter(feature.hit);
    }
  }
};

/** Fires a click whose topmost feature is one of the WAYPOINT layer. */
const clickWaypoint = (
  recorder: Recorder,
  hit: FeatureHit,
  pointLayerId = POINT_LAYER_ID,
): void => {
  clickAt(recorder, [{ hit, layerId: pointLayerId }]);
};

/**
 * rosterOf is a roster the host states, in which the reader holds a write role in the
 * organizations `writableOrgIds` names.
 */
const rosterOf = (writableOrgIds: readonly string[]): StudioOrganizations => ({
  isPersonalScope: (organizationId) => organizationId === null || organizationId === undefined,
  readable: { isPending: false, options: [] },
  writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
});

/**
 * Mounts the hook over a store holding one open itinerary. The tool context carries that store,
 * because the click handlers read the open itinerary off it at DISPATCH time rather than
 * subscribing to it: a context without a `ui` makes every handler throw.
 *
 * The surface grants `editor` unless a case says otherwise, and the host states no roster unless
 * a case hands one, so no role is asked.
 */
const mount = (
  readOnly = false,
  sources?: readonly TileSource[],
  language: "en" | "fr" = "en",
  activitySlug?: string,
  {
    capabilities = ["editor"],
    roster,
  }: {
    readonly capabilities?: readonly ToolCapability[];
    readonly roster?: StudioOrganizations;
  } = {},
): { ctx: StudioToolContext; recorder: Recorder; ui: UiStoreApi; unmount: () => void } => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary());
  const ctx = fakeStudioToolContext({ capabilities: new Set(capabilities), ui });
  const recorder: Recorder = { clicks: [], hovers: [] };

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider
      data={{ bus: stubBus, capabilities, context: ctx, store: ui }}
      i18n={{ language, studioTranslations }}
    >
      {roster === undefined ? (
        children
      ) : (
        <StudioOrganizationsProvider organizations={roster}>{children}</StudioOrganizationsProvider>
      )}
    </StudioProvider>
  );

  // One client for the life of the mount, as a map hands one: a client built per render would
  // re-run the subscription effect on every render.
  const client = fakeClient(recorder);
  const { unmount } = renderHook(
    () => useStudioItinerarySelection(client, { activitySlug, readOnly, sources }),
    { wrapper },
  );

  return { ctx, recorder, ui, unmount };
};

/**
 * A SCOPED specification's source, the shape the read-only viewer draws from: its layer ids
 * carry the itinerary's own id, where the aggregate manifest's carry a fixed one, so the two
 * sets never intersect.
 */
const scopedSource = (): TileSource => ({
  id: ITINERARY_ID,
  layers: [
    scopedLayer(`itineraries/${ITINERARY_ID}/lines`, "itinerary_lines", "line"),
    scopedLayer(`itineraries/${ITINERARY_ID}/points`, "itinerary_points", "symbol"),
  ],
  tiles: [],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/** scopedLayer builds one whole layer of that source, drawn from `sourceLayer`. */
const scopedLayer = (id: string, sourceLayer: string, type: TileLayer["type"]): TileLayer => ({
  id,
  key: sourceLayer,
  layout: null,
  paint: null,
  source_layer: sourceLayer,
  type,
  zoom_max: 14,
  zoom_min: 0,
});

beforeEach(() => {
  dispatch.mockClear();
  refusals.clear();
  vi.mocked(itineraryClickTarget).mockClear();
});

test("clicking a waypoint marker selects it AND opens the place's details", () => {
  const { ctx, recorder } = mount();

  clickWaypoint(recorder, {
    id: null,
    properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-a" },
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.waypoint.select", {
    waypointId: "wp-a",
  });
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.waypoint.detailsOpen", {
    waypointId: "wp-a",
  });
});

test("the waypoint id comes off the tile PROPERTIES, which is where the tiles put it", () => {
  // A handler reading `hit.id` reads null, because the itinerary tiles leave the feature id
  // unset, so every click on a waypoint would dispatch nothing, silently.
  const { recorder } = mount();

  clickWaypoint(recorder, {
    id: null,
    properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-a" },
  });

  expect(dispatch).toHaveBeenCalled();
});

test("a marker belonging to ANOTHER itinerary answers nothing while one is open", () => {
  // With an itinerary open, its own markers and lines are the only ones on the map that answer:
  // another itinerary's marker is not selected, opens no dialog and opens no itinerary. Reaching
  // that itinerary is the side panel's job.
  const { recorder } = mount();

  clickWaypoint(recorder, {
    id: null,
    properties: { itinerary_id: "itin-other", waypoint_id: "wp-z" },
  });

  expect(dispatch).not.toHaveBeenCalled();
});

test("a read-only surface still opens the place: it is a read, not an edit", () => {
  // The embed and the share link mount this hook with `readOnly`, which drops the verbs that
  // CHANGE what is on screen. The dialog is not one of them: it renders its read-only card
  // there, and withholding it would leave an embed's markers inert.
  const { ctx, recorder } = mount(true);

  clickWaypoint(recorder, {
    id: null,
    properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-a" },
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.waypoint.detailsOpen", {
    waypointId: "wp-a",
  });
});

test("a feature carrying no waypoint id at all dispatches nothing", () => {
  const { recorder } = mount();

  clickWaypoint(recorder, { id: null, properties: { itinerary_id: ITINERARY_ID } });

  expect(dispatch).not.toHaveBeenCalled();
});

test("the layer ids come from the sources the geometry is DRAWN from, not the manifest", () => {
  // The viewer draws a SCOPED tile specification whose source id is the itinerary's own id,
  // while the aggregate `/v1/tile-layers` manifest's source id is a fixed one. Ids resolved from
  // the manifest would name a layer that is not on the map, and a MapLibre listener scoped to an
  // absent layer is legal and never fires: no pointer cursor over the route, no click on a
  // waypoint, and so no read-only details card, silently.
  const { ctx, recorder } = mount(true, [scopedSource()]);

  const scopedIds = [
    `itineraries/${ITINERARY_ID}/lines`,
    `itineraries/${ITINERARY_ID}/points`,
    roadAccessIconLayerIdOf(scopedSource()),
  ];
  const subscribed = [...recorder.clicks, ...recorder.hovers].flatMap((entry) => entry.layerIds);

  expect(subscribed.length).toBeGreaterThan(0);
  expect(new Set(subscribed)).toEqual(new Set(scopedIds));

  // And the subscription is live: a click on the scoped point layer reaches the bus.
  clickWaypoint(
    recorder,
    { id: null, properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-a" } },
    `itineraries/${ITINERARY_ID}/points`,
  );

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.waypoint.detailsOpen", {
    waypointId: "wp-a",
  });
});

test("the hover subscription is scoped to the same drawn layers, which is what draws the pointer", () => {
  // The cursor is not this hook's to set (the client flips it to `pointer` on any hover
  // subscription it holds), so "the geometry reads as clickable" IS "a hover is subscribed on
  // the layers the geometry landed on". The line, the points and the warning icons of the
  // restricted stretches get one, so the route, its markers and its warnings answer alike.
  const { recorder } = mount(true, [scopedSource()]);

  expect(recorder.hovers.map((hover) => hover.layerIds)).toEqual([
    [
      `itineraries/${ITINERARY_ID}/lines`,
      `itineraries/${ITINERARY_ID}/points`,
      roadAccessIconLayerIdOf(scopedSource()),
    ],
  ]);
});

test("an EMPTY sources list subscribes nothing rather than falling back to the manifest", () => {
  // The window before the specification lands, and the one case `??` exists for: a surface
  // that says "nothing is drawn yet" must not be answered with ids from an overlay it does
  // not mount. Every subscription is registered empty, which the client treats as a no-op.
  const { recorder } = mount(true, []);

  expect(recorder.clicks.length).toBeGreaterThan(0);
  expect(
    [...recorder.clicks, ...recorder.hovers].every((entry) => entry.layerIds.length === 0),
  ).toBe(true);
});

test("a surface that names no sources still reads the aggregate manifest", () => {
  // The in-app studio's case: `useTileLayers` mounts the manifest's own itineraries overlay,
  // so the manifest IS what is drawn there and omitting the option has to keep answering.
  const { recorder } = mount();

  expect(recorder.hovers.map((hover) => hover.layerIds)).toEqual([[LINE_LAYER_ID, POINT_LAYER_ID]]);
});

/** Fires a click whose topmost feature is one of the SEGMENT layer. */
const clickSegment = (recorder: Recorder, hit: FeatureHit): void => {
  clickAt(recorder, [{ hit, layerId: LINE_LAYER_ID }]);
};

/** lineOf is a segment's line as the tiles carry it: its id as an attribute, no feature id. */
const lineOf = (segmentId: string, itineraryId: string = ITINERARY_ID): FeatureHit => ({
  id: null,
  properties: { itinerary_id: itineraryId, segment_id: segmentId },
});

/** markerOf is a waypoint's marker as the tiles carry it. */
const markerOf = (waypointId: string, itineraryId: string = ITINERARY_ID): FeatureHit => ({
  id: null,
  properties: { itinerary_id: itineraryId, waypoint_id: waypointId },
});

/** The names of the tools dispatched so far, in order. */
const dispatched = (): unknown[] => dispatch.mock.calls.map(([, name]) => name);

/** lets a begin-edit, which resolves through a promise, reach the bus. */
const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

/**
 * The open itinerary carrying one freehand segment over a two-point line, which is the least a
 * begin-edit needs: the assembler reads the segment's own mode and seeds the edit from its line.
 */
const editableItinerary = (segmentId: string): ItineraryWithDetails => ({
  ...itinerary(),
  segments: [
    {
      ...makeLineSegment({
        color: "#1c7ed6",
        coordinates: [
          [6, 45],
          [6.01, 45],
        ],
        id: segmentId,
        name: segmentId,
      }),
      color: null,
      geojson: {
        geometries: [
          {
            coordinates: [
              [6, 45],
              [6.01, 45],
            ],
            type: "LineString",
          },
        ],
        type: "GeometryCollection",
      },
      mode: "linestring",
    },
  ],
});

test("a click on a line feature that states no segment dispatches nothing", () => {
  const { recorder } = mount();

  clickSegment(recorder, { id: null, properties: { kind: "segment" } });

  expect(dispatch).not.toHaveBeenCalled();
});

test("a feature id is never read as a segment's or a waypoint's", () => {
  // A vector tile's feature id is a number and the tiles leave it unset. One click hears one
  // feature and no layer, so an id with no attribute beside it says neither which kind it is nor
  // which entity.
  const { recorder } = mount();

  clickSegment(recorder, { id: "seg-1", properties: {} });
  clickSegment(recorder, { id: 42, properties: {} });
  clickWaypoint(recorder, { id: "wp-1", properties: {} });

  expect(dispatch).not.toHaveBeenCalled();
});

test("clicking the open itinerary's own geometry opens nothing", () => {
  const { recorder } = mount();

  clickSegment(recorder, lineOf("seg-1"));

  expect(dispatched()).not.toContain("studio.itinerary.openForEdit");
});

test("with no itinerary open, clicking an itinerary's geometry opens that itinerary", () => {
  const { ctx, recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickSegment(recorder, lineOf("seg-1", "itin-other"));

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.openForEdit", {
    itineraryId: "itin-other",
  });
});

test("with no itinerary open, a start or end flag opens its itinerary and selects nothing", () => {
  const { recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  // A flag is drawn on the marker layer and is no waypoint: it states a role and no id.
  clickWaypoint(recorder, {
    id: null,
    properties: { itinerary_id: "itin-other", marker_role: "start" },
  });

  expect(dispatched()).toEqual(["studio.itinerary.openForEdit"]);
});

test("geometry naming no itinerary opens nothing", () => {
  const { recorder } = mount();

  clickSegment(recorder, { id: null, properties: { segment_id: "seg-1" } });
  clickSegment(recorder, { id: null, properties: { itinerary_id: "", segment_id: "seg-1" } });

  expect(dispatched()).not.toContain("studio.itinerary.openForEdit");
});

test("a read-only surface opens no other itinerary", () => {
  const { recorder } = mount(true);

  clickSegment(recorder, lineOf("seg-1", "itin-other"));

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

test("clicking a segment of the open itinerary selects it and begins editing its geometry", async () => {
  const { ctx, recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
  expect(dispatch).toHaveBeenLastCalledWith(
    ctx,
    "studio.itinerary.segment.editBegin",
    expect.objectContaining({ mode: "linestring", segmentId: "seg-1" }),
  );
});

test("a click begins the edit under the routing profile the surface states", async () => {
  const { ctx, recorder, ui } = mount(false, undefined, "en", "cycling");
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatch).toHaveBeenLastCalledWith(
    ctx,
    "studio.itinerary.segment.editBegin",
    expect.objectContaining({ activitySlug: "cycling", segmentId: "seg-1" }),
  );
});

test("clicking a segment of a DIFFERENT itinerary does nothing while one is open", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  // Another itinerary's line is not this surface's to answer while one is open: no selection, no
  // edit and no open.
  clickSegment(recorder, lineOf("seg-elsewhere", "itin-other"));
  await settle();

  expect(dispatched()).toEqual([]);
});

test("with no itinerary open, a click on a line opens its itinerary and selects nothing", async () => {
  // The sidenav opens an itinerary with nothing selected, so its waypoints and flags show at
  // full strength; a click on its line on the map is the same gesture and opens it the same way.
  const { ctx, recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickSegment(recorder, lineOf("seg-1", "itin-other"));
  clickWaypoint(recorder, {
    id: null,
    properties: { itinerary_id: "itin-other", waypoint_id: "wp-z" },
  });
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.openForEdit", "studio.itinerary.openForEdit"]);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.openForEdit", {
    itineraryId: "itin-other",
  });
});

/** clicked is a hit as the map reports the `count`-th click in a row on one spot. */
const clicked = (hit: FeatureHit, count: number): FeatureHit => ({ ...hit, clickCount: count });

test("a double-click that opens a closed itinerary selects nothing and arms nothing, the open landing between its clicks", async () => {
  const { ctx, recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 1));
  await settle();
  // The open lands before the second click does, as it does on a fast connection: the line is
  // now the open itinerary's.
  act(() => {
    ui.getState().setActiveItinerary({ ...editableItinerary("seg-1"), id: "itin-other" });
  });
  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 2));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.openForEdit"]);
  expect(ctx.ui.getState().selection).toBeNull();
});

test("a double-click that opens a closed itinerary asks for no second open while the first is out", async () => {
  const { recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 1));
  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 2));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.openForEdit"]);
});

test("a later single click on a segment of the itinerary a double-click opened selects it, as any click does", async () => {
  const { recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });
  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 1));
  await settle();
  act(() => {
    ui.getState().setActiveItinerary({ ...editableItinerary("seg-1"), id: "itin-other" });
  });
  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 2));
  await settle();

  // A click that starts a gesture of its own is the reader pointing at the segment.
  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 1));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.openForEdit",
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test("a double-click on a segment of the itinerary already open selects it and re-arms its edit, as before", async () => {
  // Nothing was opened by the gesture, so both clicks read as clicks on the open itinerary: the
  // second re-arms the same segment in the same mode, which the begin gate takes as a no-op.
  const { ctx, recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, clicked(lineOf("seg-1"), 1));
  clickSegment(recorder, clicked(lineOf("seg-1"), 2));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
  expect(dispatch).toHaveBeenLastCalledWith(
    ctx,
    "studio.itinerary.segment.editBegin",
    expect.objectContaining({ segmentId: "seg-1" }),
  );
});

test("a double-click on another closed itinerary than the one a gesture opened is read afresh", async () => {
  // The count belongs to one spot: a second click on another itinerary's line is not the gesture
  // that opened the first, and it opens its own as any click on a closed itinerary does.
  const { recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickSegment(recorder, clicked(lineOf("seg-1", "itin-a"), 1));
  clickSegment(recorder, clicked(lineOf("seg-9", "itin-b"), 2));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.openForEdit", "studio.itinerary.openForEdit"]);
});

test("a click whose count the map does not report reads as a gesture of its own", async () => {
  const { recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });
  clickSegment(recorder, clicked(lineOf("seg-1", "itin-other"), 1));
  await settle();
  act(() => {
    ui.getState().setActiveItinerary({ ...editableItinerary("seg-1"), id: "itin-other" });
  });

  // A map client that counts no clicks keeps today's reading: a click on the open itinerary.
  clickSegment(recorder, lineOf("seg-1", "itin-other"));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.openForEdit",
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test("a click that opens a closed itinerary leaves its segment selected by no one, though the pointer lights its row", async () => {
  // What a reader sees after the click: the itinerary opens, and the segment row under the
  // pointer lights up. The light is the map's HOVER, which the list mirrors: the pointer that
  // made the click still rests on the line, now the open itinerary's, so the next hit-test
  // reports it. Nothing selects it, so the profile's chooser stays on all the segments.
  const { ctx, recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickSegment(recorder, lineOf("seg-1", "itin-other"));
  await settle();
  expect(dispatched()).toEqual(["studio.itinerary.openForEdit"]);

  // The open lands: the clicked itinerary is the open one, with the pointer still on its line.
  act(() => {
    ui.getState().setActiveItinerary({ ...itinerary(), id: "itin-other" });
  });
  hoverAt(recorder, [{ hit: lineOf("seg-1", "itin-other"), layerId: LINE_LAYER_ID }]);
  await settle();

  expect(hoveredSlots()).toEqual([{ id: "seg-1", kind: "segment" }]);
  expect(dispatched()).not.toContain("studio.itinerary.segment.select");
  expect(dispatched()).not.toContain("studio.itinerary.segment.editBegin");
  expect(ctx.ui.getState().selection).toBeNull();
});

test("with an itinerary open, another itinerary's line shows no pointer and the open one's does", () => {
  const { recorder } = mount();
  const enters: unknown[] = [];
  const foreign: Drawn = { hit: lineOf("seg-9", "itin-other"), layerId: LINE_LAYER_ID };
  const own: Drawn = { hit: lineOf("seg-1"), layerId: LINE_LAYER_ID };

  // The map client sets the pointer cursor for a subscription that answers the feature under the
  // pointer, so a hover subscription that refuses the other itinerary's line is no cursor there.
  const hover = recorder.hovers[0];
  expect(hover?.accepts?.(foreign.hit)).toBe(false);
  expect(hover?.accepts?.(own.hit)).toBe(true);

  hoverAt(recorder, [foreign]);
  expect(recorder.hovers.some((entry) => entry.inside)).toBe(false);
  hoverAt(recorder, [foreign, own]);
  enters.push(...recorder.hovers.filter((entry) => entry.inside));
  expect(enters).toHaveLength(1);
});

/** The zone a panel is open for: a hand-drawn polygon. */
const openZone = (): Zone => ({
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: false,
  level: "danger",
  mode: "polygon",
  name: "Test zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
});

test("with a zone open, no itinerary subscription stands", () => {
  const { recorder, ui } = mount();
  const live = () => recorder.clicks.filter((click) => !click.detached);
  expect(live().length).toBeGreaterThan(0);

  act(() => {
    ui.setState({ activeZone: openZone() });
  });

  expect(live()).toEqual([]);
  expect(recorder.hovers).toEqual([]);
});

test("clicking a segment a peer holds selects it and begins no edit", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));
  ui.getState().collabSetLock(
    { id: ITINERARY_ID, kind: "itineraries" },
    "segment",
    "seg-1",
    "peer-1",
  );

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

test("clicking a segment while the co-pilot drives selects it and begins no edit", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));
  ui.getState().setAgentDriving(true);

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

test("clicking a segment while a split point is being picked leaves that gesture alone", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));
  ui.getState().setSegmentSplitPick({ itineraryId: ITINERARY_ID, segmentId: "seg-1" });

  // The click is aimed AT the segment because that is where the split goes; arming an edit over
  // it would hijack the gesture and take the map from the pick.
  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

test("a read-only surface selects the clicked segment and begins no edit", async () => {
  const { recorder, ui } = mount(true);
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

/** iconOf is a restricted stretch's warning icon as the tiles carry it, on the segment it marks. */
const iconOf = (
  kind: string,
  segmentId: string,
  itineraryId: string = ITINERARY_ID,
): FeatureHit => ({
  id: null,
  properties: { itinerary_id: itineraryId, kind, segment_id: segmentId },
  sourceLayer: ITINERARY_RESTRICTION_SOURCE_LAYER,
});

/**
 * clickIcon fires a click on a warning icon standing on the line it marks: the renderer finds
 * both under the point, the icon on top, as the scoped source draws them.
 */
const clickIcon = (recorder: Recorder, icon: FeatureHit, line: FeatureHit): void => {
  clickAt(recorder, [
    { hit: icon, layerId: roadAccessIconLayerIdOf(scopedSource()) ?? "" },
    { hit: line, layerId: `itineraries/${ITINERARY_ID}/lines` },
  ]);
};

test("clicking a warning icon selects the segment it marks, begins no edit, and tells about the stretch", async () => {
  const { ctx, recorder, ui } = mount(false, [scopedSource()]);
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickIcon(recorder, iconOf("private", "seg-1"), lineOf("seg-1"));
  await settle();

  // The line under the icon would open the segment for editing: the icon is a warning to read.
  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.roadAccessOpen",
  ]);
  expect(dispatch).toHaveBeenLastCalledWith(ctx, "studio.itinerary.segment.roadAccessOpen", {
    itineraryId: ITINERARY_ID,
    kind: "private",
    segmentId: "seg-1",
  });
});

test("a read-only surface tells about the stretch too: the warning is a read", async () => {
  const { recorder, ui } = mount(true, [scopedSource()]);
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickIcon(recorder, iconOf("forbidden", "seg-1"), lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.roadAccessOpen",
  ]);
});

test("the line beside a warning icon still opens its segment for editing", async () => {
  const { recorder, ui } = mount(false, [scopedSource()]);
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickAt(recorder, [{ hit: lineOf("seg-1"), layerId: `itineraries/${ITINERARY_ID}/lines` }]);
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test("a peer lock landing does not re-bind the map listeners", () => {
  const { recorder, ui } = mount();
  const subscriptions = recorder.clicks.length;

  // Lock frames arrive continuously in a shared session. The gates read the lock map at dispatch
  // time, so a lock landing tears down no listener and opens no window where a click hits nothing.
  act(() => {
    ui.getState().collabSetLock(
      { id: ITINERARY_ID, kind: "itineraries" },
      "segment",
      "seg-other",
      "peer-1",
    );
  });

  expect(recorder.clicks.length).toBe(subscriptions);
});

test("with no itinerary open, a marker that names no itinerary does nothing", () => {
  // A marker carrying no itinerary id has no itinerary to open, and with none open there is no
  // itinerary to select it in.
  const { recorder, ui } = mount();
  act(() => {
    ui.getState().setActiveItinerary(null);
  });

  clickWaypoint(recorder, { id: null, properties: { waypoint_id: "wp-a" } });

  expect(dispatched()).toEqual([]);
});

test("a line that states its segment as an attribute, as the tiles do, is selected on click", () => {
  // The tiles leave the feature id unset and carry `segment_id`, which is what a hover reads. A
  // click that reads the feature id alone selects nothing on a real map.
  const { ctx, recorder } = mount();

  clickSegment(recorder, lineOf("seg-1"));

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.select", {
    segmentId: "seg-1",
  });
});

test("a click on a marker standing on its leg is the marker's alone", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  // The renderer finds both under the point, the marker on top. The line carries its id both
  // ways, so the reading that takes the feature id sees it as well.
  clickAt(recorder, [
    { hit: markerOf("wp-a"), layerId: POINT_LAYER_ID },
    { hit: { ...lineOf("seg-1"), id: "seg-1" }, layerId: LINE_LAYER_ID },
  ]);
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.waypoint.select",
    "studio.itinerary.waypoint.detailsOpen",
  ]);
});

test.each([
  ["import", (ui: UiStoreApi) => ui.getState().openImport("gpx")],
  ["suggest", (ui: UiStoreApi) => ui.getState().openSuggest()],
] as const)(
  "a click on a line behind the showing %s surface selects it and begins no edit",
  async (surface, open) => {
    const { recorder, ui } = mount();
    ui.getState().setActiveItinerary(editableItinerary("seg-1"));
    open(ui);
    ui.getState().setOpenContent(surface);

    // The feature carries its id both ways, so the case reads the same whichever one is taken.
    clickSegment(recorder, { ...lineOf("seg-1"), id: "seg-1" });
    await settle();

    // While the surface shows, the editor's subject is its draft or nothing, and a begin on the
    // itinerary behind is refused: the click asks for none.
    expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
  },
);

test("a line behind a surface that closed takes its edit again", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));
  ui.getState().openImport("gpx");
  ui.getState().setOpenContent(null);

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  // The session outlives its surface, and a kept session behind a closed surface refuses nothing.
  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test("a click on a line that states `segment_id` selects its segment, read off the hit the map reports", () => {
  const { ctx, recorder } = mount();
  // A feature id the tiles do not state, beside the attribute they do.
  const hit: FeatureHit = { ...lineOf("seg-1"), id: 42 };

  clickSegment(recorder, hit);

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.select", {
    segmentId: "seg-1",
  });
  // The rule reads the attribute itself, so the hook hands it the hit and packs no id of its own.
  const asSegment = vi.mocked(itineraryClickTarget).mock.calls.find(([kind]) => kind === "segment");
  expect(asSegment?.[1]).toBe(hit);
});

test("a begin follows the rule's answer, and the hook holds no second reading of the surfaces", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));
  ui.getState().openImport("gpx");
  ui.getState().setOpenContent("import");
  // The rule is the one reader of a showing surface. Its answer is stated here, so a check the
  // hook kept beside it would show as a begin withheld.
  vi.mocked(itineraryClickTarget).mockReturnValueOnce({
    edit: true,
    kind: "segment",
    segmentId: "seg-1",
  });

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test.each([["en"], ["fr"]] as const)(
  "a begin refused after a click on a line is told on the map alert, as the sidenav row tells it, in %s",
  async (language) => {
    const { ctx, recorder, ui } = mount(false, undefined, language);
    ui.getState().setActiveItinerary(editableItinerary("seg-1"));
    // A collaborator took the segment between the lock frame and the click: the handler is the
    // authority, and its refusal is the answer to a press the reader made.
    refusals.set("studio.itinerary.segment.editBegin", {
      code: "collab-locked",
      error: "begin segment edit: 409",
      ok: false,
    });

    clickSegment(recorder, lineOf("seg-1"));
    await settle();

    const words = studioCopy[language];
    await vi.waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(ctx, "studio.alert.show", {
        level: "error",
        message: `${words.segmentEditor.editGeometryFailed} ${words.failure["collab-locked"]}`,
      }),
    );
  },
);

test("a begin refused for want of the editor capability raises nothing: the click selected, and the surface offers no edit", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));
  refusals.set("studio.itinerary.segment.editBegin", {
    code: "capability-denied",
    error: "capability not granted: editor",
    ok: false,
  });

  clickSegment(recorder, lineOf("seg-1"));
  await settle();
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test("a surface that grants no editor selects the clicked segment and begins no edit", async () => {
  const { recorder, ui } = mount(false, undefined, "en", undefined, { capabilities: [] });
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

test("a member whose role reads only selects the clicked segment and begins no edit", async () => {
  // The segment list offers this reader no edit, and the line on the map offers none either.
  const { recorder, ui } = mount(false, undefined, "en", undefined, { roster: rosterOf([]) });
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual(["studio.itinerary.segment.select"]);
});

test("a member who holds a write role in the owning organization begins the edit", async () => {
  const { recorder, ui } = mount(false, undefined, "en", undefined, {
    roster: rosterOf([FIXTURE_ORGANIZATION_ID]),
  });
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();

  expect(dispatched()).toEqual([
    "studio.itinerary.segment.select",
    "studio.itinerary.segment.editBegin",
  ]);
});

test("a begin that lands raises no alert", async () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(editableItinerary("seg-1"));

  clickSegment(recorder, lineOf("seg-1"));
  await settle();
  await settle();

  expect(dispatched()).not.toContain("studio.alert.show");
});

/** The hover dispatches so far, each as the slot it wrote. */
const hoveredSlots = (): unknown[] =>
  dispatch.mock.calls
    .filter(([, name]) => name === "studio.itinerary.hover.set")
    .map(([, , input]) => (input as { hovered: unknown }).hovered);

/**
 * The hit-tests of a pointer resting on one feature for the burst the budget counts: a second of
 * frames, since the map hit-tests at most once per animation frame.
 */
const HOVER_FRAMES = 60;

/**
 * The `studio.itinerary.hover.set` dispatches a pointer resting on a marker that stands on its
 * leg may cost, however many frames it rests there: the one that reports the marker. Two
 * subscriptions sharing the slot would each report their own feature on every hit-test, and the
 * slot would flip between the leg and the marker twice a frame.
 */
const RESTING_HOVER_BUDGET = 1;

test("hot-path budget resting-hover: a pointer resting on a marker that stands on its leg reports the marker once", () => {
  const { recorder } = mount();
  const under: Drawn[] = [
    { hit: markerOf("wp-a"), layerId: POINT_LAYER_ID },
    { hit: lineOf("seg-1"), layerId: LINE_LAYER_ID },
  ];

  for (let frame = 0; frame < HOVER_FRAMES; frame += 1) {
    hoverAt(recorder, under);
  }

  // The work the budget counts still happened: the topmost feature, the marker, is what is lit.
  expect(hoveredSlots().at(-1)).toEqual({ id: "wp-a", kind: "waypoint" });
  expect(hoveredSlots().length).toBeLessThanOrEqual(RESTING_HOVER_BUDGET);
});

test("entering a segment of the open itinerary reports it once, and leaving clears it", () => {
  const { recorder } = mount();

  hoverAt(recorder, [{ hit: lineOf("seg-1"), layerId: LINE_LAYER_ID }]);
  // A second hit-test on the same feature is the same answer, and the bus hears nothing of it.
  hoverAt(recorder, [{ hit: lineOf("seg-1"), layerId: LINE_LAYER_ID }]);
  expect(hoveredSlots()).toEqual([{ id: "seg-1", kind: "segment" }]);

  hoverAt(recorder, []);
  expect(hoveredSlots()).toEqual([{ id: "seg-1", kind: "segment" }, null]);
});

test("sliding from one segment onto the next reports the second", () => {
  const { recorder } = mount();

  // A continuous route never leaves its layer, so the second segment arrives as an enter alone.
  hoverAt(recorder, [{ hit: lineOf("seg-1"), layerId: LINE_LAYER_ID }]);
  hoverAt(recorder, [{ hit: lineOf("seg-2"), layerId: LINE_LAYER_ID }]);

  expect(hoveredSlots()).toEqual([
    { id: "seg-1", kind: "segment" },
    { id: "seg-2", kind: "segment" },
  ]);
});

test("sliding onto another itinerary's geometry clears the row that was lit", () => {
  const { recorder } = mount();

  hoverAt(recorder, [{ hit: lineOf("seg-1"), layerId: LINE_LAYER_ID }]);
  hoverAt(recorder, [{ hit: lineOf("seg-9", "itin-other"), layerId: LINE_LAYER_ID }]);

  expect(hoveredSlots()).toEqual([{ id: "seg-1", kind: "segment" }, null]);
});

test("unmounting with a row lit clears it", () => {
  const { recorder, unmount } = mount();
  hoverAt(recorder, [{ hit: markerOf("wp-a"), layerId: POINT_LAYER_ID }]);

  unmount();

  expect(hoveredSlots()).toEqual([{ id: "wp-a", kind: "waypoint" }, null]);
});

test("with no itinerary open, a feature that names no itinerary lights no row", () => {
  const { recorder, ui } = mount();
  ui.getState().setActiveItinerary(null);

  // Neither side names an itinerary, and two absences are not one itinerary.
  hoverAt(recorder, [
    { hit: { id: null, properties: { segment_id: "seg-1" } }, layerId: LINE_LAYER_ID },
  ]);
  hoverAt(recorder, [
    { hit: { id: null, properties: { waypoint_id: "wp-a" } }, layerId: POINT_LAYER_ID },
  ]);

  expect(hoveredSlots()).toEqual([]);
});

test("an attribute the tiles state empty is no id, to a click and to a hover", () => {
  const { recorder } = mount();
  const hit: FeatureHit = {
    id: 42,
    properties: { itinerary_id: ITINERARY_ID, segment_id: "", waypoint_id: "" },
  };

  clickSegment(recorder, hit);
  hoverAt(recorder, [{ hit, layerId: LINE_LAYER_ID }]);

  expect(dispatch).not.toHaveBeenCalled();
});

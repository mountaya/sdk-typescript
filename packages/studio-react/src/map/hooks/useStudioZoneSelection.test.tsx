// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { TileSource } from "@mountaya/elements";
import type { FeatureHit, FeatureSubscriptionOptions, MapClient } from "@mountaya/elements/editor";
import type {
  StudioToolContext,
  ToolBusContext,
  ToolBusDispatch,
  UiStoreApi,
  Zone,
} from "@mountaya/studio";
import { createStaticViewer, createUiStore } from "@mountaya/studio";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";

/**
 * The layers manifest the hook resolves its layer ids from, stubbed rather than stood up. A
 * zone is one polygon carried in `fills`, styled here by its area and its outline, and the
 * `points` layer is one a zone tile does not carry, which a stale cached manifest can still
 * name: the first case is about that.
 */
vi.mock("@mountaya/elements-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react")>()),
  useMountayaLayersManifest: () => ({
    error: null,
    manifest: {
      itineraries: drawnItineraries.value,
      zones: {
        sources: [
          {
            layers: [
              { id: "zones/fills", source_layer: "fills" },
              { id: "zones/fills-outline", source_layer: "fills" },
              { id: "zones/points", source_layer: "points" },
            ],
          },
        ],
      },
    },
  }),
}));

/**
 * The itineraries overlay of the manifest, which a case sets before it mounts. None by default,
 * as in a studio that draws no itinerary.
 */
const drawnItineraries = vi.hoisted(
  (): { value: { sources: { layers: { id: string; source_layer: string }[] }[] } | undefined } => ({
    value: undefined,
  }),
);

const { useStudioZoneSelection } = await import("./useStudioZoneSelection.js");

const dispatch = vi.fn(async (..._args: unknown[]) => ({ ok: true }));

const stubBus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
  dispatchUnsafe: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
};

const ZONE_ID = "5b1f7c3e-2a4d-4c8e-9f10-1a2b3c4d5e6f";

/** The subscriptions the hook registered, by the layer ids it scoped each to. */
interface Recorder {
  clicks: {
    accepts: ((hit: FeatureHit) => boolean) | undefined;
    cb: (hit: FeatureHit) => void;
    detached: boolean;
    layerIds: string[];
  }[];
  hovers: string[][];
}

const fakeClient = (recorder: Recorder): MapClient =>
  ({
    onFeatureClick: (
      layerIds: string[],
      cb: (hit: FeatureHit) => void,
      options?: FeatureSubscriptionOptions,
    ) => {
      const entry = { accepts: options?.accepts, cb, detached: false, layerIds };
      recorder.clicks.push(entry);

      return () => {
        entry.detached = true;
      };
    },
    onFeatureHover: (layerIds: string[]) => {
      recorder.hovers.push(layerIds);

      return () => {};
    },
  }) as unknown as MapClient;

/**
 * Mounts the hook for `userId`, a write member of `writableOrgIds`, and hands back the store it
 * reads the open zone from, at dispatch time.
 */
const mountStudio = (
  userId: string,
  writableOrgIds: string[] = [],
  options: {
    itinerarySources?: readonly TileSource[];
    writeRefusal?: StudioOrganizations["writeRefusal"];
  } = {},
): { ctx: StudioToolContext; recorder: Recorder; ui: UiStoreApi } => {
  const ui = createUiStore();
  const ctx = {
    capabilities: new Set(),
    ui,
    viewer: createStaticViewer({ getUserId: () => userId }),
  } as unknown as StudioToolContext;
  const recorder: Recorder = { clicks: [], hovers: [] };
  const client = fakeClient(recorder);

  const { writeRefusal, ...selection } = options;
  renderHook(() => useStudioZoneSelection(client, selection), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus: stubBus, context: ctx, store: ui }}>
        <StudioOrganizationsProvider
          organizations={{ ...rosterWriting(writableOrgIds), writeRefusal }}
        >
          {children}
        </StudioOrganizationsProvider>
      </StudioProvider>
    ),
  });

  return { ctx, recorder, ui };
};

/** rosterWriting is a roster whose viewer writes to `writableOrgIds` and to nothing else. */
const rosterWriting = (writableOrgIds: readonly string[]): StudioOrganizations => ({
  isPersonalScope: (organizationId) => organizationId === null || organizationId === undefined,
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: null,
    options: [],
    writableOrgIds: new Set(writableOrgIds),
  },
});

/** Mounts the hook for `userId`, a write member of `writableOrgIds`. */
const mount = (userId: string, writableOrgIds: string[] = []): Recorder =>
  mountStudio(userId, writableOrgIds).recorder;

/** The verb the click on a zone feature carrying `properties` dispatched. */
const clickZone = (recorder: Recorder, properties: FeatureHit["properties"]): unknown => {
  recorder.clicks[0]?.cb({ id: null, properties: { id: ZONE_ID, ...properties } });

  return dispatch.mock.calls[0]?.[1];
};

beforeEach(() => {
  dispatch.mockClear();
  drawnItineraries.value = undefined;
});

test("clicks and hovers are scoped to every layer on `fills`, and never to a `points` one", () => {
  const recorder = mount("user-1");

  expect(recorder.clicks.map((click) => click.layerIds)).toEqual([
    ["zones/fills", "zones/fills-outline"],
  ]);
  expect(recorder.hovers).toEqual([["zones/fills", "zones/fills-outline"]]);
});

test("a zone of an organization the user writes to opens for editing", () => {
  const recorder = mount("user-1", ["org-alps"]);

  expect(clickZone(recorder, { created_by: "user-2", organization_id: "org-alps" })).toBe(
    "studio.zone.openForEdit",
  );
});

test("a PERSONAL zone, which carries no organization, is its creator's alone to edit", () => {
  // A personal zone's tile feature carries no `organization_id` at all, so no organization
  // role reaches it: a writer elsewhere opens it read-only, and its creator for editing.
  const other = mount("user-1", ["org-alps"]);
  expect(clickZone(other, { created_by: "user-2" })).toBe("studio.zone.openForView");

  dispatch.mockClear();
  const creator = mount("user-2", ["org-alps"]);
  expect(clickZone(creator, { created_by: "user-2" })).toBe("studio.zone.openForEdit");
});

test("a zone a writer in its organization clicks opens for editing, under the id the tile carries", () => {
  const { ctx, recorder } = mountStudio("user-1", ["org-other"]);

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-2", id: ZONE_ID, organization_id: "org-other" },
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.openForEdit", { zoneId: ZONE_ID });
});

test("an organization's zone its creator clicks opens read-only without a write role there", () => {
  // The organization keeps the zone: its creator, once they left it or read only there, holds
  // nothing more than any other reader.
  const { ctx, recorder } = mountStudio("user-1", ["org-alps"]);

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-other" },
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.openForView", { zoneId: ZONE_ID });
});

test("a zone the user may not edit opens read-only", () => {
  const { ctx, recorder } = mountStudio("user-2");

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-other" },
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.openForView", { zoneId: ZONE_ID });
});

/** A host's refusal: the personal space holds no zone, and `org-lapsed` takes none. */
const zoneScopeRefusal: StudioOrganizations["writeRefusal"] = (resource, organizationId) => {
  if (resource !== "zone") {
    return null;
  }

  if (organizationId == null) {
    return "personal";
  }

  return organizationId === "org-lapsed" ? "agreement" : null;
};

test("a zone whose scope takes no zone opens read-only, whoever may write to its organization", () => {
  // An organization whose agreement does not include Map Studio keeps its zones readable and
  // deletable: a writer there opens one for view, as a reader would.
  const { ctx, recorder } = mountStudio("user-1", ["org-lapsed"], {
    writeRefusal: zoneScopeRefusal,
  });

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-lapsed" },
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.openForView", { zoneId: ZONE_ID });
});

test("a personal zone opens read-only for its creator under a host whose personal space holds none", () => {
  const { ctx, recorder } = mountStudio("user-2", [], { writeRefusal: zoneScopeRefusal });

  recorder.clicks[0]?.cb({ id: null, properties: { created_by: "user-2", id: ZONE_ID } });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.openForView", { zoneId: ZONE_ID });
});

test("clicking the bound zone never re-arms a reshape where its scope takes no zone", () => {
  const { recorder, ui } = mountStudio("user-1", ["org-lapsed"], {
    writeRefusal: zoneScopeRefusal,
  });
  ui.getState().setActiveZone({ ...boundZone(), organization_id: "org-lapsed" });

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-lapsed" },
  });

  expect(dispatch).not.toHaveBeenCalled();
});

test("a click on a zone feature with no id is ignored", () => {
  const recorder = mount("user-1");

  recorder.clicks[0]?.cb({ id: null, properties: { created_by: "user-1" } });

  expect(dispatch).not.toHaveBeenCalled();
});

test("a numeric feature id never wins over the id the tile carries as a property", () => {
  // After a tile refresh the renderer may hand back a bare integer as the feature id. It is
  // never a zone id, and opening it answers not found.
  const { ctx, recorder } = mountStudio("user-1");

  recorder.clicks[0]?.cb({ id: 12, properties: { created_by: "user-1", id: ZONE_ID } });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.openForEdit", { zoneId: ZONE_ID });
});

test("a click that resolves only to a numeric id is dropped", () => {
  const recorder = mount("user-1");

  recorder.clicks[0]?.cb({ id: 12, properties: { created_by: "user-1" } });

  expect(dispatch).not.toHaveBeenCalled();
});

/** The zone a panel is bound to: a hand-drawn polygon `user-1` created in `org-other`. */
const boundZone = (overrides: Partial<Zone> = {}): Zone => ({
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
  id: ZONE_ID,
  is_private: false,
  level: "danger",
  mode: "polygon",
  name: "Test zone",
  organization_id: "org-other",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  ...overrides,
});

test("clicking the bound zone after leaving geometry editing re-arms its reshape in place", () => {
  // The state Escape leaves: the panel stays bound, the geometry engine is gone and the tile is
  // clickable again. The click resumes the reshape from the zone already loaded, with no
  // openForEdit to refetch and reframe it.
  const { ctx, recorder, ui } = mountStudio("user-1", ["org-other"]);
  const zone = boundZone();
  ui.getState().setActiveZone(zone);

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-other" },
  });

  expect(dispatch.mock.calls.map(([, name]) => name)).toEqual(["studio.zone.editBegin"]);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "danger",
    mode: "polygon",
    seedGeometry: zone.geojson.geometry,
    zoneId: ZONE_ID,
  });
});

test("clicking the bound zone re-arms nothing for its creator without a write role in its organization", () => {
  const { recorder, ui } = mountStudio("user-1");
  ui.getState().setActiveZone(boundZone());

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-other" },
  });

  expect(dispatch).not.toHaveBeenCalled();
});

test("clicking the bound read-only zone never re-arms", () => {
  const { recorder, ui } = mountStudio("user-2");
  ui.getState().setActiveZone(boundZone());

  recorder.clicks[0]?.cb({
    id: null,
    properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-other" },
  });

  expect(dispatch).not.toHaveBeenCalled();
});

test("clicking the bound zone never arms a reshape over a computed one", () => {
  // A computed zone's shape follows its stored query, and a hand reshape replaces that query for
  // good, so it is an explicit action in the panel and never a click.
  const { recorder, ui } = mountStudio("user-1", ["org-other"]);
  ui.getState().setActiveZone(
    boundZone({
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6, 45],
        range: 3600,
        range_type: "time",
      },
    }),
  );

  recorder.clicks[0]?.cb({ id: null, properties: { created_by: "user-1", id: ZONE_ID } });

  expect(dispatch).not.toHaveBeenCalled();
});

test("nothing is subscribed while an authoring engine is armed, and ending it brings the map back", () => {
  const ui = createUiStore();
  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });
  const ctx = { capabilities: new Set(), ui } as unknown as StudioToolContext;
  const recorder: Recorder = { clicks: [], hovers: [] };
  const client = fakeClient(recorder);

  renderHook(() => useStudioZoneSelection(client), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus: stubBus, context: ctx, store: ui }}>{children}</StudioProvider>
    ),
  });

  // An edit owns the map for its whole duration: a zone under the pointer shows no cursor and
  // swallows no click.
  expect(recorder.clicks).toEqual([]);
  expect(recorder.hovers).toEqual([]);

  act(() => {
    ui.getState().cancelSegmentEdit();
  });

  expect(recorder.clicks).toHaveLength(1);
  expect(recorder.hovers).toHaveLength(1);
});

/** UnderPointer is one feature under a click: the layer it is drawn on and what the client reports. */
interface UnderPointer {
  readonly hit: FeatureHit;
  readonly layerId: string;
}

/**
 * pressAt delivers one click the way the map client does: `features` are what the renderer finds
 * under the point, topmost first, and each subscription hears the first one drawn on its own
 * layers, or nothing when none is.
 */
const pressAt = (recorder: Recorder, features: readonly UnderPointer[]): void => {
  for (const click of recorder.clicks) {
    const feature = features.find((drawn) => click.layerIds.includes(drawn.layerId));
    if (feature !== undefined) {
      click.cb(feature.hit);
    }
  }
};

/** The zone's own feature under a click, as its tile states an editable one for `user-1`. */
const zoneUnderPointer: UnderPointer = {
  hit: { id: null, properties: { created_by: "user-1", id: ZONE_ID } },
  layerId: "zones/fills",
};

/** drawItinerary states the manifest's itinerary layers: the lines, and the markers over them. */
const drawItinerary = (): void => {
  drawnItineraries.value = {
    sources: [
      {
        layers: [
          { id: "itinerary-lines", source_layer: "itinerary_lines" },
          { id: "itinerary-points", source_layer: "itinerary_points" },
        ],
      },
    ],
  };
};

test.each([
  [
    "a line",
    {
      hit: { id: null, properties: { itinerary_id: "itin-1", segment_id: "seg-1" } },
      layerId: "itinerary-lines",
    },
  ],
  [
    "a marker",
    {
      hit: { id: null, properties: { itinerary_id: "itin-1", waypoint_id: "wp-1" } },
      layerId: "itinerary-points",
    },
  ],
  [
    "a start flag",
    {
      hit: { id: null, properties: { itinerary_id: "itin-1", marker_role: "start" } },
      layerId: "itinerary-points",
    },
  ],
] as const)(
  "a click whose topmost feature is %s of an itinerary, drawn over a zone, is left to the itinerary's reading",
  (_label, itineraryFeature) => {
    drawItinerary();
    const recorder = mount("user-1");

    // The line runs inside the zone: the renderer finds both, the itinerary's feature on top.
    pressAt(recorder, [itineraryFeature, zoneUnderPointer]);

    // One click is one feature, the topmost under the point. The zone opens nothing beside the
    // segment's selection and its edit.
    expect(dispatch).not.toHaveBeenCalled();
  },
);

test("a click on a zone with no feature of an itinerary over it opens the zone, beside a drawn itinerary", () => {
  drawItinerary();
  const recorder = mount("user-1");

  pressAt(recorder, [zoneUnderPointer]);

  expect(dispatch.mock.calls.map(([, name]) => name)).toEqual(["studio.zone.openForEdit"]);
});

test("the pointer over a zone is the zones' own affordance, whatever else the click reads", () => {
  drawItinerary();
  const recorder = mount("user-1");

  expect(recorder.hovers).toEqual([["zones/fills", "zones/fills-outline"]]);
});

test("a click on a line of an itinerary drawn from sources of its own, over a zone, is left to the itinerary", () => {
  // The manifest's itinerary layers are not the ones a scoped surface draws from: the hit-test
  // reads the layers the itinerary is drawn on, which the surface states.
  drawItinerary();
  const scoped: TileSource[] = [
    {
      layers: [{ id: "scoped-lines", source_layer: "itinerary_lines" }],
    } as unknown as TileSource,
  ];
  const { recorder } = mountStudio("user-1", [], { itinerarySources: scoped });

  pressAt(recorder, [
    {
      hit: { id: null, properties: { itinerary_id: "itin-1", segment_id: "seg-1" } },
      layerId: "scoped-lines",
    },
    zoneUnderPointer,
  ]);

  expect(dispatch).not.toHaveBeenCalled();
});

/** The click subscriptions still standing. */
const liveClicks = (recorder: Recorder) => recorder.clicks.filter((click) => !click.detached);

test("with an itinerary open, no zone answers the pointer", () => {
  const { recorder, ui } = mountStudio("user-1", ["org-other"]);
  expect(liveClicks(recorder)).toHaveLength(1);

  act(() => {
    ui.getState().setActiveItinerary({ ...makeItineraryFixture(), segments: [], waypoints: [] });
  });

  // What is open owns the map: a zone under the pointer neither shows the cursor nor opens.
  expect(liveClicks(recorder)).toEqual([]);
});

test("with a zone open, it alone answers, and only where a click resumes its reshape", () => {
  const { recorder, ui } = mountStudio("user-1", ["org-other"]);
  drawnItineraries.value = undefined;

  act(() => {
    ui.getState().setActiveZone(boundZone());
  });

  const [click] = liveClicks(recorder);
  // Over the zones alone: no itinerary's line takes part in the hit-test while a zone is open.
  expect(click?.layerIds).toEqual(["zones/fills", "zones/fills-outline"]);
  const open = { id: null, properties: { created_by: "user-1", id: ZONE_ID } };
  const other = {
    id: null,
    properties: { created_by: "user-1", id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" },
  };
  expect(click?.accepts?.(open)).toBe(true);
  expect(click?.accepts?.(other)).toBe(false);
});

test("with a read-only zone open, no zone answers, since there is no reshape to resume", () => {
  const { recorder, ui } = mountStudio("user-2");

  act(() => {
    ui.getState().setActiveZone(boundZone());
  });

  const [click] = liveClicks(recorder);
  expect(click?.accepts?.({ id: null, properties: { id: ZONE_ID } })).toBe(false);
});

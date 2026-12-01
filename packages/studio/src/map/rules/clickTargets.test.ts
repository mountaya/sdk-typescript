import type { Geometry, Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import type { TileSchema } from "@mountaya/client";
import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
  roadAccessIconLayerIdOf,
} from "@mountaya/elements/layers";
import type { FeatureHit } from "@mountaya/elements/map-client";

import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import type { Zone } from "../../rules/types.js";
import {
  drawnByItinerary,
  itineraryClickTarget,
  itineraryLayerIdsOf,
  itineraryTileFeature,
  mapInteractionScope,
  zoneClickTarget,
} from "./clickTargets.js";

const ITINERARY_ID = "itin-open";

/** segment builds a freehand segment of the open itinerary over a two-point line. */
const segment = (id: string): ItinerarySegment => {
  const coordinates: Position[] = [
    [6, 45],
    [6.01, 45],
  ];
  const geojson: Geometry = {
    geometries: [{ coordinates, type: "LineString" }],
    type: "GeometryCollection",
  };

  return {
    altitude_max: null,
    altitude_min: null,
    ascent: null,
    color: null,
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    descent: null,
    description: null,
    distance: null,
    duration: null,
    geojson,
    gradient_max: null,
    gradient_min: null,
    group_id: null,
    id,
    itinerary_id: ITINERARY_ID,
    mode: "linestring",
    name: id,
    position: 0,
    revision: 1,
    road_access_info: null,
    slope_info: [],
    speed: null,
    speed_info: [],
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    way_type_info: [],
  };
};

/** itinerary builds the open itinerary over the given chain. */
const itinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: ITINERARY_ID,
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/** studio builds a store with one itinerary open, holding the segment `seg-1`. */
const studio = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary([segment("seg-1")]));

  return ui;
};

describe("itineraryClickTarget, read as a segment", () => {
  test("a segment of the open itinerary is selected and opened for editing", () => {
    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      studio().getState(),
      false,
    );

    expect(target).toEqual({ edit: true, kind: "segment", segmentId: "seg-1" });
  });

  test("a feature whose only id is the tile's numeric one is aimed at no segment and no waypoint", () => {
    // A vector tile's own feature id is a number, which no id of an itinerary is.
    const state = studio().getState();
    const hit: FeatureHit = { id: 17, properties: {} };

    expect(itineraryClickTarget("segment", hit, state, false)).toBeNull();
    expect(itineraryClickTarget("waypoint", hit, state, false)).toBeNull();
  });

  test("a line as the tiles state it, with `segment_id` and no feature id, aims at its segment", () => {
    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      studio().getState(),
      false,
    );

    expect(target).toEqual({ edit: true, kind: "segment", segmentId: "seg-1" });
  });

  test("the `segment_id` attribute alone names the segment, and an empty one or one that is no string names none", () => {
    const state = studio().getState();
    const read = (hit: FeatureHit) => itineraryClickTarget("segment", hit, state, false);

    expect(
      read({ id: 7, properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } }),
    ).toEqual({
      edit: true,
      kind: "segment",
      segmentId: "seg-1",
    });
    expect(
      read({ id: "seg-1", properties: { itinerary_id: ITINERARY_ID, segment_id: "" } }),
    ).toBeNull();
    // An attribute that is no string is no id: the tiles state a segment's id as text.
    expect(
      read({ id: "seg-1", properties: { itinerary_id: ITINERARY_ID, segment_id: 7 } }),
    ).toBeNull();
  });

  test("a feature with neither a `segment_id` nor a feature id is aimed at no segment", () => {
    const state = studio().getState();

    // A marker and a start or end flag are features of the same tiles and draw no segment.
    const others: FeatureHit["properties"][] = [
      {},
      { waypoint_id: "wp-1" },
      { itinerary_id: ITINERARY_ID },
    ];
    for (const properties of others) {
      expect(itineraryClickTarget("segment", { properties }, state, false)).toBeNull();
    }
  });

  test.each(["import", "suggest"] as const)(
    "behind a showing %s surface, a segment is selected and never edited",
    (surface) => {
      const ui = studio();
      if (surface === "import") {
        ui.getState().openImport("gpx");
      } else {
        ui.getState().openSuggest();
      }
      ui.getState().setOpenContent(surface);

      const target = itineraryClickTarget(
        "segment",
        { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
        ui.getState(),
        false,
      );

      // `studio.itinerary.segment.editBegin` refuses the itinerary behind the surface.
      expect(target).toEqual({ edit: false, kind: "segment", segmentId: "seg-1" });
    },
  );

  test("a draft surface that is closed, or names no session, leaves the edit open", () => {
    const closed = studio();
    closed.getState().openImport("gpx");
    closed.getState().setOpenContent(null);

    const unstaged = studio();
    unstaged.getState().setOpenContent("suggest");

    for (const ui of [closed, unstaged]) {
      expect(
        itineraryClickTarget(
          "segment",
          { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
          ui.getState(),
          false,
        ),
      ).toEqual({ edit: true, kind: "segment", segmentId: "seg-1" });
    }
  });

  test("a segment the open itinerary does not hold is selected and never edited", () => {
    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-elsewhere" } },
      studio().getState(),
      false,
    );

    expect(target).toEqual({ edit: false, kind: "segment", segmentId: "seg-elsewhere" });
  });

  test("a segment of another itinerary selects nothing: the click opens that itinerary alone", () => {
    const hit = { properties: { itinerary_id: "itin-other", segment_id: "seg-9" } };
    const state = studio().getState();

    expect(itineraryClickTarget("segment", hit, state, false)).toBeNull();
    expect(itineraryClickTarget("itinerary", hit, state, false)).toEqual({
      itineraryId: "itin-other",
      kind: "itinerary",
    });
  });

  test("with no itinerary open, a segment selects nothing and the click opens its itinerary", () => {
    // Picking the itinerary from a list opens it with nothing selected, and a click on its line
    // is the same gesture: a selection made first would survive the open and dim every marker
    // but the clicked leg's.
    const hit = { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } };
    const state = createUiStore().getState();

    expect(itineraryClickTarget("segment", hit, state, false)).toBeNull();
    expect(itineraryClickTarget("itinerary", hit, state, false)).toEqual({
      itineraryId: ITINERARY_ID,
      kind: "itinerary",
    });
  });

  test("a read-only surface selects a segment of any itinerary it shows", () => {
    expect(
      itineraryClickTarget(
        "segment",
        { properties: { itinerary_id: "itin-other", segment_id: "seg-9" } },
        createUiStore().getState(),
        true,
      ),
    ).toEqual({ edit: false, kind: "segment", segmentId: "seg-9" });
  });

  test("a read-only surface selects and never edits", () => {
    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      studio().getState(),
      true,
    );

    expect(target).toEqual({ edit: false, kind: "segment", segmentId: "seg-1" });
  });

  test("a segment a collaborator holds is selected and never edited", () => {
    const ui = studio();
    ui.getState().collabSetLock(
      { id: ITINERARY_ID, kind: "itineraries" },
      "segment",
      "seg-1",
      "peer-1",
    );

    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      ui.getState(),
      false,
    );

    expect(target).toEqual({ edit: false, kind: "segment", segmentId: "seg-1" });
  });

  test("a lock on another segment, or on another itinerary, leaves the edit open", () => {
    const ui = studio();
    ui.getState().collabSetLock(
      { id: ITINERARY_ID, kind: "itineraries" },
      "segment",
      "seg-2",
      "peer-1",
    );
    ui.getState().collabSetLock(
      { id: "itin-other", kind: "itineraries" },
      "segment",
      "seg-1",
      "peer-1",
    );
    ui.getState().collabSetLock(
      { id: ITINERARY_ID, kind: "itineraries" },
      "waypoint",
      "seg-1",
      "peer-1",
    );

    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      ui.getState(),
      false,
    );

    expect(target).toEqual({ edit: true, kind: "segment", segmentId: "seg-1" });
  });

  test("while an agent run drives, a segment is selected and never edited", () => {
    const ui = studio();
    ui.getState().setAgentDriving(true);

    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      ui.getState(),
      false,
    );

    expect(target).toEqual({ edit: false, kind: "segment", segmentId: "seg-1" });
  });

  test("while a split point is being picked, the click belongs to the pick", () => {
    const ui = studio();
    ui.getState().setSegmentSplitPick({ itineraryId: ITINERARY_ID, segmentId: "seg-1" });

    const target = itineraryClickTarget(
      "segment",
      { properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } },
      ui.getState(),
      false,
    );

    expect(target).toEqual({ edit: false, kind: "segment", segmentId: "seg-1" });
  });
});

describe("itineraryClickTarget, read as a waypoint", () => {
  test("a marker of the open itinerary is selected and its details open", () => {
    const target = itineraryClickTarget(
      "waypoint",
      { properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-1" } },
      studio().getState(),
      false,
    );

    expect(target).toEqual({ details: true, kind: "waypoint", waypointId: "wp-1" });
  });

  test("the `waypoint_id` attribute alone names the waypoint, never the feature id", () => {
    const state = studio().getState();
    const read = (hit: FeatureHit) => itineraryClickTarget("waypoint", hit, state, false);

    expect(
      read({ id: 7, properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-1" } }),
    ).toMatchObject({
      waypointId: "wp-1",
    });
    expect(read({ id: 7, properties: {} })).toBeNull();
    expect(
      read({ id: "wp-2", properties: { itinerary_id: ITINERARY_ID, waypoint_id: "" } }),
    ).toBeNull();
    expect(
      read({ id: "wp-3", properties: { itinerary_id: ITINERARY_ID, waypoint_id: 12 } }),
    ).toBeNull();
  });

  test("a feature naming no waypoint is aimed at none", () => {
    const target = itineraryClickTarget(
      "waypoint",
      { properties: { itinerary_id: ITINERARY_ID } },
      studio().getState(),
      false,
    );

    expect(target).toBeNull();
  });

  test("another itinerary's marker selects nothing: the click opens that itinerary alone", () => {
    const target = itineraryClickTarget(
      "waypoint",
      { properties: { itinerary_id: "itin-other", waypoint_id: "wp-9" } },
      studio().getState(),
      false,
    );

    expect(target).toBeNull();
  });

  test("with no itinerary open, no marker is selected, whatever the marker carries", () => {
    // The details are read out of the open itinerary, and a selection made before it opened
    // would narrow the map's emphasis to one marker. With none open the click opens the
    // itinerary and nothing more, and a marker that names no itinerary opens none either.
    const state = createUiStore().getState();
    const read = (properties: FeatureHit["properties"]) =>
      itineraryClickTarget("waypoint", { properties }, state, false);

    expect(read({ waypoint_id: "wp-1" })).toBeNull();
    expect(read({ itinerary_id: ITINERARY_ID, waypoint_id: "wp-1" })).toBeNull();
  });

  test("a read-only surface selects another itinerary's marker, with its details closed", () => {
    expect(
      itineraryClickTarget(
        "waypoint",
        { properties: { itinerary_id: "itin-other", waypoint_id: "wp-9" } },
        studio().getState(),
        true,
      ),
    ).toEqual({ details: false, kind: "waypoint", waypointId: "wp-9" });
  });

  test("a read-only surface still opens the details, which are a read", () => {
    const target = itineraryClickTarget(
      "waypoint",
      { properties: { itinerary_id: ITINERARY_ID, waypoint_id: "wp-1" } },
      studio().getState(),
      true,
    );

    expect(target).toEqual({ details: true, kind: "waypoint", waypointId: "wp-1" });
  });
});

describe("itineraryClickTarget, on a restricted stretch's warning icon", () => {
  /** icon is the hit of a warning icon on `seg-1`, of the given itinerary and kind. */
  const icon = (
    kind: string | number | null,
    itineraryId = ITINERARY_ID,
  ): Pick<FeatureHit, "properties" | "sourceLayer"> => ({
    properties: { itinerary_id: itineraryId, kind, segment_id: "seg-1" },
    sourceLayer: ITINERARY_RESTRICTION_SOURCE_LAYER,
  });

  test("an icon of the open itinerary tells about its stretch", () => {
    expect(itineraryClickTarget("roadAccess", icon("private"), studio().getState(), false)).toEqual(
      {
        kind: "roadAccess",
        stretch: { itineraryId: ITINERARY_ID, kind: "private", segmentId: "seg-1" },
      },
    );
  });

  test("the icon selects the segment it lies on and never opens it for editing", () => {
    // The same segment a line of it opens for editing: the icon is a warning to read.
    expect(itineraryClickTarget("segment", icon("private"), studio().getState(), false)).toEqual({
      edit: false,
      kind: "segment",
      segmentId: "seg-1",
    });
  });

  test("a kind the vocabulary does not name tells about a restricted way, as the map draws it", () => {
    for (const stated of ["military", "", 3, null]) {
      expect(
        itineraryClickTarget("roadAccess", icon(stated), studio().getState(), false),
      ).toMatchObject({ stretch: { kind: "restricted" } });
    }
  });

  test("a closed itinerary's icon tells nothing: the click opens that itinerary", () => {
    const other = icon("forbidden", "itin-other");

    expect(itineraryClickTarget("roadAccess", other, studio().getState(), false)).toBeNull();
    expect(itineraryClickTarget("itinerary", other, studio().getState(), false)).toEqual({
      itineraryId: "itin-other",
      kind: "itinerary",
    });
  });

  test("a read-only surface tells about the stretch of any itinerary it shows", () => {
    expect(
      itineraryClickTarget(
        "roadAccess",
        icon("permit", "itin-other"),
        createUiStore().getState(),
        true,
      ),
    ).toEqual({
      kind: "roadAccess",
      stretch: { itineraryId: "itin-other", kind: "permit", segmentId: "seg-1" },
    });
  });

  test("a line or a marker is no stretch, whatever it states", () => {
    const line = {
      properties: { itinerary_id: ITINERARY_ID, kind: "private", segment_id: "seg-1" },
      sourceLayer: ITINERARY_LINE_SOURCE_LAYER,
    };

    expect(itineraryClickTarget("roadAccess", line, studio().getState(), false)).toBeNull();
    // The line keeps opening its segment for editing.
    expect(itineraryClickTarget("segment", line, studio().getState(), false)).toMatchObject({
      edit: true,
    });
  });

  test("an icon that names no segment or no itinerary tells nothing", () => {
    const state = studio().getState();

    expect(
      itineraryClickTarget(
        "roadAccess",
        {
          properties: { itinerary_id: ITINERARY_ID, kind: "private" },
          sourceLayer: ITINERARY_RESTRICTION_SOURCE_LAYER,
        },
        state,
        false,
      ),
    ).toBeNull();
    expect(
      itineraryClickTarget(
        "roadAccess",
        {
          properties: { kind: "private", segment_id: "seg-1" },
          sourceLayer: ITINERARY_RESTRICTION_SOURCE_LAYER,
        },
        state,
        true,
      ),
    ).toBeNull();
  });
});

describe("itineraryClickTarget, read as an itinerary", () => {
  test("another itinerary's geometry opens that itinerary", () => {
    const target = itineraryClickTarget(
      "itinerary",
      { properties: { itinerary_id: "itin-other" } },
      studio().getState(),
      false,
    );

    expect(target).toEqual({ itineraryId: "itin-other", kind: "itinerary" });
  });

  test("with no itinerary open, any itinerary's geometry opens it", () => {
    const target = itineraryClickTarget(
      "itinerary",
      { properties: { itinerary_id: ITINERARY_ID } },
      createUiStore().getState(),
      false,
    );

    expect(target).toEqual({ itineraryId: ITINERARY_ID, kind: "itinerary" });
  });

  test("the open itinerary's own geometry opens nothing", () => {
    const target = itineraryClickTarget(
      "itinerary",
      { properties: { itinerary_id: ITINERARY_ID } },
      studio().getState(),
      false,
    );

    expect(target).toBeNull();
  });

  test("a feature carrying no itinerary id opens nothing", () => {
    const state = studio().getState();

    const unnamed: FeatureHit["properties"][] = [
      {},
      { itinerary_id: "" },
      { itinerary_id: 12 },
      { itinerary_id: null },
    ];

    for (const properties of unnamed) {
      expect(itineraryClickTarget("itinerary", { properties }, state, false)).toBeNull();
    }
  });

  test("a read-only surface opens no other itinerary", () => {
    const target = itineraryClickTarget(
      "itinerary",
      { properties: { itinerary_id: "itin-other" } },
      studio().getState(),
      true,
    );

    expect(target).toBeNull();
  });
});

const ZONE_ID = "6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6f";
const OTHER_ZONE_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

/** zone builds the zone a panel is open for: a hand-drawn polygon `user-1` created in `org-1`. */
const zone = (overrides: Partial<Zone> = {}): Zone => ({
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
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  ...overrides,
});

const noOrganizations: ReadonlySet<string> = new Set();

/** The organizations of a viewer who writes to `org-1`, where {@link zone} is kept. */
const writesOrg1: ReadonlySet<string> = new Set(["org-1"]);

describe("zoneClickTarget, on a zone that is not open", () => {
  test("an organization's zone its creator clicks opens for viewing without a write role there", () => {
    // The organization keeps its zone: a creator who left it, or whose role there reads only,
    // holds nothing more than any other reader.
    const target = zoneClickTarget(
      { id: null, properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-1" } },
      null,
      "user-1",
      new Set(["org-2"]),
    );

    expect(target).toEqual({ kind: "view", zoneId: ZONE_ID });
  });

  test("an organization's zone its creator clicks opens for editing with a write role there", () => {
    const target = zoneClickTarget(
      { id: null, properties: { created_by: "user-1", id: ZONE_ID, organization_id: "org-1" } },
      null,
      "user-1",
      writesOrg1,
    );

    expect(target).toEqual({ kind: "edit", zoneId: ZONE_ID });
  });

  test("a zone of an organization the viewer writes to opens for editing", () => {
    const target = zoneClickTarget(
      { id: null, properties: { created_by: "user-2", id: ZONE_ID, organization_id: "org-1" } },
      null,
      "user-1",
      new Set(["org-1"]),
    );

    expect(target).toEqual({ kind: "edit", zoneId: ZONE_ID });
  });

  test("a zone the viewer may not edit opens for viewing", () => {
    const target = zoneClickTarget(
      { id: null, properties: { created_by: "user-2", id: ZONE_ID, organization_id: "org-2" } },
      null,
      "user-1",
      new Set(["org-1"]),
    );

    expect(target).toEqual({ kind: "view", zoneId: ZONE_ID });
  });

  test("a personal zone, which carries no organization, is its creator's alone to edit", () => {
    const personal = { created_by: "user-2", id: ZONE_ID };

    expect(
      zoneClickTarget({ id: null, properties: personal }, null, "user-1", new Set(["org-1"])),
    ).toEqual({ kind: "view", zoneId: ZONE_ID });
    expect(
      zoneClickTarget({ id: null, properties: personal }, null, "user-2", noOrganizations),
    ).toEqual({ kind: "edit", zoneId: ZONE_ID });
  });

  test("a viewer with no identity yet opens every zone for viewing", () => {
    const target = zoneClickTarget(
      { id: null, properties: { id: ZONE_ID } },
      null,
      null,
      noOrganizations,
    );

    expect(target).toEqual({ kind: "view", zoneId: ZONE_ID });
  });

  test("the id attribute wins over a numeric feature id", () => {
    const target = zoneClickTarget(
      { id: 12, properties: { created_by: "user-1", id: ZONE_ID } },
      null,
      "user-1",
      noOrganizations,
    );

    expect(target).toEqual({ kind: "edit", zoneId: ZONE_ID });
  });

  test("a feature id shaped like a zone id answers where the attribute is absent", () => {
    const target = zoneClickTarget(
      { id: ZONE_ID, properties: {} },
      null,
      "user-1",
      noOrganizations,
    );

    expect(target).toEqual({ kind: "view", zoneId: ZONE_ID });
  });

  test("a click that resolves to no zone id opens nothing", () => {
    const unresolved: FeatureHit[] = [
      { id: null, properties: {} },
      { id: 12, properties: {} },
      { id: "12", properties: {} },
      { id: null, properties: { id: 12 } },
      { id: ZONE_ID, properties: { id: "not-a-zone-id" } },
    ];

    for (const hit of unresolved) {
      expect(zoneClickTarget(hit, null, "user-1", noOrganizations), JSON.stringify(hit)).toBeNull();
    }
  });

  test("another zone being open changes nothing for this one", () => {
    const target = zoneClickTarget(
      { id: null, properties: { created_by: "user-1", id: OTHER_ZONE_ID } },
      zone(),
      "user-1",
      noOrganizations,
    );

    expect(target).toEqual({ kind: "edit", zoneId: OTHER_ZONE_ID });
  });
});

describe("zoneClickTarget, on the zone that is open", () => {
  const hit = { id: null, properties: { id: ZONE_ID } };

  test("an editable hand-drawn zone resumes its reshape in place, seeded from what is loaded", () => {
    const open = zone();
    const target = zoneClickTarget(hit, open, "user-1", writesOrg1);

    expect(target).toEqual({
      input: {
        intent: "edit",
        level: "danger",
        mode: "polygon",
        seedGeometry: open.geojson.geometry,
        zoneId: ZONE_ID,
      },
      kind: "reshape",
    });
  });

  test("the grant is read off the loaded zone, never off the tile", () => {
    // The tile says the viewer created it and the loaded zone says otherwise: the loaded zone is
    // the canonical record.
    const target = zoneClickTarget(
      { id: null, properties: { created_by: "user-1", id: ZONE_ID } },
      zone({ created_by: { id: "user-2" }, organization_id: null }),
      "user-1",
      noOrganizations,
    );

    expect(target).toBeNull();
  });

  test("its creator resumes nothing without a write role in the zone's organization", () => {
    // The loaded zone is kept by `org-1`, where the viewer who created it holds no write role.
    expect(zoneClickTarget(hit, zone(), "user-1", noOrganizations)).toBeNull();
  });

  test("a member who may write to the zone's organization resumes its reshape", () => {
    const target = zoneClickTarget(
      hit,
      zone({ created_by: { id: "user-2" } }),
      "user-1",
      new Set(["org-1"]),
    );

    expect(target?.kind).toBe("reshape");
  });

  test("a zone the viewer may not edit stays as it is", () => {
    const target = zoneClickTarget(
      hit,
      zone({ created_by: { id: "user-2" } }),
      "user-1",
      noOrganizations,
    );

    expect(target).toBeNull();
  });

  test("an open zone whose geometry is no polygon is never reshaped by a click", () => {
    // The wire declares a polygon, so the compiler refuses the literal of a zone saved as a bare
    // point. It is read here as a response short of that contract arrives: held to naming its
    // id and its geometry, and to nothing about the geometry's kind.
    const received: unknown = {
      ...zone(),
      geojson: {
        geometry: { coordinates: [6, 45], type: "Point" },
        properties: {},
        type: "Feature",
      },
    };
    const isZone = (value: unknown): value is Zone =>
      typeof value === "object" && value !== null && "id" in value && "geojson" in value;
    if (!isZone(received)) {
      throw new Error("The fixture is no zone: it names no id or no geometry.");
    }

    // A point has no ring for a draw to seed, so the click of a writer resumes nothing.
    expect(zoneClickTarget(hit, received, "user-1", writesOrg1)).toBeNull();
  });

  test("a computed zone is never reshaped by a click", () => {
    const target = zoneClickTarget(
      hit,
      zone({
        source: {
          activity: "hiking-and-trail",
          kind: "isochrones",
          location: [6, 45],
          range: 3600,
          range_type: "time",
        },
      }),
      "user-1",
      writesOrg1,
    );

    expect(target).toBeNull();
  });
});

describe("itineraryTileFeature", () => {
  test("reads a marker by its `waypoint_id` and a line by its `segment_id`", () => {
    expect(itineraryTileFeature({ properties: { waypoint_id: "wp-1" } })).toEqual({
      id: "wp-1",
      kind: "waypoint",
    });
    expect(
      itineraryTileFeature({ properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } }),
    ).toEqual({
      id: "seg-1",
      kind: "segment",
    });
  });

  test("a flag, an empty attribute and an attribute that is no string draw nothing", () => {
    expect(itineraryTileFeature({ properties: { itinerary_id: ITINERARY_ID } })).toBeNull();
    expect(
      itineraryTileFeature({ properties: { itinerary_id: ITINERARY_ID, segment_id: "" } }),
    ).toBeNull();
    expect(itineraryTileFeature({ properties: { waypoint_id: 7 } })).toBeNull();
  });
});

describe("drawnByItinerary", () => {
  test("a line, a marker and a flag are the itinerary's, and a zone's feature is not", () => {
    expect(
      drawnByItinerary({ properties: { itinerary_id: ITINERARY_ID, segment_id: "seg-1" } }),
    ).toBe(true);
    expect(drawnByItinerary({ properties: { waypoint_id: "wp-1" } })).toBe(true);
    expect(drawnByItinerary({ properties: { itinerary_id: "itin-1", marker_role: "end" } })).toBe(
      true,
    );

    // A zone states its own id, its creator and its organization, and names no itinerary.
    expect(
      drawnByItinerary({
        properties: { created_by: "user-1", id: "zone-1", organization_id: "org-1" },
      }),
    ).toBe(false);
    // A feature id is no attribute, and an attribute stated empty names no itinerary.
    const byFeatureId: FeatureHit = { id: "seg-1", properties: {} };
    const emptyItinerary: FeatureHit = { id: 7, properties: { itinerary_id: "" } };
    expect(drawnByItinerary(byFeatureId)).toBe(false);
    expect(drawnByItinerary(emptyItinerary)).toBe(false);
  });
});

describe("itineraryLayerIdsOf", () => {
  /** sourceOf is a vector source drawing each layer from the source layer paired with it. */
  const sourceOf = (id: string, layers: [string, string][]): TileSchema.TileSource => ({
    id,
    layers: layers.map(([layerId, sourceLayer]) => ({
      id: layerId,
      key: layerId,
      layout: null,
      paint: {},
      source_layer: sourceLayer,
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    })),
    tiles: [`https://tiles.example/${id}/{z}/{x}/{y}.pbf`],
    type: "vector",
    zoom_max: 14,
    zoom_min: 0,
  });

  test("finds the layers that draw an itinerary by their source layer, lines, markers, then warning icons", () => {
    const a = sourceOf("a", [
      ["a/points", ITINERARY_POINT_SOURCE_LAYER],
      ["a/lines", ITINERARY_LINE_SOURCE_LAYER],
      ["a/fills", "fills"],
    ]);
    const b = sourceOf("b", [["b/lines", ITINERARY_LINE_SOURCE_LAYER]]);

    // Each source's restricted stretches are drawn by the map beside its line, on a layer no
    // specification declares, and their icons answer a click like the line and the markers do.
    expect(itineraryLayerIdsOf([a, b])).toEqual([
      "a/lines",
      "b/lines",
      "a/points",
      roadAccessIconLayerIdOf(a),
      roadAccessIconLayerIdOf(b),
    ]);
    expect(itineraryLayerIdsOf([])).toEqual([]);
  });

  test("a source that draws no itinerary line answers no warning icon either", () => {
    expect(itineraryLayerIdsOf([sourceOf("z", [["z/fills", "fills"]])])).toEqual([]);
  });
});

describe("mapInteractionScope", () => {
  const nothingOpen = {
    activeItinerary: null,
    activeZone: null,
    segmentEditSession: null,
    waypointEditSession: null,
    zoneEditSession: null,
  };

  test("with nothing open, everything on the map answers", () => {
    expect(mapInteractionScope(nothingOpen)).toBe("free");
  });

  test("an open itinerary keeps every other itinerary and zone off the pointer", () => {
    expect(mapInteractionScope(studio().getState())).toBe("itinerary");
  });

  test("an open zone answers alone, even when an itinerary is open behind it", () => {
    const store = studio();
    store.setState({ activeZone: zone() });

    expect(mapInteractionScope(store.getState())).toBe("zone");
  });

  test("an edit in progress locks the map, whatever is open", () => {
    const store = studio();
    store.getState().beginSegmentEdit({
      mode: "linestring",
      segmentId: "seg-1",
      seedVias: [
        [6, 45],
        [6.01, 45],
      ],
    });

    expect(mapInteractionScope(store.getState())).toBe("locked");
  });
});

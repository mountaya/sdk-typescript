import type { LineString, Polygon } from "geojson";
import { describe, expect, test } from "vitest";

import type { ItinerarySegment, RestSchema } from "@mountaya/client";
import { ENRICHMENT_CATEGORY_SLUG } from "@mountaya/elements/layers";

import { makeItinerary, makeSegment } from "../../../test/itineraryTestHelpers.js";
import { type CollabPeerDraft, collabPeerColor } from "../../collab/stores/collab.js";
import { type ItineraryDraft, itineraryDraftSchema } from "../../itinerary/rules/import.js";
import {
  draftToPreviewRender,
  itineraryExclusions,
  itineraryToPreviewRender,
  type PreviewGlyphs,
  zoneBandsToPreviewRender,
} from "../../itinerary/rules/previewRender.js";
import type { SuggestionCandidate } from "../../itinerary/rules/suggest.js";
import {
  type SuggestionPreviewInputs,
  suggestionPreviewRender,
} from "../../itinerary/rules/suggestionPreview.js";
import { POIS_OVERLAY_SLUG } from "../../layers/rules/layers.js";
import type { ZonePreview } from "../../zones/stores/zoneEdit.js";
import {
  activeSegmentLines,
  type PreviewProjectionInput,
  peerDraftGhosts,
  permittedClassicOverlay,
  permittedEnrichmentOverlays,
  poiLayerVisibility,
  previewProjection,
  resolveDemUrl,
  timestampedSources,
  ZONE_TIME_REFERENCE_INTERVAL_MS,
  zoneTimeReferenceSeconds,
} from "./mapProjection.js";

/**
 * What a studio's state puts on its map, decided without a map. Each rule has a binding in
 * `@mountaya/studio-react/map` whose suite drives the same decision through a recording client.
 */

type CategoryOverlays = RestSchema.CategoryOverlays;
type Layers = RestSchema.Layers;
type Overlay = RestSchema.Overlay;
type TileLayer = RestSchema.TileLayer;
type TileSource = RestSchema.TileSource;

/** A manifest entry's names in no language, which no rule here reads. */
const noLocales: RestSchema.Locales = {
  de: null,
  en: null,
  es: null,
  fr: null,
  it: null,
  ja: null,
  zh: null,
};

/** tileLayer builds a render layer with the id and the grouping key the rules read. */
const tileLayer = (id: string, key: string): TileLayer => ({
  id,
  key,
  layout: null,
  paint: null,
  source_layer: key,
  type: "circle",
  zoom_max: 14,
  zoom_min: 0,
});

/** tileSource builds a tile source carrying the given tile urls and render layers. */
const tileSource = (id: string, tiles: string[], layers: TileLayer[] = []): TileSource => ({
  id,
  layers,
  tiles,
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/** The parts of an overlay a case sets, the rest taking the manifest's plainest values. */
interface OverlayParts {
  sources?: TileSource[];
  timestamped?: boolean;
}

/** overlay builds a manifest overlay under `slug`. */
const overlay = (slug: string, parts: OverlayParts = {}): Overlay => ({
  capabilities: {
    client: { timestamp: false },
    server: { timestamp: parts.timestamped ?? false },
  },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales: noLocales,
  slug,
  sources: parts.sources ?? [],
});

/** category groups overlays under a category slug. */
const category = (slug: string, children: Overlay[]): CategoryOverlays => ({
  children,
  id: `category-${slug}`,
  locales: noLocales,
  slug,
});

/** manifest builds a layers manifest carrying the given overlay categories. */
const manifest = (
  overlays: CategoryOverlays[],
  elevationUrl = "https://dem.test/tiles.json",
): Layers => ({
  elevation: { id: "55763749-32b4-42d5-9f62-b6c51ef54d99", tile_size: 512, url: elevationUrl },
  itineraries: overlay("itineraries"),
  overlays,
  terrains: [],
  zones: overlay("zones"),
});

/** The marker vocabulary a host supplies, reduced to what a preview needs to be built. */
const glyphs: PreviewGlyphs = {
  activityMarkerIcon: () => "hiking",
  WAYPOINT_FALLBACK_ICON: "pin",
};

/** draft builds an import draft of one freehand segment along `coordinates`. */
const draft = (coordinates: [number, number][]): ItineraryDraft =>
  itineraryDraftSchema.parse({
    segments: [
      {
        color: "#e8590c",
        id: "0",
        linestring: {
          distance: null,
          duration: null,
          geojson: {
            geometries: [{ coordinates, type: "LineString" }],
            type: "GeometryCollection",
          },
          mode: "linestring",
        },
        mode: "linestring",
        name: "Leg 1",
        recommendationReason: null,
      },
    ],
    waypoints: [],
  });

/** One reachability band around an origin, the zone panel's preview. */
const zonePreview = (bands: number): ZonePreview => ({
  activity: "hiking",
  bands: Array.from({ length: bands }, (_, index) => ({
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
    value: (index + 1) * 600,
  })),
  level: "warning",
  origin: [6.05, 45.05],
  queryKey: "query",
});

/** An open suggest session's preview slice: a start, no candidate picked. */
const suggestion: SuggestionPreviewInputs = {
  candidates: [] satisfies SuggestionCandidate[],
  end: null,
  routeType: "loop",
  selectedSeed: null,
  start: [6.86, 45.83],
};

/** An open suggest session that holds nothing to paint: no endpoint placed, no candidate picked. */
const emptySuggestion: SuggestionPreviewInputs = { ...suggestion, start: null };

/** projectionInput answers a state with nothing to preview, overridden by `parts`. */
const projectionInput = (parts: Partial<PreviewProjectionInput> = {}): PreviewProjectionInput => ({
  activeItinerary: null,
  draft: null,
  editSegmentId: null,
  editWaypointId: null,
  suggestion: null,
  tiled: true,
  zonePreview: null,
  ...parts,
});

describe("previewProjection", () => {
  test("paints nothing, frames nothing and suppresses nothing with nothing to preview", () => {
    expect(previewProjection(glyphs, projectionInput())).toEqual({
      draft: null,
      exclusions: null,
      render: null,
    });
  });

  test("a zone's reachability bands own the overlay over a draft and a suggest session", () => {
    const bands = zonePreview(2);

    expect(
      previewProjection(
        glyphs,
        projectionInput({ draft: draft([[6, 45]]), suggestion, zonePreview: bands }),
      ),
    ).toEqual({ draft: null, exclusions: null, render: zoneBandsToPreviewRender(glyphs, bands) });
  });

  test("a zone preview with no band paints nothing, so the next source owns the overlay", () => {
    const imported = draft([
      [6, 45],
      [6.1, 45.1],
    ]);

    expect(
      previewProjection(glyphs, projectionInput({ draft: imported, zonePreview: zonePreview(0) }))
        .draft,
    ).toBe(imported);
  });

  test("a draft owns the overlay over a suggest session, and is named for its framing", () => {
    const imported = draft([
      [6, 45],
      [6.1, 45.1],
    ]);
    const projection = previewProjection(glyphs, projectionInput({ draft: imported, suggestion }));

    expect(projection.draft).toBe(imported);
    expect(projection.exclusions).toBeNull();
    expect(projection.render).toEqual(
      draftToPreviewRender(glyphs, imported, { segmentId: null, waypointId: null }),
    );
  });

  test("a draft's segment under a live geometry edit is left to the edit engine", () => {
    const imported = draft([
      [6, 45],
      [6.1, 45.1],
    ]);

    expect(
      previewProjection(glyphs, projectionInput({ draft: imported, editSegmentId: "0" })).render,
    ).toEqual({ lines: [], waypoints: [] });
  });

  test("an open suggest session with no draft paints its preview and frames nothing", () => {
    expect(previewProjection(glyphs, projectionInput({ suggestion }))).toEqual({
      draft: null,
      exclusions: null,
      render: suggestionPreviewRender(suggestion),
    });
  });

  test("an open itinerary whose writes reach no tile server is painted from the store", () => {
    const itinerary = makeItinerary();
    const projection = previewProjection(
      glyphs,
      projectionInput({ activeItinerary: itinerary, editSegmentId: "seg-a", tiled: false }),
    );

    expect(projection.draft).toBeNull();
    // The tile copy steps aside whole, the edited segment's included, while the overlay leaves
    // the edited segment to the edit engine.
    expect(projection.exclusions).toEqual(itineraryExclusions(itinerary));
    expect(projection.render).toEqual(
      itineraryToPreviewRender(glyphs, itinerary, { segmentId: "seg-a", waypointId: null }),
    );
  });

  test("an open itinerary whose writes reach the tile server is left to its tiles", () => {
    expect(
      previewProjection(glyphs, projectionInput({ activeItinerary: makeItinerary() })),
    ).toEqual({ draft: null, exclusions: null, render: null });
  });

  test("a suggest session owns the overlay over an untiled open itinerary", () => {
    const projection = previewProjection(
      glyphs,
      projectionInput({ activeItinerary: makeItinerary(), suggestion, tiled: false }),
    );

    expect(projection.exclusions).toBeNull();
    expect(projection.render).toEqual(suggestionPreviewRender(suggestion));
  });

  test("a suggest session with nothing to show leaves an untiled itinerary painted", () => {
    const itinerary = makeItinerary();
    const projection = previewProjection(
      glyphs,
      projectionInput({ activeItinerary: itinerary, suggestion: emptySuggestion, tiled: false }),
    );

    expect(projection.exclusions).toEqual(itineraryExclusions(itinerary));
    expect(projection.render).toEqual(
      itineraryToPreviewRender(glyphs, itinerary, { segmentId: null, waypointId: null }),
    );
  });

  test("a suggest session with nothing to show, and no other source, clears the overlay", () => {
    expect(previewProjection(glyphs, projectionInput({ suggestion: emptySuggestion }))).toEqual({
      draft: null,
      exclusions: null,
      render: null,
    });
  });

  test("a suggest session whose only paint is a point-to-point end still owns the overlay", () => {
    const endOnly: SuggestionPreviewInputs = {
      ...emptySuggestion,
      end: [6.9, 45.9],
      routeType: "point_to_point",
    };

    expect(
      previewProjection(
        glyphs,
        projectionInput({ activeItinerary: makeItinerary(), suggestion: endOnly, tiled: false }),
      ),
    ).toEqual({ draft: null, exclusions: null, render: suggestionPreviewRender(endOnly) });
  });

  test("a draft that holds no segment and no waypoint leaves the overlay to the next source", () => {
    const hollow = itineraryDraftSchema.parse({ segments: [], waypoints: [] });
    const projection = previewProjection(glyphs, projectionInput({ draft: hollow, suggestion }));

    // Nothing is framed either: a caller frames the draft the projection names, and this one
    // names none.
    expect(projection).toEqual({
      draft: null,
      exclusions: null,
      render: suggestionPreviewRender(suggestion),
    });
  });
});

/** The routed line a peer's segment draft carries. */
const peerLine: LineString = {
  coordinates: [
    [6, 45],
    [6.1, 45.1],
  ],
  type: "LineString",
};

/** The polygon a peer's zone draft carries. */
const peerZone: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/** segmentDraft builds a peer's draft of segment `id` with the given geometry. */
const segmentDraft = (
  id: string,
  userId: string,
  geojson: ItinerarySegment["geojson"],
): CollabPeerDraft => ({ kind: "segment", segment: { ...makeSegment(id), geojson }, userId });

describe("peerDraftGhosts", () => {
  test("a segment draft is a ghost of its first routed line, keyed to the segment", () => {
    const drafts = {
      "segment/seg-a": segmentDraft("seg-a", "ada-lovelace", {
        // A second line after the first: the ghost is the first one alone.
        geometries: [
          peerLine,
          { coordinates: [[6, 45]], type: "MultiPoint" },
          {
            coordinates: [
              [6.1, 45.1],
              [6.2, 45.2],
            ],
            type: "LineString",
          },
        ],
        type: "GeometryCollection",
      }),
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["ada-lovelace"],
      }),
    ).toEqual([
      {
        color: collabPeerColor("ada-lovelace"),
        entity: { id: "seg-a", kind: "segment" },
        geometry: peerLine,
        key: "segment/seg-a",
        label: "AL",
      },
    ]);
  });

  test("a zone draft is a ghost of its polygon, its id read from the draft's key", () => {
    const drafts: Record<string, CollabPeerDraft> = {
      "zone/zone-a": { kind: "zone", userId: "peer-1", zone: peerZone },
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["peer-1"],
      }),
    ).toEqual([
      {
        color: collabPeerColor("peer-1"),
        entity: { id: "zone-a", kind: "zone" },
        geometry: peerZone,
        key: "zone/zone-a",
        label: "P1",
      },
    ]);
  });

  test("a resolved name labels the ghost, and an unresolved one leaves it its initials", () => {
    const drafts = {
      "segment/seg-a": segmentDraft("seg-a", "ada-lovelace", peerLine),
      "segment/seg-b": segmentDraft("seg-b", "grace-hopper", peerLine),
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["ada-lovelace", "grace-hopper"],
        resolveName: (userId) => (userId === "ada-lovelace" ? "Ada Lovelace" : null),
      }).map((ghost) => ghost.label),
    ).toEqual(["Ada Lovelace", "GH"]);
  });

  test("a draft whose author is not present yet has no ghost", () => {
    expect(
      peerDraftGhosts({
        drafts: { "segment/seg-a": segmentDraft("seg-a", "peer-1", peerLine) },
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["peer-2"],
      }),
    ).toEqual([]);
  });

  test("the entity the local user is editing has no ghost, and its neighbours keep theirs", () => {
    const drafts: Record<string, CollabPeerDraft> = {
      "segment/seg-a": segmentDraft("seg-a", "peer-1", peerLine),
      "segment/seg-b": segmentDraft("seg-b", "peer-1", peerLine),
      "zone/zone-a": { kind: "zone", userId: "peer-1", zone: peerZone },
      "zone/zone-b": { kind: "zone", userId: "peer-1", zone: peerZone },
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: "seg-a",
        localZoneEditId: "zone-b",
        presentPeerIds: ["peer-1"],
      }).map((ghost) => ghost.key),
    ).toEqual(["segment/seg-b", "zone/zone-a"]);
  });

  test("a ghost's color is a paint value any renderer reads, and one author keeps one", () => {
    const ghosts = peerDraftGhosts({
      drafts: {
        "segment/seg-a": segmentDraft("seg-a", "ada-lovelace", peerLine),
        "zone/zone-a": { kind: "zone", userId: "ada-lovelace", zone: peerZone },
      },
      localSegmentEditId: null,
      localZoneEditId: null,
      presentPeerIds: ["ada-lovelace"],
    });

    expect(ghosts.map((ghost) => ghost.color)).toEqual([
      collabPeerColor("ada-lovelace"),
      collabPeerColor("ada-lovelace"),
    ]);
    expect(ghosts[0]?.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  test("a segment drawn as tracks is a ghost of its first track", () => {
    const drafts = {
      "segment/tracks": segmentDraft("tracks", "peer-1", {
        coordinates: [
          peerLine.coordinates,
          [
            [6.1, 45.1],
            [6.2, 45.2],
          ],
        ],
        type: "MultiLineString",
      }),
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["peer-1"],
      }).map((ghost) => ghost.geometry),
    ).toEqual([peerLine]);
  });

  test("a first track of one point does not hide the track after it", () => {
    const drafts = {
      "segment/tracks": segmentDraft("tracks", "peer-1", {
        coordinates: [
          [[6, 45]],
          [
            [6.1, 45.1],
            [6.2, 45.2],
          ],
        ],
        type: "MultiLineString",
      }),
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["peer-1"],
      }).map((ghost) => ghost.geometry),
    ).toEqual([
      {
        coordinates: [
          [6.1, 45.1],
          [6.2, 45.2],
        ],
        type: "LineString",
      },
    ]);
  });

  test("a zone that shares its id with the segment under edit keeps its ghost, and the reverse", () => {
    const drafts: Record<string, CollabPeerDraft> = {
      "segment/shared": segmentDraft("shared", "peer-1", peerLine),
      "zone/shared": { kind: "zone", userId: "peer-1", zone: peerZone },
    };
    const keysWith = (localSegmentEditId: string | null, localZoneEditId: string | null) =>
      peerDraftGhosts({
        drafts,
        localSegmentEditId,
        localZoneEditId,
        presentPeerIds: ["peer-1"],
      }).map((ghost) => ghost.key);

    expect(keysWith("shared", null)).toEqual(["zone/shared"]);
    expect(keysWith(null, "shared")).toEqual(["segment/shared"]);
  });

  test("a zone draft whose key holds no slash is named by its whole key", () => {
    // A key is written `zone/{id}`. One that is not still names something a client can clear.
    expect(
      peerDraftGhosts({
        drafts: { "zone-a": { kind: "zone", userId: "peer-1", zone: peerZone } },
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["peer-1"],
      }).map((ghost) => ghost.entity),
    ).toEqual([{ id: "zone-a", kind: "zone" }]);
  });

  test("a segment draft with no line to draw has no ghost", () => {
    const drafts = {
      "segment/empty": segmentDraft("empty", "peer-1", null),
      "segment/one-point": segmentDraft("one-point", "peer-1", {
        coordinates: [[6, 45]],
        type: "LineString",
      }),
      "segment/no-point": segmentDraft("no-point", "peer-1", {
        coordinates: [],
        type: "LineString",
      }),
    };

    expect(
      peerDraftGhosts({
        drafts,
        localSegmentEditId: null,
        localZoneEditId: null,
        presentPeerIds: ["peer-1"],
      }),
    ).toEqual([]);
  });
});

describe("permittedEnrichmentOverlays", () => {
  const layers = manifest([
    category("terrain", [overlay("slope")]),
    category(ENRICHMENT_CATEGORY_SLUG, [overlay("hillshade"), overlay(POIS_OVERLAY_SLUG)]),
  ]);

  test("resolves each active slug to its overlay, in the order the slugs are active", () => {
    expect(
      permittedEnrichmentOverlays(layers, [POIS_OVERLAY_SLUG, "hillshade"], true, true).map(
        (entry) => entry.slug,
      ),
    ).toEqual([POIS_OVERLAY_SLUG, "hillshade"]);
  });

  test("drops a slug the manifest does not hold", () => {
    expect(
      permittedEnrichmentOverlays(layers, ["contours", POIS_OVERLAY_SLUG], true, true),
    ).toEqual([overlay(POIS_OVERLAY_SLUG)]);
  });

  test("draws the points of interest alone for a viewer who holds map-pois and not map-overlays", () => {
    // The reader's own space: the points of interest are drawn there, and no other overlay is.
    expect(
      permittedEnrichmentOverlays(layers, ["hillshade", POIS_OVERLAY_SLUG], false, true),
    ).toEqual([overlay(POIS_OVERLAY_SLUG)]);
  });

  test("draws every enrichment but the points of interest for a viewer who holds map-overlays alone", () => {
    expect(
      permittedEnrichmentOverlays(layers, ["hillshade", POIS_OVERLAY_SLUG], true, false),
    ).toEqual([overlay("hillshade")]);
  });

  test("draws no overlay at all for a viewer who holds neither", () => {
    expect(
      permittedEnrichmentOverlays(layers, ["hillshade", POIS_OVERLAY_SLUG], false, false),
    ).toEqual([]);
  });

  test("answers none with no active enrichment", () => {
    expect(permittedEnrichmentOverlays(layers, [], true, true)).toEqual([]);
  });

  test("a slug active twice is drawn once, where it first stands", () => {
    expect(
      permittedEnrichmentOverlays(
        layers,
        ["hillshade", POIS_OVERLAY_SLUG, "hillshade", POIS_OVERLAY_SLUG],
        true,
        true,
      ).map((entry) => entry.slug),
    ).toEqual(["hillshade", POIS_OVERLAY_SLUG]);
  });

  test("finds an active slug under whichever category the manifest holds it", () => {
    // The lookup is by slug across the whole manifest: a slug a caller toggled as an enrichment
    // is drawn from the category that holds it, the one named for enrichments or another.
    expect(
      permittedEnrichmentOverlays(layers, ["slope", "hillshade"], true, true).map(
        (entry) => entry.slug,
      ),
    ).toEqual(["slope", "hillshade"]);
  });
});

describe("permittedClassicOverlay", () => {
  const layers = manifest([category("terrain", [overlay("slope"), overlay("aspect")])]);

  test("resolves the active slug to its overlay", () => {
    expect(permittedClassicOverlay(layers, "aspect", true)).toEqual(overlay("aspect"));
  });

  test("answers null with no active overlay, or a slug the manifest does not hold", () => {
    expect(permittedClassicOverlay(layers, null, true)).toBeNull();
    expect(permittedClassicOverlay(layers, "contours", true)).toBeNull();
  });

  test("draws no overlay for a viewer who does not hold map-overlays", () => {
    expect(permittedClassicOverlay(layers, "slope", false)).toBeNull();
  });
});

describe("poiLayerVisibility", () => {
  const layers = manifest([
    category(ENRICHMENT_CATEGORY_SLUG, [
      overlay(POIS_OVERLAY_SLUG, {
        sources: [
          tileSource(
            "pois-a",
            [],
            [
              tileLayer("water-layer", "drinking-water"),
              tileLayer("parking-fill", "parking"),
              tileLayer("parking-symbol", "parking"),
            ],
          ),
          tileSource(
            "pois-b",
            [],
            [tileLayer("hut-layer", "refuges-huts"), tileLayer("mystery-layer", "not-a-group-key")],
          ),
        ],
      }),
    ]),
  ]);

  test("a layer shows when the group that owns its key is active", () => {
    expect(poiLayerVisibility(layers, ["parking"])).toEqual([
      { layerId: "water-layer", visible: false },
      { layerId: "parking-fill", visible: true },
      { layerId: "parking-symbol", visible: true },
      { layerId: "hut-layer", visible: false },
      { layerId: "mystery-layer", visible: true },
    ]);
  });

  test("a group gathers several keys under one switch", () => {
    const visible = new Map(
      poiLayerVisibility(layers, ["lodging"]).map((entry) => [entry.layerId, entry.visible]),
    );

    expect(visible.get("hut-layer")).toBe(true);
    expect(visible.get("water-layer")).toBe(false);
  });

  test("a layer whose key no group owns shows whatever the active groups are", () => {
    expect(poiLayerVisibility(layers, []).filter((entry) => entry.visible)).toEqual([
      { layerId: "mystery-layer", visible: true },
    ]);
  });

  test("finds the points-of-interest overlay under whichever category holds it", () => {
    const elsewhere = manifest([
      category("terrain", [overlay("slope")]),
      category("places", [
        overlay(POIS_OVERLAY_SLUG, {
          sources: [tileSource("pois-a", [], [tileLayer("water-layer", "drinking-water")])],
        }),
      ]),
    ]);

    expect(poiLayerVisibility(elsewhere, ["water"])).toEqual([
      { layerId: "water-layer", visible: true },
    ]);
  });

  test("answers no layer when the manifest holds no points-of-interest overlay", () => {
    expect(
      poiLayerVisibility(manifest([category("terrain", [overlay("slope")])]), ["parking"]),
    ).toEqual([]);
  });
});

describe("timestampedSources", () => {
  const instant = new Date("2026-01-01T12:00:00.000Z");

  /** activeManifest builds a manifest whose only classic overlay is `temperature`. */
  const activeManifest = (tiles: string[], timestamped = true): Layers =>
    manifest([
      category("weather", [
        overlay("temperature", { sources: [tileSource("temperature-src", tiles)], timestamped }),
      ]),
    ]);

  test("stamps each tile url of the active overlay with the instant, placeholders intact", () => {
    expect(
      timestampedSources(
        activeManifest(["https://t.test/{z}/{x}/{y}.png"]),
        "temperature",
        instant,
        true,
      ),
    ).toEqual([
      {
        sourceId: "temperature-src",
        tiles: ["https://t.test/{z}/{x}/{y}.png?timestamp=2026-01-01T12%3A00%3A00.000Z"],
      },
    ]);
  });

  test("replaces a timestamp the url already carries and keeps its other parameters", () => {
    const [source] = timestampedSources(
      activeManifest(["https://t.test/{z}/{x}/{y}?key=pk_1&timestamp=2020-01-01T00%3A00%3A00Z"]),
      "temperature",
      instant,
      true,
    );

    expect(source?.tiles).toEqual([
      "https://t.test/{z}/{x}/{y}?key=pk_1&timestamp=2026-01-01T12%3A00%3A00.000Z",
    ]);
  });

  test("passes a tile address that is no url through as it is", () => {
    const [source] = timestampedSources(
      activeManifest(["not a url"]),
      "temperature",
      instant,
      true,
    );

    expect(source?.tiles).toEqual(["not a url"]);
  });

  test("answers none for an overlay the server does not timestamp", () => {
    expect(
      timestampedSources(
        activeManifest(["https://t.test/{z}/{x}/{y}"], false),
        "temperature",
        instant,
        true,
      ),
    ).toEqual([]);
  });

  test("answers none with no active overlay, or one the manifest does not hold", () => {
    const layers = activeManifest(["https://t.test/{z}/{x}/{y}"]);

    expect(timestampedSources(layers, null, instant, true)).toEqual([]);
    expect(timestampedSources(layers, "wind", instant, true)).toEqual([]);
  });

  test("never answers the zones slot, which is styled by time on the client", () => {
    const layers: Layers = {
      ...activeManifest([]),
      zones: overlay("zones", {
        sources: [tileSource("zones-src", ["https://z.test/{z}/{x}/{y}"])],
        timestamped: true,
      }),
    };

    expect(timestampedSources(layers, "zones", instant, true)).toEqual([]);
  });

  test("answers none for an instant that is no date, where stamping it would throw", () => {
    expect(
      timestampedSources(
        activeManifest(["https://t.test/{z}/{x}/{y}.png"]),
        "temperature",
        new Date("tomorrow"),
        true,
      ),
    ).toEqual([]);
  });

  test("keeps every other parameter byte for byte, an encoded percent included", () => {
    const [source] = timestampedSources(
      activeManifest([
        "https://t.test/{z}/{x}/{y}?sig=a%25b&q=one%20two&plus=a+b&timestamp=2020-01-01T00%3A00%3A00Z&brace=%7Bz%7D&empty=&flag#frag",
      ]),
      "temperature",
      instant,
      true,
    );

    expect(source?.tiles).toEqual([
      "https://t.test/{z}/{x}/{y}?sig=a%25b&q=one%20two&plus=a+b&timestamp=2026-01-01T12%3A00%3A00.000Z&brace=%7Bz%7D&empty=&flag#frag",
    ]);
  });

  test("a url that carries the parameter twice is left with one, where the first stood", () => {
    const [source] = timestampedSources(
      activeManifest(["https://t.test/{z}/{x}/{y}?timestamp=1&key=pk_1&timestamp=2"]),
      "temperature",
      instant,
      true,
    );

    expect(source?.tiles).toEqual([
      "https://t.test/{z}/{x}/{y}?timestamp=2026-01-01T12%3A00%3A00.000Z&key=pk_1",
    ]);
  });

  test("an empty pair, a stray ampersand, is dropped and its neighbours are kept", () => {
    const [source] = timestampedSources(
      activeManifest(["https://t.test/{z}/{x}/{y}?&key=pk_1&&flag&"]),
      "temperature",
      instant,
      true,
    );

    expect(source?.tiles).toEqual([
      "https://t.test/{z}/{x}/{y}?key=pk_1&flag&timestamp=2026-01-01T12%3A00%3A00.000Z",
    ]);
  });

  test("a parameter that only ends in the word is another parameter, and is kept", () => {
    const [source] = timestampedSources(
      activeManifest(["https://t.test/{z}/{x}/{y}?mytimestamp=1"]),
      "temperature",
      instant,
      true,
    );

    expect(source?.tiles).toEqual([
      "https://t.test/{z}/{x}/{y}?mytimestamp=1&timestamp=2026-01-01T12%3A00%3A00.000Z",
    ]);
  });
  test("answers none for a viewer who does not hold map-overlays", () => {
    // The overlay is not drawn for such a viewer, so its sources are not mounted and there are no
    // tiles to fetch again.
    expect(
      timestampedSources(
        activeManifest(["https://t.test/{z}/{x}/{y}.png"]),
        "temperature",
        instant,
        false,
      ),
    ).toEqual([]);
  });
});

describe("zoneTimeReferenceSeconds", () => {
  /** 2026-01-01T12:00:00Z in epoch seconds. */
  const NOON_SECONDS = 1_767_268_800;

  test("a pinned instant is its own second, floored", () => {
    expect(zoneTimeReferenceSeconds("2026-01-01T12:00:00.000Z", 0)).toBe(NOON_SECONDS);
    expect(zoneTimeReferenceSeconds("2026-01-01T12:00:42.750Z", 0)).toBe(NOON_SECONDS + 42);
  });

  test("the live clock answers the start of its minute", () => {
    expect(zoneTimeReferenceSeconds(null, Date.parse("2026-01-01T12:00:00.000Z"))).toBe(
      NOON_SECONDS,
    );
    expect(zoneTimeReferenceSeconds(null, Date.parse("2026-01-01T12:00:59.999Z"))).toBe(
      NOON_SECONDS,
    );
  });

  test("the live reference moves when the minute does, and at no other time", () => {
    const references = new Set<number>();
    const start = Date.parse("2026-01-01T12:00:30.000Z");

    // Two minutes of camera frames, one every half second.
    for (let frame = 0; frame < 240; frame += 1) {
      references.add(zoneTimeReferenceSeconds(null, start + frame * 500));
    }

    expect([...references]).toEqual([NOON_SECONDS, NOON_SECONDS + 60, NOON_SECONDS + 120]);
  });

  test("a pin that names no instant is no pin: the live minute answers, never NaN", () => {
    const nowMs = Date.parse("2026-01-01T12:00:42.000Z");

    expect(zoneTimeReferenceSeconds("tomorrow", nowMs)).toBe(NOON_SECONDS);
    expect(zoneTimeReferenceSeconds("", nowMs)).toBe(NOON_SECONDS);
  });

  test("the minute the live reference moves on is the published interval", () => {
    expect(ZONE_TIME_REFERENCE_INTERVAL_MS).toBe(60_000);
    expect(zoneTimeReferenceSeconds(null, ZONE_TIME_REFERENCE_INTERVAL_MS - 1)).toBe(0);
    expect(zoneTimeReferenceSeconds(null, ZONE_TIME_REFERENCE_INTERVAL_MS)).toBe(60);
    expect(zoneTimeReferenceSeconds(null, 5 * ZONE_TIME_REFERENCE_INTERVAL_MS + 1)).toBe(300);
  });
});

describe("activeSegmentLines", () => {
  test("answers no line with no open itinerary", () => {
    expect(activeSegmentLines(null)).toEqual([]);
  });

  test("answers every routed line of every segment, in chain order, and no via point", () => {
    const itinerary = makeItinerary();
    // A segment's collection can hold more than one line, with its via points among them. A
    // snap reads every line, where a peer's ghost reads the first alone.
    const multiline: ItinerarySegment = {
      ...makeSegment("seg-c"),
      geojson: {
        geometries: [
          {
            coordinates: [
              [6.2, 45.2],
              [6.3, 45.3],
            ],
            type: "LineString",
          },
          {
            coordinates: [
              [6.2, 45.2],
              [6.3, 45.3],
            ],
            type: "MultiPoint",
          },
          {
            coordinates: [
              [6.3, 45.3],
              [6.4, 45.4],
            ],
            type: "LineString",
          },
        ],
        type: "GeometryCollection",
      },
    };

    expect(activeSegmentLines({ segments: [...(itinerary.segments ?? []), multiline] })).toEqual([
      [
        [6, 45],
        [6.01, 45],
      ],
      [
        [6, 45],
        [6.01, 45],
      ],
      [
        [6.2, 45.2],
        [6.3, 45.3],
      ],
      [
        [6.3, 45.3],
        [6.4, 45.4],
      ],
    ]);
  });

  test("answers every track of a segment drawn as a MultiLineString, in the order written", () => {
    const tracks: ItinerarySegment = {
      ...makeSegment("seg-tracks"),
      geojson: {
        geometries: [
          {
            coordinates: [
              [
                [6.2, 45.2],
                [6.3, 45.3],
              ],
              [
                [6.5, 45.5],
                [6.6, 45.6],
              ],
            ],
            type: "MultiLineString",
          },
          { coordinates: [[6.2, 45.2]], type: "MultiPoint" },
        ],
        type: "GeometryCollection",
      },
    };

    expect(activeSegmentLines({ segments: [tracks] })).toEqual([
      [
        [6.2, 45.2],
        [6.3, 45.3],
      ],
      [
        [6.5, 45.5],
        [6.6, 45.6],
      ],
    ]);
  });

  test("skips a segment that carries no geometry yet", () => {
    expect(activeSegmentLines({ segments: [{ ...makeSegment("seg-a"), geojson: null }] })).toEqual(
      [],
    );
  });
});

describe("resolveDemUrl", () => {
  test("the host's raster wins over the manifest's", () => {
    expect(resolveDemUrl(manifest([]), "https://dem.test/host.json")).toBe(
      "https://dem.test/host.json",
    );
  });

  test("the manifest's elevation answers when the host names none", () => {
    expect(resolveDemUrl(manifest([], "https://dem.test/manifest.json"), undefined)).toBe(
      "https://dem.test/manifest.json",
    );
  });

  test("an empty host address names none, so the manifest's elevation answers", () => {
    expect(resolveDemUrl(manifest([], "https://dem.test/manifest.json"), "")).toBe(
      "https://dem.test/manifest.json",
    );
    expect(resolveDemUrl(null, "")).toBeUndefined();
  });

  test("answers undefined with no manifest and no host raster, which leaves the map flat", () => {
    expect(resolveDemUrl(null, undefined)).toBeUndefined();
    expect(resolveDemUrl(undefined, undefined)).toBeUndefined();
  });

  test("answers undefined for a manifest that publishes no elevation", () => {
    // The wire shape declares the member; a manifest that omits it is what this guards.
    const { elevation: _elevation, ...rest } = manifest([]);
    // Read as it arrives, parsed and held to what a client checks: that it lists its terrains.
    const wire: unknown = JSON.parse(JSON.stringify(rest));
    const isManifest = (value: unknown): value is Layers =>
      typeof value === "object" && value !== null && "terrains" in value;
    if (!isManifest(wire)) {
      throw new Error("The fixture is no manifest: it lists no terrains.");
    }
    const withoutElevation = wire;

    expect(resolveDemUrl(withoutElevation, undefined)).toBeUndefined();
  });
});

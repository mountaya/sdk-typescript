// The conformance runners for what a studio's state puts on its map: the preview overlay's owner,
// a collaborator's ghosts, the enrichment overlays, the points-of-interest layers, the zone
// layers' time reference and the base terrain.
//
// `scripts/conformance.test.mjs` spreads this object into its `RUNNERS` and holds it to the
// registry with every other runner module: an id the registry declares and no runner answers
// fails that suite, and a runner here for an id the registry dropped fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports the rule it drives inside its own body, through
// the specifier a consumer writes, which the root vitest config resolves to the package's source,
// so a case that fails names the rule and not a module that failed to load.
//
// Every rule here is read off `@mountaya/studio`'s root entry, the address a consumer imports it
// from, so a rule that left that entry fails its cases. A case states the layers manifest by the
// members its rule reads, and the builders below set those members in the manifest's own nesting
// (an overlay under a category, a render layer under a tile source), which is the shape the rules
// are handed by a studio.

import { expect } from "vitest";

/** A manifest entry's display names in no language, which no rule here reads. */
const noLocales = { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null };

/**
 * A render layer of a tile source, with the id a map toggles it by and its grouping key.
 *
 * Its tile source layer is named apart from both, under a name no group gathers: a rule that
 * grouped a layer by the wrong member then answers a layer no group owns, and its cases fail.
 */
const tileLayerOf = ({ id, key }) => ({
  id,
  key,
  layout: null,
  paint: null,
  source_layer: `tiles-of-${id}`,
  type: "symbol",
  zoom_max: 14,
  zoom_min: 0,
});

/** A vector tile source holding `layers`, which fetches nothing: no rule here reads its tiles. */
const tileSourceOf = (id, layers) => ({
  id,
  layers: layers.map(tileLayerOf),
  tiles: [],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/**
 * A manifest overlay under `slug`, holding the sources `parts` names. An overlay is an
 * organization member's, and the viewer's `map.overlays` is what a rule is handed.
 */
const overlayOf = (slug, parts = {}) => ({
  capabilities: { client: { timestamp: false }, server: { timestamp: false } },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales: noLocales,
  slug,
  sources: parts.sources ?? [],
});

/** A manifest category under `slug` holding `overlays`, in the order given. */
const categoryOf = (slug, overlays) => ({
  children: overlays,
  id: `category-${slug}`,
  locales: noLocales,
  slug,
});

/**
 * A layers manifest holding `overlays`, in the order given, under the second of three categories.
 *
 * The served manifest holds several categories, and each rule here finds an overlay by its slug
 * across every one of them. So a category sits on either side of the one a case's overlays are
 * under, each holding an overlay no case names: a lookup that stopped at the first category, or
 * read the last alone, finds none of a case's overlays and its cases fail.
 *
 * The middle category is named as the served manifest names the one whose overlays stack, which is
 * where it holds every overlay a case stands for. A lookup confined to the category of that name
 * passes here: a fixture states overlays and no category, so it does not say which ones answer.
 */
const manifestOf = (overlays) => ({
  elevation: {
    id: "55763749-32b4-42d5-9f62-b6c51ef54d99",
    tile_size: 512,
    url: "https://elevation.example.com/tiles.json",
  },
  itineraries: overlayOf("itineraries"),
  overlays: [
    categoryOf("classic", [overlayOf("conformance-first-category")]),
    categoryOf("enrichment", overlays),
    categoryOf("weather", [overlayOf("conformance-last-category")]),
  ],
  terrains: [],
  zones: overlayOf("zones"),
});

/**
 * The collaborator's draft a case describes, as a studio's collaboration state holds it: a segment
 * draft is the segment with its routed line inside a geometry collection, or with no geometry
 * before its first route lands, and a zone draft is its polygon and no id.
 */
const peerDraftOf = (draft) =>
  draft.kind === "segment"
    ? {
        kind: "segment",
        segment: {
          geojson:
            draft.line === null
              ? null
              : {
                  geometries: [{ coordinates: draft.line, type: "LineString" }],
                  type: "GeometryCollection",
                },
          id: draft.id,
        },
        userId: draft.author,
      }
    : {
        kind: "zone",
        userId: draft.author,
        zone: { coordinates: draft.polygon, type: "Polygon" },
      };

/**
 * The preview sources in the order the contract names them, each with the degree of longitude it
 * is built at. A source paints no coordinate outside its own degree, so the degree of what the
 * overlay paints says which source owns it, whatever else the rule decides about that paint.
 */
const PREVIEW_SOURCE_DEGREES = [
  ["zone-bands", 10],
  ["draft", 20],
  ["suggestion", 30],
  ["itinerary", 40],
];

/** The degree of longitude `source` is built at. */
const degreeOf = (source) => PREVIEW_SOURCE_DEGREES.find(([name]) => name === source)[1];

/** A two-point line inside the degree `source` is built at. */
const lineOf = (source) => [
  [degreeOf(source) + 0.1, 45],
  [degreeOf(source) + 0.2, 45.1],
];

/** A closed ring inside the degree `source` is built at, offset so two bands never coincide. */
const ringOf = (source, offset) => [
  [degreeOf(source) + 0.1, 45 + offset],
  [degreeOf(source) + 0.3, 45 + offset],
  [degreeOf(source) + 0.3, 45.2 + offset],
  [degreeOf(source) + 0.1, 45 + offset],
];

/**
 * The sources whose coordinates `render` paints, each named once.
 *
 * A coordinate outside every source's degree is named by its longitude, so an overlay that paints
 * something no source carries fails the case by saying what it painted.
 */
const paintedSources = (render) => {
  const longitudes = [
    ...render.lines.flatMap((line) => line.coordinates),
    ...render.waypoints.map((waypoint) => waypoint.lngLat),
  ].map(([longitude]) => longitude);

  return [
    ...new Set(
      longitudes.map(
        (longitude) =>
          PREVIEW_SOURCE_DEGREES.find(([, degree]) => Math.floor(longitude) === degree)?.[0] ??
          `longitude ${longitude}`,
      ),
    ),
  ];
};

/**
 * One runner per capability id, keyed as `sdk/registry.yaml` in `mountayaapp/schemas` spells it.
 */
export const studioMapRunners = {
  "studio.map.preview-ownership": async ({ input }) => {
    const { previewProjection } = await import("@mountaya/studio");

    // Each source the case names present, built so that it has something to show unless the
    // case names it under `empty`. A zone preview carries its origin whatever its count of
    // bands, so a preview with no band that still owned the overlay would paint that origin and
    // be read as the owner.
    const empty = new Set(input.empty ?? []);
    const zonePreview =
      input.zoneBands === null
        ? null
        : {
            activity: "hiking",
            bands: Array.from({ length: input.zoneBands }, (_, index) => ({
              geometry: { coordinates: [ringOf("zone-bands", index * 0.01)], type: "Polygon" },
              value: (index + 1) * 600,
            })),
            level: "warning",
            origin: [degreeOf("zone-bands") + 0.2, 45.1],
            queryKey: "conformance",
          };
    // A draft that holds nothing is an open draft with no segment and no waypoint. It is still
    // handed to the rule: a rule that gave it the overlay would name it for framing, and the
    // case reads `framed` off that. Every member is stated, as a staged draft holds it.
    const draft = input.draft
      ? {
          activityId: null,
          segments: empty.has("draft")
            ? []
            : [
                {
                  color: "#e8590c",
                  directions: null,
                  id: "draft-segment",
                  linestring: {
                    analysis: null,
                    ascent: null,
                    descent: null,
                    distance: null,
                    duration: null,
                    elevation: null,
                    geojson: {
                      geometries: [{ coordinates: lineOf("draft"), type: "LineString" }],
                      type: "GeometryCollection",
                    },
                    mode: "linestring",
                  },
                  mode: "linestring",
                  name: "Leg 1",
                  recommendationReason: null,
                  snapLocked: false,
                  speed: null,
                },
              ],
          waypoints: [],
        }
      : null;
    // A suggest session that holds nothing is open with no endpoint placed and no candidate
    // picked.
    const suggestion = input.suggestion
      ? {
          candidates: [],
          end: null,
          routeType: "loop",
          selectedSeed: null,
          start: empty.has("suggestion") ? null : lineOf("suggestion")[0],
        }
      : null;
    const activeItinerary = input.itinerary
      ? {
          id: "itinerary",
          segments: [
            {
              color: "#1c7ed6",
              geojson: { coordinates: lineOf("itinerary"), type: "LineString" },
              id: "itinerary-segment",
            },
          ],
          waypoints: [],
        }
      : null;

    const projection = previewProjection(
      { activityMarkerIcon: () => null, WAYPOINT_FALLBACK_ICON: "pin" },
      {
        activeItinerary,
        draft,
        editSegmentId: null,
        editWaypointId: null,
        suggestion,
        tiled: input.tiled,
        zonePreview,
      },
    );

    // The owner is read off the paint and never off the order the sources were built in: an
    // overlay that holds something paints exactly one source's coordinates.
    const painted = projection.render === null ? [] : paintedSources(projection.render);

    if (projection.render !== null) {
      expect(painted, "the sources the overlay paints").toHaveLength(1);
    }

    // A framed overlay names the draft a caller frames, which is the active draft and no copy.
    if (projection.draft !== null) {
      expect(projection.draft, "the draft the overlay names for its framing").toBe(draft);
    }

    return {
      excludesTiles: projection.exclusions !== null,
      framed: projection.draft !== null,
      owner: painted[0] ?? null,
    };
  },

  "studio.map.peer-ghosts": async ({ input }) => {
    const { peerDraftGhosts } = await import("@mountaya/studio");

    return peerDraftGhosts({
      // An object keeps the order its keys are written in, which is the order the case holds them.
      drafts: Object.fromEntries(input.drafts.map((draft) => [draft.key, peerDraftOf(draft)])),
      localSegmentEditId: input.localSegment,
      localZoneEditId: input.localZone,
      presentPeerIds: input.present,
    }).map((ghost) => ({ id: ghost.entity.id, key: ghost.key, kind: ghost.entity.kind }));
  },

  "studio.map.enrichment-overlays": async ({ input }) => {
    const { permittedEnrichmentOverlays } = await import("@mountaya/studio");

    return permittedEnrichmentOverlays(
      manifestOf(input.manifest.map(({ slug }) => overlayOf(slug))),
      input.active,
      input.overlaysEntitled,
    ).map((overlay) => overlay.slug);
  },

  "studio.map.poi-visibility": async ({ fixtureBody, input }) => {
    const { POI_GROUPS, POIS_OVERLAY_SLUG, poiLayerVisibility } = await import("@mountaya/studio");

    // The fixture states the overlay's slug and the table of groups, so a language that reads them
    // off the contract and one that hard-codes them are held to the same values.
    expect(
      {
        groups: POI_GROUPS.map(({ id, layerKeys }) => ({ id, layerKeys: [...layerKeys] })),
        overlay: POIS_OVERLAY_SLUG,
      },
      "the points-of-interest overlay's slug and its groups",
    ).toStrictEqual(fixtureBody.constants);

    // An overlay that is not the points-of-interest one, holding a layer under a key a group
    // gathers. It is in every manifest, so an answer that read layers by their key alone, or off
    // the first overlay it met, names a layer no case expects.
    const other = overlayOf("conformance-other", {
      sources: [
        tileSourceOf("other-source", [
          { id: "other-layer", key: fixtureBody.constants.groups[0].layerKeys[0] },
        ]),
      ],
    });

    if (input.layers === null) {
      return poiLayerVisibility(manifestOf([other]), input.activeGroups);
    }

    // The overlay sits under the slug the fixture states, and its layers are spread over two tile
    // sources in the order given: manifest order runs through a source's layers and then on to the
    // next source's.
    const half = Math.ceil(input.layers.length / 2);
    const pois = overlayOf(fixtureBody.constants.overlay, {
      sources: [
        tileSourceOf("pois-a", input.layers.slice(0, half)),
        tileSourceOf("pois-b", input.layers.slice(half)),
      ],
    });

    return poiLayerVisibility(manifestOf([other, pois]), input.activeGroups);
  },

  "studio.map.zone-time-reference": async ({ input }) => {
    const { zoneTimeReferenceSeconds } = await import("@mountaya/studio");

    return zoneTimeReferenceSeconds(input.pinned, input.nowMs);
  },

  "studio.map.overlay-instant": async ({ input }) => {
    const { overlayInstant } = await import("@mountaya/studio");

    const instant = overlayInstant(input.pinned, input.nowMs);

    return instant === null ? null : instant.getTime();
  },

  "studio.map.base-terrain": async ({ input }) => {
    const { resolveBaseTerrain } = await import("@mountaya/studio");

    // A case with no raster states null, and the rule is handed none, as a caller with none
    // hands it.
    return resolveBaseTerrain(input.terrains, input.slug, input.variant, input.demUrl ?? undefined);
  },
};

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { Mountaya } from "@mountaya/client";
import {
  ITINERARY_LINE_SOURCE_LAYER,
  type MountayaMap,
  ZONE_FILL_SOURCE_LAYER,
} from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/map-client";
import { MountayaElementsProvider, useMountayaLayersManifest } from "@mountaya/elements-react";
import { EditorMapView } from "@mountaya/elements-react/editor";
import { createUiStore, selectBaseMapLocked } from "@mountaya/studio";
import {
  MountayaStudioHost,
  useStudioHostRegistry,
  useStudioItinerary,
} from "@mountaya/studio-react";
import {
  useStudioItinerarySelection,
  useStudioMapSync,
  useStudioSegmentEditing,
  useStudioZoneSelection,
} from "@mountaya/studio-react/map";

import "@mountaya/studio-react/styles.css";

import { TILE_EXTENT, type TilePosition, vectorTileDataUrl } from "../vectorTile";
import type { EditorDispatch, EditorState, StudioEditorHarness } from "./editorWindow";
import {
  canvasPointWhere,
  json,
  layersDrawnFrom,
  locales,
  nextFrame,
  ORGANIZATION_LOOKUP_PATH,
  organization,
  STYLE_URL,
  tileLine,
} from "./scene";

/**
 * The page a click on the editor's map is driven on.
 *
 * A studio host, the editor's own map, and the hooks the assembled studio mounts over it: the
 * manifest's tile layers, the click and hover readings of the itinerary and of a zone, and the
 * binding that arms a segment edit on the map. The itinerary and the zone are drawn from vector
 * tiles written the way the Tile API writes them, so the feature a click lands on is one the
 * renderer hit-tested out of a tile: attributes, and no feature id.
 */

/** The origin the scene's tiles are asked of, each answered on the page. */
const TILES_ORIGIN = "https://tiles.mountaya.com";

const ITINERARY_ID = "11111111-1111-4111-8111-111111111111";
const SEGMENT_ID = "22222222-2222-4222-8222-222222222222";
const ZONE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";

/** The instant every record in the scene was written at, as the wire states one. */
const WRITTEN_AT = "2026-06-01T08:00:00Z";

/** How many stripes of the zone a tile holds, each as wide as the gap beside it. */
const TILE_ZONE_STRIPES = 8;

/**
 * The zone in every tile: upright stripes, so that whatever the canvas shows, the line runs
 * inside the zone at some points and outside it at others.
 */
const zoneStripes = Array.from({ length: TILE_ZONE_STRIPES }, (_, stripe) => {
  const left = (stripe * TILE_EXTENT) / TILE_ZONE_STRIPES;
  const right = left + TILE_EXTENT / (TILE_ZONE_STRIPES * 2);
  const positions: readonly TilePosition[] = [
    [left, 0],
    [right, 0],
    [right, TILE_EXTENT],
    [left, TILE_EXTENT],
  ];

  return {
    positions,
    properties: { created_by: USER_ID, id: ZONE_ID, name: "Closed slope" },
    type: "polygon" as const,
  };
});

const itineraryTileUrl = vectorTileDataUrl([
  {
    features: [
      {
        positions: tileLine,
        properties: { itinerary_id: ITINERARY_ID, segment_id: SEGMENT_ID },
        type: "line",
      },
    ],
    name: ITINERARY_LINE_SOURCE_LAYER,
  },
]);

const zoneTileUrl = vectorTileDataUrl([{ features: zoneStripes, name: ZONE_FILL_SOURCE_LAYER }]);

/** An overlay of the manifest: one vector source, drawn by one layer. */
const overlay = (
  slug: "itineraries" | "zones",
  layer: { paint: Record<string, unknown>; source_layer: string; type: "fill" | "line" },
) => ({
  capabilities: { client: { timestamp: false }, server: { timestamp: false } },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales,
  slug,
  sources: [
    {
      id: slug,
      layers: [{ ...layer, id: slug, key: slug, layout: null, zoom_max: 22, zoom_min: 0 }],
      tiles: [`${TILES_ORIGIN}/v1/${slug}/{z}/{x}/{y}`],
      type: "vector",
      zoom_max: 14,
      zoom_min: 0,
    },
  ],
});

/** The layers manifest: one terrain, the itineraries' lines above the zones' fills. */
const manifest = {
  itineraries: overlay("itineraries", {
    paint: { "line-color": "#1c7ed6", "line-width": 6 },
    source_layer: ITINERARY_LINE_SOURCE_LAYER,
    type: "line",
  }),
  overlays: [],
  terrains: [
    {
      id: "terrain-topo",
      locales,
      slug: "topo",
      variants: {
        dark: { style: { url: STYLE_URL }, tiles: { size: 512, url: "" } },
        light: { style: { url: STYLE_URL }, tiles: { size: 512, url: "" } },
      },
    },
  ],
  zones: overlay("zones", {
    paint: { "fill-color": "#e03131", "fill-opacity": 0.4 },
    source_layer: ZONE_FILL_SOURCE_LAYER,
    type: "fill",
  }),
};

/** The itinerary's detail: one freehand segment, the one its tiles name. */
const itineraryDetail = {
  activity_id: "activity-hiking",
  ascent: null,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: WRITTEN_AT,
  created_by: { id: USER_ID },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: ITINERARY_ID,
  is_private: false,
  is_verified: false,
  name: "Valley",
  organization_id: null,
  published_at: WRITTEN_AT,
  revision: 1,
  etag: '"d1"',
  segments: [
    {
      altitude_max: null,
      altitude_min: null,
      ascent: null,
      color: null,
      created_at: WRITTEN_AT,
      created_by: { id: USER_ID },
      descent: null,
      description: null,
      distance: null,
      duration: null,
      geojson: {
        coordinates: [
          [6.8, 45.85],
          [6.95, 45.95],
        ],
        type: "LineString",
      },
      gradient_max: null,
      gradient_min: null,
      group_id: null,
      id: SEGMENT_ID,
      itinerary_id: ITINERARY_ID,
      mode: "linestring",
      name: "Segment",
      position: 0,
      revision: 1,
      slope_info: null,
      speed: null,
      speed_info: null,
      start_at: null,
      steps: null,
      surface_info: null,
      trail_difficulty_info: null,
      way_type_info: null,
    },
  ],
  status: "published",
  updated_at: WRITTEN_AT,
  waypoints: [],
};

/** How long the scene is given to open its itinerary and draw its tiles, in milliseconds. */
const MOUNT_TIMEOUT_MS = 15_000;

/** How far apart the canvas points a search for the line tries are, in CSS pixels. */
const LINE_SEARCH_STEP = 4;

/** What the mounted scene hands back to the harness. */
interface EditorHandles {
  map: MountayaMap | null;
}

/**
 * useManifestLayers draws the itineraries and zones of the manifest the provider's map holds, as
 * the assembled studio does, and takes them down when the client or the manifest changes.
 */
const useManifestLayers = (mapClient: MapClient | null): void => {
  const { manifest } = useMountayaLayersManifest();

  useEffect(() => {
    if (mapClient === null || manifest === null) {
      return;
    }

    const sources = [...(manifest.itineraries?.sources ?? []), ...(manifest.zones?.sources ?? [])];
    mapClient.addTileSources(sources);

    return () => {
      mapClient.removeTileSources(sources.map(({ id }) => id));
    };
  }, [mapClient, manifest]);
};

/**
 * Scene is the part of the assembled studio a click on the map runs through: the map, the
 * manifest's layers, the two selection readings and the segment edit's binding.
 */
const Scene = ({
  client,
  onMap,
}: {
  client: Mountaya;
  onMap: (map: MountayaMap | null) => void;
}) => {
  const { client: mapClient, onClientDestroy, onClientReady } = useStudioHostRegistry();

  useStudioMapSync(mapClient, undefined);
  // The record the host opens: read here as a surface of the studio reads it.
  useStudioItinerary(ITINERARY_ID);
  useManifestLayers(mapClient);
  useStudioItinerarySelection(mapClient);
  useStudioZoneSelection(mapClient);
  useStudioSegmentEditing(mapClient, null);

  return (
    <EditorMapView
      client={client}
      initialViewport={{ center: [6.875, 45.875], zoom: 10 }}
      onClientDestroy={onClientDestroy}
      onClientReady={onClientReady}
      onMapReady={onMap}
      style={{ height: "100%" }}
      transformRequest={(url) => {
        if (!url.startsWith(TILES_ORIGIN)) {
          return undefined;
        }

        return { url: url.includes("/v1/zones/") ? zoneTileUrl : itineraryTileUrl };
      }}
    />
  );
};

/**
 * Editor states the scene's map to the elements under it, as the assembled studio does: the
 * manifest a tile layer is mounted from is read off the map the provider names.
 */
const Editor = ({ client, handles }: { client: Mountaya; handles: EditorHandles }) => {
  const [map, setMap] = useState<MountayaMap | null>(null);

  return (
    <MountayaElementsProvider map={map}>
      <Scene
        client={client}
        onMap={(next) => {
          handles.map = next;
          setMap(next);
        }}
      />
    </MountayaElementsProvider>
  );
};

class StudioEditorHarnessImpl implements StudioEditorHarness {
  private readonly handles: EditorHandles = { map: null };
  private readonly heard: EditorDispatch[] = [];
  private readonly refused: string[] = [];
  private store: ReturnType<typeof createUiStore> | null = null;

  /**
   * The API, as the client's `fetch`: the manifest, the activities, the organization the key
   * belongs to and the itinerary.
   */
  private readonly api: typeof fetch = (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);

    if (pathname === "/v1/tile-layers") {
      return Promise.resolve(json({ data: manifest }));
    }

    if (pathname === "/v1/activities") {
      return Promise.resolve(json({ data: [] }));
    }

    if (pathname === ORGANIZATION_LOOKUP_PATH) {
      return Promise.resolve(json({ data: organization }));
    }

    if (pathname === `/v1/itineraries/${ITINERARY_ID}`) {
      return Promise.resolve(json({ data: itineraryDetail }));
    }

    this.refused.push(pathname);

    return Promise.resolve(
      json({ errors: [{ code: "not_found", detail: "No such resource.", status: 404 }] }, 404),
    );
  };

  dispatches(): Promise<EditorDispatch[]> {
    return Promise.resolve([...this.heard]);
  }

  linePoint(where: "inside-zone" | "outside-zone"): Promise<[number, number] | null> {
    const map = this.handles.map?.raw;
    if (map === undefined) {
      return Promise.resolve(null);
    }

    const lines = layersDrawnFrom(map, ITINERARY_LINE_SOURCE_LAYER, "line");
    const fills = layersDrawnFrom(map, ZONE_FILL_SOURCE_LAYER, "fill");

    return Promise.resolve(
      canvasPointWhere(map, LINE_SEARCH_STEP, (point) => {
        const onLine = map.queryRenderedFeatures(point, { layers: lines }).length > 0;
        const inZone = map.queryRenderedFeatures(point, { layers: fills }).length > 0;

        return onLine && inZone === (where === "inside-zone");
      }),
    );
  }

  async mount(): Promise<void> {
    const container = document.getElementById("root");
    if (!container) {
      throw new Error("studioEditorHarness: the page has no #root to mount into");
    }

    const store = createUiStore();
    this.store = store;
    // A member's session: the token the integrator's server minted for USER_ID, which every
    // write the editor makes acts as, and for `studio-embedded`, the surface every studio host
    // runs on. Its payload, `{"surface":"studio-embedded"}`, is what the host reads.
    const client = new Mountaya({
      credential: {
        publishableKey: "pk_test_editor",
        sessionToken: {
          getSnapshot: () => ({
            error: undefined,
            isLoading: false,
            token: "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIn0.test-editor",
            userId: USER_ID,
          }),
          subscribe: () => () => {},
        },
      },
      fetch: this.api,
    });

    createRoot(container).render(
      <MountayaStudioHost
        behavior={{
          onDispatch: (event) => {
            this.heard.push({ code: event.errorCode ?? null, name: event.name, ok: event.ok });
          },
        }}
        client={client}
        // A member who may edit: the grants the verbs of a click are gated on.
        data={{ capabilities: ["authenticated", "editor", "embedding"], store }}
        itineraryId={ITINERARY_ID}
      >
        <Editor client={client} handles={this.handles} />
      </MountayaStudioHost>,
    );

    const deadline = performance.now() + MOUNT_TIMEOUT_MS;
    while (performance.now() < deadline) {
      await nextFrame();

      const map = this.handles.map?.raw;
      const open = store.getState().activeItinerary?.id === ITINERARY_ID;
      if (open && map?.loaded() === true && (await this.linePoint("outside-zone")) !== null) {
        return;
      }
    }

    const map = this.handles.map?.raw;
    const stood = [
      `itinerary open: ${String(store.getState().activeItinerary?.id === ITINERARY_ID)}`,
      `map loaded: ${String(map?.loaded() === true)}`,
      `layers: ${(map?.getStyle()?.layers ?? []).map((layer) => layer.id).join(" ") || "none"}`,
    ].join("; ");

    throw new Error(
      `studioEditorHarness: the scene did not open its itinerary and draw its tiles (${stood}); refused requests: ${this.refused.join(", ") || "none"}; dispatches: ${this.heard.map((entry) => `${entry.name}:${entry.ok ? "ok" : entry.code}`).join(", ") || "none"}`,
    );
  }

  refusedRequests(): Promise<string[]> {
    return Promise.resolve([...this.refused]);
  }

  state(): Promise<EditorState> {
    const state = this.store?.getState();

    return Promise.resolve({
      editLocked: state === undefined ? false : selectBaseMapLocked(state),
      editing: state?.segmentEditSession?.segmentId ?? null,
      selected:
        state?.selection == null ? null : { id: state.selection.id, kind: state.selection.kind },
      zoneId: state?.activeZone?.id ?? null,
    });
  }
}

window.studioEditorHarness = new StudioEditorHarnessImpl();

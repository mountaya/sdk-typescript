import type { CSSProperties } from "react";
import { useCallback, useEffect } from "react";

import type { MountayaMap, MountayaMapOptions } from "@mountaya/elements";
import { useLatestRef } from "@mountaya/elements-react";
import { ViewerMapView } from "@mountaya/elements-react/editor";
import { type CameraPlan, representativeStillFraction } from "@mountaya/elements/camera";
import type { MapClient, TileRequestTransform } from "@mountaya/elements/editor";
import { MAX_TILE_CACHE_SIZE, VideoRunEngine } from "@mountaya/elements/video";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { parkPreview, usePreviewPlanRefresh } from "../hooks/usePreviewPlanRefresh.js";
import { useVideoPreviewSeed } from "../hooks/useVideoPreviewSeed.js";
import { useVideoTileTransform } from "../hooks/useVideoTileTransform.js";
import { PreviewWatermark } from "./PreviewWatermark.js";
import { ProfileOverlayCanvas } from "./ProfileOverlayCanvas.js";

/**
 * previewFrameStyle is the box the MapLibre canvas mounts into: it fills the
 * aspect-true frame the preview stage sizes around it, with a clipped, rounded
 * edge, and no theme token maps onto a third-party render surface. The explicit
 * 100% sizing makes the box fill the stage frame so the map's own 100%×100% div
 * has a sized parent, and position:relative anchors the absolutely-positioned
 * profile overlay canvas to this framed box. containerType "size" makes it a
 * container-query context so the watermark overlay can size + inset itself in `cqmin`
 * (a fraction of the frame's short side) with no JS measurement, mirroring how the
 * recorder scales its composited mark by the frame's short side. Hoisted so the object
 * is a stable reference across renders.
 */
const previewFrameStyle = {
  borderRadius: "var(--mantine-radius-md)",
  containerType: "size",
  height: "100%",
  overflow: "hidden",
  position: "relative",
  width: "100%",
} satisfies CSSProperties;

/**
 * buildVideoRun is this application's half of the recording seam.
 *
 * A map carries no encoder unless something builds one, so the wizard's map is the only one
 * in this application that gets a `VideoRunEngine`: every other surface mounts the same
 * component and pays nothing for a subsystem it never drives. The engine reads the raw
 * MapLibre map (it samples frames off the canvas) and the shared event engine (it attaches a
 * render listener), both of which the facade publishes, so the seam needs nothing the surface
 * does not already hold.
 *
 * Hoisted because the map reads it once at construction: a fresh identity per render would
 * suggest a subsystem that could be swapped, and the recorder is bound to the map it was
 * built over.
 */
const buildVideoRun = (map: MountayaMap) =>
  new VideoRunEngine(map.raw, map.events, () => map.loadOrganization());

/**
 * PreviewMap mounts the dedicated wizard map, a `<ViewerMapView>`, and seeds it once a client is
 * live. The preview is shown and never edited, so it is the view-only map: it builds no edit
 * engine on the map that records frames, and loads neither the drawing library nor the
 * directions plugin.
 *
 * It is split from PreviewSurface so the seeding hook runs against the registered client
 * (registerVideoMap publishes it through ctx.videoMap for the preview and record tools), and so
 * the transport elsewhere reads the same wizard the map drives.
 *
 * The map is non-interactive and never writes the URL hash (a secondary surface must not clobber
 * the studio map's shareable view). It is built with preserveDrawingBuffer, so a record pass can
 * read the WebGL back buffer per frame, and with an enlarged maxTileCacheSize, so the flight-zoom
 * tiles the pre-flight warm pass loads stay resident through the flight rather than being evicted
 * and refetched (which would capture black mid-export).
 *
 * On client-ready it both registers the client with the provider (so ctx.videoMap resolves it for
 * the tools) and hands it to the wizard through onClient (so the seeding hook and the transport
 * share the one client). On mount it starts a paused preview at a representative travelling
 * fraction through the bus, so the surface opens on the selected camera style's framing (not the
 * wide establishing reveal); on unmount (the wizard closing, which unmounts the surface) it stops
 * the preview so no rAF flight outlives the view.
 *
 * It authenticates its tile requests with the transform it is handed, and derives one from
 * `mapClient` where it is handed none ({@link useVideoTileTransform}): the client's own credential,
 * with every request it claims asking for the published snapshot. Either way the map is handed a
 * transform rather than deriving its own, which reads the draft; the one exception is a client
 * whose Tile API address names no place, which the map then refuses in its own words.
 */
const PreviewMap = ({
  client,
  mapClient,
  onClient,
  plan,
  transformRequest,
}: {
  client: MapClient | null;
  mapClient: MountayaMapOptions["client"];
  onClient: (client: MapClient | null) => void;
  plan: CameraPlan;
  transformRequest?: TileRequestTransform | undefined;
}) => {
  const { dispatch } = useStudioDispatch();
  const { registerVideoMap, unregisterVideoMap } = useStudioHostRegistry();
  useVideoPreviewSeed(client);
  const tileTransform = useVideoTileTransform(mapClient, transformRequest);

  // The latest plan, read by the open-park effect without being a dependency: the effect
  // parks once when the client goes live (usePreviewPlanRefresh handles later edits), so
  // it reads the current plan's representative fraction rather than re-firing on every
  // plan change.
  const planRef = useLatestRef(plan);

  const onClientReady = useCallback(
    (next: MapClient) => {
      registerVideoMap(next);
      onClient(next);
    },
    [registerVideoMap, onClient],
  );

  const onClientDestroy = useCallback(() => {
    unregisterVideoMap();
    onClient(null);
  }, [unregisterVideoMap, onClient]);

  // Open the preview PARKED at a representative travelling fraction once the wizard map is live: a
  // seek to a pose just past the intro establishing beat (so the selected camera style shows
  // immediately), then a pause so the status (and the transport's Play affordance) reads idle. The
  // pause follows only a seek that parked: one a Play overtook while it warmed is left to that
  // flight. Parking, not playing: auto-flying the whole plan on a cold tile cache would saturate
  // the main thread right as the wizard opens, and the flight is one Play away (Play still starts
  // from frame 0). Stop on unmount so nothing outlives the surface. The dispatches are structured
  // no-ops until the route lands, so firing them on client transitions is safe; the route-arrival
  // re-park comes from the plan-refresh hook (route.set regenerates the plan).
  useEffect(() => {
    if (!client) {
      return;
    }

    void parkPreview(dispatch, representativeStillFraction(planRef.current));

    return () => {
      void dispatch("studio.video.preview.stop", {});
    };
  }, [dispatch, client, planRef]);

  return (
    <ViewerMapView
      client={mapClient}
      interactive={false}
      maxTileCacheSize={MAX_TILE_CACHE_SIZE}
      onClientDestroy={onClientDestroy}
      onClientReady={onClientReady}
      preserveDrawingBuffer
      transformRequest={tileTransform}
      // The one surface that records, so the one surface that builds an encoder. Every other
      // map in this application mounts without the seam and carries none of it, which is the
      // whole reason the recorder arrives through a factory rather than being wired in.
      video={buildVideoRun}
      withUrlHash={false}
    />
  );
};

/**
 * PreviewSurfaceProps carry the live wizard MapClient (held by the wizard so the
 * seeding hook and the transport share one client), the callback the wizard passes
 * to receive that client on map-ready/destroy, and the plan whose change restarts
 * the flight. The surface is frame-only: the preview stage owns the aspect-true
 * framing around it and the transport beneath it.
 */
interface PreviewSurfaceProps {
  client: MapClient | null;
  /**
   * The client this map draws through, and the transform that authorizes its tiles.
   *
   * Both arrive as props, because which credential a preview map carries is a strategy decision
   * this surface cannot make: the studio hands it its own map's client, and a host mounting the
   * wizard itself hands its own. A tile credential attaches to ONE origin, so a transform built
   * against the wrong one 401s every tile silently and reads as a route with no geometry rather
   * than as an error, which is why the transform, where the host states none, is derived from
   * `mapClient` itself.
   *
   * The transform has to pin the PUBLISHED snapshot. A video is a published artifact, so one
   * resolving the draft would record geometry no embed or share link serves. The derived one
   * does, and a host's own has to.
   */
  mapClient: MountayaMapOptions["client"];
  onClient: (client: MapClient | null) => void;
  plan: CameraPlan;
  transformRequest?: TileRequestTransform | undefined;
}

/**
 * PreviewSurface is the WYSIWYG preview's render surface: a dedicated view-only MapClient (not the
 * studio map; see {@link PreviewMap}) showing the exported route on the studio's base map, with the
 * live profile overlay composited on top while it is enabled and the brand watermark pinned to the
 * top-left (matching the recorder's baked-in corner mark).
 *
 * Framed to fill its parent, the preview stage sizes it to the plan's output aspect so the
 * fullscreen wizard frames the exact ratio the recorder targets (recorder dims follow the same
 * aspect via resolveDimensions). The map is its own client so toggling preserveDrawingBuffer for
 * capture never taxes the editor; the tools reach it through ctx.videoMap once registerVideoMap
 * publishes it.
 *
 * The surface seeds the wizard map to mirror the editor's base terrain, itinerary tiles, and label
 * language and frames the route; it draws no overlay the reader turned on in the editor.
 * usePreviewPlanRefresh restarts the flight on a plan edit through the bus, so a clicking user and
 * the director agent drive the same preview. This surface is mounted unconditionally by the shell
 * (no key, no step conditional) so its map mounts exactly once per wizard open.
 */
export const PreviewSurface = ({
  client,
  mapClient,
  onClient,
  plan,
  transformRequest,
}: PreviewSurfaceProps) => {
  usePreviewPlanRefresh(client, plan);

  // The profile overlay canvas is mounted only while the overlay is enabled; read the
  // flag narrowly so a units/design change does not re-render the surface, only the
  // canvas it gates. The canvas composites the same data band the recorder draws.
  const profileEnabled = useUiStore((state) => state.videoExport?.profile?.enabled ?? false);

  return (
    // mantine:exempt (see previewFrameStyle): the box the MapLibre canvas mounts
    // into, sized 100% to fill the stage's aspect-true frame with a clipped, rounded
    // edge and to anchor the absolutely-positioned profile overlay.
    //
    // ph-no-capture keeps the whole frame out of session replay, and it is the map
    // canvas inside it that matters: the recorder drives that exact surface with a
    // frozen clock, per-frame repaint-and-idle gating, gl.readPixels, and a retry
    // loop whose failure test is "did this frame come back black". Sampling the same
    // canvas concurrently adds GPU-to-CPU sync stalls to a pipeline that reads a
    // stall as a bad frame, so an export is worth more here than a replay of one.
    <div className="ph-no-capture" style={previewFrameStyle}>
      <PreviewMap
        client={client}
        mapClient={mapClient}
        onClient={onClient}
        plan={plan}
        transformRequest={transformRequest}
      />
      {profileEnabled ? <ProfileOverlayCanvas /> : null}
      <PreviewWatermark />
    </div>
  );
};

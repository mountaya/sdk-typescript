import { useEffect, useMemo, useRef } from "react";

import type { MapClient, WaypointEngineDraftChange } from "@mountaya/elements/editor";
import { findOverlay, paintZoomRange } from "@mountaya/elements/layers";
import { useLatestRef, useMountayaLayersManifest } from "@mountaya/elements-react";
import {
  POIS_OVERLAY_SLUG,
  recordWaypointDraftChange,
  type WaypointEditTooltipTexts,
  waypointEditTooltipText,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioEditCommitReporter } from "./useStudioEditCommitReporter.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * useStudioWaypointEditing owns the live interaction layer of a waypoint authoring session,
 * active only while the store's waypointEditSession slot is open.
 *
 * It is the human + agent shared editing surface seen from the app: every effect it runs is
 * keyed off the store session (which the editBegin / editCommit / editCancel tools open and
 * close), and every action it issues dispatches through the bus, so a human placing or
 * capturing a waypoint and the agent doing the same drive one mutation surface.
 *
 * It arms the waypoint engine in its own effect and supplies the waypoint
 * family's config to the shared `useStudioEditEngine` driver, which runs the
 * cursor → tooltip → subscribe → keyboard lifecycle and its exact inverse for
 * both authoring families. The pieces that are the waypoint family's own:
 * - the arming effect begins the waypoint engine (`beginWaypointEdit`, which
 *   paints the draft marker in the session's icon + color through the shared
 *   `DraftWaypointMarker`) and, on a `poi-pick` session, nudges the POIs overlay
 *   into zoom range so the user sees the features to click. The tool path
 *   (editCommit / editCancel / the cross-family teardown) disposes the engine,
 *   so the effect arms but never tears the engine down. The base cursor the
 *   driver locks differs by mode: a `point` edit locks `"none"` because its engine
 *   owns a DOM-rendered pointer cursor that paints the draft's icon-in-circle and
 *   tracks the pointer pixel-by-pixel, so the visible cursor IS the magnet rather
 *   than a satellite icon under a free-roaming OS arrow; a `poi-pick` edit is a
 *   select-an-existing-POI action, so it locks the native `"pointer"` and its
 *   engine paints no DOM cursor;
 * - the draft subscription hands each placement to `recordWaypointDraftChange`
 *   from `@mountaya/studio`, which dispatches
 *   `studio.itinerary.waypoint.editSetPosition` with the coordinate and the
 *   optional POI seed (the tool re-seeds the icon, colour and name from the POI's
 *   category, the last POI winning) unless the co-pilot is driving;
 * - the tooltip is single-line, its copy switching on `mode` (point vs poi-pick),
 *   whether a draft has landed, and whether the engine reports a POI under the
 *   cursor;
 * - the commit input carries the itinerary + the session's waypoint id (the bus
 *   reads the draft off the store).
 *
 * @param client The map the edit runs on, or null while none is mounted.
 */
export const useStudioWaypointEditing = (client: MapClient | null): void => {
  const { bus, context } = useStudioMapEditSeams();
  const words = useStudioScopedStrings(SECTIONS);
  const reportCommit = useStudioEditCommitReporter(null);
  const { manifest: layers } = useMountayaLayersManifest();

  // Narrow selectors: the layer mounts and tears down on the slot open and close,
  // and arms again when the session's waypoint id, intent or mode change (a second
  // open replaces the first). The draft's attributes are read off the store as a
  // session arms, so a placement, an icon or a colour within the session renders
  // nothing here.
  const waypointId = useUiStore((state) => state.waypointEditSession?.waypointId ?? null);
  const intent = useUiStore((state) => state.waypointEditSession?.intent ?? null);
  const mode = useUiStore((state) => state.waypointEditSession?.mode ?? null);
  const itineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  // The manifest is read for the poi-pick's zoom nudge alone: a manifest handed again
  // arms nothing, and the nudge runs once a manifest stands.
  const layersRef = useLatestRef(layers);
  const hasLayers = layers !== null && layers !== undefined;

  // The pointer-follow tooltip's mutable surface, all in refs so the controller
  // writes the node directly without a React render. The shared controller owns
  // the DOM mechanics; this hook keeps the live texts in a ref so the per-frame
  // text closure reads the latest locale.
  const textsRef = useRef<WaypointEditTooltipTexts>({
    clickAPoi: "",
    clickToCapture: "",
    clickToDrop: "",
    clickToMove: "",
  });
  // The active session's mode + hasDraft are read by the tooltip's per-frame
  // text closure. Held in refs so a draft landing does not re-attach the
  // controller; the engine writes the latest state through this seam.
  const modeRef = useRef<"point" | "poi-pick">("point");
  const hasDraftRef = useRef(false);
  // Whether the pointer is over a POI a click would capture, as the `poi-pick` engine reports
  // it through the seam its edit begins with. The tooltip reads it on its own frame, so its
  // line follows the hover with no render. It starts at false, as the engine does.
  const poiHoverRef = useRef(false);
  // The waypoint tooltip is single-line, so its hint ref is never driven; held
  // to satisfy the shared driver's config shape (the driver clears it on
  // teardown either way).
  const tooltipHintRef = useRef<((text: string | null) => void) | null>(null);

  // Keep the captured tooltip strings current as the language changes, without
  // re-running the lifecycle: the controller reads textsRef per frame. An open
  // session relabels on a language switch.
  useEffect(() => {
    textsRef.current = {
      clickAPoi: words.editing.waypointClickAPoi,
      clickToCapture: words.editing.waypointClickToCapture,
      clickToDrop: words.editing.waypointClickToDrop,
      clickToMove: words.editing.waypointClickToMove,
    };
  }, [words]);

  // The arming effect: drive the engine off the (client, session-identity)
  // inputs. The client owns the idempotency (re-arming the same {waypointId,
  // mode} is a no-op), so a re-render with an unchanged session never churns the
  // engine, and the next session that swaps in fires a single arming call. The
  // tool path (editCommit / editCancel / the cross-family teardown) is
  // responsible for disposal, so this effect never tears the engine down. It
  // arms only on the session IDENTITY (waypoint id, mode, intent) and the open
  // itinerary, never on the draft's attributes: those reach the engine through
  // editSetPosition and setWaypointDraftStyle, and the seed (the icon, the colour
  // and the starting coordinate) is read off the store as a session arms.
  useEffect(() => {
    const draft = context.ui.getState().waypointEditSession?.draft ?? null;
    modeRef.current = mode ?? "point";
    hasDraftRef.current = (draft?.lngLat ?? null) !== null;
    poiHoverRef.current = false;

    if (
      !client ||
      mode === null ||
      intent === null ||
      itineraryId === null ||
      waypointId === null ||
      draft === null
    ) {
      return;
    }

    client.beginWaypointEdit({
      initialColor: draft.color,
      initialIcon: draft.icon,
      initialLngLat: draft.lngLat,
      mode,
      waypointId,
      // The hover seam is a `poi-pick` edit's alone: a point edit reads no POI under its pointer.
      ...(mode === "poi-pick"
        ? {
            onPoiHoverChange: (isOverPoi: boolean) => {
              poiHoverRef.current = isOverPoi;
            },
          }
        : {}),
    });

    // Auto-zoom for `poi-pick`: the POI overlay's tiles only paint in a specific
    // zoom range, and the user expects to see the features immediately on arming.
    // The enrichment slug itself is auto-enabled by the editBegin tool handler;
    // the hook only does the camera nudge. The map's `OverlayZoomRange` is
    // `{slug, minzoom, maxzoom}`, and it is the window the overlay's LAYERS paint
    // across: a source's own `zoom_max` is where its tiles stop being served, past
    // which the map overzooms them, so the points of interest served to 15 still
    // paint at 18 and a camera there stays put. `paintZoomRange` is the one reading
    // of that window, the same one the published facade eases into, so the two
    // cannot answer differently about the same overlay.
    const layers = layersRef.current;
    if (mode === "poi-pick" && hasLayers && layers) {
      // `POIS_OVERLAY_SLUG` is the enrichment the pick shows under itself, so the reader sees
      // the features to click. The begin tool switches it on, and this hook reads its overlay
      // off the manifest for the zoom hint alone.
      const overlay = findOverlay({ overlays: layers.overlays ?? [] }, POIS_OVERLAY_SLUG);
      const range = overlay ? paintZoomRange(overlay.sources) : null;
      if (overlay && range !== null && range.minzoom <= range.maxzoom) {
        client.ensureOverlayInZoomRange({ ...range, slug: overlay.slug });
      }
    }
  }, [client, context, hasLayers, intent, itineraryId, layersRef, mode, waypointId]);

  // The waypoint family's config for the shared driver. Rebuilt each render from
  // the narrow selectors above; the driver reads it through a ref and re-arms
  // only on the `deps` below, so an unchanged session never churns the lifecycle.
  const config = useMemo<EditEngineConfig>(
    () => ({
      // buildCommitInput shapes the editCommit tool input from the session
      // identity. The store is the source of truth for the draft attributes the
      // tool handler reads off the session: the input stays narrow so a
      // malicious caller cannot inject draft data that bypasses the recorded
      // history.
      buildCommitInput: () => ({ itineraryId, waypointId }),
      bus,
      ctx: context,
      // The locked cursor differs by mode. A `point` edit hides the OS cursor
      // (`"none"`): its engine paints its own DOM cursor (the icon-in-circle
      // magnet), so the visible cursor is the draft itself, and the side panel's
      // icon/color flips reach that DOM cursor through setWaypointDraftStyle. A
      // `poi-pick` edit is a select-an-existing-POI action, not a drop-a-point
      // one, so it shows the native `"pointer"`: its engine paints no DOM cursor,
      // and the draft marker only lands once a POI is clicked.
      cursor: mode === "poi-pick" ? "pointer" : "none",
      // disarm is the waypoint family's teardown that does NOT touch the engine
      // (the tool path owns disposal): it only resets the per-frame draft flag so
      // a re-open reads a clean state.
      disarm: () => {
        hasDraftRef.current = false;
      },
      family: "waypoint",
      // A save that left the session open says so, as the segment family's does. The family
      // states no sentence for a refused save, so that press stays silent.
      onCommitResult: reportCommit,
      // The engine-to-session seam: `recordWaypointDraftChange` moves the session's draft to
      // each placement through editSetPosition (which, when a POI seed rides through, re-seeds
      // the icon, colour and name from its category), and drops a person's placement while the
      // co-pilot drives. The bus is the sole mutation surface; the hook never writes the store.
      subscribeDraft: (mapClient) =>
        mapClient.onWaypointDraftChange((change: WaypointEngineDraftChange) => {
          if (recordWaypointDraftChange(bus, context, change) !== "drop") {
            hasDraftRef.current = true;
          }
        }),
      // The waypoint tooltip is single-line: no secondary hint.
      tooltipHintRef,
      tooltipPrimaryText: () =>
        waypointEditTooltipText(
          textsRef.current,
          modeRef.current,
          hasDraftRef.current,
          poiHoverRef.current,
        ),
    }),
    [bus, context, itineraryId, mode, reportCommit, waypointId],
  );

  // The shared driver runs the cursor → tooltip → subscribe → keyboard lifecycle
  // and its exact inverse (the cursor unlock, the subscription detach, the
  // tooltip removal, then the waypoint family's non-engine `disarm`). The engine
  // itself is armed by the effect above and disposed by the tool path, so the
  // driver never touches it. The lifecycle is enabled only while the map is live
  // and a complete session is open, re-running on the session identity. Mutual
  // exclusion across families is enforced at the tool layer (the editBegin
  // handler), so the hook trusts it has the canvas.
  const enabled =
    client !== null &&
    waypointId !== null &&
    mode !== null &&
    intent !== null &&
    itineraryId !== null;
  useStudioEditEngine(client, enabled, config, [
    bus,
    context,
    intent,
    itineraryId,
    mode,
    waypointId,
  ]);
};

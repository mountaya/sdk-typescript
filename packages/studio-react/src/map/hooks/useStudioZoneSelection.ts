import { useEffect, useMemo } from "react";

import type { TileSource } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/editor";
import { ZONE_FILL_SOURCE_LAYER } from "@mountaya/elements/layers";
import { useMountayaLayersManifest } from "@mountaya/elements-react";
import { selectBaseMapLocked, zoneClickTarget } from "@mountaya/studio";

import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import { drawnByItinerary, itineraryLayerIdsOf } from "./useStudioItinerarySelection.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** UseStudioZoneSelectionOptions is what a surface states to {@link useStudioZoneSelection}. */
export interface UseStudioZoneSelectionOptions {
  /**
   * The tile sources the itinerary over the zones is drawn from, where they are not the layers
   * manifest's: the sources a surface hands useStudioItinerarySelection. An empty list states
   * that no itinerary is drawn.
   * @default the manifest's itinerary sources
   */
  readonly itinerarySources?: readonly TileSource[] | undefined;
}

/**
 * tileOrganizationId reads the organization a zone tile feature carries: an id, or null for a
 * personal zone, which belongs to none, and for an attribute the tile does not carry.
 */
const tileOrganizationId = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/**
 * useStudioZoneSelection wires interaction with the rendered zone tile geometry to the bus.
 *
 * Hovering any zone feature shows the pointer cursor (so a zone reads as clickable rather than
 * as something to pan over), and clicking one opens the zone panel bound to that zone: in EDIT
 * mode when the user may edit it, in read-only VIEW mode otherwise. It is the zone-family
 * counterpart of {@link useStudioItinerarySelection}: a human clicking a zone and the agent
 * opening one drive the same mutation surface, so it dispatches the existing studio.zone tools
 * rather than touching the store or the map directly.
 *
 * The zone tile only carries zones the caller may VIEW (the API's visibility filter), so every
 * rendered feature is readable. Editability is a finer grant, read off the tile feature by the
 * studio's `zoneClickTarget`: an organization's zone is editable when the user holds a write role
 * in it (`organization_id` in the writable-org set), whoever created it, and a personal zone, which
 * carries no `organization_id`, when the user is its creator (`created_by`): the same grant the
 * API enforces and the zone panel's permission gate mirrors. An editable click
 * dispatches studio.zone.openForEdit (which fetches the canonical geometry, frames it, and
 * arms the reshape engine); a read-only click dispatches studio.zone.openForView (which binds
 * + frames the zone WITHOUT arming any engine), so a viewer never starts an edit they could
 * not save.
 *
 * The viewer is the studio's own (`useStudioUserId`), and the organizations they write to are the
 * roster's (`useStudioOrganizations`). A zone whose scope the roster's `writeRefusal` refuses a
 * zone write in, a personal zone or one of an organization whose agreement does not include Map
 * Studio, opens read-only whoever its owner is, and a click on it when it is open resumes no
 * reshape: it stays readable and deletable, and nothing more.
 *
 * One click is one feature, the topmost under the point. The itinerary's lines and markers are
 * drawn over the zones, so the click's hit-test takes the itinerary's layers with the zones'
 * own: a click on a line that runs inside a zone reports the line, which is
 * useStudioItinerarySelection's to read, and the zone under it opens nothing. A surface that
 * draws the itinerary from sources of its own states them as `itinerarySources`, as it hands
 * them to useStudioItinerarySelection.
 *
 * Like the itinerary hook, the zone layer ids are NOT statically known: the GET
 * /v1/tile-layers manifest assigns each zone tile layer a per-source-prefixed id at
 * runtime, so the hook resolves them from the manifest by the stable source-layer
 * contract (`fills`). The pointer affordance lives on the map client's
 * onFeatureHover, so the handlers here are no-ops and the subscription exists only
 * to arm that built-in affordance over the zone geometry.
 *
 * NOTHING is subscribed while an authoring engine is armed (selectBaseMapLocked),
 * exactly as in useStudioItinerarySelection: a geometry edit owns the map for its
 * whole duration, so a zone under the pointer shows no cursor and swallows no
 * click until the session commits or cancels. A zone merely BOUND to the panel
 * (opened, not being reshaped) leaves the map interactive, so the Escape-then-
 * click-again re-arm below still works.
 *
 * @param client The map to read clicks on, or null while none is mounted.
 * @param options What the surface states about the itinerary drawn over the zones.
 */
export const useStudioZoneSelection = (
  client: MapClient | null,
  options?: UseStudioZoneSelectionOptions,
): void => {
  const { bus, context } = useStudioMapEditSeams();
  const { manifest: layers } = useMountayaLayersManifest();
  const currentUserId = useStudioUserId();
  const { writable, writeRefusal } = useStudioOrganizations();
  const { writableOrgIds } = writable;
  const itinerarySources = options?.itinerarySources;

  // Narrow selector: the subscription mounts and tears down on the armed-engine
  // flip only, never on a draft push inside a session.
  const editLocked = useUiStore(selectBaseMapLocked);

  // Resolve the zone layer ids from the zones overlay sources by their stable
  // source-layer, memoized so the subscription effect re-runs only when the
  // manifest changes rather than on every render (the arrays would otherwise be
  // fresh identities each time). A zone is one polygon, carried in `fills`, and
  // every layer styling it (its area, an outline) is subscribed; a layer on any
  // other source-layer fails the match and is skipped rather than subscribed to.
  const zoneLayerIds = useMemo(() => {
    const sources = layers?.zones?.sources ?? [];
    const ids: string[] = [];
    for (const source of sources) {
      for (const layer of source.layers) {
        if (layer.source_layer === ZONE_FILL_SOURCE_LAYER) {
          ids.push(layer.id);
        }
      }
    }

    return ids;
  }, [layers]);

  // The layers that draw the itinerary, over the zones. They join the click's hit-test and no
  // more: the pointer over a zone is the zones' own affordance.
  const itineraryLayerIds = useMemo(
    () => itineraryLayerIdsOf(itinerarySources ?? layers?.itineraries?.sources ?? []),
    [itinerarySources, layers],
  );

  useEffect(() => {
    // An armed authoring engine owns the map: subscribe nothing, so a zone under
    // the pointer neither shows the pointer cursor nor answers a click until the
    // session commits or cancels.
    if (!client || editLocked || zoneLayerIds.length === 0) {
      return;
    }

    // A click opens the zone the feature belongs to, and `zoneClickTarget` decides how: for
    // editing when the viewer may edit it, read-only otherwise, and for the zone already bound
    // to the panel it resumes the reshape in place. The bound zone is read at DISPATCH time off
    // the store, so binding a zone never re-attaches this listener. Every verb routes through
    // the bus, the one mutation surface.
    const detachZoneClick = client.onFeatureClick(
      [...zoneLayerIds, ...itineraryLayerIds],
      (hit) => {
        // The topmost feature under the point is the itinerary's: the click is its own hook's.
        if (drawnByItinerary(hit)) {
          return;
        }

        const target = zoneClickTarget(
          hit,
          context.ui.getState().activeZone,
          currentUserId,
          writableOrgIds,
        );
        if (target === null) {
          return;
        }

        // The scope the zone is kept in decides whether it takes an edit at all: the open zone's
        // own record, or the organization the tile feature carries.
        const owner =
          target.kind === "reshape"
            ? context.ui.getState().activeZone?.organization_id
            : tileOrganizationId(hit.properties.organization_id);
        const scopeRefused = target.kind !== "view" && writeRefusal?.("zone", owner) != null;
        if (scopeRefused && target.kind === "reshape") {
          return;
        }

        if (target.kind === "reshape") {
          void bus.dispatch(context, "studio.zone.editBegin", target.input);

          return;
        }

        void bus.dispatch(
          context,
          target.kind === "edit" && !scopeRefused
            ? "studio.zone.openForEdit"
            : "studio.zone.openForView",
          { zoneId: target.zoneId },
        );
      },
    );

    // Hovering any zone geometry shows the pointer cursor so a zone reads as
    // clickable rather than as something to pan. The map client's onFeatureHover
    // owns the cursor write (pointer on enter, cleared on leave), so the handler
    // here is a no-op: the subscription exists purely to arm that built-in
    // affordance over the zone geometry.
    const detachZoneHover = client.onFeatureHover(zoneLayerIds, {
      onEnter: () => {},
      onLeave: () => {},
    });

    return () => {
      detachZoneClick();
      detachZoneHover();
    };
  }, [
    client,
    bus,
    context,
    currentUserId,
    editLocked,
    itineraryLayerIds,
    writableOrgIds,
    writeRefusal,
    zoneLayerIds,
  ]);
};

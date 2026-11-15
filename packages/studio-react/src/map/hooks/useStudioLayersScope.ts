import { useEffect } from "react";

import { useMountayaMap } from "@mountaya/elements-react";

import { useCollectionScope } from "../../headless/hooks/useCollectionScope.js";

/**
 * useStudioLayersScope reads the layers manifest of the map in context for the studio's scope: the
 * organization whose collections the sidenav shows, or the personal space.
 *
 * The API answers a manifest for the scope it is read for, and every tile URL it hands out names
 * the scope, an overlay's and the itinerary and zone layers' alike. It lists the overlays a
 * credential draws there, or, to Mountaya's own pages, every overlay, the ones the scope does not
 * draw included, and its itinerary and zone layers draw the itineraries and zones the scope holds:
 * the reader's own in the personal space, an organization's in that organization, never another
 * space's. So the map the studio draws on reads the one of the scope the reader is in
 * (`MountayaMap.setLayersOrganization`), and every surface that reads the manifest off that map,
 * the layers panel, the overlay and enrichment bindings, the itineraries and zones drawn, follows
 * it as the reader moves from one scope to another.
 *
 * The scope is the collection scope the studio's URL names, with the personal space in any
 * spelling folded to none, which the API reads as the personal space. A studio with no URL seam
 * is in the personal space, and a map in context the scope is stated to once per change.
 *
 * Inert while no map is in context.
 */
export const useStudioLayersScope = (): void => {
  const map = useMountayaMap();
  const scope = useCollectionScope();

  useEffect(() => {
    map?.setLayersOrganization(scope ?? null);
  }, [map, scope]);
};

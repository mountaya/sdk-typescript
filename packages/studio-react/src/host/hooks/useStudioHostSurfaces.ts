import { type RefObject, useCallback, useMemo, useRef, useState } from "react";

import type { MapClient } from "@mountaya/elements/editor";
import type { CollabSeam, TabSurface } from "@mountaya/studio";

import type { StudioHostRegistry } from "../providers/hostRegistry.js";

/** StudioSurfaceRegistrations are the members of the host registry a surface registers through. */
type StudioSurfaceRegistrations = Omit<StudioHostRegistry, "bus" | "client">;

/** StudioHostSurfaces are the surfaces a studio registered with its host, and how each does. */
export interface StudioHostSurfaces {
  /** The editing map, read through its getter when a verb is dispatched. */
  readonly clientRef: RefObject<MapClient | null>;
  /** The collaboration session, read the same way. */
  readonly collabSeamRef: RefObject<CollabSeam | null>;
  /** The editing map as state, for the surfaces that render from it. */
  readonly mapClient: MapClient | null;
  /** The register and unregister pairs, one object for the mount's life. */
  readonly registrations: StudioSurfaceRegistrations;
  /** The tab surface, read through its getter when a verb is dispatched. */
  readonly tabsSurfaceRef: RefObject<TabSurface | null>;
  /** The wizard's recording map, read the same way. */
  readonly videoMapRef: RefObject<MapClient | null>;
}

/**
 * useStudioHostSurfaces holds what the surfaces beneath `MountayaStudioHost` register with it:
 * the editing map, the wizard's recording map, the collaboration session and the tab surface.
 *
 * The editing map is state as well, since surfaces render from it. The others live in refs
 * alone: each is read through its getter at dispatch, and a surface registering or clearing one
 * must not re-render the studio around it.
 */
export const useStudioHostSurfaces = (): StudioHostSurfaces => {
  const clientRef = useRef<MapClient | null>(null);
  const [mapClient, setMapClient] = useState<MapClient | null>(null);
  const videoMapRef = useRef<MapClient | null>(null);
  const collabSeamRef = useRef<CollabSeam | null>(null);
  const tabsSurfaceRef = useRef<TabSurface | null>(null);

  const onClientReady = useCallback((next: MapClient) => {
    clientRef.current = next;
    setMapClient(next);
  }, []);

  const onClientDestroy = useCallback(() => {
    clientRef.current = null;
    setMapClient(null);
  }, []);

  const registerVideoMap = useCallback((next: MapClient) => {
    videoMapRef.current = next;
  }, []);

  const unregisterVideoMap = useCallback(() => {
    videoMapRef.current = null;
  }, []);

  const registerCollab = useCallback((seam: CollabSeam) => {
    collabSeamRef.current = seam;
  }, []);

  const unregisterCollab = useCallback(() => {
    collabSeamRef.current = null;
  }, []);

  const registerTabs = useCallback((surface: TabSurface) => {
    tabsSurfaceRef.current = surface;
  }, []);

  const unregisterTabs = useCallback(() => {
    tabsSurfaceRef.current = null;
  }, []);

  const registrations = useMemo<StudioSurfaceRegistrations>(
    () => ({
      onClientDestroy,
      onClientReady,
      registerCollab,
      registerTabs,
      registerVideoMap,
      unregisterCollab,
      unregisterTabs,
      unregisterVideoMap,
    }),
    [
      onClientDestroy,
      onClientReady,
      registerCollab,
      registerTabs,
      registerVideoMap,
      unregisterCollab,
      unregisterTabs,
      unregisterVideoMap,
    ],
  );

  return { clientRef, collabSeamRef, mapClient, registrations, tabsSurfaceRef, videoMapRef };
};

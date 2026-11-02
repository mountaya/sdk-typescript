import { useMemo, useState } from "react";

import type { Mountaya } from "@mountaya/client";
import { browserGeolocation } from "@mountaya/elements/seams";
import { useLatestRef } from "@mountaya/elements-react";
import type {
  StudioCache,
  StudioPersistence,
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs,
  StudioUrlSeam,
  StudioViewer,
  ToolBus,
  ToolCapability,
  UiStoreApi,
} from "@mountaya/studio";
import { browserSaveFile } from "@mountaya/studio/seams";

import type { StudioOrganizations } from "../../headless/providers/organizations.js";
import type { StudioSeamOverrides } from "../../headless/providers/studio.js";
import type { StudioHostSurfaces } from "./useStudioHostSurfaces.js";

/** StudioToolContextOptions are what the host's tool context is built from. */
interface StudioToolContextOptions {
  /** The host's bus, whose dispatch surface the context hands a handler. */
  readonly bus: ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>;
  /** The cache every read and every invalidation goes through. */
  readonly cache: StudioCache;
  /** The client every write dispatches with. */
  readonly client: Mountaya;
  /** The gate a verb that asks is answered by. Read when a verb asks. */
  readonly confirm: NonNullable<StudioToolContext["confirm"]>;
  /** What the studio grants. Read when a verb is gated. */
  readonly grants: ReadonlySet<ToolCapability>;
  /** The host's roster, which is the handlers' scope seam. Read at dispatch. */
  readonly organizations: StudioOrganizations | undefined;
  /** Where the studio's own state is kept between sessions. */
  readonly persistence: StudioPersistence;
  /** The host's seams, each read at dispatch. */
  readonly seams: StudioSeamOverrides | undefined;
  /** The surfaces registered with the host, each read through its ref at dispatch. */
  readonly surfaces: StudioHostSurfaces;
  /** The studio's state. */
  readonly uiStore: UiStoreApi;
  /** The url seam a surface renders from. */
  readonly url: StudioUrlSeam | undefined;
  /** The viewer a surface renders from. */
  readonly viewer: StudioViewer;
}

/**
 * useStudioToolContext builds the tool context `MountayaStudioHost` hands every handler and
 * every surface.
 *
 * The context is one object for as long as what a SURFACE renders from it stands: the api, the
 * store, the url seam and the viewer, each read off it during render (`useStudioApi`,
 * `useStudioUrl`, `useStudioViewer`), so a new one of those is a new context and every reader
 * renders again. A bus built for another set of verbs is a new context too, since `bus` on the
 * context is that bus's dispatch surface. Everything else is a getter over a ref.
 *
 * @returns The context, one object while the client, the cache, the persistence, the store, the
 * url seam, the viewer and the bus stand.
 */
export const useStudioToolContext = ({
  bus,
  cache,
  client,
  confirm,
  grants,
  organizations,
  persistence,
  seams,
  surfaces,
  uiStore,
  url,
  viewer,
}: StudioToolContextOptions): StudioToolContext => {
  const { clientRef, collabSeamRef, tabsSurfaceRef, videoMapRef } = surfaces;

  // What a handler alone reads is read at dispatch, through these: the seams, the confirm gate,
  // the grants and the scope, as the map already is. A host states any of them again without
  // the context changing, and a handler reads what the host states now.
  const seamsRef = useLatestRef(seams);
  const confirmRef = useLatestRef(confirm);
  const grantsRef = useLatestRef(grants);
  const organizationsRef = useLatestRef(organizations);
  // The browser's geolocation, built once: the context answers it on every read where the host
  // names none, and a handler that compares the seam it read with the one it reads next has to
  // find the same object.
  const [browserLocation] = useState(browserGeolocation);

  return useMemo<StudioToolContext>(
    () => ({
      api: { cache, client, persistence },
      // The DISPATCH SURFACE, not the bus. `StudioToolContext.bus` is typed `ToolBusDispatch`,
      // and the whole class handed over would make that a claim the runtime does not keep: a
      // plugin's `run` holds this context, and a plugin shipped as plain JavaScript could reach
      // `unregister` and take a studio verb off the bus for the session. Registering and
      // observing are the owner's verbs, and the owner is the host.
      bus: bus.dispatcher,
      // The host's own seams, threaded into the CONTEXT rather than only into the React tree:
      // the planner a flight preview resolves on, the clock a banner dismisses by, the source a
      // "locate me" asks, and the ids a new waypoint or segment is minted with. A seam a consumer
      // can set and a handler cannot read is the defect `seams.formatters` shipped with, so each
      // bridge is built at the same time as its member. Each is optional on the context with a
      // defined absence of its own, so a host that sets none leaves every handler on its default.
      get cameraPlanner() {
        return seamsRef.current?.cameraPlanner;
      },
      get capabilities() {
        return grantsRef.current;
      },
      get clock() {
        return seamsRef.current?.clock;
      },
      get collab() {
        return collabSeamRef.current ?? undefined;
      },
      // One function for the context's life, which asks whichever gate the host states when a
      // verb asks: a `confirm` written inline is a new function on every render.
      confirm: (request) => confirmRef.current(request),
      // The studio's handlers answer a context with no geolocation as a device that has none.
      // A host that names no seam is in a page, so its absence is filled here with the browser's.
      get geolocation() {
        return seamsRef.current?.geolocation ?? browserLocation;
      },
      get ids() {
        return seamsRef.current?.ids;
      },
      get map() {
        return clientRef.current;
      },
      // Required on the context, so the host's absence is filled here with the browser's.
      get saveFile() {
        return seamsRef.current?.saveFile ?? browserSaveFile;
      },
      // The SAME object the React roster reads, handed to the handlers as their scope seam:
      // StudioOrganizations extends StudioScopeSeam and already declares its members (the
      // personal predicate, the write refusal and the writable set), so a host that wired the
      // roster has wired this too. Undefined falls back to the handlers' own defined absence,
      // where only an absent id is personal and no role is asked.
      get scope() {
        return organizationsRef.current;
      },
      get tabs() {
        return tabsSurfaceRef.current ?? undefined;
      },
      ui: uiStore,
      url,
      get videoMap() {
        return videoMapRef.current;
      },
      viewer,
    }),
    [
      browserLocation,
      bus,
      cache,
      client,
      clientRef,
      collabSeamRef,
      confirmRef,
      grantsRef,
      organizationsRef,
      persistence,
      seamsRef,
      tabsSurfaceRef,
      uiStore,
      url,
      videoMapRef,
      viewer,
    ],
  );
};

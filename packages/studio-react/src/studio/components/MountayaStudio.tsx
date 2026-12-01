import { Box, Group } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { lazy, type ReactElement, Suspense, useEffect, useMemo, useRef, useState } from "react";

import { useMountaya } from "@mountaya/client-react";
import type { MountayaMap, MountayaMapOptions } from "@mountaya/elements";
import {
  type ElementStyle,
  MountayaElementsProvider,
  useLatestRef,
} from "@mountaya/elements-react";
import { EditorMapView } from "@mountaya/elements-react/editor";
import type { CollabEngine } from "@mountaya/elements/collab";
import type { MapClient, MapViewport, TileRequestTransform } from "@mountaya/elements/editor";
import type { EmbedProfileSections } from "@mountaya/elements/profile";
import { timezoneViewport } from "@mountaya/elements/timezone";
import {
  defaultStudioConfig,
  type StudioConfig,
  type StudioConstraintResolver,
  type StudioToolContext,
  type StudioUrlSeam,
  selectActiveDraft,
} from "@mountaya/studio";
import { teardownActiveEditSession } from "@mountaya/studio/handlers";

import { MapAlerts } from "../../alerts/components/MapAlerts.js";
import { PoiOverlayMenu } from "../../controls/components/PoiOverlayMenu.js";
import { StudioControls } from "../../controls/components/StudioControls.js";
import { STUDIO_CONTROL_STACK_GAP } from "../../controls/rules/constants.js";
import { useStudioCopilotInset } from "../../copilot/hooks/useStudioCopilotInset.js";
import { AgentDrivingGuard } from "../../guards/components/AgentDrivingGuard.js";
import { UnsavedEditsGuard } from "../../guards/components/UnsavedEditsGuard.js";
import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioSessionHeld } from "../../host/hooks/useStudioSessionHeld.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { useStudioHostVideo } from "../../host/providers/hostVideo.js";
import { StudioEditorRootProvider } from "../../internal/providers/studioEditorRoot.js";
import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import { ItineraryProfilePanel } from "../../itinerary/components/ItineraryProfilePanel.js";
import { ItineraryProfileSheet } from "../../itinerary/components/ItineraryProfileSheet.js";
import { useProfileVisibility } from "../../itinerary/hooks/useProfileVisibility.js";
import { useWaypointCreateFollowUp } from "../../itinerary/hooks/useWaypointCreateFollowUp.js";
import { SegmentViaPopup } from "../../map/components/SegmentViaPopup.js";
import { useStudioMapBindings } from "../../map/hooks/useStudioMapBindings.js";
import { PanelRouter } from "../../panels/components/PanelRouter.js";
import { StudioSectionBoundary } from "../../primitives/components/StudioSectionBoundary.js";
import { STUDIO_COPILOT_SLIDE_MS, STUDIO_PROMPT_COLUMN_WIDTH } from "../../rules/sizing.js";
import { SearchTab } from "../../search/components/SearchTab.js";
import { useEmbeddedStudioConfig } from "../hooks/useEmbeddedStudioConfig.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "agentLock",
  "alerts",
  "confirm",
  "contextmenu",
  "controls",
  "copilot",
  "duplicate",
  "editCollection",
  "editor",
  "export",
  "failure",
  "formError",
  "geolocate",
  "itineraryForm",
  "layers",
  "manageCollections",
  "map",
  "newCollection",
  "organizationScope",
  "organizationSelect",
  "panelError",
  "preferences",
  "privacy",
  "profile",
  "prompt",
  "publish",
  "search",
  "segmentEditing",
  "segmentEditor",
  "segmentGroup",
  "segments",
  "share",
  "tabs",
  "waypointEditor",
  "zoneForm",
] as const;

/**
 * LazyContextMenuPopup is code-split behind the flag that opens it, on the
 * `LazyShareModal` precedent.
 *
 * Prefixed rather than named for the component: a bare `ContextMenuPopup` here would be a
 * second declaration of a name this package already declares, a lazy wrapper wearing the
 * component's name.
 */
const LazyContextMenuPopup = lazy(() =>
  import("../../map/components/ContextMenuPopup.js").then((module) => ({
    default: module.ContextMenuPopup,
  })),
);

/**
 * LazyExportModal is code-split behind the flag that opens it, on the
 * `LazyShareModal` precedent.
 *
 * Prefixed rather than named for the component: a bare `ExportModal` here would be a second
 * declaration of a name this package already declares, a lazy wrapper wearing the component's
 * name.
 */
const LazyExportModal = lazy(() =>
  import("../../modals/components/ExportModal.js").then((module) => ({
    default: module.ExportModal,
  })),
);

/**
 * LazySegmentGroupModal is code-split behind the flag that opens it, on the
 * `LazyShareModal` precedent.
 *
 * Prefixed rather than named for the component: this wraps a PUBLISHED component, so a bare
 * `SegmentGroupModal` here would be a second declaration of a name this package
 * already carries, a lazy wrapper wearing the component's name.
 */
const LazySegmentGroupModal = lazy(() =>
  import("../../itinerary/components/SegmentGroupModal.js").then((module) => ({
    default: module.SegmentGroupModal,
  })),
);

/**
 * LazyDuplicateItineraryModal is code-split behind the flag that opens it, on the
 * `LazyShareModal` precedent.
 *
 * Prefixed rather than named for the component: a bare `DuplicateItineraryModal` here would be
 * a second declaration of a name this package already declares, a lazy wrapper wearing the
 * component's name.
 */
const LazyDuplicateItineraryModal = lazy(() =>
  import("../../itinerary/components/DuplicateItineraryModal.js").then((module) => ({
    default: module.DuplicateItineraryModal,
  })),
);

/**
 * LazyWaypointDetailsModal is code-split behind the flag that opens it, on the `LazyShareModal`
 * precedent, and it is the one that most needs the boundary: the dialog brings a date-time
 * picker and a colour picker that a studio nobody has clicked a waypoint in should not download.
 *
 * The local binding is named apart from the component it loads, like every other lazy mount here.
 */
const LazyWaypointDetailsModal = lazy(() =>
  import("../../itinerary/components/WaypointDetailsModal.js").then((module) => ({
    default: module.WaypointDetailsModal,
  })),
);

/**
 * LazyRoadAccessModal is the dialog a restricted stretch's warning icon opens, code-split behind
 * the flag that opens it: a reader who never clicks a warning never downloads it.
 */
const LazyRoadAccessModal = lazy(() =>
  import("../../itinerary/components/RoadAccessModal.js").then((module) => ({
    default: module.RoadAccessModal,
  })),
);

/**
 * LazyDirectionsModal is the dialog that prints an itinerary's turn-by-turn directions,
 * code-split behind the flag that opens it: a reader who never prints never downloads it, and the
 * PDF renderer behind it loads only when the sheet is generated.
 */
const LazyDirectionsModal = lazy(() =>
  import("../../directions/components/DirectionsModal.js").then((module) => ({
    default: module.DirectionsModal,
  })),
);

/**
 * LazyLocationPermissionModal is code-split behind the flag that opens it, on the
 * `LazyShareModal` precedent.
 *
 * Prefixed rather than named for the component: a bare `LocationPermissionModal` here would be
 * a second declaration of a name this package already declares, a lazy wrapper wearing the
 * component's name.
 */
const LazyLocationPermissionModal = lazy(() =>
  import("../../modals/components/LocationPermissionModal.js").then((module) => ({
    default: module.LocationPermissionModal,
  })),
);

/**
 * LazyCopilotPanel is code-split behind the flag that opens it, on the
 * `LazyShareModal` precedent.
 *
 * Prefixed rather than named for the component: a bare `CopilotPanel` here would be a second
 * declaration of a name this package already declares, a lazy wrapper wearing the component's
 * name.
 */
const LazyCopilotPanel = lazy(() =>
  import("../../agent/components/CopilotPanel.js").then((module) => ({
    default: module.CopilotPanel,
  })),
);

const LazyShareModal = lazy(() =>
  import("../../share/components/ShareModal.js").then((module) => ({ default: module.ShareModal })),
);

/**
 * LazyShareCollectionModal is code-split for the same reason as the itinerary share
 * modal: it pulls in the mint/rotate/disable mutation wiring and the confirm dialogs
 * behind the shared link shell, and is opened rarely. React.lazy needs a default
 * export, so the named modal export is adapted here at the single mount site.
 *
 * Prefixed rather than named for the component, like every lazy mount here: a bare
 * `ShareCollectionModal` here would be a second declaration of a name this package already
 * declares, a lazy wrapper wearing the component's name.
 */
const LazyShareCollectionModal = lazy(() =>
  import("../../collections/components/ShareCollectionModal.js").then((module) => ({
    default: module.ShareCollectionModal,
  })),
);

/**
 * LazyManageCollectionsModal, LazyNewCollectionModal and LazyEditCollectionModal are code-split
 * behind the flags that open them, on the `LazyShareModal` precedent: each is opened rarely, and
 * the new and edit dialogs bring the collection form between them.
 *
 * Prefixed rather than named for the component, since each wraps a component this package
 * declares under that name.
 */
const LazyManageCollectionsModal = lazy(() =>
  import("../../collections/components/ManageCollectionsModal.js").then((module) => ({
    default: module.ManageCollectionsModal,
  })),
);

const LazyNewCollectionModal = lazy(() =>
  import("../../collections/components/NewCollectionModal.js").then((module) => ({
    default: module.NewCollectionModal,
  })),
);

const LazyEditCollectionModal = lazy(() =>
  import("../../collections/components/EditCollectionModal.js").then((module) => ({
    default: module.EditCollectionModal,
  })),
);

/**
 * LazyVideoExportWizard is the export-as-video wizard, code-split behind the export that opens it:
 * it brings a second map, the encoder and the camera's trajectory maths, which a reader who never
 * exports a video never downloads.
 *
 * Prefixed rather than named for the component, like every lazy mount here: the wizard is
 * published from `@mountaya/studio-react/video`, and a bare `VideoExportWizard` here would be a
 * second declaration of its name.
 */
const LazyVideoExportWizard = lazy(() =>
  import("../../video/components/VideoExportWizard.js").then((module) => ({
    default: module.VideoExportWizard,
  })),
);

/**
 * studioRootStyle sizes the studio root to the full dynamic viewport and makes it
 * the positioning context for the absolute-positioned chrome below; Mantine has no
 * dvh prop. Hoisted so the object is a stable reference across renders.
 */
const studioRootStyle = { height: "100dvh", position: "relative" } satisfies CSSProperties;

/**
 * elevationAnchorBaseStyle is the full-width bottom anchor inset from both edges; the
 * zIndex sits the panel above the map canvas but below MapLibre popups + portalled
 * modals. Hoisted so the object is a stable reference across renders.
 */
const elevationAnchorBaseStyle = {
  bottom: 16,
  left: 16,
  position: "absolute",
  right: 16,
  zIndex: 2,
} satisfies CSSProperties;

/**
 * dockedProfileSections is the docked profile's structural sections for the
 * height estimate the visibility resolver reads. The analysis section is reserved
 * conservatively even though it is drawn only for a viewer with the `profile-insights`
 * entitlement (`withInsights`) and on hover or focus, so the estimate errs
 * toward clearing an open floating panel rather than under-reserving and letting the
 * panel collide with the profile. Hoisted so the object is a stable reference the
 * visibility hook keys on across renders.
 */
const dockedProfileSections = {
  showAnalysis: true,
  showCharacteristics: true,
  showElevation: true,
} satisfies EmbedProfileSections;

/**
 * promptAnchorBaseStyle is the absolute-positioned anchor over the map canvas holding
 * the agent prompt panel and the POI control; the zIndex sits the row above the map
 * chrome. Hoisted so the object is a stable reference across renders.
 */
const promptAnchorBaseStyle = {
  left: 16,
  position: "absolute",
  top: 16,
  zIndex: 10,
} satisfies CSSProperties;

/**
 * promptRowStyle is the positioning context the search results dropdown drops
 * from. Sized to the row's content (the prompt column plus the gap plus the POI
 * button), it lets the absolutely-positioned dropdown span the row's full width
 * so its right edge lands flush with the POI button's, whatever width the
 * button's status badge gives it. Hoisted so the object is a stable reference
 * across renders.
 */
const promptRowStyle = { position: "relative", width: "max-content" } satisfies CSSProperties;

/**
 * MountayaStudioProps state the seams a studio cannot answer for itself.
 *
 * Everything on this list is a HOST decision rather than a missing feature, and each one has
 * an answer only the host has: which credential its tiles carry, where its terrain comes from,
 * what its camera is allowed to do, which slice of its router the studio may patch, which
 * collaboration sessions it runs, and which of its own surfaces it wants dropped into the
 * layout. Everything else (the map lifecycle, the bus, the store, the viewer, the copy, the
 * alerts) arrives through `MountayaStudioHost` above this component and is never repeated here.
 */
export interface MountayaStudioProps {
  /**
   * A class of your own on the editor's root element.
   *
   * Merged with nothing (this root carries no class of the package's own), so it simply lands.
   * What it is FOR is the case the host's `className` cannot reach: the editor is one child of the
   * host, and a layout that sizes the editor differently from the chrome beside it has to name the
   * editor.
   *
   * A styling hatch, which a surface takes when a host places it itself, as
   * `apiShape.test.tsx` records.
   */
  readonly className?: string | undefined;
  /**
   * Inline style on the editor's root element, merged OVER the layout this surface needs.
   *
   * `ElementStyle` rather than React's `CSSProperties`, so `style={{ "--mtya-accent": "#7048e8" }}`
   * type-checks: that spelling is the documented theming seam and `CSSProperties` refuses it.
   *
   * The root's own `height: 100dvh` and `position: relative` are written first and a value here
   * wins, which is deliberate: an editor embedded in a panel rather than filling a window has to
   * be able to say `style={{ height: "100%" }}`, which the root's own values would otherwise
   * refuse from outside.
   */
  readonly style?: ElementStyle | undefined;
  /**
   * The client the map draws through.
   *
   * Omitted, it is the HOST's client, which is the right answer wherever one credential serves
   * both the reads and the tiles. State it where the map's does not match (a signed-in studio
   * that rides a session cookie for tiles and a key for everything else), and the two halves
   * stay independent.
   *
   * Whichever client ends up here is also what the tile transform is DERIVED from: its
   * browser-safe credential, its tile-API origin, its language. That is why the two are separate
   * props rather than one seam and why neither is required: see `transformRequest` below.
   *
   * Its credential is held to the host's rule: under a host rendering the Embedded Studio (the
   * default), a publishable key given no session token, and a session token minted for another
   * surface than `studio-embedded`, are refused with a configuration error before the map draws a
   * tile; a share token and the browser's own session are taken, and under a host declaring
   * `data.surface: "embedding"` (Mountaya's hosted embed) a key with any session, or none, is
   * accepted. While its session's first token is on its way, the map is not built, so none of its
   * requests goes out without the token; the host waits the same way for its own client only.
   *
   * Its credential also decides the map's credit line. A client carrying a publishable key draws
   * the tile credits, always: the page it is mounted on answers for the licences of the tiles it
   * shows. A client riding the browser's own session, which only Mountaya's own pages hold,
   * draws none.
   */
  readonly mapClient?: MountayaMapOptions["client"] | undefined;
  /**
   * Overrides the transform that stamps a credential onto each tile request.
   *
   * Omitted, the map derives one from whichever client is drawing it: its browser-safe
   * credential, its tile-API origin as the ONLY host allowed to receive that credential, and
   * its language. That derivation is narrower than anything a caller would write by hand:
   * it follows a client repointed at a local stack or a proxy, where a hand-written origin
   * would keep naming the public host and silently authenticate nothing.
   *
   * Supply one for what the credential projection cannot know: a share token scoped to a
   * single path prefix, a `surface=published` opt-in, an origin the client does not speak to.
   * `createTransformRequest` from `@mountaya/elements` builds it, and takes `scoped` and
   * `next` for exactly those cases.
   *
   * A secret-key client projects no credential at all, so the derived default authenticates
   * as nobody rather than putting a server-side key on a map.
   */
  readonly transformRequest?: TileRequestTransform | undefined;
  /**
   * The terrain tiles the base map bakes its relief from, as a TileJSON or XYZ template.
   *
   * A URL rather than a provider, because every DEM source this speaks to is one of those two,
   * and which one serves elevation (under whose key) is the host's answer.
   *
   * The answers, most explicit first: this prop, then the host's `assets.demUrl`, then the
   * layers manifest's own `elevation`. Set none of them and the map renders flat rather than
   * firing a request that cannot succeed.
   */
  readonly demTilesUrl?: string | undefined;
  /**
   * Which controls the studio offers, and which terrains and overlays it may show.
   *
   * It is a prop rather than something the studio resolves because both halves of the resolution
   * are the host's: whose stored defaults apply, and which terrains and overlays their viewers are
   * offered. Spread the default and narrow what you mean to narrow.
   *
   * @default defaultStudioConfig, everything on and restricted to nothing
   */
  readonly config?: StudioConfig | undefined;
  /**
   * Whether the map's WebGL context preserves its drawing buffer.
   *
   * Keep it off unless something reads the canvas out of band (a session recorder, a screenshot
   * service): preserving the buffer costs a copy per frame on every pan.
   *
   * @default false
   */
  readonly preserveDrawingBuffer?: boolean | undefined;
  /**
   * The camera's limits: a zoom floor and ceiling, and a boundary it may not leave.
   *
   * A RESOLVER rather than a value, so the host keeps which organization is authoritative and
   * how a geofence is spelled on its wire. Omitted, the camera is unconstrained.
   */
  readonly constraints?: StudioConstraintResolver | undefined;
  /**
   * The slice of the host's URL the studio mirrors its map state into, and restores it from on
   * mount.
   *
   * Two answers, most explicit first: this prop, then the host's `behavior.url`, the seam the
   * verbs write through. A host that states the seam on `MountayaStudioHost` states it once.
   * With neither, the studio still works and does not survive a reload: the terrain, the
   * overlay, the enrichments and the time offset are held in the store alone.
   *
   * @default the host's `behavior.url`, and the inert seam where the host states none
   */
  readonly url?: StudioUrlSeam | undefined;
  /**
   * The live collaboration session for the open itinerary.
   *
   * Separate from the zone's, because the two resources are edited through different tools and a
   * reader can hold a lock on one while another holds the other. Omitted, the editor works
   * exactly as it does for a single author.
   */
  readonly collabEngine?: CollabEngine | null | undefined;
  /**
   * The live collaboration session for the open zone.
   *
   * The zone half of the pair above, and independent of it for the same reason. Omitted, zone
   * editing works exactly as it does for a single author.
   */
  readonly zoneCollabEngine?: CollabEngine | null | undefined;
  /**
   * The Google Maps key the Street View surfaces probe coverage and open a panorama with.
   *
   * Omitted, the pegman and the context menu's Street View action are not offered, which is
   * the honest absence: a control that opens nothing is worse than one that is not there.
   */
  readonly googleMapsApiKey?: string | undefined;
  /** The draggable handle a reader drops onto the map to open Street View. */
  readonly streetViewHandle?: ReactNode;
  /**
   * The elevation panel, drawn inside the studio's own docked sheet.
   *
   * Omitted, the sheet draws the studio's own profile ({@link ItineraryProfilePanel}), as
   * Mountaya's map studio does. Pass a render prop to draw another in its place, or one that
   * returns `null` to draw none.
   *
   * A render prop rather than a node, because the sheet resolves how much room the panel has
   * from the live geometry around it (an open floating panel collapses the profile to its
   * stat bar), and that answer is the studio's to make and the panel's to obey.
   *
   * @example
   * ```tsx
   * const profile = (collapsed: boolean) => (
   *   <ItineraryProfilePanel collapsed={collapsed} showAnalysis={false} />
   * );
   *
   * <MountayaStudio elevationPanel={profile} />;
   * ```
   */
  readonly elevationPanel?: ((collapsed: boolean) => ReactNode) | undefined;
  /**
   * The host's own portalled surfaces, mounted inside the studio's element context so they
   * read the same glyphs, copy and map.
   *
   * Rendered unconditionally: whether a wizard's chunk is loaded is the host's decision, and
   * every one of these gates on a store slot the host can read through `useUiStore`.
   */
  readonly modals?: ReactNode;
}

/**
 * MountayaStudio is the assembled editor: a map, everything drawn over it, and every surface
 * the studio raises for itself.
 *
 * It reads the bus, the tool context, the store and the map lifecycle from
 * `MountayaStudioHost` above it, so a sidenav rendered outside this component drives the same
 * map and the same store: the agent and a clicking reader share one mutation surface, and
 * there is no second one to keep in step. Once the map client is live and an itinerary is
 * active it frames the whole itinerary through the same tool the agent would use, keyed on the
 * itinerary id so opening a different one reframes.
 *
 * What it draws on the map is every itinerary and zone the viewer can reach, as vector-tile
 * overlays authorized by the tile transform, inside whatever camera limits `constraints`
 * states. Over the map sit the control stack, the floating panels, the search row, the
 * co-pilot, the docked elevation profile and the alert strip, every one of them gated by the
 * resolved `config` and driving the one bus.
 *
 * Mount it under a `MountayaStudioHost`; it takes no required prop. The map client and the tile
 * transform are derived from the host's client, and everything else on the props is a surface of
 * the host's own that it wants placed in the layout, or a seam whose absence is a defined answer.
 */
export const MountayaStudio = (props: MountayaStudioProps): ReactElement => {
  // The map facade the published elements drive, handed back by MapView once the style has
  // loaded. State rather than a ref: the controls compute their inert state from it and the
  // compass subscribes to its camera, so they have to re-render when it arrives. The setter
  // is stable, which MapView requires: a fresh identity would rebuild the map.
  const [elementsMap, setElementsMap] = useState<MountayaMap | null>(null);

  // This component exists ONLY to put the provider above `StudioRoot`, and that placement is
  // the whole point rather than a nesting preference. A hook reads the context of whatever
  // renders it, never the context its own JSX mounts, so with the provider inside the tree
  // below, `useStudioMapSync` and every other map hook would resolve `useMountayaMap()` from
  // the HOST's provider, which carries no map. The layers manifest would never be fetched,
  // `resolveBaseTerrain` would have no terrains to resolve, `setBaseTerrain` would never run, and
  // the map would keep the empty style it is constructed with: a blank canvas, no tiles, no
  // attribution, and not one request made.
  //
  // It states the map and NOTHING else, which is what the provider's inheritance is for: a
  // host's glyph tables, language and copy travel through this mount untouched.
  //
  // The editor root's ref is held here for the same reason: the map hooks run in `StudioRoot`,
  // which also renders the element, so the ref is stated one component above it. A surface that
  // mounts something in the root, the edit tooltip among them, reads it there and so lands in
  // this studio's root on a page that holds another.
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <MountayaElementsProvider map={elementsMap}>
      <StudioEditorRootProvider rootRef={rootRef}>
        <StudioRoot {...props} onMapReady={setElementsMap} rootRef={rootRef} />
      </StudioEditorRootProvider>
    </MountayaElementsProvider>
  );
};

/**
 * StudioRootProps are the public props plus the map handback and the root's ref. `onMapReady` is
 * internal: it travels down to `EditorMapView` and back up to the provider above, which is the
 * one edge a consumer never wires. `rootRef` is the ref `MountayaStudio` states to the hooks
 * beneath it, attached here to the element that carries the editor root attribute.
 */
interface StudioRootProps extends MountayaStudioProps {
  readonly onMapReady: (map: MountayaMap | null) => void;
  readonly rootRef: RefObject<HTMLDivElement | null>;
}

/**
 * renderStudioProfile is the docked profile a host that states no `elevationPanel` gets: the
 * studio's own, as the map studio draws it. Hoisted, so the render prop keeps one identity.
 */
const renderStudioProfile = (collapsed: boolean): ReactElement => (
  <ItineraryProfilePanel collapsed={collapsed} />
);

/** StudioRoot is MountayaStudio's body, mounted below the elements provider. */
const StudioRoot = ({
  className,
  collabEngine = null,
  config = defaultStudioConfig,
  constraints,
  demTilesUrl,
  elevationPanel = renderStudioProfile,
  googleMapsApiKey,
  mapClient,
  modals,
  preserveDrawingBuffer,
  streetViewHandle,
  style,
  transformRequest,
  onMapReady,
  rootRef,
  url,
  zoneCollabEngine = null,
}: StudioRootProps): ReactElement => {
  const { dispatch } = useStudioDispatch();
  const ctx = useStudioToolContext<StudioToolContext>();
  const { client, onClientDestroy, onClientReady } = useStudioHostRegistry();
  // The host's client, when the map was not given one of its own. Read unconditionally because
  // a hook is, and because the host guarantees an answer: it either mounted the provider or
  // inherited one, and refused to mount at all when neither.
  const hostClient = useMountaya();
  const resolvedMapClient = mapClient ?? hostClient;
  // The map's tiles ride the studio's own session, as everything else the studio asks does. The
  // host holds the studio back while its own client's first token is on its way, and a map
  // client of the studio's own has a session the host never sees: while ITS first token is on its
  // way, no map is built, so no style, sprite, glyph or tile goes out under the key alone, to be
  // counted or refused. The refusals hold at every render: a map client carrying a key alone, or
  // a token minted for another surface.
  const mapHeld = useStudioSessionHeld(resolvedMapClient, "MountayaStudio's mapClient");
  // Every binding of the store to the map, as `@mountaya/studio-react/map` publishes them in one
  // call: a host binding its own map calls the same hook and gets the same studio.
  useStudioMapBindings(client, { collabEngine, constraints, demTilesUrl, url, zoneCollabEngine });
  // An Embedded Studio is held to its organization's safety rules: no time slider its time
  // control refuses, and no layers control over a cap that leaves nothing to pick.
  const heldConfig = useEmbeddedStudioConfig(config);
  // Opens the details dialog on a waypoint the moment a create commits, so describing the place
  // is part of putting it down rather than a second errand through the row's menu. A surface of
  // the studio's own, so it is mounted here and not among the map's bindings.
  useWaypointCreateFollowUp();

  // Seed the camera near the user's region from the browser timezone. Computed once: MapView
  // reads it at construction. An active itinerary's fitBounds overrides it on client-ready, so
  // the seed only matters with no itinerary open; a null lookup leaves MapView's own default in
  // place.
  //
  // The environment read is HERE and the lookup is in `@mountaya/elements/timezone`, which is
  // the arrangement `MountayaMap` uses for a label language: it reads the client's request
  // language first and the browser's only where the client states none, and hands it to a pure
  // `clampMapLanguage` of `@mountaya/elements/i18n`. A timezone table is a geographic fact and
  // belongs to the rendering family; asking the browser what time it thinks it is, is not.
  //
  // This is the one `Intl` read in this package. The `Clock` seam reads the time and nothing
  // about where the reader is, so the zone stays an environment read here.
  const initialViewport = useMemo(() => {
    let timeZone: string | undefined;

    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      // An environment without a full `Intl` (an old runtime, a stripped polyfill). There is no
      // seed to be had, and the map's own default is the right answer rather than a failure.
      timeZone = undefined;
    }

    return timezoneViewport(timeZone) ?? undefined;
  }, []);

  // The fitBounds effect keys off the active itinerary id; the Street View and context-menu
  // open flags are read in StudioWorkspace, where their JSX lives.
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);

  // The dispatch and the tool context are read when each is used, through a ref. A host may
  // hand the studio a new context while it is mounted (a viewer that resolves, a url seam that
  // is replaced), and neither effect below is about that: the camera is framed once per
  // itinerary and map, and a session is discarded once, when the studio leaves.
  const dispatchRef = useLatestRef(dispatch);
  const ctxRef = useLatestRef(ctx);

  // The map the camera was last framed on. Its first framing lands at once rather than flying.
  // A map that has just mounted is still being given its zoom window (the organization's limits,
  // the floor of an overlay turned on at load), and a window applied while a flight is under its
  // floor clamps the zoom with a jump, which ends the flight wherever it was: an itinerary handed
  // to the studio at mount then opened on a view of no route at all. Landing on the route puts the
  // camera inside any window that admits it, so a window applied after it moves nothing. Every
  // later framing on the same map, an itinerary switched to, keeps the flight.
  const framedOn = useRef<MapClient | null>(null);

  useEffect(() => {
    if (!client || !activeItineraryId) {
      return;
    }

    const cold = framedOn.current !== client;
    framedOn.current = client;

    // A null `segmentId` frames every segment, which is the whole itinerary. Routed through the
    // bus so the human-load path and the agent share the one camera mutation surface.
    void dispatchRef.current(
      "studio.map.fitBoundsToSegment",
      cold ? { animate: false, segmentId: null } : { segmentId: null },
    );
  }, [dispatchRef, client, activeItineraryId]);

  // Tear an open authoring session down when the studio unmounts, and at no other time. The
  // editing hooks park their engines when they unmount, and leaving must also end the store
  // session and dispose the map's editor through the single `teardownActiveEditSession` path,
  // the one an itinerary switch and a sidenav-back route through: a `poi-pick` that
  // auto-enabled the POIs overlay restores the enrichment snapshot and the base-map lock
  // releases. The effect lists the ref alone, which is one object for the mount, so its cleanup
  // never runs on a render: a cleanup keyed on the context would discard the reader's draft and
  // its undo history each time the host handed down a new one. A no-op when nothing is armed.
  useEffect(
    () => () => {
      teardownActiveEditSession(ctxRef.current);
    },
    [ctxRef],
  );

  // The studio root backs the docked profile's height-aware visibility measured in
  // StudioWorkspace: the hook reads this element's height (and the open floating panel's
  // bottom edge) to resolve whether the profile shows its full chart, collapses to the
  // stat bar, or hides entirely so a short window never buries an open panel behind it.
  // Its ref is `MountayaStudio`'s, handed in.
  return (
    // mantine:exempt (see studioRootStyle): 100dvh height + position:relative to
    // anchor the absolute-positioned chrome below.
    <Box
      className={className}
      ref={rootRef}
      // The host's own style lands AFTER the layout this root needs, so an editor mounted in a
      // panel rather than a window can state its own height without a cast or a wrapper.
      style={{ ...studioRootStyle, ...style }}
      {...{ [EDITOR_ROOT_ATTRIBUTE]: true }}
    >
      {/* The agent-threads provider is NOT here. Wrapping this root would give the lock boundary
          (StudioWorkspace) and the agent panel one run-state source; it sits on
          `MountayaStudioHost`, which is strictly higher, so chrome that is a SIBLING of the
          map (a sidenav, a header) reads the same run state, which it cannot from here. */}
      <StudioWorkspace
        client={client}
        config={heldConfig}
        elevationPanel={elevationPanel}
        googleMapsApiKey={googleMapsApiKey}
        initialViewport={initialViewport}
        mapClient={resolvedMapClient}
        mapHeld={mapHeld}
        modals={modals}
        onClientDestroy={onClientDestroy}
        onClientReady={onClientReady}
        onMapReady={onMapReady}
        preserveDrawingBuffer={preserveDrawingBuffer}
        rootRef={rootRef}
        streetViewHandle={streetViewHandle}
        transformRequest={transformRequest}
      />
    </Box>
  );
};

/**
 * StudioWorkspaceProps thread the map lifecycle + resolved config + the two
 * construction-time MapView seeds (initial viewport, tile-request transform)
 * down to the lock boundary. The Studio root owns the client-driven hooks and
 * memos; StudioWorkspace owns only the JSX and the agent-driving lock, which is
 * why it lives below the provider where the run state is readable.
 */
interface StudioWorkspaceProps {
  client: MapClient | null;
  config: StudioConfig;
  elevationPanel: MountayaStudioProps["elevationPanel"];
  googleMapsApiKey: string | undefined;
  initialViewport: MapViewport | undefined;
  mapClient: MountayaMapOptions["client"];
  /** Whether the map client's first session token is on its way, which holds the map unbuilt. */
  mapHeld: boolean;
  modals: ReactNode;
  onClientDestroy: () => void;
  onClientReady: (client: MapClient) => void;
  onMapReady: (map: MountayaMap | null) => void;
  preserveDrawingBuffer: boolean | undefined;
  rootRef: RefObject<HTMLDivElement | null>;
  streetViewHandle: ReactNode;
  transformRequest?: TileRequestTransform | undefined;
}

/**
 * StudioWorkspace is the studio's interaction surface. While a chat's run drives the
 * workspace the lock is BLANKET but visible, not a full-app scrim: every control goes
 * inert (the touched segment/waypoint rows, carrying the co-pilot's editing badge;
 * the floating layers and preferences panels; the whole top-right map control stack;
 * Street View; the search bar and the POI control; the docked profile's sheet handle
 * and segment chooser; the editor's add buttons, form fields, actions menu, Save
 * footer, and back button; and the map's right-click context menu's mutating actions).
 * Each reads the shared run lock through useAgentDriving (mirrored from the run state
 * by AgentThreadsProvider) and, where the reason is not obvious, explains itself with a
 * lock tooltip. Preferences lock with the rest: the run reads units and language, so a
 * change mid-run desyncs the world view it was seeded with.
 *
 * Some things stay live, because the lock is unusable otherwise: the co-pilot's Stop
 * control and composer, the transcript's own question and suggestion cards (the run
 * asking the user to act), and the raw canvas pan/zoom gestures, so the user watches
 * the run, answers it, and can interrupt it. AgentDrivingGuard refuses router navigation
 * + browser close for the run's duration (leaving mid-run would race the run's tool
 * calls). UnsavedEditsGuard stays mounted for the ordinary unsaved-edit flow when the
 * agent is idle.
 */
const StudioWorkspace = ({
  client,
  config,
  elevationPanel,
  googleMapsApiKey,
  initialViewport,
  mapClient,
  mapHeld,
  modals,
  onClientDestroy,
  onClientReady,
  onMapReady,
  preserveDrawingBuffer,
  rootRef,
  streetViewHandle,
  transformRequest,
}: StudioWorkspaceProps): ReactElement => {
  const words = useStudioScopedStrings(SECTIONS);
  // The tile credits ride an Embedded Studio's map, the one whose client carries a publishable
  // key: the integrator's page answers for the licences of the tiles it shows by drawing them,
  // and the studio offers no way to drop them there. A map riding the browser's own session is
  // Mountaya's own application, which credits the tiles itself.
  const drawsCredits = mapClient.transport.mapCredential.publishableKey !== undefined;
  const contextMenuOpen = useUiStore((state) => state.contextMenu !== null);
  // The open floating panel (layers/preferences), or null. It keys the panel's error boundary,
  // and the docked profile reads whether one is open (see StudioProfileDock).
  const openPanel = useUiStore((state) => state.openPanel);

  // The open floating panel's element, which the docked profile measures against. A ref: a
  // transient layout measurement, not reactive state.
  const panelRef = useRef<HTMLDivElement>(null);

  // The co-pilot panel docks full-height to the left edge and slides in over the map when
  // an AI tab is active AND an itinerary or zone is being edited (Search, or leaving the
  // editor, slides it shut). It is editor-scoped, so deriving `open` off the active
  // resource closes it when the user steps back to the list with no tab-state change to
  // race the leave navigation (see useCopilotOpen). While it is open, the left-anchored
  // map chrome (the always-on search bar and the docked elevation profile) insets past
  // its width, read through the inset a host laying out its own studio reads, so nothing
  // sits behind it; the inset transition rides the same duration as the panel's slide so
  // they move as one, honouring prefers-reduced-motion.
  const copilotInset = useStudioCopilotInset();
  const copilotOpen = copilotInset > 0;
  // Latched rather than tracked. The panel slides shut, so unmounting it the instant the flag
  // turns off would cut the animation off at its first frame, and a session that has opened the
  // co-pilot once has already paid for the module, so there is nothing left to save by dropping
  // it. What the latch buys is the session that never opens it at all, which is most of them.
  const copilotEverOpen = useRef(false);
  if (copilotOpen) {
    copilotEverOpen.current = true;
  }
  const copilotMounted = copilotEverOpen.current;
  const reduceMotion = useReducedMotion();
  const leftInset = copilotInset + 16;
  const slideTransition = reduceMotion ? undefined : `left ${STUDIO_COPILOT_SLIDE_MS}ms ease`;
  const promptAnchorStyle = useMemo<CSSProperties>(
    () => ({ ...promptAnchorBaseStyle, left: leftInset, transition: slideTransition }),
    [leftInset, slideTransition],
  );
  const elevationAnchorStyle = useMemo<CSSProperties>(
    () => ({ ...elevationAnchorBaseStyle, left: leftInset, transition: slideTransition }),
    [leftInset, slideTransition],
  );

  return (
    // The elements read their glyphs, their copy, their theme and the map itself from here,
    // so the provider wraps the whole workspace rather than the control stack alone: the
    // docked elevation profile is an element too, and it sits at the other end of the tree.
    //
    // It states the map and NOTHING else, which is what the provider's inheritance is for:
    // a host's glyph tables, language and copy travel through this mount untouched, and the
    // map is the one thing that could not have been stated above it, because the surface
    // below builds it.
    <>
      {/* Built once the map client's first token has landed: the surfaces around it already
          wait for a map, as they do while one is being built. */}
      {mapHeld ? null : (
        <EditorMapView
          ariaLabel={words.map.ariaLabel}
          client={mapClient}
          initialViewport={initialViewport}
          onClientDestroy={onClientDestroy}
          onClientReady={onClientReady}
          onMapReady={onMapReady}
          preserveDrawingBuffer={preserveDrawingBuffer}
          transformRequest={transformRequest}
          withAttribution={drawsCredits}
          withUrlHash
        />
      )}
      <StudioControls
        config={config}
        googleMapsApiKey={googleMapsApiKey}
        streetViewHandle={streetViewHandle}
      />
      {/* Keyed by the panel it shows: an error one panel threw leaves with that panel, and the
          next one opens under a boundary that has caught nothing. */}
      <StudioSectionBoundary key={openPanel ?? "closed"}>
        <PanelRouter config={config} panelRef={panelRef} />
      </StudioSectionBoundary>
      <StudioProfileDock
        elevationPanel={elevationPanel}
        panelOpen={openPanel !== null}
        panelRef={panelRef}
        rootRef={rootRef}
        style={elevationAnchorStyle}
      />
      <MapAlerts />
      {contextMenuOpen ? (
        <Suspense fallback={null}>
          <LazyContextMenuPopup
            client={client}
            googleMapsApiKey={googleMapsApiKey}
            withStreetviewControl={config.withStreetviewControl}
          />
        </Suspense>
      ) : null}
      {/* The ask-the-user prompt raised when a gesture lands on an existing handle of
          the segment being edited: remove that point, or route through it again. The
          popup guards on its own store slot, so it costs nothing while no edit is open. */}
      <SegmentViaPopup client={client} />
      <StudioDialogs mapClient={mapClient} />
      {modals}
      <UnsavedEditsGuard />
      <StudioPromptBar style={promptAnchorStyle} />
      {/* The co-pilot is the heaviest surface in the package (a markdown renderer, a syntax
          highlighter and the transcript around them), and a session that never opens it should
          never fetch it. Mounted once the panel has opened, and kept mounted after, so it slides
          shut rather than vanishing. */}
      {copilotMounted ? (
        <StudioSectionBoundary>
          <Suspense fallback={null}>
            <LazyCopilotPanel />
          </Suspense>
        </StudioSectionBoundary>
      ) : null}
      <AgentDrivingGuard />
    </>
  );
};

/**
 * StudioProfileDockProps place the docked elevation profile and say what it is measured against.
 */
interface StudioProfileDockProps {
  readonly elevationPanel: MountayaStudioProps["elevationPanel"];
  /** Whether a floating panel (layers, preferences) is open above the profile. */
  readonly panelOpen: boolean;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  /** The bottom anchor's style, its left inset sliding past the open co-pilot panel. */
  readonly style: CSSProperties;
}

/**
 * StudioProfileDock is the docked elevation profile, shown for an active persisted itinerary or
 * an active draft (import or suggest: `selectActiveDraft` resolves whichever flow holds one).
 *
 * It is height-aware: "chart" shows the full area chart, "bar" collapses it to the stat bar while
 * a floating panel is open, and "hidden" removes it on a window too short for even the bar to
 * clear the panel, which drops under the top-right controls with no lower bound and so is never
 * buried behind the profile. The whole profile rides the Collapse the chart uses, so it slides out
 * and back with one vertical motion.
 */
const StudioProfileDock = ({
  elevationPanel,
  panelOpen,
  panelRef,
  rootRef,
  style,
}: StudioProfileDockProps): ReactElement => {
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  const draftActive = useUiStore((state) => selectActiveDraft(state) != null);
  const profileVisibility = useProfileVisibility({
    panelOpen,
    panelRef,
    rootRef,
    sections: dockedProfileSections,
  });

  return (
    // mantine:exempt (see elevationAnchorBaseStyle, which `style` is derived from): a full-width
    // bottom anchor above the map canvas and below popups and portalled modals.
    <Box style={style}>
      {activeItineraryId || draftActive ? (
        <StudioSectionBoundary>
          <ItineraryProfileSheet expanded={profileVisibility !== "hidden"}>
            {elevationPanel?.(profileVisibility === "bar")}
          </ItineraryProfileSheet>
        </StudioSectionBoundary>
      ) : null}
    </Box>
  );
};

/**
 * StudioDialogs mounts the studio's code-split dialogs, each once its store slot opens it. One
 * selector per surface reads the flag that already opened it, so a boundary adds a subscription
 * rather than a second source of truth about what is open, and a dialog opening re-renders this
 * list rather than the workspace around it.
 *
 * `mapClient` is the studio map's own client, which the video wizard's preview draws through.
 */
const StudioDialogs = ({
  mapClient,
}: {
  readonly mapClient: MountayaMapOptions["client"];
}): ReactElement => {
  // A share target names its entity, and each entity has its own sheet: `studio.share.open`
  // writes either kind into the one share slot.
  const shareOpen = useUiStore((state) => state.share?.kind === "itinerary");
  const collectionShareOpen = useUiStore((state) => state.share?.kind === "collection");
  const exportOpen = useUiStore((state) => state.exportTarget !== null);
  const segmentGroupOpen = useUiStore((state) => state.segmentGroupEdit !== null);
  const duplicateOpen = useUiStore((state) => state.itineraryDuplicate !== null);
  const manageCollectionsOpen = useUiStore((state) => state.collectionsTarget !== null);
  const newCollectionOpen = useUiStore((state) => state.openModal === "newCollection");
  const editCollectionOpen = useUiStore((state) => state.collectionToEdit !== null);
  const geolocatePromptOpen = useUiStore((state) => state.geolocatePromptOpen);
  const waypointDetailsOpen = useUiStore((state) => state.waypointDetailsDialog !== null);
  const roadAccessOpen = useUiStore((state) => state.roadAccessDialog !== null);
  const directionsOpen = useUiStore((state) => state.directionsTarget !== null);

  return (
    <>
      {shareOpen ? (
        <Suspense fallback={null}>
          <LazyShareModal />
        </Suspense>
      ) : null}
      {exportOpen ? (
        <Suspense fallback={null}>
          <LazyExportModal />
        </Suspense>
      ) : null}
      {segmentGroupOpen ? (
        <Suspense fallback={null}>
          <LazySegmentGroupModal />
        </Suspense>
      ) : null}
      {duplicateOpen ? (
        <Suspense fallback={null}>
          <LazyDuplicateItineraryModal />
        </Suspense>
      ) : null}
      {manageCollectionsOpen ? (
        <Suspense fallback={null}>
          <LazyManageCollectionsModal />
        </Suspense>
      ) : null}
      {newCollectionOpen ? (
        <Suspense fallback={null}>
          <LazyNewCollectionModal />
        </Suspense>
      ) : null}
      {editCollectionOpen ? (
        <Suspense fallback={null}>
          <LazyEditCollectionModal />
        </Suspense>
      ) : null}
      {collectionShareOpen ? (
        <Suspense fallback={null}>
          <LazyShareCollectionModal />
        </Suspense>
      ) : null}
      {geolocatePromptOpen ? (
        <Suspense fallback={null}>
          <LazyLocationPermissionModal />
        </Suspense>
      ) : null}
      {/* The waypoint dialog, mounted ONCE for the whole studio. Every surface that can point at
          a place (the sidenav row, its `…` menu, the marker on the map, the mark on the
          elevation profile, and the create footer the moment a new one is saved) opens this
          one, through the store slot rather than by owning a copy of it. */}
      {waypointDetailsOpen ? (
        <Suspense fallback={null}>
          <LazyWaypointDetailsModal />
        </Suspense>
      ) : null}
      {roadAccessOpen ? (
        <Suspense fallback={null}>
          <LazyRoadAccessModal />
        </Suspense>
      ) : null}
      {directionsOpen ? (
        <Suspense fallback={null}>
          <LazyDirectionsModal />
        </Suspense>
      ) : null}
      <StudioVideoExport mapClient={mapClient} />
    </>
  );
};

/**
 * StudioVideoExport mounts the export-as-video wizard while a video export is open: the itinerary
 * menu's "Export as video" opens one through `studio.video.open`, and the wizard's close clears it.
 *
 * It reads the open export's itinerary id ALONE, never the slice that holds it. A preview or a
 * recording writes that slice at every frame of its flight, and a read of the whole slice here
 * would render the wizard, its preview map among it, at each one; the wizard reads each field it
 * draws through a selector of its own. Keyed on the id, so an export of another itinerary starts
 * a wizard of its own rather than inheriting the last one's map and recording.
 *
 * The preview draws through the studio map's own client, so it reads under the credential the
 * editor reads under, and from INSIDE the studio's element context, where the map's layer
 * catalogue resolves the base map the preview mirrors. What only a host can say (the director's
 * remedy, the transform the preview's tiles ride, the answer to a stale AI configuration) is the
 * host's `behavior`, and each has a stated absence.
 *
 * A component of its own, so the host's bindings changing renders this mount and not every dialog
 * beside it.
 */
const StudioVideoExport = ({
  mapClient,
}: {
  readonly mapClient: MountayaMapOptions["client"];
}): ReactElement | null => {
  const itineraryId = useUiStore((state) => state.videoExport?.itineraryId ?? null);
  const { invalidateAiConfig, recoveryAddendum, transformRequest } = useStudioHostVideo();

  return itineraryId === null ? null : (
    <Suspense fallback={null}>
      <LazyVideoExportWizard
        invalidateAiConfig={invalidateAiConfig}
        itineraryId={itineraryId}
        key={itineraryId}
        mapClient={mapClient}
        recoveryAddendum={recoveryAddendum}
        transformRequest={transformRequest}
      />
    </Suspense>
  );
};

/**
 * StudioPromptBar holds the always-on search bar and the POI control over the map canvas. The POI
 * control is an organization member's, as the overlays it switches are. Both go inert while the
 * co-pilot drives: a search activation moves the camera and the selection, and the POI switches
 * change the tiles the run reasons over.
 */
const StudioPromptBar = ({ style }: { readonly style: CSSProperties }): ReactElement => {
  const agentDriving = useAgentDriving();

  return (
    // mantine:exempt (see promptAnchorBaseStyle, which `style` is derived from): an
    // absolute-positioned anchor over the map canvas, its left inset sliding past the open
    // co-pilot panel.
    <Box style={style}>
      {/* mantine:exempt (see promptRowStyle): the row is the positioning
            context the search results dropdown drops from, sized to its content so
            the dropdown's right edge aligns with the POI button's. The POI button
            stays a flow child of the row (not wrapped on its own) so the dropdown
            never overlays it. */}
      <Box style={promptRowStyle}>
        {/* The search↔POI horizontal gap reuses the top-right control stack's
              vertical gap token so the two control clusters read with one rhythm. */}
        <Group align="flex-start" gap={STUDIO_CONTROL_STACK_GAP}>
          <StudioSectionBoundary>
            <Box w={STUDIO_PROMPT_COLUMN_WIDTH}>
              <SearchTab disabled={agentDriving} />
            </Box>
          </StudioSectionBoundary>
          <PoiOverlayMenu disabled={agentDriving} />
        </Group>
      </Box>
    </Box>
  );
};

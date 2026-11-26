import { Box } from "@mantine/core";
import type { CSSProperties, ReactElement, ReactNode, RefObject } from "react";
import { lazy, Suspense, useCallback, useRef, useState } from "react";

import type { MountayaMap, MountayaMapOptions } from "@mountaya/elements";
import type { MapClient, TileRequestTransform } from "@mountaya/elements/editor";
import type { EmbedProfileSections } from "@mountaya/elements/profile";
import {
  type ElementStyle,
  MountayaElementsProvider,
  useLatestRef,
} from "@mountaya/elements-react";
import { useTilesAccessRequired, ViewerMapView } from "@mountaya/elements-react/editor";
import type {
  EmbedConfig,
  EmbedSafetyRules,
  EmbedZoomRange,
  ItinerarySurface,
  ReadyMessage,
  StudioConfig,
  StudioToolContext,
} from "@mountaya/studio";

import { MapAlerts } from "../../alerts/components/MapAlerts.js";
import { StudioControls } from "../../controls/components/StudioControls.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioDemUrl, useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioSessionHeld } from "../../host/hooks/useStudioSessionHeld.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { StudioEditorRootProvider } from "../../internal/providers/studioEditorRoot.js";
import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import { ItineraryProfileSheet } from "../../itinerary/components/ItineraryProfileSheet.js";
import { useProfileVisibility } from "../../itinerary/hooks/useProfileVisibility.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";
import { useEmbedDisplaySeed } from "../../map/hooks/useEmbedDisplaySeed.js";
import { PanelRouter } from "../../panels/components/PanelRouter.js";
import { useViewerActivation } from "../hooks/useViewerActivation.js";
import { useViewerCollectionSpecification } from "../hooks/useViewerCollectionSpecification.js";
import { useViewerEmbedConfig } from "../hooks/useViewerEmbedConfig.js";
import { useViewerFraming } from "../hooks/useViewerFraming.js";
import { useViewerMapBindings } from "../hooks/useViewerMapBindings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "agentLock",
  "alerts",
  "contextmenu",
  "export",
  "layers",
  "map",
  "preferences",
  "profile",
  "publish",
  "waypointEditor",
  "zoneForm",
] as const;

/**
 * LazyWaypointDetailsModal is the waypoint dialog, code-split behind the flag that opens it.
 *
 * The boundary matters more here than in the in-app studio: this surface is an iframe on
 * somebody else's page, and the dialog brings a date-time picker and a colour picker that a
 * visitor who never clicks a marker should not pay for. The local binding is named apart from
 * the component it loads, so a bare `WaypointDetailsModal` here cannot read as a second
 * declaration of a name this package declares.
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
 * LazyExportModal is the export dialog, code-split behind the flag that opens it: an embed whose
 * visitor never downloads the itinerary never requests the dialog. Named apart from the
 * component it loads, as every lazy mount here is.
 */
const LazyExportModal = lazy(() =>
  import("../../modals/components/ExportModal.js").then((module) => ({
    default: module.ExportModal,
  })),
);

/**
 * LazyDirectionsModal is the dialog the directions map control opens, code-split behind the flag
 * that opens it: an embed whose visitor never prints the directions never requests the dialog,
 * and the PDF renderer behind it loads only when the sheet is generated. Named apart from the
 * component it loads, as every lazy mount here is.
 */
const LazyDirectionsModal = lazy(() =>
  import("../../directions/components/DirectionsModal.js").then((module) => ({
    default: module.DirectionsModal,
  })),
);

/**
 * LazyContextMenuPopup is the right-click readout, code-split behind the flag that opens it: an
 * embed whose visitor never right-clicks the map never requests the popup. Named apart from the
 * component it loads, as every lazy mount here is.
 */
const LazyContextMenuPopup = lazy(() =>
  import("../../map/components/ContextMenuPopup.js").then((module) => ({
    default: module.ContextMenuPopup,
  })),
);

/**
 * embedRootStyle sizes the embed surface to fill its iframe viewport and makes
 * it the positioning context for the absolute control overlays + the
 * tiles-required overlay below. Hoisted so the object is a stable reference across
 * renders; Mantine has no full-viewport positioned-root prop combination.
 */
const embedRootStyle = {
  height: "100dvh",
  position: "relative",
  width: "100%",
} satisfies CSSProperties;

/**
 * elevationAnchorStyle is the full-width bottom anchor inset from both edges,
 * mirroring the in-app studio's elevation anchor; the zIndex sits the panel above
 * the map canvas but below MapLibre popups + portalled overlays. Hoisted so the
 * object is a stable reference across renders.
 */
const elevationAnchorStyle = {
  bottom: 16,
  left: 16,
  position: "absolute",
  right: 16,
  zIndex: 2,
} satisfies CSSProperties;

/**
 * The zoom range the viewer locks its camera to, declared once on `@mountaya/studio` beside the
 * rule that applies it (`embedConstraintsFor`) and republished here, beside the prop that takes it.
 */
export type { EmbedZoomRange };

/**
 * MountayaStudioViewerProps are what a read-only viewer shows and the answers only its host has.
 *
 * Required: the resolved `embedConfig`, the `mapClient` the map draws through, and the
 * `zoomRange` the camera is locked to. Every other member is a surface the host places in the
 * layout or a seam whose absence is a defined answer.
 */
export interface MountayaStudioViewerProps {
  /**
   * A class of your own on the viewer's root element.
   *
   * The viewer is mounted OUTSIDE `MountayaStudioHost` (on a share page, inside an iframe), so
   * the host's own `className` is not available to it and this is the only way to reach the
   * element. Merged with nothing, because this root carries no class of the package's own.
   *
   * A styling hatch, which a surface takes when a host places it itself, as
   * `apiShape.test.tsx` records.
   */
  readonly className?: string | undefined;
  /**
   * Inline style on the viewer's root element, merged OVER the layout this surface needs.
   *
   * `ElementStyle` rather than React's `CSSProperties`, so `style={{ "--mtya-accent": "#7048e8" }}`
   * type-checks: the documented theming spelling, which `CSSProperties` refuses.
   *
   * The root's own full-height layout is written first and a value here wins, which is the case
   * this prop exists for: an embed in a fixed-aspect iframe is the COMMON viewer and `100dvh` is
   * the wrong height for it.
   */
  readonly style?: ElementStyle | undefined;
  /**
   * What the viewer is showing, fully resolved: the itinerary or collection, the terrain and
   * overlay it opens on, which controls and profile sections it offers, and the reader's
   * language. The host resolves it (from a publishable key, a URL, its own stored defaults,
   * or all three), and this surface derives the control config and seeds the display state
   * from it through the bus.
   */
  readonly embedConfig: EmbedConfig;
  /**
   * The client the map draws through, which the tile transform is derived from unless
   * `transformRequest` states one.
   *
   * Both must authenticate as the SAME audience. The point of a viewer is that what a
   * publisher previews is what a visitor gets, and a client reading as the owner behind a
   * transform reading as a visitor breaks exactly that, silently, because each half works.
   *
   * Its credential is held to the host's rule: under a host rendering the Embedded Studio (the
   * default), a publishable key given no session token, and a session token minted for another
   * surface than `studio-embedded`, are refused with a configuration error before the map draws a
   * tile; a share token and the browser's own session are taken, and under a host declaring
   * `data.surface: "embedding"` (Mountaya's hosted embed) a key with any session, or none, is
   * accepted. While its session's first token is on its way, the viewer shows its cover alone: no
   * map is built, no read is made and no ready event is posted until the token lands, so none of
   * its requests goes out without the token, and the ready deadline counts from then.
   */
  readonly mapClient: MountayaMapOptions["client"];
  /**
   * onReady fires each time the initial view settles, on a cold load and again on every
   * content switch, carrying what an iframe host needs to size and identify what it is
   * showing. A viewer mounted inside an iframe posts it to the parent page; one rendered on
   * a page of its own omits it, because there is nobody to notify. One that throws stops
   * nothing: the view has settled and the cover has lifted by then, and its fault is raised on
   * a microtask, where the page's own error handling sees it.
   */
  readonly onReady?: ((payload: Omit<ReadyMessage, "type">) => void) | undefined;
  /**
   * The security boundary a runtime override is re-clamped to.
   *
   * A viewer inside an iframe accepts configuration from the page around it, so it folds
   * those overrides over `embedConfig` and clamps the result to the SAME rules the host
   * applied when it resolved the config. Omitted, no override is accepted, which is the
   * right answer for a surface nobody outside can reconfigure.
   */
  readonly safetyRules?: EmbedSafetyRules | undefined;
  /**
   * Read the PUBLISHED snapshot rather than whatever the credential would otherwise
   * resolve to.
   *
   * A visitor's credential already selects the publication, so a real viewer leaves this
   * off. A PREVIEW does not: it authenticates as the owner in order to open at all, and
   * would otherwise read the editor's draft. It must move in lockstep with the tile
   * transform's option of the same name: one without the other paints draft geometry under
   * a published elevation profile, or the reverse.
   *
   * It also selects the snapshot a collection's specification is read for, whose extent a
   * collection embed opens on. That read goes through the client rather than the transform, so
   * this is what keeps the extent on the itineraries the tiles draw. The docked profile is handed
   * the same snapshot as its `surface` option, so the reader's pace re-times the published route.
   */
  readonly publishedSurface?: boolean | undefined;
  /**
   * Override which controls the surface offers.
   *
   * Omitted, they are derived from `embedConfig`: the publisher's own toggles, which is
   * what a third-party embed should honour. A first-party surface passes its own resolved
   * config instead, so a shared view offers what that host offers rather than what an
   * arbitrary publisher enabled.
   */
  readonly studioConfig?: StudioConfig | undefined;
  /**
   * Override the transform that stamps a credential onto each tile request.
   *
   * Omitted, the map derives one from the client drawing it: `MountayaStudioProps` documents
   * the derivation and when a surface has to state its own.
   */
  readonly transformRequest?: TileRequestTransform | undefined;
  /**
   * The cold-load cover, told whether it should still be showing.
   *
   * A render prop because the studio owns the TIMING (the cover comes down when the
   * constraints hook reports the initial view framed, with a timeout backstop), and the host
   * owns what is drawn until then. Without one the map's default centre is visible for the
   * moment before the framing lands.
   */
  readonly cover?: ((visible: boolean) => ReactNode) | undefined;
  /**
   * What to draw over the map while the API refuses its tiles (a 401, a 402 or a 403).
   *
   * A page served to visitors passes a neutral state that names nothing to do, as a share link
   * and an embed do; a signed-in host may pass its own sign-in. Omitted, the map stays empty.
   */
  readonly tilesRequiredOverlay?: ReactNode;
  /**
   * The docked elevation profile, drawn inside the viewer's own sheet.
   *
   * A render prop rather than a node: which sections it shows comes from the config, and how
   * much room it has is resolved from the live geometry around it, so both are the studio's
   * to decide and the panel's to obey.
   */
  readonly elevationPanel?: ((options: ViewerProfileOptions) => ReactNode) | undefined;
  /** The draggable handle a reader drops onto the map to open Street View. */
  readonly streetViewHandle?: ReactNode;
  /** The Google Maps key the Street View surfaces probe coverage and open a panorama with. */
  readonly googleMapsApiKey?: string | undefined;
  /**
   * The host's own portalled surfaces, mounted inside the viewer's element context so they
   * read the same glyphs, copy and map. Rendered unconditionally: whether a chunk is loaded
   * is the host's decision, and each of these gates on a store slot it can read.
   */
  readonly modals?: ReactNode;
  /**
   * The terrain tiles the relief is baked from.
   *
   * The answers, most explicit first: this prop, then the host's `assets.demUrl`, then the
   * layers manifest's own `elevation`. Set none of them and the map renders flat rather than
   * firing a request that cannot succeed.
   */
  readonly demTilesUrl?: string | undefined;
  /**
   * Whether the map's WebGL context preserves its drawing buffer: off unless something
   * samples the canvas out of band, because it costs a copy per frame on every pan.
   *
   * @default false
   */
  readonly preserveDrawingBuffer?: boolean | undefined;
  /**
   * The zoom floor and ceiling the viewer locks its camera to.
   *
   * REQUIRED, while both ends of it are optional, and the pair is deliberate: how far into a
   * published view a reader may zoom is the publisher's answer and never this package's, so a
   * host states it, and `{}` is how a host states that there is no clamp. An optional prop
   * would let a surface reach a reader without anyone having decided.
   */
  readonly zoomRange: EmbedZoomRange;
}

/** What the viewer tells a docked profile about the space and the sections it has. */
export interface ViewerProfileOptions {
  /** True while a floating panel is open and the profile has room only for its stat bar. */
  readonly collapsed: boolean;
  /**
   * The one colour the publishing organization paints every segment in, or `undefined` where
   * each segment keeps the colour its author picked.
   */
  readonly segmentColor: string | undefined;
  /** Whether the profile shows its analysis section, as the publisher's configuration states. */
  readonly showAnalysis: boolean;
  /** Whether the profile shows the route's characteristics, as the publisher's configuration states. */
  readonly showCharacteristics: boolean;
  /** Whether the profile shows its elevation chart, as the publisher's configuration states. */
  readonly showElevation: boolean;
  /**
   * Whether the profile offers the reader their own travel pace. The viewer is the
   * surface that publishes an itinerary to somebody else, which is the whole
   * audience for the control: a visitor with no say over the author's committed
   * rates reads the route at a rate of their own, for their session alone.
   */
  readonly showPaceControl: boolean;
  /**
   * The snapshot the profile's own reads ask for: `"published"` while the viewer's
   * `publishedSurface` is on, and `undefined` otherwise, where the credential decides.
   *
   * The pace re-time is one of those reads. A preview authenticates as the owner, so with no
   * surface named it would re-time the draft, and the total under the published profile would
   * differ from the one a visitor is shown.
   */
  readonly surface: ItinerarySurface | undefined;
}

/**
 * MountayaStudioViewer is the studio read-only: the same map, the same controls, the same
 * docked profile, with every authoring surface withheld rather than disabled.
 *
 * It mounts the DISPLAY hooks alone (the store-to-map sync, the language, the camera
 * constraints, the itinerary and collection layers, the segment colour, the overlays, the
 * enrichment readouts and the timestamp) and renders the control stack and the floating
 * panels gated by the config projected from `embedConfig`. It mounts NO editing hook: no
 * segment, waypoint or zone editing, no enrichment authoring, no suggestion picking, no URL
 * state, no agent. What a reader gets is the map, the itinerary, the controls the publisher
 * enabled, and the read-only readouts.
 *
 * Unlike the editor it paints only the content it was CONFIGURED with (one itinerary through
 * its own scoped specification, and a collection's contents when one is named), so a viewer
 * never draws the rest of an organization's work onto a public page.
 *
 * The right-click readout is here and is deliberately not an exception: `studio.contextmenu.open`
 * is an embed-capable display verb, and the popup's one authoring affordance is editor-gated
 * and therefore hidden. A reader gets the elevation, POI, overlay and zone readouts with no
 * way to mutate anything.
 *
 * Every display hook reads the STORE, so the surface seeds the store from the config through
 * the bus (the configured terrain, the active overlay, the active itinerary, each through its
 * own embed-capable verb and never a direct write). That is the same one-way flow the editor
 * runs on, which is why a viewer and an editor can be the same map.
 */
export const MountayaStudioViewer = (props: MountayaStudioViewerProps): ReactElement => {
  // The map facade the published elements drive, handed back by MapView once the style has
  // loaded. State rather than a ref: the controls compute their inert state from it and the
  // compass subscribes to its camera, so they have to re-render when it arrives. The setter
  // is stable, which MapView requires: a fresh identity would rebuild the map.
  const [elementsMap, setElementsMap] = useState<MountayaMap | null>(null);

  // This component exists ONLY to put the provider above `ViewerRoot`, and that placement is
  // the whole point rather than a nesting preference. A hook reads the context of whatever
  // renders it, never the context its own JSX mounts, so with the provider inside the tree
  // below, `useStudioMapSync` and every other map hook resolves `useMountayaMap()` from the
  // HOST's provider, which carries no map: the layers manifest is never fetched,
  // `resolveBaseTerrain` has no terrains to resolve, `setBaseTerrain` never runs, and the map
  // keeps the empty style it is constructed with (a blank canvas, no tiles, no attribution,
  // and not one request made).
  //
  // It states the map and NOTHING else, which is what the provider's inheritance is for: a
  // host's glyph tables, language and copy travel through this mount untouched, including the
  // wording a read-only surface uses in place of an editor's.
  //
  // The viewer root's ref is held here for the same reason and stated to the hooks beneath, so
  // a surface that mounts something in the root lands in this viewer's on a page that holds
  // another studio.
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <MountayaElementsProvider map={elementsMap}>
      <StudioEditorRootProvider rootRef={rootRef}>
        <ViewerRoot {...props} onMapReady={setElementsMap} rootRef={rootRef} />
      </StudioEditorRootProvider>
    </MountayaElementsProvider>
  );
};

/**
 * ViewerRootProps are the public props plus the map handback and the root's ref. `onMapReady` is
 * internal: it travels down to `ViewerMapView` and back up to the provider above, which is the
 * one edge a consumer never wires. `rootRef` is the ref `MountayaStudioViewer` states to the
 * hooks beneath it, attached here to the element that carries the editor root attribute.
 */
interface ViewerRootProps extends MountayaStudioViewerProps {
  readonly onMapReady: (map: MountayaMap | null) => void;
  readonly rootRef: RefObject<HTMLDivElement | null>;
}

/**
 * ViewerRoot is MountayaStudioViewer's body, mounted below the elements provider.
 *
 * The map's tiles ride the map client's own session, and a client whose session has its first
 * token on its way would send them under the key alone: counted toward the organization's
 * limits, or refused where the key reaches no tiles, which leaves the map blank. The host holds
 * its own client's surfaces back for that token, and a `mapClient` that is not the host's has a
 * session of its own, which the host never sees. So the root asks that client, and while its
 * first token is on its way it shows the cover alone and mounts nothing that reads or draws: no
 * map is built, no read is made and no ready event is posted, so the ready deadline counts from
 * the moment the map can be built. Its refusals hold at every render, the key alone and the
 * token minted for another surface.
 */
const ViewerRoot = (props: ViewerRootProps): ReactElement => {
  const held = useStudioSessionHeld(props.mapClient, "MountayaStudioViewer's mapClient");

  if (held) {
    return (
      <Box
        className={props.className}
        ref={props.rootRef}
        style={{ ...embedRootStyle, ...props.style }}
        {...{ [EDITOR_ROOT_ATTRIBUTE]: true }}
      >
        {props.cover?.(true)}
      </Box>
    );
  }

  return <ViewerSurface {...props} />;
};

/** ViewerSurface is the viewer's map and the surfaces over it, mounted once its session can ask. */
const ViewerSurface = ({
  className,
  cover,
  demTilesUrl,
  elevationPanel,
  embedConfig,
  googleMapsApiKey,
  mapClient,
  modals,
  onMapReady,
  onReady,
  preserveDrawingBuffer,
  publishedSurface,
  rootRef,
  safetyRules,
  streetViewHandle,
  studioConfig,
  style,
  tilesRequiredOverlay,
  transformRequest,
  zoomRange,
}: ViewerRootProps): ReactElement => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const ctx = useStudioToolContext<StudioToolContext>();
  const hostDemUrl = useStudioDemUrl();
  const { bus, client, onClientDestroy, onClientReady } = useStudioHostRegistry();
  const { config: effectiveConfig, studioConfig: resolvedStudioConfig } = useViewerEmbedConfig(
    embedConfig,
    safetyRules,
    studioConfig,
  );

  // The itinerary's detail, read into the cache the activate tool resolves it from, and the answer
  // to whether a route will frame. It authorizes with the provider's credential, as a visitor, and
  // reads nothing with no itinerary configured. On the wizard's preview it reads the PUBLISHED
  // snapshot, as the tiles do, so the profile the publisher inspects is the one a visitor is
  // served.
  const { data: itinerary, isError: itineraryError } = useStudioItinerary(
    effectiveConfig.itineraryId ?? undefined,
    publishedSurface ? "published" : undefined,
  );

  // The collection's specification, read once for what it draws and for the extent a collection
  // embed opens on, on the surface the tiles are asked with.
  const { failed: collectionFailed, specification: collectionSpecification } =
    useViewerCollectionSpecification(effectiveConfig, publishedSurface === true);

  // The docked profile mounts for an embed that carries an itinerary and enables at least one of
  // its sections, so the wizard's profile toggles drive a real show and hide.
  const showProfile =
    effectiveConfig.itineraryId !== null &&
    (effectiveConfig.withProfileElevation ||
      effectiveConfig.withProfileCharacteristics ||
      effectiveConfig.withProfileAnalysis);

  // The open floating panel's element, which the docked profile measures against.
  const panelRef = useRef<HTMLDivElement>(null);

  // The dispatch is read through a ref by the fit and the activation: a new one the host hands
  // down asks for neither again.
  const dispatchRef = useLatestRef(dispatch);
  const { constraints, covered, setPanelHeight, profileSections } = useViewerFraming({
    collectionFailed,
    collectionSpecification,
    config: effectiveConfig,
    dispatchRef,
    itineraryFailed: itineraryError,
    onReady,
    rootRef,
    zoomRange,
  });

  // The prop wins, and the host's documented `assets.demUrl` seam answers when it is unset, so a
  // host that fills that seam gets its relief rather than a flat map.
  useViewerMapBindings(client, {
    collectionSpecification,
    config: effectiveConfig,
    constraints,
    demUrl: demTilesUrl ?? hostDemUrl,
  });

  const tilesRequired = useTilesAccessRequired(client);

  // The base terrain and the active overlay, seeded from the configuration through the bus and
  // applied only when a value changes, so a render never overwrites the reader's own choice.
  useEmbedDisplaySeed(bus, ctx, effectiveConfig);

  useViewerActivation(dispatchRef, ctx.ui, effectiveConfig.itineraryId, itinerary);

  // The docked profile reads the active itinerary the activate tool put in the store, and draws
  // nothing for a 2D series, so an itinerary with no elevation shows the bare map.
  return (
    // mantine:exempt (see embedRootStyle): full-viewport height + position:relative
    // to anchor the absolute control overlays and the tiles-required overlay below.
    // The studio-root attribute lets a control turn a viewport pointer into a
    // container-relative pixel against this element's rect (the Street View pegman
    // drop), the same marker the in-app Studio root carries.
    <Box
      className={className}
      ref={rootRef}
      // The host's own style lands AFTER the layout, so an embed in a fixed-aspect iframe can
      // state its own height rather than inheriting a viewport one that is wrong for it.
      style={{ ...embedRootStyle, ...style }}
      {...{ [EDITOR_ROOT_ATTRIBUTE]: true }}
    >
      <ViewerMapView
        ariaLabel={words.map.ariaLabel}
        client={mapClient}
        onClientDestroy={onClientDestroy}
        onClientReady={onClientReady}
        onMapReady={onMapReady}
        preserveDrawingBuffer={preserveDrawingBuffer}
        transformRequest={transformRequest}
        withUrlHash
      />
      <StudioControls
        config={resolvedStudioConfig}
        embedded
        fallbackItineraryId={effectiveConfig.itineraryId}
        googleMapsApiKey={googleMapsApiKey}
        streetViewHandle={streetViewHandle}
      />
      <PanelRouter config={resolvedStudioConfig} panelRef={panelRef} />
      {showProfile ? (
        <ViewerProfileDock
          config={effectiveConfig}
          elevationPanel={elevationPanel}
          panelRef={panelRef}
          publishedSurface={publishedSurface === true}
          reportHeight={setPanelHeight}
          rootRef={rootRef}
          sections={profileSections}
        />
      ) : null}
      {/* The bottom-center map alert (the off-route Street View warning the pegman
        raises), mounted so the embed surfaces it the same way the in-app studio does. */}
      <MapAlerts />
      <ViewerDialogs
        client={client}
        googleMapsApiKey={googleMapsApiKey}
        withStreetviewControl={resolvedStudioConfig.withStreetviewControl}
      />
      {tilesRequired ? tilesRequiredOverlay : null}
      {modals}
      {/* The cold-load cover, held over the surface until the initial view has painted:
        `useEmbedReady` flips `covered` off when the constraints hook's framed signal fires,
        with a timeout backstop. The studio owns that timing and the host owns what is drawn,
        which is why this is a render prop rather than a node. */}
      {cover?.(covered)}
    </Box>
  );
};

/** ViewerProfileDockProps place the docked elevation profile and say what it shows. */
interface ViewerProfileDockProps {
  /** The embed configuration as it stands, whose flags pick the profile's sections. */
  readonly config: EmbedConfig;
  readonly elevationPanel: MountayaStudioViewerProps["elevationPanel"];
  /** Whether the viewer reads the published snapshot, which the profile's own reads then ask for. */
  readonly publishedSurface: boolean;
  /** Receives the dock's measured height in CSS pixels, and null once it is gone. */
  readonly reportHeight: (height: number | null) => void;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  /** The profile's enabled sections, which size the visibility estimate. */
  readonly sections: EmbedProfileSections;
}

/**
 * ViewerProfileDock is the docked elevation profile of the read-only surface. The configuration's
 * flags pick the sections the published profile shows, and an off flag hides exactly its section.
 *
 * It is height-aware: "chart" shows the full area chart, "bar" collapses it to the stat bar while
 * a floating panel is open, and "hidden" removes it on a surface too short for even the bar to
 * clear the panel. The anchor stays mounted across every state, so its measurement holds one
 * node, and the profile inside rides the Collapse the chart uses.
 *
 * The anchor's rendered box is measured so the fit's bottom inset clears the actual panel, which
 * varies by the enabled sections. A burst of changes (the panel's chunk laying out, a collapse
 * animating) is read once per animation frame, and the measurement clears as the anchor unmounts,
 * so the fit falls back to its base margin. A ref callback rather than a ref and an effect: React
 * hands it the node on every mount and unmount, which is exactly what the measurement keys on.
 */
const ViewerProfileDock = ({
  config,
  elevationPanel,
  publishedSurface,
  reportHeight,
  panelRef,
  rootRef,
  sections,
}: ViewerProfileDockProps): ReactElement => {
  const panelOpen = useUiStore((state) => state.openPanel !== null);
  const profileVisibility = useProfileVisibility({ panelOpen, panelRef, rootRef, sections });

  const anchorRef = useCallback(
    (anchor: HTMLDivElement | null) => {
      if (!anchor || typeof ResizeObserver === "undefined") {
        reportHeight(null);

        return;
      }

      let frame = 0;
      // The height last handed on: one the anchor keeps is not handed on again, so the surface
      // above renders for a change and for nothing else.
      let reported: number | null = null;
      const observer = new ResizeObserver(() => {
        if (frame !== 0) {
          return;
        }

        frame = window.requestAnimationFrame(() => {
          frame = 0;
          const height = anchor.getBoundingClientRect().height;
          if (height !== reported) {
            reported = height;
            reportHeight(height);
          }
        });
      });
      observer.observe(anchor);

      return () => {
        observer.disconnect();
        if (frame !== 0) {
          window.cancelAnimationFrame(frame);
        }

        reportHeight(null);
      };
    },
    [reportHeight],
  );

  return (
    // mantine:exempt (see elevationAnchorStyle): a full-width bottom anchor inset from both
    // edges, above the map canvas and below popups.
    <Box ref={anchorRef} style={elevationAnchorStyle}>
      <ItineraryProfileSheet expanded={profileVisibility !== "hidden"}>
        {elevationPanel?.({
          collapsed: profileVisibility === "bar",
          segmentColor: config.segmentsColor || undefined,
          showAnalysis: config.withProfileAnalysis,
          showCharacteristics: config.withProfileCharacteristics,
          showElevation: config.withProfileElevation,
          showPaceControl: config.withProfilePaceControl,
          surface: publishedSurface ? "published" : undefined,
        })}
      </ItineraryProfileSheet>
    </Box>
  );
};

/** ViewerDialogsProps are what the read-only surface's dialogs read beyond their store slots. */
interface ViewerDialogsProps {
  readonly client: MapClient | null;
  readonly googleMapsApiKey: string | undefined;
  readonly withStreetviewControl: boolean;
}

/**
 * ViewerDialogs mounts the read-only surface's code-split dialogs, each while its store slot is
 * set, so its chunk is requested by the gesture that opens it rather than on every embed load. A
 * narrow selector per dialog keeps a dialog opening from re-rendering the surface around it.
 *
 * - The export dialog opens from the download map control, which sets the export target.
 * - The directions dialog opens from the directions map control, which sets the directions
 *   target, and prints the published itinerary's turn-by-turn sheet.
 * - The waypoint dialog renders its read-only half: the capability set withholds `editor`, so a
 *   visitor who clicks a marker reads the place's services, hours and links as a card.
 * - The right-click popup is anchored at the click inside the root and shows read-only readouts:
 *   its add-waypoint affordance is editor-gated and hidden on this surface.
 */
const ViewerDialogs = ({
  client,
  googleMapsApiKey,
  withStreetviewControl,
}: ViewerDialogsProps): ReactElement => {
  const exportOpen = useUiStore((state) => state.exportTarget !== null);
  const waypointDetailsOpen = useUiStore((state) => state.waypointDetailsDialog !== null);
  const roadAccessOpen = useUiStore((state) => state.roadAccessDialog !== null);
  const contextMenuOpen = useUiStore((state) => state.contextMenu !== null);
  const directionsOpen = useUiStore((state) => state.directionsTarget !== null);

  return (
    <>
      {exportOpen ? (
        <Suspense fallback={null}>
          <LazyExportModal />
        </Suspense>
      ) : null}
      {directionsOpen ? (
        <Suspense fallback={null}>
          <LazyDirectionsModal />
        </Suspense>
      ) : null}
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
      {contextMenuOpen ? (
        <Suspense fallback={null}>
          <LazyContextMenuPopup
            client={client}
            embedded
            googleMapsApiKey={googleMapsApiKey}
            withStreetviewControl={withStreetviewControl}
          />
        </Suspense>
      ) : null}
    </>
  );
};

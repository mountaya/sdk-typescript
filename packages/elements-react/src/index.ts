/**
 * @mountaya/elements-react: React elements for Mountaya, the map, its controls, and the
 * surfaces that read Mountaya data without one.
 *
 * ```tsx
 * import { Mountaya } from "@mountaya/client";
 * import { MountayaElementsProvider, MapView, MapControls } from "@mountaya/elements-react";
 * import "@mountaya/elements/styles.css";
 * import "@mountaya/elements-react/styles.css";
 *
 * const client = new Mountaya({ credential: { publishableKey: "pk_…" } });
 *
 * const [map, setMap] = useState<MountayaMap | null>(null);
 *
 * <MountayaElementsProvider map={map}>
 *   <MapView center={[6.86, 45.83]} client={client} onReady={setMap} zoom={12} />
 *   <MapControls compass geolocate layers preferences zoom />
 * </MountayaElementsProvider>
 * ```
 *
 * **Not every element needs a map, and those ship from `./elements`.** `<ItineraryProfile>` and
 * `<ItinerarySegmentTable>` state an itinerary without drawing one, so they are published from an
 * entry whose graph never reaches the renderer: give the provider a `client`, name an itinerary,
 * and a curve or a roadbook renders in a dashboard card, a sidebar or a print view with no canvas
 * anywhere. `map` on the provider stays optional so those elements still drive one when there is
 * one to drive.
 *
 * ```tsx
 * import { MountayaElementsProvider } from "@mountaya/elements-react";
 * import { ItineraryProfile } from "@mountaya/elements-react/elements";
 *
 * <MountayaElementsProvider client={client}>
 *   <ItineraryProfile itineraryId={id} onHover={setCursor} />
 * </MountayaElementsProvider>;
 * ```
 *
 * **The controls are Mountaya's own, and they are the only ones.** No MapLibre control
 * widget is mounted anywhere in this package: not NavigationControl, not GeolocateControl,
 * not ScaleControl. They are absolutely-positioned React siblings over the canvas, so they
 * compose, theme and re-render like any other React tree. The credit line is the one
 * exception, and it is not ours to compose: `MountayaMap` leaves MapLibre's own attribution
 * control on and hands it the Mountaya credit, so a licensee is compliant without mounting
 * anything from here.
 *
 * **Almost nothing here fetches.** Elements read the map, and the map reads the client. The one
 * exception is named on the provider: give it a `client` and `<ItineraryProfile>` and
 * `<ItinerarySegmentTable>` will resolve an `itineraryId` for themselves (geometry,
 * characteristics and waypoints in one round trip, shared between both elements). Passing
 * `segments` instead always wins, since that is the channel for a caller already holding the
 * chain, and an element handed neither is inert, so the fetching path is one a caller opts into
 * by naming an id.
 *
 * A host makes the elements its own through these seams:
 *
 *  - **Icons**: every glyph resolves through an `IconProvider`, defaulting to bundled
 *    Lucide. Supply your own set for pixel parity with a licensed family. The sets come in
 *    families rather than as one, because a set has one paint mode and these do not share one:
 *    `controlIcons` for the map controls, `uiIcons` for the studio surfaces, and `markerIcons`
 *    for the PLACES on a curve (the first two name roles, the last names things). A set of
 *    either family of roles answers every name of `UI_GLYPHS`, and a set of places every name of
 *    `WAYPOINT_GLYPHS`, both from `@mountaya/elements/icons`: a name a set leaves out draws
 *    nothing.
 *  - **Strings**: English by default, overridable per key. No i18n runtime ships.
 *  - **Theme**: the whole surface reads `--mtya-*` custom properties, so restyling is a
 *    flat list of tokens rather than a selector fight. (`mtya` is Mountaya, not map.)
 *
 * And every element takes an optional `on*` handler. Left unset it drives the map directly;
 * set, the element becomes presentational and your handler decides, which is how Mountaya's
 * studio routes every action through its own mutation surface while sharing these exact
 * components. Supplying one also makes that element live with no map in context, because a
 * handler that replaces the default has nothing left to wait for.
 *
 * **The handler names are a vocabulary, not a habit.** A reader who learns one control's
 * props has learnt the set, and a name that reads as one shape while carrying another is a
 * bug the type checker cannot see. Verb-first, always, and one word per meaning:
 *
 *  - `onClick` / `on<Noun>Click`: pointer activation, nothing more.
 *  - `on<Verb>`: an imperative override of the element's default action: `onZoomIn`,
 *    `onResetNorth`, `onLocate`, `onSearch`.
 *  - `onToggle` / `onToggle<Scope>`: a flip, handed whatever the caller cannot derive for
 *    itself: the NEXT boolean where there is one, so nobody re-reads `!open` off the value
 *    they just rendered, and the target where the scope is a set of mutually exclusive
 *    members (`onTogglePanel` names the panel, because which one closes is the caller's).
 *  - `on<Noun>Change(next)`: a controlled value reported back whole: `onQueryChange`,
 *    `onPreferencesChange`, `onSelectedIndexChange`.
 *  - `onSelect(item)`: committing a choice out of a collection, which is not the same event
 *    as moving through one.
 *  - Lifecycle keeps its own words (`onReady`, `onDestroy`, `onError`, `onAccessRequired`,
 *    `onUnavailable`), and those are the additive ones: they report, they never replace. It
 *    takes a scope, as `onToggle<Scope>` does, exactly when one load announces more than one
 *    subject: `<EditorMapView>` and `<ViewerMapView>` hand back both a facade and a command
 *    surface, so they say `onMapReady` and `onClientReady` where `<MapView>` says `onReady`. A
 *    destroy is paired with its ready: `<MapView>` calls `onDestroy` for a map it handed to
 *    `onReady`, and `<EditorMapView>` calls `onClientDestroy` for a client it handed to
 *    `onClientReady`, so a map torn down before its style loaded reports neither.
 *  - `onHover` reads like lifecycle and is NOT additive, on `<ItineraryProfile>` and
 *    `<ItinerarySegmentTable>` alike. It is a subscription to a cursor, and the element's default
 *    for that cursor is to pin a marker on the map, so a caller taking the cursor is taking
 *    the marker with it, which is what lets Mountaya's own studio drive one map from two
 *    elements without them fighting over the same pin.
 *
 * Every element also takes `className` and `style`, both landing on its outermost node and
 * merging with the `mtya-*` classes rather than replacing them.
 *
 * **An element composed of named parts publishes them as properties of itself**, and publishes
 * each part's props type flat: `<ItineraryProfile.XAxis>` is how a part is placed,
 * `ItineraryProfileXAxisProps` is how it is named in a type position. Two spellings for two jobs.
 * The parts take `className` and `style` on the same terms the elements do, because a part you can
 * place is a part you can style. `MapControls` also publishes its parts flat, and everything
 * else has exactly one spelling.
 *
 * Not every element is a compound, and the omissions are decisions: `SearchControl`,
 * `LayersPanel`, `PoiPanel`, `PreferencesPanel` and `MapView` publish no parts, because their
 * internals are not independently placeable. A consumer who wants a different search layout
 * replaces the control; they do not reassemble it.
 */

export { MapView, type MapViewProps } from "./components/MapView.js";
export {
  type ActionControlProps,
  type ActionControlStrings,
  DirectionsControl,
  DownloadControl,
} from "./controls/components/ActionControls.js";
export {
  CompassControl,
  type CompassControlProps,
  type CompassControlStrings,
} from "./controls/components/CompassControl.js";
export { CompassRose, type CompassRoseProps } from "./controls/components/CompassRose.js";
export {
  GeolocateControl,
  type GeolocateControlProps,
  type GeolocateControlStrings,
} from "./controls/components/GeolocateControl.js";
export {
  MapControls,
  type MapControlsProps,
  type MapControlsStrings,
  type PanelName,
} from "./controls/components/MapControls.js";
export { PanelControl, type PanelControlProps } from "./controls/components/PanelControl.js";
export {
  StreetViewControl,
  type StreetViewControlProps,
  type StreetViewControlStrings,
  type StreetViewMiss,
} from "./controls/components/StreetViewControl.js";
export {
  ZoomControl,
  type ZoomControlProps,
  type ZoomControlStrings,
} from "./controls/components/ZoomControl.js";
export type { StreetViewBounds } from "./controls/rules/streetViewCorridor.js";
export {
  checkStreetViewCoverage,
  loadStreetViewLibrary,
} from "./controls/rules/streetViewLoader.js";
// Small, generic, and published because both packages are built on it and a three-line
// reimplementation gets it wrong: the write happens as the render commits, so a render React
// throws away never reaches a handler.
export { useLatestRef } from "./headless/hooks/useLatestRef.js";
// Republished with the rest of `./headless`, so the root stays a superset of the entry a
// consumer reaches for when they mount no map.
export { useOpenerFocus } from "./headless/hooks/useOpenerFocus.js";
// Published because `@mountaya/studio-react`'s own provider resolves a bundle the same way, and
// a second copy of it would be a second place for the language comparison to be forgotten.
// `sameOverrides` travels with it for the same reason: the studio's scoped fold compares the
// same shape (an override tree whose every leaf is a string, a list or a formatter), and a
// second walk beside this one would be a second answer to what "unchanged" means.
// `useSettledBundle` and `sameWording` are the settled half: the studio hands a reader that calls
// no formatter the bundle they hold, so a formatter written inline renders none of those readers.
export {
  sameOverrides,
  sameWording,
  useSettledBundle,
  useStableBundle,
} from "./headless/hooks/useStableBundle.js";
export {
  MountayaElementsProvider,
  type MountayaElementsProviderProps,
  useMountayaClient,
  useMountayaClock,
  useMountayaControlIcons,
  useMountayaLanguage,
  useMountayaLocale,
  useMountayaMap,
  useMountayaMarkerIcons,
  useMountayaPaint,
  useMountayaStrings,
  useMountayaTokens,
  useMountayaUiIcons,
} from "./headless/providers/MountayaElementsProvider.js";
export { useBearing, useCamera, useZoom, useZoomAtLeast } from "./hooks/useCamera.js";
export { type LayersState, useMountayaLayers } from "./hooks/useMountayaLayers.js";
export {
  type UseMountayaLayersManifestResult,
  useMountayaLayersManifest,
} from "./hooks/useMountayaLayersManifest.js";
// The per-element override seam. Every published component's own `strings` prop is typed through
// `ScopedElementStrings`, and a consumer composing their OWN surface out of these parts reaches
// for the same two names: the hook to read the words, the scope to carry an override past the
// components they mount.
export {
  ElementStringsScope,
  type ElementStringsScopeProps,
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "./hooks/useMountayaScopedStrings.js";
export {
  LayersPanel,
  type LayersPanelProps,
  type LayersPanelStrings,
} from "./panels/components/LayersPanel.js";
export {
  PoiPanel,
  type PoiPanelGroup,
  type PoiPanelProps,
  type PoiPanelStrings,
} from "./panels/components/PoiPanel.js";
export {
  PreferencesPanel,
  type PreferencesPanelProps,
  type PreferencesPanelStrings,
} from "./panels/components/PreferencesPanel.js";
export { ControlButton, type ControlButtonProps } from "./primitives/components/ControlButton.js";
export {
  ControlGroup,
  type ControlGroupProps,
  ControlTooltip,
  type ControlTooltipProps,
} from "./primitives/components/ControlTooltip.js";
export { Glyph, type GlyphProps } from "./primitives/components/Glyph.js";
export {
  controlGlyphIcon,
  markerGlyphIcon,
  markerGlyphTable,
  uiGlyphIcon,
} from "./primitives/components/glyphIcon.js";
export { OptionRow, type OptionRowProps } from "./primitives/components/OptionRow.js";
// The class-name joiner every element in this package composes with. Published because
// `@mountaya/studio-react` renders into the same DOM against the same `--mtya-*` contract, and
// a second joiner beside this one would be two answers to "what does `className=\"\"` mean"
// in surfaces a consumer mounts side by side.
export { cx } from "./primitives/rules/cx.js";
export type {
  GlyphComponent,
  GlyphComponentProps,
} from "./primitives/rules/glyphComponent.js";
// A prop type the components of more than one entry point take, published from EACH of them
// out of one declaration.
//
// Apart from what the root republishes of `./headless`, the entries are disjoint, and this is
// the exception the disjointness is for: a consumer who has to reach a second entry to name
// the type of a prop on a component they already imported is being handed the package's own
// layout as a problem. One declaration is what keeps that from being two vocabularies:
// `barrelParity` compares the resolved declaration, so a name republished from a DIFFERENT
// module still fails.
export type { ElementStyle } from "./rules/elementStyle.js";
export type {
  ControlStrings,
  ElementsStrings,
  ElementsStringsOverrides,
  LayersStrings,
  PartialElementsStrings,
  PoiStrings,
  PreferencesStrings,
  ProfileStrings,
  SearchStrings,
  StreetViewStrings,
  TableStrings,
  TooltipStrings,
  Translations,
} from "./rules/strings.js";
export {
  SearchControl,
  type SearchControlProps,
  type SearchControlStrings,
} from "./search/components/SearchControl.js";
export {
  type UseSearchOptions,
  type UseSearchResult,
  useSearch,
} from "./search/hooks/useSearch.js";
export {
  type UseSearchKeyboardOptions,
  type UseSearchKeyboardResult,
  useSearchKeyboard,
} from "./search/hooks/useSearchKeyboard.js";
export { elementTokenStyle } from "./theme/rules/tokenStyle.js";
export {
  type ElementTokenName,
  type ElementTokens,
  elementsTokens,
} from "./theme/rules/tokens.js";

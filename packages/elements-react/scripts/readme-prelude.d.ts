/**
 * Ambient scope for the README's snippets, compiled alongside them by
 * scripts/check/readme/check-readme-snippets.mjs. Nothing else reads this file.
 *
 * A README is a sequence of excerpts, and an excerpt names things the page established
 * earlier: the map state from the first fence, the elements imported at the top of it.
 * Rewriting each fence into a program that declares all of them would cost the reader far
 * more than it costs the gate, so they are declared here instead.
 *
 * Every type below is read out of this package's real exports. Widening any of them to
 * `any` would leave the gate green on exactly the mistakes it exists to catch: a `slope`
 * typed `any` accepts the unit spelling that does not exist.
 */

/** A stylesheet import has no type to resolve, and is a side effect rather than a value. */
declare module "*.css";

type ReadmeElements = typeof import("@mountaya/elements-react");
/** The canvas-free elements, which ship from their own entry point. */
type ReadmeCanvasFree = typeof import("@mountaya/elements-react/elements");
type ReadmeMapView = import("@mountaya/elements-react").MapViewProps;
type ReadmeProvider = import("@mountaya/elements-react").MountayaElementsProviderProps;
type ReadmeProfile = import("@mountaya/elements-react/elements").ItineraryProfileProps;
type ReadmeStreetView = import("@mountaya/elements-react").StreetViewControlProps;
type ReadmeZoom = import("@mountaya/elements-react").ZoomControlProps;

/** Elements imported at the top of the page and used in several fences below. */
declare const DirectionsControl: ReadmeElements["DirectionsControl"];
declare const DownloadControl: ReadmeElements["DownloadControl"];
declare const ItineraryProfile: ReadmeCanvasFree["ItineraryProfile"];
declare const ItinerarySegmentTable: ReadmeCanvasFree["ItinerarySegmentTable"];
declare const ItineraryWaypointTable: ReadmeCanvasFree["ItineraryWaypointTable"];
declare const MapControls: ReadmeElements["MapControls"];
declare const MapView: ReadmeElements["MapView"];
declare const MountayaElementsProvider: ReadmeElements["MountayaElementsProvider"];
declare const SearchControl: ReadmeElements["SearchControl"];
declare const StreetViewControl: ReadmeElements["StreetViewControl"];
declare const ZoomControl: ReadmeElements["ZoomControl"];

/** The three derivations the parts fence reassembles a profile from. */
declare const useElevationSeries: ReadmeCanvasFree["useElevationSeries"];
declare const placeOnCurve: typeof import("@mountaya/elements/profile").placeOnCurve;
declare const profileDomain: typeof import("@mountaya/elements/profile").profileDomain;

/** The map state the first fence sets up, and the client it hands the view. */
declare const map: ReadmeProvider["map"];
declare const setMap: NonNullable<ReadmeMapView["onReady"]>;
declare const client: ReadmeMapView["client"];

/** The itinerary under discussion, as the reader's own object in the parts fence. */
declare const itinerary: { readonly geojson: import("@mountaya/elements/profile").ProfileInput };

/** The places along it, and the units the table and the chart share. */
declare const places: readonly import("@mountaya/elements/profile").Waypoint[];
declare const units: NonNullable<ReadmeProfile["units"]>;

/** The reader's own data, in the custom-columns fence. Their column, their types. */
declare const cutoffAt: (id: string) => string;

/** The reader's own handlers, each typed by the prop it is passed to. */
declare const setCursor: NonNullable<ReadmeProfile["onHover"]>;
declare const setPanorama: NonNullable<ReadmeStreetView["onOpen"]>;
declare const setDirectionsOpen: (open: boolean) => void;
declare const setExportOpen: (open: boolean) => void;

/** The reader's own mutation surface, in the fence about suppressing a default. */
declare const bus: { readonly zoomIn: NonNullable<ReadmeZoom["onZoomIn"]> };

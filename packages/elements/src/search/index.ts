/**
 * `@mountaya/elements/search`: a search box's state machine and its row model, with no
 * renderer attached.
 *
 * Turning the wire's result shapes into one titled, described, pickable list is the part every
 * consumer would otherwise write, and would write slightly differently. Nothing here
 * renders, and nothing imports `maplibre-gl`: `@mountaya/elements-react` draws these rows,
 * and a consumer with their own component library draws them their own way from the same
 * mapping.
 *
 * `SearchEngine` is the half above the rows: what is typed, which round is live, which
 * section is still loading. It names no framework, so the React hook over it is a binding
 * rather than a second implementation, and the next SDK binds the same object.
 *
 * The filters are the half beside it: what a reader narrows the results to, the branches each
 * filter shows, and the section-state rules a result list branches its layout on.
 *
 * `createSearchViewport` joins the engine to a map: it adapts a map client's camera into the
 * viewport seam an area-scoped round reads, so a surface that has a map client writes no adapter.
 *
 * The root entry brings the renderer with it, by design. That is the right trade for anyone
 * drawing a map, and the wrong one for a search surface that renders a list and never a
 * canvas: a command palette, a server-side suggester, or a package whose barrel reaches files
 * that will never show a map. Those callers reach for this.
 */

export {
  SEARCH_DEBOUNCE_MS,
  SEARCH_LIMIT_MAX,
  SEARCH_TARGETS,
  SEARCH_VIEWPORT_REFRESH_MS,
  type SearchConfig,
  SearchEngine,
  type SearchEngineOptions,
  type SearchFetch,
  type SearchUnsubscribe,
  type SearchViewport,
} from "./engines/search.js";
export {
  describePlace,
  describePoi,
  describeWay,
  describeZone,
  placeTitle,
  poiTitle,
  wayTitle,
} from "./rules/describe.js";
export {
  everySectionEmpty,
  type FailedSearchSection,
  firstActiveSection,
  SEARCH_FILTERS,
  type SearchFilter,
  type SearchListState,
  type SearchListStatus,
  searchFilterTargets,
  searchListState,
  sectionHasRows,
  sectionsForFilter,
} from "./rules/filters.js";
export {
  type HighlightPart,
  highlightRanges,
  splitByRanges,
} from "./rules/highlight.js";
export { pickTarget, type SearchPick, type SearchPickCamera } from "./rules/pick.js";
export {
  collectionRow,
  itineraryRow,
  placeRow,
  poiRow,
  wayRow,
  zoneRow,
} from "./rules/rows.js";
export {
  createSearchViewport,
  type MapViewport,
  type SearchCameraSource,
} from "./rules/searchViewport.js";
export {
  type SearchOwed,
  shownSearchSnapshot,
  unansweredSearchSnapshot,
} from "./rules/shown.js";
export {
  type BoundingBox,
  type CollectionRow,
  type DataZoneLevel,
  type ItineraryRow,
  type MatchedRange,
  type PlaceRow,
  type PoiRow,
  SECTION_ORDER,
  type SearchHighlight,
  type SearchLabel,
  type SearchLabelResolver,
  type SearchRow,
  type SearchRowPayload,
  type SearchRowPayloadCollection,
  type SearchRowPayloadItinerary,
  type SearchRowPayloadPlace,
  type SearchRowPayloadPoi,
  type SearchRowPayloadWay,
  type SearchRowPayloadZone,
  type SearchRowSecondary,
  type SearchSection,
  type SearchSectionState,
  type SearchSnapshot,
  type SearchTargetName,
  type SearchWording,
  type UnitFormatOptions,
  type WayRow,
  type ZoneRow,
} from "./rules/types.js";

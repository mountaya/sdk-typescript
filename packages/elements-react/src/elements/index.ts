/**
 * The elements that need no map.
 *
 * `<ItineraryProfile>` and `<ItinerarySegmentTable>` state an itinerary without drawing one: a
 * curve in a dashboard card, a roadbook in a report, a sparkline in a print view. Nothing under
 * this entry reaches the renderer, so a consumer who wants a profile beside somebody else's map, or
 * beside no map at all, never downloads one.
 *
 * That is the whole reason this is its own entry rather than part of the root. The root is the MAP:
 * `<MapView>` constructs a `MountayaMap`, the controls drive one, and the panels read one, so its
 * graph names `@mountaya/elements` and always will. A bundler can often prune what a consumer does
 * not use, but "often" is the problem: a development server evaluating modules on demand and a
 * `require` of the CommonJS build both take the renderer whether or not a single chart needed it.
 * An entry point is the answer that does not depend on anyone's build.
 *
 * The elements still compose with a map when there is one. `<MountayaElementsProvider map={…}>`
 * from the root entry is what connects them, and `<MapView>` states its map the same way to the
 * elements rendered as its children: given a map, an element drives it (a hovered point puts a
 * marker on the curve's position), and given none, it simply does not. Nothing here imports the map
 * to do it; the seam is a prop on the provider.
 *
 * ```tsx
 * import { MountayaElementsProvider } from "@mountaya/elements-react";
 * import { ItineraryProfile, ItinerarySegmentTable } from "@mountaya/elements-react/elements";
 * import "@mountaya/elements-react/styles.css";
 *
 * <MountayaElementsProvider client={client}>
 *   <ItineraryProfile axis={{ x: true }} itineraryId={id} sections />
 *   <ItinerarySegmentTable itineraryId={id} />
 * </MountayaElementsProvider>;
 * ```
 *
 * One stylesheet serves the whole package, so this entry adds none of its own: CSS is inert until a
 * class matches it, and splitting it per entry would trade nothing for a second import a consumer
 * has to remember.
 */

export { type ProfileSeries, useElevationSeries } from "../hooks/useElevationSeries.js";
export {
  type ItineraryResource,
  type UseItineraryResourceOptions,
  useItineraryResource,
} from "../hooks/useItineraryResource.js";
export {
  type UseItinerarySegmentRowsOptions,
  type UseItinerarySegmentRowsResult,
  useItinerarySegmentRows,
} from "../hooks/useItinerarySegmentRows.js";
export { type MapFeatureHover, useMapFeatureHover } from "../hooks/useMapFeatureHover.js";
export {
  PROFILE_CURSOR_MARKER_ID,
  type UseProfileMarkerOptions,
  useProfileMarker,
} from "../hooks/useProfileMarker.js";
export {
  type UseProfileRangeOptions,
  type UseProfileRangeResult,
  useProfileRange,
} from "../hooks/useProfileRange.js";
export { type UseSegmentEmphasisOptions, useSegmentEmphasis } from "../hooks/useSegmentEmphasis.js";
export {
  type UseWaypointCardOptions,
  type UseWaypointCardResult,
  useWaypointCard,
  type WaypointCardAmenity,
  type WaypointCardLink,
  type WaypointCardProperty,
} from "../hooks/useWaypointCard.js";
export type { ElementStyle } from "../rules/elementStyle.js";
export {
  ItineraryProfile,
  type ItineraryProfileNavigatorOptions,
  type ItineraryProfileProps,
  type ItineraryProfileSectionsOptions,
  type ItineraryProfileStrings,
  type ItineraryProfileTooltipOptions,
  type ItineraryProfileXAxisOptions,
  type ProfileAxes,
  type ProfileClassifierColoring,
  type ProfileColoring,
  type ProfileSectionStatKey,
  type ProfileSlopeColoring,
} from "./components/ItineraryProfile.js";
// The clamp is published with the props for one reason: a host drawing its OWN marks as children
// (`useProfilePlot`) has to keep them inside the same frame this layer does, and a second copy of
// "22px" in that host is a number that agrees until one of the two moves.
export {
  DEFAULT_PROFILE_AMENITY_MAX,
  type ItineraryProfileAmenitiesOptions,
  type ItineraryProfileAmenitiesProps,
  type ItineraryProfileAmenitiesStrings,
  PROFILE_AMENITY_CLAMP,
} from "./components/ItineraryProfileAmenities.js";
export type {
  ItineraryProfileBandsProps,
  ItineraryProfileBandsStrings,
  ProfileBand,
} from "./components/ItineraryProfileBands.js";
export type { ItineraryProfileChartProps } from "./components/ItineraryProfileChart.js";
export type {
  ItineraryProfileCutoffsProps,
  ItineraryProfileCutoffsStrings,
} from "./components/ItineraryProfileCutoffs.js";
export type { ItineraryProfileDropLinesProps } from "./components/ItineraryProfileDropLines.js";
export type {
  ItineraryProfileNavigatorProps,
  ItineraryProfileNavigatorStrings,
} from "./components/ItineraryProfileNavigator.js";
export {
  DEFAULT_PROFILE_SECTION_STATS,
  type ItineraryProfileSectionsProps,
  type ItineraryProfileSectionsStrings,
} from "./components/ItineraryProfileSections.js";
export {
  DEFAULT_PROFILE_STATS,
  type ItineraryProfileStatsProps,
  type ItineraryProfileStatsStrings,
  type ProfileStatKey,
} from "./components/ItineraryProfileStats.js";
export {
  DEFAULT_PROFILE_TOOLTIP_STATS,
  type ItineraryProfileTooltipProps,
  type ItineraryProfileTooltipStrings,
  type ProfileTooltipStatKey,
} from "./components/ItineraryProfileTooltip.js";
export type {
  ItineraryProfileWaypointsProps,
  ItineraryProfileWaypointsStrings,
} from "./components/ItineraryProfileWaypoints.js";
export type {
  ItineraryProfileXAxisProps,
  ItineraryProfileXAxisStrings,
} from "./components/ItineraryProfileXAxis.js";
export {
  ITINERARY_SEGMENT_TABLE_MARKER_ID,
  ItinerarySegmentTable,
  type ItinerarySegmentTableProps,
  type ItinerarySegmentTableStrings,
} from "./components/ItinerarySegmentTable.js";
export type {
  ItinerarySegmentTableRowProps,
  ItinerarySegmentTableRowStrings,
} from "./components/ItinerarySegmentTableRow.js";
export type { ItinerarySegmentTableToolbarProps } from "./components/ItinerarySegmentTableToolbar.js";
export type { ItinerarySparklineProps } from "./components/ItinerarySparkline.js";
export {
  ITINERARY_WAYPOINT_TABLE_MARKER_ID,
  ItineraryWaypointTable,
  type ItineraryWaypointTableProps,
  type ItineraryWaypointTableStrings,
} from "./components/ItineraryWaypointTable.js";
export type {
  ItineraryWaypointTableRowProps,
  ItineraryWaypointTableRowStrings,
} from "./components/ItineraryWaypointTableRow.js";
export type {
  ItineraryWaypointTableToolbarProps,
  ItineraryWaypointTableToolbarStrings,
} from "./components/ItineraryWaypointTableToolbar.js";
export {
  WaypointCard,
  type WaypointCardProps,
  type WaypointCardStrings,
} from "./components/WaypointCard.js";
export { type PlotPosition, type ProfilePlot, useProfilePlot } from "./providers/profilePlot.js";
export {
  DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS,
  type ItinerarySegmentTableColumn,
  type ItinerarySegmentTableColumnKey,
  type ItinerarySegmentTableColumnSpec,
} from "./rules/itinerarySegmentTableColumns.js";
export {
  DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS,
  type ItineraryWaypointTableColumn,
  type ItineraryWaypointTableColumnKey,
  type ItineraryWaypointTableColumnSpec,
} from "./rules/itineraryWaypointTableColumns.js";

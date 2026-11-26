/**
 * `@mountaya/elements/profile` is the elevation profile's maths, with no renderer attached.
 *
 * Everything here reads an itinerary's third coordinate and states figures about it: the series
 * and its totals, the projections that place a sample or a marker in a viewBox, the palettes its
 * curve and its classification bars are painted with, and the formatters that put a distance, an
 * elevation, a grade or a speed on a screen. Beside them stand the models the data elements are
 * drawn from: what a stat strip, a readout, a chip, a table's cell or a place's card states before
 * any of it is written, and the writes an element's cursor makes to a map beside it. Nothing reads
 * a canvas, and nothing imports `maplibre-gl`, which is the reason this entry point exists
 * separately from the package root rather than being a second way to spell the same import.
 *
 * The root entry brings the renderer with it, by design. That is the right trade for anyone
 * drawing a map, and the wrong one for a consumer charting an itinerary with their own library, a
 * worker computing totals, or a package whose barrel is on hundreds of files that will never
 * show a map. Those callers reach for this, and get the same series, the same projections
 * and the same figures Mountaya's own element reads.
 */

export { type BadgeSurface, badgeFallback } from "./rules/amenityBadge.js";
export { type AmenityFilter, amenityFilter, toggleAmenity } from "./rules/amenityFilter.js";
export {
  type AmenityStack,
  amenityStacks,
  DEFAULT_AMENITY_STACK_MAX,
} from "./rules/amenityStacks.js";
export { carriesElevation, type ProfileSpan, profileSpans } from "./rules/axis.js";
export { type AxisLabelBox, cullCrowdedLabels } from "./rules/axisCulling.js";
export {
  CLIMB_CATEGORIES,
  type ClimbCategory,
  type ClimbSpan,
  climbAt,
  climbCategoryFor,
  detectClimbs,
} from "./rules/climbs.js";
export {
  CURSOR_MARKER_GLYPH,
  type CursorMarkerMap,
  type CursorMarkerPin,
  type CursorMarkerPoint,
  cursorMarkerIds,
  hideCursorMarker,
  showCursorMarker,
} from "./rules/cursorMarker.js";
export {
  DEFAULT_READOUT_STATS,
  type ProfileReadout,
  type ProfileReadoutOptions,
  profileReadout,
  type ReadoutCell,
  type ReadoutStat,
} from "./rules/cursorReadout.js";
export {
  type PlacedCutoff,
  type PlacedDivider,
  type PlacedWaypointMark,
  type PlaceOnCurveInput,
  type PlaceOnCurveValue,
  placeOnCurve,
} from "./rules/curvePlacement.js";
export {
  EMBED_FIT_BASE_MARGIN,
  EMBED_PROFILE_ANALYSIS_HEIGHT,
  EMBED_PROFILE_ANCHOR_INSET,
  EMBED_PROFILE_CHARACTERISTICS_HEIGHT,
  EMBED_PROFILE_PANEL_CHROME,
  EMBED_PROFILE_SECTION_GAP,
  type EmbedProfileSections,
  embedFitPadding,
  estimateProfileHeight,
  type FitBoundsPadding,
  PROFILE_PANEL_MIN_GAP,
  type ProfileVisibility,
  type ProfileVisibilityInput,
  resolveProfileVisibility,
} from "./rules/dock.js";
export {
  activePointAt,
  buildElevationSeries,
  type CumulativeElevation,
  clampRange,
  cumulativeElevation,
  downsampleElevation,
  ELEVATION_NOISE_THRESHOLD_METERS,
  type ElevationPoint,
  type ElevationSeries,
  elevationAt,
  GRADE_WINDOW_METERS,
  gradeAt,
  haversineMeters,
  lineBetween,
  MARKER_BELONGING_METERS,
  MARKER_PROXIMITY_METERS,
  MAX_PROFILE_POINTS,
  type MarkerToProject,
  MIN_RANGE_SPAN_METERS,
  nearestPointIndexAt,
  type ProfileInput,
  type ProfileRange,
  type ProfileTotals,
  type ProjectedMarker,
  profileLength,
  profileLines,
  profileTotals,
  projectMarkers,
  rangeTotals,
} from "./rules/elevation.js";
export { formattedInstant } from "./rules/instant.js";
// The one bounded `Intl` cache this family constructs formatters through. Published because
// the studio and both React packages format too, and three hand-written memos beside this
// one are three answers to "is this the same formatter?", two of which could not tell two
// formatters apart.
export {
  clearIntlCache,
  dateTimeFormat,
  displayNames,
  numberFormat,
  relativeTimeFormat,
} from "./rules/intl.js";
export { type LegEmphasisMap, writeLegEmphasis } from "./rules/legEmphasis.js";
export { surfaceColors, wayTypeColors } from "./rules/profileColors.js";
export {
  distanceToFraction,
  PROFILE_CHART_HEIGHT,
  PROFILE_LABEL_COLUMN,
  PROFILE_PLOT_RIGHT_INSET,
} from "./rules/profileLayout.js";
export {
  buildSlices,
  distanceForSlice,
  HIT_SLICES,
  type HitSlice,
  SLICE_WIDTH,
} from "./rules/profileSlices.js";
export {
  bandValueAt,
  buildElevationPoints,
  buildInfoBands,
  committedPaceOf,
  type IndexedInfo,
  type InfoBand,
  nearestRoutePointIndexAt,
  type ProfileCharacteristics,
  profileCharacteristics,
  projectWaypoints,
  type RouteProfilePoint,
  trailDifficultyRank,
  WAYPOINT_PROXIMITY_METERS,
  type WaypointProjection,
} from "./rules/routeProfile.js";
export { rowAt, rowStandsFor } from "./rules/rowMatch.js";
export {
  anchoredDomain,
  type CurveColor,
  type CurveStop,
  classAt,
  curveSpans,
  curveStops,
  type DistanceTick,
  distanceTicks,
  domainTicks,
  type ElevationDomain,
  PROFILE_BASELINE,
  PROFILE_BOTTOM_INSET,
  PROFILE_TOP_INSET,
  PROFILE_VIEWBOX,
  type ProfileAnchor,
  type ProfileClass,
  profileAreaPath,
  profileDomain,
  profilePolyline,
  profileX,
  profileY,
  SLOPE_COLOR_STOPS,
  type SlopeColorStop,
  slopeColors,
} from "./rules/scale.js";
export {
  DEFAULT_SECTION_CHIP_STATS,
  type SectionChipCell,
  type SectionChipStat,
  sectionChipCells,
  sectionGrade,
} from "./rules/sectionChips.js";
export {
  chainGeometry,
  dividesRoute,
  type ItineraryCharacteristics,
  type ItinerarySegmentInput,
  type ItinerarySegmentRow,
  type ItinerarySegmentRowMetrics,
  type ItinerarySegmentRowOverride,
  type ItineraryWaypointRow,
  type ItineraryWaypointRowMetrics,
  itinerarySegmentRows,
  itineraryWaypointRows,
  type PlacedWaypoint,
  type ResolvedCharacteristics,
  resolveCharacteristics,
  resolveWaypoints,
  type Waypoint,
  type WaypointAt,
  type WaypointContactDetail,
  type WaypointDetails,
  type WaypointLinkDetail,
  type WaypointMediaDetail,
  type WaypointOn,
  type WaypointPhotoDetail,
  type WaypointPropertyDetail,
  type WaypointPropertyFormatDetail,
  type WaypointTimingDetail,
} from "./rules/sections.js";
export {
  ASCENT_RAMP_STOPS,
  DESCENT_RAMP_STOPS,
  type SlopeRampStop,
  slopeRampColor,
} from "./rules/slopeRamp.js";
export {
  DEFAULT_STAT_STRIP_STATS,
  type StatStripCell,
  type StatStripCursor,
  type StatStripStat,
  statStripCells,
} from "./rules/statStrip.js";
export {
  classifySteepness,
  STEEPNESS_OVERLAY_SLUG,
  STEEPNESS_THRESHOLDS,
  type SteepnessClass,
} from "./rules/steepness.js";
export {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
  type SegmentRowCell,
  type SegmentTableColumn,
  segmentRowCell,
  type WaypointRowCell,
  type WaypointRowCellOptions,
  type WaypointTableColumn,
  waypointRowCell,
} from "./rules/tableCells.js";
export {
  isSegmentRowLit,
  litSegmentId,
  segmentRowCursor,
  type TableCursor,
  waypointRowCursor,
} from "./rules/tableCursor.js";
export {
  type DurationForSpeedInput,
  defaultUnits,
  displayToKilometersPerHour,
  distanceUnitFor,
  durationForSpeed,
  elevationUnitFor,
  formatAltitudeRange,
  formatDistance,
  formatDuration,
  formatElevation,
  formatHumidity,
  formatNavDistance,
  formatNumber,
  formatPaceClock,
  formatProportion,
  formatSlope,
  formatSnowDepth,
  formatSnowfall,
  formatSpeed,
  formatTemperature,
  kilometersPerHourToDisplay,
  type MeasurementFormatOptions,
  paceClockNumberToMinutes,
  paceMinutesToClockNumber,
  parseAscentToMeters,
  parseDistanceToMeters,
  parsePaceClock,
  parseSpeedToKmh,
  resolveSpeedKmh,
  speedUnitFor,
  splitDuration,
  type UnitFormatOptions,
} from "./rules/units.js";
export {
  amenityName,
  type WaypointCardFacts,
  type WaypointCardField,
  type WaypointCardRow,
  type WaypointCardService,
  type WaypointCardStringsLike,
  type WaypointContactRow,
  type WaypointMediaLink,
  waypointCard,
  waypointContactRows,
  waypointDeclaresNothing,
  waypointHeadline,
  waypointMediaLinkIsLink,
  waypointMediaLinks,
  waypointMediaPhotos,
  waypointPropertyIsLink,
  waypointPropertyValue,
  waypointSummary,
  waypointTimingRows,
} from "./rules/waypointCard.js";
export { isWebAddress } from "./rules/webAddress.js";
export { type PlacedSpan, placeSpans } from "./rules/windowSpans.js";

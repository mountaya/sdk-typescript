/**
 * The itinerary tile contract: source-layer names, and the paint the platform strokes
 * itineraries with.
 *
 * A tile layer's `id` in the `/v1/tile-layers` manifest is unstable and per-source-prefixed, so
 * it is not something to match on. The `source_layer` is the stable contract, and it is
 * what a caller scoping `queryRenderedFeatures` or a click handler to itinerary geometry
 * should use.
 *
 * The paint constants exist so an itinerary you draw yourself (a preview, a proposed
 * alternative, an itinerary not yet saved) looks like the itineraries the platform serves. Two
 * renders of the same line stroked differently read as a bug.
 */

/**
 * The source-layer names the itinerary vector tiles emit: routed segment geometry, solid
 * and dashed sharing one source-layer, and waypoints.
 */
export const ITINERARY_LINE_SOURCE_LAYER = "itinerary_lines";
/** The source-layer the itinerary tiles carry waypoints and the derived endpoints in. */
export const ITINERARY_POINT_SOURCE_LAYER = "itinerary_points";

/**
 * ITINERARY_ENDPOINT_ICONS are the icon names carried by the derived start and end rows.
 *
 * Those two rows carry their SEGMENT's colour, while every other row in the same points
 * source-layer carries a waypoint's own colour, and one `icon-image` expression covers
 * both, so the icon name is the only thing separating them. Recolouring segments means
 * matching these two names, or the recolour reaches an author's waypoint pins too.
 */
export const ITINERARY_ENDPOINT_ICONS = ["flag-start", "flag-end"] as const;

/**
 * ITINERARY_CASING_LAYER_SUFFIX ends the layer id of the white outline drawn beneath the
 * itinerary lines.
 *
 * The casing shares the `itinerary_lines` source-layer with the lines it sits under, so
 * `source_layer` cannot tell them apart and the id is the only thing that can. That
 * distinction is load-bearing rather than cosmetic: see {@link isItineraryCasingLayer}.
 */
export const ITINERARY_CASING_LAYER_SUFFIX = "-casing";

/**
 * ITINERARY_LINE_WIDTH_STOPS is the zoom-to-width ramp every itinerary line is stroked at,
 * and ITINERARY_CASING_WIDTH_STOPS the ramp of the white outline beneath it.
 *
 * Each casing width is two pixels larger, so the halo reads as a constant one-pixel border
 * on either side at every zoom rather than as a fraction of the stroke. Both are flat
 * `zoom, width, …` pairs: the tail a MapLibre `["interpolate", ["linear"], ["zoom"], …]`
 * expression takes. The stops are the datum; the expression is assembly.
 */
export const ITINERARY_LINE_WIDTH_STOPS = [7, 2, 10, 2, 13, 3, 16, 5] as const;
/** The zoom-to-width ramp of the outline beneath an itinerary line. */
export const ITINERARY_CASING_WIDTH_STOPS = [7, 4, 10, 4, 13, 5, 16, 7] as const;

/**
 * ITINERARY_CASING_COLOR and ITINERARY_CASING_OPACITY paint that outline. Not quite
 * opaque, so a dense stack of switchbacks does not turn into a white mass.
 */
export const ITINERARY_CASING_COLOR = "#ffffff";
/** The opacity the outline beneath an itinerary line paints at. */
export const ITINERARY_CASING_OPACITY = 0.9;

/**
 * itineraryLineLayout is the layout every itinerary line layer shares.
 *
 * Round caps and joins are what make a routed polyline read as a drawn line. MapLibre's
 * default butt cap notches every segment boundary, and its mitre join throws a spike off
 * every switchback, which on mountain terrain is most of the itinerary.
 */
export const itineraryLineLayout = { "line-cap": "round", "line-join": "round" } as const;

/**
 * ITINERARY_LINE_DASHARRAY is the pattern a provisional itinerary line paints in. The pair
 * is measured in line widths, so `[2, 2]` is a one-to-one dash at any stroke.
 */
export const ITINERARY_LINE_DASHARRAY = [2, 2] as const;

/**
 * ITINERARY_DASHED_OPACITY is what a provisional line paints at.
 *
 * High enough to follow, low enough that the eye settles on the solid itinerary beside it: a
 * comparison cue rather than a second answer.
 */
export const ITINERARY_DASHED_OPACITY = 0.6;

/**
 * isItineraryCasingLayer reports whether a manifest tile layer is the casing rather than an
 * itinerary line.
 *
 * The casing takes part in exactly two of the paint folds a renderer applies, and must be
 * held out of the rest:
 *
 * - **Opacity and width: yes.** It is the same stroke as the line above it, so dimming,
 *   hover-thickening or excluding an itinerary has to move both, or the halo detaches from what
 *   it is haloing.
 * - **Colour: no.** Its whole job is to be the one thing on the map that is NOT the
 *   itinerary's colour. Tinting it to the segment colour makes it invisible.
 * - **Dash: no.** `line-dasharray` is measured in line widths and the casing is wider by
 *   definition, so a dash copied onto it runs long and drifts out of phase with the line's.
 * - **Direction companions: no.** Flow lines and chevrons are generated per itinerary line
 *   layer; generating a second set from the casing doubles every arrow on the itinerary.
 */
export const isItineraryCasingLayer = (layer: { id: string }): boolean =>
  layer.id.endsWith(ITINERARY_CASING_LAYER_SUFFIX);

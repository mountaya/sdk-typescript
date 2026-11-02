/**
 * The camera, and what it is pointed at.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * A `studio.map` verb another topic implements is stated in that topic's own contracts, in a
 * module of this name.
 */

import * as z from "zod";

import { POINT_ZOOM } from "@mountaya/elements/camera";
import { LONGITUDE_LIMIT } from "@mountaya/elements/geo";
import { DEGREES_PER_TURN } from "@mountaya/elements/units";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { CAMERA_PITCH_MAX, CAMERA_ZOOM_MAX } from "../../search/rules/params.js";
import { namedBoundingBoxSchema, namedLngLatSchema } from "../rules/coordinates.js";

/**
 * fitPaddingSchema is the breathing room a fit keeps between the framed bounds and the
 * viewport edges: one number for all four sides, or a per-edge object.
 *
 * The per-edge form is what lets a surface reserve an inset for chrome it draws over the map
 * (a docked elevation panel takes a larger bottom), so the route frames inside the space that
 * is actually visible rather than behind a panel.
 *
 * Omitted, the fit keeps whatever framing the host chose as its default. How much room to
 * leave is a HANDLER's judgement: it depends on what that host renders over the map, which is
 * the one thing a published schema cannot know.
 */
const fitPaddingSchema = z.union([
  z.number(),
  z.object({ bottom: z.number(), left: z.number(), right: z.number(), top: z.number() }),
]);

/**
 * CAMERA_BEARING_MIN is the lowest bearing `studio.map.applyCamera` takes, in degrees: half a
 * turn west of north.
 *
 * A renderer reports its bearing between minus and plus half a turn, which is what
 * `studio.map.getView` answers, and an embed's captured view states one between zero and a
 * whole turn. The verb takes both ranges, so a view read with one verb can be applied with the
 * other, and its handler wraps what it is given into the second.
 */
const CAMERA_BEARING_MIN = -DEGREES_PER_TURN / 2;

/**
 * CAMERA_LATITUDE_LIMIT is how far from the equator a camera's center may sit, in degrees. It
 * stops short of the poles: past it the Mercator projection has no finite y, so a pole is not
 * a camera position the renderer can hold.
 */
const CAMERA_LATITUDE_LIMIT = 85;

/** Every `map` verb the map topic implements, keyed by the name the bus dispatches. */
export const mapToolContracts = {
  "studio.map.applyCamera": {
    capability: "embedding",
    description:
      "Apply a default view to the map: center ([lng,lat]), zoom, bearing (0=north, clockwise; a bearing west of north may be given as a negative number, as studio.map.getView reports it), and/or pitch. With a center the camera jumps to the whole anchor; without one the angle/zoom overlays the current center.",
    // Every channel is optional, and an omitted one keeps its current value, so a caller can
    // apply only the angle, only the zoom, or the full anchor.
    input: z.object({
      bearing: z.number().min(CAMERA_BEARING_MIN).max(DEGREES_PER_TURN).optional(),
      center: z
        .tuple([
          z.number().min(-LONGITUDE_LIMIT).max(LONGITUDE_LIMIT),
          z.number().min(-CAMERA_LATITUDE_LIMIT).max(CAMERA_LATITUDE_LIMIT),
        ])
        .optional(),
      pitch: z.number().min(0).max(CAMERA_PITCH_MAX).optional(),
      zoom: z.number().min(0).max(CAMERA_ZOOM_MAX).optional(),
    }),
    output: toolNoDataSchema,
  },
  "studio.map.fitBounds": {
    capability: "embedding",
    description: "Fit the map viewport to a [west, south, east, north] bounding box.",
    input: z.object({
      // `false` jumps straight to the framed box, which is what a cold load wants: the first
      // frame is already the destination, so nothing pans visibly under a loading cover.
      animate: z.boolean().optional(),
      bounds: namedBoundingBoxSchema,
      maxZoom: z.number().optional(),
      padding: fitPaddingSchema.optional(),
    }),
    output: toolNoDataSchema,
  },
  "studio.map.fitBoundsOrFly": {
    capability: "embedding",
    description: `Move the camera to frame a result: when bounds is given, fit the [west, south, east, north] box; otherwise fly to the [lng, lat] point at zoom (default ${POINT_ZOOM}).`,
    input: z
      .object({
        bounds: namedBoundingBoxSchema.optional(),
        point: namedLngLatSchema.optional(),
        zoom: z.number().optional(),
      })
      // Naming neither is a camera move with no destination. Refusing it here is what lets a
      // handler branch on `bounds` alone, rather than carrying a third do-nothing path.
      .refine((input) => input.bounds !== undefined || input.point !== undefined, {
        message: "fitBoundsOrFly requires either bounds or point",
      }),
    output: toolNoDataSchema,
  },
  "studio.map.fitBoundsToSegment": {
    capability: "embedding",
    description:
      "Zoom and pan the map to fit an itinerary segment (null fits the whole itinerary).",
    input: z.object({
      // `false` jumps straight to the framed route, which is what a cold load wants: the first
      // frame is already the destination, so nothing pans visibly under a loading cover.
      animate: z.boolean().optional(),
      maxZoom: z.number().optional(),
      padding: fitPaddingSchema.optional(),
      segmentId: z.string().nullable(),
    }),
    output: toolNoDataSchema,
  },
  "studio.map.locate": {
    capability: "embedding",
    description:
      "Center the map on the device's current location, or open the prompt that asks the reader to share it when asking would prompt. Returns `forbidden` when the permission to read the position is refused, and `unavailable` when the device gives no position or the page has no geolocation.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.map.resetNorth": {
    capability: "embedding",
    description: "Reset the map orientation to north (clears bearing and pitch).",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.map.zoomIn": {
    capability: "embedding",
    description: "Zoom the map in by one step.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.map.zoomOut": {
    capability: "embedding",
    description: "Zoom the map out by one step.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
} as const;

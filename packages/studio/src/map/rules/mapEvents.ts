import * as z from "zod";

import type { FeatureHit, OverlayFeature, PoiInfo } from "@mountaya/elements/map-client";

/**
 * What the MAP hands the tool layer, validated.
 *
 * Every shape here crosses one boundary, from a map to a tool, a store and a surface, and it
 * is the only place these values are untrusted: a renderer implementation produces them.
 * `studio.contextmenu.open` validates the points of interest and the overlay features it stores
 * with {@link poiInfoSchema} and {@link overlayFeatureSchema}, so every reader of the menu slot
 * reads a parsed value. {@link featureHitSchema} is parsed by no studio module: a click or a
 * hover reaches the click-target rules from a binding, typed, and the schema is published for
 * a host whose own renderer answers the hits and that wants them checked at its boundary.
 *
 * The shapes themselves are declared by `@mountaya/elements`, beside the client that produces
 * them, because they describe what a MAP resolved under a cursor: a point of interest, an overlay
 * feature's properties, a tile feature's id. They are named here from `./map-client`, the entry
 * that publishes them with no renderer in its declarations. A consumer driving `MapLibreClient`
 * directly reads those types without taking a schema library; only the crossing needs one, so
 * no consumer of the imperative map surface resolves a validation runtime to name a POI.
 *
 * It sits under `map/rules/` rather than `map/contracts/`, because a `contracts/` directory holds
 * a tool-contract table per namespace. These are schemas the contracts are built from, not a
 * contract table.
 */

/**
 * poiInfoSchema validates one point of interest resolved under a right-click: the feature's
 * display `name` (null when the tile carries none), its `category` (the OpenMapTiles `class` or
 * `subclass` naming what the feature is) and the `id` the tile gives the feature (null when it
 * gives none).
 *
 * It carries no icon or color: the Tile API's POI overlay owns how a tile POI is styled, so the
 * popup shows the name and category as text rather than inventing a parallel marker style.
 */
export const poiInfoSchema = z.object({
  category: z.string(),
  id: z.string().nullable(),
  name: z.string().nullable(),
}) satisfies z.ZodType<PoiInfo>;

/**
 * overlayFeatureSchema validates one active-overlay vector feature's display properties.
 *
 * The value carries the raw properties so a formatter interprets them by key:
 * {@link overlayReadoutFor} formats a reading in the reader's units.
 */
export const overlayFeatureSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
) satisfies z.ZodType<OverlayFeature>;

/**
 * featureHitSchema validates one tile feature resolved under a layer-scoped click or hover.
 *
 * The raw renderer feature stays inside the map package and never leaks through `MapClient`; the
 * application reads the id and properties to decide which tool to dispatch (select a segment
 * or a waypoint).
 */
export const featureHitSchema = z.object({
  id: z.union([z.string(), z.number()]).nullable(),
  properties: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
}) satisfies z.ZodType<FeatureHit>;

import * as z from "zod";

import type { OverlayFeature } from "@mountaya/elements/map-client";

/** terrainChannelsSchema holds the channels a terrain reading states as numbers. */
const terrainChannelsSchema = z.object({
  aspect: z.number().optional(),
  elevation: z.number().optional(),
  slope: z.number().optional(),
});

/**
 * overlaySampleResultSchema is the per-cursor terrain readout a DEM sample
 * resolves to: elevation in meters, slope in degrees, aspect as a 0..360°
 * compass bearing, and a steepness band label. Every field is
 * optional because a reader drops keys whose value is undefined before forwarding (the
 * right-click popup, the agent terrain tools).
 *
 * It lives in this package rather than beside the DEM sampler that produces it, which is
 * renderer-bound: a terrain tool importing the schema as a value from there would pull MapLibre
 * into a handler that renders nothing. Both the web sampler and the bus's terrain tools
 * validate against this one schema.
 */
export const overlaySampleResultSchema = terrainChannelsSchema.extend({
  steepness_class: z.string().optional(),
});

/**
 * OverlaySampleResult is one cursor terrain readout, derived from
 * overlaySampleResultSchema.
 */
export type OverlaySampleResult = z.infer<typeof overlaySampleResultSchema>;

/**
 * terrainChannelsOf reads the terrain reading a map client answered under a point, channel by
 * channel, through {@link overlaySampleResultSchema}: the elevation, the slope and the aspect.
 *
 * A channel is kept when its member of the schema parses it to a number, which a finite number
 * does, and dropped otherwise. A map client's reading is a record whose values may be null, so
 * a host's own client can answer one channel and not another: the reading keeps what it holds.
 * Nothing here throws. It is the one read of `sampleOverlayAt` the terrain samplers and the
 * context menu share, so a tool and the right-click readout keep the same channels of one
 * reading.
 *
 * @param reading What the map client's `sampleOverlayAt` answered, or null for no reading.
 * @returns The channels kept, or null for no reading and for one that holds no channel.
 */
export const terrainChannelsOf = (reading: OverlayFeature | null): OverlaySampleResult | null => {
  if (!reading) {
    return null;
  }

  const sample: OverlaySampleResult = {};
  for (const channel of terrainChannelsSchema.keyof().options) {
    const parsed = terrainChannelsSchema.shape[channel].safeParse(reading[channel]);
    if (parsed.success && parsed.data !== undefined) {
      sample[channel] = parsed.data;
    }
  }

  return Object.keys(sample).length === 0 ? null : sample;
};

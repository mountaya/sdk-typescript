import type { SurfaceType, WayType } from "@mountaya/client";

/**
 * The classification palettes an elevation profile's bars are filled from: one colour per surface
 * and one per way type, for the stretches a routed segment's analysis classifies.
 *
 * Each is keyed by the contract's own enum, `SurfaceType` and `WayType` from `@mountaya/client`,
 * so every value has a colour and a value the contract adds fails to type-check until it is given
 * one. They are a fixed data-visualization scale of hex literals rather than theme tokens, so a
 * legend reads the same under every organization's branding. The slope ramp is not one of them: it
 * is `slopeRampColor`, a continuous blend rather than a lookup.
 */

/**
 * surfaceColors maps every surface classification to the hex colour the elevation profile's
 * surface bar fills that stretch with.
 *
 * Grouped by material family, so the bar reads as a material legend at a glance: slate and stone
 * greys for hard surfaces (asphalt, concrete, paving), browns and ambers for loose ground (dirt,
 * gravel, sand), greens for vegetation (grass, grass paver). An unclassified stretch (`unknown`)
 * takes the neutral grey {@link wayTypeColors} gives it too.
 */
export const surfaceColors: Readonly<Record<SurfaceType, string>> = {
  asphalt: "#334155",
  cobblestone: "#a8a29e",
  "compacted-gravel": "#b45309",
  concrete: "#64748b",
  dirt: "#92400e",
  "fine-gravel": "#ca8a04",
  grass: "#22c55e",
  "grass-paver": "#65a30d",
  gravel: "#d4a574",
  ground: "#78716c",
  ice: "#bfdbfe",
  metal: "#71717a",
  paved: "#475569",
  "paving-stones": "#6b7280",
  sand: "#fbbf24",
  unknown: "#94a3b8",
  unpaved: "#d97706",
  wood: "#a16207",
  woodchips: "#854d0e",
};

/**
 * wayTypeColors maps every way-type classification to the hex colour the elevation profile's
 * way-type bar fills that stretch with.
 *
 * Grouped by who the way is built for, so the bar reads as a way-type legend at a glance: blues
 * for cycle infrastructure, greens for natural paths, oranges and reds for vehicle roads, purples
 * and indigos for pedestrian ways. An unclassified stretch (`unknown`) takes the neutral grey
 * {@link surfaceColors} gives it too.
 */
export const wayTypeColors: Readonly<Record<WayType, string>> = {
  construction: "#f43f5e",
  cycleway: "#3b82f6",
  ferry: "#06b6d4",
  footway: "#8b5cf6",
  path: "#22c55e",
  road: "#f97316",
  "state-road": "#ef4444",
  steps: "#6366f1",
  street: "#eab308",
  track: "#a16207",
  unknown: "#94a3b8",
};

import { expect, test } from "vite-plus/test";

import * as zones from "./zones.js";
import { ZONE_DEFAULT_COLOR, ZONE_FILL_SOURCE_LAYER, zoneLevelColors } from "./zones.js";

/**
 * The zone source-layer name is the stable part of the contract. A manifest layer's `id` is
 * unstable and per-source-prefixed, but the `source_layer` is the literal the platform's
 * vector-tile partition emits, and it is what anything matching zone geometry matches on.
 *
 * These checks freeze the literal and the colour fallback, so a rename on either side fails
 * here rather than silently dropping the zone overlay: an unmatched source-layer reads as a
 * generic overlay and never gets its level colour.
 */

test("the zone source-layer constant is the exact name the tiles emit", () => {
  // A zone is a single polygon whatever mode drew it, so the tiles carry one source-layer,
  // `fills`. Anything classifying a manifest layer as a zone layer matches this exact string.
  expect(ZONE_FILL_SOURCE_LAYER).toBe("fills");
});

test("the zone tile contract names exactly one source-layer", () => {
  // The zone tiles carry no `points` source-layer. A second constant here would classify some
  // other tile's `points` layer as a zone layer and paint it with a severity colour, so the
  // module publishes exactly one source-layer name.
  const sourceLayerNames = Object.entries(zones)
    .filter(([name]) => name.endsWith("_SOURCE_LAYER"))
    .map(([, value]) => value);

  expect(sourceLayerNames).toEqual(["fills"]);
});

test("zoneLevelColors carries the hexes the served tiles are painted with", () => {
  // The whole palette, byte for byte, because a live draft and a persisted tile paint the same
  // zone from two different copies of it: this table for the draft, the backend's own match
  // expression baked into the tile paint for the saved one. A hex that drifted here would show
  // as one zone in two shades (the draft under the cursor and the tile behind it), which reads
  // as a rendering artefact rather than as a constant nobody updated.
  //
  // Spelled out rather than derived from anything. There is nothing here to derive it FROM; the
  // other copy is in another repository, and a table that agreed with itself would prove nothing.
  expect(zoneLevelColors).toEqual({
    danger: "#f03e3e",
    info: "#1c7ed6",
    resolved: "#37b24d",
    warning: "#f59f00",
  });
});

test("ZONE_DEFAULT_COLOR is the info hex, which is the platform's own fallback", () => {
  // A data-driven `match` on level coalesces an unset or unknown level to this fallback,
  // mirroring what the served tiles do. It is its own constant so the fallback reads as a
  // deliberate choice, but it must equal the info colour or a level-less feature would
  // paint off-palette against the tile beside it.
  expect(ZONE_DEFAULT_COLOR).toBe(zoneLevelColors.info);
  expect(ZONE_DEFAULT_COLOR).toBe("#1c7ed6");
});

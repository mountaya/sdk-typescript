import type { AddLayerObject } from "maplibre-gl";

import type { LayerPlacement } from "../src/editing/rules/placement.js";
import type { LayerRank } from "../src/layers/rules/order.js";

/**
 * A recording stand-in for the shared stacking registry a renderer borrows.
 *
 * Every engine's test needs the same two things back: which band a layer claimed, and the
 * order same-rank layers were stacked in; together they are what decides what paints over
 * what. One kit rather than one fake per suite, because near-identical copies are how one of
 * them quietly stops asserting the rank.
 *
 * It lives under `test/` rather than `src/` because `src` is not a build artefact here: the
 * tarball ships it and the `@mountaya/source` condition resolves straight into it, so a fake
 * placed there would be a published module. Nothing under `test/` is compiled by the shipped
 * tsconfig, scanned by the never-rules, or listed in `files`.
 *
 * `addLayerOrdered` also forwards to the map, since the engines' own assertions read the
 * resulting layer list; a fake that only recorded would leave every "the source and its
 * layers stand up" test asserting nothing.
 *
 * What it does NOT model: the anchor resolution. It appends where the real registry would
 * insert before the first higher-ranked layer, so a green test here proves which rank a layer
 * CLAIMED and not the stack order that results. `compose/rules/layerOrder.test.ts` covers that.
 *
 * It is not a shape the package publishes, and stays out of every entry: a test fake imported
 * across a package boundary would be a shipped one.
 */
export class FakePlacement implements LayerPlacement {
  readonly added: { id: string; rank: LayerRank }[] = [];
  readonly forgotten: string[] = [];

  constructor(
    private readonly map: {
      addLayer: (spec: never) => void;
      // Required, not optional. `forgetLayerRank` removes IF PRESENT, and a fake that could
      // not ask would have to remove unconditionally, which reports a teardown sweeping a
      // family of candidate ids as touching layers the map never had.
      getLayer: (layerId: string) => unknown;
      removeLayer?: (layerId: string) => void;
    },
  ) {}

  addLayerOrdered = (spec: AddLayerObject, rank: LayerRank): void => {
    this.added.push({ id: spec.id, rank });
    this.map.addLayer(spec as never);
  };

  /**
   * Removes the layer IF PRESENT as well as recording the id, because the real one does.
   *
   * The façade's `removeLayer` removes if present and forgets either way, so an engine's
   * teardown path calls this INSTEAD of `map.removeLayer`, not in addition to it. Both halves
   * matter to a fake: one that only recorded would leave every "dispose leaves no orphaned
   * layer" assertion passing against a map still holding them, and one that removed
   * unconditionally would report a teardown sweeping a family of candidate ids as touching
   * layers it never had.
   */
  forgetLayerRank = (layerId: string): void => {
    this.forgotten.push(layerId);
    if (this.map.getLayer(layerId)) {
      this.map.removeLayer?.(layerId);
    }
  };

  /** The ranks claimed, in add order: the assertion most callers actually want. */
  ranks(): LayerRank[] {
    return this.added.map((entry) => entry.rank);
  }
}

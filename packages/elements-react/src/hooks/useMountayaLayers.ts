import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

import type { MountayaMap } from "@mountaya/elements";
import { LayersSelectionEngine, type LayersSelectionSnapshot } from "@mountaya/elements/layers";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/**
 * The selection of each map, kept for as long as the map is.
 *
 * Keyed by the map and not held by the component that reads it, because the map goes on drawing
 * what was chosen after a picker unmounts: the built-in Layers panel mounts while it is open,
 * and a selection that left with it would mark a drawn overlay as off the next time it opened.
 * Weak, so a map that is collected takes its selection with it.
 */
const selections = new WeakMap<MountayaMap, LayersSelectionEngine>();

/** selectionOf answers the one engine that holds a map's selection, building it at first ask. */
const selectionOf = (map: MountayaMap): LayersSelectionEngine => {
  const held = selections.get(map);
  if (held !== undefined) {
    return held;
  }

  // Constructing an engine holds the map and reads nothing, so one built in a render React
  // throws away costs an entry that leaves with the map.
  const engine = new LayersSelectionEngine({ map });
  selections.set(map, engine);

  return engine;
};

/**
 * LayersState is what {@link useMountayaLayers} answers: the selection `LayersSelectionEngine`
 * holds (the manifest, the catalogue split into the categories that replace and the ones that
 * stack, the terrain, overlay and enrichments selected, the instant pinned, the last failure) and
 * the commands that change it.
 */
export interface LayersState extends LayersSelectionSnapshot {
  /** Selects the terrain with this slug and switches the map's base to it. */
  readonly setTerrain: (slug: string) => void;
  /** Passing the slug already selected clears it, which is what a second press means. */
  readonly setOverlay: (slug: string | null) => void;
  /** Turns the enrichment with this slug on when it is off, and off when it is on. */
  readonly toggleEnrichment: (slug: string) => void;
  /**
   * Pins the instant the map draws the time-aware overlays for, or none with null, which is the
   * clock's reading. An Invalid Date pins none.
   */
  readonly setInstant: (instant: Date | null) => void;
}

/**
 * useMountayaLayers reads the layers manifest and drives the map's terrain and overlay slots, for
 * the map on the nearest provider.
 *
 * The single hook a layers picker needs, Mountaya's own included. The selection is
 * `LayersSelectionEngine` from `@mountaya/elements/layers`, which holds the composition rules
 * (classic overlays replace one another, enrichments stack), reads the manifest, and keeps the
 * selection apart from the drawing: the map is the source of truth for what is drawn and the
 * selection for what the user asked for, so a failed request leaves the two honestly
 * disagreeing, with the reason in `error`. This binding does only what React must: find the
 * engine of the provider's map and re-render when its snapshot changes.
 *
 * **One selection per map.** Every caller under one map reads and drives the same engine, and
 * the engine outlives the callers: a picker that unmounts and mounts again over the same map,
 * as a panel that closes and opens does, reads the terrain, the overlay and the enrichments
 * that map was asked to draw, with the manifest already read. A replaced map has a selection of
 * its own, fresh from the render that carries it, and a map that comes back reads the one it
 * was left with. With no map the selection is the caller's alone: the commands record what was
 * asked for and drive nothing.
 *
 * Nothing is disposed on unmount: unsubscribing parks the engine, which is the teardown that
 * survives StrictMode tearing an effect down and setting it up again with the same object. The
 * snapshot is read on the server too, as the server snapshot, where nothing subscribes, so a
 * picker renders there with nothing read yet.
 *
 * A surface that reads the catalogue and no selection takes {@link useMountayaLayersManifest},
 * which renders when the catalogue lands and never when the selection moves.
 */
export const useMountayaLayers = (): LayersState => {
  const map = useMountayaMap();

  // The selection of a tree with no map, held for the component's life.
  const [detached] = useState(() => new LayersSelectionEngine());
  const engine = map === null ? detached : selectionOf(map);

  // Both arguments are stable for as long as the map is. `useSyncExternalStore` subscribes to
  // the function it is handed, so a fresh closure per render would park and resume on every
  // one, and the subscription is the engine's lifecycle.
  const getSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const selection = useSyncExternalStore(
    useCallback((listener: () => void) => engine.subscribe(listener), [engine]),
    getSnapshot,
    getSnapshot,
  );

  // One set of commands per engine, so a picker memoized on them never re-renders for a new
  // closure.
  const commands = useMemo(
    () => ({
      setInstant: (instant: Date | null) => engine.setInstant(instant),
      setOverlay: (slug: string | null) => engine.setOverlay(slug),
      setTerrain: (slug: string) => engine.setTerrain(slug),
      toggleEnrichment: (slug: string) => engine.toggleEnrichment(slug),
    }),
    [engine],
  );

  return useMemo(() => ({ ...selection, ...commands }), [commands, selection]);
};

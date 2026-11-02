import type { Map as MapLibreMap } from "maplibre-gl";

import { MapEventEngine } from "../../compose/engines/events.js";

/**
 * MapEventScopeEngine holds the listeners one map client attaches to a map it does not own, and
 * removes those alone as the client is disposed.
 *
 * A map client draws on a `MountayaMap` whose life is the host's: the host keeps the map and
 * hands it to a new client, and the map's own listeners (its clicks, its pointer moves, its
 * reload watch) and those of any other owner stay on it. So the client registers through a
 * scope of its own rather than through the map's engine, and its `dispose()` sweeps the scope.
 *
 * The scope listens as {@link MapEventEngine} does, under its own registry on the same renderer.
 * What a base-map switch decides it reads from the map's engine, which announces every switch:
 * `afterStyleLoad` and `isStyleReloading` are the map's answers, and work held for a style is
 * dropped if the scope is disposed before it runs. `whenSettled` waits through the scope's own
 * listeners on the map's reload, and settles as the scope is disposed or the map destroyed, whose
 * renderer's `remove` reaches those listeners. The scope reads as disposed once either it or the
 * map is, so a client over a destroyed map attaches, waits on and writes nothing.
 */
export class MapEventScopeEngine extends MapEventEngine {
  /**
   * @param map The renderer the scope's listeners are attached to.
   * @param mapEvents The event engine of the map the renderer belongs to.
   */
  constructor(
    map: MapLibreMap,
    private readonly mapEvents: MapEventEngine,
  ) {
    super(map);
  }

  /** Whether the scope, or the map it listens to, has been torn down. */
  override get disposed(): boolean {
    return super.disposed || this.mapEvents.disposed;
  }

  /**
   * afterStyleLoad runs `fn` once the map's style can take a source or a layer, as the map's own
   * engine answers it, and drops it if the scope is disposed first.
   */
  override afterStyleLoad(fn: () => void): void {
    if (this.disposed) {
      return;
    }

    this.mapEvents.afterStyleLoad(() => {
      if (!this.disposed) {
        fn();
      }
    });
  }

  /** isStyleReloading reports whether the map has a base-map switch on its way. */
  override isStyleReloading(): boolean {
    return this.mapEvents.isStyleReloading();
  }
}

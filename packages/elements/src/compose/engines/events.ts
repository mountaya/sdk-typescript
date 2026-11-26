import type { MapEventType, MapLayerEventType, Map as MapLibreMap } from "maplibre-gl";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { surfaceFault } from "../../rules/listeners.js";

/**
 * A map event listener. The argument list is `never[]` so any concrete MapLibre event
 * signature is assignable when registered through the typed helpers, which narrow the
 * handler to the event before it reaches here.
 */
type Handler = (...args: never[]) => void;

/**
 * A persistent listener held for the life of the map: the event type, the optional layer id
 * it is scoped to, and the handler reference passed to `map.off()` when it is removed.
 */
interface PersistentListener {
  readonly eventType: string;
  readonly handler: Handler;
  readonly layerId?: string | undefined;
}

/** hasExtent reports whether a laid-out length measures anything. */
const hasExtent = (length: number): boolean => length > 0;

/** A box's two lengths, in CSS pixels. */
interface BoxSize {
  readonly height: number;
  readonly width: number;
}

/**
 * laidOutView is the window that lays the map's container out and shows it, or null while there
 * is no frame to read: the container has no extent along either axis (a map mounted in a frame
 * nobody shows yet, or a stand-in of the renderer that lays nothing out), or the page is hidden,
 * as a tab in the background is, and runs no animation frame.
 */
const laidOutView = (map: MapLibreMap): Window | null => {
  const container = map.getContainer();
  if (!hasExtent(container.clientWidth) && !hasExtent(container.clientHeight)) {
    return null;
  }

  const { defaultView, visibilityState } = container.ownerDocument;

  return visibilityState === "hidden" ? null : defaultView;
};

/**
 * holdsContainerSize reports whether the renderer's canvas holds the size the page lays its
 * container out at. An axis the container has no extent along holds whatever the canvas
 * measures, since the renderer gives the canvas a size of its own there and no resize changes it.
 */
const holdsContainerSize = (map: MapLibreMap): boolean => {
  const { clientHeight, clientWidth } = map.getContainer();
  const across = hasExtent(clientWidth);
  const down = hasExtent(clientHeight);
  if (!across && !down) {
    return true;
  }

  const canvas = map.getCanvas();

  return (
    (!across || canvas.clientWidth === clientWidth) &&
    (!down || canvas.clientHeight === clientHeight)
  );
};

/**
 * contentBoxOf measures the box the renderer's observer of the container watches, its content
 * box: the client size less the padding.
 */
const contentBoxOf = (container: HTMLElement): BoxSize => {
  const style = container.ownerDocument.defaultView?.getComputedStyle(container);
  const pixels = (length: string | undefined): number => Number.parseFloat(length ?? "") || 0;

  return {
    height: container.clientHeight - pixels(style?.paddingTop) - pixels(style?.paddingBottom),
    width: container.clientWidth - pixels(style?.paddingLeft) - pixels(style?.paddingRight),
  };
};

/**
 * MapEvents is what a `MountayaMap` hands a consumer of its event engine (`map.events`): its
 * listeners, typed by MapLibre's own events, and the deferral to the style a base-map switch
 * brings in.
 *
 * The rest of {@link MapEventEngine} (announcing and cancelling a reload, the missing-image
 * resolver, the teardown) belongs to the map that owns the engine, and is not reachable here: a
 * reload announced from outside would hold every drawing of the map for a style it never asked
 * for.
 */
export interface MapEvents {
  /**
   * on attaches a listener of one of MapLibre's map events, typed by the event's payload, until
   * the map is destroyed or the returned unsubscribe is called. A listener attached this way
   * outlives a base-map switch.
   *
   * @param eventType The MapLibre event, such as `"moveend"` or `"click"`.
   * @param handler Called with the event's own payload.
   * @returns An unsubscribe that detaches this listener and no other.
   */
  on<T extends keyof MapEventType>(
    eventType: T,
    handler: (event: MapEventType[T]) => void,
  ): () => void;
  /**
   * on attaches a listener of one of MapLibre's layer events, scoped to one style layer.
   *
   * @param eventType The MapLibre layer event, such as `"mouseenter"`.
   * @param handler Called with the event's own payload.
   * @param layerId The style layer the listener is scoped to.
   * @returns An unsubscribe that detaches this listener and no other.
   */
  on<T extends keyof MapLayerEventType>(
    eventType: T,
    handler: (event: MapLayerEventType[T]) => void,
    layerId: string,
  ): () => void;
  /**
   * once attaches a listener for the next firing of one of MapLibre's map events.
   *
   * @param eventType The MapLibre event.
   * @param handler Called once, with the event's own payload.
   * @returns An unsubscribe that detaches the listener before it fires, and does nothing after.
   */
  once<T extends keyof MapEventType>(
    eventType: T,
    handler: (event: MapEventType[T]) => void,
  ): () => void;
  /**
   * afterStyleLoad runs `fn` once the style can take a source or a layer: at once on a settled
   * style, and after the style a base-map switch brings in while one is on its way.
   */
  afterStyleLoad(fn: () => void): void;
  /**
   * whenSettled resolves once the map has finished drawing what it was asked to draw, with no
   * resize of the canvas on its way, as the next animation frame reads it. It never rejects, and
   * it resolves as the map is destroyed. Padding of the container that changed alone, after the
   * map first sized its canvas and before the first wait, holds every wait until the canvas is
   * next resized (see {@link MapEventEngine.whenSettled}).
   */
  whenSettled(): Promise<void>;
  /** isStyleReloading reports whether a base-map switch is on its way. */
  isStyleReloading(): boolean;
}

/**
 * MapEventEngine is the single owner of every listener attached to a map.
 *
 * It exists because **`setStyle()` replaces the style but leaves the listeners**: sources,
 * layers, sprites and terrain all go, and a handler registered with `map.on()` keeps firing
 * across a base-map switch. So this never detaches on a restyle; it holds each listener
 * until `dispose()` and then calls `map.off()` for every one, deterministically, rather
 * than leaving teardown to `map.remove()`.
 *
 * Three lifecycles:
 *
 * - **persistent** (`map.on`): map-level events (`move`, `contextmenu`, `styledata`) and
 *   layer-scoped ones. They live until `dispose()`.
 * - **once** ({@link once}): a single firing (`load`, `style.load`). The listener is tracked
 *   like a persistent one until it fires, and detaches itself as it does.
 * - **the missing-image resolver** (`map.setMissingStyleImageResolver`): not an event at
 *   all, but map-level state with a persistent listener's lifetime, so it is installed and
 *   cleared here rather than by the renderer that supplies the sprites. See
 *   {@link setMissingImageResolver}.
 *
 * Every persistent listener is tracked under a unique key so the same *reference* goes back
 * to `map.off()`. An anonymous handler cannot be removed and would leak, which is the
 * failure this class exists to make impossible rather than merely discouraged.
 *
 * It also owns the STYLE RELOAD, for the same reason: a `setStyle()` is the one moment when
 * "is the map ready" has an answer no listener can read off the map itself, and work
 * deferred against the wrong answer either lands on a style about to be wiped or waits for
 * one that failed to arrive. See {@link beginStyleReload}.
 *
 * A consumer reaches it as {@link MapEvents}, through `MountayaMap.events`.
 */
export class MapEventEngine implements MapEvents {
  private readonly persistent = new Map<string, PersistentListener>();

  // A monotonically increasing counter so two subscriptions to the same event type (say
  // several viewport readouts on "move") each track under a distinct key rather than
  // overwriting one another.
  private keySeq = 0;

  // True between a setStyle() call (beginStyleReload) and the new style's "style.load". In
  // that window map.isStyleLoaded() still reports the OLD style as loaded, so afterStyleLoad
  // must defer rather than run work against the style being replaced: the incoming style
  // would wipe any source or layer added to it.
  private styleReloading = false;

  // Which reload the flag above belongs to. Every listener a reload registers captures the
  // number it was announced under and refuses to act on any other, so a signal arriving late
  // from a reload that is already over cannot end the one that replaced it.
  private reloadSeq = 0;

  // Whether the style DOCUMENT has parsed, which is the only thing `addSource` and `addLayer`
  // actually require. It is deliberately not `map.isStyleLoaded()`: that answers a much
  // stronger question (document parsed AND no pending source updates AND every tile manager
  // settled AND the sprite atlas complete), and readiness to ACCEPT content does not depend on
  // any of the last three. Tracked as a level here because the transition is not reliably
  // announced; see {@link afterStyleLoad}.
  private styleDocumentReady = false;

  // Whether the renderer holds a style that has loaded, read off a `style.load` or a style that
  // reports loaded and never off an `idle`: MapLibre reports an idle over a style that failed to
  // load as well. Lowered by {@link noteStyleDropped}. A reload over no loaded style ends on its
  // first error ({@link beginStyleReload}).
  private styleHasLoaded = false;

  // Work held for the style a reload is bringing in. Kept here rather than on
  // map.once("style.load") because a reload that never completes fires no style.load at all,
  // and a queue this class owns can be released by the failure path below, where a listener
  // parked on MapLibre's event could only wait.
  private readonly deferredToStyleLoad: (() => void)[] = [];

  // Unsubscribes for the listeners the in-flight reload registered. They go through `on`
  // rather than `once` precisely because the interesting ones are those a swap that WORKS
  // never fires: MapLibre keeps a one-shot listener until it fires, so an error listener
  // armed per swap would sit on the map forever, one more for every base map the user tries.
  private reloadListeners: (() => void)[] = [];

  // Set by dispose(). Read by whenSettled, which has to settle rather than park when the
  // map it was waiting on is gone.
  private disposed_ = false;

  // Callbacks to run at dispose, for waits that must SETTLE rather than be dropped. The
  // deferred queue above is dropped instead, and the asymmetry is deliberate (see dispose()).
  private readonly disposeHooks = new Set<() => void>();

  // The container's content box as the renderer last sized the canvas for it, read by
  // whenSettled from its first frame read on, through a listener of the renderer's `resize`.
  // Null while that first read found the canvas at another size: a resize the engine was not
  // there to date, which it takes to be on its way until the renderer's next one.
  private sizedFor: BoxSize | null = null;
  private followsRendererSize = false;

  /**
   * Builds the engine over one renderer. It attaches nothing until a member asks it to.
   *
   * @param map The renderer whose listeners, missing-image resolver and reloads this owns.
   */
  constructor(private readonly map: MapLibreMap) {}

  /**
   * on attaches a persistent listener and tracks it so `dispose()` can detach it by
   * reference. The event name is one of MapLibre's, and the handler is typed by the payload
   * MapLibre fires it with. A disposed engine attaches nothing.
   *
   * @param eventType The MapLibre event, such as `"moveend"`, or a layer event such as
   *   `"mouseenter"` where `layerId` is given.
   * @param handler Called with the event's own payload.
   * @param layerId The style layer the listener is scoped to; omitted, the listener is
   *   map-level.
   * @returns An unsubscribe that detaches this exact listener, so a caller can remove its own
   *   without waiting for `dispose()`.
   */
  on<T extends keyof MapEventType>(
    eventType: T,
    handler: (event: MapEventType[T]) => void,
  ): () => void;
  on<T extends keyof MapLayerEventType>(
    eventType: T,
    handler: (event: MapLayerEventType[T]) => void,
    layerId: string,
  ): () => void;
  on(eventType: string, handler: Handler, layerId?: string): () => void {
    // The map is gone: a listener attached now could never be detached by `dispose()`.
    if (this.disposed) {
      return () => {};
    }

    const key = `${eventType}#${this.keySeq++}`;
    this.persistent.set(key, { eventType, handler, layerId });

    // MapLibre types `on` and `off` by the literal name of each event and the payload that name
    // carries. This registry holds every listener under one erased signature, so the pairing is
    // the caller's, checked where the handler is written, and the casts here and in `detach`
    // are where that erasure meets MapLibre's overloads.
    if (layerId === undefined) {
      this.map.on(eventType as never, handler as never);
    } else {
      this.map.on(eventType as never, layerId, handler as never);
    }

    return () => {
      this.detach(key);
      this.persistent.delete(key);
    };
  }

  /**
   * once attaches a listener that runs for the next firing of an event and detaches itself as
   * it does.
   *
   * Tracked as {@link on}'s listeners are, until it fires: an event that never comes would
   * otherwise leave it on the map past `dispose()`, which detaches it by reference with the
   * rest. A disposed engine attaches nothing.
   *
   * @param eventType The MapLibre event to listen for.
   * @param handler Called once, with the event's own arguments.
   * @returns An unsubscribe that detaches the listener before it fires, and does nothing after.
   */
  once<T extends keyof MapEventType>(
    eventType: T,
    handler: (event: MapEventType[T]) => void,
  ): () => void {
    let detach = (): void => {};
    detach = this.on(eventType, (event: MapEventType[T]) => {
      detach();
      handler(event);
    });

    return detach;
  }

  /**
   * setMissingImageResolver installs the one callback MapLibre asks for an image the style
   * references and the sprite sheet does not hold, and clears it on `dispose()`.
   *
   * It belongs here because it has a persistent listener's LIFETIME and none of its
   * mechanics. MapLibre 6 reports `styleimagemissing` for notice only and takes the image from
   * `Map#setMissingStyleImageResolver`, a SETTER holding one resolver rather than an event
   * holding a list: there is no reference to hand back to `map.off()`, so teardown clears it
   * instead of detaching it.
   *
   * Like a persistent listener it outlives a base-map switch: the resolver is held on the
   * map, not on the style `setStyle()` replaces. And like one, exactly one owner installs it:
   * a second caller REPLACES the first rather than stacking beside it, which is the
   * difference from `on` that makes routing it through this class worth doing.
   *
   * @param resolver Called with the id of the image the style asks for; it answers by adding
   *   that image to the map.
   */
  setMissingImageResolver(resolver: (id: string) => void | Promise<void>): void {
    // `dispose()` cleared the resolver, and one installed afterwards would never be cleared.
    if (this.disposed) {
      return;
    }

    this.map.setMissingStyleImageResolver(resolver);
  }

  /**
   * afterStyleLoad runs `fn` once the style is ready, distinguishing three states.
   *
   * The third is the one that is easy to miss and expensive to get wrong:
   *
   * - Loaded, no reload in flight: run immediately.
   * - A `setStyle()` in flight: hold until the incoming style is ready. `isStyleLoaded()`
   *   still reports the OLD style as loaded here, so running now would add sources and
   *   layers to the style being replaced, which the incoming one then wipes. A swap that
   *   fails releases the hold too, rather than parking it forever (see
   *   {@link beginStyleReload}).
   * - **The document has not parsed yet**: the genuine wait, and the only one left.
   *
   * **What this asks is whether the style can ACCEPT a source or a layer, not whether the map
   * has finished drawing.** Under MapLibre 6 the two differ, and the distinction is the whole
   * correctness of this method. `map.isStyleLoaded()` is four conditions in one (the document
   * parsed, no pending source updates, every tile manager settled, and the sprite atlas
   * complete), and `addSource` requires only the first.
   *
   * The strong form fails in a way only a real browser shows. Waiting on `idle` OR a `styledata`
   * that finds `isStyleLoaded()` true both fail against a map holding a source whose tiles
   * cannot load: `idle` never arrives at all, and the `styledata` storm ENDS while the style
   * still reports unloaded, with the transition to loaded arriving afterwards announced by
   * nothing. An edge-triggered release cannot observe a level that changes between edges.
   *
   * The stake: `MountayaMap.mount` awaits this and `OverlayRenderer` chains every slot write
   * onto one promise, so ONE such wait would stall every subsequent mount and removal for the
   * life of the map. An overlay, an enrichment or a zone layer added afterwards would silently
   * never appear, with nothing raised anywhere: from
   * `addTileSources([itinerarySource, overlaySource])`, the second source's mount would enter
   * this wait and never leave it. And tiles do fail in production, most quietly when a tile
   * credential is scoped to a different origin and every request 401s.
   *
   * So the condition is tracked as a LEVEL ({@link styleDocumentReady}) rather than sampled at
   * an edge, and the level is the weak, correct one. The race below is only ever reached
   * before the first `style.load` of a map's life, and keeps `idle` and `styledata` beside it
   * so a document that parsed without the one-shot being observed still releases.
   *
   * A disposed engine drops `fn`.
   *
   * @param fn The work to run on a style that takes a source or a layer.
   */
  afterStyleLoad(fn: () => void): void {
    // Dropped, as the work `dispose()` found held is: it would add to the style of a map that is
    // gone.
    if (this.disposed) {
      return;
    }

    // `isStyleLoaded()` is sufficient for the document being parsed though far from necessary,
    // so it may raise the level and may never lower it. Reading it here rather than in a
    // listener keeps this engine free of any subscription it was not asked for.
    if (this.map.isStyleLoaded() === true) {
      this.styleDocumentReady = true;
      this.styleHasLoaded = true;
    }

    if (!this.styleReloading && this.styleDocumentReady) {
      fn();

      return;
    }

    if (this.styleReloading) {
      this.deferredToStyleLoad.push(fn);

      return;
    }

    // Registered through `on` rather than `once` because each has to be able to remove the
    // other: a one-shot listener MapLibre keeps until it fires would otherwise sit on the map
    // for every wait that the other path settled.
    let settled = false;
    const detachers: (() => void)[] = [];

    const release = (): void => {
      if (settled) {
        return;
      }

      settled = true;
      // Whatever released this wait proves the document has parsed, and the level is what
      // spares every later caller from racing for the same fact, which matters because the
      // signals that release it here are edges that may never come again.
      this.styleDocumentReady = true;
      for (const detach of detachers) {
        detach();
      }

      fn();
    };

    detachers.push(
      this.on("style.load", () => {
        this.styleHasLoaded = true;
        release();
      }),
      this.on("idle", release),
      this.on("styledata", () => {
        if (this.map.isStyleLoaded() === true) {
          this.styleHasLoaded = true;
          release();
        }
      }),
    );
  }

  /**
   * whenSettled resolves once the map has finished drawing what it has been asked to draw: any
   * style reload complete, the style itself reporting loaded, and no resize of the canvas on its
   * way.
   *
   * The last is read again in the next animation frame, the frame the reader is shown. MapLibre
   * resizes the canvas from its observer of the container, holds a resize back by a moment after an
   * earlier one, and draws at once when it resizes, between two frames. A page that resizes the
   * container at every frame (an animation, or a parent resizing the iframe the map is in) lays out
   * the next size before that drawing is shown. So a drawing settles the wait only once the next
   * frame still finds no resize on its way, and otherwise the wait goes on to the drawing after it:
   * a caller that frames the view for the canvas it reads settles on the canvas the reader is
   * shown, never on one a resize under way passed through. The read costs every wait over a shown
   * container one frame, a map that has drawn everything included.
   *
   * The frame reads the size alone: a load begun after the drawing is work asked for after the wait
   * was answered. A size the page sets later in that frame (from a `ResizeObserver` callback, or a
   * render committed there) is read by no frame before the wait settles.
   *
   * A resize is on its way while the renderer follows its container (MapLibre's `trackResize`,
   * on by default), the canvas does not hold the container's size, and the container's content
   * box, the box the renderer observes, is not the one it last resized for. A canvas left at
   * another size with no resize to come (`trackResize: false`, or padding that changed alone) is
   * the size the reader is shown, and holds no wait. A container with no extent, or a page that
   * is hidden and runs no frame, has no frame to read, and its wait settles on the drawing.
   *
   * The engine dates the renderer's resizes from the first wait on, since it attaches nothing
   * until a member asks. A first wait that finds the canvas at another size than its container
   * cannot tell a resize on its way from padding that changed alone, and takes it to be a resize:
   * padding changed alone after the renderer's first resize and before the first wait holds every
   * wait until the renderer next resizes the canvas, which any change of the container's content
   * box brings. Dating the resizes from construction would close it, at the cost of a listener on
   * every map whether or not anything ever waits on it.
   *
   * It lives here rather than beside a caller because the reload flag is the only honest
   * answer to "is the map ready", and it is this class that holds it.
   *
   * Two hazards, both of which park a naive implementation forever:
   *
   * - **Check-then-register is not atomic.** The deferred queue drains synchronously inside
   *   the `style.load` handler, and `map.loaded()` is still false at that instant. So a wait
   *   that registered for `idle` there would be listening for an event the map may have
   *   already emitted, or may never emit, if the new style has nothing left to fetch. The
   *   microtask re-read closes it: by then MapLibre has finished the frame, and `loaded()`
   *   answers for the style that actually arrived. The `data` listener is the same re-read on
   *   a slower path, for a style that settles only after a source responds.
   * - **Disposal.** A wait held behind a reload when the map is torn down would otherwise
   *   never settle in either direction. It resolves instead, as the engine is disposed or as the
   *   renderer is removed, whichever comes first: the caller asked whether the map
   *   had finished drawing, and a map that no longer exists is not going to draw anything
   *   else. Rejecting would turn every un-awaited `void map.events.whenSettled().then(…)` into
   *   an unhandled rejection at teardown, which is a worse answer to the same question.
   *
   * @returns A promise that never rejects.
   */
  whenSettled(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let settled = false;
      const detachers: (() => void)[] = [];

      // The frame asked for to read the layout in, while one is: its window and its handle.
      let frame: { handle: number; view: Window } | null = null;

      const finish = () => {
        if (settled) {
          return;
        }

        settled = true;
        if (frame !== null) {
          frame.view.cancelAnimationFrame(frame.handle);
          frame = null;
        }
        for (const detach of detachers.splice(0)) {
          detach();
        }

        this.disposeHooks.delete(finish);
        resolve();
      };

      this.disposeHooks.add(finish);
      // A renderer another owner removes never goes idle again, and its removal disposes no
      // engine but the owner's.
      detachers.push(this.on("remove", finish));

      // A drawing with no resize on its way settles the wait once the frame the page lays out
      // next still finds none. One read at a time: a drawing reported while it waits is read in
      // the same frame.
      const settleInNextFrame = () => {
        if (settled || frame !== null) {
          return;
        }

        const view = laidOutView(this.map);
        if (view === null) {
          finish();

          return;
        }

        this.followRendererSize();
        if (this.resizeOnItsWay()) {
          return;
        }

        const handle = view.requestAnimationFrame(() => {
          frame = null;
          if (!this.resizeOnItsWay()) {
            finish();
          }
        });
        frame = { handle, view };
      };

      // Resolves if the map is already there. Called once on entry and again on every
      // re-read; it registers nothing but the frame its layout is read in.
      const check = () => {
        if (settled) {
          return;
        }

        if (this.disposed) {
          finish();
        } else if (this.map.loaded()) {
          settleInNextFrame();
        }
      };

      const watch = () => {
        check();
        if (settled) {
          return;
        }

        detachers.push(this.on("idle", settleInNextFrame));
        detachers.push(this.on("data", check));
        queueMicrotask(check);
      };

      if (this.isStyleReloading()) {
        this.afterStyleLoad(watch);
      } else {
        watch();
      }
    });
  }

  /**
   * followRendererSize starts keeping the content box the renderer last resized the canvas for,
   * once per engine: read now when the canvas holds the container's size, and at every `resize`
   * the renderer fires after it has resized the canvas.
   */
  private followRendererSize(): void {
    if (this.followsRendererSize) {
      return;
    }

    this.followsRendererSize = true;
    if (holdsContainerSize(this.map)) {
      this.sizedFor = contentBoxOf(this.map.getContainer());
    }
    this.on("resize", () => {
      this.sizedFor = contentBoxOf(this.map.getContainer());
    });
  }

  /**
   * resizeOnItsWay reports whether the renderer has a resize of the canvas still to make: it
   * follows its container, the canvas does not hold the container's size, and the container's
   * content box is not the one the renderer last resized for.
   *
   * `_trackResize` is MapLibre's own record of its `trackResize` option, which it publishes no
   * accessor for (`rendererPremises.test.ts` holds the field).
   */
  private resizeOnItsWay(): boolean {
    if (!this.map._trackResize || holdsContainerSize(this.map)) {
      return false;
    }

    const { sizedFor } = this;
    if (sizedFor === null) {
      return true;
    }

    const now = contentBoxOf(this.map.getContainer());

    return now.width !== sizedFor.width || now.height !== sizedFor.height;
  }

  /**
   * isStyleReloading reports whether a `setStyle()` is in flight.
   *
   * It distinguishes a base-map switch (where work must defer to the new style) from a
   * plain source load, which also drops `isStyleLoaded()` to false but needs no style-load
   * deferral. A readiness wait reads it so it defers only across a real reload, rather than
   * parking on a `style.load` that a source load never re-fires.
   */
  isStyleReloading(): boolean {
    return this.styleReloading;
  }

  /**
   * beginStyleReload marks that a `setStyle()` is in flight so `afterStyleLoad` holds work
   * for the NEW style. Call it immediately before `map.setStyle()`.
   *
   * Two signals end the reload, and the second one is the reason this is not four lines:
   *
   * - The incoming style's `style.load`: the ordinary path.
   * - An `error` during this reload followed by the next `idle`: the failure path. A swap MapLibre
   *   cannot complete (an unreachable style document) fires no `style.load` at all, so without this
   *   the flag stays raised and every later readiness wait parks forever. The style on the map when
   *   that happens is the one that was already there, and it is loaded, so releasing the held work
   *   against it is safe: each layer re-resolves its own rank anchor on the way back in.
   *
   * Neither half of the failure pair releases on its own. `idle` fires whenever the map
   * settles, including well before a slow style arrives; `error` fires for an unrelated 404
   * on a tile while a perfectly good swap is in flight. Only an error belonging to THIS
   * reload arms the idle that follows it, and the sequence number is what keeps a late
   * signal from a reload that is already over out of the one that replaced it.
   *
   * Each error also asks the renderer for a frame. MapLibre reports `idle` from the end of a
   * frame alone, and draws none of its own after a document it could not fetch or a tile the
   * server failed on, so the idle that follows such an error would otherwise wait for whatever
   * next asks for a frame: the reader moving the map. A fake of the renderer that answers no
   * `triggerRepaint` is asked for none.
   *
   * Over a renderer that holds no loaded style (none has loaded yet, or the one that had is
   * gone, {@link noteStyleDropped}), an error of the reload ends it at once. There is no style to
   * protect, and MapLibre draws no frame over a style that never loaded, so the idle would never
   * come. A sprite or a glyph that fails for the incoming style is reported after its
   * `style.load`, which has already ended the reload.
   *
   * @param options `endsOnFailure: false` announces a reload that only its own `style.load` or
   *   {@link cancelStyleReload} ends: one held open for a style that is not on its way yet, such
   *   as a base-map switch that waits for a lost WebGL context to return, where an error and an
   *   idle say nothing of the style awaited. Defaults to `true`.
   */
  beginStyleReload(options: { readonly endsOnFailure?: boolean | undefined } = {}): void {
    if (this.disposed) {
      return;
    }

    const hadStyle = this.styleHasLoaded || this.map.isStyleLoaded() === true;

    // A reload announced while one is still open supersedes it: its listeners can only
    // answer for a sequence number that is no longer current, so they go now rather than
    // waiting for an event that would find them stale.
    this.dropReloadListeners();

    this.styleReloading = true;
    // The incoming style has not parsed yet, and the outgoing one is about to be discarded, so
    // the level drops until the swap settles either way.
    this.styleDocumentReady = false;
    const seq = ++this.reloadSeq;

    this.watchReload("style.load", () => {
      this.styleHasLoaded = true;
      this.endStyleReload(seq);
    });

    if (options.endsOnFailure === false) {
      return;
    }

    let armed = false;
    this.watchReload("error", () => {
      if (seq !== this.reloadSeq) {
        return;
      }

      if (!hadStyle) {
        this.endStyleReload(seq);

        return;
      }

      if (!armed) {
        armed = true;
        this.watchReload("idle", () => {
          this.endStyleReload(seq);
        });
      }

      // A fake of the renderer that answers no `triggerRepaint` draws no frame to ask for, and
      // reports its own `idle`.
      if (typeof this.map.triggerRepaint === "function") {
        this.map.triggerRepaint();
      }
    });
  }

  /**
   * noteStyleDropped records that the renderer holds no loaded style any more, so the next reload
   * ends on its first error ({@link beginStyleReload}) until a style loads again.
   *
   * MapLibre says nothing as a style goes without a load to follow, as one dropped with a lost
   * WebGL context and not set again as the context returns does, so the switch that sees it go
   * says so here.
   */
  noteStyleDropped(): void {
    this.styleHasLoaded = false;
  }

  /**
   * cancelStyleReload ends a reload that never started, so nothing waits on a style that is
   * not coming.
   *
   * The synchronous half of the failure path above: `map.setStyle()` can throw before it
   * fires anything at all (a style document it rejects outright), and the reload was
   * announced a statement earlier. The map is left showing the style it already had, so the
   * held work runs against that, exactly as the error-then-idle path does.
   */
  cancelStyleReload(): void {
    this.endStyleReload(this.reloadSeq);
  }

  /**
   * dispose detaches every persistent listener by calling `map.off()` with the original
   * reference, then forgets them.
   *
   * This is the only point listeners come off. A base-map switch leaves them attached, so
   * teardown is deterministic here rather than left to `map.remove()`. A `once()` listener
   * still waiting for its event is detached with the rest.
   *
   * Every call after it is inert: {@link on} and {@link once} attach nothing and hand back an
   * unsubscribe that does nothing, {@link afterStyleLoad} drops the work it is handed,
   * {@link setMissingImageResolver} installs nothing and a reload is neither announced nor
   * cancelled. {@link whenSettled} resolves at once.
   */
  dispose(): void {
    this.disposed_ = true;

    // Waits that must SETTLE. These run first, while their own detachers still resolve
    // against a populated listener map, and each removes itself from the set as it goes.
    for (const hook of [...this.disposeHooks]) {
      hook();
    }
    this.disposeHooks.clear();

    for (const key of this.persistent.keys()) {
      this.detach(key);
    }

    this.persistent.clear();
    // The missing-image resolver is a setter rather than a listener, so it is not in the map
    // above and there is no reference to hand to `map.off()`. Clearing it is the same
    // teardown the loop performs for everything that is, and it matters for the same
    // reason: the resolver closes over the renderer that bakes the sprites, so leaving it
    // installed keeps that renderer reachable from a map nobody is looking at.
    this.map.setMissingStyleImageResolver(null);
    // Work held for a style that will now never load, and the unsubscribes for listeners
    // just detached. Dropping both is the same rule the listeners follow: nothing outlives
    // the map it was queued against.
    //
    // The asymmetry with the dispose hooks above is deliberate. A deferred callback wants to
    // ADD something to the style that is arriving, and running it against a map being torn
    // down is worse than not running it. A promise-shaped wait wants an ANSWER, and never
    // giving one strands the caller, so those settle and these are dropped.
    this.deferredToStyleLoad.length = 0;
    this.reloadListeners.length = 0;
  }

  /** The number of listeners currently held. For diagnostics and for leak tests. */
  get size(): number {
    return this.persistent.size;
  }

  /**
   * Whether the map this engine belongs to has been torn down.
   *
   * Read by work that resumes after an await: {@link whenSettled} settles on dispose rather
   * than stranding its caller, so a continuation that goes on to WRITE to the map has to ask
   * whether there is still one to write to. Every member of the engine reads this, so an engine
   * that answers it otherwise (a scope over a map another owner disposes) is inert from the
   * moment it answers true.
   */
  get disposed(): boolean {
    return this.disposed_;
  }

  /**
   * endStyleReload lowers the flag for one reload and runs what was held behind it.
   *
   * Idempotent, and current-reload only. Both matter: an incidental error arms an idle that
   * may land after the reload has already ended normally, and a reload that failed can see
   * its idle arrive after a newer `setStyle` has begun, where releasing would hand the
   * queued work to the style being torn down.
   *
   * The flag drops BEFORE the queue drains, so work that re-enters `afterStyleLoad` runs
   * rather than deferring a second time.
   */
  private endStyleReload(seq: number): void {
    if (seq !== this.reloadSeq || !this.styleReloading) {
      return;
    }

    this.styleReloading = false;
    // Raised on BOTH paths this ends on. The success path has just seen `style.load`; the
    // failure path leaves the map showing the style it already had, which is parsed. Either
    // way the held work below is about to run against a style that can take it.
    this.styleDocumentReady = true;
    this.dropReloadListeners();

    // Each piece of held work runs whatever the one before it did. This drain is called from
    // inside MapLibre's own dispatch, and the queue holds the waits of every mount beside a
    // caller's own callbacks, so one that throws is surfaced apart and the rest still run.
    for (const fn of this.deferredToStyleLoad.splice(0)) {
      try {
        fn();
      } catch (fault) {
        surfaceFault(fault);
      }
    }
  }

  /** watchReload attaches a listener that lives only as long as the reload that armed it. */
  private watchReload(eventType: "error" | "idle" | "style.load", handler: () => void): void {
    this.reloadListeners.push(this.on(eventType, handler));
  }

  /** dropReloadListeners detaches everything the reload sequence attached. */
  private dropReloadListeners(): void {
    for (const unsubscribe of this.reloadListeners.splice(0)) {
      unsubscribe();
    }
  }

  /** detach calls map.off() for one tracked listener, matching the form it was attached with. */
  private detach(key: string): void {
    const listener = this.persistent.get(key);
    if (listener === undefined) {
      return;
    }

    if (listener.layerId === undefined) {
      this.map.off(listener.eventType as never, listener.handler as never);
    } else {
      this.map.off(listener.eventType as never, listener.layerId, listener.handler as never);
    }
  }
}

/**
 * mapEventEngineOf answers the event engine behind a map's `events`, for the package's own clients
 * that build a scope of their own over it (`MapEventScopeEngine`), whose listeners and
 * missing-image resolver they tear down as they are disposed, leaving the map's.
 *
 * A map publishes its engine as {@link MapEvents} alone, since a reload announced from outside
 * would hold every drawing of the map. A double that stands in for a map holds an engine of its
 * own, which is answered the same way. It is declared here, beside the engine, so a client reads
 * it without loading the map that holds the engine.
 *
 * @param map The map, or a double of it.
 * @returns The engine its `events` is.
 * @throws {MountayaElementsError} When `events` is no `MapEventEngine`.
 */
export const mapEventEngineOf = (map: { readonly events: MapEvents }): MapEventEngine => {
  const { events } = map;
  if (events instanceof MapEventEngine) {
    return events;
  }

  throw new MountayaElementsError(
    "The map's events are no MapEventEngine, so a client cannot share them. Hand the client a " +
      "MountayaMap, or a double built by createMountayaMapDouble.",
  );
};

/**
 * The renderer's failures a map tells to nobody, by the value the renderer reported each with: a
 * refusal of a credential the map has replaced since (`compose/rules/accessRefusal.ts`).
 *
 * A module-private table rather than a member of the engine, so the published engine names nothing
 * of it, declared beside the engine for the reason {@link mapEventEngineOf} is.
 */
const failuresToldToNobody = new WeakSet<object>();

/**
 * tellNobodyOf records that a map tells nobody of a failure the renderer reported, so a client
 * over the map that hears the same failure tells nobody of it either.
 *
 * The renderer hands every listener of its `error` stream the one failure, and the map's own
 * listener is attached as the map is built, ahead of any client's, so the map records a failure
 * before a client reads it.
 *
 * @param failure The value the renderer reported the failure with, `ErrorEvent.error`. A refusal
 *   carries its status as a member, so it is an object; a value that is no object is recorded by
 *   nobody, and told.
 */
export const tellNobodyOf = (failure: unknown): void => {
  if (typeof failure === "object" && failure !== null) {
    failuresToldToNobody.add(failure);
  }
};

/**
 * isToldToNobody answers whether a map tells nobody of a failure the renderer reported
 * ({@link tellNobodyOf}).
 *
 * @param failure The value the renderer reported the failure with, of any shape.
 * @returns Whether the map tells nobody of it: false for every failure the map tells, and for a
 *   value that is no object.
 */
export const isToldToNobody = (failure: unknown): boolean =>
  typeof failure === "object" && failure !== null && failuresToldToNobody.has(failure);

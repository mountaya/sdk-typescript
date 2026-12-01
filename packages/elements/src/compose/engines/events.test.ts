import type { MapLayerMouseEvent, Map as MapLibreMap } from "maplibre-gl";
import { expect, expectTypeOf, test, vi } from "vite-plus/test";

import { MapEventEngine, type MapEvents } from "./events.js";

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

// An event MapLibre does not fire is no name a listener takes.
refuted<"not-an-event" extends Parameters<MapEvents["once"]>[0] ? true : false>(false);
refuted<"not-an-event" extends Parameters<MapEventEngine["once"]>[0] ? true : false>(false);
// The map's own lifecycle is not reachable through what a map hands a consumer.
refuted<"beginStyleReload" extends keyof MapEvents ? true : false>(false);
refuted<"dispose" extends keyof MapEvents ? true : false>(false);

/**
 * The suite of {@link MapEventEngine}, which owns every listener attached to a map.
 *
 * The failures the engine exists to prevent are all silent: a listener that outlives its
 * map keeps firing, an anonymous handler can never be detached, and work deferred to the
 * wrong readiness signal either lands on a style about to be wiped or parks forever. None
 * of them throws, so each one is asserted here.
 */

/**
 * A recording stand-in for the slice of the MapLibre map the engine touches.
 *
 * It keeps a LIVE registry beside the call records, honouring `off` and clearing a
 * `once` listener as it fires, because both are load-bearing here. The reload sequence
 * attaches its listeners persistently and detaches them when the reload ends, precisely so
 * that a swap which never errors leaves nothing behind, and a stand-in that only recorded
 * calls would report that as working whether it did or not.
 */
const fakeMap = (
  options: {
    canvas?: { height: number; width: number };
    container?: { height: number; width: number };
    drawsNoFrame?: boolean;
    loaded?: boolean;
    styleLoaded?: boolean;
    tracksContainer?: boolean;
  } = {},
) => {
  const live = new Map<string, (() => void)[]>();
  // The frames the page's window has been asked for and has yet to run, by handle.
  const frames = new Map<number, () => void>();
  let lastFrame = 0;
  // The container's padding, which its client size holds and its content box does not.
  const padding = {
    paddingBottom: "0px",
    paddingLeft: "0px",
    paddingRight: "0px",
    paddingTop: "0px",
  };
  const view = {
    cancelAnimationFrame: (handle: number) => {
      frames.delete(handle);
    },
    getComputedStyle: () => padding,
    requestAnimationFrame: (callback: () => void) => {
      lastFrame += 1;
      frames.set(lastFrame, callback);

      return lastFrame;
    },
  };
  const ownerDocument = { defaultView: view, visibilityState: "visible" };
  // The box the page lays the container out in, and the canvas the renderer sized for it. A
  // container laid out at no area is one the renderer gives a canvas of its own size.
  const container = { clientHeight: 0, clientWidth: 0, ownerDocument };
  const canvas = { clientHeight: 300, clientWidth: 400 };
  const layOut = (
    box: { clientHeight: number; clientWidth: number },
    size: { height: number; width: number } | undefined,
  ) => {
    if (size !== undefined) {
      box.clientHeight = size.height;
      box.clientWidth = size.width;
    }
  };
  layOut(container, options.container);
  layOut(canvas, options.canvas ?? options.container);
  let styleLoaded = options.styleLoaded ?? true;
  // `loaded()` and `isStyleLoaded()` are different questions and move independently:
  // MapLibre answers the first only once every requested tile has painted.
  let loaded = options.loaded ?? true;

  const attach = (eventType: string, handler: () => void) => {
    live.set(eventType, [...(live.get(eventType) ?? []), handler]);
  };

  const detach = (eventType: string, handler: () => void) => {
    live.set(
      eventType,
      (live.get(eventType) ?? []).filter((entry) => entry !== handler),
    );
  };

  // MapLibre's `on`/`off` take the handler last, with an optional layer id in the middle.
  const handlerOf = (second: unknown, third: unknown) => (third ?? second) as () => void;

  const on = vi.fn((eventType: string, second: unknown, third?: unknown) => {
    attach(eventType, handlerOf(second, third));
  });

  const off = vi.fn((eventType: string, second: unknown, third?: unknown) => {
    detach(eventType, handlerOf(second, third));
  });

  const once = vi.fn((eventType: string, handler: () => void) => {
    const wrapped = () => {
      detach(eventType, wrapped);
      handler();
    };
    attach(eventType, wrapped);
  });

  // MapLibre 6 takes a missing style image from a resolver the map HOLDS rather than from a
  // listener, so the stand-in holds one too. Kept readable below because the interesting
  // assertion is what the map is left holding after `dispose()`, which a `vi.fn` recording
  // the call alone cannot answer: an engine that installed the resolver twice and cleared it
  // once looks identical in the call log and leaves the map still resolving.
  let missingImageResolver: ((id: string) => void | Promise<void>) | null = null;

  const setMissingStyleImageResolver = vi.fn(
    (resolver: ((id: string) => void | Promise<void>) | null) => {
      missingImageResolver = resolver;
    },
  );

  // MapLibre reports `idle` from the end of a frame, so the stand-in counts the frames asked for.
  const triggerRepaint = vi.fn();

  // `drawsNoFrame` builds a renderer with no `triggerRepaint`, as a double of the renderer may be:
  // it draws no frame, and reports its own `idle`.
  const map = {
    // MapLibre's own record of whether its observer of the container resizes the canvas.
    _trackResize: options.tracksContainer ?? true,
    getCanvas: () => canvas,
    getContainer: () => container,
    isStyleLoaded: () => styleLoaded,
    loaded: () => loaded,
    off,
    on,
    once,
    setMissingStyleImageResolver,
    ...(options.drawsNoFrame === true ? {} : { triggerRepaint }),
  } as unknown as MapLibreMap;

  /**
   * Fires every handler currently registered for `eventType`, in registration order, over a
   * copy: as MapLibre does, and because a handler that detaches itself while firing would
   * otherwise skip the one after it.
   */
  const fire = (eventType: string) => {
    const handlers = [...(live.get(eventType) ?? [])];

    if (handlers.length === 0) {
      throw new Error(`no listener registered for ${eventType}`);
    }

    for (const handler of handlers) {
      handler();
    }
  };

  return {
    fire,
    listening: (eventType: string) => (live.get(eventType) ?? []).length,
    map,
    missingImageResolver: () => missingImageResolver,
    off,
    on,
    once,
    setMissingStyleImageResolver,
    /** framesAsked is how many frames the page's window has yet to run. */
    framesAsked: () => frames.size,
    /** runFrame runs the frames the page's window was asked for, as the next frame does. */
    runFrame: () => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) {
        callback();
      }
    },
    /** layOutContainer lays the container out at `size`, as a page does before any observer hears. */
    layOutContainer: (size: { height: number; width: number }) => layOut(container, size),
    /**
     * padContainer gives the container `pixels` of padding on every side, growing its client size
     * by twice that along each axis and leaving its content box as it was.
     */
    padContainer: (pixels: number) => {
      const was = Number.parseFloat(padding.paddingLeft);
      for (const side of Object.keys(padding) as (keyof typeof padding)[]) {
        padding[side] = `${pixels}px`;
      }
      container.clientHeight += 2 * (pixels - was);
      container.clientWidth += 2 * (pixels - was);
    },
    /** hideDocument hides the page, as a tab in the background is. */
    hideDocument: () => {
      ownerDocument.visibilityState = "hidden";
    },
    /** resizeCanvas sizes the canvas to `size`, as the renderer does when it resizes. */
    resizeCanvas: (size: { height: number; width: number }) => layOut(canvas, size),
    setLoaded: (value: boolean) => {
      loaded = value;
    },
    setStyleLoaded: (value: boolean) => {
      styleLoaded = value;
    },
    triggerRepaint,
  };
};

test("on attaches a map-level listener and tracks it", () => {
  const { map, on } = fakeMap();
  const manager = new MapEventEngine(map);
  const handler = vi.fn();

  manager.on("move", handler);

  expect(on).toHaveBeenCalledWith("move", handler);
  expect(manager.size).toBe(1);
});

test("on attaches a layer-scoped listener with the layer id in the middle", () => {
  // MapLibre's two-arity and three-arity `on` are different registrations. Attaching
  // layer-scoped and detaching map-level leaves the listener live, which is the leak.
  const { map, on } = fakeMap();
  const manager = new MapEventEngine(map);
  const handler = vi.fn();

  manager.on("click", handler, "itinerary-line");

  expect(on).toHaveBeenCalledWith("click", "itinerary-line", handler);
});

test("two subscriptions to one event type are tracked separately", () => {
  // The keys carry a counter for this. Keyed by event type alone, a second viewport
  // readout on "move" would overwrite the first, and disposing would detach one listener
  // while the other kept firing against a destroyed map.
  const { map } = fakeMap();
  const manager = new MapEventEngine(map);

  manager.on("move", vi.fn());
  manager.on("move", vi.fn());

  expect(manager.size).toBe(2);
});

test("the unsubscribe returned by on detaches that exact listener and no other", () => {
  const { map, off } = fakeMap();
  const manager = new MapEventEngine(map);
  const first = vi.fn();
  const second = vi.fn();

  const unsubscribe = manager.on("move", first);
  manager.on("move", second);
  unsubscribe();

  expect(off).toHaveBeenCalledTimes(1);
  expect(off).toHaveBeenCalledWith("move", first);
  expect(manager.size).toBe(1);
});

test("unsubscribing twice detaches once", () => {
  const { map, off } = fakeMap();
  const manager = new MapEventEngine(map);

  const unsubscribe = manager.on("move", vi.fn());
  unsubscribe();
  unsubscribe();

  expect(off).toHaveBeenCalledTimes(1);
});

test("dispose detaches every tracked listener by its original reference", () => {
  // By reference is the whole point: `map.off` matches on identity, so an engine that
  // re-wrapped the handler would detach nothing and report success.
  const { map, off } = fakeMap();
  const manager = new MapEventEngine(map);
  const mapLevel = vi.fn();
  const layerScoped = vi.fn();

  manager.on("move", mapLevel);
  manager.on("click", layerScoped, "zones-fill");
  manager.dispose();

  expect(off).toHaveBeenCalledWith("move", mapLevel);
  expect(off).toHaveBeenCalledWith("click", "zones-fill", layerScoped);
  expect(manager.size).toBe(0);
});

test("the missing-image resolver is installed on the map and cleared on dispose", () => {
  // MapLibre 6 reports `styleimagemissing` for notice only and takes the image from a resolver,
  // and it is teardown that makes the two differ. A listener comes off by reference through the
  // loop above; a resolver is a single slot on the map, so the only way to release it is to
  // overwrite it with null. Left installed, it keeps the renderer that bakes the sprites (and
  // the map it draws on) reachable after dispose.
  const { map, missingImageResolver } = fakeMap();
  const manager = new MapEventEngine(map);
  const resolver = vi.fn();

  manager.setMissingImageResolver(resolver);

  expect(missingImageResolver()).toBe(resolver);

  manager.dispose();

  expect(missingImageResolver()).toBeNull();
});

test("once runs its handler one time, and leaves no listener on the map", () => {
  const { fire, listening, map } = fakeMap();
  const manager = new MapEventEngine(map);
  const handler = vi.fn();

  manager.once("load", handler);
  expect(manager.size).toBe(1);

  fire("load");

  expect(handler).toHaveBeenCalledTimes(1);
  expect(listening("load")).toBe(0);
  expect(manager.size).toBe(0);
});

test("once is swept by dispose when its event never fires", () => {
  // A one-shot listener MapLibre keeps until it fires would otherwise outlive the engine, the
  // leak every tracked listener is held to prevent.
  const { listening, map } = fakeMap();
  const manager = new MapEventEngine(map);
  const handler = vi.fn();

  manager.once("load", handler);
  manager.dispose();

  expect(listening("load")).toBe(0);
  expect(manager.size).toBe(0);
  expect(handler).not.toHaveBeenCalled();
});

test("the unsubscribe returned by once detaches it before it fires", () => {
  const { listening, map } = fakeMap();
  const manager = new MapEventEngine(map);
  const handler = vi.fn();

  const unsubscribe = manager.once("load", handler);
  unsubscribe();
  unsubscribe();

  expect(listening("load")).toBe(0);
  expect(manager.size).toBe(0);
});

test("once hands its handler the event's own arguments", () => {
  const { map, on } = fakeMap();
  const manager = new MapEventEngine(map);
  const handler = vi.fn();

  manager.once("load", handler);
  const attached = on.mock.calls[0]?.[1] as (payload: string) => void;
  attached("the event");

  expect(handler).toHaveBeenCalledWith("the event");
});

test("afterStyleLoad runs immediately when the style is loaded and no reload is in flight", () => {
  const { map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.afterStyleLoad(work);

  expect(work).toHaveBeenCalledTimes(1);
});

test("afterStyleLoad defers to the new style's style.load while a setStyle is in flight", () => {
  // isStyleLoaded() still reports the OLD style as loaded in this window, so running now
  // would add sources and layers to the style being replaced, which the incoming one
  // then wipes, leaving a map that is simply missing an overlay nobody removed.
  const { fire, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);

  expect(work).not.toHaveBeenCalled();

  fire("style.load");

  expect(work).toHaveBeenCalledTimes(1);
});

test("afterStyleLoad releases on idle when the style is transiently unloaded with no reload", () => {
  // A source's tiles still settling drops isStyleLoaded() to false without a restyle.
  // `style.load` fires only on a full (re)load, so deferring to it would park the work
  // forever: the overlay never appears and nothing reports why.
  const { fire, listening, map } = fakeMap({ styleLoaded: false });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.afterStyleLoad(work);

  expect(work).not.toHaveBeenCalled();

  fire("idle");

  expect(work).toHaveBeenCalledTimes(1);
  // Both halves of the wait come off the map when either fires. They are attached
  // persistently, so a wait that left its sibling behind would accumulate one dead listener
  // per mount for the life of the map.
  expect(listening("idle")).toBe(0);
  expect(listening("styledata")).toBe(0);
  expect(manager.size).toBe(0);
});

test("afterStyleLoad releases on a styledata that leaves the style loaded, without any idle", () => {
  // The map that never settles. A style holding a source whose tiles cannot load never
  // reaches idle, and tiles do fail in production (a tile credential scoped to the wrong
  // origin 401s every request, silently). Waiting on idle alone would park this work forever,
  // and since MountayaMap.mount awaits it and OverlayRenderer chains every slot write onto
  // one promise, ONE such wait would stall every later mount and removal for the life of the
  // map. `idle` is never fired here on purpose.
  const { fire, listening, map, setStyleLoaded } = fakeMap({ styleLoaded: false });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.afterStyleLoad(work);
  fire("styledata");

  // A styledata while the style still reports unloaded is not the signal: releasing here
  // would run the work against a style that cannot take it.
  expect(work).not.toHaveBeenCalled();

  setStyleLoaded(true);
  fire("styledata");

  expect(work).toHaveBeenCalledTimes(1);
  expect(listening("idle")).toBe(0);
  expect(listening("styledata")).toBe(0);
});

test("a later afterStyleLoad releases at once, even if the style never reports loaded again", () => {
  // The case a real browser shows and a reading of the code does not.
  //
  // `isStyleLoaded()` answers a stronger question than "can the style take a source": under
  // MapLibre 6 it additionally requires every tile manager settled and the sprite atlas
  // complete. A style holding a source whose tiles cannot load therefore reports unloaded
  // indefinitely, and the `styledata` storm ENDS while it still reports unloaded, with the
  // transition arriving afterwards announced by nothing and `idle` never firing at all.
  //
  // So an edge-triggered release cannot observe it. The first wait below releases normally;
  // the second must not re-enter the race, because there is no edge left to catch. Where it
  // does, `addTileSources([itinerary, overlay])` queues one serialized write per source, the
  // second enters this wait and never leaves it, and the overlay silently never appears with
  // nothing raised anywhere.
  const { fire, listening, map, setStyleLoaded } = fakeMap({ styleLoaded: false });
  const manager = new MapEventEngine(map);
  const first = vi.fn();
  const second = vi.fn();

  manager.afterStyleLoad(first);
  setStyleLoaded(true);
  fire("styledata");

  expect(first).toHaveBeenCalledTimes(1);

  // The style drops back to reporting unloaded (a second source settling, which is the
  // ordinary state of a map that is drawing), and no further signal will ever arrive.
  setStyleLoaded(false);

  manager.afterStyleLoad(second);

  expect(second).toHaveBeenCalledTimes(1);
  // And it took no listener to do it: a wait that parks here is the bug.
  expect(listening("idle")).toBe(0);
  expect(listening("styledata")).toBe(0);
});

test("a reload still defers work, even once the document has parsed", () => {
  // The level raised above must not swallow the case it was never about. A `setStyle()` in
  // flight is the one moment when the style a write would land on is about to be discarded,
  // and `isStyleLoaded()` still reports the OUTGOING style as loaded throughout, so this
  // defers on the reload flag rather than on any reading of the map.
  const { fire, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.afterStyleLoad(() => undefined);
  manager.beginStyleReload();
  manager.afterStyleLoad(work);

  expect(work).not.toHaveBeenCalled();

  fire("style.load");

  expect(work).toHaveBeenCalledTimes(1);
});

test("afterStyleLoad runs the work once when both of its signals arrive", () => {
  // The two listeners race by design, so the release has to be idempotent: a map that goes
  // idle in the same frame a source finishes loading fires both, and work run twice mounts
  // a source twice.
  const { fire, map, setStyleLoaded } = fakeMap({ styleLoaded: false });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.afterStyleLoad(work);
  setStyleLoaded(true);
  fire("idle");

  expect(work).toHaveBeenCalledTimes(1);
  // Nothing is listening any more, which is what makes the second signal a no-op rather
  // than a second run.
  expect(() => fire("styledata")).toThrow(/no listener registered/);
  expect(work).toHaveBeenCalledTimes(1);
});

test("beginStyleReload raises the in-flight flag and style.load clears it", () => {
  const { fire, map } = fakeMap();
  const manager = new MapEventEngine(map);

  expect(manager.isStyleReloading()).toBe(false);

  manager.beginStyleReload();

  expect(manager.isStyleReloading()).toBe(true);

  fire("style.load");

  expect(manager.isStyleReloading()).toBe(false);
});

test("the reload flag clears before work queued behind it runs", () => {
  // The flag drops before the queue drains, so by the time deferred work runs the engine
  // already reports a settled style. Work that re-enters afterStyleLoad would otherwise
  // defer a second time and never run.
  const { fire, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  let reloadingWhenWorkRan: boolean | undefined;

  manager.beginStyleReload();
  manager.afterStyleLoad(() => {
    reloadingWhenWorkRan = manager.isStyleReloading();
  });
  fire("style.load");

  expect(reloadingWhenWorkRan).toBe(false);
});

test("a swap that errors and then settles releases the work held behind it", () => {
  // The failure this path exists for. A style document MapLibre cannot load fires `error`
  // and never `style.load`, so an engine that only listened for the latter would hold the
  // flag up forever and park every readiness wait after it: a map that stops responding
  // to setOverlay, with nothing raised.
  const { fire, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);
  fire("error");

  // The error alone proves nothing: the swap may still be arriving.
  expect(work).not.toHaveBeenCalled();
  expect(manager.isStyleReloading()).toBe(true);

  fire("idle");

  expect(work).toHaveBeenCalledTimes(1);
  expect(manager.isStyleReloading()).toBe(false);
});

test("a reload announced not to end on a failure holds its work through an error and the idle after it", () => {
  const { fire, listening, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  // A listener of the host's own, so the renderer's error has somewhere to go.
  manager.on("error", () => {});
  manager.beginStyleReload({ endsOnFailure: false });
  manager.afterStyleLoad(work);
  fire("error");

  // No idle is watched for, so none the map reports ends the reload.
  expect(listening("idle")).toBe(0);

  expect(work).not.toHaveBeenCalled();
  expect(manager.isStyleReloading()).toBe(true);

  fire("style.load");

  expect(work).toHaveBeenCalledTimes(1);
  expect(manager.isStyleReloading()).toBe(false);
});

test("a reload on a map no style has loaded on ends on its error, since no frame and no idle follow", () => {
  const { fire, map, triggerRepaint } = fakeMap({ styleLoaded: false });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);
  fire("error");

  expect(work).toHaveBeenCalledTimes(1);
  expect(manager.isStyleReloading()).toBe(false);
  expect(triggerRepaint).not.toHaveBeenCalled();
});

test("an idle with no error behind it does not release work held for a reload", () => {
  // `idle` fires whenever the map settles, which happens well before a slow style document
  // arrives. Releasing on it alone would run the work against the style being replaced,
  // the exact failure afterStyleLoad's reload branch exists to prevent.
  const { listening, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);

  // Nothing is listening for `idle` at all until an error arms it.
  expect(listening("idle")).toBe(0);
  expect(work).not.toHaveBeenCalled();
  expect(manager.isStyleReloading()).toBe(true);
});

test("a reload that ends leaves none of its own listeners on the map", () => {
  // Why these listeners are persistent rather than one-shot. MapLibre keeps a `once` listener
  // until it fires, and the error listener is the one a swap that WORKS never fires, so a map
  // switching base maps all day would collect one per switch.
  const { fire, listening, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);

  manager.beginStyleReload();

  expect(listening("error")).toBe(1);

  fire("style.load");

  expect(listening("error")).toBe(0);
  expect(listening("style.load")).toBe(0);
  expect(manager.size).toBe(0);
});

test("an incidental error during a successful reload does not release the work twice", () => {
  // A 404 on a tile of the OLD style fires `error` mid-swap while the new style is still on
  // its way. The reload ends on its own `style.load`, and the fallback that error armed
  // leaves with it rather than running the work a second time when the map next settles.
  const { fire, listening, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);
  fire("error");

  expect(listening("idle")).toBe(1);

  fire("style.load");

  expect(work).toHaveBeenCalledTimes(1);
  expect(listening("idle")).toBe(0);
});

test("an error during a reload asks the renderer for the frame its idle is reported from", () => {
  // MapLibre reports `idle` at the end of a frame and draws none of its own after a document it
  // could not fetch or a tile the server failed on. Without a frame asked for here, the idle
  // that gives the reload up waits until the reader moves the map.
  const { fire, map, triggerRepaint } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);

  manager.beginStyleReload();

  expect(triggerRepaint).not.toHaveBeenCalled();

  fire("error");

  expect(triggerRepaint).toHaveBeenCalledTimes(1);
});

test("every error of a reload asks for a frame, and one idle listener stands for them all", () => {
  // A style shown whose every tile fails reports an error per tile. The frame asked for by an
  // early one finds tiles still in flight and reports no idle, so each later one asks again.
  const { fire, listening, map, triggerRepaint } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);
  fire("error");
  fire("error");
  fire("error");

  expect(triggerRepaint).toHaveBeenCalledTimes(3);
  expect(listening("idle")).toBe(1);

  fire("idle");

  expect(work).toHaveBeenCalledTimes(1);
  expect(listening("idle")).toBe(0);
  expect(listening("error")).toBe(0);
});

test("an error during a reload on a stand-in that draws no frame throws nothing, and the idle after it ends the reload", () => {
  const { fire, listening, map } = fakeMap({ drawsNoFrame: true, styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);

  expect(() => fire("error")).not.toThrow();
  expect(listening("idle")).toBe(1);

  fire("idle");

  expect(work).toHaveBeenCalledTimes(1);
  expect(manager.isStyleReloading()).toBe(false);
});

test("an error with no reload in flight asks the renderer for nothing", () => {
  const { fire, map, triggerRepaint } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);

  manager.beginStyleReload();
  fire("style.load");
  manager.on("error", () => {});
  fire("error");

  expect(triggerRepaint).not.toHaveBeenCalled();
});

test("a failed reload's fallback cannot land on the reload that replaced it", () => {
  // Two swaps in a row, the first one failing. Its error armed an idle that would otherwise
  // fire well after the second swap began, handing the second reload's work to the style it
  // is in the middle of tearing down.
  const { fire, listening, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  fire("error");

  expect(listening("idle")).toBe(1);

  manager.beginStyleReload();
  manager.afterStyleLoad(work);

  expect(listening("idle")).toBe(0);
  expect(work).not.toHaveBeenCalled();

  fire("style.load");

  expect(work).toHaveBeenCalledTimes(1);
});

test("a signal from a superseded reload cannot end the one that replaced it", () => {
  // MapLibre delivers an event to a SNAPSHOT of its listeners, so a handler detached partway
  // through delivery is still called with the rest of that round. Announcing a swap from a
  // `style.load` listener is exactly that shape, and the sequence number is what stops the
  // first reload's own handler from ending a second one it knows nothing about, which would
  // release work meant for the incoming style against the one being torn down.
  const { fire, map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.on("style.load", () => {
    manager.beginStyleReload();
    manager.afterStyleLoad(work);
  });
  manager.beginStyleReload();

  fire("style.load");

  expect(work).not.toHaveBeenCalled();
  expect(manager.isStyleReloading()).toBe(true);
});

test("cancelStyleReload releases a reload that never started", () => {
  // `map.setStyle()` throws synchronously on a style document it rejects outright, after
  // the reload has already been announced. The map is left showing the style it had, so the
  // held work runs against that rather than waiting on a load that is not coming.
  const { map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);
  manager.cancelStyleReload();

  expect(work).toHaveBeenCalledTimes(1);
  expect(manager.isStyleReloading()).toBe(false);

  // Nothing was in flight the second time, so there is nothing to end.
  expect(() => manager.cancelStyleReload()).not.toThrow();
});

/**
 * whenSettled: the readiness wait, and the two ways a naive one parks forever.
 *
 * Both are silent: no error, no timeout, just a promise that never resolves and a caller
 * that never reaches its next line.
 */

test("whenSettled resolves immediately when the map is already loaded", async () => {
  const { map } = fakeMap({ loaded: true });
  const manager = new MapEventEngine(map);

  await expect(manager.whenSettled()).resolves.toBeUndefined();
});

test("whenSettled waits for idle when the map is still drawing, then detaches", async () => {
  const { fire, listening, map } = fakeMap({ loaded: false });
  const manager = new MapEventEngine(map);

  const settled = manager.whenSettled();
  await Promise.resolve();

  expect(listening("idle")).toBe(1);

  fire("idle");
  await expect(settled).resolves.toBeUndefined();

  // Its own listeners come off with it. A wait that left them attached would accumulate one
  // pair per call on a map that answers them often.
  expect(listening("idle")).toBe(0);
  expect(listening("data")).toBe(0);
});

test("whenSettled re-reads loaded() after the style-load drain, rather than trusting idle", async () => {
  // The check-then-register race, and the reason this is not four lines. The deferred queue
  // drains SYNCHRONOUSLY inside the style.load handler, where map.loaded() is still false,
  // so the wait registers for an idle that a style with nothing left to fetch never emits.
  // Nothing here fires idle at all: the microtask re-read is the only thing that can resolve
  // it, and reverting that line leaves this test hanging until the suite times out.
  const { fire, map, setLoaded } = fakeMap({ loaded: false, styleLoaded: false });
  const manager = new MapEventEngine(map);

  manager.beginStyleReload();
  const settled = manager.whenSettled();

  fire("style.load");
  setLoaded(true);

  await expect(settled).resolves.toBeUndefined();
});

test("whenSettled re-reads loaded() on data, for a style that settles after a source responds", async () => {
  // The slower half of the same re-read. A style still waiting on a source flips loaded()
  // true off the back of a `data` event, and MapLibre emits idle only once, possibly
  // before the wait existed.
  const { fire, map, setLoaded } = fakeMap({ loaded: false });
  const manager = new MapEventEngine(map);

  const settled = manager.whenSettled();
  await Promise.resolve();

  setLoaded(true);
  fire("data");

  await expect(settled).resolves.toBeUndefined();
});

test("whenSettled holds an idle while the canvas has yet to follow its container, and settles once the frame after the renderer's resize reads it held", async () => {
  // MapLibre resizes the canvas from its own observer of the container, which holds a resize
  // back by a moment after an earlier one. A frame drawn meanwhile is drawn on a canvas the page
  // no longer lays out, so the map has not finished drawing: a caller that framed the view for
  // the canvas it read would settle on a view for a canvas that is gone.
  const grown = { height: 480, width: 800 };
  const { fire, framesAsked, layOutContainer, map, resizeCanvas, runFrame, setLoaded } = fakeMap({
    container: { height: 300, width: 480 },
    loaded: false,
  });
  const manager = new MapEventEngine(map);
  let settled = false;
  void manager.whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();

  layOutContainer(grown);
  setLoaded(true);
  fire("idle");
  expect(framesAsked()).toBe(0);

  resizeCanvas(grown);
  fire("idle");
  await Promise.resolve();
  // The drawing holds the container's size, and the frame the page lays out next says whether
  // it is the one the reader is shown.
  expect(settled).toBe(false);

  runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled settles nothing on a drawing whose next frame lays the container out at another size", async () => {
  // MapLibre draws at once when it resizes, between two animation frames. A container resized at
  // every frame lays out its next size before that drawing is shown, so the drawing is no view the
  // reader sees, and the wait goes on to the drawing after the renderer's next resize.
  const { fire, layOutContainer, map, resizeCanvas, runFrame, setLoaded } = fakeMap({
    container: { height: 300, width: 480 },
    loaded: false,
  });
  const manager = new MapEventEngine(map);
  let settled = false;
  void manager.whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();

  setLoaded(true);
  fire("idle");
  layOutContainer({ height: 350, width: 560 });
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(false);

  resizeCanvas({ height: 350, width: 560 });
  fire("idle");
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled reads one frame at a time, and a settled wait leaves no frame asked for", async () => {
  const { fire, framesAsked, map, runFrame, setLoaded } = fakeMap({
    container: { height: 300, width: 480 },
    loaded: false,
  });
  const manager = new MapEventEngine(map);
  const settled = manager.whenSettled();
  await Promise.resolve();

  setLoaded(true);
  fire("idle");
  fire("idle");
  expect(framesAsked()).toBe(1);

  runFrame();
  await expect(settled).resolves.toBeUndefined();

  // A wait the map's removal settles while its frame is asked for cancels the frame.
  const removed = manager.whenSettled();
  await Promise.resolve();
  fire("idle");
  expect(framesAsked()).toBe(1);
  fire("remove");
  await expect(removed).resolves.toBeUndefined();
  expect(framesAsked()).toBe(0);
});

test("whenSettled waits over a loaded map whose canvas has yet to follow its container, and a re-read settles it once the canvas has", async () => {
  // The re-reads of loaded() hold the same rule as the idle: a loaded map on a canvas the page
  // no longer lays out has a resize and a drawing still to come.
  const { fire, map, resizeCanvas, runFrame } = fakeMap({
    canvas: { height: 300, width: 480 },
    container: { height: 480, width: 800 },
    loaded: true,
  });
  const manager = new MapEventEngine(map);
  let settled = false;
  void manager.whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(false);

  resizeCanvas({ height: 480, width: 800 });
  fire("data");
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled waits for no resize along an axis the container has no extent on, nor for a frame with no extent at all", async () => {
  // The renderer gives a container with no extent a canvas of its own size along that axis,
  // which no resize changes, and a container with none at all has no layout a frame could
  // change: a map mounted in a frame nobody shows yet settles on its drawing.
  const hidden = fakeMap({
    canvas: { height: 300, width: 400 },
    container: { height: 0, width: 0 },
  });
  await expect(new MapEventEngine(hidden.map).whenSettled()).resolves.toBeUndefined();

  const flat = fakeMap({
    canvas: { height: 300, width: 800 },
    container: { height: 0, width: 800 },
  });
  let settled = false;
  void new MapEventEngine(flat.map).whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();
  flat.runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled settles on the drawing over a renderer that does not follow its container", async () => {
  // With MapLibre's `trackResize` off, the canvas changes size only when the host resizes the
  // map, so a container laid out at another size has no resize on its way to wait for.
  const { fire, layOutContainer, map, runFrame, setLoaded } = fakeMap({
    container: { height: 300, width: 480 },
    loaded: false,
    tracksContainer: false,
  });
  let settled = false;
  void new MapEventEngine(map).whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();

  layOutContainer({ height: 480, width: 800 });
  setLoaded(true);
  fire("idle");
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled settles on the drawing once the container's content box holds the size the renderer last sized the canvas for", async () => {
  // MapLibre's observer watches the container's content box and sizes the canvas from its
  // client size, which holds the padding too. Padding that changes alone moves the client size
  // and no resize follows, so the canvas is no measure of a resize on its way: the content box
  // the renderer last resized for is.
  const grown = { height: 480, width: 800 };
  const { fire, layOutContainer, map, padContainer, resizeCanvas, runFrame, setLoaded } = fakeMap({
    container: { height: 300, width: 480 },
    loaded: false,
  });
  const manager = new MapEventEngine(map);
  let settled = false;
  void manager.whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();

  layOutContainer(grown);
  setLoaded(true);
  fire("idle");
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(false);

  resizeCanvas(grown);
  fire("resize");
  padContainer(8);
  fire("idle");
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled settles on the drawing it read, though a load begins before the next frame", async () => {
  // The wait answers for what the map had been asked to draw when it went idle. A load begun
  // after that drawing (a tile the next view asks for, a lock that moves the camera) is work
  // asked for after the wait was answered, and holding the wait for it would answer a caller
  // that framed the view on a later drawing than its own.
  const { fire, map, runFrame, setLoaded } = fakeMap({
    container: { height: 300, width: 480 },
    loaded: false,
  });
  let settled = false;
  void new MapEventEngine(map).whenSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();

  setLoaded(true);
  fire("idle");
  setLoaded(false);
  runFrame();
  await Promise.resolve();
  expect(settled).toBe(true);
});

test("whenSettled settles a loaded map at once in a page nobody is shown", async () => {
  // A page in the background runs no animation frame, and shows the reader no frame to read.
  const { framesAsked, hideDocument, map } = fakeMap({ container: { height: 300, width: 480 } });
  hideDocument();
  let settled = false;
  void new MapEventEngine(map).whenSettled().then(() => {
    settled = true;
  });

  await Promise.resolve();
  expect(settled).toBe(true);
  expect(framesAsked()).toBe(0);
});

test("whenSettled settles a wait held behind a reload when the map is disposed", async () => {
  // A wait deferred to a style.load that will now never come. The deferred queue is
  // DROPPED on dispose (correct for callbacks that would otherwise write to a dying map),
  // so without a dispose hook this promise would neither resolve nor reject, and the caller
  // would sit there for the life of the page.
  const { map } = fakeMap({ loaded: false, styleLoaded: false });
  const manager = new MapEventEngine(map);

  manager.beginStyleReload();
  const settled = manager.whenSettled();

  manager.dispose();

  await expect(settled).resolves.toBeUndefined();
});

test("whenSettled settles an idle-armed wait when the map is disposed", async () => {
  const { map } = fakeMap({ loaded: false });
  const manager = new MapEventEngine(map);

  const settled = manager.whenSettled();
  await Promise.resolve();

  manager.dispose();

  await expect(settled).resolves.toBeUndefined();
});

test("whenSettled resolves at once after dispose, rather than waiting on a map that is gone", async () => {
  const { map } = fakeMap({ loaded: false });
  const manager = new MapEventEngine(map);

  manager.dispose();

  await expect(manager.whenSettled()).resolves.toBeUndefined();
});

test("whenSettled settles a wait as the renderer is removed, since a removed map draws nothing", async () => {
  // An engine that listens on a renderer another owner removes (a client's scope over a map the
  // host destroys) is never disposed by that removal, and the renderer never goes idle again.
  const { fire, map } = fakeMap({ loaded: false });
  const manager = new MapEventEngine(map);

  const settled = manager.whenSettled();
  await Promise.resolve();
  fire("remove");

  await expect(settled).resolves.toBeUndefined();
  expect(manager.size).toBe(0);
});

test("an engine whose disposed an override answers attaches nothing and settles at once", async () => {
  /** An engine that reads as disposed once the map it listens for is, as a client's scope does. */
  class ScopeOverAMap extends MapEventEngine {
    mapGone = false;

    override get disposed(): boolean {
      return super.disposed || this.mapGone;
    }
  }
  const { map, on, setMissingStyleImageResolver } = fakeMap({ loaded: false, styleLoaded: false });
  const scope = new ScopeOverAMap(map);
  scope.mapGone = true;
  on.mockClear();
  const work = vi.fn();

  scope.on("click", work);
  scope.once("load", work);
  scope.afterStyleLoad(work);
  scope.setMissingImageResolver(work);
  scope.beginStyleReload();

  await expect(scope.whenSettled()).resolves.toBeUndefined();
  expect(on).not.toHaveBeenCalled();
  expect(setMissingStyleImageResolver).not.toHaveBeenCalled();
  expect(scope.size).toBe(0);
  expect(scope.isStyleReloading()).toBe(false);
  expect(work).not.toHaveBeenCalled();
});

test("a reload announced once the renderer holds no style ends on its first error, though a style loaded before", () => {
  // MapLibre draws no frame over a renderer that holds no style, so the idle a reload over a
  // loaded style waits for after an error never comes.
  const { fire, map, setStyleLoaded } = fakeMap({ styleLoaded: false });
  const manager = new MapEventEngine(map);
  manager.beginStyleReload();
  setStyleLoaded(true);
  fire("style.load");
  setStyleLoaded(false);

  manager.noteStyleDropped();
  manager.beginStyleReload();
  const work = vi.fn();
  manager.afterStyleLoad(work);
  fire("error");

  expect(manager.isStyleReloading()).toBe(false);
  expect(work).toHaveBeenCalledTimes(1);
});

test("dispose still drops plain afterStyleLoad callbacks un-invoked", async () => {
  // The asymmetry, asserted rather than assumed. A deferred callback wants to ADD something
  // to the style that is arriving; running it against a map being torn down is worse than
  // not running it. A promise-shaped wait wants an ANSWER, and the test above says it gets
  // one. Both behaviours have to hold at the same dispose.
  const { map } = fakeMap({ loaded: false, styleLoaded: false });
  const manager = new MapEventEngine(map);
  const work = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(work);
  const settled = manager.whenSettled();

  manager.dispose();

  await expect(settled).resolves.toBeUndefined();
  expect(work).not.toHaveBeenCalled();
});

test("whenSettled resolves once, even when idle and data both fire", async () => {
  const { fire, map, setLoaded } = fakeMap({ loaded: false });
  const manager = new MapEventEngine(map);

  let resolutions = 0;
  const settled = manager.whenSettled().then(() => {
    resolutions += 1;
  });
  await Promise.resolve();

  setLoaded(true);
  fire("idle");
  await settled;

  // Both listeners came off with the first resolution, so there is nothing left to fire.
  expect(() => fire("data")).toThrow();
  expect(resolutions).toBe(1);
});

test("a disposed engine attaches nothing, holds nothing and runs nothing", () => {
  const { listening, map, on, once, setMissingStyleImageResolver } = fakeMap({
    styleLoaded: false,
  });
  const manager = new MapEventEngine(map);
  manager.dispose();
  on.mockClear();
  once.mockClear();
  setMissingStyleImageResolver.mockClear();
  const work = vi.fn();

  const unsubscribe = manager.on("move", work);
  const unsubscribeOnce = manager.once("load", work);
  manager.afterStyleLoad(work);
  manager.setMissingImageResolver(work);
  manager.beginStyleReload();
  manager.cancelStyleReload();

  expect(on).not.toHaveBeenCalled();
  expect(once).not.toHaveBeenCalled();
  expect(setMissingStyleImageResolver).not.toHaveBeenCalled();
  expect(manager.size).toBe(0);
  expect(manager.isStyleReloading()).toBe(false);
  expect(listening("move")).toBe(0);
  expect(work).not.toHaveBeenCalled();
  expect(() => {
    unsubscribe();
    unsubscribeOnce();
  }).not.toThrow();
});

test("a disposed engine drops work handed to it over a style that reports loaded", () => {
  // The map is gone, and work that adds to its style would write to a removed renderer.
  const { map } = fakeMap({ styleLoaded: true });
  const manager = new MapEventEngine(map);
  manager.dispose();
  const work = vi.fn();

  manager.afterStyleLoad(work);

  expect(work).not.toHaveBeenCalled();
});

test("held work that throws does not stop the work queued after it, and its fault is surfaced", () => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  const { fire, map } = fakeMap();
  const manager = new MapEventEngine(map);
  const fault = new Error("the first callback broke");
  const after = vi.fn();

  manager.beginStyleReload();
  manager.afterStyleLoad(() => {
    throw fault;
  });
  manager.afterStyleLoad(after);

  // The drain runs inside MapLibre's own dispatch, which a throw must not reach.
  expect(() => fire("style.load")).not.toThrow();
  expect(after).toHaveBeenCalledTimes(1);
  expect(manager.isStyleReloading()).toBe(false);

  // The fault is the caller's own, and reaches the program as an uncaught error of its own.
  expect(surfaced).toHaveLength(1);
  expect(surfaced[0]).toThrow(fault);
  vi.unstubAllGlobals();
});

test("a listener is typed by the payload MapLibre fires its event with", () => {
  const { map } = fakeMap();
  const manager = new MapEventEngine(map);

  manager.on("click", (event) => {
    expectTypeOf(event.lngLat.lng).toBeNumber();
  });
  manager.on(
    "mouseenter",
    (event) => {
      expectTypeOf(event.features).toEqualTypeOf<MapLayerMouseEvent["features"]>();
    },
    "itinerary-line",
  );
  manager.once("style.load", () => {});

  expect(manager.size).toBe(3);
});

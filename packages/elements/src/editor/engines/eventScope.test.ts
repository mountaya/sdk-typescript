import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, test, vi } from "vite-plus/test";

import { MapEventEngine } from "../../compose/engines/events.js";
import { MapEventScopeEngine } from "./eventScope.js";

/** A stand-in for the slice of a MapLibre map an event engine touches, with a live registry. */
const fakeMap = () => {
  const live = new Map<string, Set<() => void>>();
  let resolver: ((id: string) => void) | null = null;
  // MapLibre's `on` and `off` take the handler last, with an optional layer id in the middle.
  const handlerOf = (second: unknown, third: unknown) => (third ?? second) as () => void;
  const map = {
    isStyleLoaded: () => true,
    loaded: () => true,
    off: (eventType: string, second: unknown, third?: unknown) => {
      live.get(eventType)?.delete(handlerOf(second, third));
    },
    on: (eventType: string, second: unknown, third?: unknown) => {
      const handlers = live.get(eventType) ?? new Set();
      handlers.add(handlerOf(second, third));
      live.set(eventType, handlers);
    },
    setMissingStyleImageResolver: (next: ((id: string) => void) | null) => {
      resolver = next;
    },
  };

  return {
    fire: (eventType: string) => {
      for (const handler of [...(live.get(eventType) ?? [])]) {
        handler();
      }
    },
    map: map as unknown as MapLibreMap,
    resolver: () => resolver,
  };
};

describe("MapEventScopeEngine", () => {
  test("its dispose detaches its own listeners and leaves the map's", () => {
    const fake = fakeMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);
    const heard: string[] = [];
    mapEvents.on("click", () => heard.push("map"));
    scope.on("click", () => heard.push("scope"));

    scope.dispose();
    fake.fire("click");

    expect(heard).toEqual(["map"]);
    expect(scope.disposed).toBe(true);
    expect(mapEvents.disposed).toBe(false);
  });

  test("its dispose clears the missing-image resolver installed through it", () => {
    const fake = fakeMap();
    const scope = new MapEventScopeEngine(fake.map, new MapEventEngine(fake.map));
    scope.setMissingImageResolver(() => {});

    scope.dispose();

    expect(fake.resolver()).toBeNull();
  });

  test("reads as disposed once the map's engine is", () => {
    const fake = fakeMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);

    mapEvents.dispose();

    expect(scope.disposed).toBe(true);
  });

  test("holds work for the style a switch the map announced brings in", () => {
    const fake = fakeMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);
    const work = vi.fn();

    mapEvents.beginStyleReload();

    expect(scope.isStyleReloading()).toBe(true);
    scope.afterStyleLoad(work);
    expect(work).not.toHaveBeenCalled();

    fake.fire("style.load");

    expect(work).toHaveBeenCalledOnce();
  });

  test("drops work held for a style once it is disposed", () => {
    const fake = fakeMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);
    const work = vi.fn();
    mapEvents.beginStyleReload();
    scope.afterStyleLoad(work);

    scope.dispose();
    fake.fire("style.load");

    expect(work).not.toHaveBeenCalled();
  });

  test("settles a wait for the map to settle as it is disposed", async () => {
    const fake = fakeMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);
    mapEvents.beginStyleReload();
    const settled = scope.whenSettled();

    scope.dispose();

    await expect(settled).resolves.toBeUndefined();
  });

  /** A renderer still drawing: it reports no loaded state, so a wait on it parks. */
  const drawingMap = () => {
    const fake = fakeMap();
    Object.assign(fake.map, { loaded: () => false });

    return fake;
  };

  test("answers a wait asked once the map's engine is disposed at once", async () => {
    const fake = drawingMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);

    mapEvents.dispose();

    await expect(scope.whenSettled()).resolves.toBeUndefined();
  });

  test("settles a wait already pending as the map is destroyed", async () => {
    const fake = drawingMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);
    const settled = scope.whenSettled();
    let answered = false;
    void settled.then(() => {
      answered = true;
    });
    // The wait has read the renderer and parked on it.
    await Promise.resolve();
    await Promise.resolve();
    expect(answered).toBe(false);

    // A map's destroy disposes its own engine and then removes the renderer, whose last event
    // reaches the scope's own listener.
    mapEvents.dispose();
    fake.fire("remove");
    await Promise.resolve();

    expect(answered).toBe(true);
  });

  test("attaches nothing once the map's engine is disposed", () => {
    const fake = drawingMap();
    const mapEvents = new MapEventEngine(fake.map);
    const scope = new MapEventScopeEngine(fake.map, mapEvents);
    const heard = vi.fn();

    mapEvents.dispose();
    scope.on("click", heard);
    scope.once("click", heard);
    fake.fire("click");

    expect(heard).not.toHaveBeenCalled();
  });
});

// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type {
  CategoryOverlays,
  Layers,
  MountayaMap,
  Overlay,
  TileSource,
} from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapClient, MapViewport, MapViewportChange } from "@mountaya/elements/editor";
import {
  createStaticViewer,
  createUiStore,
  overlayInstant,
  type StudioViewer,
  type UiStoreApi,
} from "@mountaya/studio";
import { type Clock, manualClock, systemClock } from "@mountaya/studio/seams";

import { StudioProvider } from "../../headless/providers/studio.js";

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock. The sun goes back to due east the same way.
afterEach(() => {
  vi.useRealTimers();
  sun.azimuth = 90;
  sun.instants.length = 0;
});

// The hook reads the manifest off the map and the overlay timestamp, the active category
// overlay, and the active enrichment slugs from the UI store. A hoisted holder backs the
// map's manifest; the rest comes from a real store the wrapper provides.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));

// solarPosition is where the hook gets the sun from. The stub answers the azimuth a test sets
// (90 degrees clockwise from north unless it says otherwise), so an assertion depends on neither
// the host's timezone nor the runtime clock. The astronomy is held in the helper's own tests.
// It records the instant it was asked for as well, in epoch milliseconds.
const sun = vi.hoisted(() => ({ azimuth: 90, instants: [] as number[] }));

vi.mock("@mountaya/studio/time", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/studio/time")>()),
  solarPosition: (instant: Date) => {
    sun.instants.push(instant.getTime());

    return { altitude: 0, azimuth: sun.azimuth };
  },
}));

// The rule that answers the moment shown, wrapped where the hook imports it: it still decides,
// and a case reads what it was asked or states its answer.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const studio = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...studio, overlayInstant: vi.fn(studio.overlayInstant) };
});

const { useStudioTimestamp } = await import("./useStudioTimestamp.js");

/**
 * recorder captures the per-source tile rewrites, every illumination angle, and
 * every zone time reference the hook applies, so a test can assert the timestamp
 * threads through the server-timestamped tiles, the hillshade lighting tracks the
 * selected time, and the zone time reference follows the same slider.
 */
interface Recorder {
  illumination: number[];
  sourceTiles: { sourceId: string; tiles: string[] }[];
  viewportSubscribers: ((viewport: MapViewportChange) => void)[];
  zoneTimeReferences: number[];
}

/**
 * fakeClient is a MapClient whose setSourceTiles + setHillshadeIllumination +
 * setZoneTimeReference record their arguments, and whose getViewport returns a
 * fixed center so the azimuth computation is anchored to a known coordinate.
 * onViewportChange holds subscribers so a test can fire a synthetic move and assert
 * the lighting + zone reference re-apply.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    getViewport: (): MapViewport => ({ center: [6.88, 45.85], zoom: 12 }),
    onViewportChange: (cb: (viewport: MapViewportChange) => void) => {
      recorder.viewportSubscribers.push(cb);

      return () => {
        const index = recorder.viewportSubscribers.indexOf(cb);
        if (index !== -1) {
          recorder.viewportSubscribers.splice(index, 1);
        }
      };
    },
    setHillshadeIllumination: (direction: number) => {
      recorder.illumination.push(direction);
    },
    setSourceTiles: (sourceId: string, tiles: string[]) => {
      recorder.sourceTiles.push({ sourceId, tiles });
    },
    setZoneTimeReference: (epochSeconds: number) => {
      recorder.zoneTimeReferences.push(epochSeconds);
    },
  }) as unknown as MapClient;

/**
 * timestampedOverlay builds an overlay whose tile source is server-timestamped:
 * its capabilities mark server.timestamp true, so the hook rewrites its tiles
 * with the chosen instant. The tiles are a single `{z}/{x}/{y}` URL the test
 * reads back to confirm the timestamp lands on it.
 */
const timestampedOverlay = (slug: string, sourceId: string, tileUrl: string): Overlay =>
  ({
    capabilities: { client: {}, server: { timestamp: true } },
    slug,
    sources: [
      {
        id: sourceId,
        layers: [],
        tiles: [tileUrl],
        type: "raster",
        zoom_max: 14,
        zoom_min: 0,
      } as unknown as TileSource,
    ],
  }) as unknown as Overlay;

/**
 * staticOverlay builds an overlay whose tiles are NOT timestamped, so the hook
 * skips it entirely: a test proves an overlay flagged static is never rewritten.
 */
const staticOverlay = (slug: string, sourceId: string, tileUrl: string): Overlay =>
  ({
    capabilities: { client: {}, server: { timestamp: false } },
    slug,
    sources: [
      {
        id: sourceId,
        layers: [],
        tiles: [tileUrl],
        type: "raster",
        zoom_max: 14,
        zoom_min: 0,
      } as unknown as TileSource,
    ],
  }) as unknown as Overlay;

const layersWith = (
  zones: Overlay | undefined,
  activeOverlay: Overlay | undefined,
  enrichments: Overlay[],
): Layers => {
  const categories: CategoryOverlays[] = [];
  if (activeOverlay) {
    categories.push({
      children: [activeOverlay],
      slug: `${activeOverlay.slug}-category`,
    } as unknown as CategoryOverlays);
  }

  for (const enrichment of enrichments) {
    categories.push({
      children: [enrichment],
      slug: `${enrichment.slug}-category`,
    } as unknown as CategoryOverlays);
  }

  return {
    itineraries: { sources: [] },
    overlays: categories,
    terrains: [],
    zones,
  } as unknown as Layers;
};

const newRecorder = (): Recorder => ({
  illumination: [],
  sourceTiles: [],
  viewportSubscribers: [],
  zoneTimeReferences: [],
});

/**
 * A façade stand-in answering the catalogue, through both of the reads the hook uses.
 *
 * `getLayers` is the map's "what I hold right now" reader (it never fetches), so a seeded
 * fixture is visible in the very first render, with no await and no act, exactly as a warm
 * second mount is in a studio. `loadLayers()` is the cold path beside it, and it is modelled
 * rather than stubbed to a resolved value: an unseeded fixture returns a promise that never
 * settles, which is what "the manifest has not arrived" looks like. A double that resolved
 * undefined would instead be a manifest that arrived empty, and those are two different
 * states with two different renders.
 */
const mapWithLayers = () =>
  ({
    getLayers: () => layersData.value,
    loadLayers: () =>
      layersData.value === undefined ? new Promise(() => {}) : Promise.resolve(layersData.value),
    on: () => () => {},
  }) as unknown as MountayaMap;

/** A viewer that holds `map-overlays`, an organization member's. */
const memberViewer = createStaticViewer({
  hasEntitlement: (entitlement) => entitlement === "map-overlays",
});

/** A viewer outside every organization, who holds no entitlement. */
const outsiderViewer = createStaticViewer();

/**
 * wrap renders the hook over `store` for an organization member, and over `clock` in place of the
 * system's when given. `viewer` replaces the member, and null states none.
 */
const wrap = (store: UiStoreApi, clock?: Clock, viewer: StudioViewer | null = memberViewer) => {
  const context = viewer === null ? undefined : { capabilities: new Set<string>(), viewer };

  return ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={mapWithLayers()}>
      <StudioProvider behavior={clock ? { seams: { clock } } : undefined} data={{ context, store }}>
        {children}
      </StudioProvider>
    </MountayaElementsProvider>
  );
};

/** A clock whose timers are counted. */
interface CountingClock extends Clock {
  /** How many timers the clock has armed since it was built. */
  readonly armed: () => number;
  /** How many of them have neither fired nor been cancelled. */
  readonly pending: () => number;
}

/**
 * countingClock is `clock` with its timers counted, so a test can hold that a tick is installed,
 * or that none is, where the values written read the same either way.
 */
const countingClock = (clock: Clock): CountingClock => {
  let armed = 0;
  const live = new Set<number>();

  return {
    after: (delayMs, run) => {
      const id = armed;
      armed += 1;
      live.add(id);
      const cancel = clock.after(delayMs, () => {
        live.delete(id);
        run();
      });

      return () => {
        live.delete(id);
        cancel();
      };
    },
    armed: () => armed,
    now: () => clock.now(),
    pending: () => live.size,
  };
};

/** The camera frames one burst makes: two a second for one clock minute. */
const VIEWPORT_CHANGES = 120;

/** The spacing of those frames, in milliseconds. */
const VIEWPORT_CHANGE_INTERVAL_MS = 500;

/**
 * MINUTE_TURN_BUDGET is how many times a burst of camera frames spanning one clock minute may
 * write the zone time reference: the minute turns once inside the burst, and the reference
 * with it.
 */
const MINUTE_TURN_BUDGET = 1;

test("the chosen timestamp rewrites server-timestamped tiles in place", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, []);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  expect(recorder.sourceTiles).toHaveLength(1);
  expect(recorder.sourceTiles[0]?.sourceId).toBe("temperature-src");
  // The timestamp lands as a query param on the tile URL and the {z}/{x}/{y}
  // placeholders survive the URL roundtrip so MapLibre still substitutes them.
  expect(recorder.sourceTiles[0]?.tiles[0]).toContain("timestamp=2026-01-01T12");
  expect(recorder.sourceTiles[0]?.tiles[0]).toContain("{z}/{x}/{y}");
});

test("a viewer outside an organization, or none stated, rewrites no overlay's tiles", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, []);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const outsider = newRecorder();
  const unknown = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(outsider)), {
    wrapper: wrap(store, undefined, outsiderViewer),
  });
  renderHook(() => useStudioTimestamp(fakeClient(unknown)), {
    wrapper: wrap(store, undefined, null),
  });

  expect(outsider.sourceTiles).toEqual([]);
  expect(unknown.sourceTiles).toEqual([]);
});

test("a static (non-timestamped) overlay is left untouched", () => {
  const overlay = staticOverlay("relief", "relief-src", "https://r/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, []);
  const store = createUiStore();
  store.getState().setActiveOverlay("relief");
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  // The overlay's capabilities mark it as static so the hook skips it: no
  // rewrites land on this source.
  expect(recorder.sourceTiles).toEqual([]);
});

test("the zones overlay is never server-timestamped on a slider change", () => {
  const zones = timestampedOverlay("zones", "zones-src", "https://d/{z}/{x}/{y}");
  layersData.value = layersWith(zones, undefined, []);
  const store = createUiStore();
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  // The studio renders ALL zones and styles them by time client-side
  // (setZoneTimeReference), so the zone source is never given a timestamp param
  // even though its endpoint supports one: server-filtering would hide the
  // outdated/forecast zones the stripe + clock treatment exists to mark.
  expect(recorder.sourceTiles).toEqual([]);
});

test("hillshade active applies the sun azimuth as the illumination direction", () => {
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, undefined, [hillshade]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  // The stubbed solar position is 90° (due east); the hook passes it straight through as the
  // map-anchored illumination direction, so it stays 90.
  expect(recorder.illumination).toEqual([90]);
});

test("a viewport move lights the relief again once the sun's azimuth is another whole degree", () => {
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, undefined, [hillshade]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });
  expect(recorder.illumination).toEqual([90]);

  // A pan for which the sun reads the same whole degree writes nothing.
  act(() => {
    sun.azimuth = 90.4;
    recorder.viewportSubscribers[0]?.({ bearing: 0, center: [7.0, 45.9], zoom: 12 });
  });
  expect(recorder.illumination).toEqual([90]);

  // One that carries the map far enough for the next whole degree lights it from there.
  act(() => {
    sun.azimuth = 91.2;
    recorder.viewportSubscribers[0]?.({ bearing: 0, center: [9.0, 45.9], zoom: 12 });
  });
  expect(recorder.illumination).toEqual([90, 91]);
});

test("the illumination is a whole degree inside the layer's range, a full turn wrapping to north", () => {
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, undefined, [hillshade]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  // A hair west of north rounds up to 360, which a hillshade layer refuses: its range ends at 359.
  sun.azimuth = 359.7;

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  expect(recorder.illumination).toEqual([0]);
});

test("a new instant lights the relief again even when the sun reads the same whole degree", () => {
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, undefined, [hillshade]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  act(() => {
    store.getState().setOverlayTimestamp("2026-01-01T13:00:00.000Z");
  });

  // The comparison is with what this instant wrote, never with a previous instant's light.
  expect(recorder.illumination).toEqual([90, 90]);
});

test("hillshade off computes no illumination, and the only viewport subscriber is the zone now-driver", () => {
  layersData.value = layersWith(undefined, undefined, []);
  const store = createUiStore();
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  // Hillshade off: no light is computed and no listener is registered for it. The one
  // subscriber present is the zone time reference's (the timestamp is null), which asks the
  // clock again on a map move.
  expect(recorder.illumination).toEqual([]);
  expect(recorder.viewportSubscribers).toHaveLength(1);
});

test("unmount detaches the hillshade AND zone viewport listeners so both computes stop", () => {
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, undefined, [hillshade]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();

  const { unmount } = renderHook(() => useStudioTimestamp(fakeClient(recorder)), {
    wrapper: wrap(store),
  });

  // Two subscribers with hillshade on and the timestamp null: the hillshade lighting
  // re-light and the zone now-driver re-assert. Unmount must detach both.
  expect(recorder.viewportSubscribers).toHaveLength(2);
  unmount();
  expect(recorder.viewportSubscribers).toHaveLength(0);
});

test("no client means no rewrites, no illumination compute, and no zone reference", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, []);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(null), { wrapper: wrap(store) });

  expect(recorder.sourceTiles).toEqual([]);
  expect(recorder.illumination).toEqual([]);
  expect(recorder.zoneTimeReferences).toEqual([]);
});

test("a pinned slider instant sets a FIXED zone time reference to that instant in epoch seconds", () => {
  layersData.value = layersWith(undefined, undefined, []);
  const store = createUiStore();
  // 2026-01-01T12:00:00Z. The zone reference must be exactly that instant in epoch
  // SECONDS, so a zone whose window ends before it reads outdated and one starting
  // after it reads forecast (both gain the stripe + clock client-side).
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

  const expected = Math.floor(Date.parse("2026-01-01T12:00:00.000Z") / 1000);
  expect(recorder.zoneTimeReferences).toEqual([expected]);
});

test("the zone time reference is whole epoch seconds, floored: a pinned instant's second, the live clock's minute", () => {
  layersData.value = layersWith(undefined, undefined, []);

  // Three quarters of a second past noon is still noon's second, 1,767,268,800.
  const pinned = createUiStore();
  pinned.getState().setOverlayTimestamp("2026-01-01T12:00:00.750Z");
  const fixed = newRecorder();
  renderHook(() => useStudioTimestamp(fakeClient(fixed)), { wrapper: wrap(pinned) });
  expect(fixed.zoneTimeReferences).toEqual([1_767_268_800]);

  // The live clock answers the start of its minute: 12:00:42.999 is still 12:00.
  const live = newRecorder();
  renderHook(() => useStudioTimestamp(fakeClient(live)), {
    wrapper: wrap(createUiStore(), manualClock(Date.parse("2026-01-01T12:00:42.999Z"))),
  });
  expect(live.zoneTimeReferences).toEqual([1_767_268_800]);
});

test("a pinned slider installs no tick and no camera listener, and clearing the pin installs one of each", () => {
  layersData.value = layersWith(undefined, undefined, []);
  const store = createUiStore();
  store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  // The clock reads another hour than the pinned one, so a write that followed it would show.
  const time = manualClock(Date.parse("2026-01-01T15:30:10.000Z"));
  const clock = countingClock(time);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), { wrapper: wrap(store, clock) });

  // A pinned instant answers itself whatever the clock reads, so the values written cannot tell
  // a tick from none. What holds the rule is that nothing is installed: no timer on the clock
  // and, with the hillshade off, no camera listener.
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);
  expect(clock.armed()).toBe(0);
  expect(recorder.viewportSubscribers).toHaveLength(0);

  act(() => {
    time.advance(5 * 60_000);
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);

  // Back to now: the clock's minute, 15:35, is written, and the tick and the listener follow it.
  act(() => {
    store.getState().setOverlayTimestamp(null);
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_281_700]);
  expect(clock.armed()).toBe(1);
  expect(clock.pending()).toBe(1);
  expect(recorder.viewportSubscribers).toHaveLength(1);

  // And pinned again, both are removed.
  act(() => {
    store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
  });
  expect(clock.pending()).toBe(0);
  expect(recorder.viewportSubscribers).toHaveLength(0);
});

test("a null slider follows the live clock: the zone reference is written on mount and as each minute turns", () => {
  layersData.value = layersWith(undefined, undefined, []);
  // No pinned timestamp: the store's null is the live clock.
  const store = createUiStore();
  const clock = manualClock(Date.parse("2026-01-01T12:00:40.000Z"));
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store, clock) });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);

  // A second short of the turn, nothing is written.
  act(() => {
    clock.advance(19_000);
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);

  // The tick lands on the turn, twenty seconds after the mount and not a minute after it.
  act(() => {
    clock.advance(1_000);
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_268_860]);

  // And on every turn after it.
  act(() => {
    clock.advance(60_000);
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_268_860, 1_767_268_920]);
});

test("a map move writes the zone reference only once the clock's minute has turned", () => {
  layersData.value = layersWith(undefined, undefined, []);
  const store = createUiStore();
  // A clock whose timers never fire, so the camera listener is the only thing asking.
  let now = Date.parse("2026-01-01T12:00:40.000Z");
  const clock: Clock = { after: () => () => undefined, now: () => now };
  const recorder = newRecorder();

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store, clock) });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);

  // The zone reference's listener is the one subscriber here, since the hillshade is off.
  act(() => {
    now += 10_000;
    recorder.viewportSubscribers[0]?.({ bearing: 0, center: [6, 45], zoom: 10 });
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);

  act(() => {
    now += 10_000;
    recorder.viewportSubscribers[0]?.({ bearing: 0, center: [6.1, 45], zoom: 10 });
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_268_860]);
});

test("unmounting stops the minute tick", () => {
  layersData.value = layersWith(undefined, undefined, []);
  const clock = manualClock(Date.parse("2026-01-01T12:00:40.000Z"));
  const recorder = newRecorder();

  const { unmount } = renderHook(() => useStudioTimestamp(fakeClient(recorder)), {
    wrapper: wrap(createUiStore(), clock),
  });
  unmount();
  clock.advance(5 * 60_000);

  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);
});

test("a timer that fires short of the turn is followed by one on it, and a whole minute after that", () => {
  layersData.value = layersWith(undefined, undefined, []);
  // A clock whose timer the test fires by hand, recording each delay it is asked to wait.
  let now = Date.parse("2026-01-01T12:00:40.000Z");
  const delays: number[] = [];
  let fire: () => void = () => undefined;
  const clock: Clock = {
    after: (delayMs, run) => {
      delays.push(delayMs);
      fire = run;

      return () => undefined;
    },
    now: () => now,
  };
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), { wrapper: wrap(createUiStore(), clock) });
  expect(delays).toEqual([20_000]);

  // The platform runs the timer five milliseconds early: the minute has not turned, so nothing
  // is written and the next timer waits out what is left of it.
  act(() => {
    now += 19_995;
    fire();
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);
  expect(delays).toEqual([20_000, 5]);

  // On the turn the reference moves, and the next turn is a whole minute away.
  act(() => {
    now += 5;
    fire();
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_268_860]);
  expect(delays).toEqual([20_000, 5, 60_000]);
});

test("a short timer that fires inside the millisecond it was armed in is followed by a longer one, which writes the turn", () => {
  layersData.value = layersWith(undefined, undefined, []);
  // A clock whose timer the test fires by hand, a millisecond short of the turn.
  let now = Date.parse("2026-01-01T12:00:59.999Z");
  const delays: number[] = [];
  let fire: () => void = () => undefined;
  const clock: Clock = {
    after: (delayMs, run) => {
      delays.push(delayMs);
      fire = run;

      return () => undefined;
    },
    now: () => now,
  };
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), { wrapper: wrap(createUiStore(), clock) });
  expect(delays).toEqual([1]);

  // A platform timer of one millisecond can fire before the clock's reading moves. The clock
  // is not taken to have stopped for that: the next wait is twice as long, not a whole minute.
  act(() => {
    fire();
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);
  expect(delays).toEqual([1, 2]);

  // The minute has turned by then, a millisecond ago, and the next turn is what is left of it.
  act(() => {
    now += 2;
    fire();
  });
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_268_860]);
  expect(delays).toEqual([1, 2, 59_999]);
});

test("a clock that stands still while its timers run is asked less and less often, down to once a minute, never in a loop", () => {
  vi.useFakeTimers();
  try {
    layersData.value = layersWith(undefined, undefined, []);
    // A host rendering a past moment pins "now" and leaves the timers to the platform. Pinned a
    // millisecond short of a minute's turn, waiting out what is left of the minute each time is
    // a timer every millisecond.
    const clock = countingClock({
      ...systemClock(),
      now: () => Date.parse("2026-01-01T12:00:59.999Z"),
    });
    const recorder = newRecorder();
    const client = fakeClient(recorder);

    renderHook(() => useStudioTimestamp(client), { wrapper: wrap(createUiStore(), clock) });
    expect(clock.armed()).toBe(1);

    // Each wait the clock stands still through is followed by one twice as long, so the first
    // second arms a handful of timers.
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(clock.armed(), `${clock.armed()} timers armed in one second`).toBeLessThanOrEqual(10);

    // The wait stops growing at a whole minute, which the first two minutes reach. From there
    // it is one timer a minute, and nothing is written: the minute never turned.
    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    const settled = clock.armed();
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    const armedSince = clock.armed() - settled;
    expect(armedSince, `${armedSince} timers armed in ten minutes`).toBe(10);
    expect(clock.pending()).toBe(1);
    expect(recorder.zoneTimeReferences).toEqual([1_767_268_800]);
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
])(
  "a clock that reads no instant (%s) is asked once a minute and its reference is written once",
  (_name, reading) => {
    vi.useFakeTimers();
    try {
      layersData.value = layersWith(undefined, undefined, []);
      // A replay clock built on an unparseable start reads no instant. NaN never equals itself,
      // so it is not seen to stand still, and what is left of its minute is NaN too, a wait the
      // platform's timers run at once.
      const clock = countingClock({ ...systemClock(), now: () => reading });
      const recorder = newRecorder();
      const client = fakeClient(recorder);

      renderHook(() => useStudioTimestamp(client), { wrapper: wrap(createUiStore(), clock) });
      expect(clock.armed()).toBe(1);

      act(() => {
        vi.advanceTimersByTime(10 * 60_000);
      });
      expect(clock.armed(), `${clock.armed()} timers armed in ten minutes`).toBe(11);
      expect(clock.pending()).toBe(1);
      expect(recorder.zoneTimeReferences).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("moving the slider from a pinned instant back to now swaps the fixed reference for the live-clock tick", () => {
  vi.useFakeTimers();
  try {
    layersData.value = layersWith(undefined, undefined, []);
    const store = createUiStore();
    store.getState().setOverlayTimestamp("2026-01-01T12:00:00.000Z");
    const recorder = newRecorder();

    renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store) });

    // Pinned: one fixed set, no tick.
    expect(recorder.zoneTimeReferences).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(recorder.zoneTimeReferences).toHaveLength(1);

    // Clear the pin → the store change re-renders the hook, the effect tears down the
    // (tickless) pinned branch and installs the live-clock branch, which sets "now"
    // immediately and then ticks.
    act(() => {
      store.getState().setOverlayTimestamp(null);
    });
    const afterClear = recorder.zoneTimeReferences.length;
    expect(afterClear).toBeGreaterThan(1);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(recorder.zoneTimeReferences.length).toBeGreaterThan(afterClear);
  } finally {
    vi.useRealTimers();
  }
});

test("hot-path budget minute-turn: 120 viewport changes within one clock minute write the zone time no more than its budget, and the illumination only when its whole degree changes", () => {
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, undefined, [hillshade]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  // Half a minute into 12:00, so the minute turns once inside the burst.
  const clock = manualClock(Date.parse("2026-01-01T12:00:30.250Z"));
  const recorder = newRecorder();
  sun.azimuth = 90.2;

  renderHook(() => useStudioTimestamp(fakeClient(recorder)), { wrapper: wrap(store, clock) });

  // The mount writes each once.
  expect(recorder.zoneTimeReferences).toHaveLength(1);
  expect(recorder.illumination).toHaveLength(1);

  // A pan: the clock moves half a second and the sun a hundredth of a degree per frame, which
  // takes it across one whole degree, from 90 to 91, during the burst.
  act(() => {
    for (let frame = 1; frame <= VIEWPORT_CHANGES; frame += 1) {
      clock.advance(VIEWPORT_CHANGE_INTERVAL_MS);
      sun.azimuth = 90.2 + frame * 0.01;
      for (const notify of [...recorder.viewportSubscribers]) {
        notify({ bearing: 0, center: [6.88 + frame * 0.001, 45.85], zoom: 12 });
      }
    }
  });

  const zoneTimeWrites = recorder.zoneTimeReferences.slice(1);
  const illuminationWrites = recorder.illumination.slice(1);
  expect(
    zoneTimeWrites.length,
    `${zoneTimeWrites.length} zone time writes for ${VIEWPORT_CHANGES} viewport changes`,
  ).toBeLessThanOrEqual(MINUTE_TURN_BUDGET);
  expect(
    illuminationWrites.length,
    `${illuminationWrites.length} illumination writes for one whole degree of azimuth`,
  ).toBe(1);

  // The work the budget holds still happens: the reference follows the clock from the minute
  // it mounted in, 12:00, into 12:01, and the relief is lit from the sun's next whole degree.
  expect(recorder.zoneTimeReferences).toEqual([1_767_268_800, 1_767_268_860]);
  expect(recorder.illumination).toEqual([90, 91]);
});

/** The instant the host's clock reads in the cases below, forty seconds into its minute. */
const HOST_NOW = Date.parse("2031-05-06T07:08:40.000Z");

/** The start of that minute, which is the instant a live map shows. */
const HOST_MINUTE = Date.parse("2031-05-06T07:08:00.000Z");

/** stampOf reads the instant a tile url asks for, in epoch milliseconds. */
const stampOf = (tile: string | undefined): number =>
  Date.parse(new URL(tile ?? "").searchParams.get("timestamp") ?? "");

test("with no instant pinned, the tiles and the light show the host clock's minute, as the zones do", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, [hillshade]);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), {
    wrapper: wrap(store, manualClock(HOST_NOW)),
  });

  // One moment on the map: a host that replays a past session reads it off its own clock for
  // the tiles and the sun, where the machine's clock would show today's weather over it.
  expect(recorder.sourceTiles.map((write) => stampOf(write.tiles[0]))).toEqual([HOST_MINUTE]);
  expect(sun.instants).toEqual([HOST_MINUTE]);
  expect(recorder.zoneTimeReferences).toEqual([HOST_MINUTE / 1000]);
});

test("a run of the effect inside one clock minute keeps the tiles it stamped", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, [hillshade]);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  const clock = manualClock(HOST_NOW);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), { wrapper: wrap(store, clock) });
  expect(recorder.sourceTiles).toHaveLength(1);

  // The hillshade switched on and off runs the effect again, ten seconds on: the same minute,
  // the same urls, and a source handed the urls it holds would fetch every tile again.
  act(() => {
    clock.advance(10_000);
    store.getState().setEnrichment("hillshade", true);
  });
  act(() => {
    store.getState().setEnrichment("hillshade", false);
  });

  expect(recorder.sourceTiles).toHaveLength(1);
});

test("a run of the effect in a later minute stamps the tiles again", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, [hillshade]);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  const clock = manualClock(HOST_NOW);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), { wrapper: wrap(store, clock) });

  act(() => {
    clock.advance(60_000);
    store.getState().setEnrichment("hillshade", true);
  });

  expect(recorder.sourceTiles.map((write) => stampOf(write.tiles[0]))).toEqual([
    HOST_MINUTE,
    HOST_MINUTE + 60_000,
  ]);
});

test("an overlay switched away from and back to is stamped again", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, []);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), {
    wrapper: wrap(store, manualClock(HOST_NOW)),
  });

  // Its sources leave the map with it and come back as the manifest states them.
  act(() => {
    store.getState().setActiveOverlay(null);
  });
  act(() => {
    store.getState().setActiveOverlay("temperature");
  });

  expect(recorder.sourceTiles).toHaveLength(2);
});

test("a pin that names no instant is read as no pin, by the tiles and the light as by the zones", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, [hillshade]);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  store.getState().setEnrichment("hillshade", true);
  // A pin restored from a link, which no verb parsed.
  store.setState({ overlayTimestamp: "tomorrow" });
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioTimestamp(client), {
    wrapper: wrap(store, manualClock(HOST_NOW)),
  });

  expect(recorder.sourceTiles.map((write) => stampOf(write.tiles[0]))).toEqual([HOST_MINUTE]);
  expect(recorder.illumination).toEqual([90]);
});

test("a clock that reads no instant stamps no tile and lights nothing", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, [hillshade]);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const clock: Clock = { after: () => () => undefined, now: () => Number.NaN };

  renderHook(() => useStudioTimestamp(client), { wrapper: wrap(store, clock) });

  // There is no moment to show: the sources keep the tiles they have and the relief its light.
  expect(recorder.sourceTiles).toEqual([]);
  expect(recorder.illumination).toEqual([]);
  expect(sun.instants).toEqual([]);
});

test("the moment the tiles and the light show is the studio's rule, asked with the pin and the clock's reading", () => {
  const overlay = timestampedOverlay("temperature", "temperature-src", "https://t/{z}/{x}/{y}");
  const hillshade = timestampedOverlay("hillshade", "hillshade-src", "https://h/{z}/{x}/{y}");
  layersData.value = layersWith(undefined, overlay, [hillshade]);
  const store = createUiStore();
  store.getState().setActiveOverlay("temperature");
  store.getState().setEnrichment("hillshade", true);
  const pinned = "2026-03-04T05:06:07.890Z";
  store.setState({ overlayTimestamp: pinned });
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  // An answer no reading of the pin or of the clock gives, so what is drawn is the rule's.
  const stated = Date.parse("2019-07-08T09:10:11.000Z");
  vi.mocked(overlayInstant).mockClear();
  vi.mocked(overlayInstant).mockReturnValueOnce(new Date(stated));

  renderHook(() => useStudioTimestamp(client), {
    wrapper: wrap(store, manualClock(HOST_NOW)),
  });

  expect(overlayInstant).toHaveBeenCalledWith(new Date(pinned), HOST_NOW);
  expect(recorder.sourceTiles.map((write) => stampOf(write.tiles[0]))).toEqual([stated]);
  expect(sun.instants).toEqual([stated]);
});

test("the hook's module declares the hook alone: the rule is read from the studio, by the menu too", async () => {
  expect(Object.keys(await import("./useStudioTimestamp.js"))).toEqual(["useStudioTimestamp"]);
});

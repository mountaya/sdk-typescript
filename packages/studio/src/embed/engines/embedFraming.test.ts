import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  boundsWithPixelPadding,
  effectiveZoomBounds,
  paddedMaxBounds,
} from "@mountaya/elements/geo";
import type {
  BoundingBox,
  FitBoundsPadding,
  MapConstraints,
  MapViewport,
} from "@mountaya/elements/map-client";
import { embedFitPadding } from "@mountaya/elements/profile";
import { createMapClientStub } from "@mountaya/elements/testing";

import { ITINERARY_FIT_MAX_ZOOM } from "../../map/rules/itineraryFit.js";
import {
  type EmbedFramingCollection,
  type EmbedFramingConfig,
  EmbedFramingEngine,
} from "./embedFraming.js";

/**
 * The machine behind an embed's initial framing, driven headless over a map client double whose
 * paint a case releases by hand: what it fits, what it locks, when it reports the view settled,
 * and what a park, a resume and a dispose leave behind.
 */

/** The organization's zoom range every case locks to. */
const orgZoomRange = { zoomMax: 14, zoomMin: 9 };

/** Every profile section docked, so the fit reserves the full profile. */
const allSections = { showAnalysis: true, showCharacteristics: true, showElevation: true };

/** The instant every record of a case was written at. */
const writtenAt = new Date("2024-01-01T00:00:00Z");

/** lineSegment is a segment whose one line runs from [6, 45] to [7, 46], or `to` when given. */
const lineSegment = (id: string, to: [number, number] = [7, 46]): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: writtenAt,
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: {
    geometries: [{ coordinates: [[6, 45], to], type: "LineString" }],
    type: "GeometryCollection",
  },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "linestring",
  name: `Leg ${id}`,
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [],
  speed: null,
  speed_info: [],
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
});

/** emptySegment is a segment that draws no line, so it has no extent to frame or to lock to. */
const emptySegment = (id: string): ItinerarySegment => ({
  ...lineSegment(id),
  geojson: { geometries: [], type: "GeometryCollection" },
});

/**
 * itineraryWith is an itinerary over the given chain. The framing reads its id and its segments,
 * and every other member is stated so the record is the wire's own type.
 */
const itineraryWith = (id: string, segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: writtenAt,
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id,
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "published",
  updated_at: writtenAt,
  waypoints: [],
});

/** A promise a case settles by hand. */
interface Gate {
  readonly open: () => void;
  readonly fail: () => void;
  readonly promise: Promise<void>;
}

/** gate builds a promise a case settles by hand. */
const gate = (): Gate => {
  let open: () => void = () => undefined;
  let fail: () => void = () => undefined;
  const promise = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = () => reject(new Error("refused"));
  });

  return { fail, open, promise };
};

/** afterPendingWork waits until every continuation already queued has run. */
const afterPendingWork = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** What a case's map double records, and the paints it has not released yet. */
interface MapDouble {
  readonly client: ReturnType<typeof createMapClientStub>;
  readonly constraints: MapConstraints[];
  /** Releases every paint the engine is waiting on. */
  readonly paint: () => void;
  readonly waits: () => number;
}

/**
 * mapDouble is a map whose fit lands on `camera`, which shows `viewport`, and whose paints wait
 * for the case.
 */
const mapDouble = (
  options: {
    readonly camera?: MapViewport | null;
    readonly hadInitialViewHash?: boolean;
    readonly viewport?: MapViewport;
  } = {},
): MapDouble => {
  const constraints: MapConstraints[] = [];
  const paints: Gate[] = [];
  const client = createMapClientStub({
    cameraForBounds: () => options.camera ?? null,
    getViewport: () => options.viewport ?? { center: [0, 0], zoom: 0 },
    hadInitialViewHash: () => options.hadInitialViewHash ?? false,
    setConstraints: (applied) => {
      constraints.push(applied);
    },
    waitForRender: () => {
      const paint = gate();
      paints.push(paint);

      return paint.promise;
    },
  });

  return {
    client,
    constraints,
    paint: () => {
      for (const paint of paints.splice(0)) {
        paint.open();
      }
    },
    waits: () => paints.length,
  };
};

/** A case's engine, its map, and what it fitted and reported. */
interface Rig {
  readonly config: EmbedFramingConfig;
  readonly engine: EmbedFramingEngine;
  readonly fit: ReturnType<typeof vi.fn<(padding: FitBoundsPadding) => Promise<void>>>;
  readonly map: MapDouble;
  readonly onFramed: ReturnType<typeof vi.fn<(bounds: BoundingBox | null) => void>>;
}

/** rig builds an engine over a map double, framing `itin-1` unless a case says otherwise. */
const rig = (overrides: Partial<EmbedFramingConfig> = {}, map: MapDouble = mapDouble()): Rig => {
  const fit = vi.fn(async (_padding: FitBoundsPadding) => undefined);
  const onFramed = vi.fn((_bounds: BoundingBox | null) => undefined);
  const config: EmbedFramingConfig = {
    canvasSize: null,
    client: map.client,
    expectsItinerary: true,
    fit,
    itinerary: itineraryWith("itin-1", [lineSegment("seg-a")]),
    measuredPanelHeight: null,
    onFramed,
    sections: allSections,
    zoomRange: orgZoomRange,
    ...overrides,
  };

  return { config, engine: new EmbedFramingEngine(config), fit, map, onFramed };
};

/** live builds a rig and subscribes to it, the state every surface meets the engine in. */
const live = (overrides: Partial<EmbedFramingConfig> = {}, map?: MapDouble) => {
  const built = rig(overrides, map);
  const release = built.engine.subscribe(() => undefined);

  return { ...built, release };
};

/** shownBy is the ground a camera shows on a canvas: its centre grown by half the canvas each way. */
const shownBy = (
  camera: MapViewport,
  canvas: { readonly height: number; readonly width: number },
): BoundingBox => {
  const [longitude, latitude] = camera.center;

  return boundsWithPixelPadding(
    [longitude, latitude, longitude, latitude],
    {
      bottom: canvas.height / 2,
      left: canvas.width / 2,
      right: canvas.width / 2,
      top: canvas.height / 2,
    },
    camera.zoom,
    latitude,
  );
};

/**
 * surfacedFaults holds every task queued on a microtask, where the runtime would raise what a
 * callback threw. A case runs one to read the fault it carries.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** settle releases the fit and the paint after it, and waits for the engine to hear of both. */
const settle = async (map: MapDouble): Promise<void> => {
  await afterPendingWork();
  map.paint();
  await afterPendingWork();
};

describe("the lifecycle", () => {
  test("constructing one reads no client, frames nothing and constrains nothing", () => {
    const map = mapDouble();
    const hadInitialViewHash = vi.spyOn(map.client, "hadInitialViewHash");
    const { engine, fit } = rig({}, map);

    expect(hadInitialViewHash).not.toHaveBeenCalled();
    expect(fit).not.toHaveBeenCalled();
    expect(map.constraints).toEqual([]);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-1",
    });
  });

  test("the first subscriber frames the itinerary, and the settle reports the painted framing", async () => {
    const { engine, fit, map, onFramed } = live();

    expect(fit).toHaveBeenCalledTimes(1);
    expect(fit).toHaveBeenCalledWith(embedFitPadding(allSections, null));
    expect(onFramed).not.toHaveBeenCalled();

    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 7, 46],
      collectionId: null,
      framed: true,
      itineraryId: "itin-1",
    });
  });

  test("subscribe, unsubscribe and subscribe again leave one fit and one settle", async () => {
    // React's StrictMode plays exactly this before a fit can land.
    const { engine, fit, map, onFramed } = rig();

    engine.subscribe(() => undefined)();
    engine.subscribe(() => undefined);
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints).toHaveLength(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("the last unsubscribe parks: the settle is dropped, and the next subscriber frames again", async () => {
    const { engine, fit, map, onFramed, release } = live();

    release();
    await settle(map);
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot().framed).toBe(false);

    engine.subscribe(() => undefined);
    expect(fit).toHaveBeenCalledTimes(2);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("a publisher's view whose paint lands while parked settles for the next subscriber", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { engine, fit, onFramed, release } = live({}, map);

    release();
    await settle(map);
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot().framed).toBe(false);

    engine.subscribe(() => undefined);
    await settle(map);

    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 7, 46],
      collectionId: null,
      framed: true,
      itineraryId: "itin-1",
    });
  });

  test("an itinerary switched away from and back while parked is framed again by the next subscriber", async () => {
    const { config, engine, fit, map, onFramed, release } = live();
    await settle(map);

    release();
    engine.configure({ ...config, itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]) });
    engine.configure({ ...config });
    // Parked, the snapshot already answers for the itinerary handed back: unframed.
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-1",
    });

    engine.subscribe(() => undefined);
    expect(fit).toHaveBeenCalledTimes(2);
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot().framed).toBe(true);
  });

  test("parks only when the last of two subscribers leaves", async () => {
    const { engine, map, onFramed } = rig();
    const first = engine.subscribe(() => undefined);
    engine.subscribe(() => undefined);

    first();
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("tells its listeners when the framing settles", async () => {
    const { engine, map } = rig();
    const listener = vi.fn();
    engine.subscribe(listener);

    await settle(map);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("is inert after dispose, and a second dispose is a no-op", async () => {
    const { config, engine, fit, map, onFramed } = live();

    engine.dispose();
    engine.dispose();
    await settle(map);
    engine.subscribe(() => undefined);
    engine.configure({ ...config, measuredPanelHeight: 150 });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot().framed).toBe(false);
  });
});

describe("the framing", () => {
  test("is made once: a configuration carrying the same inputs frames nothing again", async () => {
    const { config, engine, fit, map } = live();

    engine.configure({ ...config });
    engine.configure({ ...config, sections: { ...allSections }, zoomRange: { ...orgZoomRange } });
    await settle(map);
    engine.configure({ ...config });

    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints).toHaveLength(1);
  });

  test("reads fit and onFramed when they are used, so fresh closures frame nothing again", async () => {
    const { config, engine, fit, map } = live();
    const onFramed = vi.fn();

    engine.configure({ ...config, fit: vi.fn(async () => undefined), onFramed });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
  });

  test("frames again with a profile height measured before the settle, and settles once, on the final framing", async () => {
    // A stale answer: the first fit's paint lands after the second fit was asked for, and is
    // dropped, so the cover lifts on the framing that clears the measured profile.
    const { config, engine, fit, map, onFramed } = live();

    engine.configure({ ...config, measuredPanelHeight: 150 });
    expect(fit).toHaveBeenNthCalledWith(1, embedFitPadding(allSections, null));
    expect(fit).toHaveBeenNthCalledWith(2, embedFitPadding(allSections, 150));

    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("never frames an itinerary again once it settled, so a visitor's own camera stays put", async () => {
    const { config, engine, fit, map, onFramed } = live();
    await settle(map);

    engine.configure({ ...config, measuredPanelHeight: 150 });
    engine.configure({ ...config, canvasSize: { height: 400, width: 600 } });
    engine.configure({ ...config, zoomRange: { zoomMax: 15, zoomMin: 10 } });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
    // A height and a canvas move no zoom range. The range that changed is the one write of one.
    expect(map.constraints.slice(1).filter((applied) => applied.minZoom !== undefined)).toEqual([
      effectiveZoomBounds({ zoomMax: 15, zoomMin: 10 }),
    ]);
  });

  test("frames and locks the new itinerary on a content switch, and answers for it", async () => {
    const { config, engine, fit, map, onFramed } = live();
    await settle(map);

    const next = itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]);
    engine.configure({ ...config, itinerary: next });

    // The render carrying the switch reads the new itinerary unframed, never the previous
    // one's answer.
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-2",
    });
    expect(fit).toHaveBeenCalledTimes(2);
    expect(map.constraints.at(-1)?.maxBounds).toEqual(paddedMaxBounds([6, 45, 8, 47]));

    await settle(map);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 8, 47]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 8, 47],
      collectionId: null,
      framed: true,
      itineraryId: "itin-2",
    });
  });

  test("drops the settle of an itinerary switched away from before it painted", async () => {
    const { config, engine, map, onFramed } = live();

    engine.configure({ ...config, itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]) });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().itineraryId).toBe("itin-2");
  });

  test("drops the settle of an itinerary cleared before it painted", async () => {
    const { config, engine, map, onFramed } = live();

    engine.configure({ ...config, itinerary: null });
    await settle(map);

    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });
  });

  test("reports a switch once, on the new itinerary's bounds, when the outgoing fit lands while the next itinerary loads", async () => {
    const { config, engine, map, onFramed } = live();

    // The switch clears the outgoing itinerary first; its fit and paint land before the next
    // itinerary's detail does.
    engine.configure({ ...config, itinerary: null });
    await settle(map);
    engine.configure({
      ...config,
      itinerary: itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]),
    });
    await settle(map);

    expect(onFramed.mock.calls).toEqual([[[6, 45, 8, 47]]]);
  });

  test("frames an itinerary again when it is activated after being cleared, and answers for it", async () => {
    const { config, engine, fit, map, onFramed } = live();
    await settle(map);

    engine.configure({ ...config, itinerary: null });
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });
    engine.configure({ ...config });

    expect(fit).toHaveBeenCalledTimes(2);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 7, 46],
      collectionId: null,
      framed: true,
      itineraryId: "itin-1",
    });
  });

  test("frames again an itinerary cleared and activated again while its fit is on its way, and settles once", async () => {
    // The clear drops the settle of the fit already on its way, since a report never names an
    // itinerary that is no longer active: a second fit runs, and only its settle is reported.
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 } });
    const { config, engine, fit, onFramed } = live({}, map);

    engine.configure({ ...config, itinerary: null });
    engine.configure({ ...config });

    expect(fit).toHaveBeenCalledTimes(2);
    expect(map.constraints.at(-1)?.minZoom).toBe(5);

    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("leaves the zoom floor the framing lowered in place while the next itinerary loads", async () => {
    // A short viewport framed the route at zoom 5, under an organization floor of 9. A switch
    // clears the outgoing itinerary before the next one's detail lands: putting the floor back
    // in between would make the renderer zoom the camera in to 9 for the length of the load.
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 } });
    const { config, engine } = live({}, map);
    await settle(map);
    expect(map.constraints).toHaveLength(1);
    expect(map.constraints[0]?.minZoom).toBe(5);

    engine.configure({ ...config, itinerary: null });

    expect(map.constraints).toHaveLength(1);
  });

  test("replaces the outgoing framing's constraints when the next itinerary is framed", async () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 } });
    const { config, engine } = live({}, map);
    await settle(map);

    engine.configure({ ...config, itinerary: null });
    engine.configure({
      ...config,
      itinerary: itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]),
    });

    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toMatchObject({
      maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
      minZoom: 5,
    });
    expect(map.constraints[1]?.maxBounds).toBeDefined();
  });

  test("applies the zoom range at once on a client nothing was framed on, while the itinerary loads", () => {
    const { map } = live({ itinerary: null });

    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
  });

  test("frames once for a measured size that is not a number", async () => {
    // A size that is not a number equals nothing, itself included: compared with `===` it reads
    // as a change on every configure and fits again each time.
    const sized = {
      canvasSize: { height: Number.NaN, width: Number.NaN },
      measuredPanelHeight: Number.NaN,
    };
    const { config, engine, fit, map, onFramed } = live(sized);

    engine.configure({ ...config, canvasSize: { ...sized.canvasSize } });
    engine.configure({ ...config, canvasSize: { ...sized.canvasSize } });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints).toHaveLength(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("frames and locks afresh on a replaced client", async () => {
    const { config, engine, fit, map } = live();
    await settle(map);

    const replaced = mapDouble();
    engine.configure({ ...config, client: replaced.client });

    expect(engine.getSnapshot().framed).toBe(false);
    expect(fit).toHaveBeenCalledTimes(2);
    expect(replaced.constraints).toHaveLength(1);
  });

  test("reads unframed from a client replaced while parked, and frames it for the next subscriber", async () => {
    const { config, engine, fit, map, release } = live();
    await settle(map);
    release();

    const replaced = mapDouble();
    engine.configure({ ...config, client: replaced.client });

    // Nothing is framed while parked, and the previous client's settle is no answer for this one.
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-1",
    });
    expect(fit).toHaveBeenCalledTimes(1);

    engine.subscribe(() => undefined);
    expect(fit).toHaveBeenCalledTimes(2);
    expect(replaced.constraints).toHaveLength(1);
  });

  test("does nothing without a map client", async () => {
    const { fit, map, onFramed } = live({ client: null });
    await settle(map);

    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).not.toHaveBeenCalled();
  });

  test("a fit that fails settles nothing and is not asked again", async () => {
    const failing = vi.fn(async (_padding: FitBoundsPadding) =>
      Promise.reject(new Error("no map")),
    );
    const { config, engine, map, onFramed } = live({ fit: failing });
    await settle(map);
    // The next render hands over the same inputs: the question is unchanged, so nothing retries.
    engine.configure({ ...config });
    await settle(map);

    expect(onFramed).not.toHaveBeenCalled();
    expect(failing).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["no area", { height: 0, width: 0 }],
    ["no measure", null],
  ])(
    "starts no second fit for a canvas that goes to %s while its fit is on its way",
    async (_case, lost) => {
      const canvasSize = { height: 400, width: 800 };
      const { config, engine, fit, map, onFramed } = live({ canvasSize });
      expect(fit).toHaveBeenCalledTimes(1);

      // A canvas with nothing to show has nothing to frame: the fit on its way is still the answer.
      engine.configure({ ...config, canvasSize: lost });
      expect(fit).toHaveBeenCalledTimes(1);

      // Back at the size the fit was asked for, which is the question it already answers.
      engine.configure({ ...config, canvasSize: { ...canvasSize } });
      expect(fit).toHaveBeenCalledTimes(1);

      await settle(map);
      expect(onFramed).toHaveBeenCalledTimes(1);
      expect(map.constraints).toHaveLength(1);
    },
  );

  test("starts no second fit when both of a host's sizes go to no area while its fit is on its way", async () => {
    const canvasSize = { height: 400, width: 800 };
    const none = { height: 0, width: 0 };
    const { config, engine, fit, map, onFramed } = live({ canvasSize, lockCanvasSize: canvasSize });

    engine.configure({ ...config, canvasSize: none, lockCanvasSize: none });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("frames again for a canvas that comes back from no area at another size", async () => {
    const { config, engine, fit, map, onFramed } = live({
      canvasSize: { height: 400, width: 800 },
    });

    engine.configure({ ...config, canvasSize: { height: 0, width: 0 } });
    engine.configure({ ...config, canvasSize: { height: 300, width: 480 } });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("a question that changes while the canvas measures nothing is framed again once the canvas is back", async () => {
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const canvasSize = { height: 400, width: 800 };
    const none = { height: 0, width: 0 };
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize, zoomRange: {} }, map);
    const measuredLock = paddedMaxBounds(shownBy(camera, canvasSize));
    expect(map.constraints.at(-1)).toEqual({ maxBounds: measuredLock });

    // The canvas goes to nothing while the fit is on its way, which asks nothing new.
    engine.configure({ ...config, canvasSize: none, zoomRange: {} });
    expect(fit).toHaveBeenCalledTimes(1);

    // The organization's range arrives while the canvas still measures nothing: a question of its
    // own, which starts no fit for a canvas with no area and applies the range at once.
    engine.configure({ ...config, canvasSize: none, zoomRange: orgZoomRange });
    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints.at(-1)).toMatchObject({
      maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
    });

    // The canvas comes back at the size it had. The question it was recorded under was asked
    // for no canvas, so this is a question nobody answered, and it is framed.
    engine.configure({ ...config, canvasSize: { ...canvasSize }, zoomRange: orgZoomRange });
    expect(fit).toHaveBeenCalledTimes(2);
    await settle(map);

    const standing = map.constraints.findLast((applied) => applied.maxBounds !== undefined);
    expect(standing?.maxBounds).toEqual(measuredLock);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("a question that changes under a canvas with no area is framed once the canvas is back, when the fit on its way lands first", async () => {
    const canvasSize = { height: 400, width: 800 };
    const none = { height: 0, width: 0 };
    const { config, engine, fit, map, onFramed } = live({ canvasSize });
    expect(fit).toHaveBeenCalledTimes(1);

    // The canvas goes to no area, and a panel's height is measured while it has none, which
    // moves the padding a fit frames with. No fit starts for a canvas with no area.
    engine.configure({ ...config, canvasSize: none });
    engine.configure({ ...config, canvasSize: none, measuredPanelHeight: 240 });
    expect(fit).toHaveBeenCalledTimes(1);

    // The fit asked for the inputs as they were lands while the canvas still has no area. It
    // answers a question that was replaced, so it settles nothing.
    await settle(map);
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot().framed).toBe(false);

    // The canvas comes back at the size it had, and is framed with the inputs as they stand.
    engine.configure({ ...config, canvasSize: { ...canvasSize }, measuredPanelHeight: 240 });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(fit.mock.calls.at(-1)?.[0]).not.toEqual(fit.mock.calls[0]?.[0]);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().framed).toBe(true);
  });
});

describe("an embed whose canvas the page has laid out at no area", () => {
  const none = { height: 0, width: 0 };
  const shown = { height: 400, width: 600 };

  test("starts no fit and settles nothing while it has none, and holds the organization's zoom range", async () => {
    const { engine, fit, map, onFramed } = live({ canvasSize: none, lockCanvasSize: none });
    await settle(map);

    // A fit asked for now would frame the renderer's own default canvas, which nobody sees.
    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toMatchObject({ framed: false, itineraryId: "itin-1" });
    // The range reads no canvas, so it does not wait for one.
    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
  });

  test("is framed in the first canvas with an area, once the renderer has resized to it, and settles on that fit", async () => {
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize: none, lockCanvasSize: none }, map);
    await settle(map);

    // The page lays the frame out first, and the renderer resizes to it a frame later.
    engine.configure({ ...config, canvasSize: none, lockCanvasSize: shown });
    expect(fit).not.toHaveBeenCalled();

    engine.configure({ ...config, canvasSize: shown, lockCanvasSize: shown });
    expect(fit).toHaveBeenCalledTimes(1);
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ framed: true, itineraryId: "itin-1" });
    expect(map.constraints.at(-1)?.maxBounds).toEqual(paddedMaxBounds(shownBy(camera, shown)));
  });

  test("is framed in the first canvas with an area for a host that states one size alone", async () => {
    const { config, engine, fit, map, onFramed } = live({ canvasSize: none });
    await settle(map);
    expect(fit).not.toHaveBeenCalled();

    engine.configure({ ...config, canvasSize: shown });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("is still framed at once for a host that measures no canvas at all", async () => {
    const { fit, map, onFramed } = live({ canvasSize: null });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("settles on a publisher's own view as it did, since no fit frames it", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { fit, onFramed } = live({ canvasSize: none, lockCanvasSize: none }, map);
    await settle(map);

    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(1);
  });
});

describe("the view with no fit", () => {
  test("settles on the map's first paint for an embed of the base map alone, with the zoom range applied", async () => {
    const { engine, fit, map, onFramed } = live({ expectsItinerary: false, itinerary: null });

    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
    await settle(map);

    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledWith(null);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: true,
      itineraryId: null,
    });
  });

  test("applies the zoom range once for an embed of the base map alone, however often it is configured", async () => {
    const { config, engine, map, onFramed } = live({ expectsItinerary: false, itinerary: null });

    engine.configure({ ...config });
    engine.configure({ ...config, zoomRange: { ...orgZoomRange } });
    await settle(map);
    engine.configure({ ...config });

    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("settles the base map alone once, on one paint, whenever its zoom range is restated", async () => {
    const { config, engine, map, onFramed } = live({ expectsItinerary: false, itinerary: null });

    engine.configure({ ...config, zoomRange: { zoomMax: 15, zoomMin: 9 } });
    // The settle already on its way answers for the base map: no second paint is waited on.
    expect(map.waits()).toBe(1);
    await settle(map);

    engine.configure({ ...config, zoomRange: { zoomMax: 16, zoomMin: 9 } });
    await settle(map);

    expect(map.constraints).toHaveLength(3);
    expect(map.waits()).toBe(0);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("waits for a configured itinerary still loading", async () => {
    const { engine, fit, map, onFramed } = live({ expectsItinerary: true, itinerary: null });
    await settle(map);

    expect(map.waits()).toBe(0);
    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot().framed).toBe(false);
  });

  test("defers to a publisher's own view: no fit, the route's lock, and the route's bounds on the first paint", async () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 }, hadInitialViewHash: true });
    const { fit, onFramed } = live({}, map);

    expect(fit).not.toHaveBeenCalled();
    // The zoom floor is the organization's: there is no fit whose framing needs it lowered.
    expect(map.constraints).toEqual([
      { ...effectiveZoomBounds(orgZoomRange), maxBounds: paddedMaxBounds([6, 45, 7, 46]) },
    ]);

    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
  });

  test("applies a publisher's view's constraints once, whatever profile height is measured before the map paints", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, onFramed } = live({}, map);

    engine.configure({ ...config, measuredPanelHeight: 150 });
    engine.configure({ ...config, measuredPanelHeight: 180 });
    await settle(map);

    expect(map.constraints).toHaveLength(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("locks a publisher's own view to the route and the view the map shows, so the lock never zooms it in", async () => {
    // The publisher framed a thin east-west route from further out than the route's own box. The
    // canvas shows more ground than the route grown by its margin, and a lock narrower than the
    // canvas makes the renderer zoom the publisher's view in.
    const viewport: MapViewport = { center: [6.9, 45.91], zoom: 10 };
    const canvasSize = { height: 480, width: 800 };
    const map = mapDouble({ hadInitialViewHash: true, viewport });
    const route = itineraryWith("itin-1", [
      {
        ...lineSegment("seg-thin"),
        geojson: {
          geometries: [
            {
              coordinates: [
                [6.7, 45.9],
                [7.1, 45.92],
              ],
              type: "LineString",
            },
          ],
          type: "GeometryCollection",
        },
      },
    ]);
    const { fit, onFramed } = live({ canvasSize, itinerary: route }, map);

    const shown = shownBy(viewport, canvasSize);
    const lock = map.constraints[0]?.maxBounds ?? [0, 0, 0, 0];

    expect(fit).not.toHaveBeenCalled();
    expect(map.constraints).toHaveLength(1);
    expect([
      lock[0] <= shown[0],
      lock[1] <= shown[1],
      lock[2] >= shown[2],
      lock[3] >= shown[3],
    ]).toEqual([true, true, true, true]);
    expect(lock).toEqual(
      paddedMaxBounds([
        Math.min(6.7, shown[0]),
        Math.min(45.9, shown[1]),
        Math.max(7.1, shown[2]),
        Math.max(45.92, shown[3]),
      ]),
    );
    // The zoom floor stays the organization's: no fit needs it lowered.
    expect(map.constraints[0]).toMatchObject(effectiveZoomBounds(orgZoomRange));

    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6.7, 45.9, 7.1, 45.92]);
  });

  test("locks a publisher's view again from a canvas measured before the map paints, and settles once", async () => {
    const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
    const map = mapDouble({ hadInitialViewHash: true, viewport });
    const { config, engine, fit, onFramed } = live({}, map);
    expect(map.constraints.at(-1)?.maxBounds).toEqual(paddedMaxBounds([6, 45, 7, 46]));

    const canvasSize = { height: 400, width: 600 };
    engine.configure({ ...config, canvasSize });

    const shown = shownBy(viewport, canvasSize);
    expect(map.constraints).toHaveLength(2);
    // The lock alone: the zoom range the first call applied is not restated.
    expect(map.constraints[1]).toEqual({
      maxBounds: paddedMaxBounds([
        Math.min(6, shown[0]),
        Math.min(45, shown[1]),
        Math.max(7, shown[2]),
        Math.max(46, shown[3]),
      ]),
    });

    await settle(map);
    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("settles a publisher's view again, on the route's bounds, for an itinerary activated after the map painted", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, fit, onFramed } = live({ itinerary: null }, map);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenLastCalledWith(null);

    engine.configure({ ...config, itinerary: itineraryWith("itin-1", [lineSegment("seg-a")]) });
    await settle(map);

    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 7, 46]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 7, 46],
      collectionId: null,
      framed: true,
      itineraryId: "itin-1",
    });
  });

  test("settles a publisher's view once, on the route's bounds, when the itinerary is activated before the map paints", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, onFramed } = live({ itinerary: null }, map);

    engine.configure({ ...config, itinerary: itineraryWith("itin-1", [lineSegment("seg-a")]) });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
    expect(engine.getSnapshot()).toMatchObject({ framed: true, itineraryId: "itin-1" });
  });

  test("settles and locks the new itinerary on a content switch under a publisher's view", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, fit, onFramed } = live({}, map);
    await settle(map);

    const next = itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]);
    engine.configure({ ...config, itinerary: next });
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-2",
    });
    expect(map.constraints.at(-1)?.maxBounds).toEqual(paddedMaxBounds([6, 45, 8, 47]));
    await settle(map);

    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 8, 47]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 8, 47],
      collectionId: null,
      framed: true,
      itineraryId: "itin-2",
    });
  });

  test("waits for the itinerary on a content switch under a publisher's view, as a fitted switch does", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, onFramed } = live({}, map);
    await settle(map);

    // The switch clears the outgoing itinerary while the next one's detail loads: nothing settles
    // on the base map in between, so a host is told once, of the itinerary it asked for.
    engine.configure({ ...config, itinerary: null });
    expect(map.waits()).toBe(0);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });

    const next = itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]);
    engine.configure({ ...config, itinerary: next });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 8, 47]);
  });

  test("drops the settle of an itinerary cleared before its paint under a publisher's view", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, onFramed } = live({}, map);
    await settle(map);

    engine.configure({
      ...config,
      itinerary: itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]),
    });
    engine.configure({ ...config, itinerary: null });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });
  });

  test("settles a publisher's view without its itinerary again on a replaced client", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, onFramed } = live({}, map);
    await settle(map);

    // A replaced client is a cold load of its own: its first settle does not wait either.
    const replaced = mapDouble({ hadInitialViewHash: true });
    engine.configure({ ...config, client: replaced.client, itinerary: null });
    await settle(replaced);

    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith(null);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: true,
      itineraryId: null,
    });
  });

  test("settles again on the base map alone when a base-map embed's itinerary is cleared", async () => {
    const { config, engine, map, onFramed } = live({ expectsItinerary: false, itinerary: null });
    await settle(map);

    engine.configure({ ...config, itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]) });
    await settle(map);
    engine.configure({ ...config });
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(3);
    expect(onFramed).toHaveBeenLastCalledWith(null);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: true,
      itineraryId: null,
    });
  });

  test("releases the pan lock, and keeps the zoom range, when an itinerary embed goes back to the base map alone", async () => {
    const { config, engine, map, onFramed } = live();
    await settle(map);
    expect(map.constraints.at(-1)?.maxBounds).toBeDefined();

    engine.configure({ ...config, expectsItinerary: false, itinerary: null });

    // A null `maxBounds` clears the lock: the base map alone has no route to hold the camera to.
    expect(map.constraints.at(-1)).toEqual({
      ...effectiveZoomBounds(orgZoomRange),
      maxBounds: null,
    });

    await settle(map);
    expect(onFramed).toHaveBeenLastCalledWith(null);

    // Released once: restating the base map's zoom range clears nothing again.
    engine.configure({
      ...config,
      expectsItinerary: false,
      itinerary: null,
      zoomRange: { zoomMax: 15, zoomMin: 9 },
    });
    expect(map.constraints.at(-1)).toEqual(effectiveZoomBounds({ zoomMax: 15, zoomMin: 9 }));
  });

  test("releases the pan lock under no zoom range too", async () => {
    const { config, engine, map } = live({ zoomRange: {} });
    await settle(map);

    engine.configure({ ...config, expectsItinerary: false, itinerary: null });

    expect(map.constraints.at(-1)).toEqual({ maxBounds: null });
  });

  test("releases the pan lock when the next itinerary has no extent to lock to", async () => {
    // A route with nothing boundable (2D-only, or empty) is fitted and locked to nothing: left
    // under the previous route's lock, its reader is held beside a route that is gone.
    const empty = emptySegment("seg-empty");
    const { config, engine, map } = live();
    await settle(map);

    engine.configure({ ...config, itinerary: itineraryWith("itin-2", [empty]) });

    expect(map.constraints.at(-1)).toEqual({
      ...effectiveZoomBounds(orgZoomRange),
      maxBounds: null,
    });
  });

  test("clears no lock for an itinerary that had none", async () => {
    const empty = emptySegment("seg-empty");
    const { config, engine, map } = live({ itinerary: itineraryWith("itin-1", [empty]) });
    await settle(map);

    engine.configure({ ...config, expectsItinerary: false, itinerary: null });

    expect(map.constraints.at(-1)).toEqual(effectiveZoomBounds(orgZoomRange));
  });

  test("settles the base map again when the itinerary a base-map embed switched to fails to load", async () => {
    const { config, engine, map, onFramed } = live({ expectsItinerary: false, itinerary: null });
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);

    // The host switches the embed to an itinerary: its detail is asked for, and none is active.
    engine.configure({ ...config, expectsItinerary: true });
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);

    // The detail fails to load, so no itinerary will frame the embed after all. The base map is
    // what the switch settled on, and the host is owed that settle to hear `not_found` from.
    engine.configure({ ...config, expectsItinerary: false });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith(null);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: true,
      itineraryId: null,
    });
  });

  test("settles the base map again for a failed switch that came and went while parked", async () => {
    const { config, engine, map, onFramed, release } = live({
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);
    release();

    engine.configure({ ...config, expectsItinerary: true });
    engine.configure({ ...config, expectsItinerary: false });
    engine.subscribe(() => undefined);
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
  });

  test("settles a failed switch once when the base map's own paint is still on its way", async () => {
    const { config, engine, map, onFramed } = live({ expectsItinerary: false, itinerary: null });

    engine.configure({ ...config, expectsItinerary: true });
    engine.configure({ ...config, expectsItinerary: false });
    await settle(map);

    expect(map.waits()).toBe(0);
    expect(onFramed.mock.calls).toEqual([[null]]);
  });

  test("settles again under a publisher's view when the itinerary it opened without fails to load", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, onFramed } = live({ itinerary: null }, map);
    await settle(map);
    expect(onFramed.mock.calls).toEqual([[null]]);

    engine.configure({ ...config, expectsItinerary: false, itinerary: null });
    await settle(map);

    expect(onFramed.mock.calls).toEqual([[null], [null]]);
  });

  test("reports a base-map embed switched to a route before it painted once, on the route's framing", async () => {
    // The base map's paint lands while the route's fit is on its way. It answers for a view the
    // reader has left, so the switch is one report whichever drawing lands first.
    const fitting = gate();
    const { config, engine, map, onFramed } = live({
      expectsItinerary: false,
      fit: () => fitting.promise,
      itinerary: null,
    });

    engine.configure({ ...config, itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]) });
    await afterPendingWork();
    map.paint();
    await afterPendingWork();

    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-2",
    });

    fitting.open();
    await settle(map);

    expect(onFramed.mock.calls).toEqual([[[6, 45, 7, 46]]]);
    expect(engine.getSnapshot()).toMatchObject({ framed: true, itineraryId: "itin-2" });
  });

  test("reports a route activated mid-resize over the base map's paint once, on the route's framing", async () => {
    // No fit starts while the renderer has yet to resize, so the base map's paint is the only
    // wait on its way when it lands, and it still answers for a view the reader has left.
    const { config, engine, map, onFramed } = live({
      canvasSize: { height: 300, width: 400 },
      expectsItinerary: false,
      itinerary: null,
    });

    engine.configure({
      ...config,
      itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]),
      lockCanvasSize: { height: 600, width: 800 },
    });
    await settle(map);

    expect(onFramed).not.toHaveBeenCalled();

    engine.configure({
      ...config,
      canvasSize: { height: 600, width: 800 },
      itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]),
      lockCanvasSize: { height: 600, width: 800 },
    });
    await settle(map);

    expect(onFramed.mock.calls).toEqual([[[6, 45, 7, 46]]]);
  });

  test("settles the base map again for a switch to an itinerary whose failure is already held", async () => {
    // The host's data layer holds the failure of an itinerary it asked for before, so the switch
    // back to it never expects an itinerary: the configured id is all that changes, and the host
    // is still owed the settle it hears `not_found` from.
    const { config, engine, map, onFramed } = live({
      configuredItineraryId: null,
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);

    engine.configure({ ...config, configuredItineraryId: "gone" });
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith(null);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: true,
      itineraryId: null,
    });
  });

  test("settles once per switch between itineraries whose failures are held, and once more for the base map alone", async () => {
    const { config, engine, map, onFramed } = live({
      configuredItineraryId: null,
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);

    for (const [switches, configuredItineraryId] of ["gone", "gone-too", "gone", null].entries()) {
      engine.configure({ ...config, configuredItineraryId });
      // The same id handed over again, as every render does, is no switch.
      engine.configure({ ...config, configuredItineraryId });
      await settle(map);

      expect(onFramed).toHaveBeenCalledTimes(switches + 2);
    }
  });

  test("settles once for two switches that share one paint", async () => {
    const { config, engine, map, onFramed } = live({
      configuredItineraryId: null,
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);

    engine.configure({ ...config, configuredItineraryId: "gone" });
    engine.configure({ ...config, configuredItineraryId: "gone-too" });
    await settle(map);

    expect(map.waits()).toBe(0);
    expect(onFramed).toHaveBeenCalledTimes(2);
  });

  test("settles for the next subscriber a switch to a held failure made while parked", async () => {
    const { config, engine, map, onFramed, release } = live({
      configuredItineraryId: null,
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);
    release();

    engine.configure({ ...config, configuredItineraryId: "gone" });
    engine.subscribe(() => undefined);
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
  });

  test("settles once for a switch whose itinerary is expected and then fails, its id stated", async () => {
    const { config, engine, map, onFramed } = live({
      configuredItineraryId: null,
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);

    engine.configure({ ...config, configuredItineraryId: "gone", expectsItinerary: true });
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);

    engine.configure({ ...config, configuredItineraryId: "gone", expectsItinerary: false });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(2);
  });

  test("owes the id's change and an expectation that rises after it a settle each", async () => {
    // A data layer that shows the failure it holds and then fetches again states one switch in
    // one configure after another: the id first, the expectation next. The id's change starts
    // the base map's settle, so the expectation that rises after it is a wait of its own, owed
    // a settle at its end. Raised in the configure that brings the id, it shares the id's
    // settle (the case above).
    for (const paintsBeforeTheFetch of [false, true]) {
      const { config, engine, map, onFramed } = live({
        configuredItineraryId: null,
        expectsItinerary: false,
        itinerary: null,
      });
      await settle(map);

      engine.configure({ ...config, configuredItineraryId: "gone" });
      if (paintsBeforeTheFetch) {
        await settle(map);
      }
      engine.configure({ ...config, configuredItineraryId: "gone", expectsItinerary: true });
      await settle(map);

      // The id's change is reported on the base map, the fetch under way by then or not.
      expect(onFramed).toHaveBeenCalledTimes(2);
      expect(map.waits()).toBe(0);

      engine.configure({ ...config, configuredItineraryId: "gone", expectsItinerary: false });
      await settle(map);

      expect(onFramed.mock.calls).toEqual([[null], [null], [null]]);
      expect(map.waits()).toBe(0);
    }
  });

  test("settles nothing for a configured id that changes under an active itinerary", async () => {
    // The store still holds the outgoing itinerary at the render that brings the new id. The
    // switch is answered when the active itinerary changes, as it is with no id stated.
    const { config, engine, fit, map, onFramed } = live({ configuredItineraryId: "itin-1" });
    await settle(map);

    engine.configure({ ...config, configuredItineraryId: "itin-2" });
    await settle(map);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);

    engine.configure({ ...config, configuredItineraryId: "itin-2", itinerary: null });
    engine.configure({
      ...config,
      configuredItineraryId: "itin-2",
      itinerary: itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]),
    });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 8, 47]);
  });

  test("reads no switch off an id stated for the first time, or left out again", async () => {
    const { config, engine, map, onFramed } = live({ expectsItinerary: false, itinerary: null });
    await settle(map);

    engine.configure({ ...config, configuredItineraryId: "gone" });
    await settle(map);
    engine.configure(config);
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
  });
});

describe("the constraints", () => {
  test("lower the zoom floor to the framing's zoom, and lock to the framed extent", () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 } });
    live({}, map);

    const padding = embedFitPadding(allSections, null);
    expect(map.constraints).toEqual([
      {
        maxBounds: paddedMaxBounds(boundsWithPixelPadding([6, 45, 7, 46], padding, 5, 45.5)),
        maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
        minZoom: 5,
      },
    ]);
  });

  test("size the lock from the view the framing shows once the canvas is measured", () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 8 } });
    live({ canvasSize: { height: 500, width: 1000 } }, map);

    expect(map.constraints[0]?.maxBounds).toEqual(
      paddedMaxBounds(
        boundsWithPixelPadding(
          [6.5, 45.5, 6.5, 45.5],
          { bottom: 250, left: 500, right: 500, top: 250 },
          8,
          45.5,
        ),
      ),
    );
  });

  test("lock a settled framing again from a canvas that changes size, without fitting again", async () => {
    // The lock holds the view the framing shows on the canvas it was sized for. A canvas that
    // grows shows more ground at the same camera, and a lock narrower than the canvas makes the
    // renderer zoom in: the lock follows the canvas, and the camera is left where the reader
    // has it.
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live(
      { canvasSize: { height: 300, width: 480 } },
      map,
    );
    await settle(map);
    expect(map.constraints).toHaveLength(1);

    const grown = { height: 900, width: 1400 };
    engine.configure({ ...config, canvasSize: grown });

    // The pan lock alone, sized from the same framing camera on the new canvas.
    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual({ maxBounds: paddedMaxBounds(shownBy(camera, grown)) });

    // Once per size: the same canvas handed over again locks nothing again.
    engine.configure({ ...config, canvasSize: { ...grown } });
    expect(map.constraints).toHaveLength(2);

    await settle(map);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("keep the lock of the larger canvas when the canvas shrinks", async () => {
    // A new size is handed over before the renderer resizes, and the renderer keeps the canvas
    // it still holds inside the lock: tightened to the smaller canvas, the lock would be narrower
    // than that canvas, and the renderer would zoom in.
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 8 } });
    const { config, engine } = live({ canvasSize: { height: 900, width: 1400 } }, map);
    await settle(map);

    engine.configure({ ...config, canvasSize: { height: 300, width: 480 } });

    expect(map.constraints).toHaveLength(1);
  });

  test("size the lock for the widest and the tallest canvas since the framing", async () => {
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const map = mapDouble({ camera });
    const { config, engine } = live({ canvasSize: { height: 800, width: 480 } }, map);
    await settle(map);

    // A frame turned on its side: wider, and shorter.
    engine.configure({ ...config, canvasSize: { height: 480, width: 800 } });

    expect(map.constraints.at(-1)).toEqual({
      maxBounds: paddedMaxBounds(shownBy(camera, { height: 800, width: 800 })),
    });
  });

  test("lock a settled framing from the canvas once it is measured", async () => {
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const map = mapDouble({ camera });
    const { config, engine } = live({}, map);
    await settle(map);

    const canvasSize = { height: 500, width: 1000 };
    engine.configure({ ...config, canvasSize });

    expect(map.constraints.at(-1)).toEqual({
      maxBounds: paddedMaxBounds(shownBy(camera, canvasSize)),
    });
  });

  test("keep the lock when a measured canvas reads unmeasured again", async () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 8 } });
    const { config, engine } = live({ canvasSize: { height: 300, width: 480 } }, map);
    await settle(map);

    engine.configure({ ...config, canvasSize: null });
    engine.configure({ ...config, canvasSize: { height: 0, width: 0 } });

    expect(map.constraints).toHaveLength(1);
  });

  test("lock a settled publisher's view again from a canvas that changes size", async () => {
    const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
    const map = mapDouble({ hadInitialViewHash: true, viewport });
    const { config, engine, onFramed } = live({ canvasSize: { height: 300, width: 480 } }, map);
    await settle(map);

    const grown = { height: 900, width: 1400 };
    engine.configure({ ...config, canvasSize: grown });

    const shown = shownBy(viewport, grown);
    expect(map.constraints.at(-1)).toEqual({
      maxBounds: paddedMaxBounds([
        Math.min(6, shown[0]),
        Math.min(45, shown[1]),
        Math.max(7, shown[2]),
        Math.max(46, shown[3]),
      ]),
    });
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("widen the outgoing framing's lock from a canvas that grows while the next itinerary loads", async () => {
    // Under a publisher's own view no fit follows the load, so a camera the renderer zoomed in
    // while the outgoing lock stood too narrow would stay zoomed in for good.
    const viewport: MapViewport = { center: [6.5, 45.5], zoom: 9 };
    const map = mapDouble({ hadInitialViewHash: true, viewport });
    const { config, engine, onFramed } = live({ canvasSize: { height: 300, width: 480 } }, map);
    await settle(map);
    const applied = map.constraints.length;

    // The switch clears the outgoing itinerary; the next one's detail is still loading.
    engine.configure({ ...config, itinerary: null });
    expect(map.constraints).toHaveLength(applied);

    const grown = { height: 900, width: 1400 };
    engine.configure({ ...config, canvasSize: grown, itinerary: null });

    const shown = shownBy(viewport, grown);
    expect(map.constraints).toHaveLength(applied + 1);
    expect(map.constraints.at(-1)).toEqual({
      maxBounds: paddedMaxBounds([
        Math.min(6, shown[0]),
        Math.min(45, shown[1]),
        Math.max(7, shown[2]),
        Math.max(46, shown[3]),
      ]),
    });

    // Once per size, and nothing settles: the view is still waiting for its itinerary.
    engine.configure({ ...config, canvasSize: { ...grown }, itinerary: null });
    expect(map.constraints).toHaveLength(applied + 1);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("widen the outgoing lock alone while the next itinerary loads, so the lowered zoom floor stays", async () => {
    // A short viewport framed the route at zoom 5, under an organization floor of 9. The lock
    // follows the canvas through the load, and the floor the framing lowered is not restated.
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 5 };
    const map = mapDouble({ camera });
    const { config, engine, fit } = live({ canvasSize: { height: 300, width: 480 } }, map);
    await settle(map);
    expect(map.constraints).toHaveLength(1);
    expect(map.constraints[0]?.minZoom).toBe(5);

    const grown = { height: 900, width: 1400 };
    engine.configure({ ...config, canvasSize: grown, itinerary: null });

    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual({ maxBounds: paddedMaxBounds(shownBy(camera, grown)) });
    expect(fit).toHaveBeenCalledTimes(1);
  });

  test("leave the outgoing lock as it is for a canvas that shrinks while the next itinerary loads", async () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 8 } });
    const { config, engine } = live({ canvasSize: { height: 900, width: 1400 } }, map);
    await settle(map);

    engine.configure({ ...config, canvasSize: { height: 300, width: 480 }, itinerary: null });

    expect(map.constraints).toHaveLength(1);
  });

  test("lock again, for the next subscriber, from a canvas that changed size while parked", async () => {
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const map = mapDouble({ camera });
    const { config, engine, fit, release } = live({ canvasSize: { height: 300, width: 480 } }, map);
    await settle(map);
    release();

    const grown = { height: 900, width: 1400 };
    engine.configure({ ...config, canvasSize: grown });
    expect(map.constraints).toHaveLength(1);

    engine.subscribe(() => undefined);

    expect(map.constraints.at(-1)).toEqual({ maxBounds: paddedMaxBounds(shownBy(camera, grown)) });
    expect(fit).toHaveBeenCalledTimes(1);
  });

  test("apply the zoom range once while the itinerary loads, however a host's two sizes change", () => {
    // Nothing stands on the map but the range, which reads no canvas: a resize decides the same
    // constraints again, and the same constraints are not written again.
    const small = { height: 300, width: 480 };
    const grown = { height: 900, width: 1400 };
    const { config, engine, map } = live({
      canvasSize: small,
      itinerary: null,
      lockCanvasSize: small,
    });

    engine.configure({ ...config, canvasSize: small, itinerary: null, lockCanvasSize: grown });
    engine.configure({ ...config, canvasSize: grown, itinerary: null, lockCanvasSize: grown });

    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
  });

  test("apply the zoom range once for the base map alone, however its canvas changes", async () => {
    const base = { expectsItinerary: false, itinerary: null };
    const { config, engine, map, onFramed } = live({ ...base, canvasSize: null });

    engine.configure({ ...config, ...base, canvasSize: { height: 300, width: 480 } });
    await settle(map);
    engine.configure({ ...config, ...base, canvasSize: { height: 900, width: 1400 } });

    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("write a lock again once the base map released it, though the route is the same", async () => {
    // What was applied last is the release, so the same lock is news to the map.
    const { config, engine, map } = live();
    await settle(map);
    engine.configure({ ...config, expectsItinerary: false, itinerary: null });
    await settle(map);
    expect(map.constraints.at(-1)).toMatchObject({ maxBounds: null });

    engine.configure({ ...config });

    expect(map.constraints).toHaveLength(3);
    expect(map.constraints.at(-1)).toEqual(map.constraints[0]);
  });

  test("apply a zoom range that arrives after the settle, at the floor the framing lowered, and fit nothing again", async () => {
    // The organization's settings land after the view: the ceiling the tile API refuses past
    // has to reach the map without the camera being pulled back to the route.
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 } });
    const { config, engine, fit, onFramed } = live({ zoomRange: {} }, map);
    await settle(map);
    expect(map.constraints).toHaveLength(1);
    expect(map.constraints[0]).not.toHaveProperty("maxZoom");

    engine.configure({ ...config, zoomRange: orgZoomRange });

    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual({
      maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
      minZoom: 5,
    });
    await settle(map);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("apply a zoom range that changes after the settle, and keep the organization's floor under a roomy framing", async () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 12 } });
    const { config, engine, fit } = live({}, map);
    await settle(map);

    const wider = { zoomMax: 16, zoomMin: 7 };
    engine.configure({ ...config, zoomRange: wider });
    // The same range, stated again by the next render, is written once.
    engine.configure({ ...config, zoomRange: { ...wider } });

    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual(effectiveZoomBounds(wider));
    expect(fit).toHaveBeenCalledTimes(1);
  });

  test("apply a changed zoom range with the lock of a canvas that grew, in the order range then lock", async () => {
    const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };
    const map = mapDouble({ camera });
    const { config, engine } = live({ canvasSize: { height: 300, width: 480 } }, map);
    await settle(map);

    const grown = { height: 900, width: 1400 };
    const wider = { zoomMax: 16, zoomMin: 7 };
    engine.configure({ ...config, canvasSize: grown, zoomRange: wider });

    expect(map.constraints.slice(1)).toEqual([
      effectiveZoomBounds(wider),
      { maxBounds: paddedMaxBounds(shownBy(camera, grown)) },
    ]);
  });

  test("apply a zoom range that changes under a settled publisher's view", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { config, engine, fit, onFramed } = live({ zoomRange: {} }, map);
    await settle(map);

    engine.configure({ ...config, zoomRange: orgZoomRange });

    expect(map.constraints.at(-1)).toEqual(effectiveZoomBounds(orgZoomRange));
    expect(fit).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("apply a zoom range that changes while the next itinerary loads, at the floor the outgoing framing lowered", async () => {
    const map = mapDouble({ camera: { center: [6.5, 45.5], zoom: 5 } });
    const { config, engine } = live({}, map);
    await settle(map);

    const wider = { zoomMax: 16, zoomMin: 7 };
    engine.configure({ ...config, itinerary: null, zoomRange: wider });

    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual({
      maxZoom: effectiveZoomBounds(wider).maxZoom,
      minZoom: 5,
    });
  });

  test("release the zoom range on the map when a later configuration states none, over the framing that stands", async () => {
    const { config, engine, fit, map } = live();
    await settle(map);

    engine.configure({ ...config, zoomRange: {} });

    // A null for each end hands the map back its own window. The pan lock stays, and no fit runs.
    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual({ maxZoom: null, minZoom: null });
    expect(fit).toHaveBeenCalledTimes(1);
  });

  test("release the zoom range once, however often the configuration states none again", async () => {
    const { config, engine, map } = live();
    await settle(map);

    engine.configure({ ...config, zoomRange: {} });
    engine.configure({ ...config, measuredPanelHeight: 120, zoomRange: {} });
    engine.configure({ ...config, zoomRange: { zoomMax: 14 } });

    expect(map.constraints).toHaveLength(2);
  });

  test("release the zoom range of the base map alone when the configuration states none", () => {
    const { config, engine, map } = live({ expectsItinerary: false, itinerary: null });
    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);

    engine.configure({ ...config, zoomRange: {} });

    expect(map.constraints.at(-1)).toEqual({ maxZoom: null, minZoom: null });
  });

  test("release the zoom range while the next itinerary loads, and with the framing of the one that arrives", async () => {
    const loading = live({ itinerary: null });
    expect(loading.map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);

    loading.engine.configure({ ...loading.config, zoomRange: {} });

    expect(loading.map.constraints.at(-1)).toEqual({ maxZoom: null, minZoom: null });

    // The itinerary arrives under no range: its framing states the lock, and the range stays
    // released, which is not written twice.
    loading.engine.configure({
      ...loading.config,
      itinerary: itineraryWith("itin-1", [lineSegment("seg-a")]),
      zoomRange: {},
    });

    const last = loading.map.constraints.at(-1);
    expect(last?.maxBounds).toBeDefined();
    expect(last?.maxZoom).toBeUndefined();
    expect(last?.minZoom).toBeUndefined();
  });

  test("apply a range stated again after a release", async () => {
    const { config, engine, map } = live();
    await settle(map);
    engine.configure({ ...config, zoomRange: {} });

    engine.configure({ ...config, zoomRange: orgZoomRange });

    expect(map.constraints.at(-1)).toMatchObject(effectiveZoomBounds(orgZoomRange));
  });

  test("release nothing on a map no range was ever written to", async () => {
    const { config, engine, map } = live({ zoomRange: {} });
    await settle(map);
    const written = map.constraints.length;

    engine.configure({ ...config, measuredPanelHeight: 120, zoomRange: {} });

    expect(map.constraints).toHaveLength(written);
    for (const constraints of map.constraints) {
      expect(constraints.maxZoom).toBeUndefined();
      expect(constraints.minZoom).toBeUndefined();
    }
  });

  test("leave out the lock for an itinerary with no boundable geometry, which is still fitted", () => {
    const empty = emptySegment("seg-empty");
    const { fit, map } = live({ itinerary: itineraryWith("itin-1", [empty]) });

    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
  });

  test("apply nothing when the organization states no zoom range and there is nothing to lock to", () => {
    const { map } = live({ expectsItinerary: false, itinerary: null, zoomRange: {} });

    expect(map.constraints).toEqual([]);
  });
});

describe("a canvas the renderer has yet to resize to", () => {
  /** The frame a case opens in. */
  const small = { height: 300, width: 480 };

  /** The frame it grows to: laid out by the page first, and held by the renderer later. */
  const grown = { height: 900, width: 1400 };

  /** The camera the double's fit lands on, whatever the canvas. */
  const camera: MapViewport = { center: [6.5, 45.5], zoom: 8 };

  test("widens the lock of a fit on its way from the lock's size, and fits nothing again", () => {
    // The renderer keeps its canvas inside the lock as it resizes, so the lock is sized for the
    // grown canvas before the renderer reads it, while the fit asked for on the earlier canvas
    // is still on its way.
    const map = mapDouble({ camera });
    const { config, engine, fit } = live({ canvasSize: small }, map);
    expect(map.constraints).toHaveLength(1);

    engine.configure({ ...config, lockCanvasSize: grown });

    expect(map.constraints).toHaveLength(2);
    expect(map.constraints[1]).toEqual({ maxBounds: paddedMaxBounds(shownBy(camera, grown)) });
    expect(fit).toHaveBeenCalledTimes(1);

    // Once per size.
    engine.configure({ ...config, lockCanvasSize: { ...grown } });
    expect(map.constraints).toHaveLength(2);
  });

  test("settles nothing on a fit that paints mid-resize, and settles on the fit of the resized canvas", async () => {
    // The fit framed the canvas the renderer held when it was asked for. The page has laid out
    // another since, so its paint is no view to lift the cover on: the framing runs again once
    // the renderer has resized, and that fit is the one reported.
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize: small }, map);

    engine.configure({ ...config, lockCanvasSize: grown });
    await settle(map);

    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-1",
    });
    expect(fit).toHaveBeenCalledTimes(1);

    // The renderer has resized: the size a fit frames catches up.
    engine.configure({ ...config, canvasSize: grown, lockCanvasSize: grown });

    expect(fit).toHaveBeenCalledTimes(2);
    // The lock was widened for the grown canvas while the renderer resized and the range has not
    // moved, so the framing of the resized canvas decides what already stands and writes nothing.
    expect(map.constraints).toEqual([
      {
        maxBounds: paddedMaxBounds(shownBy(camera, small)),
        maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
        minZoom: 8,
      },
      { maxBounds: paddedMaxBounds(shownBy(camera, grown)) },
    ]);

    await settle(map);

    expect(onFramed.mock.calls).toEqual([[[6, 45, 7, 46]]]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 7, 46],
      collectionId: null,
      framed: true,
      itineraryId: "itin-1",
    });
  });

  test("fits once for a burst of sizes, on the canvas the renderer ends on", async () => {
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize: small }, map);
    const steps = [{ height: 500, width: 800 }, { height: 700, width: 1100 }, grown];

    for (const lockCanvasSize of steps) {
      engine.configure({ ...config, lockCanvasSize });
      // A paint lands between two steps, the first fit's among them.
      await settle(map);
    }
    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).not.toHaveBeenCalled();

    engine.configure({ ...config, canvasSize: grown, lockCanvasSize: grown });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("starts no fit for an itinerary that arrives mid-resize, and frames it once the renderer has resized", () => {
    const map = mapDouble({ camera });
    const { config, engine, fit } = live({ canvasSize: small, itinerary: null }, map);
    const itinerary = itineraryWith("itin-1", [lineSegment("seg-a")]);

    engine.configure({ ...config, itinerary, lockCanvasSize: grown });

    expect(fit).not.toHaveBeenCalled();
    expect(map.constraints.some((applied) => applied.maxBounds !== undefined)).toBe(false);

    engine.configure({ ...config, canvasSize: grown, itinerary, lockCanvasSize: grown });

    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints.at(-1)?.maxBounds).toEqual(paddedMaxBounds(shownBy(camera, grown)));
  });

  test("fits again when the canvas returns to the size the fit framed", async () => {
    // The page went to another size and back while the fit was on its way. The renderer may
    // have followed it there, so the fit that painted meanwhile is not trusted: one more frames
    // the canvas the two sizes agree on.
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize: small }, map);

    engine.configure({ ...config, lockCanvasSize: grown });
    await settle(map);
    engine.configure({ ...config, lockCanvasSize: small });

    expect(fit).toHaveBeenCalledTimes(2);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("drops the fit of an itinerary switched away from mid-resize, and frames the next one once the renderer has resized", async () => {
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize: small }, map);
    const next = itineraryWith("itin-2", [lineSegment("seg-b", [8, 47])]);

    engine.configure({ ...config, itinerary: next, lockCanvasSize: grown });
    expect(fit).toHaveBeenCalledTimes(1);
    // The outgoing lock still follows the canvas, until the next framing replaces it.
    expect(map.constraints.at(-1)).toEqual({ maxBounds: paddedMaxBounds(shownBy(camera, grown)) });

    await settle(map);
    expect(onFramed).not.toHaveBeenCalled();

    engine.configure({ ...config, canvasSize: grown, itinerary: next, lockCanvasSize: grown });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(onFramed.mock.calls).toEqual([[[6, 45, 8, 47]]]);
  });

  test("frames again, for the next subscriber, a fit that painted mid-resize before the engine parked", async () => {
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed, release } = live({ canvasSize: small }, map);

    engine.configure({ ...config, lockCanvasSize: grown });
    await settle(map);
    release();
    engine.configure({ ...config, canvasSize: grown, lockCanvasSize: grown });
    expect(fit).toHaveBeenCalledTimes(1);

    engine.subscribe(() => undefined);
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("waits for no renderer under a publisher's view, and locks it for the larger of the two sizes", async () => {
    // No fit runs under a publisher's own view, so nothing reads the renderer's canvas: the lock
    // is sized for the canvas the page laid out, and the view settles on the map's next paint.
    const viewport: MapViewport = { center: [6.5, 45.5], zoom: 7 };
    const map = mapDouble({ hadInitialViewHash: true, viewport });
    const { onFramed } = live({ canvasSize: small, lockCanvasSize: grown }, map);

    const shown = shownBy(viewport, grown);
    expect(map.constraints[0]?.maxBounds).toEqual(
      paddedMaxBounds([
        Math.min(6, shown[0]),
        Math.min(45, shown[1]),
        Math.max(7, shown[2]),
        Math.max(46, shown[3]),
      ]),
    );

    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("widens a settled framing's lock from the lock's size, for the widest and the tallest of the two", async () => {
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live(
      { canvasSize: { height: 800, width: 480 } },
      map,
    );
    await settle(map);

    // A frame turned on its side, which the renderer has yet to follow.
    engine.configure({ ...config, lockCanvasSize: { height: 480, width: 800 } });

    expect(map.constraints.at(-1)).toEqual({
      maxBounds: paddedMaxBounds(shownBy(camera, { height: 800, width: 800 })),
    });

    // The renderer follows: nothing is left to widen, and the settled view is left alone.
    const applied = map.constraints.length;
    engine.configure({
      ...config,
      canvasSize: { height: 480, width: 800 },
      lockCanvasSize: { height: 480, width: 800 },
    });
    await settle(map);

    expect(map.constraints).toHaveLength(applied);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("widens a settled framing's lock for the size a fit frames when it is the larger of the two", async () => {
    // The lock covers the wider and the taller of the two sizes, whichever one states them: a
    // host that hands the renderer's canvas over ahead of the page's is locked for it too.
    const map = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live(
      { canvasSize: small, lockCanvasSize: small },
      map,
    );
    await settle(map);
    const applied = map.constraints.length;

    engine.configure({ ...config, canvasSize: grown, lockCanvasSize: small });

    expect(map.constraints).toHaveLength(applied + 1);
    expect(map.constraints.at(-1)).toEqual({ maxBounds: paddedMaxBounds(shownBy(camera, grown)) });
    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("applies the zoom range at once on a client nothing stands on, set mid-resize with its itinerary active", () => {
    // No fit starts while the renderer has yet to resize, and for a host whose two sizes never
    // agree none ever does. The organization's zoom range reads no canvas, so it does not wait
    // with the fit: it is on the client from the first step, as it is while an itinerary loads.
    const map = mapDouble({ camera });
    const { config, engine, fit } = live({ canvasSize: small, lockCanvasSize: grown }, map);

    expect(fit).not.toHaveBeenCalled();
    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);

    // The framing that ends the wait replaces it, with the floor the fit lowers and the lock.
    engine.configure({ ...config, canvasSize: grown, lockCanvasSize: grown });

    expect(fit).toHaveBeenCalledTimes(1);
    expect(map.constraints.at(-1)).toEqual({
      maxBounds: paddedMaxBounds(shownBy(camera, grown)),
      maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
      minZoom: 8,
    });
  });

  test("applies the zoom range at once on a client replaced mid-resize, and frames it once the renderer has resized", async () => {
    const first = mapDouble({ camera });
    const second = mapDouble({ camera });
    const { config, engine, fit, onFramed } = live({ canvasSize: small }, first);

    engine.configure({ ...config, client: second.client, lockCanvasSize: grown });

    expect(second.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
    expect(fit).toHaveBeenCalledTimes(1);

    // The fit asked for on the replaced client settles nothing.
    await settle(first);
    await settle(second);
    expect(onFramed).not.toHaveBeenCalled();

    engine.configure({
      ...config,
      canvasSize: grown,
      client: second.client,
      lockCanvasSize: grown,
    });
    await settle(second);

    expect(fit).toHaveBeenCalledTimes(2);
    expect(second.constraints.at(-1)?.maxBounds).toEqual(paddedMaxBounds(shownBy(camera, grown)));
    expect(onFramed).toHaveBeenCalledTimes(1);
  });

  test("waits for nothing while the lock's size measures nothing", async () => {
    for (const lockCanvasSize of [
      null,
      { height: 0, width: 0 },
      { height: Number.NaN, width: 480 },
    ]) {
      const map = mapDouble({ camera });
      const { fit, onFramed } = live({ canvasSize: small, lockCanvasSize }, map);
      await settle(map);

      expect(fit).toHaveBeenCalledTimes(1);
      expect(onFramed).toHaveBeenCalledTimes(1);
      expect(map.constraints[0]?.maxBounds).toEqual(paddedMaxBounds(shownBy(camera, small)));
    }
  });

  test("starts no fit on an unmeasured canvas the page has already laid out, until the renderer holds it", () => {
    const map = mapDouble({ camera });
    const { config, engine, fit } = live({ canvasSize: null, lockCanvasSize: small }, map);
    expect(fit).not.toHaveBeenCalled();

    engine.configure({ ...config, canvasSize: small, lockCanvasSize: small });

    expect(fit).toHaveBeenCalledTimes(1);
  });
});

describe("a collection", () => {
  /** The collection every case frames, spanning more ground than the suite's itinerary. */
  const collection: EmbedFramingCollection = { bounds: [6, 45, 8, 47], id: "col-1" };

  /** A fit of the collection's box, recorded as the bus would be asked for it. */
  const fitCollectionSpy = () =>
    vi.fn(async (_bounds: BoundingBox, _padding: FitBoundsPadding, _maxZoom: number) => undefined);

  /**
   * framingCollection is the configuration of an embed of a collection alone: no itinerary is
   * configured, and the collection's extent has answered.
   */
  const framingCollection = (overrides: Partial<EmbedFramingConfig> = {}) => {
    const fitCollection = fitCollectionSpy();

    return {
      fitCollection,
      overrides: {
        collection,
        expectsItinerary: false,
        fitCollection,
        itinerary: null,
        ...overrides,
      } satisfies Partial<EmbedFramingConfig>,
    };
  };

  test("is framed through its own fit, with the itinerary's padding and ceiling, and settles on its extent", async () => {
    const { fitCollection, overrides } = framingCollection();
    const { engine, fit, map, onFramed } = live(overrides);

    expect(fit).not.toHaveBeenCalled();
    expect(fitCollection).toHaveBeenCalledTimes(1);
    expect(fitCollection).toHaveBeenCalledWith(
      [6, 45, 8, 47],
      embedFitPadding(allSections, null),
      ITINERARY_FIT_MAX_ZOOM,
    );
    expect(onFramed).not.toHaveBeenCalled();

    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 8, 47]);
    expect(engine.getSnapshot()).toEqual({
      bounds: [6, 45, 8, 47],
      collectionId: "col-1",
      framed: true,
      itineraryId: null,
    });
  });

  test("lowers the zoom floor to its framing's zoom, and locks to the framed extent", () => {
    const map = mapDouble({ camera: { center: [7, 46], zoom: 6 } });
    const { overrides } = framingCollection();
    live(overrides, map);

    const padding = embedFitPadding(allSections, null);
    expect(map.constraints).toEqual([
      {
        maxBounds: paddedMaxBounds(boundsWithPixelPadding([6, 45, 8, 47], padding, 6, 46)),
        maxZoom: effectiveZoomBounds(orgZoomRange).maxZoom,
        minZoom: 6,
      },
    ]);
  });

  test("is framed once: the same collection stated afresh, or its extent answered again after the settle, frames nothing again", async () => {
    const { fitCollection, overrides } = framingCollection();
    const { config, engine, map, onFramed } = live(overrides);

    // A host that builds the collection on every render states it by value.
    engine.configure({ ...config, collection: { bounds: [6, 45, 8, 47], id: "col-1" } });
    await settle(map);
    engine.configure({ ...config, collection: { bounds: [5, 44, 9, 48], id: "col-1" } });
    await settle(map);

    expect(fitCollection).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ bounds: [6, 45, 8, 47], collectionId: "col-1" });
  });

  test("frames again with an extent answered before the settle, and settles once, on the final framing", async () => {
    const { fitCollection, overrides } = framingCollection();
    const { config, engine, map, onFramed } = live(overrides);

    engine.configure({ ...config, collection: { bounds: [5, 44, 9, 48], id: "col-1" } });
    await settle(map);

    expect(fitCollection).toHaveBeenCalledTimes(2);
    expect(fitCollection).toHaveBeenLastCalledWith(
      [5, 44, 9, 48],
      embedFitPadding(allSections, null),
      ITINERARY_FIT_MAX_ZOOM,
    );
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([5, 44, 9, 48]);
  });

  test("waits for a collection whose specification has not answered, and frames it once it does", async () => {
    const { fitCollection, overrides } = framingCollection({
      collection: null,
      expectsCollection: true,
    });
    const { config, engine, map, onFramed } = live(overrides);
    await settle(map);

    // The zoom range alone, and no settle: the cover waits for the collection.
    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
    expect(fitCollection).not.toHaveBeenCalled();
    expect(onFramed).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: null,
    });

    engine.configure({ ...config, collection, expectsCollection: false });
    await settle(map);

    expect(fitCollection).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 8, 47]);
  });

  test.each([
    ["answers no extent", { collection: null, expectsCollection: false }],
    ["fails to load", { expectsCollection: false }],
  ])("settles the base map when its specification %s", async (_, answer) => {
    const { fitCollection, overrides } = framingCollection({
      collection: null,
      expectsCollection: true,
    });
    const { config, engine, map, onFramed } = live(overrides);
    await settle(map);

    engine.configure({ ...config, ...answer });
    await settle(map);

    expect(fitCollection).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith(null);
    expect(map.constraints).toEqual([effectiveZoomBounds(orgZoomRange)]);
    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: true,
      itineraryId: null,
    });
  });

  test("settles the base map again for a collection expected after the base map settled that never comes", async () => {
    const { fitCollection, overrides } = framingCollection({ collection: null });
    const { config, engine, map, onFramed } = live(overrides);
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);

    engine.configure({ ...config, expectsCollection: true });
    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);

    engine.configure({ ...config, expectsCollection: false });
    await settle(map);

    expect(fitCollection).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith(null);
  });

  test("gives way to an itinerary, active or expected", async () => {
    const active = framingCollection({ itinerary: itineraryWith("itin-1", [lineSegment("a")]) });
    const framed = live(active.overrides);
    await settle(framed.map);

    expect(active.fitCollection).not.toHaveBeenCalled();
    expect(framed.fit).toHaveBeenCalledTimes(1);
    expect(framed.onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
    expect(framed.engine.getSnapshot()).toMatchObject({
      collectionId: null,
      itineraryId: "itin-1",
    });

    // While the itinerary loads, nothing is framed and nothing settles: the cover waits for it.
    const expected = framingCollection({ expectsItinerary: true });
    const waiting = live(expected.overrides);
    await settle(waiting.map);

    expect(expected.fitCollection).not.toHaveBeenCalled();
    expect(waiting.fit).not.toHaveBeenCalled();
    expect(waiting.onFramed).not.toHaveBeenCalled();
  });

  test("frames the itinerary a collection embed switches to, and the collection again when it switches back", async () => {
    const { fitCollection, overrides } = framingCollection();
    const { config, engine, fit, map, onFramed } = live(overrides);
    await settle(map);

    // The host switches to an itinerary: the collection's lock stands while it loads.
    engine.configure({ ...config, expectsItinerary: true });
    expect(engine.getSnapshot()).toMatchObject({ collectionId: null, framed: false });
    const itinerary = itineraryWith("itin-1", [lineSegment("a")]);
    engine.configure({ ...config, expectsItinerary: true, itinerary });
    await settle(map);

    expect(fit).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 7, 46]);

    // And back to the collection alone, which is a content of its own, framed in its turn.
    engine.configure({ ...config, expectsItinerary: false, itinerary: null });
    expect(engine.getSnapshot()).toMatchObject({ collectionId: "col-1", framed: false });
    await settle(map);

    expect(fitCollection).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenCalledTimes(3);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 8, 47]);
    expect(engine.getSnapshot()).toMatchObject({ collectionId: "col-1", framed: true });
  });

  test("frames another collection in its turn, and reports it on its own extent", async () => {
    const { fitCollection, overrides } = framingCollection();
    const { config, engine, map, onFramed } = live(overrides);
    await settle(map);

    engine.configure({ ...config, collection: { bounds: [10, 50, 11, 51], id: "col-2" } });
    expect(engine.getSnapshot()).toMatchObject({ collectionId: "col-2", framed: false });
    await settle(map);

    expect(fitCollection).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith([10, 50, 11, 51]);
    expect(engine.getSnapshot()).toMatchObject({ collectionId: "col-2", framed: true });
  });

  test("drops the settle of a collection an itinerary replaced before it painted", async () => {
    const { overrides } = framingCollection();
    const { config, engine, map, onFramed } = live(overrides);

    engine.configure({ ...config, itinerary: itineraryWith("itin-1", [lineSegment("a")]) });
    await settle(map);

    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 7, 46]);
  });

  test("defers to a publisher's own view: no fit, the collection's lock, and its extent on the first paint", async () => {
    const map = mapDouble({ camera: { center: [7, 46], zoom: 6 }, hadInitialViewHash: true });
    const { fitCollection, overrides } = framingCollection();
    const { fit, onFramed } = live(overrides, map);

    expect(fit).not.toHaveBeenCalled();
    expect(fitCollection).not.toHaveBeenCalled();
    expect(map.constraints).toEqual([
      { ...effectiveZoomBounds(orgZoomRange), maxBounds: paddedMaxBounds([6, 45, 8, 47]) },
    ]);

    await settle(map);
    expect(onFramed).toHaveBeenCalledTimes(1);
    expect(onFramed).toHaveBeenCalledWith([6, 45, 8, 47]);
  });

  test("settles a publisher's view on the base map while the collection's specification has not answered, and on the collection once it has", async () => {
    const map = mapDouble({ hadInitialViewHash: true });
    const { fitCollection, overrides } = framingCollection({
      collection: null,
      expectsCollection: true,
    });
    const { config, engine, onFramed } = live(overrides, map);
    await settle(map);
    expect(onFramed).toHaveBeenCalledWith(null);

    engine.configure({ ...config, collection, expectsCollection: false });
    await settle(map);

    expect(fitCollection).not.toHaveBeenCalled();
    expect(onFramed).toHaveBeenCalledTimes(2);
    expect(onFramed).toHaveBeenLastCalledWith([6, 45, 8, 47]);
  });

  test("is read only with the fit that frames it", async () => {
    const { engine, map, onFramed } = live({
      collection,
      expectsCollection: true,
      expectsItinerary: false,
      itinerary: null,
    });
    await settle(map);

    expect(onFramed).toHaveBeenCalledWith(null);
    expect(engine.getSnapshot()).toMatchObject({ collectionId: null, framed: true });
  });

  test("a fit of the collection that fails settles nothing and is not asked again", async () => {
    const fitCollection = vi.fn(async () => {
      throw new Error("refused");
    });
    const { config, engine, map, onFramed } = live({
      collection,
      expectsItinerary: false,
      fitCollection,
      itinerary: null,
    });
    await settle(map);
    engine.configure({ ...config });
    await settle(map);

    expect(fitCollection).toHaveBeenCalledTimes(1);
    expect(onFramed).not.toHaveBeenCalled();
  });
});

describe("a host callback that throws", () => {
  const fault = new Error("the host's own handler failed");

  test("is kept from the settle: the snapshot answers, the listeners hear, and its fault is raised apart", async () => {
    const surfaced = surfacedFaults();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    try {
      const onFramed = vi.fn(() => {
        throw fault;
      });
      const { engine, map } = rig({ onFramed });
      const listener = vi.fn();
      engine.subscribe(listener);

      await settle(map);
      await afterPendingWork();

      expect(onFramed).toHaveBeenCalledTimes(1);
      expect(engine.getSnapshot()).toMatchObject({ framed: true, itineraryId: "itin-1" });
      expect(listener).toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
      // A defect of the host's own program reaches the program, where dropping it would hide it.
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(fault);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  test("is kept from the settle of a view no fit moves, too", async () => {
    const surfaced = surfacedFaults();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    try {
      const onFramed = vi.fn(() => {
        throw fault;
      });
      const { engine, map } = live({ expectsItinerary: false, itinerary: null, onFramed });

      await settle(map);
      await afterPendingWork();

      expect(onFramed).toHaveBeenCalledTimes(1);
      expect(engine.getSnapshot()).toEqual({
        bounds: null,
        collectionId: null,
        framed: true,
        itineraryId: null,
      });
      expect(unhandled).not.toHaveBeenCalled();
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(fault);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("a listener that throws", () => {
  const fault = new Error("the listener broke");

  test("stops neither the settle nor the listeners after it, and its fault is raised apart", async () => {
    const surfaced = surfacedFaults();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    try {
      const { engine, map, onFramed } = rig();
      const after = vi.fn();
      engine.subscribe(() => {
        throw fault;
      });
      engine.subscribe(after);

      await settle(map);
      await afterPendingWork();

      expect(after).toHaveBeenCalledTimes(1);
      expect(onFramed).toHaveBeenCalledTimes(1);
      expect(engine.getSnapshot()).toMatchObject({ framed: true, itineraryId: "itin-1" });
      expect(unhandled).not.toHaveBeenCalled();
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(fault);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  test("leaves a configure that switches the itinerary to return, with the next framing started", () => {
    const surfaced = surfacedFaults();
    const { config, engine, fit } = rig();
    engine.subscribe(() => {
      throw fault;
    });

    expect(() => {
      engine.configure({ ...config, itinerary: itineraryWith("itin-2", [lineSegment("seg-b")]) });
    }).not.toThrow();

    expect(engine.getSnapshot()).toEqual({
      bounds: null,
      collectionId: null,
      framed: false,
      itineraryId: "itin-2",
    });
    expect(fit).toHaveBeenCalledTimes(2);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

// @vitest-environment happy-dom

import type { LineString } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { SegmentDraft } from "../rules/contract.js";
import {
  DIRECTION_FLOW_FPS,
  DirectionArrowLayer,
  DirectionFlowAnimator,
  flowDashSequence,
  flowLineBasePaint,
  lineFromSegmentDraft,
} from "./directionArrows.js";
import type { FrameScheduler } from "./frameLoop.js";

/**
 * FakeMap models the slice of the MapLibre map the direction overlay + animator
 * touch: a source registry whose geojson sources expose setData, a layer registry
 * honoring the remove-before-source ordering, a current zoom, and a setPaintProperty
 * spy so a test reads the dasharray writes the animator makes. Each layer record
 * carries its own min/maxzoom so the animator's zoom-range skip is observable.
 */
class FakeMap {
  readonly sources = new Map<string, { data: unknown; setData?: (data: unknown) => void }>();
  readonly layers = new Map<string, FakeLayer>();
  readonly setPaintProperty = vi.fn();
  zoom = 14;
  addSourceCalls = 0;
  addLayerCalls = 0;

  getSource(id: string): unknown {
    return this.sources.get(id);
  }

  addSource(id: string, source: { data: unknown; type: string }): void {
    this.addSourceCalls += 1;
    const stored = source as { data: unknown; setData?: (data: unknown) => void };
    stored.setData = (data: unknown) => {
      stored.data = data;
    };
    this.sources.set(id, stored);
  }

  getLayer(id: string): FakeLayer | undefined {
    return this.layers.get(id);
  }

  addLayer(layer: FakeLayer): void {
    this.addLayerCalls += 1;
    this.layers.set(layer.id, layer);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  getZoom(): number {
    return this.zoom;
  }
}

interface FakeLayer {
  filter?: unknown;
  id: string;
  layout?: Record<string, unknown>;
  maxzoom?: number;
  minzoom?: number;
  paint?: Record<string, unknown>;
  source: string;
  type: string;
}

const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

/**
 * FrameDriver is a manual requestAnimationFrame: scheduled callbacks queue, and
 * `tick(timeMs)` runs the next one with the supplied timestamp, so a test controls
 * the elapsed time the animator's throttle reads, mirroring the previewPoses driver.
 */
interface FrameDriver extends FrameScheduler {
  pending: () => number;
  tick: (timeMs: number) => void;
}

const buildFrameDriver = (): FrameDriver => {
  const queue = new Map<number, (timeMs: number) => void>();
  let nextHandle = 1;

  return {
    cancelFrame: (handle) => {
      queue.delete(handle);
    },
    pending: () => queue.size,
    requestFrame: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      queue.set(handle, callback);

      return handle;
    },
    tick: (timeMs) => {
      const entry = [...queue.entries()][0];
      if (!entry) {
        return;
      }

      queue.delete(entry[0]);
      entry[1](timeMs);
    },
  };
};

const SOURCE_ID = "itinerary-direction-source";
const FLOW_LAYER = "itinerary-direction-flow";
const CHEVRON_LAYER = "itinerary-direction-chevron";

/** segmentRoute builds a SegmentRoute carrying the given routed geometry. */
const segmentRoute = (coordinates: number[][]): SegmentDraft["route"] => ({
  distance: 100,
  duration: 60,
  geometry: { coordinates, type: "LineString" } as LineString,
});

describe("DirectionArrowLayer", () => {
  let fake: FakeMap;
  let placement: FakePlacement;
  let layer: DirectionArrowLayer;

  beforeEach(() => {
    fake = new FakeMap();
    placement = new FakePlacement(fake);
    layer = new DirectionArrowLayer(asMap(fake), placement);
  });

  test("the first apply stands the source and the flow and chevron layers up", () => {
    layer.apply([
      [6, 45],
      [6.01, 45.01],
    ]);

    expect(fake.addSourceCalls).toBe(1);
    expect(fake.layers.has(FLOW_LAYER)).toBe(true);
    expect(fake.layers.has(CHEVRON_LAYER)).toBe(true);
    // The flow layer is added before the chevron so the chevrons sit on top.
    const order = [...fake.layers.keys()];
    expect(order.indexOf(FLOW_LAYER)).toBeLessThan(order.indexOf(CHEVRON_LAYER));
  });

  test("a second apply upserts via setData rather than re-adding the source or layers", () => {
    layer.apply([
      [6, 45],
      [6.01, 45.01],
    ]);

    const addSourceAfterFirst = fake.addSourceCalls;
    const addLayerAfterFirst = fake.addLayerCalls;

    layer.apply([
      [7, 46],
      [7.01, 46.01],
    ]);

    // No new source/layer adds: the upsert is a single setData on the geojson source.
    expect(fake.addSourceCalls).toBe(addSourceAfterFirst);
    expect(fake.addLayerCalls).toBe(addLayerAfterFirst);
    const data = fake.sources.get(SOURCE_ID)?.data as { features: { geometry: LineString }[] };
    expect(data.features[0]?.geometry.coordinates).toEqual([
      [7, 46],
      [7.01, 46.01],
    ]);
  });

  test("the flow layer seeds the shared base paint and the chevron the shared layout", () => {
    layer.apply([
      [6, 45],
      [6.01, 45.01],
    ]);

    // The flow layer paints white with the seed dash (the animator's step-0).
    expect(fake.layers.get(FLOW_LAYER)?.paint?.["line-color"]).toBe("#ffffff");
    expect(fake.layers.get(FLOW_LAYER)?.paint?.["line-dasharray"]).toEqual(flowDashSequence()[0]);
    // The chevron layer places the fixed sprite along the line.
    expect(fake.layers.get(CHEVRON_LAYER)?.layout?.["icon-image"]).toBe("itinerary-direction");
    expect(fake.layers.get(CHEVRON_LAYER)?.layout?.["symbol-placement"]).toBe("line");
  });

  test("clear removes both layers and the source idempotently", () => {
    layer.apply([
      [6, 45],
      [6.01, 45.01],
    ]);
    expect(fake.sources.has(SOURCE_ID)).toBe(true);

    layer.clear();

    expect(fake.sources.has(SOURCE_ID)).toBe(false);
    expect(fake.layers.has(FLOW_LAYER)).toBe(false);
    expect(fake.layers.has(CHEVRON_LAYER)).toBe(false);
    expect(() => layer.clear()).not.toThrow();
  });

  test("replay re-adds the source and re-seeds the last line after a style reload", () => {
    layer.apply([
      [6, 45],
      [6.5, 45.5],
    ]);

    // Model a base-map switch: setStyle wipes every source + layer the client owns.
    fake.sources.clear();
    fake.layers.clear();

    layer.replay();

    expect(fake.sources.has(SOURCE_ID)).toBe(true);
    expect(fake.layers.has(FLOW_LAYER)).toBe(true);
    expect(fake.layers.has(CHEVRON_LAYER)).toBe(true);
    const data = fake.sources.get(SOURCE_ID)?.data as { features: { geometry: LineString }[] };
    expect(data.features[0]?.geometry.coordinates).toEqual([
      [6, 45],
      [6.5, 45.5],
    ]);
  });

  test("replay with no held line is a no-op", () => {
    layer.replay();

    expect(fake.sources.size).toBe(0);
    expect(fake.layers.size).toBe(0);
  });

  test("flowLayerId returns the flow layer id the animator registers", () => {
    expect(layer.flowLayerId()).toBe(FLOW_LAYER);
  });

  test("the edit-view flow registers exactly one layer that animates", () => {
    // The live segment edit keeps its animated flow: applying the edit-view layer and
    // registering its single flow id (the client's updateSegmentEditArrows wiring)
    // drives one (and only one) flow layer through the animator's loop, distinct
    // from the overview which registers none.
    const driver = buildFrameDriver();
    const animator = new DirectionFlowAnimator(asMap(fake), driver);

    layer.apply([
      [6, 45],
      [6.01, 45.01],
    ]);
    animator.register(layer.flowLayerId());

    expect(driver.pending()).toBe(1);

    // One throttled tick writes the dasharray for the one registered flow layer only.
    driver.tick(0);
    expect(fake.setPaintProperty.mock.calls).toHaveLength(1);
    expect(fake.setPaintProperty).toHaveBeenCalledWith(
      FLOW_LAYER,
      "line-dasharray",
      expect.any(Array),
    );

    animator.dispose();
  });
  test("bands both layers at CHROME so content arriving mid-edit cannot bury them", () => {
    // The flow line and chevrons are live edit chrome: they show the direction of the
    // segment being drawn. An unranked add is invisible to `beforeIdForRank`, so the next
    // ranked insert (a POI overlay toggled on mid-edit) would anchor "on top" and paint
    // straight over them, with nothing reported.
    layer.apply([
      [6, 45],
      [6.01, 45.01],
    ]);

    expect(placement.ranks()).toEqual([LayerRank.CHROME, LayerRank.CHROME]);
  });
});

describe("lineFromSegmentDraft", () => {
  test("a directions draft follows the routed geometry, not the vias", () => {
    const draft: SegmentDraft = {
      phase: "settled",
      programmatic: false,
      route: segmentRoute([
        [6, 45],
        [6.05, 45.02],
        [6.1, 45.05],
      ]),
      vias: [
        [6, 45],
        [6.1, 45.05],
      ],
    };

    // The routed curve has more points than the two vias, so the chevrons + flow sit
    // on the visible curve rather than the straight via line.
    expect(lineFromSegmentDraft(draft)).toEqual([
      [6, 45],
      [6.05, 45.02],
      [6.1, 45.05],
    ]);
  });

  test("a freehand draft (no route) follows the vias", () => {
    const draft: SegmentDraft = {
      phase: "settled",
      programmatic: false,
      vias: [
        [6, 45],
        [6.2, 45.2],
        [6.4, 45.1],
      ],
    };

    expect(lineFromSegmentDraft(draft)).toEqual([
      [6, 45],
      [6.2, 45.2],
      [6.4, 45.1],
    ]);
  });

  test("a directions draft mid-reroute (route null) falls back to the vias", () => {
    const draft: SegmentDraft = {
      phase: "settled",
      programmatic: false,
      route: null,
      vias: [
        [6, 45],
        [6.3, 45.3],
      ],
    };

    expect(lineFromSegmentDraft(draft)).toEqual([
      [6, 45],
      [6.3, 45.3],
    ]);
  });

  test("a single-coordinate draft yields an empty line (no direction to show)", () => {
    const draft: SegmentDraft = { phase: "settled", programmatic: false, vias: [[6, 45]] };

    expect(lineFromSegmentDraft(draft)).toEqual([]);
  });
});

describe("flowDashSequence", () => {
  test("is a non-empty sequence of dash patterns with no negative entry", () => {
    const sequence = flowDashSequence();

    expect(sequence.length).toBeGreaterThan(1);
    for (const pattern of sequence) {
      expect(pattern.length).toBeGreaterThanOrEqual(3);
      for (const value of pattern) {
        expect(value).toBeGreaterThanOrEqual(0);
      }
    }
  });

  test("every step holds the same dash-plus-gap period (only the phase advances)", () => {
    const sequence = flowDashSequence();
    const period = (pattern: number[]) => pattern.reduce((sum, value) => sum + value, 0);
    const [firstPattern] = sequence;
    expect(firstPattern).toBeDefined();
    const first = period(firstPattern ?? []);

    for (const pattern of sequence) {
      expect(period(pattern)).toBeCloseTo(first);
    }
  });

  test("the layer seed paint uses the first step of the sequence", () => {
    expect(flowLineBasePaint()["line-dasharray"]).toEqual(flowDashSequence()[0]);
  });

  /**
   * litAndDark reads a pattern as MapLibre reads a `line-dasharray`: the entries at even indexes
   * are drawn and the entries at odd indexes are gaps, whatever the entry count.
   */
  const litAndDark = (pattern: readonly number[]): { dark: number; lit: number } => ({
    dark: pattern.filter((_, index) => index % 2 === 1).reduce((sum, value) => sum + value, 0),
    lit: pattern.filter((_, index) => index % 2 === 0).reduce((sum, value) => sum + value, 0),
  });

  test("every step is lit for the short dash and dark for the long gap", () => {
    // 0.6 line-widths lit and 5 dark: a particle. The reverse is a line broken by a notch.
    for (const pattern of flowDashSequence()) {
      const { dark, lit } = litAndDark(pattern);

      expect(lit).toBeCloseTo(0.6);
      expect(dark).toBeCloseTo(5);
    }
  });

  test("the seed a reduced-motion reader keeps is lit for the short dash too", () => {
    const seed = flowLineBasePaint()["line-dasharray"];
    if (!Array.isArray(seed)) {
      throw new Error("the flow line's seed dash is no literal array");
    }

    const { dark, lit } = litAndDark(seed as number[]);

    expect(lit).toBeCloseTo(0.6);
    expect(dark).toBeCloseTo(5);
  });

  test("each step carries the lit dash the same distance further along the line", () => {
    // The distance from the start of the pattern to the start of the lit dash, the wrap from the
    // last step back to the first included: equal strides are what makes the loop seamless.
    const sequence = flowDashSequence();
    const cycle = 0.6 + 5;
    const leads = sequence.map((pattern) => {
      const firstLit = pattern.findIndex((value, index) => index % 2 === 0 && value > 0);

      return pattern.slice(0, firstLit).reduce((sum, value) => sum + value, 0);
    });
    const strides = leads.map(
      (lead, index) => ((leads[(index + 1) % leads.length] ?? 0) - lead + cycle) % cycle,
    );

    for (const stride of strides) {
      expect(stride).toBeCloseTo(cycle / sequence.length);
    }
  });
});

describe("DirectionFlowAnimator", () => {
  let fake: FakeMap;
  let driver: FrameDriver;
  let animator: DirectionFlowAnimator;

  // One throttle interval at the flow cadence, so a tick this far after the last
  // advances the dash step.
  const interval = 1000 / DIRECTION_FLOW_FPS;

  const addFlowLayer = (id: string, minzoom = 0, maxzoom = 24): void => {
    fake.addLayer({ id, maxzoom, minzoom, source: "s", type: "line" });
  };

  beforeEach(() => {
    fake = new FakeMap();
    driver = buildFrameDriver();
    animator = new DirectionFlowAnimator(asMap(fake), driver);
  });

  test("register starts the loop and a throttled tick advances the layer's dasharray", () => {
    addFlowLayer(FLOW_LAYER);
    animator.register(FLOW_LAYER);

    expect(driver.pending()).toBe(1);

    // First tick always advances (no prior step); it writes the next dash step.
    driver.tick(0);
    expect(fake.setPaintProperty).toHaveBeenCalledWith(
      FLOW_LAYER,
      "line-dasharray",
      expect.any(Array),
    );

    const writesAfterFirst = fake.setPaintProperty.mock.calls.length;

    // A tick within the throttle interval reschedules WITHOUT a write.
    driver.tick(interval / 2);
    expect(fake.setPaintProperty.mock.calls.length).toBe(writesAfterFirst);

    // A tick a full interval later advances again.
    driver.tick(interval / 2 + interval);
    expect(fake.setPaintProperty.mock.calls.length).toBe(writesAfterFirst + 1);

    animator.dispose();
  });

  test("unregistering the last layer stops the loop and induces no further writes", () => {
    addFlowLayer(FLOW_LAYER);
    animator.register(FLOW_LAYER);
    driver.tick(0);

    const writes = fake.setPaintProperty.mock.calls.length;

    animator.unregister(FLOW_LAYER);
    expect(driver.pending()).toBe(0);

    // No queued frame remains, so nothing further runs and no write lands.
    driver.tick(interval * 5);
    expect(fake.setPaintProperty.mock.calls.length).toBe(writes);

    animator.dispose();
  });

  test("a layer whose zoom range excludes the current zoom is skipped (no write)", () => {
    // The current zoom (14) sits below the layer's min, so the indicator is hidden and
    // the animator must not write its dasharray.
    fake.zoom = 14;
    addFlowLayer(FLOW_LAYER, 16, 24);
    animator.register(FLOW_LAYER);

    driver.tick(0);
    expect(fake.setPaintProperty).not.toHaveBeenCalled();

    animator.dispose();
  });

  test("a layer that has been torn down is skipped (no write, no throw)", () => {
    animator.register(FLOW_LAYER); // never added to the map

    expect(() => driver.tick(0)).not.toThrow();
    expect(fake.setPaintProperty).not.toHaveBeenCalled();

    animator.dispose();
  });

  // The tab is hidden and shown as a browser does it: the document says whether it is hidden,
  // and fires `visibilitychange`. The animator has no member that stands in for the event.
  const showTab = (shown: boolean): void => {
    Object.defineProperty(document, "hidden", { configurable: true, value: !shown });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  afterEach(() => {
    Reflect.deleteProperty(document, "hidden");
  });

  test("a hidden tab pauses the loop; resuming continues it", () => {
    addFlowLayer(FLOW_LAYER);
    animator.register(FLOW_LAYER);
    expect(driver.pending()).toBe(1);

    showTab(false);
    expect(driver.pending()).toBe(0);

    showTab(true);
    expect(driver.pending()).toBe(1);

    animator.dispose();
  });

  test("a layer registered while the tab is hidden waits for the tab to come back", () => {
    addFlowLayer(FLOW_LAYER);
    showTab(false);

    animator.register(FLOW_LAYER);
    expect(driver.pending()).toBe(0);

    showTab(true);
    expect(driver.pending()).toBe(1);

    animator.dispose();
  });

  test("the animator has no member that exists for a harness alone", () => {
    // The pause is driven by the document's own event and the loop is read off the frames the
    // scheduler holds, so a published class carries neither a switch nor a probe for a suite.
    const hasNoSwitch: "setHidden" extends keyof DirectionFlowAnimator ? false : true = true;
    const hasNoProbe: "isAnimating" extends keyof DirectionFlowAnimator ? false : true = true;

    expect(hasNoSwitch && hasNoProbe).toBe(true);
    expect("setHidden" in animator).toBe(false);
    expect("isAnimating" in animator).toBe(false);
  });

  test("dispose stops the loop and clears the registered layers", () => {
    addFlowLayer(FLOW_LAYER);
    animator.register(FLOW_LAYER);

    animator.dispose();

    expect(driver.pending()).toBe(0);
  });

  test("a disposed animator does not follow the tab", () => {
    addFlowLayer(FLOW_LAYER);
    animator.register(FLOW_LAYER);
    animator.dispose();

    showTab(false);
    showTab(true);

    expect(driver.pending()).toBe(0);
  });

  test("reduced motion keeps the loop paused even with a layer registered", () => {
    // The user prefers reduced motion, so the flow must not animate: registering a
    // layer records it but the loop never starts, the layer stays at its static seed
    // dash, and no frame is scheduled, so no repaint is induced.
    const reduced = new DirectionFlowAnimator(asMap(fake), driver, () => true);
    addFlowLayer(FLOW_LAYER);
    reduced.register(FLOW_LAYER);

    expect(driver.pending()).toBe(0);
    expect(fake.setPaintProperty).not.toHaveBeenCalled();

    // Returning from a hidden tab does not override the preference: the resume path
    // runs through the same loop gate, so it stays paused.
    showTab(false);
    showTab(true);
    expect(driver.pending()).toBe(0);

    reduced.dispose();
  });
});

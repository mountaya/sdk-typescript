// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createMountayaMapDouble } from "../../testing/mountayaMap.js";
import { MapLibreClient } from "../engines/editorClient.js";
import type { RecordingCamera } from "./camera.js";
import { PREFLIGHT_WARM_MAX_STOPS, PREFLIGHT_WARM_STRIDE_FRAMES } from "./tileWarm.js";

/**
 * These tests cover the render-free camera seam on the web client (the full-pose
 * readout and the preview camera fly's snapshot/restore) over a fake MapLibre map
 * with no WebGL. The frozen-clock per-frame capture itself needs a real GL context
 * and is validated by the studio-map harness; here the orchestration around the
 * camera is asserted in isolation.
 */

// Record the frozen-clock calls so a future record test can assert them; the
// camera tests below exercise previewPoses, which never touches the clock.
const { clockCalls } = vi.hoisted(() => ({ clockCalls: { restored: 0, setNow: [] as number[] } }));

vi.mock("maplibre-gl", () => ({
  LngLat: class {
    constructor(
      readonly lng: number,
      readonly lat: number,
    ) {}
  },
  LngLatBounds: { fromLngLat: () => ({}) },
  Marker: class {
    addTo(): this {
      return this;
    }
    getElement(): HTMLElement {
      return document.createElement("div");
    }
    remove(): void {}
    setLngLat(): this {
      return this;
    }
  },
  restoreNow: () => {
    clockCalls.restored += 1;
  },
  setNow: (timestamp: number) => {
    clockCalls.setNow.push(timestamp);
  },
}));

// The constructor warms the marker-sprite registry; stub it so no GL or sprite
// rasterization runs under happy-dom. The scheduler is what the constructor
// calls, and it defers to an idle callback, so stubbing only the warm pass
// itself would let the real one fire after the test body finished, on a canvas
// happy-dom does not implement.
vi.mock("./icons", async () => {
  const actual = await vi.importActual<typeof import("./icons.js")>("./icons");

  return {
    ...actual,
    prebakeMarkerIcons: () => Promise.resolve(),
    // The scheduler answers the function that cancels its pass: here there is none to cancel.
    schedulePrebakeMarkerIcons: () => () => {},
  };
});

/**
 * buildFakeMap builds the FakeMap, a minimal MapLibre stand-in for the camera seam: it holds a
 * mutable camera that jumpTo writes (so a preview fly visibly moves it), serves a canvas
 * whose WebGL context reports preserveDrawingBuffer, tracks listeners so the
 * client's event engine + cursor engine construct cleanly, and exposes the
 * source/layer CRUD the per-frame video focus dot drives (it adds a geojson source
 * + circle layer on the first frame, moves it via setData per frame, and clears it
 * when the fly settles). The unknown cast at the construction site keeps the fake
 * narrow without re-declaring the whole MapLibre surface.
 */
const buildFakeMap = (initial: RecordingCamera) => {
  let pose = { ...initial, center: [...initial.center] as [number, number] };
  const canvas = document.createElement("canvas");
  canvas.width = 1_280;
  canvas.height = 720;
  const sources = new Map<string, { data: unknown; setData: (data: unknown) => void }>();
  const layers = new Map<string, unknown>();
  // The per-event-type listeners the event engine attaches through map.on; the
  // warm pass's per-stop tile wait registers on "idle", so a test can fire it
  // (emitIdle) to settle a stop when the map is not reporting loaded().
  const listeners = new Map<string, Set<(...args: never[]) => void>>();

  const fake = {
    addLayer: (layer: { id: string }) => {
      layers.set(layer.id, layer);
    },
    addSource: (id: string, source: { data: unknown }) => {
      const stored: { data: unknown; setData: (data: unknown) => void } = {
        data: source.data,
        setData: (data: unknown) => {
          stored.data = data;
        },
      };
      sources.set(id, stored);
    },
    dragPan: { disable: () => {}, enable: () => {} },
    // Fire every listener registered for an event type, the test seam the warm
    // pass's idle wait settles through. Copy before firing: a one-shot listener
    // detaches itself on fire, mutating the set.
    emitIdle: (): void => {
      for (const handler of [...(listeners.get("idle") ?? [])]) {
        (handler as () => void)();
      }
    },
    getBearing: () => pose.bearing,
    getCanvas: () => canvas,
    getCenter: () => ({ lat: pose.center[1], lng: pose.center[0] }),
    getLayer: (id: string) => layers.get(id),
    getPitch: () => pose.pitch,
    getSource: (id: string) => sources.get(id),
    getZoom: () => pose.zoom,
    isStyleLoaded: () => true,
    // The poses jumpTo was handed, in order, so a warm-pass test can count and
    // inspect every warm stop. Distinct from the camera tests, which read the live
    // pose back through getCameraPose.
    jumpedPoses: [] as RecordingCamera[],
    jumpTo: (next: Partial<RecordingCamera>) => {
      pose = {
        bearing: next.bearing ?? pose.bearing,
        center: (next.center ?? pose.center) as [number, number],
        pitch: next.pitch ?? pose.pitch,
        zoom: next.zoom ?? pose.zoom,
      };
      fake.jumpedPoses.push({ ...pose });
    },
    // Mutable so a warm-pass test drives the fast path (loaded → resolve the stop
    // now) vs. the idle wait (not loaded → settle on emitIdle). Defaults true so
    // the camera-seam tests, which never warm, are unaffected.
    loaded: () => fake.loadedState,
    loadedState: true,
    off: (eventType: string, handler: (...args: never[]) => void) => {
      listeners.get(eventType)?.delete(handler);
    },
    on: (eventType: string, handler: (...args: never[]) => void) => {
      const set = listeners.get(eventType) ?? new Set();
      set.add(handler);
      listeners.set(eventType, set);
    },
    once: () => {},
    removeLayer: (id: string) => {
      layers.delete(id);
    },
    removeSource: (id: string) => {
      sources.delete(id);
    },
    // MapLibre 6 holds the missing-sprite resolver on the map rather than taking it as a
    // `styleimagemissing` listener, so it is part of the slice the client installs at
    // construction and the event engine clears on dispose.
    setMissingStyleImageResolver: () => {},
    triggerRepaint: () => {},
  };

  return fake;
};

/**
 * createClient wraps a fake map in the MountayaMap double the client is built over
 * and constructs the client on it. The fake satisfies the structural slice of
 * MapLibreMap the camera seam and its collaborators touch; the cast inside the
 * double keeps it narrow.
 */
const createClient = (map: ReturnType<typeof buildFakeMap>): MapLibreClient => {
  const mountayaMap = createMountayaMapDouble(map as unknown as MapLibreMap);

  // No recorder: every assertion below is the client's own camera work: the pose readout,
  // the jump, and the strided tile warm. The preview flight is the seam's behaviour and is
  // asserted where the seam is implemented.
  return new MapLibreClient(mountayaMap);
};

const startPose: RecordingCamera = { bearing: 30, center: [6.5, 45.2], pitch: 50, zoom: 12 };

const makePoses = (count: number): RecordingCamera[] =>
  Array.from({ length: count }, (_unused, index) => ({
    bearing: 90,
    center: [10 + index, 20] as [number, number],
    pitch: 70,
    zoom: 16,
  }));

beforeEach(() => {
  clockCalls.restored = 0;
  clockCalls.setNow = [];
});

describe("MapLibreClient camera seam", () => {
  it("reads the full camera pose back through getCameraPose", () => {
    const map = buildFakeMap(startPose);
    // The fake satisfies the structural slice of MapLibreMap the camera seam and
    // its collaborators touch; the cast keeps it narrow.
    const client = createClient(map);

    expect(client.getCameraPose()).toEqual(startPose);
  });

  it("snaps the camera to the full pose through jumpToPose", () => {
    const map = buildFakeMap(startPose);
    const client = createClient(map);
    const target: RecordingCamera = { bearing: 215, center: [7.1, 46.3], pitch: 62, zoom: 14 };

    client.jumpToPose(target);

    // The seek lands every channel (center, zoom, pitch, AND bearing) not just
    // the center+zoom setViewport carries, so a scrubbed frame matches what plays
    // at that fraction.
    expect(client.getCameraPose()).toEqual(target);
  });
});

describe("MapLibreClient warmPoses", () => {
  it("jumps a strided subset capped at PREFLIGHT_WARM_MAX_STOPS for a long pose list", async () => {
    const map = buildFakeMap(startPose);
    const client = createClient(map);
    // A pose list far longer than the stop cap, so the stride must widen to keep the
    // warm stop count bounded rather than warming every frame.
    const poseCount = PREFLIGHT_WARM_MAX_STOPS * 20;
    // The map reports loaded(), so each stop's tile wait resolves on the fast path
    // (the idle seam's loaded() branch) and the warm pass runs to completion.
    map.loadedState = true;

    await client.warmPoses(makePoses(poseCount));

    const stride = Math.max(
      PREFLIGHT_WARM_STRIDE_FRAMES,
      Math.ceil(poseCount / PREFLIGHT_WARM_MAX_STOPS),
    );
    const expectedStops = Math.ceil(poseCount / stride);

    // The warm pass visited exactly the strided stops, bounded by the cap.
    expect(map.jumpedPoses.length).toBe(expectedStops);
    expect(map.jumpedPoses.length).toBeLessThanOrEqual(PREFLIGHT_WARM_MAX_STOPS);
    // The stops are strided: the first is pose 0 and each subsequent stop is
    // `stride` poses on (the center longitude encodes the pose index: 10 + index).
    expect(map.jumpedPoses[0]?.center[0]).toBe(10);
    expect(map.jumpedPoses[1]?.center[0]).toBe(10 + stride);
  });

  it("awaits tile readiness at each stop, settling on idle when the map is not loaded", async () => {
    const map = buildFakeMap(startPose);
    const client = createClient(map);
    // A single warm stop (one pose), with the map NOT reporting loaded() so the stop
    // must wait for the renderer to settle rather than resolving on the fast path.
    map.loadedState = false;

    let resolved = false;
    const pass = client.warmPoses(makePoses(1)).then(() => {
      resolved = true;
    });

    // The stop jumped to the flight viewport and is now awaiting idle, not resolved.
    await Promise.resolve();
    expect(map.jumpedPoses).toHaveLength(1);
    expect(resolved).toBe(false);

    // The pending tile load settles and the renderer fires idle, resolving the stop
    // and (its being the only stop) the whole warm pass.
    map.emitIdle();
    await pass;
    expect(resolved).toBe(true);
  });

  it("does no work when the signal is already aborted", async () => {
    const map = buildFakeMap(startPose);
    const client = createClient(map);
    const aborted = new AbortController();
    aborted.abort();

    await client.warmPoses(makePoses(200), aborted.signal);

    // An already-aborted warm pass jumps to no viewport.
    expect(map.jumpedPoses).toHaveLength(0);
  });
});

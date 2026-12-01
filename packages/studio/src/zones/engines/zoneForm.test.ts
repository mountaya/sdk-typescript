import type { Polygon } from "geojson";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import type { CategoryActivities, Zone, ZoneSource } from "../../rules/types.js";
import { sequentialStudioIds } from "../../seams/rules/ids.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { enStrings } from "../../strings/rules/en.js";
import {
  ZONE_PREVIEW_DEBOUNCE_MS,
  zoneDescriptionSchema,
  zoneNameSchema,
} from "../rules/zoneForm.js";
import { ZONE_SOURCE_REFUSED } from "../rules/zoneSourceRefusal.js";
import {
  type ZoneFormConfig,
  type ZoneFormDispatch,
  ZoneFormEngine,
  type ZoneFormEngineOptions,
} from "./zoneForm.js";

/**
 * The machine behind the zone form, driven headless: a real UI store seeded the way the zone
 * tools seed it, and a dispatch that records every tool the form runs and answers as a case says.
 */

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The tool a preview is asked through. */
const PREVIEW = "studio.zone.reachabilityPreview";

/** A locale record naming one thing in English and, when given, in French. */
const named = (en: string, fr: string | null = null) => ({
  de: null,
  en: { name: en },
  es: null,
  fr: fr === null ? null : { name: fr },
  it: null,
  ja: null,
  zh: null,
});

/**
 * The catalog every case reads: an activity that cannot be routed FIRST, so a case proves the
 * form skips it, then two that can.
 */
const CATALOG: readonly CategoryActivities[] = [
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 3, directions: false, linestring: true },
        id: "activity-snowshoe",
        locales: named("Snowshoeing"),
        slug: "snowshoe-walking",
      },
    ],
    id: "category-snow",
    locales: named("On snow"),
    slug: "snow",
  },
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 4.5, directions: true, linestring: true },
        id: "activity-hiking",
        locales: named("Hiking", "Randonnée"),
        slug: "hiking-and-trail",
      },
      {
        capabilities: { analysis: true, default_speed: 9, directions: true, linestring: true },
        id: "activity-running",
        locales: named("Running", "Course à pied"),
        slug: "running",
      },
    ],
    id: "category-foot",
    locales: named("On foot"),
    slug: "foot",
  },
];

const square: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

const reshaped: Polygon = {
  coordinates: [
    [
      [7, 45],
      [7.1, 45],
      [7.1, 45.1],
      [7, 45],
    ],
  ],
  type: "Polygon",
};

/** A saved, hand-drawn zone the viewer created, with members replaced per case. */
const savedZone = (overrides: Partial<Zone> = {}): Zone => ({
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "Saved closure",
  end_at: null,
  // The wire types a ring as tuples of at least two numbers, where GeoJSON's own type is looser.
  etag: '"d1"',
  geojson: { geometry: square, properties: {}, type: "Feature" } as Zone["geojson"],
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: true,
  level: "warning",
  mode: "polygon",
  name: "Col closure",
  organization_id: "org-root",
  published_at: null,
  revision: 2,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

/** The query a computed zone is stored with. */
const storedSource: ZoneSource = {
  activity: "running",
  kind: "isochrones",
  location: [6, 45],
  range: 1800,
  range_type: "time",
  speed: 8,
};

/** What a tool answers when it does what it was asked. */
const done: ToolResult = { ok: true, summary: "" };

/** The dispatch a probe asks about, declared and never built. */
declare const typedDispatch: ZoneFormDispatch;

/** Harness is one engine over one store, and the record of what it dispatched. */
interface Harness {
  /** Every tool call the engine made, as `(name, input)`. */
  readonly calls: ReturnType<typeof vi.fn<(name: string, input: unknown) => Promise<ToolResult>>>;
  /** The configuration the engine was built with, for a case to hand back changed. */
  readonly config: ZoneFormConfig;
  readonly engine: ZoneFormEngine;
  /** The input every call of one tool carried, in order. */
  readonly inputsOf: (name: string) => unknown[];
  readonly ui: UiStoreApi;
}

/** harness builds an engine over a fresh store, with options replaced per case. */
const harness = (options: Partial<ZoneFormEngineOptions> = {}): Harness => {
  const ui = options.ui ?? createUiStore();
  const calls = vi.fn(async (_name: string, _input: unknown): Promise<ToolResult> => done);
  // The form's dispatch answers each tool by that tool's own data, and a case answers whatever
  // it sets `calls` to. So the relay is an untyped spy, which is where the type is let go.
  const dispatch: ZoneFormDispatch = vi.fn().mockImplementation(calls);
  const config: ZoneFormConfig = {
    activities: CATALOG,
    defaultOrganizationId: "org-root",
    dispatch,
    inheritedCollectionIds: [],
    language: "en",
    strings: enStrings,
    userId: "user-1",
    writableOrganizationIds: new Set(["org-root"]),
    ...options,
  };
  const engine = new ZoneFormEngine({
    ids: sequentialStudioIds("zone"),
    ...config,
    ...options,
    ui,
  });

  return {
    calls,
    config,
    engine,
    inputsOf: (name) => calls.mock.calls.filter((call) => call[0] === name).map((call) => call[1]),
    ui,
  };
};

/** seedReachability opens a reachability create the way the map's context menu does. */
const seedReachability = (ui: UiStoreApi, origin: [number, number] | null = [6, 45]): void => {
  ui.getState().resetZoneCreate({ inheritItinerary: false, method: "reachability", origin });
};

/** alpsItinerary is an open itinerary of another organization than the default, for running. */
const alpsItinerary = () => ({
  ...makeItinerary(),
  activity_id: "activity-running",
  organization_id: "org-alps",
});

/** deferred is a tool answer a case settles by hand. */
const deferred = () => {
  let settle: (result: ToolResult) => void = () => {};
  const promise = new Promise<ToolResult>((resolve) => {
    settle = resolve;
  });

  return { promise, settle };
};

const noop = (): void => {};

/** The fields a create opens with under the harness's configuration, a drawn one. */
const createDefaults = {
  activityId: "activity-hiking",
  collectionIds: [],
  description: "",
  endAt: null,
  level: "info",
  mode: "circle",
  name: "",
  organizationId: "org-root",
  range: 5000,
  rangeType: "distance",
  speedKmh: null,
  startAt: null,
  windowOpen: false,
} as const;

describe("the lifecycle", () => {
  test("constructing one reads no store, arms no timer and runs no tool", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const getState = vi.spyOn(ui, "getState");
    const subscribe = vi.spyOn(ui, "subscribe");

    const { calls } = harness({ ui });

    expect(getState).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).not.toHaveBeenCalled();
  });

  test("the snapshot keeps its identity until something it holds changes", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    const before = engine.getSnapshot();

    // A store write the form reads nothing of.
    ui.getState().setZoneOriginPicking(true);

    expect(engine.getSnapshot()).toBe(before);

    engine.edit({ description: "Closed" });

    expect(engine.getSnapshot()).not.toBe(before);
    expect(engine.getSnapshot().fields.description).toBe("Closed");
  });

  test("a read before the first subscriber settles the fields, so resuming changes nothing", () => {
    // What React does: it reads the snapshot during a render and subscribes after the commit.
    const { engine } = harness();
    const listener = vi.fn();
    const read = engine.getSnapshot();

    engine.subscribe(listener);

    expect(engine.getSnapshot()).toBe(read);
    expect(listener).not.toHaveBeenCalled();
  });

  test("a listener hears a change once, and nothing when an edit changes nothing", () => {
    const { engine } = harness();
    const listener = vi.fn();
    engine.subscribe(listener);
    // Resuming settles the fields for the store, which is itself a change the listener hears.
    listener.mockClear();

    engine.edit({ description: "Closed" });
    expect(listener).toHaveBeenCalledTimes(1);

    engine.edit({ description: "Closed" });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("a parked engine answers for the store's zone without watching it or asking anything", () => {
    const ui = createUiStore();
    const subscribe = vi.spyOn(ui, "subscribe");
    const { calls, engine } = harness({ ui });

    ui.getState().setActiveZone(savedZone());

    // Nobody subscribed, and the read still names the zone the store holds now.
    expect(engine.getSnapshot()).toMatchObject({
      fields: { description: "Saved closure", level: "warning", name: "Col closure" },
      zoneId: "zone-1",
    });
    expect(engine.getSnapshot()).toBe(engine.getSnapshot());

    ui.getState().setActiveZone(null);

    expect(engine.getSnapshot()).toMatchObject({ fields: { name: "" }, zoneId: null });
    expect(subscribe).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).not.toHaveBeenCalled();
  });

  test("the first subscriber resumes it: the store is watched and the preview is asked for", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS * 2);
    expect(inputsOf(PREVIEW)).toHaveLength(0);

    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(inputsOf(PREVIEW)).toHaveLength(1);
  });

  test("subscribing, leaving and subscribing again within the debounce asks once", async () => {
    // What a framework's double mount does: the second subscription resumes a parked engine.
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });

    const release = engine.subscribe(noop);
    release();
    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS * 3);

    expect(inputsOf(PREVIEW)).toHaveLength(1);
  });

  test("the last unsubscribe parks it: the pending preview is dropped and the store let go", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const released = vi.fn();
    const subscribe = ui.subscribe;
    vi.spyOn(ui, "subscribe").mockImplementation((listener) => {
      const release = subscribe(listener);

      return () => {
        released();
        release();
      };
    });
    const { engine, inputsOf } = harness({ ui });

    const first = engine.subscribe(noop);
    const second = engine.subscribe(noop);
    first();
    // One listener is left, so the engine still runs.
    expect(released).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    second();

    expect(released).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS * 3);
    expect(inputsOf(PREVIEW)).toHaveLength(0);
  });

  test("an unsubscribe called twice leaves the other listener's engine running", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });

    const first = engine.subscribe(noop);
    engine.subscribe(noop);
    first();
    first();

    expect(vi.getTimerCount()).toBe(1);
  });

  test("a preview answered while parked is dropped, and asked again on resume", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const answer = deferred();
    h.calls.mockImplementation(async (name) => (name === PREVIEW ? answer.promise : done));

    const release = h.engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    release();
    answer.settle({ code: "invalid-input", error: "no way", ok: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(h.engine.getSnapshot().previewFailure).toBeNull();

    h.calls.mockImplementation(async () => done);
    h.engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(h.inputsOf(PREVIEW)).toHaveLength(2);
  });

  test("dispose is a latch: idempotent, silent, and every call after it does nothing", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    const listener = vi.fn();
    engine.subscribe(listener);
    listener.mockClear();
    const before = engine.getSnapshot();

    engine.dispose();
    engine.dispose();

    expect(vi.getTimerCount()).toBe(0);

    engine.edit({ name: "After" });
    engine.setMethod("draw");
    engine.beginOriginPick();
    engine.beginDraw();
    await engine.save();
    engine.configure({ ...harness().config });
    ui.getState().setActiveZone(savedZone());
    const watch = vi.spyOn(ui, "subscribe");
    const release = engine.subscribe(listener);
    release();
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS * 3);

    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(calls).not.toHaveBeenCalled();
    // A subscription after the latch starts nothing: the store is not watched again.
    expect(watch).not.toHaveBeenCalled();
  });

  test("a command to a parked engine does nothing", async () => {
    // The conversation engines' rule: nobody is watching, so nobody would see what it did.
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    const before = engine.getSnapshot();

    engine.edit({ name: "Unseen" });
    engine.setMethod("draw");
    engine.beginOriginPick();
    engine.beginDraw();
    await engine.save();

    expect(engine.getSnapshot()).toBe(before);
    expect(calls).not.toHaveBeenCalled();
  });

  test("a save that lands after the last listener left still frees the next one", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const answer = deferred();
    h.calls.mockImplementationOnce(async () => answer.promise);
    const release = h.engine.subscribe(noop);

    const saving = h.engine.save();
    release();
    answer.settle({ code: "conflict", error: "taken", ok: false });
    await saving;

    expect(h.engine.getSnapshot()).toMatchObject({
      saveFailure: { code: "conflict" },
      saving: false,
    });

    h.engine.subscribe(noop);
    await h.engine.save();

    expect(h.inputsOf("studio.zone.create")).toHaveLength(2);
  });

  test("a save that lands after dispose changes nothing", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const answer = deferred();
    h.calls.mockImplementation(async (name) =>
      name === "studio.zone.create" ? answer.promise : done,
    );
    h.engine.subscribe(noop);

    const saving = h.engine.save();
    h.engine.dispose();
    const disposed = h.engine.getSnapshot();
    answer.settle({ code: "conflict", error: "taken", ok: false });
    await saving;

    expect(h.engine.getSnapshot()).toBe(disposed);
  });
});

describe("configure", () => {
  test("a configuration that changes nothing is no change, and costs no read of the store", () => {
    // A binding hands the configuration over after every render, so an unchanged one must cost a
    // comparison and nothing else.
    const { config, engine, ui } = harness();
    const listener = vi.fn();
    engine.subscribe(listener);
    listener.mockClear();
    const before = engine.getSnapshot();
    const read = vi.spyOn(ui, "getState");

    engine.configure({ ...config });

    expect(read).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  test("a catalog that arrives late seeds the activity and the name that waited on it", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { config, engine } = harness({ activities: [], ui });
    engine.subscribe(noop);

    expect(engine.getSnapshot().fields).toMatchObject({ activityId: null, name: "" });

    engine.configure({ ...config, activities: CATALOG });

    expect(engine.getSnapshot().fields).toMatchObject({
      activityId: "activity-hiking",
      name: "5 km by hiking",
    });
  });

  test("a parked engine keeps a new configuration for its next read", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { config, engine } = harness({ ui });

    expect(engine.getSnapshot().fields.name).toBe("5 km by hiking");

    engine.configure({ ...config, language: "fr", strings: frStudioStrings });

    expect(engine.getSnapshot().fields.name).toBe("5 km en randonnée");
  });

  test("the tool a later call runs is the one configured last", () => {
    const { config, engine } = harness();
    // An untyped spy, as the harness's own relay is.
    const later = vi.fn().mockResolvedValue(done);
    engine.subscribe(noop);

    engine.configure({ ...config, dispatch: later });
    engine.beginOriginPick();

    expect(later).toHaveBeenCalledWith("studio.zone.beginOriginPick", {});
  });
});

describe("debounceMs", () => {
  test.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
    "refuses %s, a delay no timer keeps",
    (debounceMs) => {
      expect(() => harness({ debounceMs })).toThrow(MountayaElementsError);
      expect(() => harness({ debounceMs })).toThrow(
        `ZoneFormEngine: debounceMs is ${String(debounceMs)}; pass a number of milliseconds ` +
          "from 0 to 2147483647, or omit it for 600.",
      );
    },
  );

  test.each([0, 0.5, 250, 2 ** 31 - 1])("accepts %s", (debounceMs) => {
    expect(() => harness({ debounceMs })).not.toThrow();
  });

  test("an omitted one waits the published default", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS - 1);
    expect(inputsOf(PREVIEW)).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(inputsOf(PREVIEW)).toHaveLength(1);
  });

  test("the one given is the one waited", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ debounceMs: 50, ui });
    engine.subscribe(noop);

    await vi.advanceTimersByTimeAsync(49);
    expect(inputsOf(PREVIEW)).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(inputsOf(PREVIEW)).toHaveLength(1);
  });

  test("zero asks at once, on no timer", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ debounceMs: 0, ui });

    engine.subscribe(noop);

    expect(inputsOf(PREVIEW)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the reachability preview", () => {
  test("edits within the debounce send one request, for the parameters that held still", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);

    engine.edit({ range: 6000 });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS - 1);
    engine.edit({ range: 7000 });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS - 1);
    engine.edit({ range: 8000 });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS - 1);

    expect(inputsOf(PREVIEW)).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);

    expect(inputsOf(PREVIEW)).toEqual([
      {
        activity: "hiking-and-trail",
        level: "info",
        location: [6, 45],
        ranges: [8000],
        rangeType: "distance",
        speed: undefined,
      },
    ]);
  });

  test("a change that moves no parameter leaves the pending request where it is", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS - 1);
    engine.edit({ description: "Typed while the preview waits" });
    await vi.advanceTimersByTimeAsync(1);

    expect(inputsOf(PREVIEW)).toHaveLength(1);
  });

  test("a pace rides a time budget, and a severity repaints the bands", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);

    engine.edit({ rangeType: "time" });
    engine.edit({ speedKmh: 6 });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    engine.edit({ level: "danger" });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(inputsOf(PREVIEW)).toEqual([
      expect.objectContaining({ level: "info", ranges: [1800], rangeType: "time", speed: 6 }),
      expect.objectContaining({ level: "danger", ranges: [1800], rangeType: "time", speed: 6 }),
    ]);
  });

  test("a drawn zone, and a query with no origin, ask for nothing", async () => {
    const { engine, inputsOf, ui } = harness();
    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    seedReachability(ui, null);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(inputsOf(PREVIEW)).toHaveLength(0);

    ui.getState().setZoneCreateOrigin([6.5, 45.5]);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(inputsOf(PREVIEW)).toEqual([expect.objectContaining({ location: [6.5, 45.5] })]);
  });

  test("a query that stops resolving drops the request waiting on it", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);

    ui.getState().setZoneCreateOrigin(null);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS * 2);

    expect(inputsOf(PREVIEW)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a failed preview is the snapshot's failure and blocks the save until one succeeds", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const failure = {
      code: "invalid-input",
      detail: "No way near.",
      error: "x",
      ok: false,
    } as const;
    h.calls.mockImplementation(async (name) => (name === PREVIEW ? failure : done));
    h.engine.subscribe(noop);

    expect(h.engine.getSnapshot().saveReady).toBe(true);

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(h.engine.getSnapshot()).toMatchObject({ previewFailure: failure, saveReady: false });

    h.calls.mockImplementation(async () => done);
    h.engine.edit({ range: 6000 });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(h.engine.getSnapshot()).toMatchObject({ previewFailure: null, saveReady: true });
  });

  test("an answer for parameters that have moved on is ignored", async () => {
    // The first preview is slow and fails; the second is asked for other parameters and
    // succeeds. The slow failure lands last and describes a query nobody is looking at.
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const slow = deferred();
    h.calls.mockImplementationOnce(async () => slow.promise);
    h.engine.subscribe(noop);

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    h.engine.edit({ range: 6000 });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(h.inputsOf(PREVIEW)).toHaveLength(2);

    slow.settle({ code: "invalid-input", error: "stale", ok: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(h.engine.getSnapshot().previewFailure).toBeNull();
  });

  test("an answer that lands while the next request waits is ignored too", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const slow = deferred();
    h.calls.mockImplementationOnce(async () => slow.promise);
    h.engine.subscribe(noop);

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    h.engine.edit({ range: 6000 });
    slow.settle({ code: "invalid-input", error: "stale", ok: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(h.engine.getSnapshot().previewFailure).toBeNull();
  });
});

describe("the fields a form opens with", () => {
  test("a create opens on the defaults, under the default organization", () => {
    const { engine } = harness();
    engine.subscribe(noop);

    expect(engine.getSnapshot()).toEqual({
      armed: false,
      descriptionValid: true,
      drawFailure: null,
      fields: createDefaults,
      inherits: false,
      method: "draw",
      nameValid: false,
      pickFailure: null,
      previewFailure: null,
      saveFailure: null,
      saveOffered: false,
      saveReady: false,
      saving: false,
      sourceFailure: null,
      windowValid: true,
      zoneId: null,
    });
  });

  test("the activity it seeds is the first one that can be routed", () => {
    // The catalog's first activity cannot be routed, and a reachable area needs a router.
    const { engine } = harness();
    engine.subscribe(noop);

    expect(engine.getSnapshot().fields.activityId).toBe("activity-hiking");
  });

  test("a saved zone seeds what it says, and opens the window when it carries a bound", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    const start = new Date("2026-03-01T08:00:00Z");

    ui.getState().setActiveZone(savedZone({ start_at: start }));

    expect(engine.getSnapshot()).toMatchObject({
      fields: {
        description: "Saved closure",
        endAt: null,
        level: "warning",
        mode: "polygon",
        name: "Col closure",
        startAt: start,
        windowOpen: true,
      },
      method: "draw",
      zoneId: "zone-1",
    });
  });

  test("a zone with no description opens on the empty field, and clean", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);

    ui.getState().setActiveZone(savedZone({ description: null }));

    expect(engine.getSnapshot()).toMatchObject({
      fields: { description: "" },
      saveOffered: false,
    });
  });

  test("a computed zone seeds the parameters it is stored with", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);

    ui.getState().setActiveZone(savedZone({ source: storedSource }));

    expect(engine.getSnapshot()).toMatchObject({
      fields: { activityId: "activity-running", range: 1800, rangeType: "time", speedKmh: 8 },
      method: "reachability",
    });
  });

  test("another zone seeds again, and the last edit of the previous one is gone", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ name: "Renamed" });

    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));

    expect(engine.getSnapshot()).toMatchObject({
      fields: { name: "North face" },
      zoneId: "zone-2",
    });
  });

  test("a zone that unbinds returns the form to a create's defaults", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(
      savedZone({ source: storedSource, start_at: new Date("2026-03-01T08:00:00Z") }),
    );
    expect(engine.getSnapshot().fields).toMatchObject({ range: 1800, rangeType: "time" });

    ui.getState().setActiveZone(null);

    expect(engine.getSnapshot()).toMatchObject({ fields: createDefaults, zoneId: null });
  });

  test("a create after a computed zone reads none of its parameters, in the fields or the name", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    engine.edit({ range: 3600 });

    ui.getState().setActiveZone(null);
    seedReachability(ui);

    expect(engine.getSnapshot().fields).toEqual({ ...createDefaults, name: "5 km by hiking" });
  });

  test("a create after another starts from its own defaults, never the first one's choices", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    engine.edit({ collectionIds: ["col-x"], mode: "polygon", organizationId: "org-alps" });
    // The first create persists and binds its zone, and a second one opens after it.
    ui.getState().setActiveZone(savedZone({ organization_id: "org-alps" }));

    ui.getState().setActiveZone(null);

    expect(engine.getSnapshot().fields).toEqual(createDefaults);
  });

  test("a create begun inside an itinerary takes its organization, activity and collections", () => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary({
      ...makeItinerary(),
      activity_id: "activity-running",
      organization_id: "org-alps",
    });
    ui.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6, 45],
    });
    const { config, engine } = harness({ ui });
    engine.subscribe(noop);

    expect(engine.getSnapshot()).toMatchObject({
      fields: { activityId: "activity-running", collectionIds: [], organizationId: "org-alps" },
      inherits: true,
    });

    // The itinerary's collections are a read of their own and land after the form opened.
    engine.configure({ ...config, inheritedCollectionIds: ["col-a", "col-b"] });

    expect(engine.getSnapshot().fields.collectionIds).toEqual(["col-a", "col-b"]);
  });

  test("a create inside a personal itinerary stays personal", () => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
    ui.getState().resetZoneCreate({ inheritItinerary: true, method: "draw", origin: null });
    const { engine } = harness({ ui });
    engine.subscribe(noop);

    expect(engine.getSnapshot().fields.organizationId).toBeNull();
  });

  test("a create that inherits nothing ignores the open itinerary", () => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: "org-alps" });
    const { engine } = harness({ inheritedCollectionIds: ["col-a"], ui });
    engine.subscribe(noop);

    expect(engine.getSnapshot()).toMatchObject({
      fields: { collectionIds: [], organizationId: "org-root" },
      inherits: false,
    });
  });

  test("a create begun inside an itinerary after a plain one is filed under the itinerary's", async () => {
    // The plain create seeds the default organization and the first routable activity. The
    // inheriting one names the itinerary's and offers no picker, so what it saves must be them.
    const h = harness({ inheritedCollectionIds: ["col-a"] });
    h.engine.subscribe(noop);
    h.engine.edit({ collectionIds: ["col-x"], range: 9000 });
    expect(h.engine.getSnapshot().fields).toMatchObject({
      activityId: "activity-hiking",
      organizationId: "org-root",
    });

    h.ui.getState().setActiveItinerary(alpsItinerary());
    h.ui.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6, 45],
    });

    expect(h.engine.getSnapshot()).toMatchObject({
      fields: {
        activityId: "activity-running",
        collectionIds: ["col-a"],
        organizationId: "org-alps",
        range: 5000,
      },
      inherits: true,
    });

    await h.engine.save();

    expect(h.inputsOf("studio.zone.create")).toEqual([
      expect.objectContaining({
        collectionIds: ["col-a"],
        organizationId: "org-alps",
        source: expect.objectContaining({ activity: "running", range: 5000 }),
      }),
    ]);
  });

  test("an inheriting create follows the itinerary it reads, and another one's after it", () => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary(alpsItinerary());
    ui.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6, 45],
    });
    const { engine } = harness({ ui });
    engine.subscribe(noop);
    engine.edit({ rangeType: "time", speedKmh: 8 });

    // The same itinerary, saved with another activity: the create names it, so it follows it,
    // and the budget typed for this create stays.
    ui.getState().setActiveItinerary({ ...alpsItinerary(), activity_id: "activity-hiking" });

    expect(engine.getSnapshot().fields).toMatchObject({
      activityId: "activity-hiking",
      organizationId: "org-alps",
      rangeType: "time",
      speedKmh: 8,
    });

    // Another itinerary is another create: its own organization and activity, from the defaults.
    ui.getState().setActiveItinerary({
      ...alpsItinerary(),
      id: "itin-2",
      organization_id: null,
    });

    expect(engine.getSnapshot()).toMatchObject({
      fields: {
        activityId: "activity-running",
        organizationId: null,
        range: 5000,
        rangeType: "distance",
        speedKmh: null,
      },
      inherits: true,
    });
  });

  test("a create whose itinerary closes returns to the fields its pickers start from", () => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary(alpsItinerary());
    ui.getState().resetZoneCreate({ inheritItinerary: true, method: "draw", origin: null });
    const { engine } = harness({ inheritedCollectionIds: ["col-a"], ui });
    engine.subscribe(noop);
    expect(engine.getSnapshot()).toMatchObject({
      fields: { collectionIds: ["col-a"], organizationId: "org-alps" },
      inherits: true,
    });

    ui.getState().setActiveItinerary(null);

    expect(engine.getSnapshot()).toMatchObject({ fields: createDefaults, inherits: false });
  });
});

describe("the name a create follows", () => {
  test("it follows the parameters until the reader types, and never after", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);

    engine.edit({ range: 8000 });
    expect(engine.getSnapshot().fields.name).toBe("8 km by hiking");

    engine.edit({ activityId: "activity-running" });
    expect(engine.getSnapshot().fields.name).toBe("8 km by running");

    engine.edit({ name: "Rescue coverage" });
    engine.edit({ range: 12000 });

    expect(engine.getSnapshot().fields.name).toBe("Rescue coverage");
  });

  test("a proposal's name is taken, and a second proposal's after it", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);

    ui.getState().beginZoneEdit({
      intent: "create",
      level: "danger",
      mode: "polygon",
      name: "Avalanche slope",
      zoneId: "draft-1",
    });
    expect(engine.getSnapshot().fields.name).toBe("Avalanche slope");

    ui.getState().beginZoneEdit({
      intent: "create",
      level: "danger",
      mode: "polygon",
      name: "Cornice",
      zoneId: "draft-1",
    });
    expect(engine.getSnapshot().fields.name).toBe("Cornice");
  });

  test("a proposal's name replaces the name the reader typed, and an undo of the proposal shows theirs again", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    engine.edit({ description: "Typed into the create", name: "Mine" });

    // What `studio.zone.editPropose` writes for a new zone that joins the open create: a draft
    // opened on the reader's own fields, and the proposal as one step of it.
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "draft-1",
    });
    ui.getState().pushZoneDraft(square, { level: "danger", name: "Avalanche path" });

    expect(engine.getSnapshot().fields).toMatchObject({
      description: "Typed into the create",
      level: "danger",
      name: "Avalanche path",
    });

    ui.getState().undoZoneDraft();

    expect(engine.getSnapshot().fields).toMatchObject({
      description: "Typed into the create",
      level: "info",
      name: "Mine",
    });
  });

  test("a create a proposal opened is ready to save as it stands", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });

    ui.getState().beginZoneEdit({
      intent: "create",
      level: "danger",
      mode: "polygon",
      name: "Avalanche path",
      seedGeometry: square,
      zoneId: "draft-1",
    });

    expect(engine.getSnapshot()).toMatchObject({ armed: true, saveOffered: true, saveReady: true });
  });

  test("a name the reader types over a proposal's clears the proposal's from the draft", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "danger",
      mode: "polygon",
      name: "Avalanche path",
      seedGeometry: square,
      zoneId: "draft-1",
    });

    engine.edit({ description: "A description alone clears nothing" });
    expect(ui.getState().zoneEditSession?.name).toBe("Avalanche path");

    engine.edit({ name: "Mine" });

    expect(ui.getState().zoneEditSession?.name).toBeNull();
    expect(engine.getSnapshot().fields.name).toBe("Mine");
  });

  test("a proposal's organization is the one the form shows, and one the reader picks over it is the one a save sends", async () => {
    const { engine, inputsOf, ui } = harness({
      writableOrganizationIds: new Set(["org-root", "org-agent"]),
    });
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "danger",
      mode: "polygon",
      name: "Avalanche path",
      organizationId: "org-agent",
      seedGeometry: square,
      zoneId: "draft-1",
    });
    expect(engine.getSnapshot().fields.organizationId).toBe("org-agent");

    engine.edit({ organizationId: "org-root" });
    expect(engine.getSnapshot().fields.organizationId).toBe("org-root");
    expect(ui.getState().zoneEditSession?.organizationId).toBe("org-root");

    await engine.save();

    expect(inputsOf("studio.zone.editCommit")).toEqual([
      expect.objectContaining({ intent: "create", organizationId: "org-root" }),
    ]);
  });

  test("a reader's pick of no organization over a draw armed under one files the zone under none", async () => {
    const { engine, inputsOf, ui } = harness();
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      organizationId: "org-root",
      seedGeometry: square,
      zoneId: "draft-1",
    });
    engine.edit({ name: "Mine", organizationId: null });

    await engine.save();

    expect(engine.getSnapshot().fields.organizationId).toBeNull();
    expect(inputsOf("studio.zone.editCommit")).toEqual([
      expect.objectContaining({ intent: "create", organizationId: undefined }),
    ]);
  });

  test("a proposal that joins a draft its reader drew names the form, and an undo gives back the name they typed", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    // The reader armed a draw by hand and drew a shape, and typed no name.
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      zoneId: "draft-1",
    });
    ui.getState().pushZoneDraft(square);

    // What `studio.zone.editPropose` writes when it lands on that draft: one step.
    ui.getState().pushZoneDraft(reshaped, { level: "danger", name: "Avalanche path" });
    expect(engine.getSnapshot().fields).toMatchObject({ level: "danger", name: "Avalanche path" });

    // A name the reader types afterwards is shown, and a later proposal fills it again.
    engine.edit({ name: "Mine" });
    expect(engine.getSnapshot().fields.name).toBe("Mine");
    ui.getState().pushZoneDraft(square, { name: "Cornice" });
    expect(engine.getSnapshot().fields.name).toBe("Cornice");

    ui.getState().undoZoneDraft();
    expect(engine.getSnapshot().fields.name).toBe("Mine");
  });

  test("a severity the reader picks for a create is written on the store, where a proposal reads it", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    expect(ui.getState().zoneCreatePickedLevel).toBeNull();

    engine.edit({ name: "A name alone picks no severity" });
    expect(ui.getState().zoneCreatePickedLevel).toBeNull();

    engine.edit({ level: "danger" });
    expect(ui.getState().zoneCreatePickedLevel).toBe("danger");

    engine.edit({ level: "resolved" });
    expect(ui.getState().zoneCreatePickedLevel).toBe("resolved");

    // Another create is nobody's yet.
    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    expect(ui.getState().zoneCreatePickedLevel).toBeNull();
  });

  test("a severity picked over a saved zone marks no create", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());

    engine.edit({ level: "danger" });

    expect(ui.getState().zoneCreatePickedLevel).toBeNull();
  });

  test("a name typed over a saved zone writes nothing on its reshape", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });
    const before = ui.getState().zoneEditSession;

    engine.edit({ name: "Renamed closure" });

    expect(ui.getState().zoneEditSession).toBe(before);
  });

  test("switching to a drawn zone drops the derived name, and keeps a typed one", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);
    expect(engine.getSnapshot().fields.name).toBe("5 km by hiking");

    ui.getState().setZoneCreateMethod("draw");
    expect(engine.getSnapshot().fields.name).toBe("");

    ui.getState().setZoneCreateMethod("reachability");
    engine.edit({ name: "Rescue coverage" });
    ui.getState().setZoneCreateMethod("draw");

    expect(engine.getSnapshot().fields.name).toBe("Rescue coverage");
  });

  test("a saved zone's name is never derived, and a create after it follows again", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);

    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    engine.edit({ range: 3600 });
    expect(engine.getSnapshot().fields.name).toBe("Col closure");

    ui.getState().setActiveZone(null);
    expect(engine.getSnapshot().fields.name).toBe("5 km by hiking");
  });
});

describe("what counts as unsaved", () => {
  test("the store holds whether the form is unsaved: metadata, parameters and shape alike", () => {
    // `studio.zone.publish` and the publication band read it there, since only the form holds
    // what its reader typed.
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    expect(ui.getState().zoneFormUnsaved).toBe(false);

    engine.edit({ name: "Rescue coverage" });
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    engine.edit({ name: "Col closure" });
    expect(ui.getState().zoneFormUnsaved).toBe(false);

    engine.edit({ range: 3600 });
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    engine.edit({ range: 1800 });
    expect(ui.getState().zoneFormUnsaved).toBe(false);
  });

  test("a reshape that leaves the saved shape is unsaved on the store, and one back at it is not", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });
    expect(ui.getState().zoneFormUnsaved).toBe(false);

    ui.getState().pushZoneDraft(reshaped);
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    ui.getState().pushZoneDraft(square);
    expect(ui.getState().zoneFormUnsaved).toBe(false);
  });

  test("the zone the form is bound to written as typed is no longer unsaved", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ description: "Closed until May" });
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    // The save landed: the zone now says what the reader typed.
    ui.getState().setActiveZone(savedZone({ description: "Closed until May", revision: 3 }));

    expect(ui.getState().zoneFormUnsaved).toBe(false);
  });

  test("another zone bound takes the unsaved answer of the one left", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ name: "Rescue coverage" });
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    // The fields are seeded from the next zone, so what was typed into the last is gone.
    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "South face" }));

    expect(ui.getState().zoneFormUnsaved).toBe(false);
  });

  test("a form that parks takes its unsaved answer back, and resuming writes it again", () => {
    const { engine, ui } = harness();
    const release = engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ name: "Rescue coverage" });
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    // The panel closed: nothing it held is anyone's to lose.
    release();
    expect(ui.getState().zoneFormUnsaved).toBe(false);

    // StrictMode mounts it again over the same fields.
    engine.subscribe(noop);
    expect(ui.getState().zoneFormUnsaved).toBe(true);

    engine.dispose();
    expect(ui.getState().zoneFormUnsaved).toBe(false);
  });

  test("a parked engine read in a render writes nothing on the store", () => {
    const { engine, ui } = harness();
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    const setUnsaved = vi.spyOn(ui.getState(), "setZoneFormUnsaved");

    engine.getSnapshot();

    expect(setUnsaved).not.toHaveBeenCalled();
    expect(ui.getState().zoneFormUnsaved).toBe(false);
  });

  test("a bound zone offers Save once its metadata moves, and withdraws it when it moves back", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: false, saveReady: false });

    engine.edit({ description: "Closed until May" });
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: true, saveReady: true });

    engine.edit({ description: "Saved closure" });
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: false, saveReady: false });
  });

  test("a severity that moved is unsaved", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());

    engine.edit({ level: "danger" });

    expect(engine.getSnapshot()).toMatchObject({
      fields: { level: "danger" },
      saveOffered: true,
      saveReady: true,
    });
  });

  test("an armed create is offered at once and ready once a shape is drawn and it is named", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      zoneId: "d-1",
    });
    expect(engine.getSnapshot()).toMatchObject({
      armed: true,
      saveOffered: true,
      saveReady: false,
    });

    ui.getState().pushZoneDraft(square);
    expect(engine.getSnapshot().saveReady).toBe(false);

    engine.edit({ name: "North couloir" });
    expect(engine.getSnapshot().saveReady).toBe(true);
  });

  test("an armed edit is ready while its shape differs from the saved one", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: true, saveReady: false });

    ui.getState().pushZoneDraft(reshaped);
    expect(engine.getSnapshot().saveReady).toBe(true);

    ui.getState().pushZoneDraft(square);
    expect(engine.getSnapshot().saveReady).toBe(false);
  });

  test("a computed zone is unsaved once a parameter leaves the stored query", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: false, saveReady: false });

    engine.edit({ range: 3600 });
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: true, saveReady: true });

    engine.edit({ range: 1800 });
    expect(engine.getSnapshot()).toMatchObject({ saveOffered: false, saveReady: false });
  });

  test("a name, a description or a window the bus refuses blocks the save and says which", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());

    engine.edit({ name: "N" });
    expect(engine.getSnapshot()).toMatchObject({ nameValid: false, saveReady: false });

    engine.edit({ description: "a".repeat(101), name: "North couloir" });
    expect(engine.getSnapshot()).toMatchObject({
      descriptionValid: false,
      nameValid: true,
      saveReady: false,
    });

    engine.edit({
      description: "",
      endAt: new Date("2026-03-01T08:00:00Z"),
      startAt: new Date("2026-03-02T08:00:00Z"),
    });
    expect(engine.getSnapshot()).toMatchObject({
      descriptionValid: true,
      saveReady: false,
      windowValid: false,
    });

    engine.edit({ endAt: new Date("2026-03-03T08:00:00Z") });
    expect(engine.getSnapshot()).toMatchObject({ saveReady: true, windowValid: true });
  });
});

describe("edit", () => {
  test("a switch of measure resets the budget to that measure's default, and drops the pace", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);

    engine.edit({ rangeType: "time" });
    expect(engine.getSnapshot().fields).toMatchObject({ range: 1800, rangeType: "time" });

    engine.edit({ range: 5400, speedKmh: 6 });
    engine.edit({ rangeType: "distance" });

    expect(engine.getSnapshot().fields).toMatchObject({
      range: 5000,
      rangeType: "distance",
      speedKmh: null,
    });
  });

  test("closing the window clears both bounds", () => {
    const { engine } = harness();
    engine.subscribe(noop);
    engine.edit({
      endAt: new Date("2026-03-02T08:00:00Z"),
      startAt: new Date("2026-03-01T08:00:00Z"),
      windowOpen: true,
    });

    engine.edit({ windowOpen: false });

    expect(engine.getSnapshot().fields).toMatchObject({
      endAt: null,
      startAt: null,
      windowOpen: false,
    });
  });

  test("a severity set while a draw is armed recolours the draft through its tool", () => {
    const { calls, engine, ui } = harness();
    engine.subscribe(noop);

    engine.edit({ level: "warning" });
    expect(calls).not.toHaveBeenCalled();

    ui.getState().beginZoneEdit({
      intent: "create",
      level: "warning",
      mode: "polygon",
      zoneId: "d-1",
    });
    engine.edit({ level: "danger" });

    expect(calls).toHaveBeenCalledWith("studio.zone.setLevel", { level: "danger" });
  });

  test("a shape chosen before the draw is armed is the form's, and the session's after", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);

    engine.edit({ mode: "sector" });
    expect(engine.getSnapshot().fields.mode).toBe("sector");

    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "freehand",
      zoneId: "d-1",
    });
    expect(engine.getSnapshot().fields.mode).toBe("freehand");
  });
});

describe("the actions beside the fields", () => {
  test("beginDraw arms a create under an id the ids seam mints", async () => {
    const { calls, engine } = harness();
    engine.subscribe(noop);
    engine.edit({ level: "danger", mode: "sector" });

    // The double answers and arms nothing, so the second draw is one more ask under the next id.
    engine.beginDraw();
    await vi.advanceTimersByTimeAsync(0);
    engine.beginDraw();

    expect(calls.mock.calls).toEqual([
      [
        "studio.zone.editBegin",
        {
          intent: "create",
          level: "danger",
          mode: "sector",
          organizationId: "org-root",
          zoneId: "zone-1",
        },
      ],
      [
        "studio.zone.editBegin",
        {
          intent: "create",
          level: "danger",
          mode: "sector",
          organizationId: "org-root",
          zoneId: "zone-2",
        },
      ],
    ]);
  });

  test("beginDraw with no organization arms a personal zone, and with no shape arms nothing", () => {
    const { calls, engine, inputsOf } = harness({ defaultOrganizationId: null });
    engine.subscribe(noop);

    engine.beginDraw();
    expect(inputsOf("studio.zone.editBegin")).toEqual([
      expect.objectContaining({ organizationId: undefined }),
    ]);

    calls.mockClear();
    engine.edit({ mode: null });
    engine.beginDraw();

    expect(calls).not.toHaveBeenCalled();
  });

  test("setMethod runs its tool and clears what the previous method failed with", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    h.calls.mockImplementation(async (name) =>
      name === PREVIEW ? { code: "invalid-input", error: "x", ok: false } : done,
    );
    h.engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(h.engine.getSnapshot().previewFailure).not.toBeNull();

    h.engine.setMethod("draw");

    expect(h.calls).toHaveBeenCalledWith("studio.zone.setCreateMethod", { method: "draw" });
    expect(h.engine.getSnapshot().previewFailure).toBeNull();
  });

  test("beginOriginPick runs its tool", () => {
    const { calls, engine } = harness();
    engine.subscribe(noop);

    engine.beginOriginPick();

    expect(calls).toHaveBeenCalledWith("studio.zone.beginOriginPick", {});
  });
});

describe("save", () => {
  test("a reachability create persists the query", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    engine.subscribe(noop);

    await engine.save();

    expect(calls.mock.calls).toEqual([
      [
        "studio.zone.create",
        {
          collectionIds: undefined,
          description: undefined,
          endAt: null,
          level: "info",
          mode: "polygon",
          name: "5 km by hiking",
          organizationId: "org-root",
          source: {
            activity: "hiking-and-trail",
            kind: "isochrones",
            location: [6, 45],
            range: 5000,
            range_type: "distance",
            speed: undefined,
          },
          startAt: null,
        },
      ],
    ]);
  });

  test("an armed create commits its session", async () => {
    const { engine, inputsOf, ui } = harness();
    engine.subscribe(noop);
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      organizationId: "org-session",
      zoneId: "draft-1",
    });
    engine.edit({ collectionIds: ["col-1"], name: "North couloir" });

    await engine.save();

    expect(inputsOf("studio.zone.editCommit")).toEqual([
      {
        collectionIds: ["col-1"],
        description: undefined,
        endAt: null,
        intent: "create",
        name: "North couloir",
        organizationId: "org-session",
        startAt: null,
        zoneId: "draft-1",
      },
    ]);
  });

  test("an armed edit commits its session with the metadata", async () => {
    const { engine, inputsOf, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });
    engine.edit({ description: "" });

    await engine.save();

    expect(inputsOf("studio.zone.editCommit")).toEqual([
      {
        description: null,
        endAt: null,
        intent: "edit",
        name: "Col closure",
        startAt: null,
        zoneId: "zone-1",
      },
    ]);
  });

  test("an edit with nothing armed updates the zone, and re-sends a query that moved", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));

    engine.edit({ level: "danger" });
    await engine.save();
    engine.edit({ range: 3600 });
    await engine.save();

    expect(inputsOf("studio.zone.update")).toEqual([
      {
        description: "Saved closure",
        endAt: null,
        level: "danger",
        name: "Col closure",
        source: undefined,
        startAt: null,
        zoneId: "zone-1",
      },
      expect.objectContaining({ source: { ...storedSource, range: 3600 }, zoneId: "zone-1" }),
    ]);
  });

  test("an edit with nothing armed sends nothing for a reader who may not edit the zone", async () => {
    const { calls, engine, ui } = harness({ userId: "user-2", writableOrganizationIds: new Set() });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ description: "Mine now" });

    await engine.save();

    expect(calls).not.toHaveBeenCalled();
    expect(engine.getSnapshot().saving).toBe(false);
  });

  test("a member with write access to the zone's organization may save it", async () => {
    const { engine, inputsOf, ui } = harness({ userId: "user-2" });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ description: "Ours" });

    await engine.save();

    expect(inputsOf("studio.zone.update")).toHaveLength(1);
  });

  test("a drawn create with nothing armed sends nothing", async () => {
    const { calls, engine } = harness();
    engine.subscribe(noop);

    await engine.save();

    expect(calls).not.toHaveBeenCalled();
  });

  test("a second save while the first is in flight sends nothing, and the snapshot says saving", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const answer = deferred();
    h.calls.mockImplementation(async (name) =>
      name === "studio.zone.create" ? answer.promise : done,
    );
    h.engine.subscribe(noop);

    const first = h.engine.save();
    const second = h.engine.save();

    expect(h.engine.getSnapshot()).toMatchObject({ saveReady: false, saving: true });

    answer.settle(done);
    await Promise.all([first, second]);

    expect(h.inputsOf("studio.zone.create")).toHaveLength(1);
    expect(h.engine.getSnapshot()).toMatchObject({ saveReady: true, saving: false });
  });

  test("a refused save is the snapshot's failure, cleared by the next edit and open to a retry", async () => {
    const { engine, inputsOf, calls, ui } = harness();
    const refusal = { code: "conflict", error: "a zone with this name exists", ok: false } as const;
    calls.mockImplementation(async (name) => (name === "studio.zone.update" ? refusal : done));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ name: "Taken name" });

    await engine.save();

    expect(engine.getSnapshot()).toMatchObject({
      fields: { name: "Taken name" },
      saveFailure: refusal,
      saveReady: true,
      saving: false,
    });

    engine.edit({ name: "Free name" });
    expect(engine.getSnapshot().saveFailure).toBeNull();

    await engine.save();
    expect(inputsOf("studio.zone.update")).toHaveLength(2);
  });

  test("a save clears the failure of the one before it while it runs", async () => {
    const { engine, calls, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => ({ code: "conflict", error: "taken", ok: false }));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ level: "danger" });
    await engine.save();
    expect(engine.getSnapshot().saveFailure).not.toBeNull();

    calls.mockImplementationOnce(async () => answer.promise);
    const retry = engine.save();

    expect(engine.getSnapshot().saveFailure).toBeNull();

    answer.settle(done);
    await retry;
  });

  test("a create that lost some of its collections says so in a warning", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    h.calls.mockImplementation(async (name) =>
      name === "studio.zone.create"
        ? {
            data: { failedCollectionIds: ["col-a", "col-b"], zoneId: "zone-new" },
            ok: true,
            summary: "",
          }
        : done,
    );
    h.engine.subscribe(noop);

    await h.engine.save();

    expect(h.inputsOf("studio.alert.show")).toEqual([
      {
        level: "warning",
        message: enStrings.zoneForm.collectionAttachWarning(2),
      },
    ]);
    expect(h.engine.getSnapshot().saveFailure).toBeNull();
  });

  test("its dispatch answers each tool by that tool's own data", () => {
    type Created = Awaited<ReturnType<typeof typedDispatch<"studio.zone.create">>>;
    type Committed = Awaited<ReturnType<typeof typedDispatch<"studio.zone.editCommit">>>;
    type Updated = Awaited<ReturnType<typeof typedDispatch<"studio.zone.update">>>;

    // The warning above is read off these: a create names the collections it lost, a commit
    // does when it creates, and an update of a saved zone names none.
    expect(
      holds<
        Same<
          Created,
          ToolResult<{ failedCollectionIds: string[]; opened: boolean; zoneId: string }>
        >
      >(true),
    ).toBe(true);
    expect(
      holds<
        Same<Committed, ToolResult<{ failedCollectionIds: string[]; zoneId: string } | undefined>>
      >(true),
    ).toBe(true);
    expect(holds<Same<Updated, ToolResult<{ overtaken: boolean }>>>(true)).toBe(true);
  });

  test("a zone the save binds seeds the form from what was stored", async () => {
    // The create tool sets the zone it made active, which is the store change a save ends on.
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    h.calls.mockImplementation(async (name) => {
      if (name === "studio.zone.create") {
        ui.getState().setActiveZone(savedZone({ name: "5 km by hiking", source: storedSource }));
      }

      return done;
    });
    h.engine.subscribe(noop);

    await h.engine.save();

    expect(h.engine.getSnapshot()).toMatchObject({
      fields: { name: "5 km by hiking" },
      saveOffered: false,
      saving: false,
      zoneId: "zone-1",
    });
  });
});

describe("the failures a snapshot carries answer for its zone", () => {
  const refusal = { code: "conflict", error: "a zone with this name exists", ok: false } as const;
  const noWay = { code: "invalid-input", detail: "No way near.", error: "x", ok: false } as const;

  test("a refused save does not follow the form to another zone", async () => {
    const { calls, engine, ui } = harness();
    calls.mockImplementation(async (name) => (name === "studio.zone.update" ? refusal : done));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ level: "danger" });
    await engine.save();
    expect(engine.getSnapshot()).toMatchObject({ saveFailure: refusal, zoneId: "zone-1" });

    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));

    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, zoneId: "zone-2" });
  });

  test("a refused save stays through a store write that binds the same zone again", async () => {
    const { calls, engine, ui } = harness();
    calls.mockImplementation(async (name) => (name === "studio.zone.update" ? refusal : done));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ level: "danger" });
    await engine.save();

    // A peer's write lands: the same zone, as another object.
    ui.getState().setActiveZone(savedZone({ revision: 3 }));

    expect(engine.getSnapshot()).toMatchObject({ saveFailure: refusal, zoneId: "zone-1" });
  });

  test("a refusal that lands after another zone is bound is dropped, and the next save is free", async () => {
    const { calls, engine, inputsOf, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ level: "danger" });
    const save = engine.save();
    expect(engine.getSnapshot().saving).toBe(true);

    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));
    answer.settle(refusal);
    await save;

    expect(engine.getSnapshot()).toMatchObject({
      saveFailure: null,
      saving: false,
      zoneId: "zone-2",
    });

    engine.edit({ level: "danger" });
    await engine.save();

    expect(inputsOf("studio.zone.update")).toEqual([
      expect.objectContaining({ zoneId: "zone-1" }),
      expect.objectContaining({ zoneId: "zone-2" }),
    ]);
  });

  test("a refused create does not follow the form to a saved zone, nor a refused edit to a create", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) =>
      name === "studio.zone.create" || name === "studio.zone.update" ? refusal : done,
    );
    engine.subscribe(noop);
    await engine.save();
    expect(engine.getSnapshot()).toMatchObject({ saveFailure: refusal, zoneId: null });

    ui.getState().setActiveZone(savedZone());
    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, zoneId: "zone-1" });

    engine.edit({ level: "danger" });
    await engine.save();
    expect(engine.getSnapshot().saveFailure).toEqual(refusal);

    ui.getState().setActiveZone(null);
    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, zoneId: null });
  });

  test("a create's failed preview does not follow the form to a saved zone", async () => {
    // A drawn zone asks for no preview, so nothing after the bind would answer the failure away.
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === PREVIEW ? noWay : done));
    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(engine.getSnapshot()).toMatchObject({ previewFailure: noWay, zoneId: null });

    ui.getState().setActiveZone(savedZone());

    expect(engine.getSnapshot()).toMatchObject({ previewFailure: null, zoneId: "zone-1" });
  });

  test("a computed zone's failed preview does not follow the form to the next computed zone", async () => {
    const { calls, engine, ui } = harness();
    calls.mockImplementation(async (name) => (name === PREVIEW ? noWay : done));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    seedReachability(ui);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(engine.getSnapshot()).toMatchObject({ previewFailure: noWay, zoneId: "zone-1" });

    ui.getState().setActiveZone(
      savedZone({ id: "zone-2", source: { ...storedSource, range: 900 } }),
    );

    expect(engine.getSnapshot()).toMatchObject({ previewFailure: null, zoneId: "zone-2" });
  });

  test("a method another writer of the store switches clears both failures, as setMethod does", async () => {
    // `studio.zone.setCreateMethod` is a tool an agent or a host runs too, and it writes the
    // store the form reads: the form it leaves on a drawn create answers no reachability query.
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => {
      if (name === PREVIEW) {
        return noWay;
      }

      return name === "studio.zone.create" ? refusal : done;
    });
    engine.subscribe(noop);
    await engine.save();
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(engine.getSnapshot()).toMatchObject({ previewFailure: noWay, saveFailure: refusal });

    ui.getState().setZoneCreateMethod("draw");

    expect(engine.getSnapshot()).toMatchObject({
      method: "draw",
      previewFailure: null,
      saveFailure: null,
    });

    // Back on the query, the form shows no answer until a preview gives one.
    calls.mockImplementation(async () => done);
    ui.getState().setZoneCreateMethod("reachability");

    expect(engine.getSnapshot()).toMatchObject({ method: "reachability", previewFailure: null });
  });

  test("a preview's failure leaves with the query: an origin that goes takes it away", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === PREVIEW ? noWay : done));
    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(engine.getSnapshot().previewFailure).toEqual(noWay);

    seedReachability(ui, null);

    expect(engine.getSnapshot().previewFailure).toBeNull();

    // The same origin placed again states the same query, and shows no answer until its own
    // preview gives one.
    seedReachability(ui);

    expect(engine.getSnapshot().previewFailure).toBeNull();

    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(engine.getSnapshot().previewFailure).toEqual(noWay);
  });

  test("a parked engine shows no preview failure for a form with no query", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === PREVIEW ? noWay : done));
    const release = engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    release();
    expect(engine.getSnapshot().previewFailure).toEqual(noWay);

    // Parked, it follows no preview, so nothing drops the failure it holds: the read does.
    seedReachability(ui, null);

    expect(engine.getSnapshot().previewFailure).toBeNull();
  });

  test("a refused create that lands after the method switched is dropped", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    const answer = deferred();
    calls.mockImplementation(async (name) =>
      name === "studio.zone.create" ? answer.promise : done,
    );
    engine.subscribe(noop);
    const save = engine.save();

    ui.getState().setZoneCreateMethod("draw");
    answer.settle(refusal);
    await save;

    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, saving: false });
  });

  test("a preview's failure that lands after another zone is bound is dropped, whatever its query", async () => {
    // A save that lands while the preview is still out binds the zone its query is stored as:
    // the same query under another subject, so the key a preview is asked by does not move.
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine, inputsOf } = harness({ ui });
    const answer = deferred();
    calls.mockImplementation(async (name) => (name === PREVIEW ? answer.promise : done));
    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(inputsOf(PREVIEW)).toHaveLength(1);

    ui.getState().setActiveZone(
      savedZone({
        level: "info",
        source: {
          activity: "hiking-and-trail",
          kind: "isochrones",
          location: [6, 45],
          range: 5000,
          range_type: "distance",
        },
      }),
    );
    answer.settle(noWay);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(engine.getSnapshot()).toMatchObject({ previewFailure: null, zoneId: "zone-1" });
    // The query is the one already asked about, so the bind asks nothing again.
    expect(inputsOf(PREVIEW)).toHaveLength(1);
  });

  test("a refused create does not follow the form to a create begun inside an itinerary", async () => {
    // The map menu's reachability entry over an open zone panel: another create, with the
    // itinerary's organization, activity and collections, and nothing the plain one was refused.
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === "studio.zone.create" ? refusal : done));
    engine.subscribe(noop);
    await engine.save();
    expect(engine.getSnapshot()).toMatchObject({ inherits: false, saveFailure: refusal });

    ui.getState().setActiveItinerary(alpsItinerary());
    ui.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6, 45],
    });

    expect(engine.getSnapshot()).toMatchObject({
      fields: { organizationId: "org-alps" },
      inherits: true,
      saveFailure: null,
    });
  });

  test("a refusal that lands after a create begun inside an itinerary replaced a plain one is dropped", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    const answer = deferred();
    calls.mockImplementation(async (name) =>
      name === "studio.zone.create" ? answer.promise : done,
    );
    engine.subscribe(noop);
    const save = engine.save();

    ui.getState().setActiveItinerary(alpsItinerary());
    ui.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6, 45],
    });
    answer.settle(refusal);
    await save;

    expect(engine.getSnapshot()).toMatchObject({
      inherits: true,
      saveFailure: null,
      saving: false,
    });
  });

  test("a create's failed preview does not follow the form to a create begun inside an itinerary", async () => {
    // The itinerary's activity is the plain create's too, so the two creates state one query.
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine, inputsOf } = harness({ ui });
    const answer = deferred();
    calls.mockImplementation(async (name) => (name === PREVIEW ? answer.promise : done));
    engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(inputsOf(PREVIEW)).toHaveLength(1);

    ui.getState().setActiveItinerary({ ...alpsItinerary(), activity_id: "activity-hiking" });
    ui.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6, 45],
    });
    answer.settle(noWay);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    expect(engine.getSnapshot()).toMatchObject({ inherits: true, previewFailure: null });
  });

  test("a create that binds its zone and lost a collection still says so", async () => {
    // The bind is a change of zone, which drops a refusal on its way. A warning is about the
    // zone the save made, so it is raised all the same.
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    h.calls.mockImplementation(async (name) => {
      if (name !== "studio.zone.create") {
        return done;
      }

      ui.getState().setActiveZone(savedZone({ source: storedSource }));

      return {
        data: { failedCollectionIds: ["col-a"], zoneId: "zone-new" },
        ok: true,
        summary: "",
      };
    });
    h.engine.subscribe(noop);

    await h.engine.save();

    expect(h.inputsOf("studio.alert.show")).toEqual([
      { level: "warning", message: enStrings.zoneForm.collectionAttachWarning(1) },
    ]);
  });
});

describe("a zone written again under the id the form is bound to", () => {
  test("a peer's save keeps what the reader typed, and a field they left follows the zone", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ name: "Typed and not saved" });

    // A peer's save lands: the same zone, as another object, with another description.
    ui.getState().setActiveZone(savedZone({ description: "A peer's words", revision: 3 }));

    expect(engine.getSnapshot()).toMatchObject({
      fields: { description: "A peer's words", name: "Typed and not saved" },
      saveOffered: true,
      zoneId: "zone-1",
    });
  });

  test("every field the reader moved stays: the description, the severity and the window", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    const start = new Date("2026-03-01T08:00:00Z");
    engine.edit({ description: "Mine", level: "danger", startAt: start, windowOpen: true });

    ui.getState().setActiveZone(
      savedZone({ end_at: new Date("2026-04-01T08:00:00Z"), name: "A peer's name", revision: 3 }),
    );

    // The window is one answer: the reader's stands whole, with no bound a peer chose in it.
    expect(engine.getSnapshot().fields).toMatchObject({
      description: "Mine",
      endAt: null,
      level: "danger",
      name: "A peer's name",
      startAt: start,
      windowOpen: true,
    });
  });

  test("a severity the reader left follows the zone, and the form reads saved", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());

    ui.getState().setActiveZone(savedZone({ level: "danger", revision: 3 }));

    expect(engine.getSnapshot()).toMatchObject({ fields: { level: "danger" }, saveOffered: false });
  });

  test("a reader who typed an end alone keeps their window whole over a peer's start", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    const end = new Date("2026-04-01T08:00:00Z");
    engine.edit({ endAt: end, windowOpen: true });

    ui.getState().setActiveZone(
      savedZone({ revision: 3, start_at: new Date("2026-03-01T08:00:00Z") }),
    );

    expect(engine.getSnapshot().fields).toMatchObject({ endAt: end, startAt: null });
  });

  test("a window the reader left follows the zone, opened or closed with it", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    const end = new Date("2026-04-01T08:00:00Z");

    ui.getState().setActiveZone(savedZone({ end_at: end, revision: 3 }));
    expect(engine.getSnapshot().fields).toMatchObject({ endAt: end, windowOpen: true });

    ui.getState().setActiveZone(savedZone({ revision: 4 }));
    expect(engine.getSnapshot().fields).toMatchObject({ endAt: null, windowOpen: false });
  });

  test("the reader's own save lands as stored: the name it trimmed is the name shown", async () => {
    const { calls, engine, ui } = harness();
    calls.mockImplementation(async (name) => {
      if (name === "studio.zone.update") {
        ui.getState().setActiveZone(savedZone({ name: "North face", revision: 3 }));
      }

      return done;
    });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ name: "  North face  " });

    await engine.save();

    expect(engine.getSnapshot()).toMatchObject({
      fields: { name: "North face" },
      saveOffered: false,
    });
  });

  test("a computed zone's parameters the reader moved stay, and follow the zone when left", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));

    // Left alone, they follow what a peer stored.
    ui.getState().setActiveZone(
      savedZone({ revision: 3, source: { ...storedSource, range: 2400 } }),
    );
    expect(engine.getSnapshot().fields).toMatchObject({ range: 2400, speedKmh: 8 });

    // Moved, they are the reader's, every one of them: a query is one answer.
    engine.edit({ range: 3600 });
    ui.getState().setActiveZone(
      savedZone({ revision: 4, source: { ...storedSource, range: 900, speed: 12 } }),
    );
    expect(engine.getSnapshot().fields).toMatchObject({ range: 3600, speedKmh: 8 });
  });

  test("a window the reader opened and has not filled stays open when a peer writes the zone", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ windowOpen: true });

    ui.getState().setActiveZone(savedZone({ description: "A peer's words", revision: 3 }));

    // Neither bound is typed yet: the open window alone is the reader's answer.
    expect(engine.getSnapshot().fields).toMatchObject({
      description: "A peer's words",
      endAt: null,
      startAt: null,
      windowOpen: true,
    });
  });
});

describe("a catalog replaced under a computed zone", () => {
  test("one that lands after the reader moved a parameter still resolves the stored activity", () => {
    const { config, engine, ui } = harness({ activities: [] });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    ui.getState().setZoneCreateOrigin([6, 45]);
    expect(engine.getSnapshot().fields.activityId).toBeNull();

    // The reader moves the budget before the host's catalog lands.
    engine.edit({ range: 3600 });
    engine.configure({ ...config, activities: CATALOG });

    // The stored query names running, and the reader chose no other activity.
    expect(engine.getSnapshot()).toMatchObject({
      fields: { activityId: "activity-running", range: 3600, rangeType: "time", speedKmh: 8 },
      saveReady: true,
    });
  });

  test("an activity the reader picked stays, and so does the budget beside it", () => {
    const { config, engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    engine.edit({ activityId: "activity-hiking", range: 3600 });

    engine.configure({ ...config, activities: [...CATALOG] });

    expect(engine.getSnapshot().fields).toMatchObject({
      activityId: "activity-hiking",
      range: 3600,
      speedKmh: 8,
    });
  });

  test("a zone written again in the pass its catalog lands follows both", () => {
    const { config, engine, ui } = harness({ activities: [] });
    const unsubscribe = engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    expect(engine.getSnapshot().fields.activityId).toBeNull();

    // Parked, the engine reads the catalog and the peer's write in one pass on its next read.
    unsubscribe();
    engine.configure({ ...config, activities: CATALOG });
    ui.getState().setActiveZone(
      savedZone({ revision: 3, source: { ...storedSource, range: 2400 } }),
    );

    expect(engine.getSnapshot().fields).toMatchObject({
      activityId: "activity-running",
      range: 2400,
      speedKmh: 8,
    });
  });
});

describe("a draw that is refused", () => {
  const refusal = {
    code: "edit-in-progress",
    error: "edit-in-progress: point",
    ok: false,
  } as const;

  test("a refused studio.zone.editBegin is the snapshot's drawFailure", async () => {
    const { calls, engine } = harness();
    calls.mockImplementation(async (name) => (name === "studio.zone.editBegin" ? refusal : done));
    const listener = vi.fn();
    engine.subscribe(listener);
    expect(engine.getSnapshot().drawFailure).toBeNull();

    engine.beginDraw();
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.getSnapshot().drawFailure).toEqual(refusal);
    expect(listener).toHaveBeenCalled();
  });

  test("the next draw clears it while it is asked, and a session that arms clears it for good", async () => {
    const { calls, engine, ui } = harness();
    calls.mockImplementationOnce(async () => refusal);
    engine.subscribe(noop);
    engine.beginDraw();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().drawFailure).toEqual(refusal);

    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.beginDraw();
    expect(engine.getSnapshot().drawFailure).toBeNull();
    answer.settle(refusal);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().drawFailure).toEqual(refusal);

    ui.getState().beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });
    expect(engine.getSnapshot().drawFailure).toBeNull();
    ui.getState().cancelZoneEdit();
    expect(engine.getSnapshot().drawFailure).toBeNull();
  });

  test("it does not follow the form to a saved zone, and one that lands there is dropped", async () => {
    const { calls, engine, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);

    engine.beginDraw();
    ui.getState().setActiveZone(savedZone());
    answer.settle(refusal);
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.getSnapshot()).toMatchObject({ drawFailure: null, zoneId: "zone-1" });
  });

  test("beginDraw asks for nothing while a zone is bound, a session is armed or a draw is asked", async () => {
    const { calls, engine, ui } = harness();
    engine.subscribe(noop);

    ui.getState().setActiveZone(savedZone());
    engine.beginDraw();
    expect(calls).not.toHaveBeenCalled();

    ui.getState().setActiveZone(null);
    ui.getState().beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });
    engine.beginDraw();
    expect(calls).not.toHaveBeenCalled();

    ui.getState().cancelZoneEdit();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.beginDraw();
    engine.beginDraw();
    expect(calls).toHaveBeenCalledTimes(1);

    answer.settle(done);
    await vi.advanceTimersByTimeAsync(0);
    engine.beginDraw();
    expect(calls).toHaveBeenCalledTimes(2);
  });
});

describe("a personal zone beside a default organization", () => {
  test("an organization the reader clears stays cleared, and the draw and the save file it nowhere", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(noop);
    expect(engine.getSnapshot().fields.organizationId).toBe("org-root");

    engine.edit({ organizationId: null });

    expect(engine.getSnapshot().fields.organizationId).toBeNull();

    await engine.save();
    expect(inputsOf("studio.zone.create")).toEqual([
      expect.objectContaining({ organizationId: undefined }),
    ]);
  });

  test("the next create is filed under the default again", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    engine.edit({ organizationId: null });

    ui.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });

    expect(engine.getSnapshot().fields.organizationId).toBe("org-root");
  });
});

describe("a save in flight answers for the zone it was sent for", () => {
  test("a zone bound while another's save is in flight reads no save in flight, and saves", async () => {
    const { calls, engine, inputsOf, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ level: "danger" });
    const first = engine.save();
    expect(engine.getSnapshot()).toMatchObject({ saving: true, zoneId: "zone-1" });

    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));
    engine.edit({ level: "danger" });

    expect(engine.getSnapshot()).toMatchObject({
      saveReady: true,
      saving: false,
      zoneId: "zone-2",
    });

    await engine.save();
    expect(inputsOf("studio.zone.update")).toEqual([
      expect.objectContaining({ zoneId: "zone-1" }),
      expect.objectContaining({ zoneId: "zone-2" }),
    ]);

    answer.settle(done);
    await first;
  });

  test("the zone whose save is in flight still reads it when the form comes back to it", async () => {
    const { calls, engine, inputsOf, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);
    const zone = savedZone();
    ui.getState().setActiveZone(zone);
    engine.edit({ level: "danger" });
    const first = engine.save();

    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));
    ui.getState().setActiveZone(zone);
    engine.edit({ level: "danger" });

    expect(engine.getSnapshot()).toMatchObject({ saveReady: false, saving: true });
    await engine.save();
    expect(inputsOf("studio.zone.update")).toHaveLength(1);

    answer.settle(done);
    await first;
    expect(engine.getSnapshot().saving).toBe(false);
  });
});

describe("a pace beside a distance budget", () => {
  test("an edit that names one does not hold, so a later switch to time rides none", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);
    expect(engine.getSnapshot().fields.rangeType).toBe("distance");

    engine.edit({ speedKmh: 8 });
    expect(engine.getSnapshot().fields.speedKmh).toBeNull();

    engine.edit({ rangeType: "time" });
    expect(engine.getSnapshot().fields.speedKmh).toBeNull();
  });

  test("an edit naming the time measure and a pace keeps the pace, and one naming distance drops it", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);

    engine.edit({ rangeType: "time", speedKmh: 8 });
    expect(engine.getSnapshot().fields.speedKmh).toBe(8);

    engine.edit({ rangeType: "distance", speedKmh: 8 });
    expect(engine.getSnapshot().fields.speedKmh).toBeNull();
  });
});

describe("a second entry into the create surface", () => {
  test("with the same seed starts from the defaults: no field and no refusal of the first", async () => {
    const { calls, engine, ui } = harness();
    const drawSeed = { inheritItinerary: false, method: "draw", origin: null } as const;
    ui.getState().resetZoneCreate(drawSeed);
    calls.mockImplementation(async (name) =>
      name === "studio.zone.editBegin"
        ? { code: "edit-in-progress", error: "edit-in-progress: point", ok: false }
        : done,
    );
    engine.subscribe(noop);
    const start = new Date("2026-03-01T08:00:00Z");
    engine.edit({
      description: "Typed in the first",
      level: "danger",
      mode: "sector",
      name: "First create",
      startAt: start,
      windowOpen: true,
    });
    engine.beginDraw();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().drawFailure).not.toBeNull();

    ui.getState().resetZoneCreate(drawSeed);

    expect(engine.getSnapshot()).toMatchObject({
      drawFailure: null,
      fields: createDefaults,
      saveFailure: null,
    });
  });

  test("a reachability create entered again follows its parameters by name again", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { engine } = harness({ ui });
    engine.subscribe(noop);
    engine.edit({ name: "Typed", range: 3000 });

    seedReachability(ui);

    expect(engine.getSnapshot().fields).toMatchObject({ name: "5 km by hiking", range: 5000 });
  });

  test("a saved zone bound over a create is not a second create when its origin is seeded", () => {
    // Opening a computed zone seeds the create slots with its origin, which moves the serial.
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    engine.edit({ name: "Typed over the zone" });

    ui.getState().resetZoneCreate({
      inheritItinerary: false,
      method: "reachability",
      origin: [6, 45],
    });

    expect(engine.getSnapshot().fields.name).toBe("Typed over the zone");
  });
});

describe("a listener that throws", () => {
  /**
   * Holds every task queued on a microtask, where the runtime would raise what a listener threw.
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

  test("stops neither the edit nor the listeners after it, and its fault is raised apart", () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the listener broke");
    const { engine } = harness();
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);
    after.mockClear();
    surfaced.length = 0;

    expect(() => {
      engine.edit({ name: "North couloir" });
    }).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().fields.name).toBe("North couloir");
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("a save under one keeps its own outcome", async () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the listener broke");
    const ui = createUiStore();
    seedReachability(ui);
    const { engine, inputsOf } = harness({ ui });
    engine.subscribe(() => {
      throw fault;
    });

    await expect(engine.save()).resolves.toBeUndefined();

    expect(inputsOf("studio.zone.create")).toHaveLength(1);
    expect(engine.getSnapshot().saving).toBe(false);
    for (const raise of surfaced) {
      expect(raise).toThrow(fault);
    }
  });

  test("a store write under one reaches the store's other subscribers", () => {
    surfacedFaults();
    const { engine, ui } = harness();
    engine.subscribe(() => {
      throw new Error("the listener broke");
    });
    const other = vi.fn();
    ui.subscribe(other);

    expect(() => {
      ui.getState().setActiveZone(savedZone());
    }).not.toThrow();

    expect(other).toHaveBeenCalledTimes(1);
  });
});

describe("a store write that moves nothing the form reads", () => {
  test("runs no pass: no name and no description is parsed", () => {
    const { engine, ui } = harness();
    const listener = vi.fn();
    engine.subscribe(listener);
    ui.getState().setActiveZone(savedZone());
    listener.mockClear();
    const parsedName = vi.spyOn(zoneNameSchema, "safeParse");
    const parsedDescription = vi.spyOn(zoneDescriptionSchema, "safeParse");
    // A pass reads the store once and a notification that moves nothing reads it never, so the
    // actions are taken before the spy and the spy sees the engine's reads alone.
    const actions = ui.getState();
    const read = vi.spyOn(ui, "getState");

    actions.select({ id: "seg-1", kind: "segment" });
    actions.setZoneOriginPicking(true);

    expect(read).not.toHaveBeenCalled();
    expect(parsedName).not.toHaveBeenCalled();
    expect(parsedDescription).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();

    read.mockRestore();
    parsedName.mockRestore();
    parsedDescription.mockRestore();
  });

  test("a drag's live frames parse no name and no description either", () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });
    const parsedName = vi.spyOn(zoneNameSchema, "safeParse");

    ui.getState().setZoneEditLiveDraft(reshaped);
    ui.getState().setZoneEditLiveDraft(square);

    expect(parsedName).not.toHaveBeenCalled();
    expect(engine.getSnapshot().armed).toBe(true);

    parsedName.mockRestore();
  });

  test("a parked engine still answers for a store that moved only elsewhere", () => {
    const { engine, ui } = harness();
    ui.getState().setActiveZone(savedZone());
    const before = engine.getSnapshot();

    ui.getState().setZoneOriginPicking(true);

    expect(engine.getSnapshot()).toBe(before);
  });
});

describe("an origin pick that is refused", () => {
  const refusal = {
    code: "edit-in-progress",
    error: "another edit is already armed: finish or cancel it before picking a point",
    ok: false,
  } as const;
  const PICK = "studio.zone.beginOriginPick";

  test("a refused studio.zone.beginOriginPick is the snapshot's pickFailure", async () => {
    const ui = createUiStore();
    seedReachability(ui, null);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === PICK ? refusal : done));
    const listener = vi.fn();
    engine.subscribe(listener);
    expect(engine.getSnapshot().pickFailure).toBeNull();

    engine.beginOriginPick();
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.getSnapshot().pickFailure).toEqual(refusal);
    expect(listener).toHaveBeenCalled();
  });

  test("the next pick clears it while it is asked, and an origin that lands clears it for good", async () => {
    const ui = createUiStore();
    seedReachability(ui, null);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === PICK ? refusal : done));
    engine.subscribe(noop);
    engine.beginOriginPick();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().pickFailure).toEqual(refusal);

    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.beginOriginPick();
    expect(engine.getSnapshot().pickFailure).toBeNull();
    answer.settle(refusal);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getSnapshot().pickFailure).toEqual(refusal);

    ui.getState().setZoneCreateOrigin([6, 45]);
    expect(engine.getSnapshot().pickFailure).toBeNull();
  });

  test("of two picks, the refusal of the one asked first is dropped", async () => {
    const ui = createUiStore();
    seedReachability(ui, null);
    const { calls, engine } = harness({ ui });
    const first = deferred();
    calls.mockImplementationOnce(async () => first.promise);
    engine.subscribe(noop);

    engine.beginOriginPick();
    engine.beginOriginPick();
    await vi.advanceTimersByTimeAsync(0);
    first.settle(refusal);
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.getSnapshot().pickFailure).toBeNull();
  });

  test("it does not follow the form to a saved zone, and one that lands there is dropped", async () => {
    const ui = createUiStore();
    seedReachability(ui, null);
    const { calls, engine } = harness({ ui });
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);

    engine.beginOriginPick();
    ui.getState().setActiveZone(savedZone());
    answer.settle(refusal);
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.getSnapshot()).toMatchObject({ pickFailure: null, zoneId: "zone-1" });
  });
});

describe("a switch of method or a severity that is refused", () => {
  const denied = { code: "capability-denied", error: "no editor capability", ok: false } as const;

  test("a refused studio.zone.setCreateMethod keeps what the method that stands failed with", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const h = harness({ ui });
    const unroutable = { code: "invalid-input", error: "no routable way", ok: false } as const;
    h.calls.mockImplementation(async (name) => {
      if (name === PREVIEW) {
        return unroutable;
      }

      return name === "studio.zone.setCreateMethod" ? denied : done;
    });
    h.engine.subscribe(noop);
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);
    expect(h.engine.getSnapshot().previewFailure).toEqual(unroutable);

    h.engine.setMethod("draw");
    await vi.advanceTimersByTimeAsync(0);

    // The method stands, since its tool refused the switch, and so does its preview's failure.
    expect(h.engine.getSnapshot()).toMatchObject({
      method: "reachability",
      previewFailure: unroutable,
    });
  });

  test("a refused studio.zone.setLevel leaves the form on the severity the draft is painted in", async () => {
    const { calls, engine, ui } = harness();
    calls.mockImplementation(async (name) => (name === "studio.zone.setLevel" ? denied : done));
    engine.subscribe(noop);
    ui.getState().beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });

    engine.edit({ level: "danger" });
    await vi.advanceTimersByTimeAsync(0);
    // The session ends, and the form shows its own severity again: the one the draft kept.
    ui.getState().cancelZoneEdit();

    expect(engine.getSnapshot().fields.level).toBe("info");
  });

  test("a severity the tool takes is the form's own once the session ends", async () => {
    const { engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });

    engine.edit({ level: "danger" });
    await vi.advanceTimersByTimeAsync(0);
    ui.getState().cancelZoneEdit();

    expect(engine.getSnapshot().fields.level).toBe("danger");
  });
});

describe("a catalog that lists the chosen activity no more", () => {
  /** The catalog with running taken out of it. */
  const withoutRunning: readonly CategoryActivities[] = CATALOG.map((category) => ({
    ...category,
    children: category.children.filter((activity) => activity.id !== "activity-running"),
  }));

  test("a create seeds its activity again, and states a query its reader can save", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { config, engine } = harness({ ui });
    engine.subscribe(noop);
    engine.edit({ activityId: "activity-running" });
    expect(engine.getSnapshot().fields.activityId).toBe("activity-running");

    engine.configure({ ...config, activities: withoutRunning });
    await vi.advanceTimersByTimeAsync(ZONE_PREVIEW_DEBOUNCE_MS);

    // The id names nothing in the catalog that replaced it, so the create starts from the
    // first activity a router routes, as it does with none chosen.
    expect(engine.getSnapshot()).toMatchObject({
      fields: { activityId: "activity-hiking" },
      saveReady: true,
    });
  });

  test("a computed zone takes the activity it is stored with again", () => {
    const { config, engine, ui } = harness();
    engine.subscribe(noop);
    ui.getState().setActiveZone(
      savedZone({ source: { ...storedSource, activity: "hiking-and-trail" } }),
    );
    engine.edit({ activityId: "activity-running" });

    engine.configure({ ...config, activities: withoutRunning });

    expect(engine.getSnapshot().fields.activityId).toBe("activity-hiking");
  });

  test("an empty catalog is one not resolved yet, and drops nothing", () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { config, engine } = harness({ ui });
    engine.subscribe(noop);
    engine.edit({ activityId: "activity-running" });

    engine.configure({ ...config, activities: [] });

    expect(engine.getSnapshot().fields.activityId).toBe("activity-running");
  });
});

describe("a severity a collaborator writes under an armed reshape", () => {
  /** A harness whose `studio.zone.setLevel` writes the session, as the tool does. */
  const armed = () => {
    const h = harness();
    h.calls.mockImplementation(async (name, input) => {
      if (name === "studio.zone.setLevel") {
        h.ui.getState().setZoneEditLevel((input as { level: "danger" | "info" }).level);
      }

      return done;
    });
    h.engine.subscribe(noop);
    h.ui.getState().setActiveZone(savedZone());
    h.ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });

    return h;
  };

  test("the session's severity follows it, so the form reads saved and a save writes nothing back", async () => {
    const { engine, inputsOf, ui } = armed();
    expect(engine.getSnapshot()).toMatchObject({ fields: { level: "warning" }, saveReady: false });

    ui.getState().setActiveZone(savedZone({ level: "danger", revision: 3 }));
    await vi.advanceTimersByTimeAsync(0);

    expect(inputsOf("studio.zone.setLevel")).toEqual([{ level: "danger" }]);
    expect(engine.getSnapshot()).toMatchObject({ fields: { level: "danger" }, saveReady: false });
  });

  test("a severity the reader moved is theirs, and follows nothing", async () => {
    const { engine, inputsOf, ui } = armed();
    engine.edit({ level: "info" });
    await vi.advanceTimersByTimeAsync(0);

    ui.getState().setActiveZone(savedZone({ level: "danger", revision: 3 }));
    await vi.advanceTimersByTimeAsync(0);

    // One call: the reader's own. Their severity stands, and reads unsaved against the zone's.
    expect(inputsOf("studio.zone.setLevel")).toEqual([{ level: "info" }]);
    expect(engine.getSnapshot()).toMatchObject({ fields: { level: "info" }, saveReady: true });
  });
});

describe("a save refused once the form has come back to its zone", () => {
  test("the refusal is kept: it answers for the zone the form shows", async () => {
    const { calls, engine, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);
    const zone = savedZone();
    ui.getState().setActiveZone(zone);
    engine.edit({ level: "danger" });
    const saving = engine.save();

    // The form leaves the zone and comes back to it while the save is out.
    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));
    ui.getState().setActiveZone(zone);
    expect(engine.getSnapshot()).toMatchObject({ saving: true, zoneId: "zone-1" });

    const refusal = { code: "conflict", error: "a zone with this name exists", ok: false } as const;
    answer.settle(refusal);
    await saving;

    expect(engine.getSnapshot()).toMatchObject({
      saveFailure: refusal,
      saving: false,
      zoneId: "zone-1",
    });
  });

  test("a refusal that lands while the form shows another zone is still dropped", async () => {
    const { calls, engine, ui } = harness();
    const answer = deferred();
    calls.mockImplementationOnce(async () => answer.promise);
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    engine.edit({ level: "danger" });
    const saving = engine.save();

    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));
    answer.settle({ code: "conflict", error: "a zone with this name exists", ok: false });
    await saving;

    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, zoneId: "zone-2" });
  });
});

describe("a refused recolour that lands on another zone's form", () => {
  test("a refused studio.zone.setLevel leaves the severity of the zone the form went on to", async () => {
    const { calls, engine, ui } = harness();
    const answer = deferred();
    calls.mockImplementation(async (name) =>
      name === "studio.zone.setLevel" ? answer.promise : done,
    );
    engine.subscribe(noop);
    // A reshape is armed on zone-1, saved as a warning, and its reader picks danger.
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });
    engine.edit({ level: "danger" });

    // The reader goes on to another zone, saved as danger, before the tool answers.
    ui.getState().cancelZoneEdit();
    ui.getState().setActiveZone(savedZone({ id: "zone-2", level: "danger", name: "North face" }));
    expect(engine.getSnapshot()).toMatchObject({
      fields: { level: "danger" },
      saveReady: false,
      zoneId: "zone-2",
    });

    answer.settle({ code: "capability-denied", error: "no editor capability", ok: false });
    await vi.advanceTimersByTimeAsync(0);

    // The refusal was zone-1's. Zone-2 is saved as danger, and its form says so and reads saved.
    expect(engine.getSnapshot()).toMatchObject({
      fields: { level: "danger" },
      saveReady: false,
      zoneId: "zone-2",
    });
  });
});

describe("a dispatch a host's bus rejects", () => {
  const down = new Error("the bus is down");

  /**
   * leftUnhandledBy runs a case's steps on real timers and answers every rejection the runtime
   * found unhandled once the work they queued has run. The runtime reports one after the turn
   * that left it unhandled, so the wait is a real turn of the loop.
   */
  const leftUnhandledBy = async (steps: () => Promise<void> | void): Promise<unknown[]> => {
    vi.useRealTimers();
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);

    try {
      await steps();
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    } finally {
      process.off("unhandledRejection", record);
    }

    return unhandled;
  };

  /**
   * rejectingFor is a dispatch that rejects the named tool and answers every other as a case
   * says. A plain function and no spy: a spy reads the promise it returns to record how it
   * settled, which handles the very rejection these cases are about.
   */
  const rejectingFor = (
    rejected: string,
    answers: (name: string, input: unknown) => ToolResult = () => done,
  ): { readonly asked: string[]; readonly dispatch: ZoneFormDispatch } => {
    const asked: string[] = [];
    const relay = (name: string, input: unknown): Promise<ToolResult> => {
      asked.push(name);

      return name === rejected ? Promise.reject(down) : Promise.resolve(answers(name, input));
    };

    // The form's dispatch answers each tool by that tool's own data, and this relay answers
    // what a case hands it, so the type is let go here as the harness lets it go.
    return { asked, dispatch: relay as ZoneFormDispatch };
  };

  test("a rejected preview leaves no rejection unhandled, and the form shows no preview failure", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { asked, dispatch } = rejectingFor(PREVIEW);

    const unhandled = await leftUnhandledBy(() => {
      const { engine } = harness({ debounceMs: 0, dispatch, ui });
      engine.subscribe(noop);
    });

    expect(asked).toEqual([PREVIEW]);
    expect(unhandled).toEqual([]);
  });

  test("a rejected warning after a create that lost a collection leaves no rejection unhandled, and the save settles", async () => {
    const ui = createUiStore();
    const { asked, dispatch } = rejectingFor("studio.alert.show", (name) =>
      name === "studio.zone.create"
        ? {
            data: { failedCollectionIds: ["col-a"], opened: true, zoneId: "zone-new" },
            ok: true,
            summary: "",
          }
        : done,
    );
    seedReachability(ui);
    const { engine } = harness({ debounceMs: 0, dispatch, ui });
    engine.subscribe(noop);

    const unhandled = await leftUnhandledBy(() => engine.save());

    expect(asked).toContain("studio.alert.show");
    expect(unhandled).toEqual([]);
    expect(engine.getSnapshot().saving).toBe(false);
    expect(engine.getSnapshot().saveFailure).toBeNull();
  });

  test("a rejected recolour for a collaborator's severity leaves no rejection unhandled, and the form takes the zone's fields", async () => {
    const { asked, dispatch } = rejectingFor("studio.zone.setLevel");
    const { engine, ui } = harness({ dispatch });
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone());
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "zone-1",
    });

    const unhandled = await leftUnhandledBy(() => {
      ui.getState().setActiveZone(savedZone({ level: "danger", name: "Renamed", revision: 3 }));
    });

    expect(asked).toEqual(["studio.zone.setLevel"]);
    expect(unhandled).toEqual([]);
    expect(engine.getSnapshot().fields.name).toBe("Renamed");
  });

  test("a rejected recolour, method switch, origin pick and draw each leave no rejection unhandled", async () => {
    const armedUi = createUiStore();
    const recolour = rejectingFor("studio.zone.setLevel");
    const armed = harness({ dispatch: recolour.dispatch, ui: armedUi });
    armed.engine.subscribe(noop);
    armedUi.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
    armedUi
      .getState()
      .beginZoneEdit({ intent: "create", level: "info", mode: "polygon", zoneId: "draft-1" });

    const method = rejectingFor("studio.zone.setCreateMethod");
    const switching = harness({ dispatch: method.dispatch });
    switching.engine.subscribe(noop);

    const pick = rejectingFor("studio.zone.beginOriginPick");
    const picking = harness({ dispatch: pick.dispatch });
    picking.engine.subscribe(noop);

    const draw = rejectingFor("studio.zone.editBegin");
    const drawing = harness({ dispatch: draw.dispatch });
    drawing.engine.subscribe(noop);

    const unhandled = await leftUnhandledBy(() => {
      armed.engine.edit({ level: "danger" });
      switching.engine.setMethod("reachability");
      picking.engine.beginOriginPick();
      drawing.engine.beginDraw();
    });

    expect(recolour.asked).toEqual(["studio.zone.setLevel"]);
    expect(method.asked).toEqual(["studio.zone.setCreateMethod"]);
    expect(pick.asked).toEqual(["studio.zone.beginOriginPick"]);
    expect(draw.asked).toEqual(["studio.zone.editBegin"]);
    expect(unhandled).toEqual([]);

    // A draw the bus rejected is no draw in flight: the next one is asked.
    const again = await leftUnhandledBy(() => {
      drawing.engine.beginDraw();
    });

    expect(draw.asked).toEqual(["studio.zone.editBegin", "studio.zone.editBegin"]);
    expect(again).toEqual([]);
  });
});

describe("a save the API refuses for the zone's outline", () => {
  // The refusals, as the bus builds them from the API's answers. The first two are about the
  // shape the reader drew, each a save that failed. The last is about the query the fields
  // state, and belongs where those fields are.
  const outlines = [
    [
      "crosses itself",
      {
        code: "invalid-input",
        detail: "The zone's outline crosses itself or is invalid",
        error: "400 VALIDATION_FAILED The zone's outline crosses itself or is invalid",
        ok: false,
      },
    ],
    [
      "is too intricate",
      {
        code: "invalid-input",
        detail: "The zone's outline is too intricate to be stored: simplify it",
        error:
          "400 VALIDATION_FAILED The zone's outline is too intricate to be stored: simplify it",
        ok: false,
      },
    ],
  ] as const;
  const source = {
    code: "invalid-input",
    detail:
      "The area computed from this source cannot be stored as a zone: change its location or range, or draw the zone",
    error: `${ZONE_SOURCE_REFUSED}: postZone: 400 VALIDATION_FAILED`,
    ok: false,
  } as const;

  test.each(outlines)(
    "a drawn create whose outline %s is a failed save, with the API's sentence",
    async (_what, outline) => {
      const { calls, engine, ui } = harness();
      calls.mockImplementation(async (name) =>
        name === "studio.zone.editCommit" ? outline : done,
      );
      engine.subscribe(noop);
      ui.getState().beginZoneEdit({
        intent: "create",
        level: "info",
        mode: "polygon",
        zoneId: "draft-1",
      });
      ui.getState().pushZoneDraft(reshaped);
      engine.edit({ name: "North couloir" });

      await engine.save();

      expect(engine.getSnapshot()).toMatchObject({ saveFailure: outline, sourceFailure: null });
    },
  );

  test.each(outlines)(
    "a reshape whose outline %s is a failed save, with the API's sentence",
    async (_what, outline) => {
      const { calls, engine, ui } = harness();
      calls.mockImplementation(async (name) =>
        name === "studio.zone.editCommit" ? outline : done,
      );
      engine.subscribe(noop);
      ui.getState().setActiveZone(savedZone());
      ui.getState().beginZoneEdit({
        intent: "edit",
        level: "warning",
        mode: "polygon",
        seedGeometry: square,
        zoneId: "zone-1",
      });
      ui.getState().pushZoneDraft(reshaped);

      await engine.save();

      expect(engine.getSnapshot()).toMatchObject({ saveFailure: outline, sourceFailure: null });
    },
  );

  test("a reachability create refused for its source keeps the refusal at the source, and none as a failed save", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === "studio.zone.create" ? source : done));
    engine.subscribe(noop);

    await engine.save();

    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, sourceFailure: source });
  });

  test("a computed zone's update refused for its source keeps the refusal at the source", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine, inputsOf } = harness({ ui });
    calls.mockImplementation(async (name) => (name === "studio.zone.update" ? source : done));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    engine.edit({ range: 2400 });

    await engine.save();

    expect(inputsOf("studio.zone.update")).toMatchObject([{ source: { range: 2400 } }]);
    expect(engine.getSnapshot()).toMatchObject({
      saveFailure: null,
      sourceFailure: source,
      zoneId: "zone-1",
    });
  });

  test("the source's refusal answers for the query that was sent: it leaves when the query moves, and the next save clears it", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementationOnce(async () => source);
    engine.subscribe(noop);
    await engine.save();
    expect(engine.getSnapshot().sourceFailure).toBe(source);

    // A text beside the query leaves it standing: the query is still the one refused.
    engine.edit({ description: "Above the hut" });
    expect(engine.getSnapshot().sourceFailure).toBe(source);

    engine.edit({ range: 6000 });
    expect(engine.getSnapshot().sourceFailure).toBeNull();

    // Stated again, the refused query is still the refused one.
    engine.edit({ range: 5000 });
    expect(engine.getSnapshot().sourceFailure).toBe(source);

    await engine.save();
    expect(engine.getSnapshot()).toMatchObject({ saveFailure: null, sourceFailure: null });
  });

  test("the source's refusal does not follow the form to another zone", async () => {
    const ui = createUiStore();
    seedReachability(ui);
    const { calls, engine } = harness({ ui });
    calls.mockImplementation(async (name) => (name === "studio.zone.update" ? source : done));
    engine.subscribe(noop);
    ui.getState().setActiveZone(savedZone({ source: storedSource }));
    engine.edit({ range: 2400 });
    await engine.save();
    expect(engine.getSnapshot().sourceFailure).toBe(source);

    ui.getState().setActiveZone(savedZone({ id: "zone-2", source: storedSource }));

    expect(engine.getSnapshot()).toMatchObject({ sourceFailure: null, zoneId: "zone-2" });
  });

  test("a source refused on a form that states no query is a failed save, so its sentence is shown", async () => {
    // A proposal's draft carries the query it came from, and a drawn create shows no field of it.
    const { calls, engine, ui } = harness();
    calls.mockImplementation(async (name) => (name === "studio.zone.editCommit" ? source : done));
    engine.subscribe(noop);
    ui.getState().beginZoneEdit({
      intent: "create",
      level: "info",
      mode: "polygon",
      source: storedSource,
      zoneId: "draft-1",
    });
    ui.getState().pushZoneDraft(reshaped, { source: storedSource });
    engine.edit({ name: "North couloir" });

    await engine.save();

    expect(engine.getSnapshot()).toMatchObject({ saveFailure: source, sourceFailure: null });
  });
});

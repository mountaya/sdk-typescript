import { describe, expect, it, vi } from "vite-plus/test";

import { makeItinerary } from "../../test/itineraryTestHelpers.js";
import { studioToolContracts } from "../bus/contracts/studioTools.js";
import { createUiStore } from "../chrome/stores/uiStore.js";
import { evictResources } from "../data/rules/cache.js";
import { inertStudioSaveFile } from "../seams/rules/saveFile.js";
import type { StudioToolContext } from "../viewer/rules/context.js";
import { emptyStudioToolBus, fakeStudioCache, fakeViewer, studioToolBus } from "./studio.js";

describe("the recording cache a suite runs against", () => {
  it("removes an evicted entry and records the key it was named with", () => {
    const cache = fakeStudioCache();
    const itinerary = { id: "it-1", kind: "itinerary" } as const;
    const other = { id: "it-2", kind: "itinerary" } as const;
    cache.seed(itinerary, { name: "Tour" });
    cache.seed(other, { name: "Loop" });

    const removed = evictResources(cache, itinerary);

    expect(removed).toBe(true);
    expect(cache.get(itinerary)).toBeUndefined();
    expect(cache.get(other)).toEqual({ name: "Loop" });
    expect(cache.evicted).toEqual([itinerary]);
    // An eviction marks nothing stale: a delete names its `invalidate` apart.
    expect(cache.invalidated).toEqual([]);
  });

  it("answers an invalidated entry still, since only an eviction removes one", async () => {
    const cache = fakeStudioCache();
    const itinerary = { id: "it-1", kind: "itinerary" } as const;
    cache.seed(itinerary, { name: "Tour" });

    await cache.invalidate(itinerary);

    expect(cache.get(itinerary)).toEqual({ name: "Tour" });
    expect(cache.evicted).toEqual([]);
  });

  it("finds a seeded value under the same resource, whatever order its members are written in", () => {
    const cache = fakeStudioCache();
    cache.seed({ id: "it-1", kind: "itinerary", surface: "draft" }, { name: "Tour" });

    expect(cache.get({ surface: "draft", kind: "itinerary", id: "it-1" })).toEqual({
      name: "Tour",
    });
    expect(cache.get({ kind: "itinerary", id: "it-1", surface: "draft" })).toEqual({
      name: "Tour",
    });
    // Another member, or one fewer, is another resource.
    expect(cache.get({ id: "it-1", kind: "itinerary", surface: "published" })).toBeUndefined();
    expect(cache.get({ id: "it-1", kind: "itinerary" })).toBeUndefined();
  });

  it("records every invalidation in the order it was asked, a call of several keys included", async () => {
    const cache = fakeStudioCache();
    const listing = { kind: "itineraries" } as const;
    const first = { id: "it-1", kind: "itinerary" } as const;
    const second = { id: "it-2", kind: "itinerary" } as const;

    await cache.invalidate(second);
    await cache.invalidate(listing, first);
    await cache.invalidate(second);

    expect(cache.invalidated).toEqual([second, listing, first, second]);
  });

  it("records every write with its value, in order, and reads the last one back", () => {
    const cache = fakeStudioCache();
    const itinerary = { id: "it-1", kind: "itinerary" } as const;
    const tour = { ...makeItinerary(), id: "it-1", name: "Tour" };
    const loop = { ...makeItinerary(), id: "it-2", name: "Loop" };
    const renamed = { ...tour, name: "Tour, renamed" };

    cache.set(itinerary, tour);
    cache.set({ id: "it-2", kind: "itinerary" }, loop);
    cache.set(itinerary, renamed);

    expect(cache.written).toEqual([
      { key: itinerary, value: tour },
      { key: { id: "it-2", kind: "itinerary" }, value: loop },
      { key: itinerary, value: renamed },
    ]);
    expect(cache.get(itinerary)).toBe(renamed);
  });

  it("records no write for a seed: a seed is the suite's own, and a write is the code's under test", () => {
    const cache = fakeStudioCache();

    cache.seed({ id: "it-1", kind: "itinerary" }, { name: "Tour" });

    expect(cache.written).toEqual([]);
    expect(cache.invalidated).toEqual([]);
    expect(cache.evicted).toEqual([]);
  });

  it("keeps the records of one cache apart from another's", () => {
    const one = fakeStudioCache();
    const other = fakeStudioCache();

    one.set({ id: "it-1", kind: "itinerary" }, makeItinerary());

    expect(other.written).toEqual([]);
    expect(other.get({ id: "it-1", kind: "itinerary" })).toBeUndefined();
  });
});

describe("the viewer a suite drives", () => {
  it("starts as a visitor: no user, no preferences, no limit and no entitlement", () => {
    const viewer = fakeViewer();

    expect(viewer.getUserId()).toBeNull();
    expect(viewer.getPreferences()).toBeNull();
    expect(viewer.getItineraryLimit()).toBeNull();
    expect(viewer.hasEntitlement("copilot")).toBe(false);
  });

  it("tells its subscribers once on every setter, with the new value already readable", () => {
    const viewer = fakeViewer();
    const seen: (string | null)[] = [];
    const listener = vi.fn(() => {
      seen.push(viewer.getUserId());
    });
    viewer.subscribe(listener);

    viewer.setUserId("user-1");
    viewer.setEntitlements("copilot");
    viewer.setItineraryLimit(3);
    viewer.setPreferences({ length: "imperial" });

    expect(listener).toHaveBeenCalledTimes(4);
    expect(seen[0]).toBe("user-1");
    expect(viewer.getItineraryLimit()).toBe(3);
    expect(viewer.getItineraryLimit("org-1")).toBe(3);
  });

  it("merges a preference over the ones it holds, and leaves the rest as they were", () => {
    const viewer = fakeViewer();

    viewer.setPreferences({ language: "fr", length: "imperial" });
    viewer.setPreferences({ length: "metric", slope: "degrees" });

    expect(viewer.getPreferences()).toEqual({ language: "fr", length: "metric", slope: "degrees" });
  });

  it("replaces the entitlements it holds with the ones it is handed, and holds none when handed none", () => {
    const viewer = fakeViewer();

    viewer.setEntitlements("copilot", "embed");
    viewer.setEntitlements("embed");

    expect(viewer.hasEntitlement("copilot")).toBe(false);
    expect(viewer.hasEntitlement("embed")).toBe(true);

    viewer.setEntitlements();

    expect(viewer.hasEntitlement("embed")).toBe(false);
  });

  it("stops telling a subscriber that released, and goes on telling the others", () => {
    const viewer = fakeViewer();
    const released = vi.fn();
    const kept = vi.fn();
    const release = viewer.subscribe(released);
    viewer.subscribe(kept);

    viewer.setUserId("user-1");
    release();
    release();
    viewer.setUserId("user-2");

    expect(released).toHaveBeenCalledTimes(1);
    expect(kept).toHaveBeenCalledTimes(2);
  });

  it("keeps what one viewer holds apart from another's", () => {
    const one = fakeViewer();
    const other = fakeViewer();

    one.setUserId("user-1");
    one.setEntitlements("copilot");

    expect(other.getUserId()).toBeNull();
    expect(other.hasEntitlement("copilot")).toBe(false);
  });
});

/** A context that holds every capability and no seam, which is all a bus needs to answer. */
const bareContext = (): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("the bus a suite dispatches on", () => {
  it("holds a tool for every contract the studio states, and for no other name", () => {
    const registered = studioToolBus()
      .registered()
      .map((tool) => tool.name)
      .sort();

    // The control: an empty table on both sides would agree with itself.
    expect(registered.length).toBeGreaterThan(100);
    expect(registered).toEqual(Object.keys(studioToolContracts).sort());
  });

  it("answers a verb through its default handler: with no map, the handler's refusal and not a name it does not know", async () => {
    await expect(
      studioToolBus().dispatch(bareContext(), "studio.streetview.coverage.set", { visible: true }),
    ).resolves.toMatchObject({ code: "no-map", ok: false });
  });

  it("is a bus of its own on every call: a tool taken off one stays on the next", () => {
    const one = studioToolBus();

    expect(one.unregister("studio.streetview.close")).toBe(true);
    expect(
      studioToolBus()
        .registered()
        .some((tool) => tool.name === "studio.streetview.close"),
    ).toBe(true);
  });
});

describe("the empty bus a suite registers its own tools on", () => {
  it("holds no tool, and answers a studio verb as one it does not know", async () => {
    const bus = emptyStudioToolBus();

    expect(bus.registered()).toEqual([]);
    await expect(
      bus.dispatchUnsafe(bareContext(), "studio.streetview.close", {}),
    ).resolves.toMatchObject({ code: "unknown-tool", ok: false });
  });
});

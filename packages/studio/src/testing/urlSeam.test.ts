import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { fakeStudioUrlSeam } from "./urlSeam.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the URL seam a suite runs against", () => {
  test("reads the slice it was built with, and an empty one when it was built with none", () => {
    const seeded = fakeStudioUrlSeam({ itinerary_id: "itin-1" });

    expect(seeded.read()).toEqual({ itinerary_id: "itin-1" });
    expect(seeded.readOnce()).toEqual({ itinerary_id: "itin-1" });
    expect(fakeStudioUrlSeam().read()).toEqual({});
    expect(seeded.written).toEqual([]);
  });

  test("keeps no reference to the slice it was built with", () => {
    const initial = { itinerary_id: "itin-1" };
    const url = fakeStudioUrlSeam(initial);

    url.write({ itinerary_id: "itin-2" });

    expect(initial).toEqual({ itinerary_id: "itin-1" });
    expect(url.read()).toEqual({ itinerary_id: "itin-2" });
  });

  test("leaves a key the slice was built with as undefined out of what it reads", () => {
    const url = fakeStudioUrlSeam({ itinerary_id: undefined, terrain: "satellite" });

    expect(Object.keys(url.read())).toEqual(["terrain"]);
    expect(url.readOnce()).toStrictEqual({ terrain: "satellite" });
  });

  test("tells nobody of a write that changes no value, whatever the slice was built with", () => {
    const url = fakeStudioUrlSeam({ itinerary_id: undefined, terrain: "satellite" });
    const before = url.read();
    const heard: string[] = [];
    url.subscribe(() => heard.push("told"));

    url.write({ terrain: "satellite" });
    url.write({ itinerary_id: undefined });

    expect(heard).toEqual([]);
    expect(url.read()).toBe(before);
    expect(url.written).toHaveLength(2);
  });

  test("holds a NaN as the value it is, so writing it again tells nobody", () => {
    const url = fakeStudioUrlSeam({ time_offset: Number.NaN });
    const before = url.read();
    const heard: string[] = [];
    url.subscribe(() => heard.push("told"));

    url.write({ time_offset: Number.NaN });

    expect(heard).toEqual([]);
    expect(url.read()).toBe(before);

    // A number over it is a change, and is told once.
    url.write({ time_offset: 90 });
    url.write({ time_offset: 90 });

    expect(heard).toEqual(["told"]);
    expect(url.read()).toEqual({ time_offset: 90 });
  });

  test("merges a patch into the slice, and removes a key the patch states as undefined", () => {
    const url = fakeStudioUrlSeam({ itinerary_id: "itin-1", terrain: "satellite" });

    url.write({ creating: true, itinerary_id: undefined });

    expect(url.read()).toEqual({ creating: true, terrain: "satellite" });
    expect(Object.keys(url.read())).not.toContain("itinerary_id");
    expect(url.readOnce()).toBe(url.read());
  });

  test("records every patch as it was handed, in order, an explicit undefined included", () => {
    const url = fakeStudioUrlSeam();

    url.write({ creating: true });
    url.write({ creating: undefined, itinerary_id: "itin-1" });

    expect(url.written).toStrictEqual([
      { creating: true },
      { creating: undefined, itinerary_id: "itin-1" },
    ]);
  });

  test("answers one object across reads until a write changes a value", () => {
    const url = fakeStudioUrlSeam({ enrichments: ["pois"], itinerary_id: "itin-1" });
    const before = url.read();

    // A write of the values the slice already holds, and the removal of a key it lacks.
    url.write({ enrichments: ["pois"], itinerary_id: "itin-1", overlay: undefined });

    expect(url.read()).toBe(before);
    expect(url.written).toHaveLength(1);

    url.write({ enrichments: ["pois", "webcams"] });

    expect(url.read()).not.toBe(before);
    expect(url.read()).toEqual({ enrichments: ["pois", "webcams"], itinerary_id: "itin-1" });
  });

  test("tells every subscriber once per write that changes the slice, and none for one that does not", () => {
    const url = fakeStudioUrlSeam();
    const heard: string[] = [];
    url.subscribe(() => heard.push(`first:${url.read().itinerary_id}`));
    url.subscribe(() => heard.push(`second:${url.read().itinerary_id}`));

    url.write({ itinerary_id: "itin-1" });
    url.write({ itinerary_id: "itin-1" });

    // Each subscriber reads the slice the write left, in the order they subscribed.
    expect(heard).toEqual(["first:itin-1", "second:itin-1"]);
  });

  test("tells every subscriber of a write when one of them throws, and surfaces its fault", () => {
    // As a studio engine tells its listeners: a fault leaves no `write`, since the handler that
    // wrote the patch did nothing wrong, and reaches the program on a microtask.
    const surfaced: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });
    const url = fakeStudioUrlSeam();
    const fault = new Error("the surface could not read the slice");
    const heard: string[] = [];
    url.subscribe(() => {
      throw fault;
    });
    url.subscribe(() => heard.push(`second:${url.read().itinerary_id}`));

    expect(() => {
      url.write({ itinerary_id: "itin-1" });
    }).not.toThrow();

    expect(heard).toEqual(["second:itin-1"]);
    expect(url.read()).toEqual({ itinerary_id: "itin-1" });
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("holds a copy of a list it is handed, by the first slice and by a write", () => {
    // A URL holds text, never the caller's array: a push to a list after it was handed over
    // changes nothing the seam reads, and is no write.
    const initial = ["pois"];
    const url = fakeStudioUrlSeam({ enrichments: initial });
    const told: string[] = [];
    url.subscribe(() => told.push("told"));

    initial.push("webcams");
    expect(url.read()).toEqual({ enrichments: ["pois"] });

    const patched = ["pois", "weather"];
    url.write({ enrichments: patched });
    const held = url.read();
    patched.push("webcams");

    expect(url.read()).toBe(held);
    expect(url.read()).toEqual({ enrichments: ["pois", "weather"] });
    expect(told).toEqual(["told"]);

    // A list a later write does not change is the same array after it.
    url.write({ enrichments: ["pois", "weather"], itinerary_id: "itin-1" });
    expect(url.read().enrichments).toBe(held.enrichments);
    // The record keeps each patch as it was handed, the caller's own list included.
    expect(url.written[0]?.enrichments).toBe(patched);
  });

  test("a release stops its own subscription alone, and is idempotent", () => {
    const url = fakeStudioUrlSeam();
    const heard: string[] = [];
    const listener = (): void => {
      heard.push("told");
    };
    const release = url.subscribe(listener);
    url.subscribe(listener);

    release();
    release();
    url.write({ creating: true });

    // The same function subscribed twice is two subscriptions: one was released, one stands.
    expect(heard).toEqual(["told"]);
  });

  test("reads the hash the last write carried, and none once a write carries none", () => {
    const url = fakeStudioUrlSeam();

    expect(url.hash()).toBeUndefined();

    url.write({ terrain: "satellite" }, { hash: "#view=11/45.85/6.88" });

    expect(url.hash()).toBe("#view=11/45.85/6.88");

    url.write({ terrain: "outdoor" });

    expect(url.hash()).toBeUndefined();
  });

  test("reads the hash of a write that changes no value, and tells nobody of it", () => {
    const url = fakeStudioUrlSeam({ terrain: "satellite" });
    const heard: string[] = [];
    url.subscribe(() => heard.push("told"));

    url.write({ terrain: "satellite" }, { hash: "#view=11/45.85/6.88" });

    expect(url.hash()).toBe("#view=11/45.85/6.88");
    expect(heard).toEqual([]);

    url.write({});

    expect(url.hash()).toBeUndefined();
  });

  test("answers nothing from a write, as a host whose router navigates in the turn does", () => {
    expect(fakeStudioUrlSeam().write({ creating: true })).toBeUndefined();
  });
});

// @vitest-environment happy-dom

import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import {
  type ElevationPoint,
  type MarkerOptions,
  MountayaElementsNotFoundError,
  type MountayaMap,
} from "@mountaya/elements";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { PROFILE_CURSOR_MARKER_ID, useProfileMarker } from "./useProfileMarker.js";

/**
 * The pin the profile drives, and the frame it is written on.
 *
 * A scrub hands this hook a point per pointer event, and a pointer reports faster than a
 * compositor paints, so the subject here is mostly what did NOT happen: how many facade
 * calls a burst of points cost, and whether a pin taken down stays down. Both are invisible
 * in a rendered tree, so they are asserted against the facade calls themselves.
 */

/**
 * A manual requestAnimationFrame.
 *
 * Real frames would make "coalesced into one write" and "four writes, three of them merely
 * late" indistinguishable: both end with the pin in the right place. Driving the boundary by
 * hand is what lets the count be the assertion.
 */
const frames = () => {
  const queued = new Map<number, FrameRequestCallback>();
  let next = 1;

  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const handle = next;
    next += 1;
    queued.set(handle, callback);

    return handle;
  });

  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    queued.delete(handle);
  });

  return {
    /** Runs everything queued, as a frame does. */
    paint: () => {
      const due = [...queued.values()];
      queued.clear();

      act(() => {
        for (const callback of due) {
          callback(0);
        }
      });
    },
    /** Frames asked for and not yet run. A cancelled one is gone from here. */
    pending: () => queued.size,
  };
};

/**
 * A facade stand-in exposing only the marker half.
 *
 * Typed through the real interface so a rename on `MountayaMap` breaks this rather than
 * leaving the test asserting against a method that no longer exists. `editMarker` throws on
 * an unknown id in the real facade and this reproduces that: a stand-in that shrugged would
 * let a queued edit resolving against a pin that was never added pass silently.
 */
const fakeMap = () => {
  const calls: string[] = [];
  const held = new Set<string>();

  const map = {
    addMarker: (marker: MarkerOptions) => {
      held.add(marker.id);
      calls.push(`add:${marker.id}:${marker.lngLat.join(",")}`);
    },
    editMarker: (id: string, patch: Partial<MarkerOptions>) => {
      if (!held.has(id)) {
        throw new MountayaElementsNotFoundError(`No marker is pinned under "${id}".`);
      }

      calls.push(`edit:${id}:${patch.lngLat?.join(",")}`);
    },
    removeMarker: (id: string) => {
      held.delete(id);
      calls.push(`remove:${id}`);
    },
  };

  return { calls, map: map as unknown as MountayaMap };
};

/** A point on the series. Only the coordinate reaches the map, so only it varies. */
const at = (lng: number): ElevationPoint => ({
  distance: 0,
  elevation: 1000,
  index: 0,
  lngLat: [lng, 45],
});

/** One point, held still, for the cases where the map is what changes. */
const fixed = at(6);

interface Props {
  readonly markerId?: string;
  readonly point: ElevationPoint | null;
}

/** Drives the hook from a tree, for the cases `renderHook`'s fixed wrapper cannot express. */
const Probe = ({ point }: { readonly point: ElevationPoint | null }) => {
  useProfileMarker(point);

  return null;
};

const mount = (map: MountayaMap | null, initialProps: Props) => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
  );

  return renderHook(({ markerId, point }: Props) => useProfileMarker(point, { markerId }), {
    initialProps,
    wrapper,
  });
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a burst of points costs one write", () => {
  test("every point inside one frame collapses to the last of them", () => {
    // The scrub this exists for: one point per pointer event, and every position but the last
    // is overwritten before anything is painted, so writing them all buys nothing.
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });

    for (const lng of [6.1, 6.2, 6.3]) {
      view.rerender({ point: at(lng) });
    }

    expect(calls).toEqual([]);
    expect(driver.pending()).toBe(1);

    driver.paint();

    expect(calls).toEqual([`add:${PROFILE_CURSOR_MARKER_ID}:6.3,45`]);
  });

  test("a frame is asked for once, not once per point", () => {
    // Re-asking on each point would look equivalent and is not: cancelling the frame it just
    // asked for, one event before that frame runs, is how a fast pointer starves the pin.
    const driver = frames();
    const { map } = fakeMap();
    const view = mount(map, { point: at(6) });

    for (const lng of [6.1, 6.2, 6.3]) {
      view.rerender({ point: at(lng) });
    }

    expect(driver.pending()).toBe(1);
  });

  test("the first frame adds and the frames after it edit", () => {
    // A second addMarker per frame would rebuild the DOM element behind the pin, dropping any
    // popup the caller opened and restarting its transition.
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });
    driver.paint();

    view.rerender({ point: at(6.5) });
    driver.paint();

    view.rerender({ point: at(7) });
    driver.paint();

    expect(calls).toEqual([
      `add:${PROFILE_CURSOR_MARKER_ID}:6,45`,
      `edit:${PROFILE_CURSOR_MARKER_ID}:6.5,45`,
      `edit:${PROFILE_CURSOR_MARKER_ID}:7,45`,
    ]);
  });
});

describe("taking the pin down does not wait for a frame", () => {
  test("a null point removes it there and then", () => {
    // The pointer has already left the chart. A removal deferred to the next frame is a pin
    // left painted over the map for as long as that frame takes to arrive.
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });
    driver.paint();

    view.rerender({ point: null });

    expect(calls).toEqual([
      `add:${PROFILE_CURSOR_MARKER_ID}:6,45`,
      `remove:${PROFILE_CURSOR_MARKER_ID}`,
    ]);
    expect(driver.pending()).toBe(0);
  });

  test("a null point arriving before the frame leaves nothing behind", () => {
    // The race the cancellation exists for. Without it the queued add resolves after the
    // pointer has gone and strands a pin nobody asked for, on a chart nobody is touching.
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });

    view.rerender({ point: null });

    expect(driver.pending()).toBe(0);

    driver.paint();

    expect(calls).toEqual([]);
  });

  test("unmounting removes the pin and drops the frame behind it", () => {
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });
    driver.paint();

    view.rerender({ point: at(6.5) });
    view.unmount();

    expect(calls).toEqual([
      `add:${PROFILE_CURSOR_MARKER_ID}:6,45`,
      `remove:${PROFILE_CURSOR_MARKER_ID}`,
    ]);
    expect(driver.pending()).toBe(0);

    driver.paint();

    expect(calls).toHaveLength(2);
  });

  test("a new id takes the old pin down before the new one is written", () => {
    // Two profiles over one map is the case: the pin the first was holding must go, and the
    // frame the first had queued must not resolve against the id the second now owns.
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { markerId: "cursor-a", point: at(6) });
    driver.paint();

    view.rerender({ markerId: "cursor-b", point: at(6.5) });

    expect(calls).toEqual(["add:cursor-a:6,45", "remove:cursor-a"]);

    driver.paint();

    expect(calls).toEqual(["add:cursor-a:6,45", "remove:cursor-a", "add:cursor-b:6.5,45"]);
  });
});

describe("a pin another holder of its id took down", () => {
  // Two profiles over one map under one marker id, or a host that clears every marker: the pin
  // this hook added is gone, and the hook is the last to hear of it.

  test("is added again at the next point, where an edit of it would throw", () => {
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });
    driver.paint();

    map.removeMarker(PROFILE_CURSOR_MARKER_ID);
    view.rerender({ point: at(6.5) });

    expect(() => driver.paint()).not.toThrow();
    expect(calls.at(-1)).toBe(`add:${PROFILE_CURSOR_MARKER_ID}:6.5,45`);

    // And it is this hook's pin again: the point after it edits.
    view.rerender({ point: at(7) });
    driver.paint();

    expect(calls.at(-1)).toBe(`edit:${PROFILE_CURSOR_MARKER_ID}:7,45`);
  });

  test("is not taken down a second time by a hook that pinned nothing", () => {
    // The first profile holds the pin. The second, under the same id, never had a point, so
    // its unmount has nothing of its own to remove.
    const { calls, map } = fakeMap();
    const driver = frames();
    const holder = mount(map, { point: at(6) });
    driver.paint();
    const bystander = mount(map, { point: null });

    bystander.unmount();

    expect(calls).toEqual([`add:${PROFILE_CURSOR_MARKER_ID}:6,45`]);

    holder.rerender({ point: at(6.5) });
    driver.paint();

    expect(calls.at(-1)).toBe(`edit:${PROFILE_CURSOR_MARKER_ID}:6.5,45`);
  });

  test("rethrows a failure that is not the marker being gone", () => {
    const driver = frames();
    const { map } = fakeMap();
    const view = mount(map, { point: at(6) });
    driver.paint();
    const broken = new Error("the renderer is gone");
    map.editMarker = () => {
      throw broken;
    };

    view.rerender({ point: at(6.5) });

    expect(() => driver.paint()).toThrow(broken);
  });
});

describe("a colour or a glyph that changes while the pin stands", () => {
  const coloured = (map: MountayaMap, initial: { color?: string; glyph?: string }) =>
    renderHook(
      ({ color, glyph }: { color?: string; glyph?: string }) =>
        useProfileMarker(fixed, { color, glyph }),
      {
        initialProps: initial,
        wrapper: ({ children }: { children: ReactNode }) => (
          <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
        ),
      },
    );

  test("is drawn at the next frame, as a pin built again", () => {
    const driver = frames();
    const built: MarkerOptions[] = [];
    const { calls, map } = fakeMap();
    const add = map.addMarker.bind(map);
    map.addMarker = (marker: MarkerOptions) => {
      built.push(marker);
      add(marker);
    };
    const view = coloured(map, { color: "#c92a2a" });
    driver.paint();

    view.rerender({ color: "#1c7ed6" });
    driver.paint();

    expect(built.map((marker) => marker.color)).toEqual(["#c92a2a", "#1c7ed6"]);

    view.rerender({ color: "#1c7ed6", glyph: "flag" });
    driver.paint();

    expect(built.at(-1)?.glyph).toBe("flag");
    // A colour taken off is taken off: the pin is the map's own colour again.
    view.rerender({ glyph: "flag" });
    driver.paint();

    expect(built.at(-1)?.color).toBeUndefined();
    expect(calls.filter((call) => call.startsWith("edit:"))).toEqual([]);
  });

  test("costs no rebuild while neither changes", () => {
    const driver = frames();
    const { calls, map } = fakeMap();
    const view = mount(map, { point: at(6) });
    driver.paint();

    view.rerender({ point: at(6.5) });
    driver.paint();

    expect(calls.filter((call) => call.startsWith("add:"))).toHaveLength(1);
  });
});

describe("with no map", () => {
  test("no frame is ever asked for", () => {
    // Every element mounts before the map resolves, so this is the first state the hook is
    // ever in, not an edge case. Queuing a write against nothing would throw on the frame.
    const driver = frames();
    mount(null, { point: at(6) });

    expect(driver.pending()).toBe(0);
  });

  test("a map arriving late still pins on the next frame", () => {
    // Which is the mounting order every application has: the map is constructed by a child of
    // the provider it is then handed back to, so the hook's first pass never has one.
    const driver = frames();
    const { calls, map } = fakeMap();
    const tree = (current: MountayaMap | null) => (
      <MountayaElementsProvider map={current}>
        <Probe point={fixed} />
      </MountayaElementsProvider>
    );

    const view = render(tree(null));

    expect(driver.pending()).toBe(0);

    view.rerender(tree(map));
    driver.paint();

    expect(calls).toEqual([`add:${PROFILE_CURSOR_MARKER_ID}:6,45`]);
  });
});

// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { MapClient, MapConstraints, MapViewportChange } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import type { StudioCameraConstraints, StudioConstraintResolver } from "@mountaya/studio";

import { useStudioConstraints } from "./useStudioConstraints.js";

/**
 * What the map is told of a host's camera rules: the answer the resolver gives for where the
 * camera sits, asked again each time the camera settles, and withdrawn when the answer is null.
 *
 * The map says when its camera rests, so a case ends a move by hand. Frames are the faked
 * timers', for the cases that hold that none is counted.
 */

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The region the first answers lock the camera to. */
const alps: StudioCameraConstraints = { maxBounds: [5, 44, 8, 47], maxZoom: 18, minZoom: 6 };

/** A second region, for a camera that came to rest in it. */
const pyrenees: StudioCameraConstraints = { maxBounds: [-2, 42, 3, 43.5], maxZoom: 18, minZoom: 6 };

/** Camera is a map double a case moves by hand. */
interface Camera {
  /** The constraints handed to the map so far, in order. */
  readonly applied: () => MapConstraints[];
  readonly client: MapClient;
  /** Moves the camera to `center`, one frame of a pan. */
  readonly move: (center: [number, number]) => void;
  /** Ends the move: the map reports the camera at rest where the last move left it. */
  readonly rest: () => void;
}

/**
 * camera builds the double. `refuses` is an answer its `setConstraints` throws on, as the map
 * does for a box it cannot hold.
 */
const camera = (refuses?: StudioCameraConstraints): Camera => {
  let center: [number, number] = [6.5, 45.5];
  const movers = new Set<(viewport: MapViewportChange) => void>();
  const resters = new Set<(viewport: MapViewportChange) => void>();
  const applied: MapConstraints[] = [];
  const client = createMapClientSpy(vi.fn, {
    getViewport: () => ({ center, zoom: 10 }),
    onViewportChange: (callback) => {
      movers.add(callback);

      return () => {
        movers.delete(callback);
      };
    },
    onViewportSettle: (callback) => {
      resters.add(callback);

      return () => {
        resters.delete(callback);
      };
    },
    setConstraints: (constraints) => {
      applied.push(constraints);
      if (constraints === refuses) {
        throw new Error("the map refused the box");
      }
    },
  });

  return {
    applied: () => applied,
    client,
    move: (next) => {
      center = next;
      for (const callback of movers) {
        callback({ bearing: 0, center, zoom: 10 });
      }
    },
    rest: () => {
      for (const callback of resters) {
        callback({ bearing: 0, center, zoom: 10 });
      }
    },
  };
};

/** Draws one frame. */
const frame = (): void => {
  vi.runOnlyPendingTimers();
};

/** Draws every frame anything asked for, and the frames those ask for. */
const everyFrame = (): void => {
  vi.runAllTimers();
};

test("the resolver's answer for where the camera sits is applied on mount", () => {
  const view = camera();
  const resolver = vi.fn<StudioConstraintResolver>(() => alps);

  renderHook(() => useStudioConstraints(view.client, resolver));

  expect(resolver).toHaveBeenCalledWith([6.5, 45.5]);
  expect(view.applied()).toEqual([alps]);
});

test("a null answer after an applied box releases the pan lock", () => {
  const view = camera();
  const locked: StudioConstraintResolver = () => alps;
  const free: StudioConstraintResolver = () => null;

  const { rerender } = renderHook(
    ({ resolver }: { resolver: StudioConstraintResolver }) =>
      useStudioConstraints(view.client, resolver),
    { initialProps: { resolver: locked } },
  );
  // The host's rules change on a mounted studio: another organization, with no geofence.
  rerender({ resolver: free });

  expect(view.applied()).toEqual([alps, { maxBounds: null }]);
});

test("a null answer with nothing applied writes nothing", () => {
  const view = camera();

  renderHook(() => useStudioConstraints(view.client, () => null));

  expect(view.applied()).toEqual([]);
});

test("the resolver is asked again once the camera settles, for the centre it settled on", () => {
  const view = camera();
  const resolver = vi.fn<StudioConstraintResolver>((center) => (center[0] < 4 ? pyrenees : alps));

  renderHook(() => useStudioConstraints(view.client, resolver));
  expect(view.applied()).toEqual([alps]);

  // A pan in three frames, out of one region and into another.
  view.move([4.5, 44.5]);
  view.move([2, 43]);
  view.move([0.5, 42.8]);
  expect(resolver).toHaveBeenCalledTimes(1);

  view.rest();

  expect(resolver).toHaveBeenCalledTimes(2);
  expect(resolver).toHaveBeenLastCalledWith([0.5, 42.8]);
  expect(view.applied()).toEqual([alps, pyrenees]);
});

test("a camera that is still moving is asked nothing, however long it moves", () => {
  const view = camera();
  const resolver = vi.fn<StudioConstraintResolver>((center) => (center[0] < 4 ? pyrenees : alps));

  renderHook(() => useStudioConstraints(view.client, resolver));

  // A long drag: a move on every frame, across the line between the two regions. A box applied
  // under it would snap the view the reader is dragging.
  for (let step = 0; step < 240; step += 1) {
    view.move([6.5 - step * 0.025, 45.5]);
    frame();
  }

  expect(resolver).toHaveBeenCalledTimes(1);
  expect(view.applied()).toEqual([alps]);

  view.rest();

  expect(resolver).toHaveBeenCalledTimes(2);
  expect(view.applied()).toEqual([alps, pyrenees]);
});

test("a camera that holds still between two moves of one gesture is asked nothing: the map says when it rests", () => {
  const view = camera();
  const resolver = vi.fn<StudioConstraintResolver>((center) => (center[0] < 4 ? pyrenees : alps));

  renderHook(() => useStudioConstraints(view.client, resolver));
  // A drag held still under the finger, past the line between the two regions.
  view.move([2, 43]);

  // No frame is asked for, and none that passes is read as the end of the move.
  expect(vi.getTimerCount()).toBe(0);
  everyFrame();
  expect(resolver).toHaveBeenCalledTimes(1);
  expect(view.applied()).toEqual([alps]);

  view.rest();

  expect(resolver).toHaveBeenCalledTimes(2);
  expect(resolver).toHaveBeenLastCalledWith([2, 43]);
  expect(view.applied()).toEqual([alps, pyrenees]);
});

test("a move the map ends with no frame drawn in between is a settle", () => {
  const view = camera();
  const resolver = vi.fn<StudioConstraintResolver>((center) => (center[0] < 4 ? pyrenees : alps));

  renderHook(() => useStudioConstraints(view.client, resolver));
  // A jump: the camera moves and rests in one step.
  view.move([0.5, 42.8]);
  view.rest();

  expect(view.applied()).toEqual([alps, pyrenees]);
});

test("a settle that brings the same answer hands the map nothing", () => {
  const view = camera();
  // A new object each time, as a resolver that builds its answer gives.
  const resolver = vi.fn<StudioConstraintResolver>(() => ({ ...alps }));

  renderHook(() => useStudioConstraints(view.client, resolver));
  view.move([6.6, 45.6]);
  view.rest();
  view.move([6.7, 45.7]);
  view.rest();

  expect(resolver).toHaveBeenCalledTimes(3);
  expect(view.applied()).toEqual([alps]);
});

test("a camera that leaves every region has its box released on the settle", () => {
  const view = camera();
  const resolver: StudioConstraintResolver = (center) => (center[0] > 5 ? alps : null);

  renderHook(() => useStudioConstraints(view.client, resolver));
  view.move([1, 48]);
  view.rest();

  expect(view.applied()).toEqual([alps, { maxBounds: null }]);

  // Back inside: the box released is applied again, though the answer is the one held before.
  view.move([6.5, 45.5]);
  view.rest();

  expect(view.applied()).toEqual([alps, { maxBounds: null }, alps]);
});

/** RaisedRefusals is what the hook handed the runtime as uncaught errors, held for a case to run. */
interface RaisedRefusals {
  /** How many are held. */
  readonly queued: () => number;
  /** Runs each one held, the way the runtime does at the end of the turn. */
  readonly raise: () => void;
}

/** raisedRefusals holds every microtask queued from here on, in place of the runtime. */
const raisedRefusals = (): RaisedRefusals => {
  const tasks: Array<() => void> = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    tasks.push(task);
  });

  return {
    queued: () => tasks.length,
    raise: () => {
      for (const task of tasks.splice(0)) {
        task();
      }
    },
  };
};

test("an answer the map refuses is raised by the settle that brought it, and by no later one", () => {
  const view = camera(pyrenees);
  const resolver: StudioConstraintResolver = (center) => (center[0] < 4 ? pyrenees : alps);
  const refusals = raisedRefusals();

  renderHook(() => useStudioConstraints(view.client, resolver));
  view.move([0.5, 42.8]);

  // Outside the map's own turn: the settle that brought it ends, and the fault is the program's.
  expect(view.rest).not.toThrow();
  expect(refusals.raise).toThrow("the map refused the box");

  view.move([0.6, 42.9]);
  view.rest();

  expect(refusals.queued()).toBe(0);
  expect(view.applied()).toEqual([alps, pyrenees]);
});

test("an answer the map refuses on mount is raised once, outside the commit, and the hook stays mounted", () => {
  // A box with no area, or a zoom window the renderer cannot hold, from a host's resolver. Thrown
  // inside the effect it would unmount the studio through React.
  const view = camera(pyrenees);
  const resolver = vi.fn<StudioConstraintResolver>((center) => (center[0] > 5 ? pyrenees : alps));
  const refusals = raisedRefusals();

  expect(() => renderHook(() => useStudioConstraints(view.client, resolver))).not.toThrow();
  expect(refusals.raise).toThrow("the map refused the box");

  // Mounted still: the next settle is asked, and its answer applied.
  view.move([2, 43]);
  view.rest();

  expect(refusals.queued()).toBe(0);
  expect(view.applied()).toEqual([pyrenees, alps]);
});

test("an inline resolver that answers the same is asked and hands the map nothing more", () => {
  const view = camera();

  const { rerender } = renderHook(() => useStudioConstraints(view.client, () => alps));
  rerender();
  rerender();

  expect(view.applied()).toEqual([alps]);
});

test("no resolver applies nothing, and an unmounted hook asks no more", () => {
  const view = camera();
  renderHook(() => useStudioConstraints(view.client));
  view.move([1, 48]);
  view.rest();
  expect(view.applied()).toEqual([]);

  const resolver = vi.fn<StudioConstraintResolver>(() => alps);
  const second = camera();
  const { unmount } = renderHook(() => useStudioConstraints(second.client, resolver));
  second.move([6.6, 45.6]);
  unmount();
  second.rest();

  expect(resolver).toHaveBeenCalledTimes(1);
});

test("a map that replaces another is told the rules, whatever the first was told", () => {
  const first = camera();
  const second = camera();
  const mounted: { client: MapClient | null } = { client: first.client };

  const { rerender } = renderHook(
    ({ client }: { client: MapClient | null }) => useStudioConstraints(client, () => alps),
    { initialProps: mounted },
  );
  rerender({ client: null });
  rerender({ client: second.client });

  expect(second.applied()).toEqual([alps]);
});

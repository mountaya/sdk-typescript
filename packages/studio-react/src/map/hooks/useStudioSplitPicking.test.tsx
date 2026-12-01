// @vitest-environment happy-dom

import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements";
import type { MapPointerMove, PointPickChange, ProfileMarkerIcon } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createStaticViewer,
  createUiStore,
  segmentLengthMeters,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import { makeItineraryFixture, makeLineSegment } from "../../testing/itinerary.js";
import {
  type UseStudioSplitPickingOptions,
  useStudioSplitPicking,
} from "./useStudioSplitPicking.js";

// The hook's own length walks, counted: `segmentLengthMeters` is wrapped where the hook imports
// it, and still measures, so the readout it feeds reads true. The verdict walks the line through
// the studio's own module, which this wrapper does not reach.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const studio = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...studio, segmentLengthMeters: vi.fn(studio.segmentLengthMeters) };
});

// Every dispatch the hook makes, as its verb and its input, and what the next one of a verb
// answers when a case says so. A stub that answers ok stands in for the pin and the emphasis.
const dispatched: { input: unknown; name: string }[] = [];
const answers = new Map<string, ToolResult>();
const answer = async (name: string, input: unknown): Promise<ToolResult> => {
  dispatched.push({ input, name });

  return answers.get(name) ?? { ok: true, summary: "" };
};
const bus: ToolBusDispatch<ToolBusContext> = {
  dispatch: (_ctx, name, input) => answer(name, input),
  dispatchUnsafe: (_ctx, name, input) => answer(name, input),
};

/** The inputs of one verb dispatched so far, in order. */
const inputsOf = (name: string): unknown[] =>
  dispatched.filter((entry) => entry.name === name).map((entry) => entry.input);

const splitPinIcon: ProfileMarkerIcon = {
  background: "#ffffff",
  color: "#1f2937",
  glyph: "split",
  rotate: 90,
};

const units = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
} as const;

/**
 * lineSegment builds the armed segment, a whole one: one straight line due east from [6, 45] to
 * `endLng` on the same parallel, so a fraction along it is its share of the longitude span.
 */
const lineSegment = (endLng: number): ItinerarySegment =>
  makeLineSegment({
    color: "#1c7ed6",
    coordinates: [
      [6, 45],
      [endLng, 45],
    ],
    id: "seg-a",
    name: "seg-a",
  });

/** itineraryWith builds the open itinerary the pick projects onto: one segment. */
const itineraryWith = (segment: ItinerarySegment): ItineraryWithDetails => ({
  ...makeItineraryFixture(),
  id: "itin-1",
  segments: [segment],
  waypoints: [],
});

/** armed builds a store with the itinerary open and a split pick armed on its only segment. */
const armed = (segment: ItinerarySegment): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWith(segment));
  store.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  return store;
};

/**
 * setup renders the hook over a map double at an editing zoom, whose pointer moves fan out to
 * every subscriber as the real client's do: the tooltip that paints each frame, and the pick that
 * keeps the last position. `move` hands both a pointer position.
 */
const setup = (
  store: UiStoreApi,
  options: UseStudioSplitPickingOptions | null = { splitPinIcon, units },
  viewer = createStaticViewer(),
) => {
  const pointerMoves = new Set<(move: MapPointerMove) => void>();
  const leaves = new Set<() => void>();
  const clicks = new Set<(change: PointPickChange) => void>();
  const client = createMapClientSpy(vi.fn, {
    // At zoom 14 the pick's 40-pixel reach is about 135 meters, so a point a hair off the line
    // is within it.
    getViewport: () => ({ center: [6.005, 45] as [number, number], zoom: 14 }),
    onPointerLeave: (callback: () => void) => {
      leaves.add(callback);

      return () => {
        leaves.delete(callback);
      };
    },
    onPointerMove: (callback: (move: MapPointerMove) => void) => {
      pointerMoves.add(callback);

      return () => {
        pointerMoves.delete(callback);
      };
    },
    onPointPickChange: (callback: (change: PointPickChange) => void) => {
      clicks.add(callback);

      return () => {
        clicks.delete(callback);
      };
    },
  });
  const context = { capabilities: new Set<string>(), map: client, ui: store, viewer };

  // `null` mounts the hook with the client alone, as a host that states nothing does.
  renderHook(() => useStudioSplitPicking(client, options ?? undefined), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
    ),
  });

  const move = (lngLat: [number, number]): void => {
    for (const callback of pointerMoves) {
      callback({ lngLat, point: [120, 80] });
    }
  };

  return {
    click: (lngLat: [number, number]): void => {
      for (const callback of clicks) {
        callback({ lngLat });
      }
    },
    client,
    leave: (): void => {
      for (const callback of leaves) {
        callback();
      }
    },
    move,
  };
};

/**
 * nextFrame runs the tooltip's animation frame, which is where the readout is resolved, and
 * answers the tooltip's primary line. The frame is a timer of the faked clock, so no case waits
 * on the machine's.
 */
const nextFrame = (): string | null | undefined => {
  act(() => {
    vi.runOnlyPendingTimers();
  });

  return document.querySelector("[data-edit-tooltip]")?.firstElementChild?.textContent;
};

beforeEach(() => {
  vi.useFakeTimers();
  // The studio root the edit tooltip mounts into.
  const root = document.createElement("div");
  root.setAttribute(EDITOR_ROOT_ATTRIBUTE, "");
  document.body.append(root);
  vi.mocked(segmentLengthMeters).mockClear();
  dispatched.length = 0;
  answers.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

test("the readout walks the armed segment's length once per arm, not once per frame", () => {
  // The readout runs on every animation frame the pointer moves in, and the verdict already walks
  // the line to judge the cut. The head distance scales the armed segment's length, which moves
  // only when the segment does, so it is measured once for the arm.
  const { move } = setup(armed(lineSegment(6.01)));
  const walksAtArm = vi.mocked(segmentLengthMeters).mock.calls.length;

  for (const lng of [6.004, 6.005, 6.006]) {
    move([lng, 45.00002]);
    nextFrame();
  }

  expect(nextFrame()).toBe("Cut 0.5 km from the start");
  expect(walksAtArm).toBeLessThanOrEqual(1);
  expect(segmentLengthMeters).toHaveBeenCalledTimes(walksAtArm);
});

/** The pin each painting dispatch of the pick put on the map, in order. */
const pinsPainted = (): unknown[] =>
  inputsOf("studio.itinerary.profileMarker.set")
    .map((input) => (input as { icon?: ProfileMarkerIcon | null }).icon)
    .filter((icon) => icon !== null && icon !== undefined);

test("with the client alone the pick wears the studio's scissors on the activity badge's light chip", () => {
  const { move } = setup(armed(lineSegment(6.01)), null);

  move([6.005, 45.00002]);
  nextFrame();

  expect(pinsPainted()).toEqual([
    { background: "rgba(0, 0, 0, 0.04)", color: "rgb(100, 116, 139)", glyph: "split", rotate: 90 },
  ]);
});

/** inDarkScheme states on the studio's root the badge tokens the sheet's dark rule gives it. */
const inDarkScheme = (): void => {
  const root = document.querySelector<HTMLElement>(`[${EDITOR_ROOT_ATTRIBUTE}]`);
  root?.style.setProperty("--mtya-activity-badge-bg", "rgb(255 255 255 / 6%)");
  root?.style.setProperty("--mtya-activity-glyph-color", "#909296");
};

test("under the dark scheme the studio's own pin wears the activity badge's dark chip", () => {
  inDarkScheme();
  const { move } = setup(armed(lineSegment(6.01)), null);

  move([6.005, 45.00002]);
  nextFrame();

  expect(pinsPainted()).toEqual([
    { background: "rgb(255 255 255 / 6%)", color: "#909296", glyph: "split", rotate: 90 },
  ]);
});

test("with the client alone one arm wears one pin object, so a binding states none to keep its identity", () => {
  inDarkScheme();
  const { move } = setup(armed(lineSegment(6.01)), null);

  for (const lng of [6.004, 6.005, 6.006]) {
    move([lng, 45.00002]);
    nextFrame();
  }

  const pins = pinsPainted();
  expect(pins).toHaveLength(3);
  expect(new Set(pins).size).toBe(1);
});

test("a pin the host states is worn whatever the scheme", () => {
  inDarkScheme();
  const { move } = setup(armed(lineSegment(6.01)));

  move([6.005, 45.00002]);
  nextFrame();

  expect(pinsPainted()).toEqual([splitPinIcon]);
});

test("with no units stated the readout speaks the viewer's", () => {
  const imperial = createStaticViewer({ getPreferences: () => ({ length: "imperial" }) });
  const { move } = setup(armed(lineSegment(6.01)), { splitPinIcon }, imperial);

  move([6.005, 45.00002]);

  expect(nextFrame()).toMatch(/ mi from the start$/);
});

test("the readout measures a replaced segment by its own length", () => {
  // The same segment id, rewritten twice as long: three quarters along it is 1.2 km, where the
  // first line's length would read 0.6 km.
  const store = armed(lineSegment(6.01));
  const { move } = setup(store);

  move([6.005, 45.00002]);
  expect(nextFrame()).toBe("Cut 0.4 km from the start");

  act(() => {
    store.getState().setActiveItinerary(itineraryWith(lineSegment(6.02)));
  });
  move([6.015, 45.00002]);

  expect(nextFrame()).toBe("Cut 1.2 km from the start");
});

test("arming brings the target segment forward on the map", () => {
  const { client } = setup(armed(lineSegment(6.01)));

  expect(client.beginPointPick).toHaveBeenCalledWith({ target: "split" });
  expect(inputsOf("studio.itinerary.emphasis.set")).toEqual([{ id: "seg-a", mode: "segment" }]);
});

test("Escape cancels the armed pick through the bus", () => {
  setup(armed(lineSegment(6.01)));

  fireEvent.keyDown(window, { key: "Escape" });

  expect(inputsOf("studio.itinerary.segment.splitPickCancel")).toEqual([{}]);
});

test("Escape that closes an open list is the list's, and leaves the pick armed", () => {
  setup(armed(lineSegment(6.01)));
  // A list's trigger states that its list is open, and closes it on the press.
  const trigger = document.createElement("input");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "true");
  trigger.addEventListener("keydown", () => trigger.setAttribute("aria-expanded", "false"));
  document.body.append(trigger);

  try {
    fireEvent.keyDown(trigger, { key: "Escape" });
  } finally {
    trigger.remove();
  }

  expect(inputsOf("studio.itinerary.segment.splitPickCancel")).toEqual([]);
});

test("Escape whose default a nearer surface prevented leaves the pick armed", () => {
  setup(armed(lineSegment(6.01)));
  const search = document.createElement("input");
  search.addEventListener("keydown", (event) => event.preventDefault());
  document.body.append(search);

  try {
    fireEvent.keyDown(search, { key: "Escape" });
  } finally {
    search.remove();
  }

  expect(inputsOf("studio.itinerary.segment.splitPickCancel")).toEqual([]);
});

test("a click hands its coordinate to the pick tool as it came", () => {
  const { click } = setup(armed(lineSegment(6.01)));

  click([6.004, 45.00003]);

  expect(inputsOf("studio.itinerary.segment.splitPickSet")).toEqual([
    { lngLat: [6.004, 45.00003] },
  ]);
  expect(inputsOf("studio.alert.show")).toEqual([]);
});

test("a split the server refuses is told on the map alert", async () => {
  const { click } = setup(armed(lineSegment(6.01)));
  answers.set("studio.itinerary.segment.splitPickSet", {
    code: "collab-locked",
    error: "split segment seg-a: 409",
    ok: false,
  });

  click([6.004, 45.00003]);
  await act(async () => {
    await Promise.resolve();
  });

  expect(inputsOf("studio.alert.show")).toEqual([
    {
      level: "error",
      message: "This segment could not be split. Someone else is editing this right now.",
    },
  ]);
});

test("the pin moves when its projection does, and a pointer at rest dispatches no more", () => {
  const { move } = setup(armed(lineSegment(6.01)));

  move([6.004, 45.00002]);
  nextFrame();
  nextFrame();
  nextFrame();
  expect(inputsOf("studio.itinerary.profileMarker.set")).toHaveLength(1);

  move([6.006, 45.00002]);
  nextFrame();
  expect(inputsOf("studio.itinerary.profileMarker.set")).toHaveLength(2);
});

test("the pin comes off when the pointer leaves the canvas", () => {
  const { leave, move } = setup(armed(lineSegment(6.01)));
  move([6.004, 45.00002]);
  nextFrame();

  leave();

  expect(inputsOf("studio.itinerary.profileMarker.set").at(-1)).toEqual({
    icon: null,
    lngLat: null,
  });
});

test("a pointer out of reach reads as a warning and takes the pin off", () => {
  const { move } = setup(armed(lineSegment(6.01)));

  // Half a degree north of the line, far past the pick's reach at this zoom.
  move([6.005, 45.5]);

  expect(nextFrame()).toBe("Move closer to the route");
  // The warning register is the tooltip's orange.
  expect(document.querySelector<HTMLElement>("[data-edit-tooltip]")?.style.background).toContain(
    "orange",
  );
  expect(inputsOf("studio.itinerary.profileMarker.set").at(-1)).toEqual({
    icon: null,
    lngLat: null,
  });
});

/**
 * The same pick over the checking bus, whose handlers write the store and the map: what a
 * cancelled pick leaves on the map is read off the client, as a reader sees it.
 */
const setupOverTheBus = (store: UiStoreApi) => {
  const client = createMapClientSpy(vi.fn, {
    getViewport: () => ({ center: [6.005, 45] as [number, number], zoom: 14 }),
  });
  // An editor's grants: the emphasis and the pin are verbs an embed holds too.
  const context = fakeStudioToolContext({
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: client,
    ui: store,
  });

  renderHook(() => useStudioSplitPicking(client, { splitPinIcon, units }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus: studioToolBus(), context, store }}>{children}</StudioProvider>
    ),
  });

  return { client };
};

/** settle lets the dispatches under way answer, and the hook render what they wrote. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

/** cancelPick presses Escape and lets the cancel land and the hook disarm. */
const cancelPick = async (): Promise<void> => {
  fireEvent.keyDown(window, { key: "Escape" });
  await settle();
};

test("a cancelled pick gives the open itinerary its emphasis back", async () => {
  const store = armed(lineSegment(6.01));
  const { client } = setupOverTheBus(store);
  await settle();
  expect(vi.mocked(client.setItineraryEmphasis).mock.calls.at(-1)).toEqual([
    { id: "seg-a", mode: "segment" },
  ]);

  await cancelPick();

  // The pick is over, and the map rests on what the studio has open, as it did before the arm.
  expect(store.getState().segmentSplitPick).toBeNull();
  expect(vi.mocked(client.setItineraryEmphasis).mock.calls.at(-1)).toEqual([
    { id: "itin-1", mode: "itinerary" },
  ]);
});

test("a cancelled pick gives a selected waypoint its emphasis back", async () => {
  const store = armed(lineSegment(6.01));
  store.getState().select({ id: "wp-1", kind: "waypoint" });
  const { client } = setupOverTheBus(store);

  await cancelPick();

  expect(vi.mocked(client.setItineraryEmphasis).mock.calls.at(-1)).toEqual([
    { id: "wp-1", mode: "waypoint" },
  ]);
});

test("a cancelled pick takes its preview pin and its engine off", async () => {
  const store = armed(lineSegment(6.01));
  const { client } = setupOverTheBus(store);

  await cancelPick();

  expect(client.endPointPick).toHaveBeenCalledTimes(1);
  expect(vi.mocked(client.setProfileMarker).mock.calls.at(-1)?.[0]).toBeNull();
});

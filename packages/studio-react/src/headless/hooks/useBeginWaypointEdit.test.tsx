// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";
import type {
  ItineraryViewSource,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolResult,
} from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useBeginWaypointEdit } from "./useBeginWaypointEdit.js";

/**
 * How a saved waypoint's edit begins: what the session is seeded with. The seed is what the form
 * shows, so an absent member takes a default there. The begin carries no copy of the saved
 * waypoint, which the open itinerary holds while the edit is open.
 */

afterEach(cleanup);

type SavedWaypoint = ItineraryViewSource["waypoints"][number];

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/** A saved waypoint with the members the hook reads, each overridable. */
const waypoint = (members: Record<string, unknown> = {}): SavedWaypoint =>
  ({
    color: "#1971c2",
    geojson: { coordinates: [6.8652, 45.8326], type: "Point" },
    icon: "droplet",
    id: "wp-1",
    name: "The spring",
    ...members,
  }) as unknown as SavedWaypoint;

const mount = (result: ToolResult = { ok: true, summary: "" }) => {
  const dispatch = vi.fn(async (..._args: unknown[]): Promise<ToolResult> => result);
  // A double of the two members the hook calls. The bus's own type carries every verb's input
  // and answer, which a double that answers one scripted result under every name cannot state.
  const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBusDispatch<ToolBusContext>;
  const hook = renderHook(() => useBeginWaypointEdit(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context }}>{children}</StudioProvider>
    ),
  });

  return {
    /** Begins the edit of `saved` and answers the one input the tool was handed. */
    begun: async (saved: SavedWaypoint): Promise<Record<string, unknown>> => {
      await hook.result.current(saved);
      const [, name, input] = dispatch.mock.calls.at(-1) ?? [];
      expect(name).toBe("studio.itinerary.waypoint.editBegin");

      return input as Record<string, unknown>;
    },
    dispatch,
    hook,
  };
};

test("begins an update of the waypoint at its point, seeded with what it shows, and hands over no copy of what was saved", async () => {
  // Every member the tool is handed, so a copy of the saved waypoint would show here.
  expect(await mount().begun(waypoint())).toEqual({
    initialColor: "#1971c2",
    initialIcon: "droplet",
    initialLngLat: [6.8652, 45.8326],
    initialName: "The spring",
    intent: "update",
    mode: "point",
    waypointId: "wp-1",
  });
});

test("a waypoint with no color, icon or name takes the defaults in the seed", async () => {
  const input = await mount().begun(waypoint({ color: null, icon: undefined, name: null }));

  expect(input).toMatchObject({
    initialColor: DEFAULT_WAYPOINT_COLOR,
    initialIcon: DEFAULT_WAYPOINT_ICON,
    initialName: "",
  });
});

test.each([
  [
    "a line",
    {
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      type: "LineString",
    },
  ],
  [
    "a polygon",
    {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
  ],
  ["no geometry", null],
  ["a point with no coordinate", { coordinates: [], type: "Point" }],
  ["a point with one ordinate", { coordinates: [6], type: "Point" }],
  ["a point whose longitude is not a number", { coordinates: [Number.NaN, 45], type: "Point" }],
  [
    "a point whose latitude is infinite",
    { coordinates: [6, Number.POSITIVE_INFINITY], type: "Point" },
  ],
  ["a point whose ordinates are text", { coordinates: ["6", "45"], type: "Point" }],
])("%s opens unplaced", async (_what, geojson) => {
  const input = await mount().begun(waypoint({ geojson }));

  expect(input.initialLngLat).toBeNull();
});

test("a point with an elevation opens at its longitude and latitude alone", async () => {
  const input = await mount().begun(
    waypoint({ geojson: { coordinates: [6.8652, 45.8326, 4_808], type: "Point" } }),
  );

  expect(input.initialLngLat).toEqual([6.8652, 45.8326]);
});

test("a point at zero, zero is a place, and opens there", async () => {
  const input = await mount().begun(waypoint({ geojson: { coordinates: [0, 0], type: "Point" } }));

  expect(input.initialLngLat).toEqual([0, 0]);
});

test("answers what the tool answered, a refusal included", async () => {
  const refusal: ToolResult = {
    code: "edit-in-progress",
    error: "another edit is open",
    ok: false,
  };
  const { hook } = mount(refusal);

  await expect(hook.result.current(waypoint())).resolves.toEqual(refusal);
});

test("keeps its identity across renders under one bus", () => {
  const { hook } = mount();
  const first = hook.result.current;

  hook.rerender();

  expect(hook.result.current).toBe(first);
});

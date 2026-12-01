// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ToolBusContext, ToolBusDispatch, ToolCapability, ToolResult } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import {
  type UseWaypointRowActionsOptions,
  useWaypointRowActions,
  type WaypointRowActions,
} from "./useWaypointRowActions.js";

/**
 * The four verbs of a waypoint row, on each of the two backends a row has: a saved waypoint
 * writes through the itinerary's tools, and a waypoint still being created writes at its edit
 * session, which holds the only copy there is.
 */

afterEach(cleanup);

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const mount = (
  options: Partial<UseWaypointRowActionsOptions> = {},
  answer: ToolResult = { ok: true, summary: "" },
) => {
  const dispatch = vi.fn(async (..._args: unknown[]): Promise<ToolResult> => answer);
  // A double of the two members the hook calls. The bus's own type carries every verb's input
  // and answer, which a double that answers one scripted result under every name cannot state.
  const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBusDispatch<ToolBusContext>;
  const hook = renderHook(
    (current: Partial<UseWaypointRowActionsOptions>) =>
      useWaypointRowActions({ itineraryId: "itin-1", waypointId: "wp-1", ...current }),
    {
      initialProps: options,
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioProvider data={{ bus, context }}>{children}</StudioProvider>
      ),
    },
  );

  return {
    /** The verb and the input of each dispatch, in order. */
    dispatched: (): { input: unknown; name: unknown }[] =>
      dispatch.mock.calls.map(([, name, input]) => ({ input, name })),
    hook,
  };
};

describe("a saved waypoint's row", () => {
  it("writes each verb through the itinerary's tool, scoped by the itinerary", async () => {
    const { dispatched, hook } = mount();

    await act(async () => {
      hook.result.current.rename("The spring");
      hook.result.current.recolor("#1971c2");
      hook.result.current.setIcon("droplet");
      hook.result.current.remove();
    });

    expect(dispatched()).toEqual([
      {
        input: { itineraryId: "itin-1", name: "The spring", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.rename",
      },
      {
        input: { color: "#1971c2", itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.recolor",
      },
      {
        input: { icon: "droplet", itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.setIcon",
      },
      {
        input: { itineraryId: "itin-1", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.remove",
      },
    ]);
  });
});

describe("a row of a waypoint still being created", () => {
  it("writes each verb at the edit session, with no itinerary in the input", async () => {
    const { dispatched, hook } = mount({ session: true });

    await act(async () => {
      hook.result.current.rename("The spring");
      hook.result.current.recolor("#1971c2");
      hook.result.current.setIcon("droplet");
    });

    expect(dispatched()).toEqual([
      {
        input: { name: "The spring", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.editSetName",
      },
      {
        input: { color: "#1971c2", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.editSetColor",
      },
      {
        input: { icon: "droplet", waypointId: "wp-1" },
        name: "studio.itinerary.waypoint.editSetIcon",
      },
    ]);
  });

  it("removes by cancelling the session, and deletes nothing", async () => {
    // There is no saved waypoint to delete: the session is the only copy, and ending it is the
    // removal.
    const { dispatched, hook } = mount({ session: true });

    await act(() => hook.result.current.remove());

    expect(dispatched()).toEqual([{ input: {}, name: "studio.itinerary.waypoint.editCancel" }]);
  });
});

describe("a rename", () => {
  it.each([
    [false, "studio.itinerary.waypoint.rename"],
    [true, "studio.itinerary.waypoint.editSetName"],
  ])(
    "hands the tool the name without the spaces around it (session: %s)",
    async (session, verb) => {
      const { dispatched, hook } = mount({ session });

      await act(() => hook.result.current.rename("  The spring \n"));

      expect(dispatched()).toHaveLength(1);
      expect(dispatched()[0]).toMatchObject({ input: { name: "The spring" }, name: verb });
    },
  );

  it.each([
    ["an empty name", ""],
    ["a name of spaces", "   "],
    ["a name of line breaks and tabs", "\n\t"],
  ])("writes nothing for %s: a cleared field is an abandoned edit", async (_what, name) => {
    const saved = mount();
    const created = mount({ session: true });

    await act(async () => {
      saved.hook.result.current.rename(name);
      created.hook.result.current.rename(name);
    });

    expect(saved.dispatched()).toEqual([]);
    expect(created.dispatched()).toEqual([]);
  });
});

describe("the answer's identity", () => {
  it("holds across renders with the same row, and changes with the waypoint or the backend", () => {
    const { hook } = mount();
    const first = hook.result.current;

    hook.rerender({});
    expect(hook.result.current).toBe(first);

    hook.rerender({ waypointId: "wp-2" });
    const second = hook.result.current;
    expect(second).not.toBe(first);

    hook.rerender({ session: true, waypointId: "wp-2" });
    expect(hook.result.current).not.toBe(second);
  });

  it("writes at the row it was last rendered for", async () => {
    const { dispatched, hook } = mount();

    hook.rerender({ waypointId: "wp-2" });
    await act(() => hook.result.current.remove());

    expect(dispatched()).toEqual([
      {
        input: { itineraryId: "itin-1", waypointId: "wp-2" },
        name: "studio.itinerary.waypoint.remove",
      },
    ]);
  });
});

describe("a refusal of a row's verb", () => {
  it.each([
    ["remove", (actions: WaypointRowActions) => actions.remove()],
    ["rename", (actions: WaypointRowActions) => actions.rename("The spring")],
    ["recolor", (actions: WaypointRowActions) => actions.recolor("#1971c2")],
    ["setIcon", (actions: WaypointRowActions) => actions.setIcon("droplet")],
  ] as const)("keeps a refused %s as lastFailure, with its verb", async (verb, run) => {
    // A delete refused by the write-through brings the marker back on the refetch, and a rename
    // refused so snaps the name back: the reader is told why.
    const { hook } = mount({}, { code: "conflict", error: "held", ok: false });

    await act(() => run(hook.result.current));

    expect(hook.result.current.lastFailure).toEqual({
      result: { code: "conflict", error: "held", ok: false },
      verb,
    });
  });

  it("keeps nothing for a withheld confirmation", async () => {
    const { hook } = mount({}, { code: "confirmation-denied", error: "withheld", ok: false });

    await act(() => hook.result.current.remove());

    expect(hook.result.current.lastFailure).toBeNull();
  });
});

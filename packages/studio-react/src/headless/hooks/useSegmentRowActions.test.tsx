import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type {
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolErrorCode,
  ToolResult,
} from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { type SegmentRowActions, useSegmentRowActions } from "./useSegmentRowActions.js";

/**
 * Which refusals a row keeps as its `lastFailure`, and which it lets go.
 *
 * A withheld confirmation is not a failure of the verb, which never ran: the user declined the
 * prompt or walked away from it until it expired, or the context has no `confirm` seam and nobody
 * was asked, which answers `confirmation-denied` too. Keeping any of them as the row's failure
 * puts an error beside a row for something that did not fail.
 */

afterEach(cleanup);

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/**
 * mount renders the hook for segment `seg-a` of `itin-1` over a bus that answers its dispatches
 * with `results` in order, and every dispatch after them with the last. The answer carries the
 * bus's `dispatch`, so a case reads what the hook asked for.
 */
const mount = (...results: [ToolResult, ...ToolResult[]]) => {
  let answered = 0;
  const dispatch = vi.fn(async (..._args: unknown[]) => {
    const result = results[Math.min(answered, results.length - 1)] ?? results[0];
    answered += 1;

    return result;
  });
  // A double of the two members the hook calls. The bus's own type carries every verb's input
  // and answer, which a double that answers one scripted result under every name cannot state.
  const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBusDispatch<ToolBusContext>;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus, context }}>{children}</StudioProvider>
  );

  return Object.assign(
    renderHook(() => useSegmentRowActions({ itineraryId: "itin-1", segmentId: "seg-a" }), {
      wrapper,
    }),
    { dispatch },
  );
};

/** The verb and the input of each dispatch the hook made, in order. */
const dispatched = (hook: ReturnType<typeof mount>): { input: unknown; name: unknown }[] =>
  hook.dispatch.mock.calls.map(([, name, input]) => ({ input, name }));

it("dispatches each verb with the itinerary and segment it was scoped to", async () => {
  const hook = mount({ ok: true, summary: "done" });

  await act(async () => {
    hook.result.current.rename("Col du Galibier");
    hook.result.current.recolor("#ff0000");
    hook.result.current.setSpeed(12);
  });

  expect(dispatched(hook).map(({ name }) => name)).toEqual([
    "studio.itinerary.segment.rename",
    "studio.itinerary.segment.recolor",
    "studio.itinerary.segment.setSpeed",
  ]);
  expect(dispatched(hook)[0]?.input).toEqual({
    itineraryId: "itin-1",
    name: "Col du Galibier",
    segmentId: "seg-a",
  });
});

it("names the successor on a merge, and never the row it was scoped to", async () => {
  // The verb is directional: a segment folds into the one after it, so merging with the previous
  // segment names the row above. A row that passed its own id would merge the wrong pair in one
  // of the two menu directions and look right in the other.
  const hook = mount({ ok: true, summary: "done" });

  await act(() => hook.result.current.merge("seg-before"));

  expect(dispatched(hook)[0]?.input).toEqual({ itineraryId: "itin-1", segmentId: "seg-before" });
});

it("keeps a refusable verb's failure and clears it on the next success", async () => {
  const hook = mount(
    { code: "invalid-input", error: "no itinerary", ok: false },
    { ok: true, summary: "ok" },
  );

  await act(() => hook.result.current.setMode("directions"));
  // The verb travels with the result: a caller writing "Couldn't change the engine" cannot get
  // there from a code alone.
  expect(hook.result.current.lastFailure).toMatchObject({
    result: { code: "invalid-input" },
    verb: "setMode",
  });

  await act(() => hook.result.current.setMode("linestring"));
  expect(hook.result.current.lastFailure).toBeNull();
});

it.each([
  ["rename", (actions: SegmentRowActions) => actions.rename("x")],
  ["recolor", (actions: SegmentRowActions) => actions.recolor("#1971c2")],
  ["setSpeed", (actions: SegmentRowActions) => actions.setSpeed(12)],
] as const)("keeps a refused %s as lastFailure, with its verb", async (verb, run) => {
  // A write-through answering 403, 409 or a network failure, a peer's lock or a staged draft's
  // save in flight refuses the verb, and the name, the colour or the speed snaps back.
  const hook = mount({ code: "conflict", error: "held", ok: false });

  await act(() => run(hook.result.current));

  expect(dispatched(hook)).toHaveLength(1);
  expect(hook.result.current.lastFailure).toEqual({
    result: { code: "conflict", error: "held", ok: false },
    verb,
  });
});

it.each<ToolErrorCode>(["confirmation-denied", "confirmation-timeout"])(
  "keeps no failure for a %s, since the verb never ran",
  async (code) => {
    const hook = mount({ code, error: "withheld", ok: false });

    await act(() => hook.result.current.remove());

    expect(hook.result.current.lastFailure).toBeNull();
  },
);

it("keeps every other refusal, with the verb it came from", async () => {
  const hook = mount({ code: "limit-reached", error: "full", ok: false });

  await act(() => hook.result.current.splitPick());

  expect(hook.result.current.lastFailure).toEqual({
    result: { code: "limit-reached", error: "full", ok: false },
    verb: "splitPick",
  });
});

it("clears a kept refusal on a withheld confirmation, as it clears one on a success", async () => {
  // A declined prompt is the user's answer to the row, which makes it the last thing that
  // happened there rather than the refusal kept from an earlier verb.
  const hook = mount(
    { code: "limit-reached", error: "full", ok: false },
    { code: "confirmation-denied", error: "withheld", ok: false },
  );

  await act(() => hook.result.current.splitPick());
  expect(hook.result.current.lastFailure?.verb).toBe("splitPick");

  await act(() => hook.result.current.remove());
  expect(hook.result.current.lastFailure).toBeNull();
});

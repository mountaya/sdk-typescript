import { expect, test } from "vite-plus/test";
import { z } from "zod";

import type { ItineraryWithDetails } from "@mountaya/client";
import type { AgentEvent, AgentInput, AgentTransport } from "@mountaya/client/events";
import { AgentEngine, createAgentScriptedTransport } from "@mountaya/elements/agent";

import { agentToolBus } from "../../../test/agentTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { studioStateDelta } from "./stateDelta.js";

/**
 * itinerary is the workspace the run starts against, so a tool that changes the
 * selection has something to select.
 */
const itinerary = (): ItineraryWithDetails =>
  ({
    id: "itin-1",
    name: "Tour",
    segments: [{ id: "seg-1" }, { id: "seg-2" }],
    waypoints: [],
  }) as unknown as ItineraryWithDetails;

/** selectInput is the probe tool's schema, shared with its handler. */
const selectInput = z.object({ id: z.string() });

/**
 * busWithProbes registers one tool that changes the workspace and one that only
 * reads it. Bespoke tools rather than studio ones: the property under test is
 * "a call that moved something reports it, a call that did not says nothing", and
 * pinning that to a real studio tool would couple this test to whatever that tool
 * happens to touch today.
 */
const busWithProbes = () => {
  const bus = agentToolBus();

  bus.register({
    capability: "authenticated",
    description: "Selects a segment.",
    // The bus hands a handler its already-validated input as `unknown`, so the
    // schema is re-read here to recover the type rather than asserted.
    handler: async (ctx: StudioToolContext, input: unknown) => {
      const { id } = selectInput.parse(input);
      ctx.ui.getState().select({ id, kind: "segment" });

      return { ok: true as const, summary: `Selected ${id}.` };
    },
    input: selectInput,
    name: "probe.select",
  });

  bus.register({
    capability: "authenticated",
    description: "Reads the workspace without changing it.",
    handler: async (ctx: StudioToolContext) => ({
      data: { segments: ctx.ui.getState().activeItinerary?.segments.length ?? 0 },
      ok: true as const,
      summary: "Read the workspace.",
    }),
    input: z.object({}),
    name: "probe.read",
  });

  return bus;
};

/**
 * runWith drives one scripted turn through a real bus over a real ui store and
 * returns every input the session posted back.
 */
const runWith = async (events: AgentEvent[]) => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary());

  const ctx = {
    capabilities: new Set(["authenticated"]),
    map: null,
    ui,
  } as unknown as StudioToolContext;

  const inputs: AgentInput[] = [];
  const scripted = createAgentScriptedTransport(() => events);
  const transport: AgentTransport = {
    sendInput: async (runId, input) => {
      inputs.push(input);
      await scripted.sendInput(runId, input);
    },
    startRun: scripted.startRun,
    subscribe: scripted.subscribe,
  };

  await new AgentEngine({
    bus: busWithProbes(),
    confirmServerTool: async () => true,
    ctx,
    observer: {},
    stateDelta: studioStateDelta,
    transport,
  }).start("go", "org-1");

  return inputs.filter((input) => input.type === "tool-result");
};

test("a call that moved the workspace reports exactly what it moved", async () => {
  // The whole point of the delta: the model learns the new selection at the moment
  // it becomes relevant, from the result it was already going to read, with no
  // extra message and no re-statement of the state it already had.
  const results = await runWith([
    {
      input: { id: "seg-2" },
      name: "probe.select",
      target: "client",
      tool_call_id: "call_select",
      type: "tool-call",
    },
    { reason: "completed", type: "done" },
  ]);

  expect(results).toHaveLength(1);
  const posted = results[0];
  if (posted?.type !== "tool-result" || !posted.ok) {
    throw new Error("expected a successful tool-result");
  }

  expect(posted.result?.state).toEqual({ selectionId: "seg-2", selectionKind: "segment" });
  // The itinerary and its counts did not move, so they are absent rather than
  // repeated: a delta that re-stated the whole world would just be the snapshot
  // again, on every call.
  expect(Object.keys(posted.result?.state ?? {}).toSorted()).toEqual([
    "selectionId",
    "selectionKind",
  ]);
});

test("a read carries no state at all", async () => {
  // A read cannot move any fingerprinted field, so this falls out of what the call
  // DID rather than from how the tool was labelled, which keeps it correct for a
  // tool with no playbook entry, and for one whose entry is wrong.
  const results = await runWith([
    {
      input: {},
      name: "probe.read",
      target: "client",
      tool_call_id: "call_read",
      type: "tool-call",
    },
    { reason: "completed", type: "done" },
  ]);

  const posted = results[0];
  if (posted?.type !== "tool-result" || !posted.ok) {
    throw new Error("expected a successful tool-result");
  }

  expect(posted.result?.state).toBeUndefined();
  // The read's own payload still rides along; the delta is additive, not a
  // replacement for the data channel.
  expect(posted.result?.data).toEqual({ segments: 2 });
});

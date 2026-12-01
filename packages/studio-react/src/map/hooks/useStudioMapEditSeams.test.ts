// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { expect, test } from "vite-plus/test";

import {
  createUiStore,
  type StudioToolInputs,
  type StudioToolOutputs,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolResultOf,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import type { useEmbedDisplaySeed } from "./useEmbedDisplaySeed.js";
import {
  type StudioMapContext,
  type StudioMapSeams,
  useStudioMapEditSeams,
} from "./useStudioMapEditSeams.js";

/**
 * What a dispatch through the map's seams answers.
 *
 * A compile-time property, so it is held by conditional-type probes: a runtime case would pass
 * on the program the typing exists to refuse. Each probe reads the answer of a dispatch written
 * against the slice as declared, since two slices that differ only in what a generic method
 * answers compare as one type.
 */

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): true => true;

/** Whether two types are one type, by the compiler's identity. */
type Same<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2 ? true : false;

/** The verb the probes dispatch: one whose contract states data. */
type Commit = "studio.itinerary.segment.editCommit";

/** What the studio's contracts say that verb answers. */
type CommitAnswer = ToolResultOf<StudioToolOutputs, Commit>;

// Never evaluated: each stands for a value of the declared type, for a dispatch to be typed by.
declare const input: StudioToolInputs[Commit];
declare const seams: StudioMapSeams;

test("the map's seams answer a verb's own data", () => {
  const commit = () =>
    seams.bus.dispatch(seams.context, "studio.itinerary.segment.editCommit", input);

  expect(held<Same<Awaited<ReturnType<typeof commit>>, CommitAnswer>>(true)).toBe(true);
});

test("the display seed takes a slice whatever outputs it names", () => {
  // It dispatches and reads no answer, so the slice it takes is the widest: one that names the
  // studio's outputs and one that names none are both a slice of the studio's inputs.
  type SeedBus = Parameters<typeof useEmbedDisplaySeed>[0];
  type Typed = ToolBusDispatch<StudioMapContext, StudioToolInputs, StudioToolOutputs>;
  type Untyped = ToolBusDispatch<StudioMapContext, StudioToolInputs>;

  expect(held<Typed extends SeedBus ? true : false>(true)).toBe(true);
  expect(held<Untyped extends SeedBus ? true : false>(true)).toBe(true);
});

test("a host's bus that rejects is answered as a refusal through the map's seams", async () => {
  // The map hooks dispatch and await nothing, so a rejection left as it is would reach the page
  // as an unhandled one, a fault of the studio's.
  const rejecting: ToolBusDispatch<ToolBusContext> = {
    dispatch: () => Promise.reject(new Error("the host's bus is down")),
    dispatchUnsafe: () => Promise.reject(new Error("the host's bus is down")),
  };
  const store = createUiStore();
  const context = { capabilities: new Set<string>(), map: null, ui: store };
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(StudioProvider, { children, data: { bus: rejecting, context, store } });
  const { result } = renderHook(() => useStudioMapEditSeams(), { wrapper });
  const { bus } = result.current;

  const typed = await bus.dispatch(context, "studio.itinerary.emphasis.set", { mode: "none" });
  const unsafe = await bus.dispatchUnsafe(context, "studio.itinerary.emphasis.set", {});

  for (const answer of [typed, unsafe]) {
    expect(answer).toMatchObject({ code: "internal", ok: false });
    expect(answer.ok ? "" : answer.error).toContain("the host's bus is down");
  }
});

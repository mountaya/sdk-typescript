// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolOutputs,
  type ToolResultOf,
} from "@mountaya/studio";
import { createStudioHandlers, overrideStudioHandler } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useStartFromSuggestion } from "./useStartFromSuggestion.js";

// The hook reads its word banks from the active locale, which is not this unit, so the banks
// hook is mocked to fixed words. The banks are a stable reference (the real useFriendlyNameBanks
// memoizes on the locale), so the hook's useCallback identity holds across renders. The name
// itself comes from the real generator, drawing from the runtime's randomness, which each case
// pins.
const fixedBanks = vi.hoisted(() => ({
  friendlyName: (adjective: string, noun: string): string => `${adjective} ${noun}`,
  nameAdjectives: ["Wild", "Quiet"],
  nameNouns: ["Trail", "Col"],
}));

vi.mock("./useFriendlyNameBanks.js", () => ({
  useFriendlyNameBanks: () => fixedBanks,
}));

/** What `studio.itinerary.suggest.startFrom` answers. */
type Started = ToolResultOf<StudioToolOutputs, "studio.itinerary.suggest.startFrom">;

/**
 * setup mounts the hook under a provider carrying the checking bus with a dispatch spy, which is
 * how the hook reaches one: it reads the studio's own dispatcher. The start itself is stood in
 * by the case, since the real one routes through a client, and its answer is held to the verb's
 * stated output.
 */
const setup = (
  startFrom: () => Promise<Started> | Started = () => ({
    data: { staged: true },
    ok: true,
    summary: "Staged.",
  }),
) => {
  const bus = emptyStudioToolBus();
  registerStudioTools(
    bus,
    overrideStudioHandler(
      createStudioHandlers(),
      "studio.itinerary.suggest.startFrom",
      () => () => startFrom(),
    ),
  );
  const dispatch = vi.spyOn(bus, "dispatch");
  const store = createUiStore();
  const ctx: StudioToolContext = fakeStudioToolContext({
    bus,
    capabilities: new Set(["authenticated", "editor"]),
    ui: store,
  });

  const { rerender, result } = renderHook(() => useStartFromSuggestion(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>{children}</StudioProvider>
    ),
  });

  return { ctx, dispatch, rerender, result };
};

afterEach(() => {
  vi.restoreAllMocks();
});

test("firing the handler dispatches startFrom with a generated name and the positional first-segment label", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const { ctx, dispatch, result } = setup();

  await act(async () => {
    result.current.startFrom();
  });

  // The itinerary lands with the generated friendly name and the first segment
  // with the "Segment #1" label, matching the create and import flows.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Wild Trail",
    segmentName: "Segment #1",
  });
});

test("the name is drawn from the locale's banks with the platform's randomness", async () => {
  // Pinned to the far end of each bank: a name drawn from any other source, or from other
  // words, reads differently.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  const { ctx, dispatch, result } = setup();

  await act(async () => {
    result.current.startFrom();
  });

  // The same banks the create form draws from, so a generated name reads in the user's
  // language, and a fresh draw per start rather than one fixed name.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: "Quiet Col",
    segmentName: "Segment #1",
  });
});

test("the returned callback is stable across re-renders so the row can pass it straight to onClick", () => {
  const { rerender, result } = setup();
  const first = result.current.startFrom;

  rerender();

  expect(result.current.startFrom).toBe(first);
});

test("a second press while the start is out dispatches nothing and draws no second name", async () => {
  // The start routes the candidate before it stages anything, so two presses would stage two
  // drafts under two generated names.
  let answer: (started: Started) => void = () => {};
  const out = new Promise<Started>((resolve) => {
    answer = resolve;
  });
  const { dispatch, result } = setup(() => out);

  await act(async () => {
    result.current.startFrom();
  });

  expect(result.current.pending).toBe(true);

  await act(async () => {
    result.current.startFrom();
  });

  expect(dispatch).toHaveBeenCalledTimes(1);

  await act(async () => {
    answer({ data: { staged: true }, ok: true, summary: "Staged." });
    await out;
  });

  expect(result.current.pending).toBe(false);
});

test("the handler is released once a refused start has answered", async () => {
  const { dispatch, result } = setup(() => ({
    code: "not-found",
    error: "start from suggestion: the selected route could not be routed",
    ok: false,
  }));

  await act(async () => {
    result.current.startFrom();
  });
  await act(async () => {
    result.current.startFrom();
  });

  expect(result.current.pending).toBe(false);
  expect(dispatch).toHaveBeenCalledTimes(2);
});

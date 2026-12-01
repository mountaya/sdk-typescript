// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import type { SegmentViaPrompt } from "@mountaya/studio";

import { SegmentViaPopup } from "./SegmentViaPopup.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly. Reset
// the open slot between tests so one test's prompt does not leak into the next.
afterEach(() => {
  cleanup();
  prompt.current = null;
});

// The popup reads the bus from useStudio and the open prompt from the UI store. A
// recording bus captures the tools each action dispatches, so the test asserts the
// bus is the only surface that resolves the prompt.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const _ctx = vi.hoisted(() => ({}));
const prompt = vi.hoisted(() => ({ current: null as SegmentViaPrompt | null }));

// The studio's own dispatch, which is what every surface here reaches for: the published
// hook over the provider's bus, so the spy records `(name, input)` (the verb and its
// payload) rather than a context nothing asserts on.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

// The shallow hook is stubbed beside the plain one rather than through it. It reads
// `useUiStore` from that module by a relative import, so the stand-in does reach it, but
// memoising is pointless here: nothing subscribes, so both answer from the same pinned state.
vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: { segmentViaPrompt: SegmentViaPrompt | null }) => unknown) =>
    selector({ segmentViaPrompt: prompt.current }),
}));

vi.mock("../../headless/hooks/useUiStoreShallow.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStoreShallow.js")>()),
  useUiStoreShallow: (
    selector: (state: { segmentViaPrompt: SegmentViaPrompt | null }) => unknown,
  ) => selector({ segmentViaPrompt: prompt.current }),
}));

/**
 * captured holds the camera-move subscriber {@link fakeClient} records, so a test can fire a
 * pan (the auto-close trigger) without a real map.
 */
const captured: { onMove: (() => void) | null } = { onMove: null };
const fakeClient = (): MapClient =>
  ({
    onViewportChange: (cb: () => void) => {
      captured.onMove = cb;

      return () => {};
    },
  }) as unknown as MapClient;

const renderPopup = () =>
  render(
    <MantineProvider>
      <SegmentViaPopup client={fakeClient()} />
    </MantineProvider>,
  );

const openPrompt: SegmentViaPrompt = { index: 2, lngLat: [6.88, 45.85], point: [320, 480] };

test("nothing renders while no prompt is open", () => {
  renderPopup();

  // The popup costs nothing until a gesture lands on a handle.
  expect(screen.queryByText("Remove this point")).toBeNull();
  expect(screen.queryByText("Pass through it again")).toBeNull();
});

test("the open prompt offers both readings of the gesture", () => {
  prompt.current = openPrompt;
  renderPopup();

  // Neither reading is assumed: the loop-closing one and the destructive one are
  // both offered, and the popup itself is the confirmation.
  expect(screen.getByText("Pass through it again")).toBeTruthy();
  expect(screen.getByText("Remove this point")).toBeTruthy();
});

test("pass-through-again dispatches the repeat tool for the prompted handle", () => {
  dispatch.mockClear();
  prompt.current = openPrompt;
  renderPopup();

  fireEvent.click(screen.getByText("Pass through it again"));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.via.repeat", { index: 2 });
});

test("remove dispatches the remove tool for the prompted handle", () => {
  dispatch.mockClear();
  prompt.current = openPrompt;
  renderPopup();

  fireEvent.click(screen.getByText("Remove this point"));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.via.remove", { index: 2 });
});

test("a camera move dismisses the prompt without changing the geometry", () => {
  dispatch.mockClear();
  prompt.current = openPrompt;
  renderPopup();

  captured.onMove?.();

  // Panning away is a dismiss, not a decision: the draft is untouched.
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.via.promptClose", {});
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test("Escape dismisses the prompt", () => {
  dispatch.mockClear();
  prompt.current = openPrompt;
  renderPopup();

  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.via.promptClose", {});
});

test("a refused resolution surfaces the reason and dismisses instead of reading as a dead button", async () => {
  dispatch.mockClear();
  // The tool layer is the authoritative guard: the two-point floor, the pinned
  // start, and the router's via cap all come back as a structured failure.
  dispatch.mockImplementationOnce(async () => ({
    error: "a segment needs at least two points",
    ok: false,
  }));
  prompt.current = openPrompt;
  renderPopup();

  fireEvent.click(screen.getByText("Remove this point"));
  await vi.waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
      level: "info",
      message: expect.stringContaining("cannot be removed"),
    }),
  );

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.via.promptClose", {});
});

test("a pointerdown outside the popup dismisses it, and one inside does not", () => {
  dispatch.mockClear();
  prompt.current = openPrompt;
  renderPopup();

  // Inside: the user is driving the popup's own content.
  fireEvent.pointerDown(screen.getByText("Remove this point"));
  expect(dispatch).not.toHaveBeenCalled();

  // Outside (the map canvas, say): dismiss before that click does anything else.
  fireEvent.pointerDown(document.body);
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.via.promptClose", {});
});

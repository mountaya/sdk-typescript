// @vitest-environment happy-dom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  createStaticViewer,
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  ToolBus,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { StudioProvider } from "../../headless/providers/studio.js";
import { usePublishItinerary } from "./usePublishItinerary.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * setup mounts the hook under a StudioProvider carrying a REAL bus with the studio tools
 * registered, so the failure it reports travels the same `studio.alert.show` path every other
 * studio dispatch takes and lands in the ui store only if it clears that tool's own boundary.
 *
 * `publish` intercepts ONLY the publish dispatch: every other name (the alert the reporter raises)
 * falls through to the real bus. A blanket mock would swallow the alert too and the reporting
 * assertions would pass vacuously.
 */
const setup = (publish?: () => Promise<ToolResult>) => {
  const ui: UiStoreApi = createUiStore();
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  registerStudioTools(bus, createStudioHandlers());
  const ctx: StudioToolContext = {
    bus,
    // "embedding" is what the alert tool requires: without it the reporter's own dispatch
    // would be refused by the capability gate and the assertions below would be
    // asserting the gate rather than the reporting.
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui,
    viewer: createStaticViewer(),
  };

  const real = bus.dispatch.bind(bus);
  const dispatch = vi
    .spyOn(bus, "dispatch")
    .mockImplementation((dispatchCtx, name, input) =>
      name === "studio.itinerary.publish" && publish
        ? publish()
        : real(dispatchCtx, name as never, input as never),
    );

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>{children}</StudioProvider>
  );

  const { rerender, result } = renderHook(
    (itineraryId: string) => usePublishItinerary(itineraryId),
    { initialProps: "itin-1", wrapper },
  );

  return { ctx, dispatch, rerender, result, ui };
};

test("publish dispatches the publish tool for the given itinerary", async () => {
  const { ctx, dispatch, result } = setup(async () => ({ ok: true, summary: "Published." }));

  await act(async () => {
    result.current.publish();
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.publish", {
    itineraryId: "itin-1",
  });
});

test("pending rises for the dispatch and falls once it settles", async () => {
  let settle: (result: ToolResult) => void = () => {};
  const inFlight = new Promise<ToolResult>((resolve) => {
    settle = resolve;
  });

  const { result } = setup(() => inFlight);

  expect(result.current.pending).toBe(false);

  act(() => {
    result.current.publish();
  });

  await waitFor(() => expect(result.current.pending).toBe(true));

  await act(async () => {
    settle({ ok: true, summary: "Published." });
    await inFlight;
  });

  expect(result.current.pending).toBe(false);
});

test("a publish in flight is the itinerary's it was pressed for, and no other's", async () => {
  // A surface is handed another itinerary while the first one's publish is out. The second has
  // no publish in flight, so its control does not spin for the first one's.
  let settle: (result: ToolResult) => void = () => {};
  const inFlight = new Promise<ToolResult>((resolve) => {
    settle = resolve;
  });
  const { rerender, result } = setup(() => inFlight);

  act(() => {
    result.current.publish();
  });
  await waitFor(() => expect(result.current.pending).toBe(true));

  rerender("itin-2");

  expect(result.current.pending).toBe(false);

  // Back on the first while its publish is still out, the control spins again.
  rerender("itin-1");

  expect(result.current.pending).toBe(true);

  await act(async () => {
    settle({ ok: true, summary: "Published." });
    await inFlight;
  });

  expect(result.current.pending).toBe(false);
});

test("a second press while one itinerary's publish is out sends nothing, and pending holds", async () => {
  const settles: ((result: ToolResult) => void)[] = [];
  const publish = vi.fn(
    () =>
      new Promise<ToolResult>((resolve) => {
        settles.push(resolve);
      }),
  );
  const { result } = setup(publish);

  act(() => {
    result.current.publish();
    result.current.publish();
  });
  await waitFor(() => expect(result.current.pending).toBe(true));

  expect(publish).toHaveBeenCalledTimes(1);

  await act(async () => {
    for (const settle of settles) {
      settle({ ok: true, summary: "Published." });
    }
  });

  expect(result.current.pending).toBe(false);

  // Once it has settled, the next press goes out.
  act(() => {
    result.current.publish();
  });
  expect(publish).toHaveBeenCalledTimes(2);
});

test("a dispatch that throws releases the control and still says something", async () => {
  // The bus contract is "always resolves, never rejects", so this is the violation the
  // catch/finally exist for. Without them the control stays loading forever, the throw
  // escapes `void run()` as an unhandled rejection, and a publish failure becomes the
  // one failure the user is told nothing about.
  const { result, ui } = setup(() => Promise.reject(new Error("bus contract violated")));

  await act(async () => {
    result.current.publish();
  });

  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(ui.getState().mapAlert?.level).toBe("error");
  expect(ui.getState().mapAlert?.message).toContain("This itinerary could not be published.");
});

test("a refused publish reports the server's own sentence on the shared alert", async () => {
  const { result, ui } = setup(async () => ({
    code: "conflict",
    detail: "Marie is still editing part of this itinerary.",
    error: "publish itinerary itin-1: 409",
    ok: false,
  }));

  await act(async () => {
    result.current.publish();
  });

  // The action names what was tried in the user's own words; the reason is the
  // API's already-localized line, which no client-side per-code copy reproduces.
  await waitFor(() => {
    expect(ui.getState().mapAlert?.message).toBe(
      "This itinerary could not be published. Marie is still editing part of this itinerary.",
    );
  });
});

test("a successful publish raises no alert", async () => {
  const { result, ui } = setup(async () => ({ ok: true, summary: "Published." }));

  await act(async () => {
    result.current.publish();
  });

  expect(ui.getState().mapAlert).toBeNull();
});

// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { cameraPlanGenerators, type RouteGeometry } from "@mountaya/elements/camera";
import {
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
  type VideoExport,
  type VideoExportStatus,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import type { RecordOutcome } from "./RecordProgress.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine components read matchMedia; happy-dom omits it.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

// A spy bus captures the download the finished view dispatches; the view reads it
// through useStudio, so stub the provider hook to hand back the spy bus + a bare ctx.
const dispatch = vi.fn(async () => ({ ok: true as const, summary: "" }));
const _bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const _ctx = {} as StudioToolContext;

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
const { RecordProgress, RecordProgressBar } = await import("./RecordProgress.js");

const route: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

/** videoWith seeds the wizard slice on the given status so the narrow selector reads it. */
const videoWith = (status: VideoExportStatus): VideoExport => ({
  itineraryId: "itin-1",
  plan: cameraPlanGenerators.smart(route, { targetDurationMs: 20_000 }),
  route,
  segmentId: null,
  status,
  step: "review",
});

const renderProgress = (outcome: RecordOutcome, status: VideoExportStatus): UiStoreApi => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(videoWith(status));

  render(
    <StudioProvider data={{ store: uiStore }}>
      <MantineProvider>
        <RecordProgress outcome={outcome} />
      </MantineProvider>
    </StudioProvider>,
  );

  return uiStore;
};

/**
 * renderBar mounts the self-subscribing RecordProgressBar (the footer's live progress)
 * against a seeded status, so a test can drive the bar's narrow selector directly. It
 * takes no outcome: the bar reads only the recording status.
 */
const renderBar = (status: VideoExportStatus): UiStoreApi => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(videoWith(status));

  render(
    <StudioProvider data={{ store: uiStore }}>
      <MantineProvider>
        <RecordProgressBar />
      </MantineProvider>
    </StudioProvider>,
  );

  return uiStore;
};

beforeEach(() => {
  dispatch.mockClear();
});

test("RecordProgress renders nothing while idle", () => {
  renderProgress({ kind: "idle" }, { kind: "idle" });

  // Idle outcome: the Review body shows neither the download nor an error.
  expect(screen.queryByText("Download video")).toBeNull();
});

test("RecordProgress leaves the live progress to the footer even during a recording", () => {
  renderProgress({ kind: "idle" }, { fraction: 0.4, kind: "recording", phase: "recording" });

  // The live bar is the footer's (RecordProgressBar); the Review body shows nothing while a
  // record runs at the idle outcome, so no progressbar or status region is here.
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

test("the footer bar shows its phase label and determinate progress while recording", () => {
  renderBar({ fraction: 0.4, kind: "recording", phase: "recording" });

  expect(screen.getByText("Recording…")).toBeTruthy();
  const bar = screen.getByRole("progressbar");
  expect(bar.getAttribute("aria-valuenow")).toBe("40");
});

test("the footer bar states the recorder's fraction as a percent of the whole", () => {
  // The recorder reports a ratio from 0 to 1, and the bar takes a percent.
  renderBar({ fraction: 0.25, kind: "recording", phase: "recording" });
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25");

  cleanup();
  renderBar({ fraction: 1, kind: "recording", phase: "encoding" });
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
});

test("the footer bar tracks the capture → encode transition", () => {
  const uiStore = renderBar({ fraction: 0.1, kind: "recording", phase: "preparing" });

  expect(screen.getByText("Preparing…")).toBeTruthy();

  act(() => {
    uiStore
      .getState()
      .setVideoExportStatus({ fraction: 0.9, kind: "recording", phase: "encoding" });
  });

  expect(screen.getByText("Encoding…")).toBeTruthy();
});

test("the footer bar renders nothing when no record is in flight", () => {
  renderBar({ kind: "idle" });

  // Idle status: the self-subscribing bar renders nothing, so an idle review footer keeps
  // its step counter rather than an empty bar.
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

test("a preview flight never surfaces as record progress in the footer bar", () => {
  const uiStore = renderBar({ fraction: 0.2, kind: "previewing" });

  // The narrow selector returns a stable null for a previewing status, so the bar stays
  // empty while the preview advances frame-by-frame.
  expect(screen.queryByRole("progressbar")).toBeNull();

  act(() => {
    uiStore.getState().setVideoExportStatus({ fraction: 0.7, kind: "previewing" });
  });

  expect(screen.queryByRole("progressbar")).toBeNull();
});

test("a refused record shows the sentence that says why", () => {
  renderProgress(
    { kind: "error", message: "The video could not be recorded. This browser cannot capture it." },
    { kind: "idle" },
  );

  expect(screen.getByText("Recording failed")).toBeTruthy();
  expect(
    screen.getByText("The video could not be recorded. This browser cannot capture it."),
  ).toBeTruthy();
});

test("a finished record offers the download, dispatched through the bus", () => {
  renderProgress({ kind: "done" }, { kind: "idle" });

  // The download dispatches studio.video.download (the same path an agent download
  // takes), which saves the already-encoded blob without re-encoding.
  fireEvent.click(screen.getByText("Download video"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.download", {});
});

// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
  type VideoExportProfile,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Select reads matchMedia; happy-dom omits it.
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

// A spy bus captures the tools the step dispatches; the step reads it through
// useStudio, so stub the provider hook to hand back the spy bus + a bare ctx.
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
const { ProfileStep } = await import("./ProfileStep.js");

/**
 * seededStore opens a wizard whose profile block carries the given overlay settings,
 * so the step renders against a real ui store the narrow selectors read from.
 */
const seededStore = (profile: VideoExportProfile): UiStoreApi => {
  const store = createUiStore();
  store.getState().setVideoExport({
    itineraryId: "itin-1",
    plan: {
      mode: "smart",
      output: {
        aspect: "16:9",
        format: "mp4",
        fps: 30,
        preset: "widescreen",
        quality: "high",
        resolution: "1080p",
      },
      shots: [],
      targetDurationMs: 20_000,
      version: 1,
    },
    profile,
    route: null,
    segmentId: null,
    status: { kind: "idle" },
    step: "profile",
  });

  return store;
};

const enabledProfile: VideoExportProfile = {
  design: "graph",
  enabled: true,
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
};

const renderStep = (store: UiStoreApi) =>
  render(
    <StudioProvider data={{ store: store }}>
      <MantineProvider>
        <ProfileStep />
      </MantineProvider>
    </StudioProvider>,
  );

beforeEach(() => {
  dispatch.mockClear();
});

test("each unit grid is named by the heading above it", () => {
  renderStep(seededStore(enabledProfile));

  for (const name of ["Distance units", "Travel rate", "Slope units"]) {
    expect(screen.getByRole("radiogroup", { name })).toBeTruthy();
  }
});

test("toggling the enable switch dispatches studio.video.profile.toggle", () => {
  renderStep(seededStore({ ...enabledProfile, enabled: false }));

  // The switch is off; clicking it turns the overlay on through the bus.
  fireEvent.click(screen.getByLabelText("Show the data overlay"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.profile.toggle", { enabled: true });
});

test("selecting the strip design dispatches studio.video.profile.design.set", () => {
  renderStep(seededStore(enabledProfile));

  // The Strip card is a radio card; clicking its title selects the design through the
  // group, which dispatches the design change.
  fireEvent.click(screen.getByText("Strip"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.profile.design.set", {
    design: "strip",
  });
});

test("changing the distance units dispatches studio.video.profile.units.set with every unit", () => {
  renderStep(seededStore(enabledProfile));

  // The length grid changes only the length unit, but the units tool takes all three, so
  // the dispatch re-sends the current pace and slope alongside the new imperial length.
  fireEvent.click(screen.getByTestId("picker-card-video-length-imperial"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.profile.units.set", {
    length: "imperial",
    pace: "per-time",
    slope: "degrees",
  });
});

test("changing the travel-rate form dispatches studio.video.profile.units.set with every unit", () => {
  renderStep(seededStore(enabledProfile));

  fireEvent.click(screen.getByTestId("picker-card-video-pace-per-distance"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.profile.units.set", {
    length: "metric",
    pace: "per-distance",
    slope: "degrees",
  });
});

test("changing the slope units dispatches studio.video.profile.units.set with every unit", () => {
  renderStep(seededStore(enabledProfile));

  fireEvent.click(screen.getByTestId("picker-card-video-slope-percentage"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.profile.units.set", {
    length: "metric",
    pace: "per-time",
    slope: "percentage",
  });
});

test("the design, units, and language sections are hidden while the overlay is off", () => {
  renderStep(seededStore({ ...enabledProfile, enabled: false }));

  // With the overlay off there is nothing to format, so the step is just the
  // enable switch and its hint: no design cards, no unit grids, no language
  // Select render at all.
  expect(screen.queryByText("Graph")).toBeNull();
  expect(screen.queryByTestId("picker-card-video-length-metric")).toBeNull();
  expect(screen.queryByTestId("picker-card-video-slope-degrees")).toBeNull();
  expect(screen.queryByLabelText("Overlay language")).toBeNull();
  expect(screen.getByLabelText("Show the data overlay")).toBeTruthy();
});

test("the format sections appear once the overlay is on", () => {
  renderStep(seededStore(enabledProfile));

  // With the overlay enabled the full format surface renders, interactive.
  expect(screen.getByText("Graph")).toBeTruthy();
  expect(
    screen.getByTestId("picker-card-video-length-metric").getAttribute("data-locked"),
  ).toBeNull();
  expect(screen.getByTestId("picker-card-video-slope-degrees")).toBeTruthy();
});

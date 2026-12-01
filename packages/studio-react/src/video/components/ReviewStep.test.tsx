// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { CameraPlan, CameraShot } from "@mountaya/elements/camera";
import {
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
  type VideoExportProfile,
} from "@mountaya/studio";

import { elementTranslations, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import type { RecordOutcome } from "./RecordProgress.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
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
const { ReviewStep } = await import("./ReviewStep.js");

/** overlayOff is the default-seed overlay (disabled) the wizard opens with. */
const overlayOff: VideoExportProfile = {
  design: "graph",
  enabled: false,
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
};

/** overlayOn is an enabled overlay in French with imperial distance + percentage slope. */
const overlayOn: VideoExportProfile = {
  design: "strip",
  enabled: true,
  language: "fr",
  length: "imperial",
  pace: "per-time",
  slope: "percentage",
};

/**
 * customPlan is a custom-output plan: WebM (VP9) at 60 fps with an explicit 18 Mbps
 * bitrate over a 60 s flight, so the size estimate lands at 18 × 60 ÷ 8 = 135 MB and
 * the quality row appears (custom only).
 */
const customPlan: CameraPlan = {
  mode: "smart",
  output: {
    aspect: "9:16",
    bitrateMbps: 18,
    format: "webm-vp9",
    fps: 60,
    preset: "custom",
    quality: "high",
    resolution: "2160p",
  },
  shots: [],
  targetDurationMs: 60_000,
  version: 1,
};

/**
 * verticalPlan is a ready-made vertical preset: MP4 at 30 fps with no explicit
 * bitrate, so the bitrate is derived and the quality row is absent (non-custom).
 */
const verticalPlan: CameraPlan = {
  mode: "smart",
  output: {
    aspect: "9:16",
    format: "mp4",
    fps: 30,
    preset: "vertical",
    quality: "high",
    resolution: "1080p",
  },
  shots: [],
  targetDurationMs: 30_000,
  version: 1,
};

/** directorShot is one keyframe filling a director plan so the shots row has a count. */
const directorShot = (id: string, at: number): CameraShot => ({
  at,
  bearingMode: "follow",
  holdMs: 0,
  id,
  pitchDeg: 60,
  speedScale: 1,
  zoom: 14,
});

/** directorPlan is a director plan with three shots, so the shots row reads the plural. */
const directorPlan: CameraPlan = {
  mode: "director",
  output: {
    aspect: "16:9",
    format: "mp4",
    fps: 30,
    preset: "vertical",
    quality: "high",
    resolution: "1080p",
  },
  shots: [directorShot("a", 0), directorShot("b", 0.5), directorShot("c", 1)],
  targetDurationMs: 40_000,
  version: 1,
};

/**
 * seededStore opens a wizard whose profile block carries the given overlay settings,
 * so the Overlay group renders against a real ui store the narrow selector reads.
 */
const seededStore = (profile: VideoExportProfile): UiStoreApi => {
  const store = createUiStore();
  store.getState().setVideoExport({
    itineraryId: "itin-1",
    plan: verticalPlan,
    profile,
    route: null,
    segmentId: null,
    status: { kind: "idle" },
    step: "review",
  });

  return store;
};

/**
 * renderStep mounts the Review step against a seeded store and the given plan +
 * record outcome, in the chosen locale (so the French endonym + copy can be
 * asserted).
 */
const renderStep = (options: {
  language?: "en" | "fr";
  outcome?: RecordOutcome;
  plan: CameraPlan;
  profile?: VideoExportProfile;
}) => {
  const store = seededStore(options.profile ?? overlayOff);

  return render(
    // The elements provider carries the language the published copy resolves in. The
    // i18next provider beside it still serves this tree's own strings; the two are separate
    // bundles, and a step reading `useStudioStrings` sees only the former, so a test setting
    // only the i18next locale would assert English sentences against a French expectation.
    <MountayaElementsProvider
      language={options.language ?? "en"}
      translations={elementTranslations}
    >
      <StudioProvider
        data={{ store: store }}
        i18n={{ language: options.language ?? "en", studioTranslations }}
      >
        <MantineProvider>
          <ReviewStep outcome={options.outcome ?? { kind: "idle" }} plan={options.plan} />
        </MantineProvider>
      </StudioProvider>
    </MountayaElementsProvider>,
  );
};

beforeEach(() => {
  dispatch.mockClear();
});

test("a custom-output plan shows the container, fps, quality, bitrate, and size rows", () => {
  renderStep({ plan: customPlan });

  // The container resolves the chosen format back through the option table, never a
  // hardcoded MP4.
  expect(screen.getByText("WebM (VP9)")).toBeTruthy();
  expect(screen.getByText("60 fps")).toBeTruthy();
  // Custom is the only preset that reveals the quality tier.
  expect(screen.getByText("High")).toBeTruthy();
  // The explicit 18 Mbps bitrate drives both the bitrate row and the size estimate
  // (18 Mbps × 60 s ÷ 8 = 135 MB).
  expect(screen.getByText("18 Mbps")).toBeTruthy();
  expect(screen.getByText("≈ 135 MB")).toBeTruthy();
});

test("a ready-made preset hides the quality row, shows MP4, and names the preset", () => {
  renderStep({ plan: verticalPlan });

  // Container is MP4 for the vertical preset.
  expect(screen.getByText("MP4")).toBeTruthy();
  // The preset title is the vertical template's label.
  expect(screen.getByText("Vertical (9:16)")).toBeTruthy();
  // A non-custom preset hides the quality tier entirely.
  expect(screen.queryByText("Quality")).toBeNull();
  expect(screen.queryByText("High")).toBeNull();
});

test("the overlay group shows design, units, and the language endonym when enabled", () => {
  renderStep({ language: "fr", plan: verticalPlan, profile: overlayOn });

  // Enabled → the design, unit, and language rows appear, the language rendered as
  // its endonym (Français) rather than a locale code.
  expect(screen.getByText("Bandeau")).toBeTruthy();
  expect(screen.getByText("Impérial")).toBeTruthy();
  expect(screen.getByText("Pourcentage")).toBeTruthy();
  expect(screen.getByText("Français")).toBeTruthy();
});

test("the overlay group shows only the on/off row when disabled", () => {
  renderStep({ plan: verticalPlan, profile: overlayOff });

  // Disabled → only the on/off row, reading Off; no design/unit/language rows.
  expect(screen.getByText("Off")).toBeTruthy();
  expect(screen.queryByText("Graph")).toBeNull();
  expect(screen.queryByText("Metric")).toBeNull();
  expect(screen.queryByText("English")).toBeNull();
});

test("each section's Edit affordance jumps the wizard to that step through the bus", () => {
  renderStep({ plan: verticalPlan, profile: overlayOn });

  fireEvent.click(screen.getByLabelText("Edit Format"));
  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "format" });

  fireEvent.click(screen.getByLabelText("Edit Overlay"));
  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "profile" });

  fireEvent.click(screen.getByLabelText("Edit Camera"));
  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "camera" });
});

test("a director plan shows the pluralized shot count", () => {
  renderStep({ plan: directorPlan });

  // The director mode reveals the shot-count row; three shots reads the plural.
  expect(screen.getByText("AI Director")).toBeTruthy();
  expect(screen.getByText("3 shots")).toBeTruthy();
});

test("the length row states the file's real length in whole seconds, every hold included", () => {
  // 40 s of flight plus holds of 1.6 s and 0.9 s is a 42.5 s file, which reads as 43 seconds.
  const holding: CameraPlan = {
    ...directorPlan,
    shots: [
      { ...directorShot("a", 0), holdMs: 1_600 },
      { ...directorShot("b", 0.5), holdMs: 900 },
    ],
  };
  renderStep({ plan: holding });

  expect(screen.getByText("43 seconds")).toBeTruthy();

  cleanup();
  renderStep({ plan: customPlan });

  expect(screen.getByText("60 seconds")).toBeTruthy();
});

test("a non-director plan hides the shot-count row", () => {
  renderStep({ plan: verticalPlan });

  // A preset mode carries no authored shots, so the shot-count row is absent.
  expect(screen.getByText("Smart")).toBeTruthy();
  expect(screen.queryByText("Shots")).toBeNull();
});

test("a finished run's Download button dispatches studio.video.download", () => {
  renderStep({ outcome: { kind: "done" }, plan: verticalPlan });

  fireEvent.click(screen.getByText("Download video"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.download", {});
});

test("the publication caveat is not this step's to carry", () => {
  renderStep({ plan: verticalPlan });

  // It rides on the preview stage instead, where it is on screen for every step. Held
  // here it would show only on the last one, so the steps before it would compose a shot
  // against a stale snapshot with no signal at all.
  expect(screen.queryByText(/Publish changes/)).toBeNull();
});

test("the summary carries no itinerary identity row", () => {
  renderStep({ plan: verticalPlan });

  // The exported itinerary is already named in the wizard header, so the review
  // opens straight on the Format group: no name row, no placeholder dash.
  expect(screen.queryByText("Itinerary")).toBeNull();
  expect(screen.queryByText("\u2014")).toBeNull();
});

test("the summary breathes: the groups are spaced xl and each section stacks at sm", () => {
  const { container } = renderStep({ plan: verticalPlan });

  const gaps = Array.from(container.querySelectorAll<HTMLElement>("[style]"))
    .map((el) => el.style.getPropertyValue("--stack-gap"))
    .filter((value) => value !== "");

  // Exactly one Stack (the outer one wrapping the groups) spaces at xl so the review
  // has air between the Format / Camera / Overlay blocks.
  expect(gaps.filter((gap) => gap === "var(--mantine-spacing-xl)")).toHaveLength(1);
  // Each ReviewSection stacks its heading + rows at sm (up from the tighter default), so
  // the rows within a group are comfortable without merging into the next block.
  expect(gaps).toContain("var(--mantine-spacing-sm)");
});

// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  bitrateForOutput,
  type CameraPlan,
  type RouteGeometry,
  routeLengthMeters,
  suggestVideoLengthMs,
} from "@mountaya/elements/camera";
import {
  cameraPlanSchema,
  type StudioToolContext,
  type StudioViewer,
  type ToolBus,
} from "@mountaya/studio";

import { viewerWith, WithViewer } from "../../testing/viewer.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Select/SegmentedControl read matchMedia; happy-dom omits it.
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
const { FormatStep } = await import("./FormatStep.js");

/** orgViewer holds the organization membership the Custom card and the AI Director gate on. */
const orgViewer = (): StudioViewer => viewerWith({ entitlements: ["video-organization-modes"] });

/** defaultPlan opens on the wizard's default (the Vertical preset), 20 s. */
const defaultPlan = (): CameraPlan => cameraPlanSchema.parse({ mode: "smart" });

/** customPlan opens in custom mode so the advanced matrix is revealed. */
const customPlan = (): CameraPlan =>
  cameraPlanSchema.parse({
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "custom",
      quality: "high",
      resolution: "1080p",
    },
  });

// A long route so the length suggestion lands well above the 20 s floor: the
// "Use suggested" affordance only shows when the suggestion differs from the
// current length.
const longRoute: RouteGeometry = {
  line: [
    [6.0, 45.0],
    [7.0, 45.5],
  ],
};

const renderStep = (
  plan: CameraPlan,
  route: RouteGeometry | null = null,
  viewer: StudioViewer = viewerWith(),
) =>
  render(
    <WithViewer viewer={viewer}>
      <MantineProvider>
        <FormatStep plan={plan} route={route} />
      </MantineProvider>
    </WithViewer>,
  );

beforeEach(() => {
  dispatch.mockClear();
});

test("selecting a preset card dispatches studio.video.preset.set", () => {
  renderStep(defaultPlan());

  // The Vertical card is a radio card; clicking its title selects the preset through
  // the group, which applies the ready-made template through the bus.
  fireEvent.click(screen.getByText("Vertical (9:16)"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.preset.set", { preset: "vertical" });
});

test("the Custom card is hidden from a viewer without the organization modes", () => {
  renderStep(defaultPlan());

  // A viewer without `video-organization-modes` sees the ready-made platform presets; the Custom
  // card, and with it the advanced matrix, is absent.
  expect(screen.getByText("Vertical (9:16)")).toBeTruthy();
  expect(screen.getByText("Widescreen (16:9)")).toBeTruthy();
  expect(screen.getByText("Square (1:1)")).toBeTruthy();
  expect(screen.queryByText("Custom")).toBeNull();
});

test("the Custom card shows for an organization user and selecting it flips into custom mode", () => {
  renderStep(defaultPlan(), null, orgViewer());

  // A viewer granted `video-organization-modes` sees the Custom card; selecting it dispatches the
  // gated output.set stamped with the custom preset and a derived bitrate (it does not go through
  // preset.set, which only applies the ready-made templates).
  const customCard = screen.getByText("Custom");
  expect(customCard).toBeTruthy();

  fireEvent.click(customCard);

  // Selecting Custom carries the seeded output forward (the default Vertical 9:16
  // frame, 1080p / 30 / high) and stamps the custom preset with the table-derived
  // bitrate for that combination.
  expect(dispatch).toHaveBeenCalledWith("studio.video.output.set", {
    aspect: "9:16",
    bitrateMbps: bitrateForOutput("1080p", 30, "high"),
    format: "mp4",
    fps: 30,
    preset: "custom",
    quality: "high",
    resolution: "1080p",
  });
});

test("the advanced matrix is not rendered until the plan is in custom mode", () => {
  renderStep(defaultPlan(), null, orgViewer());

  // On a ready-made preset the matrix stays hidden: its container/quality labels are absent even
  // for a viewer granted `video-organization-modes`, who can reveal it by picking Custom.
  expect(screen.queryByText("Container")).toBeNull();
  expect(screen.queryByText("Quality")).toBeNull();
});

test("a matrix change dispatches studio.video.output.set with the derived bitrate", () => {
  renderStep(customPlan(), null, orgViewer());

  // The fps control is a SegmentedControl; switching to 60 fps dispatches the full
  // output stamped custom, with the bitrate re-derived from the new fps.
  fireEvent.click(screen.getByText("60 fps"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.output.set", {
    aspect: "16:9",
    bitrateMbps: bitrateForOutput("1080p", 60, "high"),
    format: "mp4",
    fps: 60,
    preset: "custom",
    quality: "high",
    resolution: "1080p",
  });
});

test("selecting 24 fps dispatches studio.video.output.set with the cinema frame rate", () => {
  renderStep(customPlan(), null, orgViewer());

  // The fps matrix offers a 24 fps (cinema) option; selecting it dispatches the
  // full output stamped custom with the bitrate re-derived for 24 fps (which shares
  // the 30 fps rate tier in the table, so it lands at the same 12 Mbps).
  fireEvent.click(screen.getByText("24 fps (cinema)"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.output.set", {
    aspect: "16:9",
    bitrateMbps: bitrateForOutput("1080p", 24, "high"),
    format: "mp4",
    fps: 24,
    preset: "custom",
    quality: "high",
    resolution: "1080p",
  });
});

test("the derived bitrate is shown read-only in custom mode", () => {
  renderStep(customPlan(), null, orgViewer());

  // The bitrate read-out reflects the derived value (1080p / 30 / high) rather than
  // a user-typed field: there is no editable Mbps input.
  expect(screen.getByText(`${bitrateForOutput("1080p", 30, "high")} Mbps`)).toBeTruthy();
});

test("typing a length in the NumberInput dispatches studio.video.duration.set", () => {
  renderStep(defaultPlan());

  // The length is a NumberInput seeded at the plan's 20 s; typing a new in-range value
  // commits the duration (in ms) through the bus.
  const input = screen.getByLabelText("Length");
  fireEvent.change(input, { target: { value: "60" } });

  expect(dispatch).toHaveBeenCalledWith("studio.video.duration.set", {
    targetDurationMs: 60_000,
  });
});

test("stepping the length up dispatches the next 5 s duration", () => {
  renderStep(defaultPlan());

  // ArrowUp on the focused input steps by the 5 s granularity, from the seeded 20 s to
  // 25 s, committed through the bus.
  const input = screen.getByLabelText("Length");
  input.focus();
  fireEvent.keyDown(input, { key: "ArrowUp" });

  expect(dispatch).toHaveBeenCalledWith("studio.video.duration.set", {
    targetDurationMs: 25_000,
  });
});

test("an out-of-range length is refused so the dispatched duration always validates", () => {
  renderStep(defaultPlan());

  // The strict clamp refuses a value outside [20, 120]: typing 999 is rejected, so the
  // field keeps its in-range value and no out-of-range duration is ever dispatched.
  const input = screen.getByLabelText("Length");
  fireEvent.change(input, { target: { value: "999" } });

  expect((input as HTMLInputElement).value).not.toContain("999");
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.duration.set", {
    targetDurationMs: 999_000,
  });
});

test("the length control is a NumberInput, not a Slider", () => {
  renderStep(defaultPlan());

  // The duration is a type-or-step field; there is no slider on the step.
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.getByLabelText("Length")).toBeTruthy();
});

test("the suggested length is computed from the route and applied on click", () => {
  renderStep(defaultPlan(), longRoute);

  // The suggestion is the heuristic over the route's length, in whole seconds; the
  // affordance shows it (it differs from the seeded 20 s), and clicking it retimes
  // the plan to that duration.
  const suggestedSeconds = Math.round(
    suggestVideoLengthMs(routeLengthMeters(longRoute.line)) / 1_000,
  );

  fireEvent.click(screen.getByText(`Use suggested (${suggestedSeconds}s)`));

  expect(dispatch).toHaveBeenCalledWith("studio.video.duration.set", {
    targetDurationMs: suggestedSeconds * 1_000,
  });
});

test("no suggestion affordance is shown when the route has not loaded", () => {
  renderStep(defaultPlan(), null);

  // With a null route there is nothing to suggest, so the affordance is absent and
  // the slider falls back to the seeded length.
  expect(screen.queryByText(/Use suggested/)).toBeNull();
});

test("a length is typed one digit at a time, and sent once it is one the plan takes", () => {
  // Every first digit of a length is under the plan's floor of 20 seconds, so a field that
  // refused a value under the floor could not be typed into at all. The digit stands while it
  // is typed and nothing is sent for it.
  renderStep(defaultPlan());
  const input = screen.getByLabelText("Length") as HTMLInputElement;

  fireEvent.change(input, { target: { value: "" } });
  fireEvent.change(input, { target: { value: "6" } });

  expect(input.value).toBe("6 s");
  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: "60" } });

  expect(input.value).toBe("60 s");
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith("studio.video.duration.set", { targetDurationMs: 60_000 });
});

test("a length left under the floor is dropped: the field reads the plan's own length again", () => {
  renderStep(defaultPlan());
  const input = screen.getByLabelText("Length") as HTMLInputElement;

  fireEvent.change(input, { target: { value: "1" } });
  fireEvent.blur(input);

  expect(input.value).toBe("20 s");
  expect(dispatch).not.toHaveBeenCalled();
});

test("the length's bounds are the plan schema's, not figures of its own", async () => {
  // A schema planted with tighter bounds moves the field's with it, which restated literals
  // would not. The harness is imported again beside the step, since a fresh module registry
  // carries fresh contexts.
  vi.resetModules();
  vi.doMock("@mountaya/studio", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@mountaya/studio")>();

    return {
      ...actual,
      cameraPlanSchema: actual.cameraPlanSchema.extend({
        targetDurationMs: actual.cameraPlanSchema.shape.targetDurationMs
          .unwrap()
          .min(30_000)
          .max(90_000)
          .default(30_000),
      }),
    };
  });
  const planted = await import("./FormatStep.js");
  const harness = await import("../../testing/viewer.js");
  const open = (): HTMLInputElement => {
    cleanup();
    dispatch.mockClear();
    render(
      <harness.WithViewer viewer={harness.viewerWith()}>
        <MantineProvider>
          <planted.FormatStep plan={cameraPlanSchema.parse({ mode: "smart" })} route={null} />
        </MantineProvider>
      </harness.WithViewer>,
    );

    return screen.getByLabelText("Length") as HTMLInputElement;
  };

  for (const [past, within] of [
    ["91", "90"],
    ["29", "30"],
  ] as const) {
    fireEvent.change(open(), { target: { value: past } });
    expect(dispatch, past).not.toHaveBeenCalled();

    fireEvent.change(open(), { target: { value: within } });
    expect(dispatch, within).toHaveBeenCalledWith("studio.video.duration.set", {
      targetDurationMs: Number(within) * 1_000,
    });
  }

  vi.doUnmock("@mountaya/studio");
  vi.resetModules();
});

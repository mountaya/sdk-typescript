// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { CameraMode } from "@mountaya/elements/camera";
import type { StudioToolContext, StudioViewer, ToolBus } from "@mountaya/studio";

import { viewerWith, WithViewer } from "../../testing/viewer.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Radio.Card reads matchMedia; happy-dom omits it.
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

// A spy bus captures the tools the cards dispatch; the cards read it through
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
const { ModeCards } = await import("./ModeCards.js");

/** orgViewer holds the organization membership the Custom card and the AI Director gate on. */
const orgViewer = (): StudioViewer => viewerWith({ entitlements: ["video-organization-modes"] });

const renderCards = (
  mode: CameraMode = "smart",
  viewer: StudioViewer = viewerWith(),
  disabled?: boolean,
) =>
  render(
    <WithViewer viewer={viewer}>
      <MantineProvider>
        <ModeCards disabled={disabled} mode={mode} />
      </MantineProvider>
    </WithViewer>,
  );

beforeEach(() => {
  dispatch.mockClear();
});

test("renders every preset mode card for a viewer without the organization modes", () => {
  renderCards();

  // The preset modes always render as cards, in the schema's enum order; the AI Director card
  // needs `video-organization-modes`, which this viewer is not granted.
  expect(screen.getByText("Smart")).toBeTruthy();
  expect(screen.getByText("Cinematic")).toBeTruthy();
  expect(screen.getByText("Drone")).toBeTruthy();
  expect(screen.getByText("Helicopter")).toBeTruthy();
  expect(screen.getByText("Chase")).toBeTruthy();
  expect(screen.getByText("Overview")).toBeTruthy();
  expect(screen.queryByText("AI Director")).toBeNull();
  expect(screen.getAllByRole("radio")).toHaveLength(6);
});

test("the AI Director card appears for an organization user", () => {
  renderCards("smart", orgViewer());

  // The entitlement is the whole gate. A hard-coded `false` beside it hides the card from
  // every viewer including this one, which makes the mode unreachable rather than gated: the
  // entitled viewer sees the same presets as everyone else, and the only way to tell that from
  // "the entitlement is not working" is to read the constant.
  expect(screen.getByText("AI Director")).toBeTruthy();
  expect(screen.getAllByRole("radio")).toHaveLength(7);
});

test("picking a card dispatches studio.video.mode.set", () => {
  renderCards();

  // Each card is a Radio.Card; clicking its title selects the mode through the group,
  // which dispatches the mode change through the bus, the one mutation surface.
  fireEvent.click(screen.getByText("Cinematic"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.mode.set", { mode: "cinematic" });

  // A new preset dispatches identically: the cards are one table, one code path.
  fireEvent.click(screen.getByText("Helicopter"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.mode.set", { mode: "helicopter" });
});

test("the cards are disabled while the director drives the camera", () => {
  renderCards("smart", viewerWith(), true);

  // The disabled flag flows to every card's radio control, so a user cannot switch
  // styles mid-flight while the director drives.
  const radios = screen.getAllByRole("radio");
  expect(radios.length).toBeGreaterThan(0);
  for (const radio of radios) {
    expect((radio as HTMLButtonElement).disabled).toBe(true);
  }
});

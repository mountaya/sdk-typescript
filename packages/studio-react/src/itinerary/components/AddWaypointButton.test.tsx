// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { fakeStudioToolContext } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { viewerWith } from "../../testing/viewer.js";

afterEach(cleanup);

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

const dispatch = vi.fn(async (): Promise<ToolResult> => ({ ok: true, summary: "" }));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
const { AddWaypointButton } = await import("./AddWaypointButton.js");

/**
 * renderWith mounts the button over `uiStore`, for a viewer who holds `map-pois` unless a case
 * names another: the pick from a point of interest is that viewer's alone.
 */
const renderWith = (uiStore: UiStoreApi, viewer = viewerWith({ entitlements: ["map-pois"] })) => {
  return render(
    <StudioProvider
      data={{
        bus: bus,
        context: fakeStudioToolContext({ ui: uiStore, viewer }),
        store: uiStore,
      }}
    >
      <MantineProvider>
        <MountayaElementsProvider>
          <AddWaypointButton />
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );
};

beforeEach(() => {
  dispatch.mockClear();
});

test("the add-waypoint button is the ghost dashed variant with a chevron cue", () => {
  renderWith(createUiStore());

  // The control reads as a placeholder to fill: the neutral default variant with the dashed
  // border the published add control paints. Asserted by NAME rather than by a hashed module
  // class, because the rule lives in `@mountaya/studio-react`'s stylesheet: the two add
  // buttons are deliberately one treatment, and this is what notices if the class is renamed
  // out from under this one. It opens a menu, so a chevron sits in its right section.
  const button = screen.getByRole("button", { name: /^Add waypoint/ });
  expect(button.getAttribute("data-variant")).toBe("default");
  expect(button.className).toContain("mtya-dashed-add");
  // The cue rides the Button's right section, so the label keeps the left edge.
  expect(button.querySelector('[data-position="right"] svg')).toBeTruthy();
});

test("with no session in flight, the Menu's draw-point item dispatches studio.itinerary.waypoint.editBegin with mode point", async () => {
  renderWith(createUiStore());

  fireEvent.click(screen.getByRole("button", { name: /^Add waypoint/ }));
  fireEvent.click(await screen.findByText("Draw a point"));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({
      initialLngLat: null,
      intent: "create",
      mode: "point",
    }),
  );
});

test("with no session in flight, the Menu's pick-POI item dispatches studio.itinerary.waypoint.editBegin with mode poi-pick", async () => {
  renderWith(createUiStore());

  fireEvent.click(screen.getByRole("button", { name: /^Add waypoint/ }));
  fireEvent.click(await screen.findByText("Pick from a POI"));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({
      initialLngLat: null,
      intent: "create",
      mode: "poi-pick",
    }),
  );
});

test("a viewer who does not hold map-pois is offered the drawn point alone", async () => {
  // The overlays are not what a pick needs: a viewer who holds them alone draws no point of
  // interest to pick from.
  renderWith(createUiStore(), viewerWith({ entitlements: ["map-overlays"] }));

  fireEvent.click(screen.getByRole("button", { name: /^Add waypoint/ }));

  expect(await screen.findByText("Draw a point")).toBeTruthy();
  expect(screen.queryByText("Pick from a POI")).toBeNull();
});

test("while a session is in flight, the entry affordance hides and renders no footer", () => {
  const ui = createUiStore();
  ui.getState().beginWaypointEdit({
    initialColor: "#ff0000",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  renderWith(ui);

  // The entry "Add waypoint" button is gone while a session is armed. The session's
  // Save/Cancel is the panel footer mounted once by the host's sidenav (covered by
  // its own and EditActions' tests), not a sibling rendered here, so neither the
  // add button nor a Save/Cancel renders in this control.
  expect(screen.queryByRole("button", { name: /^Add waypoint/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save waypoint" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

test("the add-waypoint button is disabled while a segment edit is open", () => {
  const ui = createUiStore();
  // A segment edit locks the waypoint add affordance, mirroring the segment
  // side: one edit at a time across families.
  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  renderWith(ui);

  expect(screen.getByRole("button", { name: /^Add waypoint/ }).hasAttribute("disabled")).toBe(true);
});

test("a begin refused with edit-in-progress surfaces the localized banner", async () => {
  // The handler gate is authoritative; the entry flow reflects its rejection
  // back to the user as a transient alert.
  dispatch.mockResolvedValueOnce({
    code: "edit-in-progress",
    error: "edit-in-progress: directions",
    ok: false,
  });

  renderWith(createUiStore());

  fireEvent.click(screen.getByRole("button", { name: /^Add waypoint/ }));
  fireEvent.click(await screen.findByText("Draw a point"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
      level: "info",
      message: "Finish or cancel your current edit first.",
    }),
  );
});

test.each([
  [
    "a staged draft's commit",
    (ui: UiStoreApi) => ui.getState().reserveEditor({ kind: "create", session: "import" }),
  ],
  [
    "a split pick",
    (ui: UiStoreApi) =>
      ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" }),
  ],
])(
  "the add-waypoint button is held, with the one-edit reason, while %s holds the editor",
  async (_what, take) => {
    const ui = createUiStore();
    take(ui);

    renderWith(ui);

    const button = screen.getByRole("button", { name: /^Add waypoint/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    expect(await screen.findByText("Finish or cancel your current edit first.")).toBeTruthy();
  },
);

test("a begin mints its waypoint id from the ids seam the tool context names", async () => {
  const ui = createUiStore();
  render(
    <StudioProvider
      data={{
        bus,
        context: fakeStudioToolContext({ ids: { next: () => "wp-pinned" }, ui }),
        store: ui,
      }}
    >
      <MantineProvider>
        <MountayaElementsProvider>
          <AddWaypointButton />
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: /^Add waypoint/ }));
  fireEvent.click(await screen.findByText("Draw a point"));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({ waypointId: "wp-pinned" }),
  );
});

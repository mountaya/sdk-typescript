// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ProfileSheetSnap } from "@mountaya/studio";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { ItineraryProfileSheet } from "./ItineraryProfileSheet.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(() => {
  cleanup();
  dispatch.mockClear();
  snap.current = "half";
  compact.current = true;
  driving.current = false;
});

// The sheet dispatches through the studio's own hook and reads the snap from the UI store.
// A recording bus captures every settle, so the tests assert the tool bus is the only
// surface the sheet writes through.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const _ctx = vi.hoisted(() => ({}));
const snap = vi.hoisted(() => ({ current: "half" as ProfileSheetSnap }));
const compact = vi.hoisted(() => ({ current: true }));
const driving = vi.hoisted(() => ({ current: false }));

// Stubbed at the module the SHEET imports, not at the package barrel. The sheet reaches its
// own directory by a relative path, so an override hung on the barrel is bypassed: it
// intercepts nothing, the real media query runs, and happy-dom answers false for every case.
// The viewport predicate is published beside the surfaces that change BEHAVIOUR on it.
vi.mock("../../primitives/hooks/useCompactLayout.js", () => ({
  useCompactLayout: () => compact.current,
}));

// Each seam is stubbed at the MODULE that owns it rather than on an entry barrel:
// `useAgentDriving` reads `useUiStore` through a relative import, so the stand-in below
// reaches that reader too. Stubbing both is still the clearer statement: this suite pins
// what the sheet renders from, not how the two compose.
vi.mock("../../headless/hooks/useAgentDriving.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useAgentDriving.js")>()),
  useAgentDriving: () => driving.current,
}));

// The studio's own dispatch, which is what every surface here reaches for: the published
// hook over the provider's bus, so the spy records `(name, input)` (the verb and its
// payload) rather than a context nothing asserts on.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (
    selector: (state: { agentDriving: boolean; profileSheetSnap: ProfileSheetSnap }) => unknown,
  ) => selector({ agentDriving: driving.current, profileSheetSnap: snap.current }),
}));

const renderSheet = (expanded = true) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <ItineraryProfileSheet expanded={expanded}>
          <div data-testid="profile">profile</div>
        </ItineraryProfileSheet>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

const handle = () => screen.getByLabelText("Resize the elevation profile");

/** drag runs a full pointer sequence over the handle, travelling `dy` pixels. */
const drag = (dy: number): void => {
  const target = handle();
  fireEvent.pointerDown(target, { clientY: 300, pointerId: 1 });
  fireEvent.pointerMove(target, { clientY: 300 + dy, pointerId: 1 });
  fireEvent.pointerUp(target, { clientY: 300 + dy, pointerId: 1 });
};

test("the handle is disabled while an agent run drives the workspace", () => {
  driving.current = true;
  renderSheet();

  // The snap is stored state the run reads, so the handle goes inert for the run's
  // duration; the profile below it stays visible.
  expect((handle() as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId("profile")).toBeTruthy();
});

test("a compact viewport renders the drag handle above the profile", () => {
  renderSheet();

  expect(handle()).toBeTruthy();
  expect(screen.getByTestId("profile")).toBeTruthy();
});

test("dragging up opens the sheet one snap", () => {
  renderSheet();

  // Up is the direction the sheet grows, so an upward drag reveals more.
  drag(-60);

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.profile.sheet.set", {
    snap: "full",
  });
});

test("dragging down closes the sheet one snap", () => {
  snap.current = "full";
  renderSheet();

  drag(60);

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.profile.sheet.set", {
    snap: "half",
  });
});

test("a drag past the end of the range clamps rather than wrapping", () => {
  snap.current = "full";
  renderSheet();

  // A wrap mid-gesture would read as the sheet slamming shut under the finger.
  drag(-60);
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.profile.sheet.set", {
    snap: "full",
  });
});

test("a gesture under the threshold reads as a tap and cycles forward", () => {
  snap.current = "full";
  renderSheet();

  // Jitter must not be punished: a few pixels is still a tap, and a tap wraps so a
  // repeated one walks the whole range.
  drag(-4);
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.profile.sheet.set", {
    snap: "peek",
  });
});

test("a keyboard activation cycles too, so the range is reachable without a pointer", () => {
  renderSheet();

  // detail 0 is how a browser reports an Enter/Space activation on a button.
  fireEvent.click(handle(), { detail: 0 });

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.profile.sheet.set", {
    snap: "full",
  });
});

test("a tap dispatches once, not twice", () => {
  renderSheet();

  // A real tap fires pointerup AND click; acting on both would skip a snap.
  const target = handle();
  fireEvent.pointerDown(target, { clientY: 300, pointerId: 1 });
  fireEvent.pointerUp(target, { clientY: 300, pointerId: 1 });
  fireEvent.click(target, { detail: 1 });

  expect(dispatch).toHaveBeenCalledTimes(1);
});

test("a desktop layout renders the collapse dock with no handle", () => {
  compact.current = false;
  renderSheet(true);

  // The desktop profile is the height-aware dock; the sheet's gesture surface belongs to
  // touch only.
  expect(screen.queryByLabelText("Resize the elevation profile")).toBeNull();
  expect(screen.getByTestId("profile")).toBeTruthy();
});

test("a cancelled press changes no snap", () => {
  renderSheet();

  // A system gesture or a dialog that takes the pointer cancels the press; the reader did not
  // tap, so the sheet stays where it is.
  const target = handle();
  fireEvent.pointerDown(target, { clientY: 300, pointerId: 1 });
  fireEvent.pointerCancel(target, { clientY: 300, pointerId: 1 });

  expect(dispatch).not.toHaveBeenCalled();
});

test("a cancelled drag changes no snap and lets the sheet go", () => {
  renderSheet();

  const target = handle();
  fireEvent.pointerDown(target, { clientY: 300, pointerId: 1 });
  fireEvent.pointerMove(target, { clientY: 240, pointerId: 1 });
  fireEvent.pointerCancel(target, { clientY: 240, pointerId: 1 });

  expect(dispatch).not.toHaveBeenCalled();
  expect(target.parentElement?.hasAttribute("data-dragging")).toBe(false);
});

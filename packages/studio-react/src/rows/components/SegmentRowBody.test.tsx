// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

// The peer-locked posture resolves its holder's name from the org member list; happy-dom
// runs no real query, so the member read is stubbed with a seeded roster plus the env the
// peer-name resolver reads its base URL from.
// happy-dom runs no floating-ui, so a real Tooltip never mounts its label; this stub
// renders it inline beside its target so the lock explanation is queryable without a
// hover. The rest of @mantine/core stays real.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => (
      <>
        {children}
        <span>{label}</span>
      </>
    ),
  };
});

const { SegmentRowBody } = await import("./SegmentRowBody.js");
type SegmentRowPosture = Parameters<typeof SegmentRowBody>[0]["posture"];

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

const onEditGeometry = vi.fn();
const onStartRename = vi.fn();
const onRenameBlur = vi.fn();
const onRenameChange = vi.fn();
const onRenameKeyDown = vi.fn();

beforeEach(() => {
  onEditGeometry.mockClear();
  onStartRename.mockClear();
  onRenameBlur.mockClear();
  onRenameChange.mockClear();
  onRenameKeyDown.mockClear();
});

const renderBody = (
  posture: SegmentRowPosture,
  overrides: { name?: string; reasonMessage?: string | null; renameValue?: string } = {},
) =>
  render(
    <MantineProvider env="test">
      <SegmentRowBody
        ascent="600 m"
        distance="9 km"
        name={overrides.name ?? "Day 1"}
        onEditGeometry={onEditGeometry}
        onStartRename={onStartRename}
        posture={posture}
        reasonMessage={overrides.reasonMessage ?? null}
        rename={{
          ariaLabel: "Segment name",
          errorMessage: "Name must be between 2 and 30 characters.",
          onBlur: onRenameBlur,
          onChange: onRenameChange,
          onKeyDown: onRenameKeyDown,
          value: overrides.renameValue ?? "Day 1",
        }}
      />
    </MantineProvider>,
  );

/** body is the row's name control, present in every posture but the read-only one. */
const body = () => screen.queryByRole("button");

/**
 * The two lock sentences the body is HANDED.
 *
 * Who holds a lock is a member list the caller reads; these are what that read produces,
 * spelled here so the assertions are about what the row DOES with a reason rather than about
 * a locale bank's wording or a fetch that resolved.
 */
const HOLDER_SENTENCE = "Ben Carter is editing this. Try again when they're done.";
const NAMELESS_SENTENCE = "A collaborator is editing this. Try again when they're done.";

test("the interactive posture makes the name the click target that begins a geometry edit", () => {
  renderBody({ kind: "interactive" });

  const control = body() as HTMLElement;
  expect(control.getAttribute("aria-disabled")).toBeNull();

  fireEvent.click(control);
  expect(onEditGeometry).toHaveBeenCalledTimes(1);
});

test("double-clicking the interactive name enters rename", () => {
  renderBody({ kind: "interactive" });

  // The two gestures live on the same element: one click reshapes, two rename. The
  // row owns the deferral that lets the second cancel the first; the body only wires
  // both.
  fireEvent.doubleClick(body() as HTMLElement);
  expect(onStartRename).toHaveBeenCalledTimes(1);
});

test("the renaming posture swaps the name for the inline field, keeping the metadata beneath", () => {
  renderBody({ kind: "renaming" }, { renameValue: "Day 2" });

  const field = screen.getByRole("textbox", { name: "Segment name" }) as HTMLInputElement;
  expect(field.value).toBe("Day 2");

  // The metadata line stays visible under the open field, so the row does not lose a
  // line of height (and the reader does not lose the figures) mid-rename.
  expect(screen.getByText("9 km")).toBeTruthy();
  expect(screen.getByText("600 m")).toBeTruthy();

  // With the field open the name is not a click target at all.
  expect(body()).toBeNull();
});

test("the open field reports typing, Enter, and blur to the row rather than acting itself", () => {
  renderBody({ kind: "renaming" });

  const field = screen.getByRole("textbox", { name: "Segment name" });

  fireEvent.change(field, { target: { value: "Ridge" } });
  expect(onRenameChange).toHaveBeenCalledWith("Ridge");

  fireEvent.keyDown(field, { key: "Enter" });
  expect(onRenameKeyDown).toHaveBeenCalledTimes(1);

  fireEvent.blur(field);
  expect(onRenameBlur).toHaveBeenCalledTimes(1);
});

test("a name too short to save shows the error in place of the metadata", () => {
  renderBody({ kind: "renaming" }, { renameValue: "D" });

  // The shared field validates against the same rule the editor does, so the row
  // refuses a name the tool would reject before the commit is attempted.
  expect(screen.getByText("Name must be between 2 and 30 characters.")).toBeTruthy();
  expect(screen.queryByText("9 km")).toBeNull();
});

test("a peer's lock leaves the body focusable but inert, and names who holds it", () => {
  renderBody({ kind: "peerLocked", reason: HOLDER_SENTENCE });

  // Inert postures stay in the accessibility tree rather than vanishing from it: the
  // row is still reachable, and aria-disabled is what says it cannot be used.
  const control = body() as HTMLElement;
  expect(control.getAttribute("aria-disabled")).toBe("true");
  expect(control.tagName).toBe("BUTTON");

  // The name is still rendered, so a locked row reads as itself rather than as a gap.
  expect(screen.getByText("Day 1")).toBeTruthy();
  expect(screen.getByText(HOLDER_SENTENCE)).toBeTruthy();
});

test("a peer-locked body neither reshapes nor renames", () => {
  renderBody({ kind: "peerLocked", reason: HOLDER_SENTENCE });

  const control = body() as HTMLElement;
  fireEvent.click(control);
  fireEvent.doubleClick(control);

  // The segment belongs to the holder for as long as they have it, so neither gesture
  // is wired: the UI never offers an action the bus would refuse.
  expect(onEditGeometry).not.toHaveBeenCalled();
  expect(onStartRename).not.toHaveBeenCalled();
});

test("a nameless lock sentence still explains the lock", () => {
  // The caller's member read can be pending, or the holder can have left the organization,
  // so the sentence it resolves may name no one. The row renders whatever it is handed,
  // which is the point of taking a sentence: the row still says WHY it is inert rather than
  // falling silent, and deciding what to say when nobody is known is the caller's call.
  renderBody({ kind: "peerLocked", reason: NAMELESS_SENTENCE });

  expect(screen.getByText(NAMELESS_SENTENCE)).toBeTruthy();
});

test("the co-pilot driving takes the same inert body, with no holder to name", () => {
  renderBody({ kind: "agentDriving", reason: "The co-pilot is working on this itinerary." });

  const control = body() as HTMLElement;
  expect(control.getAttribute("aria-disabled")).toBe("true");

  fireEvent.click(control);
  fireEvent.doubleClick(control);
  expect(onEditGeometry).not.toHaveBeenCalled();
  expect(onStartRename).not.toHaveBeenCalled();

  // No person is holding the segment, so nothing is named, but the body is NOT
  // silent: the resolved reason rides the posture and lands in the same tooltip the
  // peer path uses, so an inert row always says why.
  expect(screen.queryByText(/is editing this/)).toBeNull();
  expect(screen.getByText("The co-pilot is working on this itinerary.")).toBeTruthy();
});

test("an unsaved row is inert and names its own reason", () => {
  // The segment is still being drawn, so the server has no id for it: neither the
  // begin-edit nor the rename may fire, and the row explains that rather than looking
  // dimmed for no stated reason.
  renderBody({ kind: "unsaved", reason: "This segment isn't saved yet." });

  const control = body() as HTMLElement;
  expect(control.getAttribute("aria-disabled")).toBe("true");

  fireEvent.click(control);
  fireEvent.doubleClick(control);
  expect(onEditGeometry).not.toHaveBeenCalled();
  expect(onStartRename).not.toHaveBeenCalled();

  expect(screen.getByText("This segment isn't saved yet.")).toBeTruthy();
});

test("the read-only posture is plain content, not a control at all", () => {
  renderBody({ kind: "readonly" });

  // A surface granting no editor capability offers nothing to disable: the name is
  // display, so there is no button to reach and no aria-disabled to explain.
  expect(body()).toBeNull();
  expect(screen.getByText("Day 1")).toBeTruthy();
  expect(screen.getByText("9 km")).toBeTruthy();
});

test("the import-draft reason reads beneath the metadata, in every posture that has one", () => {
  renderBody({ kind: "interactive" }, { reasonMessage: "This activity can't be routed." });

  // The reason belongs to the name column rather than to the snap/exact control off to
  // the right, so the nudge reads with the segment it is about.
  expect(screen.getByText("This activity can't be routed.")).toBeTruthy();
});

test("no reason renders nothing at all rather than an empty line", () => {
  renderBody({ kind: "interactive" });

  // A persisted segment never carries a reason, which is most rows: an empty helper
  // would cost every one of them a line of height, so the column holds the name
  // control alone.
  const column = (body() as HTMLElement).parentElement as HTMLElement;
  expect(column.children).toHaveLength(1);

  cleanup();
  renderBody({ kind: "interactive" }, { reasonMessage: "This activity can't be routed." });

  const withReason = (body() as HTMLElement).parentElement as HTMLElement;
  expect(withReason.children).toHaveLength(2);
});

// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { SegmentChainMerge } from "@mountaya/studio";

// happy-dom runs no floating-ui, so a real Tooltip never mounts its label; a spy
// stands in, recording each label and rendering its target inline, so the pills' copy
// is asserted on the recorded props. The rest of @mantine/core stays real. Every seam
// rendered here keeps the single-engine insert, whose pill is a plain control: the
// engine picker's Menu.Target needs the real Tooltip's prop forwarding, so it is
// exercised in its own suite.
const tooltipSpy = vi.hoisted(() => vi.fn());

vi.mock("@mantine/core", async () => {
  const actual = await vi.importActual<typeof import("@mantine/core")>("@mantine/core");

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => {
      tooltipSpy({ label });

      return children;
    },
  };
});

const { SegmentSeam } = await import("./SegmentSeam.js");

/**
 * The two sentences the gutter is HANDED rather than composes.
 *
 * A segment ceiling and a lock are the application's words: the component knows only that a
 * control is inert. Spelling them here keeps the assertions about what the gutter DOES with a
 * reason (shows it, keeps the chip focusable) rather than about a locale bank's wording.
 */
const LOCK_SENTENCE = "This row is being edited.";
type SegmentSeamGroup = Parameters<typeof SegmentSeam>[0]["group"] & object;

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

const renderSeam = (props: {
  afterSegmentId: string | null;
  controlsEnabled?: boolean;
  group?: SegmentSeamGroup | null;
  groupChipDisabledHint?: string | null;
  merge: SegmentChainMerge | null;
  onEditGroup?: (groupId: string) => void;
  onInsert?: (afterSegmentId: string | null, mode: "directions" | "linestring") => void;
  onMerge?: (segmentId: string) => void;
  onMergePreview?: (segmentIds: readonly string[] | null) => void;
}) =>
  render(
    <MantineProvider env="test">
      <SegmentSeam
        afterSegmentId={props.afterSegmentId}
        controlsEnabled={props.controlsEnabled ?? true}
        group={props.group ?? null}
        groupChipDisabledHint={props.groupChipDisabledHint ?? null}
        insertEngineChoice={false}
        insertMode="directions"
        merge={props.merge}
        onEditGroup={props.onEditGroup ?? (() => {})}
        onInsert={props.onInsert ?? (() => {})}
        onMerge={props.onMerge ?? (() => {})}
        onMergePreview={props.onMergePreview ?? (() => {})}
      />
    </MantineProvider>,
  );

/** groupChip is a seam-introduced group in its live (clickable) posture. */
const groupChip: SegmentSeamGroup = {
  chipId: "segment-group-grp-1",
  color: "#e8590c",
  id: "grp-1",
  name: "Day 1",
};

/** fusable is the merge a gutter between two compatible, unheld rows offers. */
const fusable: SegmentChainMerge = {
  disabledReason: null,
  intoSegmentId: "seg-b",
  segmentId: "seg-a",
};

/**
 * mergeSurface is the element the merge verb hangs on: the Box carrying `data-merge`,
 * which is both the stylesheet's hook for lighting the two operand rows and the hover
 * surface the preview fires from (the pill inside it is swallowed by Tooltip prop
 * forwarding when live, and by `disabled` when inert).
 *
 * mergePill / insertPill reach the two controls by WHAT they are rather than by where
 * they sit, so only the one test that asserts the gutter's order encodes it.
 */
const mergeSurface = (container: HTMLElement) =>
  container.querySelector("[data-merge]") as HTMLElement;

const mergePill = (container: HTMLElement) => container.querySelector("[data-merge] button");

const insertPill = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("button")).find(
    (button) => button.closest("[data-merge]") === null,
  );

test("the insert pill is always offered", () => {
  const { container } = renderSeam({ afterSegmentId: null, merge: null });

  expect(container.querySelectorAll("button")).toHaveLength(1);
  expect(tooltipSpy).toHaveBeenCalledWith({ label: "Insert a segment here" });
});

test("the merge pill appears on every gutter with a row above it", () => {
  const { container } = renderSeam({ afterSegmentId: "seg-a", merge: fusable });

  expect(container.querySelectorAll("button")).toHaveLength(2);
  expect(tooltipSpy).toHaveBeenCalledWith({ label: "Merge these two segments" });
});

test("the leading gutter offers no merge, having no row above it to fold down", () => {
  const { container } = renderSeam({ afterSegmentId: null, merge: null });

  expect(container.querySelectorAll("button")).toHaveLength(1);
});

test("each pill reports the id it acts on", () => {
  const onInsert = vi.fn();
  const onMerge = vi.fn();
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    merge: fusable,
    onInsert,
    onMerge,
  });

  fireEvent.click(insertPill(container) as HTMLElement);
  fireEvent.click(mergePill(container) as HTMLElement);

  // The handlers take the id rather than closing over it, so the list hands down one
  // stable callback per verb and this component's memo keeps short-circuiting. A
  // single-engine activity inserts straight into its one engine.
  expect(onInsert).toHaveBeenCalledWith("seg-a", "directions");
  expect(onMerge).toHaveBeenCalledWith("seg-a");
});

test("a merge across two engines is shown disabled, naming the engine as the reason", () => {
  const onMerge = vi.fn();
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    merge: { disabledReason: "engine", intoSegmentId: "seg-b", segmentId: "seg-a" },
    onMerge,
  });

  // The affordance stays where the user reaches for it and explains itself, rather
  // than being absent and reading as a missing feature.
  const merge = mergePill(container);
  expect(merge?.hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: "Only neighboring segments using the same engine can be merged.",
  });

  fireEvent.click(merge as HTMLElement);
  expect(onMerge).not.toHaveBeenCalled();
});

test("a merge across a group boundary is shown disabled, naming the group as the reason", () => {
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    merge: { disabledReason: "group", intoSegmentId: "seg-b", segmentId: "seg-a" },
  });

  // The server refuses this pair, so offering it live would trade a legible rule for
  // a raw error after the confirm.
  expect(mergePill(container)?.hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label:
      "Only neighboring segments in the same group can be merged. Remove one from its group first.",
  });
});

test("a merge with a neighbour a peer holds is shown disabled, naming the lock as the reason", () => {
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    merge: { disabledReason: "locked", intoSegmentId: "seg-b", segmentId: "seg-a" },
  });

  expect(mergePill(container)?.hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: "Someone else is editing one of these two segments.",
  });
});

test("the gutter is hidden from assistive technology and skipped by the tab order", () => {
  const { container } = renderSeam({ afterSegmentId: "seg-a", merge: fusable });

  // A pointer accelerator, not a second navigation path: every verb it offers is
  // already in the row's kebab, and each row already contributes three tab stops.
  const controls = container.querySelector(".mtya-segment-seam-controls");
  expect(controls?.closest("[aria-hidden]")).not.toBeNull();
  for (const button of controls?.querySelectorAll("button") ?? []) {
    expect(button.getAttribute("tabindex")).toBe("-1");
  }
});

test("a seam that starts a group carries its chip, visible and in the tab order", () => {
  const onEditGroup = vi.fn();
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    group: groupChip,
    merge: null,
    onEditGroup,
  });

  // The chip is the group's header, not an accelerator: unlike the pill it stays
  // reachable, and it is the single tab stop the whole run shares.
  const chip = container.querySelector("#segment-group-grp-1");
  expect(chip?.textContent).toBe("Day 1");
  expect(chip?.closest("[aria-hidden]")).toBeNull();

  fireEvent.click(chip as HTMLElement);
  expect(onEditGroup).toHaveBeenCalledWith("grp-1");
});

test("the group chip carries the edit glyph and the line that says what it opens", () => {
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    group: groupChip,
    merge: null,
  });

  // The glyph is always in the DOM at zero opacity and the stylesheet reveals it on
  // hover AND on focus, so the chip reads as a label until it is reached for, by
  // pointer or by keyboard.
  const chip = container.querySelector("#segment-group-grp-1");
  expect(chip?.querySelector(".mtya-group-chip-glyph")).not.toBeNull();
  expect(tooltipSpy).toHaveBeenCalledWith({ label: "Edit this group" });
});

test("a seam that starts no group renders no chip", () => {
  const { container } = renderSeam({ afterSegmentId: "seg-a", merge: null });

  expect(container.querySelector("[data-group-start]")).toBeNull();
});

test("the insert pill is live below the segment ceiling", () => {
  const onInsert = vi.fn();
  const { container } = renderSeam({ afterSegmentId: "seg-a", merge: null, onInsert });

  const insert = insertPill(container);
  expect(insert?.hasAttribute("disabled")).toBe(false);

  fireEvent.click(insert as HTMLElement);
  expect(onInsert).toHaveBeenCalledWith("seg-a", "directions");
});

test("the gutter leads with merge and follows with insert", () => {
  const { container } = renderSeam({ afterSegmentId: "seg-a", merge: fusable });

  // Merge acts on the two rows already either side of this gutter, so it reads first,
  // closest to the chain it rewrites; the additive verb takes the outer edge every
  // other "add" affordance in the panel sits on.
  const controls = container.querySelector(".mtya-segment-seam-controls");
  const [first, second] = Array.from(controls?.querySelectorAll("button") ?? []);
  expect(first?.closest("[data-merge]")).not.toBeNull();
  expect(second?.closest("[data-merge]")).toBeNull();
});

test("reaching for merge previews the two segments it would fuse", () => {
  const onMergePreview = vi.fn();
  const { container } = renderSeam({ afterSegmentId: "seg-a", merge: fusable, onMergePreview });

  // The verb names its operands before the click. The rows light up from the section's
  // stylesheet off data-merge; the map half travels through this callback, since no
  // stylesheet can light a line in a tile.
  fireEvent.mouseEnter(mergeSurface(container));
  expect(onMergePreview).toHaveBeenCalledWith(["seg-a", "seg-b"]);

  fireEvent.mouseLeave(mergeSurface(container));
  expect(onMergePreview).toHaveBeenLastCalledWith(null);
});

test("a merge that cannot be made still previews its two operands", () => {
  const onMergePreview = vi.fn();
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    merge: { disabledReason: "engine", intoSegmentId: "seg-b", segmentId: "seg-a" },
    onMergePreview,
  });

  // A disabled pill swallows pointer events, so the hover rides the Box around it,
  // and it must, because knowing WHICH two rows a rule is refusing is most of the
  // explanation the tooltip is giving.
  fireEvent.mouseEnter(mergeSurface(container));
  expect(onMergePreview).toHaveBeenCalledWith(["seg-a", "seg-b"]);
});

test("the accelerator pill stands down while the workspace is driven, and the chip does not", () => {
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    controlsEnabled: false,
    group: groupChip,
    merge: fusable,
  });

  expect(container.querySelector(".mtya-segment-seam-controls")).toBeNull();
  expect(container.querySelector("#segment-group-grp-1")).not.toBeNull();
});

test("the chip held inert by a run stays focusable and names the reason", () => {
  const onEditGroup = vi.fn();
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    group: groupChip,
    groupChipDisabledHint: LOCK_SENTENCE,
    merge: fusable,
    onEditGroup,
  });

  // aria-disabled, NOT `disabled`. A native disabled button drops out of the tab order
  // and swallows pointer events, which would take away both of the things this chip is
  // for while the co-pilot drives: its place in the tab order (it is the one control
  // the whole run shares) and the tooltip that says why it is inert.
  const chip = container.querySelector("#segment-group-grp-1") as HTMLElement;
  expect(chip.getAttribute("aria-disabled")).toBe("true");
  expect(chip.hasAttribute("disabled")).toBe(false);
  expect(chip.getAttribute("tabindex")).toBeNull();

  // The one tooltip the chip has always had answers whichever question applies.
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: LOCK_SENTENCE,
  });

  // The click is guarded rather than dropped by the DOM, so no group form opens.
  fireEvent.click(chip);
  expect(onEditGroup).not.toHaveBeenCalled();
});

test("the chip held inert by a run carries the reason in its own name", () => {
  // Its tooltip opens on hover; a reader who reaches the chip by keyboard hears the reason with
  // the group's name.
  const { container } = renderSeam({
    afterSegmentId: "seg-a",
    group: groupChip,
    groupChipDisabledHint: LOCK_SENTENCE,
    merge: fusable,
    onEditGroup: vi.fn(),
  });

  const chip = container.querySelector("#segment-group-grp-1") as HTMLElement;
  expect(chip.textContent).toContain(` (${LOCK_SENTENCE})`);
});

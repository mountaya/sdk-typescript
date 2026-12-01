// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItinerarySegment } from "@mountaya/elements/data";
import type { ItinerarySegmentGroup } from "@mountaya/studio";

import { SegmentGroupRangePicker } from "./SegmentGroupRangePicker.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/** segment builds a chain entry; the control reads only the id, name, and membership. */
const segment = (id: string, groupId: string | null = null): ItinerarySegment =>
  ({ group_id: groupId, id, name: id.toUpperCase() }) as ItinerarySegment;

/** group names an existing group so a foreign row can badge its owner. */
const group = (id: string, name: string): ItinerarySegmentGroup =>
  ({ id, name }) as ItinerarySegmentGroup;

const CHAIN = [segment("a"), segment("b"), segment("c"), segment("d")];

const renderPicker = (props: {
  chain?: ItinerarySegment[];
  groupId?: string | null;
  groups?: ItinerarySegmentGroup[];
  onChange?: (segmentIds: string[]) => void;
  value: string[];
}) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <SegmentGroupRangePicker
          chain={props.chain ?? CHAIN}
          color="#e8590c"
          groupId={props.groupId ?? null}
          groups={props.groups ?? []}
          onChange={props.onChange ?? (() => {})}
          value={props.value}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

/** control finds one of the four run affordances by its accessible name. */
const control = (name: string): HTMLButtonElement =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

test("the run's two ends are the only rows carrying affordances", () => {
  renderPicker({ value: ["b", "c"] });

  // An extend and a shrink control at each end of the run, and nothing on the rows between
  // them, because a run can only change at an end.
  expect(screen.getAllByRole("button")).toHaveLength(4);
});

test("extending is offered onto a free neighbour and refused at the chain's ends", () => {
  renderPicker({ value: ["a", "b"] });

  // The run starts at the head of the chain, so there is nothing above it to add.
  expect(control("Add the segment above").disabled).toBe(true);
  expect(control("Add the segment below").disabled).toBe(false);
});

test("extending is refused past the chain's tail", () => {
  renderPicker({ value: ["c", "d"] });

  expect(control("Add the segment below").disabled).toBe(true);
  expect(control("Add the segment above").disabled).toBe(false);
});

test("a row another group holds is a hard stop the run cannot grow onto", () => {
  renderPicker({
    chain: [segment("a"), segment("b"), segment("c", "grp-2"), segment("d", "grp-2")],
    groups: [group("grp-2", "Day 3")],
    value: ["a", "b"],
  });

  // A segment belongs to at most one group, so the neighbour below is unreachable,
  // and it says whose it is rather than simply refusing.
  expect(control("Add the segment below").disabled).toBe(true);
  // Both of that group's rows badge their owner, so the stop explains itself
  // wherever the eye lands rather than only at the boundary.
  expect(screen.getAllByText("Already in “Day 3”")).toHaveLength(2);
});

test("the group being edited is not treated as a foreign claim on its own members", () => {
  renderPicker({
    chain: [segment("a"), segment("b", "grp-1"), segment("c", "grp-1"), segment("d")],
    groupId: "grp-1",
    groups: [group("grp-1", "Day 2")],
    value: ["b", "c"],
  });

  expect(screen.queryByText("Already in “Day 2”")).toBeNull();
  expect(control("Add the segment above").disabled).toBe(false);
});

test("shrinking stops at two members, because a group of one carries no meaning", () => {
  renderPicker({ value: ["b", "c"] });

  expect(control("Remove the first segment").disabled).toBe(true);
  expect(control("Remove the last segment").disabled).toBe(true);
});

test("shrinking is offered at both ends of a longer run", () => {
  renderPicker({ value: ["a", "b", "c"] });

  expect(control("Remove the first segment").disabled).toBe(false);
  expect(control("Remove the last segment").disabled).toBe(false);
});

test("every reachable state is an unbroken run, so a hole is not expressible", () => {
  const onChange = vi.fn();
  renderPicker({ onChange, value: ["b", "c"] });

  fireEvent.click(control("Add the segment above"));
  expect(onChange).toHaveBeenLastCalledWith(["a", "b", "c"]);

  cleanup();
  renderPicker({ onChange, value: ["a", "b", "c"] });

  fireEvent.click(control("Remove the last segment"));
  expect(onChange).toHaveBeenLastCalledWith(["a", "b"]);

  // Contiguity is structural here rather than validated: the control emits chain
  // slices, so there is no reachable state with a gap in it, and therefore no error
  // state and no copy for one.
  for (const call of onChange.mock.calls) {
    const ids = call[0] as string[];
    const indices = ids.map((id) => CHAIN.findIndex((entry) => entry.id === id));
    expect(Math.max(...indices) - Math.min(...indices) + 1).toBe(ids.length);
  }
});

test("extending down adds exactly the next row, never a jump", () => {
  const onChange = vi.fn();
  renderPicker({ onChange, value: ["a", "b"] });

  fireEvent.click(control("Add the segment below"));

  expect(onChange).toHaveBeenCalledWith(["a", "b", "c"]);
});

test("the four affordances read as one control over the run, not four loose buttons", () => {
  renderPicker({ value: ["b", "c"] });

  // A screen reader meeting a chevron halfway down a list of segment names has no way
  // to know what it acts on, so the box groups them under the run's own name.
  const group = screen.getByRole("group", { name: "Segments in this group" });
  expect(group.querySelectorAll("button")).toHaveLength(4);
});

test("the run's extent is announced, so a press is not silent", () => {
  const { rerender } = renderPicker({ value: ["b", "c"] });

  // At rest the region already carries the extent, so the first press announces a
  // CHANGE rather than an arrival.
  expect(screen.getByText("2 segments in this group, from “B” to “C”.")).toBeTruthy();

  rerender(
    <MantineProvider>
      <MountayaElementsProvider>
        <SegmentGroupRangePicker
          chain={CHAIN}
          color="#e8590c"
          groupId={null}
          groups={[]}
          onChange={() => {}}
          value={["a", "b", "c"]}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  // The chevron's own label never changes, so without this the press reads as a no-op
  // to anyone who cannot see the rails move two rows away.
  const live = screen.getByText("3 segments in this group, from “A” to “C”.");
  expect(live.getAttribute("aria-live")).toBe("polite");
});

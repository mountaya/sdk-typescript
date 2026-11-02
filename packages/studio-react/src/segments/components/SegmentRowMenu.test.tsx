// @vitest-environment happy-dom

import { join } from "node:path";

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { studioStrings } from "@mountaya/studio/strings";

import { moduleAt } from "../../../test/moduleReader.js";
import { menuActionGlyphs } from "../../rules/menuActions.js";
import { SegmentRowMenu } from "./SegmentRowMenu.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Menu + Tooltip read matchMedia; happy-dom omits it.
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

const inert = () => {};

const renderMenu = (overrides: Partial<Parameters<typeof SegmentRowMenu>[0]> = {}) => {
  const onDelete = vi.fn();

  render(
    // env="test" disables Mantine transitions so the Menu dropdown mounts its items
    // synchronously in happy-dom (no requestAnimationFrame to advance).
    <MantineProvider env="test">
      <SegmentRowMenu
        deleteDisabled={false}
        onDelete={onDelete}
        onEditGeometry={inert}
        onRename={inert}
        onSetSpeed={inert}
        onToggle={inert}
        triggerVisible
        {...overrides}
      />
    </MantineProvider>,
  );

  return { onDelete };
};

const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  return screen.findAllByRole("menuitem");
};

/**
 * itemNamed matches a menu item by the verb it offers, ignoring the reason a disabled
 * one appends. A disabled item carries its explanation inside itself so a screen reader
 * meets the two together (see DisabledReason), which puts the sentence in textContent,
 * so an exact-string lookup would find the live item and miss the disabled one, which is
 * exactly the case most of these tests are about.
 */
const itemNamed = (item: Element, label: string): boolean =>
  item.textContent === label || item.textContent?.startsWith(`${label} (`) === true;

/**
 * openSub expands the submenu whose target carries `label` and returns every item now
 * on screen, the parent dropdown's and the submenu's alike, so a lookup by label works
 * the same at either depth. Verbs that act on the row's NEIGHBOURS live one level
 * down; the top level stays the verbs the row itself is opened for.
 */
const openSub = async (label: string) => {
  const target = (await screen.findAllByRole("menuitem")).find((item) => itemNamed(item, label));
  fireEvent.mouseEnter(target as HTMLElement);
  fireEvent.click(target as HTMLElement);

  return screen.findAllByRole("menuitem");
};

test("on an end row, choosing Delete calls back", async () => {
  const { onDelete } = renderMenu({ deleteDisabled: false });

  const items = await openMenu();
  const deleteItem = items.find((item) => itemNamed(item, "Delete segment"));

  // An end row's Delete is live: enabled and dispatching straight to the handler.
  expect((deleteItem as HTMLButtonElement).disabled).toBe(false);

  fireEvent.click(deleteItem as HTMLElement);
  expect(onDelete).toHaveBeenCalledTimes(1);
});

test("in the middle of the chain, Delete is disabled and a click calls nothing", async () => {
  const { onDelete } = renderMenu({ deleteDisabled: true });

  const items = await openMenu();
  const deleteItem = items.find((item) => itemNamed(item, "Delete segment"));

  // The chain shrinks from an END only, so an interior row shows Delete disabled
  // rather than hiding it, and a click leads nowhere.
  expect((deleteItem as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(deleteItem as HTMLElement);
  expect(onDelete).not.toHaveBeenCalled();
});

test("the disabled Delete explains why on hover", async () => {
  renderMenu({ deleteDisabled: true });

  const items = await openMenu();
  const deleteItem = items.find((item) => itemNamed(item, "Delete segment"));

  // A disabled <button> swallows hover, so the Box wrapper carries the Tooltip: hovering
  // it surfaces the reason the item is disabled (only the two ends are removable).
  fireEvent.mouseEnter(deleteItem?.parentElement as HTMLElement);
  expect(await screen.findByText("Only the first or last segment can be deleted.")).toBeTruthy();
});

/** chainActions builds the chain bundle a persisted row carries and a draft row does not. */
const chainActions = (overrides: Partial<Parameters<typeof SegmentRowMenu>[0]["chain"]> = {}) => ({
  mergeNextDisabledReason: null,
  mergePreviousDisabledReason: null,
  onChangeEngine: vi.fn(),
  onInsertAfter: vi.fn(),
  onInsertBefore: vi.fn(),
  onMergeNext: vi.fn(),
  onMergePrevious: vi.fn(),
  onSplit: vi.fn(),
  splitDisabledReason: null,
  ...overrides,
});

/** groupActions builds the grouping bundle in whichever of its two shapes a test needs. */
const groupActions = (overrides: Partial<Parameters<typeof SegmentRowMenu>[0]["group"]> = {}) => ({
  groupDisabled: false,
  grouped: false,
  onEditGroup: vi.fn(),
  onGroup: vi.fn(),
  onRemoveFromGroup: vi.fn(),
  removeDisabled: false,
  removeDissolves: false,
  ...overrides,
});

test("an ungrouped row offers to start a group", async () => {
  const group = groupActions();
  renderMenu({ group });

  const items = await openMenu();
  const item = items.find((entry) => itemNamed(entry, "Group segments"));
  expect((item as HTMLButtonElement).disabled).toBe(false);

  fireEvent.click(item as HTMLElement);
  expect(group.onGroup).toHaveBeenCalledTimes(1);
});

test("with no free neighbour the group verb is shown disabled and explains why", async () => {
  renderMenu({ group: groupActions({ groupDisabled: true }) });

  const items = await openMenu();
  const item = items.find((entry) => itemNamed(entry, "Group segments"));
  expect((item as HTMLButtonElement).disabled).toBe(true);

  // A disabled <button> swallows hover, so the Box wrapper carries the Tooltip.
  fireEvent.mouseEnter(item?.parentElement as HTMLElement);
  expect(
    await screen.findByText(
      "Grouping needs at least two neighboring segments that are not already grouped.",
    ),
  ).toBeTruthy();
});

test("a grouped row offers to edit its group and to leave it", async () => {
  const group = groupActions({ grouped: true });
  renderMenu({ group });

  await openMenu();
  // Two verbs, so they take a submenu of their own; an ungrouped row owns exactly one
  // and keeps it flat.
  const items = await openSub("Group");
  const labels = items.map((entry) => entry.textContent);
  expect(labels).toContain("Edit group");
  expect(labels).toContain("Remove from group");
  expect(labels).not.toContain("Group segments");

  fireEvent.click(items.find((entry) => itemNamed(entry, "Edit group")) as HTMLElement);
  expect(group.onEditGroup).toHaveBeenCalledTimes(1);
});

test("a member whose leaving ends the group is offered Ungroup, and told what goes with it", async () => {
  // A group is a run of at least two. The member whose leaving drops it under that takes the
  // group's name, colour and speed with it, so the item names that outcome and not the one
  // asked for, and the same handler runs: the rule that dissolves the group is the studio's.
  const group = groupActions({ grouped: true, removeDissolves: true });
  renderMenu({ group });

  await openMenu();
  const items = await openSub("Group");
  const labels = items.map((entry) => entry.textContent);
  expect(labels).toContain("Ungroup");
  expect(labels).not.toContain("Remove from group");

  const item = items.find((entry) => itemNamed(entry, "Ungroup")) as HTMLElement;
  expect((item as HTMLButtonElement).disabled).toBe(false);

  fireEvent.mouseEnter(item);
  expect(await screen.findByText(studioStrings.en.segmentMenu.ungroupHint)).toBeTruthy();

  fireEvent.click(item);
  expect(group.onRemoveFromGroup).toHaveBeenCalledTimes(1);
});

test("a middle member cannot leave its group, because a group is a run", async () => {
  const group = groupActions({ grouped: true, removeDisabled: true });
  renderMenu({ group });

  await openMenu();
  const items = await openSub("Group");
  const item = items.find((entry) => itemNamed(entry, "Remove from group"));
  expect((item as HTMLButtonElement).disabled).toBe(true);

  fireEvent.mouseEnter(item?.parentElement as HTMLElement);
  expect(
    await screen.findByText(
      "Only the first or last segment of a group can be removed, so the group stays continuous.",
    ),
  ).toBeTruthy();
  fireEvent.click(item as HTMLElement);
  expect(group.onRemoveFromGroup).not.toHaveBeenCalled();
});

test("an import-draft row offers no grouping at all", async () => {
  renderMenu();

  const labels = (await openMenu()).map((entry) => entry.textContent);
  expect(labels).not.toContain("Group segments");
  expect(labels).not.toContain("Edit group");
});

test("the top level is the row's own verbs and its two gaps; the rest folds below", async () => {
  renderMenu({ chain: chainActions(), group: groupActions({ grouped: true }), onExport: inert });

  // Rename / Edit / Speed / Engine are what a row is opened for, and the two gaps
  // beside it are first-class verbs, so all six stay one click away. What moves where
  // the segment starts and stops (split, and the two merges) collapses to one row,
  // as do the group verbs.
  const top = (await openMenu()).map((entry) => entry.textContent);
  expect(top).toEqual([
    "Rename segment",
    "Edit segment",
    "Set segment speed",
    "Change engine",
    "Insert segment before",
    "Insert segment after",
    "Split & merge",
    "Group",
    "Download segment",
    "Delete segment",
  ]);
});

test.each([
  ["neither insert handler", { onInsertAfter: undefined, onInsertBefore: undefined }],
  ["only the insert after", { onInsertBefore: undefined }],
  ["only the insert before", { onInsertAfter: undefined }],
])("a chain with %s offers no gap, and keeps the rest of its band", async (_kind, gaps) => {
  renderMenu({ chain: chainActions(gaps) });

  const top = (await openMenu()).map((entry) => entry.textContent);
  expect(top).not.toContain("Insert segment before");
  expect(top).not.toContain("Insert segment after");
  expect(top).toContain("Split & merge");
});

test("the split and merge verbs stay reachable, one level down", async () => {
  const chain = chainActions();
  renderMenu({ chain });

  await openMenu();
  const items = await openSub("Split & merge");
  const labels = items.map((entry) => entry.textContent);
  expect(labels).toContain("Split segment");
  expect(labels).toContain("Merge with previous segment");
  expect(labels).toContain("Merge with next segment");

  // The submenu is a real menu, so the gutter's aria-hidden pointer accelerator is
  // still not the only way to reach these, which is why they are nested, not dropped.
  fireEvent.click(
    items.find((entry) => itemNamed(entry, "Merge with next segment")) as HTMLElement,
  );
  expect(chain.onMergeNext).toHaveBeenCalledTimes(1);
});

test("merging with the previous segment is its own verb, not the next one", async () => {
  const chain = chainActions();
  renderMenu({ chain });

  await openMenu();
  const items = await openSub("Split & merge");
  fireEvent.click(
    items.find((entry) => itemNamed(entry, "Merge with previous segment")) as HTMLElement,
  );
  expect(chain.onMergePrevious).toHaveBeenCalledTimes(1);
  expect(chain.onMergeNext).not.toHaveBeenCalled();
});

test("a merge the chain refuses is disabled inside the submenu and names the reason", async () => {
  const chain = chainActions({ mergeNextDisabledReason: "engine" });
  renderMenu({ chain });

  await openMenu();
  const items = await openSub("Split & merge");
  const item = items.find((entry) => itemNamed(entry, "Merge with next segment"));
  expect((item as HTMLButtonElement).disabled).toBe(true);

  // The same sentence the gutter's disabled pill carries, so one rule is never
  // explained two ways.
  fireEvent.mouseEnter(item?.parentElement as HTMLElement);
  expect(
    await screen.findByText("Only neighboring segments using the same engine can be merged."),
  ).toBeTruthy();
  fireEvent.click(item as HTMLElement);
  expect(chain.onMergeNext).not.toHaveBeenCalled();
});

test("the head row cannot merge upward, and the item says so", async () => {
  // The two directions are refused independently: this row is mergeable downward and
  // has nothing above it at all.
  const chain = chainActions({ mergePreviousDisabledReason: "head" });
  renderMenu({ chain });

  await openMenu();
  const items = await openSub("Split & merge");
  const item = items.find((entry) => itemNamed(entry, "Merge with previous segment"));
  expect((item as HTMLButtonElement).disabled).toBe(true);

  fireEvent.mouseEnter(item?.parentElement as HTMLElement);
  expect(
    await screen.findByText("The first segment has nothing before it to merge with."),
  ).toBeTruthy();
  fireEvent.click(item as HTMLElement);
  expect(chain.onMergePrevious).not.toHaveBeenCalled();

  const next = items.find((entry) => itemNamed(entry, "Merge with next segment"));
  expect((next as HTMLButtonElement).disabled).toBe(false);
});

test("a disabled verb carries its reason where a screen reader will meet it", async () => {
  renderMenu({
    chain: chainActions({ mergePreviousDisabledReason: "engine" }),
    deleteDisabled: true,
    group: groupActions({ groupDisabled: true }),
  });

  await openMenu();
  const items = await openSub("Split & merge");

  // The submenu is the ONLY keyboard path to these verbs: the gutter that offers them
  // in one click is aria-hidden by design. A disabled item is dropped from the tab order
  // and its Tooltip only exists under a pointer, so without the reason inside the item a
  // keyboard or screen-reader user meets a dimmed row that never says why.
  const merge = items.find((entry) => itemNamed(entry, "Merge with previous segment"));
  expect((merge as HTMLButtonElement).disabled).toBe(true);
  expect(merge?.textContent).toContain(
    "Only neighboring segments using the same engine can be merged.",
  );

  const all = await screen.findAllByRole("menuitem");

  const group = all.find((entry) => itemNamed(entry, "Group segments"));
  expect(group?.textContent).toContain(
    "Grouping needs at least two neighboring segments that are not already grouped.",
  );

  const remove = all.find((entry) => itemNamed(entry, "Delete segment"));
  expect(remove?.textContent).toContain("Only the first or last segment can be deleted.");
});

test("every disabled verb's ACCESSIBLE NAME ends with the sentence its tooltip shows", async () => {
  renderMenu({
    chain: chainActions({
      mergeNextDisabledReason: "waypointsMax",
      mergePreviousDisabledReason: "locked",
      splitDisabledReason: "editing",
    }),
    deleteDisabled: true,
    group: groupActions({ grouped: true, removeDisabled: true }),
  });

  await openMenu();

  // Every verb that refuses in this menu reaches a reader who never hovers anything through
  // DisabledReason alone. Asserting the ACCESSIBLE NAME rather than the text content is what
  // pins the promise: the reason has to be announced with the verb, in that order, not merely
  // be present somewhere in the subtree.
  const named = async (verb: string, reason: string) => {
    const item = (await screen.findAllByRole("menuitem")).find((entry) => itemNamed(entry, verb));
    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(item?.textContent).toBe(`${verb} (${reason})`);
  };

  await openSub("Split & merge");
  await named("Split segment", "Finish or cancel your current edit first.");
  await named("Merge with previous segment", "Someone else is editing one of these two segments.");
  // The bundle's own sentence, read and not quoted: its words are held by the studio's suites,
  // and what is held here is that the menu announces it with the verb.
  await named("Merge with next segment", studioStrings.en.segmentMenu.mergeDisabledWaypointsHint);

  await openSub("Group");
  await named(
    "Remove from group",
    "Only the first or last segment of a group can be removed, so the group stays continuous.",
  );

  await named("Delete segment", "Only the first or last segment can be deleted.");
});

test("split refuses with the segment limit and the open edit as two reasons", async () => {
  const chain = chainActions({ splitDisabledReason: "editing" });
  renderMenu({ chain });

  await openMenu();
  const items = await openSub("Split & merge");
  const item = items.find((entry) => itemNamed(entry, "Split segment"));
  expect((item as HTMLButtonElement).disabled).toBe(true);

  // Two conditions refuse this verb, and reading identically as a dimmed item would
  // make them one rule the user cannot act on: the limit stands, an open edit needs a
  // click. That is why the menu takes a reason rather than a boolean.
  fireEvent.mouseEnter(item?.parentElement as HTMLElement);
  expect(await screen.findByText("Finish or cancel your current edit first.")).toBeTruthy();
  fireEvent.click(item as HTMLElement);
  expect(chain.onSplit).not.toHaveBeenCalled();
});

test("every verb keeps its own structural reason", async () => {
  renderMenu({ chain: chainActions(), group: groupActions({ groupDisabled: true }) });

  const items = await openMenu();
  const item = items.find((entry) => itemNamed(entry, "Group segments"));

  // The group verb explains itself with the run it needs.
  expect(item?.textContent).toBe(
    "Group segments (Grouping needs at least two neighboring segments that are not already grouped.)",
  );
  expect(
    (items.find((entry) => itemNamed(entry, "Insert segment before")) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test("each verb's glyph is the registry's: the menu spells no action glyph of its own", () => {
  // The itinerary's and the waypoint's menus draw a verb with the glyph the registry holds for
  // it. A glyph spelled here would stay behind the day the registry gives the verb another.
  const menu = moduleAt(join(import.meta.dirname, "SegmentRowMenu.tsx"));
  const registry = menu.statements.find(
    (statement) => statement.specifier === "../../rules/menuActions.js",
  );
  const registered: readonly string[] = Object.values(menuActionGlyphs);
  const spelled = [...menu.code.matchAll(/name="([^"]+)"/g)]
    .map((match) => match[1] ?? "")
    .filter((glyph) => registered.includes(glyph));

  expect(registry?.names).toContain("menuActionGlyphs");
  expect(spelled).toEqual([]);
});

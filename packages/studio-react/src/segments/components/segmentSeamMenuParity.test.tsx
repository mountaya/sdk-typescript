// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { SegmentChainMerge } from "@mountaya/studio";

// happy-dom runs no floating-ui, so a real Tooltip never mounts. It is passed through
// here: this suite counts CONTROLS and reads MENU ITEM labels, and a stub that also
// rendered every tooltip label inline would add text nodes to both counts.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  };
});

const { MantineProvider } = await import("@mantine/core");

import { SegmentSeam } from "../../lists/components/SegmentSeam.js";
import { SegmentRowMenu } from "./SegmentRowMenu.js";

type SegmentSeamGroup = NonNullable<Parameters<typeof SegmentSeam>[0]["group"]>;

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Menu reads matchMedia; happy-dom omits it.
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

const fusable: SegmentChainMerge = {
  disabledReason: null,
  intoSegmentId: "seg-b",
  segmentId: "seg-a",
};

const groupChip: SegmentSeamGroup = {
  chipId: "segment-group-grp-1",
  color: "#e8590c",
  id: "grp-1",
  name: "Day 1",
};

/**
 * SEAM_VERBS is the gutter's WHOLE vocabulary: for each control it offers, the DOM
 * hook that identifies it and the row-menu items that reach the same tool.
 *
 * The gutter's controls are deliberately `aria-hidden` and out of the tab order,
 * because every verb they accelerate is already reachable from the row's own `…`
 * menu: doubling the tab depth of a long itinerary to duplicate verbs one keystroke
 * away in the menu is a worse keyboard experience, not a better one. That argument
 * is only sound while the duplication holds, and nothing else checks it: the gutter
 * and the menu are separate components with separate labels. This table is the
 * check. A control added to the gutter fails the inventory below until it is named
 * here, and naming it forces the menu twin to exist.
 */
const SEAM_VERBS = [
  {
    // The pill folds the row ABOVE the gutter into the row below it. The menu, whose
    // items are read without the two operands in view, names a direction instead, and
    // both directions are the same server verb aimed at a different pair, so the one
    // pill answers to two items.
    menuItems: ["Merge with previous segment", "Merge with next segment"],
    name: "merge",
    select: (root: HTMLElement) => Array.from(root.querySelectorAll("[data-merge] button")),
  },
  {
    // The pill opens a new segment in the gap it sits in; the menu offers the same gap
    // from either of the two rows beside it.
    menuItems: ["Insert segment before", "Insert segment after"],
    name: "insert",
    select: (root: HTMLElement) =>
      Array.from(root.querySelectorAll(".mtya-segment-seam-controls button")).filter(
        (button) => button.closest("[data-merge]") === null,
      ),
  },
  {
    // The group chip is the run's header rather than an accelerator (it stays visible
    // and IN the tab order), but it opens the same editor the menu's item does, so its
    // twin is pinned here alongside the pills.
    menuItems: ["Edit group"],
    name: "edit group",
    // Matched on the button alone: the chip's own edit glyph carries a class with the
    // same prefix, so a bare attribute match would count the affordance twice.
    select: (root: HTMLElement) => Array.from(root.querySelectorAll("button.mtya-group-chip")),
  },
] as const;

/**
 * renderSeam mounts the gutter in its richest posture: a group starts here, and the two rows
 * either side can be fused, so every control it can show is present.
 */
const renderSeam = () =>
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <SegmentSeam
          afterSegmentId="seg-a"
          controlsEnabled
          group={groupChip}
          groupChipDisabledHint={null}
          insertEngineChoice={false}
          insertMode="directions"
          merge={fusable}
          onEditGroup={() => {}}
          onInsert={() => {}}
          onMerge={() => {}}
          onMergePreview={() => {}}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

/**
 * renderMenu mounts the row menu a PERSISTED, grouped row carries: the row the gutter above it
 * accelerates, so it offers every verb the gutter can.
 */
const renderMenu = () =>
  // env="test" disables Mantine transitions so the dropdown and its submenus mount
  // synchronously: happy-dom cannot drive a portal transition.
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <SegmentRowMenu
          chain={{
            mergeNextDisabledReason: null,
            mergePreviousDisabledReason: null,
            onChangeEngine: () => {},
            onInsertAfter: () => {},
            onInsertBefore: () => {},
            onMergeNext: () => {},
            onMergePrevious: () => {},
            onSplit: () => {},
            splitDisabledReason: null,
          }}
          deleteDisabled={false}
          group={{
            groupDisabled: false,
            grouped: true,
            onEditGroup: () => {},
            onGroup: () => {},
            onRemoveFromGroup: () => {},
            removeDisabled: false,
            removeDissolves: false,
          }}
          onDelete={() => {}}
          onEditGeometry={() => {}}
          onRename={() => {}}
          onSetSpeed={() => {}}
          onToggle={() => {}}
          triggerVisible
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

/**
 * openEveryLevel opens the menu, expands each of its submenus in turn, and returns
 * every item it met keyed by label. The verbs the gutter duplicates live one level
 * down (that is the whole reason they are nested rather than dropped), so a parity
 * check has to look there too, and each submenu is collected before the next opens
 * because opening one closes its sibling.
 */
const openEveryLevel = async (): Promise<Map<string, HTMLButtonElement>> => {
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  const found = new Map<string, HTMLButtonElement>();
  const collect = (items: HTMLElement[]) => {
    for (const item of items) {
      found.set(item.textContent ?? "", item as HTMLButtonElement);
    }
  };

  collect(await screen.findAllByRole("menuitem"));

  for (const label of ["Split & merge", "Group"]) {
    const target = found.get(label) as HTMLElement;
    fireEvent.mouseEnter(target);
    fireEvent.click(target);
    collect(await screen.findAllByRole("menuitem"));
  }

  return found;
};

test("the gutter offers exactly the verbs this table covers", () => {
  const { container } = renderSeam();

  // Each verb is present exactly once…
  for (const verb of SEAM_VERBS) {
    expect(verb.select(container)).toHaveLength(1);
  }

  // …and there is nothing else. This is the guard: a new accelerator dropped into the
  // gutter lands here as an uncounted control and fails, which is the moment to give
  // it a menu twin rather than a silent pointer-only verb.
  expect(container.querySelectorAll("button")).toHaveLength(SEAM_VERBS.length);
});

test("every verb the gutter accelerates is also reachable from the row menu", async () => {
  renderMenu();

  const items = await openEveryLevel();

  for (const verb of SEAM_VERBS) {
    for (const label of verb.menuItems) {
      expect(items.has(label)).toBe(true);
    }
  }
});

test("each of those menu items is live, not shown-and-disabled", async () => {
  renderMenu();

  const items = await openEveryLevel();

  // Reachable has to mean usable: an item that is only ever rendered disabled would
  // leave the gutter as the sole working path to its verb, which is exactly what the
  // gutter's aria-hidden posture assumes is impossible.
  for (const verb of SEAM_VERBS) {
    for (const label of verb.menuItems) {
      expect((items.get(label) as HTMLButtonElement).disabled).toBe(false);
    }
  }
});

test("the gutter's accelerators stay hidden from assistive technology and out of the tab order", () => {
  const { container } = renderSeam();

  // The other half of the same argument, pinned in the same suite so neither can be
  // changed without meeting the other: the pills are a POINTER accelerator, and they
  // may only be one because the menu above carries every verb they offer.
  const controls = container.querySelector(".mtya-segment-seam-controls") as HTMLElement;
  expect(controls.closest("[aria-hidden]")).not.toBeNull();
  for (const button of controls.querySelectorAll("button")) {
    expect(button.getAttribute("tabindex")).toBe("-1");
  }

  // The chip is the exception, and deliberately so: it is the group's header, the one
  // control a whole run shares, so it stays reachable.
  const chip = container.querySelector("button.mtya-group-chip") as HTMLElement;
  expect(chip.closest("[aria-hidden]")).toBeNull();
  expect(chip.getAttribute("tabindex")).toBeNull();
});

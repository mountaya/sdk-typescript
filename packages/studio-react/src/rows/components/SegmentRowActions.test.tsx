// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { SegmentRowActions } from "./SegmentRowActions.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

// Mantine's Popover/Menu read matchMedia; happy-dom omits it.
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

type SegmentRowActionsProps = Parameters<typeof SegmentRowActions>[0];

/**
 * The lock sentence the cluster is HANDED: the caller resolved it from a member list, which
 * is a fetch this package does not make. Spelled here so the assertion is about what the
 * trigger DOES with a reason (carries it into its accessible name) rather than about a
 * roster that happened to load.
 */
const HOLDER_SENTENCE = "Ben Carter is editing this. Try again when they're done.";

/** chainActions is the bundle a PERSISTED row carries and an import-draft row does not. */
const chainActions = (): NonNullable<SegmentRowActionsProps["chain"]> => ({
  mergeNextDisabledReason: null,
  mergePreviousDisabledReason: null,
  onInsertAfter: vi.fn(),
  onInsertBefore: vi.fn(),
  onMergeNext: vi.fn(),
  onMergePrevious: vi.fn(),
  onSplit: vi.fn(),
  splitDisabledReason: null,
});

const renderActions = (overrides: Partial<SegmentRowActionsProps> = {}) => {
  const handlers = {
    onDelete: vi.fn(),
    onEditGeometry: vi.fn(),
    onExport: vi.fn(),
    onMenuOpenChange: vi.fn(),
    onSetMode: vi.fn(),
    onSetSpeed: vi.fn(),
    onStartRename: vi.fn(),
  };

  // env="test" disables Mantine transitions so the Menu dropdown and the two popovers mount
  // synchronously: happy-dom cannot drive a portal transition.
  render(
    <MantineProvider env="test">
      <SegmentRowActions
        deleteDisabled={false}
        mode="directions"
        posture={{ kind: "interactive" }}
        speed={{
          activityDefaultSpeed: 4,
          distanceMeters: 9000,
          durationSeconds: 7200,
          speed: null,
        }}
        triggerVisible
        {...handlers}
        {...overrides}
      />
    </MantineProvider>,
  );

  return handlers;
};

/** openMenu clicks the `…` trigger and returns every item the dropdown mounted. */
const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  return screen.findAllByRole("menuitem");
};

/**
 * itemNamed finds a dropdown item by the VERB it offers, tolerating what a disabled one
 * appends. This dropdown is `SegmentRowMenu`, which refuses through `DisabledMenuItem`: the
 * reason is rendered visually hidden INSIDE the item so a screen reader meets the verb and the
 * rule together, which puts the sentence in `textContent`, in parentheses after the verb. An
 * exact match therefore finds every live item and misses exactly the refused ones.
 */
const itemNamed = (items: HTMLElement[], label: string) =>
  items.find(
    (item) => item.textContent === label || item.textContent?.startsWith(`${label} (`) === true,
  ) as HTMLElement;

test("a read-only row renders no cluster at all", () => {
  const { container } = render(
    <MantineProvider env="test">
      <SegmentRowActions
        deleteDisabled={false}
        mode="directions"
        onDelete={vi.fn()}
        onEditGeometry={vi.fn()}
        onMenuOpenChange={vi.fn()}
        onSetMode={vi.fn()}
        onSetSpeed={vi.fn()}
        onStartRename={vi.fn()}
        posture={{ kind: "readonly" }}
        speed={{
          activityDefaultSpeed: null,
          distanceMeters: 9000,
          durationSeconds: null,
          speed: null,
        }}
        triggerVisible
      />
    </MantineProvider>,
  );

  // A surface that grants no editor capability is offered nothing, rather than
  // controls the bus would refuse, so there is no trigger to disable and explain.
  expect(container.querySelectorAll("button")).toHaveLength(0);
});

test("a peer's lock swaps the live menu for a disabled trigger tagged with the holder", async () => {
  renderActions({ posture: { kind: "peerLocked", reason: HOLDER_SENTENCE } });

  // The affordance stays legible and explains itself: the kebab is still there, still
  // named, and its accessible name carries WHO holds the segment.
  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: `Segment actions (${HOLDER_SENTENCE})` })).toBe(
    trigger,
  );

  // A disabled trigger mounts no dropdown, so no verb is one click away.
  fireEvent.click(trigger);
  expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
});

test("the co-pilot driving takes the same disabled trigger with a static reason", () => {
  renderActions({
    posture: { kind: "agentDriving", reason: "The co-pilot is working on this itinerary." },
  });

  // No person to name here, so the reason is the run itself: the same shown-but-inert
  // idiom the peer path uses, which is why both render through one component.
  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByRole("button", {
      name: "Segment actions (The co-pilot is working on this itinerary.)",
    }),
  ).toBe(trigger);
});

test("an unsaved row takes the disabled trigger too, naming its own reason", () => {
  // The row is drawn but not yet committed, so every verb behind the `…` names an id
  // the server has never seen. It gets the peer/agent treatment rather than a live
  // menu of five requests that would each 404.
  renderActions({
    chain: chainActions(),
    onExport: vi.fn(),
    posture: { kind: "unsaved", reason: "This segment isn't saved yet." },
  });

  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByRole("button", { name: "Segment actions (This segment isn't saved yet.)" }),
  ).toBe(trigger);

  fireEvent.click(trigger);
  expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
});

test("the live posture mounts the full cluster: the menu and the two popovers it opens", async () => {
  renderActions({ chain: chainActions(), onExport: vi.fn() });

  const labels = (await openMenu()).map((item) => item.textContent);
  expect(labels).toContain("Rename segment");
  expect(labels).toContain("Set segment speed");
  expect(labels).toContain("Change engine");

  // Both popovers are mounted with the cluster rather than created on demand, so their
  // open/close transitions are theirs to own, but neither is open at rest.
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Set segment speed opens the speed popover, which the row's own state owns", async () => {
  renderActions();

  fireEvent.click(itemNamed(await openMenu(), "Set segment speed"));

  // The open state is transient row chrome, so it lives in this cluster: nothing
  // outside the row needs to know a popover is open.
  expect(await screen.findByRole("dialog", { name: "Speed" })).toBeTruthy();
});

test("Change engine opens the engine popover", async () => {
  renderActions({ chain: chainActions() });

  fireEvent.click(itemNamed(await openMenu(), "Change engine"));

  expect(await screen.findByRole("dialog", { name: "Change engine" })).toBeTruthy();
});

test("an import-draft row offers no engine verb, because it has no chain to change", async () => {
  const handlers = renderActions();

  const labels = (await openMenu()).map((item) => item.textContent);

  // The draft's chain lives in the draft session with no server operations behind it,
  // so the whole chain band is absent, and with it the popover the engine item opens.
  expect(labels).not.toContain("Change engine");
  expect(labels).not.toContain("Insert segment before");
  expect(labels).not.toContain("Split & merge");
  expect(labels).toContain("Set segment speed");
  expect(handlers.onSetMode).not.toHaveBeenCalled();
});

test("the cluster stays live while the name is being renamed", async () => {
  renderActions({ posture: { kind: "renaming" } });

  // Renaming is an edit of this row BY this user, not a lock: the row is still theirs,
  // so its verbs stay one click away rather than going inert under the open field.
  const labels = (await openMenu()).map((item) => item.textContent);
  expect(labels).toContain("Delete segment");
});

test("a hidden trigger keeps its place in the tab order", () => {
  renderActions({ triggerVisible: false });

  // The reveal is an opacity fade, not a mount: removing the trigger between hovers
  // would make the row's verbs unreachable by keyboard, which is the one audience
  // that never hovers.
  const trigger = screen.getByRole("button", { name: "Segment actions" });
  expect(trigger.getAttribute("style")).toContain("opacity: 0");
  expect(trigger.hasAttribute("disabled")).toBe(false);
});

test("opening and closing the menu is mirrored out so the row can hold its highlight", async () => {
  const handlers = renderActions();

  await openMenu();

  // The row paints its own hover background off this flag, so the surface does not
  // flicker out from under the open dropdown.
  expect(handlers.onMenuOpenChange).toHaveBeenLastCalledWith(true);
});

/** The props of a cluster a case renders, re-renders inert, and re-renders live again. */
const posturedProps = (
  posture: SegmentRowActionsProps["posture"],
  chain: SegmentRowActionsProps["chain"],
): SegmentRowActionsProps => ({
  chain,
  deleteDisabled: false,
  mode: "directions",
  onDelete: posturedHandler,
  onEditGeometry: posturedHandler,
  onExport: posturedHandler,
  onMenuOpenChange: posturedHandler,
  onSetMode: posturedHandler,
  onSetSpeed: posturedHandler,
  onStartRename: posturedHandler,
  posture,
  speed: posturedSpeed,
  triggerVisible: true,
});

const posturedHandler = (): void => {};
const posturedSpeed = {
  activityDefaultSpeed: 4,
  distanceMeters: 9000,
  durationSeconds: 7200,
  speed: null,
};

test("a speed popover open when the row goes inert is closed when the row is live again", async () => {
  // The flag is the live posture's chrome. Kept through an inert spell, it would open a popover
  // nobody asked for the moment a run ends or a peer lets go.
  const view = render(
    <MantineProvider env="test">
      <SegmentRowActions {...posturedProps({ kind: "interactive" }, undefined)} />
    </MantineProvider>,
  );
  fireEvent.click(itemNamed(await openMenu(), "Set segment speed"));
  expect(await screen.findByRole("dialog", { name: "Speed" })).toBeTruthy();

  view.rerender(
    <MantineProvider env="test">
      <SegmentRowActions
        {...posturedProps({ kind: "agentDriving", reason: "The co-pilot is working." }, undefined)}
      />
    </MantineProvider>,
  );
  expect(screen.queryByRole("dialog", { name: "Speed" })).toBeNull();

  view.rerender(
    <MantineProvider env="test">
      <SegmentRowActions {...posturedProps({ kind: "interactive" }, undefined)} />
    </MantineProvider>,
  );

  expect(screen.getByRole("button", { name: "Segment actions" })).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "Speed" })).toBeNull();
});

test("an engine popover open when a peer takes the row is closed when the peer lets go", async () => {
  const chain = chainActions();
  const view = render(
    <MantineProvider env="test">
      <SegmentRowActions {...posturedProps({ kind: "interactive" }, chain)} />
    </MantineProvider>,
  );
  fireEvent.click(itemNamed(await openMenu(), "Change engine"));
  expect(await screen.findByRole("dialog", { name: "Change engine" })).toBeTruthy();

  view.rerender(
    <MantineProvider env="test">
      <SegmentRowActions
        {...posturedProps({ kind: "peerLocked", reason: HOLDER_SENTENCE }, chain)}
      />
    </MantineProvider>,
  );
  view.rerender(
    <MantineProvider env="test">
      <SegmentRowActions {...posturedProps({ kind: "interactive" }, chain)} />
    </MantineProvider>,
  );

  expect(screen.queryByRole("dialog", { name: "Change engine" })).toBeNull();
});

test("a popover stays open while the row goes from one live posture to the other", async () => {
  // Renaming is a live posture: the cluster stays, and so does what it had open.
  const view = render(
    <MantineProvider env="test">
      <SegmentRowActions {...posturedProps({ kind: "interactive" }, undefined)} />
    </MantineProvider>,
  );
  fireEvent.click(itemNamed(await openMenu(), "Set segment speed"));
  expect(await screen.findByRole("dialog", { name: "Speed" })).toBeTruthy();

  view.rerender(
    <MantineProvider env="test">
      <SegmentRowActions {...posturedProps({ kind: "renaming" }, undefined)} />
    </MantineProvider>,
  );

  expect(screen.getByRole("dialog", { name: "Speed" })).toBeTruthy();
});

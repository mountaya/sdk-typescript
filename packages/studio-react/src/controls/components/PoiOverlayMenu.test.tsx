// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createStaticViewer, POI_GROUPS } from "@mountaya/studio";
import { manualClock } from "@mountaya/studio/seams";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { MountayaStudioHost } from "../../host/components/MountayaStudioHost.js";
import { PoiOverlayMenu } from "./PoiOverlayMenu.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// The host reads the itinerary, the activity catalogue and the cache through the published data
// family; this control drives the bus and reads none of them, so all four are stubbed rather
// than served, which is also what lets the suite mount without a client provider at all.
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: undefined }),
  useItinerary: () => ({ data: undefined }),
  // A writing host asks its client at mount whether a session rides beside the key.
  useMountaya: () => ({
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: {},
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  }),
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => ({}),
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));
/** GroupsProbe surfaces the active POI group ids the bus-dispatched switches mutate. */
const GroupsProbe = () => {
  const groups = useUiStore((state) => state.activePoiGroups);

  return <span data-testid="groups">{groups.join(",")}</span>;
};

/**
 * NoticeBump exposes a button that bumps poiFilterNoticeNonce through the store
 * action the pick-from-POI flow uses, so a test can drive the warning lifecycle
 * without arming a real POI pick.
 */
const NoticeBump = () => {
  const bump = useUiStore((state) => state.bumpPoiFilterNotice);

  return (
    <button onClick={() => bump()} type="button">
      bump-notice
    </button>
  );
};

/** A viewer the map draws the points of interest for, who holds what a show of a group needs. */
const member = createStaticViewer({
  hasEntitlement: (entitlement) => entitlement === "map-pois",
});

const renderMenu = (disabled?: boolean, viewer = member) =>
  render(
    // The host binds a resource cache over the query client, which is what it needs one for;
    // every read above it is stubbed, so this cache is never written to.
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaStudioHost data={{ viewer }}>
          <PoiOverlayMenu disabled={disabled} />
          <GroupsProbe />
          <NoticeBump />
        </MountayaStudioHost>
      </MantineProvider>
    </QueryClientProvider>,
  );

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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** openMenu clicks the trigger so the dropdown rows mount, then returns the dropdown switches. */
const openMenu = async (): Promise<HTMLElement[]> => {
  fireEvent.click(screen.getByRole("button", { name: "Points of Interest" }));
  await waitFor(() => expect(screen.getByText("Display on map")).toBeTruthy());

  // The dropdown rides a Mantine transition/portal that happy-dom computes as
  // not-yet-visible, so role queries need `hidden` to reach the mounted switches.
  return screen.getAllByRole("switch", { hidden: true });
};

/**
 * switchAt returns the switch at the given index, asserting it exists so the
 * caller gets a defined element (the switch list is master-first, then one per
 * group in POI_GROUPS order).
 */
const switchAt = (index: number): HTMLElement => {
  const element = screen.getAllByRole("switch", { hidden: true })[index];
  if (!element) {
    throw new Error(`expected a switch at index ${index}`);
  }

  return element;
};

test("a viewer who does not hold map-pois is offered no points-of-interest control", () => {
  renderMenu(false, createStaticViewer({ hasEntitlement: () => false }));

  // Every show is refused to that viewer, so a control whose switches all spring back is not
  // offered at all.
  expect(screen.queryByRole("button", { name: /Points of Interest/ })).toBeNull();
});

test("the trigger is disabled while an agent run drives the workspace", () => {
  renderMenu(true);

  // POI visibility changes the tiles the run reasons over, so the trigger refuses to
  // open its switch list for the run's duration.
  const trigger = screen.getByRole("button", { name: "Points of Interest" }) as HTMLButtonElement;
  expect(trigger.disabled).toBe(true);
});

test("the dropdown renders the master row plus one row per POI group", async () => {
  renderMenu();

  const switches = await openMenu();

  // One master "Display on map" switch + one per group.
  expect(switches).toHaveLength(POI_GROUPS.length + 1);
  // Every group's localized label is on screen.
  expect(screen.getByText("Water")).toBeTruthy();
  expect(screen.getByText("Food & drink")).toBeTruthy();
  expect(screen.getByText("Health")).toBeTruthy();
});

test("toggling a group switch dispatches the group set through the bus", async () => {
  renderMenu();
  await openMenu();

  // The store seeds with the default-on critical groups (water on, food off).
  // Toggle food ON: the row's switch is the (1 + index)-th switch in the list.
  const foodIndex = POI_GROUPS.findIndex((group) => group.id === "food");
  fireEvent.click(switchAt(foodIndex + 1));

  await waitFor(() =>
    expect(screen.getByTestId("groups").textContent?.split(",")).toContain("food"),
  );
});

test("toggling a default-on group off dispatches its removal through the bus", async () => {
  renderMenu();
  await openMenu();

  const waterIndex = POI_GROUPS.findIndex((group) => group.id === "water");
  // Water seeds on; clicking it dispatches enabled:false.
  fireEvent.click(switchAt(waterIndex + 1));

  await waitFor(() =>
    expect(screen.getByTestId("groups").textContent?.split(",")).not.toContain("water"),
  );
});

test("the master switch reflects whether any group is active and clears all when toggled off", async () => {
  renderMenu();
  await openMenu();

  // Mantine's Switch renders a checkbox input whose state is the DOM `checked`
  // property, not an aria-checked attribute. Groups seed non-empty, so the
  // master (first switch) reads checked.
  expect((switchAt(0) as HTMLInputElement).checked).toBe(true);

  fireEvent.click(switchAt(0));

  // studio.overlay.pois.display.set false clears every group, which drives the
  // master back to unchecked since activePoiGroups.length is now 0.
  await waitFor(() => expect(screen.getByTestId("groups").textContent).toBe(""));
  expect((switchAt(0) as HTMLInputElement).checked).toBe(false);
});

test("bumping the POI filter notice flashes the warning tooltip", async () => {
  renderMenu();

  // Bumping the nonce flashes the warning tooltip beside the button.
  fireEvent.click(screen.getByRole("button", { name: "bump-notice" }));

  await waitFor(() =>
    expect(
      screen.getByText(
        "Some POI filters are on, so some points are hidden. Adjust them in this menu.",
      ),
    ).toBeTruthy(),
  );
});

test("the filter warning wears the soft light-orange surface, not solid orange", async () => {
  renderMenu();

  fireEvent.click(screen.getByRole("button", { name: "bump-notice" }));

  // The Styles API paints the tooltip surface directly (Tooltip color has no
  // varsResolver). The warning reads in the same soft light-orange as the
  // "Filtered" status badge: the light-variant tokens, not the solid orange a
  // `color="orange"` tooltip would render.
  const tooltip = await screen.findByText(
    "Some POI filters are on, so some points are hidden. Adjust them in this menu.",
  );

  expect(tooltip.style.backgroundColor).toBe("var(--mantine-color-orange-light)");
  expect(tooltip.style.color).toBe("var(--mantine-color-orange-light-color)");
});

test("a fresh mount does not surface the warning from the seeded nonce", () => {
  renderMenu();

  // The seeded nonce (0) must not fire the warning on first render.
  expect(
    screen.queryByText(
      "Some POI filters are on, so some points are hidden. Adjust them in this menu.",
    ),
  ).toBeNull();
});

test("the trigger reflects the open state via aria-expanded", async () => {
  renderMenu();
  const trigger = screen.getByRole("button", { name: "Points of Interest" });

  expect(trigger.getAttribute("aria-expanded")).not.toBe("true");

  fireEvent.click(trigger);

  await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  // Keep act-coverage clean by flushing the open transition.
  act(() => {});
});

test("the group list sits under a section label, the rhythm the floating panels run", async () => {
  renderMenu();

  // The picker reads as a second design language when it is a step tighter on its
  // inset and a step looser on every row than the two panels on the other side of the
  // map. A section label over the list is part of that shared grammar.
  await openMenu();

  expect(screen.getByText("Categories")).toBeTruthy();
});

/** The sentence the filter notice flashes beside the trigger. */
const FILTER_WARNING =
  "Some POI filters are on, so some points are hidden. Adjust them in this menu.";

/**
 * The clocks the notice and its tooltip run on: the notice's own timeout, and the animation
 * frames Mantine mounts and unmounts a tooltip through.
 */
const NOTICE_CLOCKS = [
  "setTimeout",
  "clearTimeout",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "performance",
] as const;

/** Longer than the tooltip's enter or exit transition, and far shorter than the notice. */
const TOOLTIP_SETTLE_MS = 400;

/** warningShown tells whether the notice's tooltip is mounted. */
const warningShown = (): boolean => screen.queryByText(FILTER_WARNING) !== null;

/** bumpNotice presses the probe that bumps the notice, inside one React batch. */
const bumpNotice = (): void => {
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "bump-notice" }));
  });
};

/** elapse advances the faked clocks inside one React batch. */
const elapse = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

test("the warning is gone five seconds after the bump that raised it", async () => {
  vi.useFakeTimers({ toFake: [...NOTICE_CLOCKS] });
  try {
    renderMenu();

    bumpNotice();
    await elapse(TOOLTIP_SETTLE_MS);
    expect(warningShown()).toBe(true);

    await elapse(4999 - TOOLTIP_SETTLE_MS);
    expect(warningShown()).toBe(true);

    // The last millisecond of the notice's five seconds, then the tooltip's exit: two steps,
    // since the exit is scheduled by the render the notice's timer causes.
    await elapse(1);
    await elapse(TOOLTIP_SETTLE_MS);
    expect(warningShown()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test("a second bump gives the warning its five seconds again", async () => {
  vi.useFakeTimers({ toFake: [...NOTICE_CLOCKS] });
  try {
    renderMenu();

    bumpNotice();
    await elapse(4000);
    bumpNotice();

    // Five seconds after the first bump its own timer would clear the notice. The second bump
    // dropped that timer, so no exit follows that moment.
    await elapse(1000);
    await elapse(TOOLTIP_SETTLE_MS);
    expect(warningShown()).toBe(true);

    // One millisecond short of five seconds after the second bump the notice still stands.
    await elapse(4000 - TOOLTIP_SETTLE_MS - 1);
    expect(warningShown()).toBe(true);

    await elapse(1);
    await elapse(TOOLTIP_SETTLE_MS);
    expect(warningShown()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test("unmounting with the warning up leaves no timer of the notice behind", async () => {
  vi.useFakeTimers({ toFake: [...NOTICE_CLOCKS] });
  try {
    const view = renderMenu();
    await elapse(TOOLTIP_SETTLE_MS);

    bumpNotice();
    await elapse(TOOLTIP_SETTLE_MS);
    expect(warningShown()).toBe(true);

    // The notice's timeout is the one timer still out: the tooltip has settled. Unmounted, the
    // five seconds pass with nothing left to fire.
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("the notice's five seconds are counted on the studio's clock", async () => {
  // A host that steps time by hand, a replay or a render into a frame, steps the notice with it:
  // nothing of the notice waits on the platform's own timer.
  const clock = manualClock();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaStudioHost behavior={{ seams: { clock } }} data={{ viewer: member }}>
          <PoiOverlayMenu />
          <NoticeBump />
        </MountayaStudioHost>
      </MantineProvider>
    </QueryClientProvider>,
  );

  bumpNotice();
  await waitFor(() => expect(warningShown()).toBe(true));

  act(() => clock.advance(4999));
  expect(warningShown()).toBe(true);

  act(() => clock.advance(1));
  await waitFor(() => expect(warningShown()).toBe(false));
});

test("unmounting with the warning up cancels the notice on the studio's clock", async () => {
  const clock = manualClock();
  const cancelled = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaStudioHost
          behavior={{
            seams: {
              clock: {
                after: (delayMs, run) => {
                  const cancel = clock.after(delayMs, run);

                  return () => {
                    cancelled(delayMs);
                    cancel();
                  };
                },
                now: clock.now,
              },
            },
          }}
          data={{ viewer: member }}
        >
          <PoiOverlayMenu />
          <NoticeBump />
        </MountayaStudioHost>
      </MantineProvider>
    </QueryClientProvider>,
  );

  bumpNotice();
  await waitFor(() => expect(warningShown()).toBe(true));
  view.unmount();

  expect(cancelled).toHaveBeenCalledWith(5000);
});

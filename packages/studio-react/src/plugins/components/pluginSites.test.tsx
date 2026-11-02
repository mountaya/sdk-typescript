// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { ActivitySlug, ItinerarySegment } from "@mountaya/client";
import { createIconProvider } from "@mountaya/elements/icons";
import type { UnitFormatOptions } from "@mountaya/elements/profile";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import { useProfilePlot } from "@mountaya/elements-react/elements";
import {
  createUiStore,
  defaultStudioConfig,
  type StudioViewer,
  type ToolCapability,
  type UiStoreApi,
} from "@mountaya/studio";
import type { StudioPluginGate, StudioPluginSlot } from "@mountaya/studio/plugins";
import { studioPluginSlotSchema } from "@mountaya/studio/plugins";

import { elementTranslations, studioTranslations } from "../../../test/studioLanguages.js";
import type {
  StudioPluginErrorReporter,
  StudioReactPlugin,
} from "../../headless/providers/plugins.js";
import { itineraryFixture } from "../../testing/itinerary.js";
import { viewerWith } from "../../testing/viewer.js";

/**
 * Every place a studio opens to a plugin, each asserted through the REAL surface inside a real
 * `MountayaStudioHost`.
 *
 * Nothing here mounts a renderer directly. The whole claim of this feature is that a declaration
 * handed to the host reaches the menu a user opens, correctly gated and correctly placed, and a
 * test that rendered `PluginMenuItems` with a hand-built list would prove none of it: it is the
 * WIRING that has one chance per site to be wrong, not the component.
 *
 * One describe per site, named from {@link sites}, which is a total map over the slot union: a
 * name added to the vocabulary fails that declaration before anything below runs, and the test at
 * the foot of this file holds the map to the schema's own options at runtime. Neither is a list
 * anyone has to remember to extend.
 *
 * Each site asks the same questions: does the item land in the right band, does `run` receive
 * the host's context and this instance's target, does a refused gate leave the DOM (rather than
 * dim), does the agent lock dim it (rather than remove it), and does a throwing `run` leave its
 * neighbours alone.
 */

afterEach(cleanup);

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: [] }),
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
  // The host PROBES for an inherited client through the nullable twin before it decides whether
  // to mount a provider, so a stub of one without the other is a tree with a client for its
  // reads and none for its host.
  useMountayaOrNull: () => ({}),
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { StudioControls } = await import("../../controls/components/StudioControls.js");
const { ContextMenuPopup } = await import("../../map/components/ContextMenuPopup.js");
const { SegmentRowMenu } = await import("../../segments/components/SegmentRowMenu.js");
const { WaypointRow } = await import("../../rows/components/WaypointRow.js");
const { ZoneActionsMenu } = await import("../../zone/components/ZoneActionsMenu.js");
const { ItineraryActionsMenu } = await import("../../itinerary/components/ItineraryActionsMenu.js");
const { StudioItineraryProfile } = await import(
  "../../itinerary/components/StudioItineraryProfile.js"
);

/**
 * The two browser globals Mantine's responsive props and ScrollArea read, and which happy-dom
 * omits. Nothing here is for the elevation chart: it draws in a stretched unit space and never
 * measures itself.
 */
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
      constructor(private readonly callback: ResizeObserverCallback) {}
      disconnect() {}
      observe() {
        this.callback(
          [{ contentRect: { height: 160, width: 920 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

interface MountOptions {
  readonly capabilities?: readonly ToolCapability[];
  readonly onError?: StudioPluginErrorReporter;
  readonly plugins?: readonly StudioReactPlugin[];
  readonly store?: UiStoreApi;
  readonly viewer?: StudioViewer;
}

/** mountInHost renders a surface inside the one component a consumer actually mounts. */
const mountInHost = (children: ReactNode, options: MountOptions = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <MountayaElementsProvider
          language="en"
          markerIcons={markerIcons}
          translations={elementTranslations}
        >
          <MountayaStudioHost
            data={{
              capabilities: options.capabilities,
              store: options.store,
              viewer: options.viewer,
            }}
            i18n={{ language: "en", studioTranslations }}
            itineraryId={itineraryFixture.id}
            plugins={{ install: options.plugins, onError: options.onError }}
          >
            {children}
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

/** The silhouette the profile's activity badge draws; absent, the badge renders nothing. */
const markerIcons = createIconProvider({
  markup: { "activity-hiking-and-trail": '<path d="M2 16 L9 3 L16 16 Z" />' },
  name: "test-markers",
  paint: "fill",
});

/**
 * A plugin contributing one action to one slot.
 *
 * Built per test rather than shared, because half of these assert on what `run` was handed and a
 * spy shared across the describes is a test reading another's call.
 */
const pluginFor = (
  slot: StudioPluginSlot,
  overrides: {
    readonly destructive?: boolean;
    readonly gate?: StudioPluginGate;
    readonly icon?: ReactNode;
    readonly label?: string;
    // `unknown[]` rather than the slot's own target: this builder is generic over the slot, and
    // a `run` narrowed to one would not accept a spy shared by every describe. The narrowing
    // that matters is asserted at each call: every `run.mock.calls[0][1]` below states the
    // exact target that slot promises.
    readonly run?: (...args: never[]) => void;
  } = {},
): StudioReactPlugin =>
  ({
    contributions: [
      {
        destructive: overrides.destructive,
        gate: overrides.gate,
        icon: overrides.icon,
        id: "act",
        label: overrides.label ?? "Send to Strava",
        run: overrides.run ?? (() => {}),
        slot,
      },
    ],
    id: "acme.strava",
  }) as unknown as StudioReactPlugin;

/**
 * The gate every "refused" case below uses: an entitlement the reader does not hold.
 *
 * An ENTITLEMENT rather than a capability, deliberately: the host grants the full editor when a
 * consumer says nothing, so a capability gate would pass in every one of these mounts and the
 * assertion would be about the harness rather than about the gate.
 */
const entitledOnly: StudioPluginGate = { entitlements: ["video-export"] };

/** The label a dimmed contribution names, as every other row-level lock in the studio does. */
const LOCKED = "The co-pilot is working on this itinerary.";

/**
 * Every slot, with the surface that renders it: the describe titles below, and the coverage gate.
 *
 * A total map over the slot union rather than a string literal typed into each `describe` call.
 * A name added to `studioPluginSlotSchema` fails THIS declaration, which is the only place in the
 * React package that can say "a slot with no render site is a slot no test covers": the
 * framework-free package cannot see a render site, and the renderers themselves are generic over
 * the slot and so would compile with one missing.
 */
const sites: Record<StudioPluginSlot, string> = {
  "itinerary.menu": "itinerary.menu: the itinerary actions menu",
  "map.contextMenu": "map.contextMenu: the right-click popup",
  "map.controls": "map.controls: the control rail",
  "profile.header": "profile.header: the elevation panel's header row",
  "profile.plot": "profile.plot: the layer over the elevation curve",
  "segment.menu": "segment.menu: a segment row's menu",
  "waypoint.menu": "waypoint.menu: a waypoint row's menu",
  "zone.menu": "zone.menu: the zone panel's menu",
};

test("every slot in the vocabulary has a site described here", () => {
  // The runtime half of the map above. The declaration catches a slot ADDED to the enum; this
  // catches one removed from it, which would otherwise leave a describe testing a name nothing
  // renders, passing for as long as nobody read it.
  expect(Object.keys(sites).sort()).toEqual([...studioPluginSlotSchema.options].sort());
});

/**
 * openMenu clicks a three-dots trigger and resolves the items its dropdown mounted.
 *
 * Async because Mantine's Menu mounts its dropdown a tick after the click; a synchronous read
 * finds an empty document and every ordering assertion below passes over nothing.
 */
const openMenu = async (label: string): Promise<string[]> => {
  fireEvent.click(screen.getByRole("button", { name: label }));

  return (await screen.findAllByRole("menuitem")).map((item) => item.textContent ?? "");
};

/**
 * PressTallyView is a plugin's view with state of its own and an effect of its own.
 *
 * It shows how many times it was pressed and reports each mount and each unmount, which is
 * everything a view loses when the studio mounts it again: its count goes back to zero, and its
 * effect's cleanup runs with the effect after it.
 */
const PressTallyView = ({
  onMount,
  onUnmount,
  testId,
}: {
  readonly onMount: () => void;
  readonly onUnmount: () => void;
  readonly testId: string;
}) => {
  const [presses, setPresses] = useState(0);

  useEffect(() => {
    onMount();

    return onUnmount;
  }, [onMount, onUnmount]);

  return (
    <button data-testid={testId} onClick={() => setPresses((count) => count + 1)} type="button">
      {presses}
    </button>
  );
};

describe(sites["map.controls"], () => {
  const controls = (options: MountOptions = {}) =>
    mountInHost(<StudioControls config={defaultStudioConfig} />, options);

  test("draws a contributed chip in the rail", () => {
    controls({ plugins: [pluginFor("map.controls")] });

    expect(screen.getByLabelText("Send to Strava")).toBeTruthy();
  });

  test("runs with the host's context and the active itinerary", async () => {
    const run = vi.fn();
    controls({ plugins: [pluginFor("map.controls", { run })] });

    await act(async () => {
      fireEvent.click(screen.getByLabelText("Send to Strava"));
    });

    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[1]).toEqual({ itineraryId: null });
    expect(run.mock.calls[0]?.[0]).toMatchObject({ map: null });
  });

  test("a refused gate is ABSENT from the DOM, not disabled", () => {
    // The two-state posture: an entitlement a viewer does not hold is not an affordance they
    // should be told about, which is the same stance `canExportVideo` takes one menu over.
    controls({
      plugins: [pluginFor("map.controls", { gate: entitledOnly })],
      viewer: viewerWith(),
    });

    expect(screen.queryByLabelText("Send to Strava")).toBeNull();
  });

  test("the same gate PASSES for a reader who holds it", () => {
    // The control for the case above: without it, a refusal that came from a broken mount rather
    // than from the gate would read as the rule working.
    controls({
      plugins: [pluginFor("map.controls", { gate: entitledOnly })],
      viewer: viewerWith({ entitlements: ["video-export"] }),
    });

    expect(screen.getByLabelText("Send to Strava")).toBeTruthy();
  });

  test("the agent lock dims it, leaves it there, and describes why", () => {
    // The rail has no visible text to hang a reason on, since a chip is a glyph and an
    // `aria-label`, so the reason is the chip's description: its name stays the plugin's label,
    // and a translation of the reason stands as a sentence of its own. The bubble is the pointer
    // user's half.
    const store = createUiStore();
    controls({ plugins: [pluginFor("map.controls")], store });

    act(() => store.getState().setAgentDriving(true));

    const chip = screen.getByLabelText("Send to Strava");
    expect(chip).toHaveProperty("disabled", true);
    const described = (chip.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain(LOCKED);
  });

  test("draws a destructive chip in the design system's red", () => {
    controls({ plugins: [pluginFor("map.controls", { destructive: true })] });

    expect(screen.getByLabelText("Send to Strava").getAttribute("style")).toContain(
      "var(--mantine-color-red-6)",
    );
  });

  test("renders a `view` unwrapped, with no chip around it", () => {
    // The reason this slot exists at all: a control with its own popover or held state is what
    // `StreetViewControl` is, and a plugin wanting that shape needs somewhere to put a component.
    controls({
      plugins: [
        {
          contributions: [
            { id: "probe", slot: "map.controls", view: <div data-testid="own-control">rail</div> },
          ],
          id: "acme.probe",
        },
      ],
    });

    expect(screen.getByTestId("own-control").closest("button")).toBeNull();
  });

  test("the agent lock holds a `view` inert, leaves it there, and names why", () => {
    // A view is the plugin's own control, live by itself: a press on it during a run would
    // dispatch under the run. The studio holds it as it holds every chip of the rail.
    const pressed = vi.fn();
    const store = createUiStore();
    controls({
      plugins: [
        {
          contributions: [
            {
              id: "probe",
              slot: "map.controls",
              view: (
                <button data-testid="own-control" onClick={pressed} type="button">
                  rail
                </button>
              ),
            },
          ],
          id: "acme.probe",
        },
      ],
      store,
    });

    // Live until a run drives: nothing around it is inert.
    expect(screen.getByTestId("own-control").closest("[inert]")).toBeNull();

    act(() => store.getState().setAgentDriving(true));

    const held = screen.getByTestId("own-control").closest("[inert]");
    expect(held).not.toBeNull();
    // The reason is said outside what is inert, where a screen reader still reads it.
    expect(held?.parentElement?.textContent).toContain(LOCKED);
    expect(held?.textContent).not.toContain(LOCKED);

    act(() => store.getState().setAgentDriving(false));

    expect(screen.getByTestId("own-control").closest("[inert]")).toBeNull();
  });

  test("a `view` stays mounted across the agent lock and keeps its own state", () => {
    // A run that starts and ends is two changes of the lock. A view the studio mounted again at
    // each would lose what it holds and run its effect's cleanup twice a run.
    const onMount = vi.fn();
    const onUnmount = vi.fn();
    const store = createUiStore();
    controls({
      plugins: [
        {
          contributions: [
            {
              id: "probe",
              slot: "map.controls",
              view: <PressTallyView onMount={onMount} onUnmount={onUnmount} testId="own-control" />,
            },
          ],
          id: "acme.probe",
        },
      ],
      store,
    });

    fireEvent.click(screen.getByTestId("own-control"));
    expect(screen.getByTestId("own-control").textContent).toBe("1");

    act(() => store.getState().setAgentDriving(true));
    act(() => store.getState().setAgentDriving(false));

    expect(screen.getByTestId("own-control").textContent).toBe("1");
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(onUnmount).not.toHaveBeenCalled();
  });

  test("the lock's tooltip opens over a held `view`, and none answers one that is not held", async () => {
    const store = createUiStore();
    controls({
      plugins: [
        {
          contributions: [
            { id: "probe", slot: "map.controls", view: <div data-testid="own-control">rail</div> },
          ],
          id: "acme.probe",
        },
      ],
      store,
    });

    // The pointer reaches the outer element: the inner one is inert under the lock.
    const outer = screen.getByTestId("own-control").parentElement?.parentElement;
    const hover = () => act(() => void outer?.dispatchEvent(new MouseEvent("mouseenter")));
    const lockTooltips = () =>
      screen.queryAllByRole("tooltip").filter((tooltip) => tooltip.textContent === LOCKED);

    hover();
    expect(lockTooltips()).toHaveLength(0);

    act(() => store.getState().setAgentDriving(true));
    hover();

    await waitFor(() => expect(lockTooltips()).toHaveLength(1));

    act(() => store.getState().setAgentDriving(false));

    expect(lockTooltips()).toHaveLength(0);
  });

  test("the elements around a `view` take no box until the lock holds it", () => {
    // What keeps the view mounted is one tree in both states, so the studio's two elements stand
    // around it at every time. They lay out as if they were absent while the lock is off, and the
    // outer one takes a box under the lock, which the pointer needs to find the tooltip.
    const store = createUiStore();
    controls({
      plugins: [
        {
          contributions: [
            { id: "probe", slot: "map.controls", view: <div data-testid="own-control">rail</div> },
          ],
          id: "acme.probe",
        },
      ],
      store,
    });

    const inner = screen.getByTestId("own-control").parentElement;
    const outer = inner?.parentElement;

    expect(inner?.style.display).toBe("contents");
    expect(outer?.style.display).toBe("contents");
    expect(outer?.textContent).toBe("rail");

    act(() => store.getState().setAgentDriving(true));

    // The same two elements, each with a box of its own.
    expect(screen.getByTestId("own-control").parentElement).toBe(inner);
    expect(inner?.parentElement).toBe(outer);
    expect(inner?.style.display).toBe("");
    expect(outer?.style.display).toBe("");
  });
});

describe(sites["segment.menu"], () => {
  const inert = () => {};
  const menu = (options: MountOptions = {}) =>
    mountInHost(
      <SegmentRowMenu
        deleteDisabled={false}
        onDelete={inert}
        onEditGeometry={inert}
        onRename={inert}
        onSetSpeed={inert}
        onToggle={inert}
        pluginTarget={{ itineraryId: "itin-1", segmentId: "seg-1" }}
        triggerVisible
      />,
      options,
    );

  test("lands above the rule that leaves Delete last", async () => {
    menu({ plugins: [pluginFor("segment.menu")] });
    const labels = await openMenu("Segment actions");

    expect(labels).toContain("Send to Strava");
    expect(labels.indexOf("Send to Strava")).toBeLessThan(labels.indexOf("Delete segment"));
    expect(labels.at(-1)).toBe("Delete segment");
  });

  test("runs with the row's own target", async () => {
    const run = vi.fn();
    menu({ plugins: [pluginFor("segment.menu", { run })] });
    await openMenu("Segment actions");

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(run.mock.calls[0]?.[1]).toEqual({ itineraryId: "itin-1", segmentId: "seg-1" });
  });

  test("a refused gate is absent from the DOM", () => {
    menu({ plugins: [pluginFor("segment.menu", { gate: entitledOnly })], viewer: viewerWith() });
    fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

    expect(screen.queryByText("Send to Strava")).toBeNull();
  });

  test("the agent lock dims it and names why", async () => {
    const store = createUiStore();
    menu({ plugins: [pluginFor("segment.menu")], store });
    act(() => store.getState().setAgentDriving(true));
    const labels = await openMenu("Segment actions");

    // Present, dimmed, and carrying the reason where a screen reader meets it, which is what
    // `DisabledMenuItem` is for and why the assertion is on the text rather than on a title.
    expect(labels).toContain(`Send to Strava (${LOCKED})`);
  });

  test("a throwing run leaves its neighbours and reports once", async () => {
    const onError = vi.fn();
    menu({
      onError,
      plugins: [
        pluginFor("segment.menu", {
          run: () => {
            throw new Error("the plugin's own failure");
          },
        }),
      ],
    });
    await openMenu("Segment actions");

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Delete segment")).toBeTruthy();
  });

  test("renders nothing when the surface wired no target", async () => {
    mountInHost(
      <SegmentRowMenu
        deleteDisabled={false}
        onDelete={inert}
        onEditGeometry={inert}
        onRename={inert}
        onSetSpeed={inert}
        onToggle={inert}
        triggerVisible
      />,
      { plugins: [pluginFor("segment.menu")] },
    );
    const labels = await openMenu("Segment actions");

    expect(labels).not.toContain("Send to Strava");
  });
});

describe(sites["waypoint.menu"], () => {
  const row = (options: MountOptions = {}) =>
    mountInHost(
      <WaypointRow
        iconCircle={null}
        itineraryId="itin-1"
        mode="point"
        name="Water"
        waypointId="wp-1"
      />,
      options,
    );

  test("sits beside the row's own verbs, above the rule", async () => {
    row({ plugins: [pluginFor("waypoint.menu")] });
    const labels = await openMenu("Waypoint actions");

    expect(labels).toContain("Send to Strava");
    expect(labels.indexOf("Send to Strava")).toBeLessThan(labels.indexOf("Delete waypoint"));
  });

  test("runs with the row's own target", async () => {
    const run = vi.fn();
    row({ plugins: [pluginFor("waypoint.menu", { run })] });
    await openMenu("Waypoint actions");

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(run.mock.calls[0]?.[1]).toEqual({ itineraryId: "itin-1", waypointId: "wp-1" });
  });

  test("a refused gate is absent from the DOM", () => {
    row({ plugins: [pluginFor("waypoint.menu", { gate: entitledOnly })], viewer: viewerWith() });
    fireEvent.click(screen.getByRole("button", { name: "Waypoint actions" }));

    expect(screen.queryByText("Send to Strava")).toBeNull();
  });

  test("the agent lock dims it and names why", async () => {
    const store = createUiStore();
    row({ plugins: [pluginFor("waypoint.menu")], store });
    act(() => store.getState().setAgentDriving(true));
    const labels = await openMenu("Waypoint actions");

    expect(labels).toContain(`Send to Strava (${LOCKED})`);
  });

  test("a throwing run leaves its neighbours and reports once", async () => {
    const onError = vi.fn();
    row({
      onError,
      plugins: [
        pluginFor("waypoint.menu", {
          run: () => {
            throw new Error("the plugin's own failure");
          },
        }),
      ],
    });
    await openMenu("Waypoint actions");

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Delete waypoint")).toBeTruthy();
  });

  test("draws a destructive row in the delete tone, and its icon beside the label", async () => {
    row({
      plugins: [
        pluginFor("waypoint.menu", {
          destructive: true,
          icon: <span data-testid="plugin-glyph" />,
        }),
      ],
    });
    await openMenu("Waypoint actions");

    const item = screen.getByText("Send to Strava").closest('[role="menuitem"]');

    expect(item?.outerHTML ?? "").toContain("red");
    expect(screen.getByTestId("plugin-glyph")).toBeTruthy();
  });

  test("renders a `view` as its own ROW, not as a row inside a row", async () => {
    // A menu is a list of rows, so a view here IS a row. Wrapping it in a `Menu.Item` would make
    // every such contribution a button inside a button.
    row({
      plugins: [
        {
          contributions: [
            {
              id: "own",
              slot: "waypoint.menu",
              view: <div data-testid="own-row">whatever it needs</div>,
            },
          ],
          id: "acme.own",
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Waypoint actions" }));

    const view = await screen.findByTestId("own-row");

    expect(view.closest('[class*="Menu-item"]')).toBeNull();
  });
});

describe(sites["zone.menu"], () => {
  const menu = (options: MountOptions = {}) =>
    mountInHost(
      <ZoneActionsMenu level="warning" mode="freehand" sourced={false} zoneId="zone-1" />,
      options,
    );

  test("lands above the rule, and brings the rule with it on a hand-drawn zone", async () => {
    // A hand-drawn zone has nothing above Delete, so the divider collapses, unless a plugin
    // put something there, which is the case this asserts.
    menu({ plugins: [pluginFor("zone.menu")] });
    const labels = await openMenu("Zone actions");

    expect(labels).toEqual(["Send to Strava", "Delete zone"]);
    expect(document.querySelectorAll('[class*="Menu-divider"]')).toHaveLength(1);
  });

  test("keeps the rule collapsed when no plugin contributed", async () => {
    // The control: without it, a divider the menu always drew would make the case above pass.
    menu();
    const labels = await openMenu("Zone actions");

    expect(labels).toEqual(["Delete zone"]);
    expect(document.querySelectorAll('[class*="Menu-divider"]')).toHaveLength(0);
  });

  test("runs with the zone it was opened for", async () => {
    const run = vi.fn();
    menu({ plugins: [pluginFor("zone.menu", { run })] });
    await openMenu("Zone actions");

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(run.mock.calls[0]?.[1]).toEqual({ zoneId: "zone-1" });
  });
});

describe(sites["itinerary.menu"], () => {
  const menu = (options: MountOptions = {}) =>
    mountInHost(
      <ItineraryActionsMenu itineraryId="itin-1" organizationId="org-1" segmentCount={3} />,
      options,
    );

  test("lands in the last non-destructive band, above the rule", async () => {
    menu({ plugins: [pluginFor("itinerary.menu")] });
    const labels = await openMenu("Itinerary actions");

    expect(labels.indexOf("Send to Strava")).toBeGreaterThan(labels.indexOf("Duplicate"));
    expect(labels.at(-1)).toBe("Delete itinerary");
  });

  test("runs with the itinerary and its owning organization", async () => {
    const run = vi.fn();
    menu({ plugins: [pluginFor("itinerary.menu", { run })] });
    await openMenu("Itinerary actions");

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(run.mock.calls[0]?.[1]).toEqual({ itineraryId: "itin-1", organizationId: "org-1" });
  });

  test("the whole menu already refuses under the agent lock, so the dim path is dead here", () => {
    // The trigger short-circuits to the shared disabled kebab before a dropdown exists, which is
    // correct: the menu is refusing as a whole rather than item by item.
    const store = createUiStore();
    menu({ plugins: [pluginFor("itinerary.menu")], store });

    act(() => store.getState().setAgentDriving(true));

    expect(screen.queryByText("Send to Strava")).toBeNull();
  });
});

describe(sites["map.contextMenu"], () => {
  const openAt = (options: MountOptions = {}) => {
    const store = options.store ?? createUiStore();
    const result = mountInHost(<ContextMenuPopup client={null} withStreetviewControl={false} />, {
      ...options,
      store,
    });

    act(() =>
      store.getState().setContextMenu({
        lngLat: [7.1, 46.2],
        overlayFeatures: [],
        point: [100, 120],
        pois: [],
        zone: null,
      }),
    );

    return result;
  };

  test("closes the footer, below every action the package ships", () => {
    openAt({ plugins: [pluginFor("map.contextMenu")] });

    const buttons = [...document.querySelectorAll("button")].map((button) => button.textContent);

    expect(buttons.at(-1)).toBe("Send to Strava");
  });

  test("is handed the WHOLE open menu, not just the coordinate", async () => {
    // The seam's whole argument: everything a plugin could want at a clicked point is already in
    // that value, so handing over less would make every interesting plugin reach past it.
    const run = vi.fn();
    openAt({ plugins: [pluginFor("map.contextMenu", { run })] });

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(run.mock.calls[0]?.[1]).toMatchObject({
      menu: { lngLat: [7.1, 46.2], overlayFeatures: [], pois: [] },
    });
  });

  test("renders no footer at all when nothing is in it", () => {
    // The guard the inline read exists for: the footer's leading divider has to know the region
    // is empty BEFORE it renders, which a component cannot tell its parent. A surface that
    // cannot edit is offered none of the package's own actions, so with no contribution either
    // the region is empty.
    openAt({ capabilities: ["embedding", "share"] });

    expect(screen.queryByText("Send to Strava")).toBeNull();
    expect(document.querySelectorAll("button")).toHaveLength(1);
  });

  test("draws nothing at all while the menu is closed", () => {
    // The popup's target is the OPEN menu, so a closed one has nothing for a contribution to act
    // on, and the hook answers with the shared empty list rather than resolving gates against a
    // stand-in menu nobody will ever see.
    mountInHost(<ContextMenuPopup client={null} withStreetviewControl={false} />, {
      plugins: [pluginFor("map.contextMenu")],
    });

    expect(screen.queryByText("Send to Strava")).toBeNull();
  });

  test("the agent lock dims the footer row and names why", () => {
    // The footer is a stack of full-width buttons rather than a dropdown, so the refusal is
    // hand-built around a `Button`, and a disabled `<button>` swallows pointer events, which is
    // why the Tooltip goes on a wrapper and the reason ALSO joins the accessible name.
    const store = createUiStore();
    openAt({ plugins: [pluginFor("map.contextMenu")], store });

    act(() => store.getState().setAgentDriving(true));

    const row = screen.getByRole("button", { name: `Send to Strava (${LOCKED})` });

    expect(row).toHaveProperty("disabled", true);
  });

  test("draws a destructive footer row in the delete tone, with its icon", () => {
    openAt({
      plugins: [
        pluginFor("map.contextMenu", {
          destructive: true,
          icon: <span data-testid="plugin-glyph" />,
        }),
      ],
    });

    const row = screen.getByRole("button", { name: "Send to Strava" });

    expect(row.outerHTML).toContain("red");
    expect(screen.getByTestId("plugin-glyph")).toBeTruthy();
  });

  test("renders a `view` unwrapped in the footer", () => {
    openAt({
      plugins: [
        {
          contributions: [
            {
              id: "own",
              slot: "map.contextMenu",
              view: <div data-testid="own-footer">a readout of its own</div>,
            },
          ],
          id: "acme.own",
        },
      ],
    });

    expect(screen.getByTestId("own-footer").closest("button")).toBeNull();
  });
});

describe(`${sites["profile.header"]}, and ${sites["profile.plot"]}`, () => {
  const metricFormat: UnitFormatOptions = {
    language: "en",
    length: "metric",
    pace: "per-time",
    slope: "degrees",
    temperature: "celsius",
  };

  const inert = () => undefined;
  const segments: ItinerarySegment[] = itineraryFixture.segments;

  const profile = (options: MountOptions & { readonly embedded?: boolean } = {}) =>
    mountInHost(
      <StudioItineraryProfile
        activitySlug={"hiking-and-trail" as ActivitySlug}
        embedded={options.embedded ?? false}
        itineraryId={itineraryFixture.id}
        onHover={inert}
        onSegmentSelect={inert}
        onWaypointSelect={inert}
        organizationId={itineraryFixture.organization_id}
        published={false}
        segmentCount={segments.length}
        segmentOptions={[]}
        segments={segments}
        selectedSegmentId={null}
        unitFormat={metricFormat}
        waypoints={itineraryFixture.waypoints}
        withInsights
      />,
      { ...options, viewer: options.viewer ?? viewerWith({ entitlements: ["profile-insights"] }) },
    );

  test("draws a header contribution beside the actions menu", () => {
    profile({ plugins: [pluginFor("profile.header")] });

    expect(screen.getByText("Send to Strava")).toBeTruthy();
    expect(screen.getByLabelText("Itinerary actions")).toBeTruthy();
  });

  test("runs with the itinerary being profiled", async () => {
    const run = vi.fn();
    profile({ plugins: [pluginFor("profile.header", { run })] });

    await act(async () => {
      fireEvent.click(screen.getByText("Send to Strava"));
    });

    expect(run.mock.calls[0]?.[1]).toEqual({ itineraryId: itineraryFixture.id });
  });

  test("renders no profile region on the embed", () => {
    // Both regions are gated on the same `embedded` flag the actions menu is: an embed's header
    // is the publisher's surface, and a visitor of theirs has no session to act with.
    profile({ embedded: true, plugins: [pluginFor("profile.header")] });

    expect(screen.queryByText("Send to Strava")).toBeNull();
  });

  test("draws a destructive header contribution in the delete tone, with its icon", () => {
    profile({
      plugins: [
        pluginFor("profile.header", {
          destructive: true,
          icon: <span data-testid="plugin-glyph" />,
        }),
      ],
    });

    const button = screen.getByRole("button", { name: "Send to Strava" });

    expect(button.outerHTML).toContain("red");
    expect(screen.getByTestId("plugin-glyph")).toBeTruthy();
  });

  test("renders a header `view` unwrapped, with no button around it", () => {
    profile({
      plugins: [
        {
          contributions: [
            {
              id: "own",
              slot: "profile.header",
              view: <div data-testid="own-header">a readout of its own</div>,
            },
          ],
          id: "acme.own",
        },
      ],
    });

    expect(screen.getByTestId("own-header").closest("button")).toBeNull();
  });

  test("the agent lock dims a header contribution and names why", () => {
    // A Tooltip sat directly on a `<button disabled>` would be enabled exactly when the button is
    // disabled, which is precisely when a native disabled button swallows the pointer events it
    // would open on. The Box takes the hover, and `DisabledReason` carries the same sentence into
    // the accessible name.
    const store = createUiStore();
    profile({ plugins: [pluginFor("profile.header")], store });

    act(() => store.getState().setAgentDriving(true));

    expect(screen.getByRole("button", { name: `Send to Strava (${LOCKED})` })).toHaveProperty(
      "disabled",
      true,
    );
  });

  test("an ACTION in the plot slot is still drawn, as a chip over the curve", () => {
    // A curve has nowhere for an action to be and `profile.header` one row up is where one
    // belongs, but a contribution that installed cleanly and then rendered nothing is the exact
    // failure this seam exists to avoid, because the author cannot tell it from a gate they got
    // wrong.
    profile({ plugins: [pluginFor("profile.plot")] });

    expect(screen.getByRole("button", { name: "Send to Strava" })).toBeTruthy();
  });

  test("the agent lock dims that chip and names why", () => {
    const store = createUiStore();
    profile({ plugins: [pluginFor("profile.plot")], store });

    act(() => store.getState().setAgentDriving(true));

    expect(screen.getByRole("button", { name: `Send to Strava (${LOCKED})` })).toHaveProperty(
      "disabled",
      true,
    );
  });

  test("a plot view positions itself from useProfilePlot", () => {
    // The plot slot's whole point: a contributed layer is placed against the scale the element
    // actually drew, the way `WaypointMarkers` is, asserted here as the percentage the plot
    // resolves for a known distance, which is what a band or a drop line would use.
    const Mark = () => {
      const { curveAt } = useProfilePlot();
      const at = curveAt(0);

      return (
        <div data-testid="plugin-mark" style={{ insetInlineStart: `${at?.x ?? -1}%` }}>
          risk
        </div>
      );
    };

    profile({
      plugins: [
        {
          contributions: [{ id: "band", slot: "profile.plot", view: <Mark /> }],
          id: "acme.avalanche",
        },
      ],
    });

    const mark = screen.getByTestId("plugin-mark");

    // The route's start is the plot's left edge, so the percentage is 0 and the element is
    // inside the plot rather than at the fallback the hook would never produce.
    expect(mark.style.insetInlineStart).toBe("0%");
  });

  test("the agent lock holds a plot view inert where it stands", () => {
    const store = createUiStore();
    profile({
      plugins: [
        {
          contributions: [
            {
              id: "band",
              slot: "profile.plot",
              view: (
                <button data-testid="plugin-band" type="button">
                  risk
                </button>
              ),
            },
          ],
          id: "acme.avalanche",
        },
      ],
      store,
    });

    expect(screen.getByTestId("plugin-band").closest("[inert]")).toBeNull();

    act(() => store.getState().setAgentDriving(true));

    const held = screen.getByTestId("plugin-band").closest("[inert]");
    expect(held).not.toBeNull();
    expect(held?.parentElement?.textContent).toContain(LOCKED);
  });

  test("a plot view stays mounted across the agent lock and keeps its own state", () => {
    const onMount = vi.fn();
    const onUnmount = vi.fn();
    const store = createUiStore();
    profile({
      plugins: [
        {
          contributions: [
            {
              id: "band",
              slot: "profile.plot",
              view: <PressTallyView onMount={onMount} onUnmount={onUnmount} testId="plugin-band" />,
            },
          ],
          id: "acme.avalanche",
        },
      ],
      store,
    });

    fireEvent.click(screen.getByTestId("plugin-band"));
    expect(screen.getByTestId("plugin-band").textContent).toBe("1");

    act(() => store.getState().setAgentDriving(true));
    act(() => store.getState().setAgentDriving(false));

    expect(screen.getByTestId("plugin-band").textContent).toBe("1");
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(onUnmount).not.toHaveBeenCalled();
  });
});

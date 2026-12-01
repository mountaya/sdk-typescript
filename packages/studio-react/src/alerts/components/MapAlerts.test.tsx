import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapAlert, ToolBusContext, ToolBusDispatch, ToolCapability } from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { MapAlerts } from "./MapAlerts.js";

// The banner calls its dispatch hook once at each of its renders, so a spy that calls through
// counts them. A profiler would not: one that bails out with its parent misses a render that
// only a context asked for.
const alertRenders = vi.hoisted(() => vi.fn());

vi.mock("../../headless/hooks/useStudioDispatchUnsafe.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../headless/hooks/useStudioDispatchUnsafe.js")>();

  return {
    ...actual,
    useStudioDispatchUnsafe: (...args: Parameters<typeof actual.useStudioDispatchUnsafe>) => {
      alertRenders();

      return actual.useStudioDispatchUnsafe(...args);
    },
  };
});

afterEach(() => {
  cleanup();
  alertRenders.mockClear();
});

const ctx: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const mount = (store: UiStoreApi = createUiStore(), style?: React.CSSProperties) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>{children}</StudioProvider>
    </MantineProvider>
  );

  render(<MapAlerts style={style} />, { wrapper });

  return { dispatchUnsafe, store };
};

const showing = (alert: MapAlert): UiStoreApi => {
  const store = createUiStore();
  store.getState().setMapAlert(alert);

  return store;
};

/**
 * The banner's positioning box.
 *
 * The anchoring itself lives in `styles.css`, which no test environment loads, so what is
 * asserted here is the state the sheet keys off rather than the resolved offset. That the sheet
 * carries a rule for the class at all is `boundary.test.ts`'s "paints every class it renders".
 */
const anchor = (): HTMLElement => {
  const box = screen.getByRole("alert").parentElement;

  if (box === null) {
    throw new Error("the alert rendered without its positioning box");
  }

  return box;
};

test("renders nothing at all when no alert is showing", () => {
  // The property that lets a host mount this beside the map unconditionally rather than gating
  // it on the store. A component that rendered an empty positioned box instead would sit over
  // the map's bottom edge permanently, swallowing clicks on whatever is under it.
  const { container } = render(
    <MantineProvider env="test">
      <StudioProvider
        data={{ bus: {} as ToolBusDispatch<ToolBusContext>, context: ctx, store: createUiStore() }}
      >
        <MapAlerts />
      </StudioProvider>
    </MantineProvider>,
  );

  expect(screen.queryByRole("alert")).toBeNull();
  expect(container.querySelector(".mtya-map-alert")).toBeNull();
});

test.each([
  ["info", "blue"],
  ["warning", "orange"],
  ["error", "red"],
] as const)("a %s alert wears its own severity colour", (level, color) => {
  // Each severity wears its own chrome, `error` included. A level that fell back to the neutral
  // chrome would report a failure in the same blue as a hint.
  mount(showing({ level, message: `A ${level} happened` }));

  expect(screen.getByRole("alert").getAttribute("style")).toContain(
    `--alert-color: var(--mantine-color-${color}-`,
  );
  expect(screen.getByText(`A ${level} happened`)).not.toBeNull();
});

test("closing dispatches the dismiss tool rather than writing the store", () => {
  // The invariant the whole surface rests on. The dismiss tool owns the four-second auto-dismiss
  // timer, so a component that cleared `mapAlert` directly would leave that timer live to fire
  // over whatever alert arrived next: a warning vanishing a second after it appeared, from a
  // timer belonging to the alert before it.
  const { dispatchUnsafe, store } = mount(showing({ level: "info", message: "Tiles warmed" }));

  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.alert.dismiss");
  expect(store.getState().mapAlert).not.toBeNull();
});

test("lifts past the elevation panel while an itinerary is open", () => {
  // The banner and the elevation panel share the map's bottom edge, and with no itinerary open
  // the panel is not mounted. So the raised state is keyed off the itinerary rather than off a
  // measurement, and a banner that stayed raised with nothing under it floats for no reason.
  const store = showing({ level: "info", message: "Snapped to trail" });
  mount(store);

  expect(anchor().dataset.raised).toBeUndefined();
  cleanup();

  store.getState().setActiveItinerary({
    activity_id: "act-1",
    ascent: null,
    count: { groups: 0, segments: 0, waypoints: 0 },
    created_at: new Date("2026-01-01T00:00:00.000Z"),
    created_by: { id: "00000000-0000-0000-0000-000000000001" },
    description: null,
    distance: null,
    groups: [],
    has_unpublished_changes: false,
    id: "itin-1",
    is_private: true,
    is_verified: false,
    name: "Traverse",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments: [],
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00.000Z"),
    waypoints: [],
  });
  mount(store);

  expect(anchor().dataset.raised).toBe("true");
});

test("a host's own placement lands as inline style", () => {
  // Inline rather than merged into the sheet's rule, which is what gives it the specificity to
  // beat both anchors: a host mounting no elevation panel would otherwise inherit the lift from
  // an open itinerary and find their banner floating above where they put it.
  const store = showing({ level: "info", message: "Anchored" });
  mount(store, { bottom: 0, left: 0, position: "fixed" });

  const style = anchor().getAttribute("style") ?? "";
  expect(style).toContain("bottom: 0");
  expect(style).toContain("position: fixed");
});

test("a studio alert says its code in the studio's language", () => {
  // The studio's own handlers raise a CODE and no sentence, because `@mountaya/studio` renders
  // nothing and translates nothing. If this surface did not resolve it, a refused geolocate
  // would draw an empty banner: the reader would see that something happened and never find out
  // what.
  mount(showing({ code: "geolocate_denied", level: "warning" }));

  expect(screen.getByText(studioStrings.en.alerts.geolocate_denied)).toBeTruthy();
});

test("a studio alert follows the provider's language", () => {
  const store = showing({ code: "geolocate_unsupported", level: "error" });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider data={{ store: store }} i18n={{ language: "fr", studioTranslations }}>
        {children}
      </StudioProvider>
    </MantineProvider>
  );

  render(<MapAlerts />, { wrapper });

  // The half a hard-coded English string in the handler could never have: the alert is raised by
  // a package with no language and read by a surface that has one.
  expect(screen.getByText(studioCopy.fr.alerts.geolocate_unsupported)).toBeTruthy();
});

test("a host's own message is taken verbatim", () => {
  // The other raiser: an agent, or a host raising its own notice, has prose it already localized
  // and no code it could name.
  mount(showing({ level: "info", message: "You have left the itinerary." }));

  expect(screen.getByText("You have left the itinerary.")).toBeTruthy();
});

test("a code wins over a message when a raiser carries both", () => {
  mount(showing({ code: "geolocate_denied", level: "warning", message: "denied" }));

  expect(screen.queryByText("denied")).toBeNull();
  expect(screen.getByText(studioStrings.en.alerts.geolocate_denied)).toBeTruthy();
});

test("an alert with nothing to say renders no banner at all", () => {
  // The store's schema allows the shape (both halves are optional there, because the two
  // raisers fill different ones), so this is where it is refused. An empty banner is worse than
  // none: it reports that something happened and withholds what.
  const { container } = render(<MapAlerts />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MantineProvider env="test">
        <StudioProvider data={{ store: showing({ level: "error" }) }}>{children}</StudioProvider>
      </MantineProvider>
    ),
  });

  expect(container.querySelector(".mtya-map-alert")).toBeNull();
});

/**
 * heldAlerts is one element across every render of its parent, so the banner renders again only
 * for a context it reads.
 */
const heldAlerts = <MapAlerts />;

/**
 * AlertsUnderRestatedFormatter words the elements with a formatter written inline, a new
 * function at each of its renders, around {@link heldAlerts}.
 */
const AlertsUnderRestatedFormatter = () => {
  const [count, setCount] = useState(0);

  return (
    <MountayaElementsProvider
      strings={{
        controls: { close: "Close the notice" },
        waypointCard: { summary: { stop: (elapsed) => `${elapsed} halt` } },
      }}
    >
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      {heldAlerts}
    </MountayaElementsProvider>
  );
};

test("a formatter restated on the elements' provider renders no banner", () => {
  // The banner's one word of the elements holds no formatter, so it reads the settled bundle
  // and one object stands across the renders of a host that words another element with an
  // inline formatter.
  const store = showing({ level: "info", message: "Saved." });
  const data = { bus: studioToolBus(), context: fakeStudioToolContext({ ui: store }), store };
  render(
    <MantineProvider env="test">
      <StudioProvider data={data}>
        <AlertsUnderRestatedFormatter />
      </StudioProvider>
    </MantineProvider>,
  );
  const mounted = alertRenders.mock.calls.length;
  expect(mounted).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: /bump 0/ }));

  expect(screen.getByRole("button", { name: /bump 1/ })).toBeTruthy();
  expect(alertRenders).toHaveBeenCalledTimes(mounted);
  // The provider's own words still reach it.
  expect(screen.getByRole("button", { name: "Close the notice" })).toBeTruthy();
});

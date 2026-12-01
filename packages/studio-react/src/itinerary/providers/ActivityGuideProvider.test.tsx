// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { type CategoryActivities, createUiStore, type UiStoreApi } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal reads matchMedia on mount; happy-dom omits it.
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

afterEach(() => {
  vi.unstubAllGlobals();
  guideCatalog.value = [];
});

// The catalog hook is published, so the override names the package that owns it. On any
// other specifier it would name nothing and the real hook would reach the network.
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return { ...actual };
});

// The catalog the provider reads. Empty where a case states none.
const guideCatalog = vi.hoisted(() => ({ value: [] as readonly unknown[] }));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => guideCatalog.value,
}));

const { ActivityGuideProvider, useActivityGuide } = await import("./ActivityGuideProvider.js");
const { ActivityGuideTable } = await import("../components/ActivityGuideModal.js");

/**
 * GuideOpener is the smallest consumer of the context: one control that asks for the
 * guide. Several real surfaces do exactly this, so the seam is what the test exercises
 * rather than any one of them.
 */
const GuideOpener = () => {
  const { open } = useActivityGuide();

  return (
    <button onClick={open} type="button">
      Open the guide
    </button>
  );
};

const renderWith = (children: React.ReactNode, ui: UiStoreApi = createUiStore()) =>
  render(
    // The guide reads the activity catalog, so the harness carries the query client and the
    // credential provider the application always mounts around it.
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <StudioProvider data={{ store: ui }}>
        {/* env="test" disables Mantine transitions so the dialog mounts its body
                synchronously in happy-dom, which has no requestAnimationFrame to advance.
                Without it the modal root appears empty and every assertion on its content
                races the open animation. */}
        <MantineProvider env="test">
          <MountayaElementsProvider>{children}</MountayaElementsProvider>
        </MantineProvider>
      </StudioProvider>
    </QueryClientProvider>,
  );

/**
 * GUIDE_HEADING is a line only the open guide renders. AppModal composes Mantine's
 * parts, so the surface is identified by its own copy rather than by a dialog role.
 */
const GUIDE_HEADING = "How activities work";

test("opens the one guide for a consumer anywhere in the subtree", () => {
  renderWith(
    <ActivityGuideProvider>
      <GuideOpener />
    </ActivityGuideProvider>,
  );

  expect(screen.queryByText(GUIDE_HEADING)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));

  expect(screen.getByText(GUIDE_HEADING)).toBeTruthy();
});

test("renders exactly one guide however many consumers ask for it", () => {
  // The flag lives in a provider so every surface that opens the guide shares one dialog. Two
  // openers mounting two copies would be the defect the provider exists to avoid.
  renderWith(
    <ActivityGuideProvider>
      <GuideOpener />
      <GuideOpener />
    </ActivityGuideProvider>,
  );

  fireEvent.click(screen.getAllByRole("button", { name: "Open the guide" })[0] as HTMLElement);

  expect(screen.getAllByText(GUIDE_HEADING)).toHaveLength(1);
});

test("a consumer mounted outside the provider offers a dead control, not a crash", () => {
  // The default context value is a no-op on purpose: a unit test mounting one control
  // in isolation should render it, not throw. This pins that contract, because the
  // cost of it is a link that silently does nothing, worth knowing if it ever
  // reaches a real screen.
  renderWith(<GuideOpener />);

  const opener = screen.getByRole("button", { name: "Open the guide" });
  expect(() => fireEvent.click(opener)).not.toThrow();
  expect(screen.queryByText(GUIDE_HEADING)).toBeNull();
});

/** A catalog of one category holding one activity, named in English alone. */
const footCatalog: readonly CategoryActivities[] = [
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 5, directions: true, linestring: true },
        id: "activity-hike",
        locales: {
          de: null,
          en: { name: "Hiking" },
          es: null,
          fr: null,
          it: null,
          ja: null,
          zh: null,
        },
        slug: "hiking-and-trail",
      },
    ],
    id: "category-foot",
    locales: {
      de: null,
      en: { name: "On foot" },
      es: null,
      fr: null,
      it: null,
      ja: null,
      zh: null,
    },
    slug: "byfoot",
  },
];

test("an activity's detail is reached from the keyboard: its name is a control, and focus on it shows the detail", () => {
  // A hover is the pointer's alone. The name is a control with a tab stop, described by the
  // detail whether or not it shows, and a focus the browser shows opens what the hover opens.
  const detail = studioStrings.en.itineraryForm.activityGuide.detail["hiking-and-trail"];
  renderWith(
    <ActivityGuideTable categories={footCatalog} language="en" selectedActivityId={null} />,
  );

  const control = screen.getByRole("button", { name: "Hiking" });
  const described = document.getElementById(control.getAttribute("aria-describedby") ?? "");

  expect(detail.length).toBeGreaterThan(0);
  expect(described?.textContent).toBe(detail);
  expect(screen.queryByRole("tooltip")).toBeNull();

  act(() => control.focus());

  expect(screen.getByRole("tooltip").textContent).toContain(detail);

  act(() => control.blur());

  expect(screen.queryByRole("tooltip")).toBeNull();
});

test("the pointer over an activity's row shows its detail", () => {
  const detail = studioStrings.en.itineraryForm.activityGuide.detail["hiking-and-trail"];
  renderWith(
    <ActivityGuideTable categories={footCatalog} language="en" selectedActivityId={null} />,
  );
  const row = screen.getByRole("button", { name: "Hiking" }).closest(".mtya-activity-guide-row");
  if (row === null) {
    throw new Error("the activity's control sits in no row");
  }

  fireEvent.mouseEnter(row);

  expect(screen.getByRole("tooltip").textContent).toContain(detail);

  fireEvent.mouseLeave(row);

  expect(screen.queryByRole("tooltip")).toBeNull();
});

/** The foot catalog with a second activity, so a held row is one of two. */
const twoActivityCatalog: readonly CategoryActivities[] = footCatalog.map((category) => {
  const [hike] = category.children;
  if (hike === undefined) {
    throw new Error("the foot catalog holds one activity");
  }

  return {
    ...category,
    children: [
      hike,
      {
        ...hike,
        id: "activity-run",
        locales: { ...hike.locales, en: { name: "Running" } },
        slug: "running" as const,
      },
    ],
  };
});

/** The row of the guide that reads as held, by the name of its activity, or null with none. */
const heldActivityName = (): string | null =>
  document.querySelector(".mtya-activity-guide-row[data-selected] button")?.textContent ?? null;

test("the guide opened from a chooser holds the activity the chooser holds", async () => {
  // A create form holds its choice in its own state, and an import before its draft holds it on
  // the session: neither is the open itinerary's activity nor a staged draft's.
  guideCatalog.value = twoActivityCatalog;
  const { ActivitySelect } = await import("../components/ActivitySelect.js");
  renderWith(
    <ActivityGuideProvider>
      <ActivitySelect
        categories={twoActivityCatalog}
        language="en"
        locked={false}
        onChange={() => {}}
        value="activity-run"
      />
    </ActivityGuideProvider>,
  );

  fireEvent.click(
    screen.getByRole("button", { name: studioStrings.en.itineraryForm.activityGuide.trigger }),
  );

  expect(screen.getByText(GUIDE_HEADING)).toBeTruthy();
  expect(heldActivityName()).toBe("Running");
});

test("the guide opened with no choice of its opener holds the open itinerary's activity", () => {
  guideCatalog.value = twoActivityCatalog;
  const ui = createUiStore();
  ui.getState().setActiveItinerary({ ...makeItineraryFixture(), activity_id: "activity-hike" });
  const HeldOpener = () => {
    const { open, openFor } = useActivityGuide();

    return (
      <>
        <button onClick={() => openFor("activity-run")} type="button">
          Open on a choice
        </button>
        <button onClick={open} type="button">
          Open the guide
        </button>
      </>
    );
  };
  renderWith(
    <ActivityGuideProvider>
      <HeldOpener />
    </ActivityGuideProvider>,
    ui,
  );

  fireEvent.click(screen.getByRole("button", { name: "Open on a choice" }));
  expect(heldActivityName()).toBe("Running");

  // A choice an earlier opener stated is that opening's alone.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));
  expect(heldActivityName()).toBe("Hiking");
});

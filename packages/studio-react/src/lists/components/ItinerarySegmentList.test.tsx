// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { emptyLocales } from "@mountaya/elements/testing";
import {
  type ActivityCapabilities,
  type CategoryActivities,
  createStaticViewer,
  createUiStore,
  type ItinerarySegmentGroup,
  type StudioCapability,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";
import { fakeStudioToolContext } from "@mountaya/studio/testing";

import { studioTranslations } from "../../../test/studioLanguages.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * itemNamed matches a menu item by the verb it offers, ignoring the reason a disabled
 * one appends. A disabled item carries its explanation inside itself so a screen reader
 * meets the two together (see DisabledReason), which puts the sentence in textContent,
 * so an exact-string lookup would find the live item and miss the disabled one.
 */
const itemNamed = (item: Element, label: string): boolean =>
  item.textContent === label || item.textContent?.startsWith(`${label} (`) === true;
// The grant each case renders under, reachable from the capability override below.
// A hoisted holder rather than a closure over the render, because a module mock is
// evaluated before any test body runs and can only read a binding that already exists.
const studio = vi.hoisted(() => ({
  value: undefined as { ctx: StudioToolContext } | undefined,
}));

// The list resolves the authoring engine + routing slug (and the empty-state copy
// split) from the activity catalog via useActivities. A hoisted holder backs the mock so
// a test swaps the catalog: empty by default (the engine falls back to a single freehand
// default and the empty state shows the neutral copy, all the persisted-render assertions
// need), or a both-/single-engine activity to drive the routed-vs-freehand empty-state
// copy.
const catalog = vi.hoisted(() => ({ value: [] as readonly CategoryActivities[] }));

// happy-dom runs no floating-ui, so a real Tooltip never mounts its label on hover; a
// spy stands in, recording the label + position each Tooltip receives and rendering its
// target inline, so the cap tooltip is asserted on the recorded props. The rest of
// @mantine/core stays real.
const tooltipSpy = vi.hoisted(() => vi.fn());

vi.mock("@mantine/core", async () => {
  const actual = await vi.importActual<typeof import("@mantine/core")>("@mantine/core");

  return {
    ...actual,
    Tooltip: ({
      children,
      label,
      position,
    }: {
      children: ReactNode;
      label: ReactNode;
      position?: string;
    }) => {
      tooltipSpy({ label, position });

      return children;
    },
  };
});

// The gutter's whole performance claim is that the lock read happens ONCE for the
// chain rather than once per gutter, so the peer-lock hook is wrapped in a spy that
// counts its calls while the real implementation still runs.
const peerLockHolderSpy = vi.hoisted(() => vi.fn());

vi.mock("../../headless/hooks/useCollabResources.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../headless/hooks/useCollabResources.js")>();

  return {
    ...actual,
    usePeerLockHolderId: (...args: Parameters<typeof actual.usePeerLockHolderId>) => {
      peerLockHolderSpy(...args);

      return actual.usePeerLockHolderId(...args);
    },
  };
});

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // Which list renders comes off the capability seam rather than off a context object, so the
  // holder's own grant drives the published hook.
  useCapability: (capability: string) =>
    studio.value?.ctx.capabilities.has(capability as StudioCapability) ?? false,
  // The catalog is a context read rather than a query, so the override belongs to the package
  // that owns the context. Left on the data package it would name nothing and the real seam
  // would answer an empty catalog for every case below.
  useStudioActivities: () => catalog.value,
}));

const { ItinerarySegmentList } = await import("./ItinerarySegmentList.js");

afterEach(cleanup);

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

const dispatch = vi.fn(async (_ctx: StudioToolContext, _name: string, _input: unknown) => ({
  ok: true as const,
  summary: "",
}));
// Both doors answer to one spy. The published rows dispatch through
// `@mountaya/studio-react/headless`, which reaches `dispatchUnsafe` (the name-untyped door a
// package cannot avoid, since the registry augmentation that types tool names lives in this
// tree), while this list's own gutter verbs call `dispatch`. A fake implementing one and not the
// other reports half the list's mutations as never having happened.
const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBus<StudioToolContext>;

// The granted capabilities decide which list the component renders: the editor's own
// surface grants "editor" and gets the editable list, while a read-only surface (the
// public share view) grants only the display verbs and gets the read-only one.
//
// A studio context always carries its viewer, which the editable list reads the `publish`
// entitlement off: this one holds no entitlement, so its rows offer no download.
const ctx = {
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  viewer: createStaticViewer(),
} as unknown as StudioToolContext;
const readOnlyCtx = {
  capabilities: new Set<StudioCapability>(["embedding", "share"]),
} as unknown as StudioToolContext;

const ITINERARY_ID = "itin-1";

const persistedSegment = (
  id: string,
  name: string,
  color: string,
  metrics: { ascent?: number; distance?: number } = {},
): ItinerarySegment => ({
  altitude_max: 1850,
  altitude_min: 1035,
  ascent: metrics.ascent ?? 815,
  color,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance: metrics.distance ?? 4200,
  duration: null,
  geojson: {
    geometries: [
      {
        coordinates: [
          [6.86, 45.83, 1035],
          [6.88, 45.85, 1850],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: ITINERARY_ID,
  mode: "directions",
  name,
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [],
  speed: null,
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  speed_info: [],
  way_type_info: [],
});

const makeItinerary = (
  segments: ItinerarySegment[],
  groups: ItinerarySegmentGroup[] = [],
): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 815,
  count: { groups: groups.length, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 4200,
  groups,
  has_unpublished_changes: false,
  id: ITINERARY_ID,
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/**
 * activityCatalog builds a one-category catalog holding a single activity with id
 * "activity-1" (the id makeItinerary pins) and the given engine capabilities, so a test
 * drives the empty-state copy split off the active itinerary's activity: a both-engine
 * activity prompts the routed-vs-freehand choice, a single-engine one keeps the neutral
 * copy.
 */
const activityCatalog = (capabilities: ActivityCapabilities): readonly CategoryActivities[] => [
  {
    children: [
      {
        capabilities,
        id: "activity-1",
        locales: { ...emptyLocales, en: { name: "Activity" } },
        slug: "hiking-and-trail",
      },
    ],
    id: "category-1",
    locales: { ...emptyLocales, en: { name: "Category" } },
    slug: "category",
  },
];

// A both-engine activity (routed AND freehand): its empty state prompts the choice.
const bothEngineCatalog = activityCatalog({
  analysis: true,
  default_speed: 5,
  directions: true,
  linestring: true,
});
// A directions-only activity: one unambiguous engine, so its empty state stays neutral.
const directionsOnlyCatalog = activityCatalog({
  analysis: true,
  default_speed: 18,
  directions: true,
  linestring: false,
});

// An activity the catalog gives neither engine: nothing can be drawn for it.
const noEngineCatalog = activityCatalog({
  analysis: true,
  default_speed: 5,
  directions: false,
  linestring: false,
});

const seed = (
  options: {
    groups?: ItinerarySegmentGroup[];
    segments?: ItinerarySegment[];
    liveSegment?: ItinerarySegment;
    /**
     * insertAfterSegmentId turns the live segment into an INSERT rather than an
     * append: the id it will follow once committed, or null for the head of the
     * chain. Omitted, the draft is an append and lands at the tail.
     */
    insertAfterSegmentId?: string | null;
  } = {},
): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(makeItinerary(options.segments ?? [], options.groups ?? []));

  if (options.liveSegment) {
    ui.getState().beginSegmentEdit({
      ...(options.insertAfterSegmentId === undefined
        ? {}
        : { insertAnchor: { afterSegmentId: options.insertAfterSegmentId } }),
      mode: "directions",
      segmentId: options.liveSegment.id,
    });
    ui.getState().setSegmentEditLiveSegment(options.liveSegment);
  }

  return ui;
};

const renderWith = (ui: UiStoreApi, toolContext: StudioToolContext = ctx) => {
  studio.value = { ctx: toolContext };

  // The bus, the context and the store, mounted the way a consumer mounts them: the published rows
  // take their bus and their context from here rather than from props, so a harness supplying only
  // the store leaves every one of their verbs inert.
  return render(
    <StudioProvider data={{ bus: bus, context: toolContext, store: ui }}>
      {/* env="test" disables Mantine transitions so the segment actions Menu
          dropdown mounts synchronously: happy-dom cannot drive the portal
          transition, so without it the dropdown stays display:none and
          findAllByRole("menuitem") matches nothing. */}
      <MantineProvider env="test">
        <ItinerarySegmentList />
      </MantineProvider>
    </StudioProvider>,
  );
};

beforeEach(() => {
  dispatch.mockClear();
  tooltipSpy.mockClear();
  peerLockHolderSpy.mockClear();
  catalog.value = [];
});

test("renders nothing when no itinerary is active", () => {
  const ui = createUiStore();
  const { container } = render(
    <StudioProvider data={{ bus: bus, store: ui }}>
      <MantineProvider>
        <ItinerarySegmentList />
      </MantineProvider>
    </StudioProvider>,
  );

  expect(container.querySelector("button")).toBeNull();
});

test("an empty itinerary shows the empty state, no segment rows, and the AddSegmentButton", () => {
  renderWith(seed());

  // With no segments and no draft, the explainer empty state shows in place of any
  // row, and the add control still sits below it.
  expect(screen.getByText("No segments yet")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
  expect(screen.getByRole("button", { name: /add segment/i })).toBeTruthy();
});

test("the empty-state explainer opts out of the row hover affordance", () => {
  renderWith(seed());

  // The explainer is static copy, not a selectable row, so it sits in the section's
  // emptyRow wrapper that drops the row hover background and pointer cursor. The CSS
  // module hashes the class name, so it is matched by substring on the explainer's
  // wrapping element rather than on a row.
  const wrapper = screen.getByText("No segments yet").closest(".mtya-editor-list-empty");
  expect(wrapper).toBeTruthy();
});

test("a both-engine activity's empty state prompts the routed-vs-freehand choice", () => {
  // A both-engine activity lands unarmed on the empty list, so the explainer points the
  // user at the Add segment menu's Smart routing / Freehand choice rather than the neutral
  // copy a single-engine activity shows.
  catalog.value = bothEngineCatalog;
  renderWith(seed());

  expect(
    screen.getByText(/Smart routing follows paths and trails; Freehand sketches a line/i),
  ).toBeTruthy();
});

test("a single-engine activity's empty state keeps the neutral explainer", () => {
  // A single-engine activity auto-arms on create, so its empty state keeps the neutral
  // copy with no routed-vs-freehand prompt (the engine is unambiguous).
  catalog.value = directionsOnlyCatalog;
  renderWith(seed());

  expect(
    screen.getByText(/A segment is a routed or drawn portion of your itinerary\.$/i),
  ).toBeTruthy();
  expect(screen.queryByText(/Smart routing follows paths and trails/i)).toBeNull();
});

test("a from-scratch live draft replaces the empty state with the draft row", () => {
  renderWith(
    seed({
      liveSegment: persistedSegment("seg-live", "Segment #1", "#e8590c"),
      segments: [],
    }),
  );

  // The create session synthesizes a draft row, so the empty-state explainer is
  // gone and the live row shows instead.
  expect(screen.queryByText("No segments yet")).toBeNull();
  expect(screen.getByText("Segment #1")).toBeTruthy();
});

test("renders one row per persisted segment in chain order, with names", () => {
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  expect(screen.getAllByRole("button", { name: "Segment actions" })).toHaveLength(2);
  expect(screen.getByText("The Climb")).toBeTruthy();
  expect(screen.getByText("The Descent")).toBeTruthy();
  expect(screen.getByRole("button", { name: /add segment/i })).toBeTruthy();
});

/**
 * deleteDisabledAtRow renders a three-segment chain, opens the row at `index`, and
 * reports whether its Delete is inert. Each call renders and tears down its own tree:
 * a Mantine dropdown is portalled and stays mounted once opened, so opening a second
 * row's menu in the same tree would leave two dropdowns answering a menuitem query and
 * the first row's item would win.
 */
const deleteDisabledAtRow = async (index: number): Promise<boolean> => {
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Traverse", "#2f9e44"),
        persistedSegment("seg-c", "The Descent", "#1971c2"),
      ],
    }),
  );

  const menus = screen.getAllByRole("button", { name: "Segment actions" });
  fireEvent.click(menus[index] as HTMLElement);
  const items = await screen.findAllByRole("menuitem");
  const item = items.find((entry) => itemNamed(entry, "Delete segment"));
  const disabled = (item as HTMLButtonElement).disabled;

  cleanup();

  return disabled;
};

test("both ENDS of the chain offer Delete, and the middle does not", async () => {
  // Segments run end to end, so the chain shrinks from either END: removing the head
  // promotes its successor, which has nothing before it to meet. Removing the middle
  // would disconnect the two it sits between, so that row shows Delete disabled
  // rather than hiding it, the same shown-but-inert idiom every other refusal uses.
  expect(await deleteDisabledAtRow(0)).toBe(false);
  expect(await deleteDisabledAtRow(1)).toBe(true);
  expect(await deleteDisabledAtRow(2)).toBe(false);
});

test("a from-scratch live segment with no persisted entry renders a trailing draft row", () => {
  renderWith(
    seed({
      liveSegment: persistedSegment("seg-live", "Segment #1", "#e8590c"),
      segments: [],
    }),
  );

  // The live segment surfaces as a row even though no persisted entry carries its id.
  expect(screen.getByText("Segment #1")).toBeTruthy();
  // Its actions trigger is there, but it is the DISABLED kebab: the row's id is
  // client-minted, so every verb behind it would 404 until the draw commits.
  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
});

test("the uncommitted live row offers no menu at all, only its reason", async () => {
  renderWith(
    seed({
      liveSegment: persistedSegment("seg-live", "Segment #2", "#e8590c"),
      segments: [persistedSegment("seg-a", "The Climb", "#e8590c")],
    }),
  );

  // Two rows render, but only the committed one carries a live menu. The draft's
  // trigger names its reason and opens nothing: it is not one dimmed item among
  // live ones, it is the whole cluster standing down.
  const triggers = screen.getAllByRole("button", { name: /Segment actions/ });
  expect(triggers).toHaveLength(2);

  const draftTrigger = triggers[1] as HTMLElement;
  expect(draftTrigger.hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByRole("button", {
      name: "Segment actions (This segment isn't saved yet. Finish or cancel the edit first.)",
    }),
  ).toBe(draftTrigger);

  fireEvent.click(draftTrigger);
  expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
});

/**
 * openSplitMergeAtRow opens the `…` menu of the row at `index` and expands its
 * Split & merge submenu, returning every item then on screen. The submenu opens on
 * hover as well as on click, so both are fired: a Mantine Menu.Sub target that only
 * ever sees a click never expands in happy-dom.
 */
const openSplitMergeAtRow = async (index: number) => {
  const triggers = screen.getAllByRole("button", { name: /Segment actions/ });
  fireEvent.click(triggers[index] as HTMLElement);

  const target = (await screen.findAllByRole("menuitem")).find((item) =>
    itemNamed(item, "Split & merge"),
  );
  fireEvent.mouseEnter(target as HTMLElement);
  fireEvent.click(target as HTMLElement);

  return await screen.findAllByRole("menuitem");
};

test("a from-scratch draft leaves the real tail refused as the tail", async () => {
  // The draft renders BELOW the last committed row, so a positional read of the live
  // list saw a gutter under the tail and offered it a merge whose target does not
  // exist. Keying the answer on the committed chain keeps the tail a tail.
  renderWith(
    seed({
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const merge = (await openSplitMergeAtRow(1)).find((item) =>
    itemNamed(item, "Merge with next segment"),
  );
  expect((merge as HTMLButtonElement).disabled).toBe(true);
  expect(merge?.textContent).toContain("The last segment has nothing after it to merge with.");
});

test("a from-scratch draft leaves Delete enabled on the real tail", async () => {
  // The sibling failure of the same bug, in the other direction: the tail test was
  // positional over the live list, so an appended draft took the tail's own Delete
  // with it.
  renderWith(
    seed({
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const triggers = screen.getAllByRole("button", { name: /Segment actions/ });
  fireEvent.click(triggers[1] as HTMLElement);
  const items = await screen.findAllByRole("menuitem");
  const remove = items.find((item) => itemNamed(item, "Delete segment"));

  expect((remove as HTMLButtonElement).disabled).toBe(false);
});

test("the row above a mid-chain insert draft still merges into its real successor", async () => {
  // The draft renders BETWEEN the two committed rows it is being inserted between, so
  // the row above it is two visual rows away from the segment it would actually fold
  // into. The merge is resolved by id off the committed chain, so it stays live.
  renderWith(
    seed({
      insertAfterSegmentId: "seg-a",
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const merge = (await openSplitMergeAtRow(0)).find((item) =>
    itemNamed(item, "Merge with next segment"),
  );
  expect((merge as HTMLButtonElement).disabled).toBe(false);
});

test("a gutter carries no merge while a draft sits between the committed pair", () => {
  renderWith(
    seed({
      insertAfterSegmentId: "seg-a",
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // With the draft in the gap, no gutter sits between the two rows a merge would
  // fuse, so no gutter offers one. Left positional, the gutter above the draft would
  // have offered to merge two rows the pointer is not over, and previewing it would
  // have lit them up on the map.
  const labels = tooltipSpy.mock.calls.map(([props]) => props.label);
  expect(labels).not.toContain("Merge these two segments");
});

test("a segment being inserted renders in the gap it is destined for", () => {
  renderWith(
    seed({
      insertAfterSegmentId: "seg-a",
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // The draft carries a client-minted id that matches no persisted entry, so without
  // the anchor it would render at the tail and then jump into place on save. Reading
  // the anchor puts it where it is going from the first paint.
  const names = screen
    .getAllByRole("button")
    .map((button) => button.textContent)
    .filter((text) => text?.startsWith("The") || text?.startsWith("Segment #"));

  expect(names[0]).toContain("The Climb");
  expect(names[1]).toContain("Segment #3");
  expect(names[2]).toContain("The Descent");
});

test("a segment being inserted at the head opens the chain", () => {
  renderWith(
    seed({
      insertAfterSegmentId: null,
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [persistedSegment("seg-a", "The Climb", "#e8590c")],
    }),
  );

  const names = screen
    .getAllByRole("button")
    .map((button) => button.textContent)
    .filter((text) => text?.startsWith("The") || text?.startsWith("Segment #"));

  expect(names[0]).toContain("Segment #3");
  expect(names[1]).toContain("The Climb");
});

test("a segment the map is hovering lights its row", () => {
  const ui = seed({
    segments: [
      persistedSegment("seg-a", "The Climb", "#e8590c"),
      persistedSegment("seg-b", "The Descent", "#2f9e44"),
    ],
  });
  const { container } = renderWith(ui);

  expect(container.querySelectorAll("[data-map-hovered]")).toHaveLength(0);

  // The map records what the pointer entered; each row reads only whether that record
  // names it, so exactly the one row lights, the mirror of a row hover emphasizing
  // its line on the map.
  act(() => {
    ui.getState().setHoveredEntity({ id: "seg-b", kind: "segment" });
  });

  const lit = container.querySelectorAll("[data-map-hovered]");
  expect(lit).toHaveLength(1);
  expect(lit[0]?.textContent).toContain("The Descent");

  act(() => {
    ui.getState().setHoveredEntity(null);
  });

  expect(container.querySelectorAll("[data-map-hovered]")).toHaveLength(0);
});

test("a live segment matching a persisted id does NOT add a duplicate draft row", () => {
  renderWith(
    seed({
      liveSegment: persistedSegment("seg-a", "The Climb", "#e8590c"),
      segments: [persistedSegment("seg-a", "The Climb", "#e8590c")],
    }),
  );

  // The live slot mirrors the persisted segment; the list shows exactly one row.
  expect(screen.getAllByRole("button", { name: "Segment actions" })).toHaveLength(1);
});

test("an edit of an existing segment shows the live distance and ascent on its row", () => {
  renderWith(
    seed({
      // The live slot carries the same id as the persisted entry but the latest
      // routed metrics (9 km / 999 m), so the swap shows the in-flight edit on the
      // row rather than the persisted 4.2 km / 815 m.
      liveSegment: persistedSegment("seg-a", "The Climb", "#e8590c", {
        ascent: 999,
        distance: 9000,
      }),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c", { ascent: 815, distance: 4200 }),
      ],
    }),
  );

  // Exactly one row (the live segment swaps in place for the persisted entry), and
  // it renders the live metrics in the viewer's metric units. The matchers tolerate
  // the unit-format whitespace so the assertion does not couple to the exact Intl
  // spacing.
  expect(screen.getAllByRole("button", { name: "Segment actions" })).toHaveLength(1);
  expect(screen.getByText(/^9\s*km$/)).toBeTruthy();
  expect(screen.getByText(/^999\s*m$/)).toBeTruthy();

  // The stale persisted distance is gone: the row reads the live edit, not the
  // committed figure.
  expect(screen.queryByText(/^4\.2\s*km$/)).toBeNull();
});

test("an itinerary of any length has chain verbs no limit locks", async () => {
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  fireEvent.click(screen.getAllByRole("button", { name: /Segment actions/ })[0] as HTMLElement);
  const items = await screen.findAllByRole("menuitem");

  // An itinerary carries no segment ceiling, so both gaps stay live and the submenu still
  // opens onto the three verbs it gathers.
  expect(
    (items.find((entry) => itemNamed(entry, "Insert segment before")) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  expect(
    (items.find((entry) => itemNamed(entry, "Split & merge")) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test("a surface with no editor capability renders the read-only list: rows, no menus, no add", () => {
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
    readOnlyCtx,
  );

  // The same rows the editor renders: the segments still read in chain order...
  expect(screen.getByText("The Climb")).toBeTruthy();
  expect(screen.getByText("The Descent")).toBeTruthy();

  // ...but with every mutating affordance absent: no per-row actions menu and no add
  // control. The UI offers no verb the bus would deny this surface.
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: /add segment/i })).toBeNull();
});

test("an itinerary whose organization's agreement does not include Map Studio renders the read-only list", () => {
  // The editor grants "editor", and the roster says the itinerary's scope takes no itinerary
  // write: the list is the read-only one, as the begin verbs refuse that itinerary.
  const lapsed: StudioOrganizations = {
    isPersonalScope: (organizationId) => organizationId == null,
    readable: { isPending: false, options: [] },
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(["org-1"]) },
    writeRefusal: (resource, organizationId) =>
      resource === "itinerary" && organizationId === "org-1" ? "agreement" : null,
  };
  studio.value = { ctx };
  render(
    <StudioProvider
      data={{
        bus: bus,
        context: ctx,
        store: seed({ segments: [persistedSegment("seg-a", "The Climb", "#e8590c")] }),
      }}
    >
      <StudioOrganizationsProvider organizations={lapsed}>
        <MantineProvider env="test">
          <ItinerarySegmentList />
        </MantineProvider>
      </StudioOrganizationsProvider>
    </StudioProvider>,
  );

  expect(screen.getByText("The Climb")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: /add segment/i })).toBeNull();
});

/**
 * rosterWriting is a roster the host states, in which the reader holds a write role (an owner,
 * an admin or a contributor) in the organizations `writableOrgIds` names, and none elsewhere.
 */
const rosterWriting = (writableOrgIds: readonly string[]): StudioOrganizations => ({
  isPersonalScope: (organizationId) => organizationId == null,
  readable: { isPending: false, options: [] },
  writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
});

/** The editor's grant, read by `user-1`, who created the itinerary `makeItinerary` builds. */
const authorCtx = fakeStudioToolContext({
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  viewer: createStaticViewer({ getUserId: () => "user-1" }),
});

/** listUnder is the list under a roster the host states, read by `user-1`. */
const listUnder = (roster: StudioOrganizations, ui: UiStoreApi) => {
  studio.value = { ctx: authorCtx };

  return (
    <StudioProvider data={{ bus: bus, context: authorCtx, store: ui }}>
      <StudioOrganizationsProvider organizations={roster}>
        <MantineProvider env="test">
          <ItinerarySegmentList />
        </MantineProvider>
      </StudioOrganizationsProvider>
    </StudioProvider>
  );
};

/** offersEdits reads whether the list offers its edits: a row's actions menu and the add. */
const offersEdits = (): boolean =>
  screen.queryByRole("button", { name: "Segment actions" }) !== null &&
  screen.queryByRole("button", { name: /add segment/i }) !== null;

/** The open itinerary of `org-1`, with one saved segment. */
const oneSegment = () => seed({ segments: [persistedSegment("seg-a", "The Climb", "#e8590c")] });

test("a member whose role in the owning organization reads only renders the read-only list", () => {
  // A write role in another organization changes nothing.
  render(listUnder(rosterWriting(["org-other"]), oneSegment()));

  expect(screen.getByText("The Climb")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: /add segment/i })).toBeNull();
});

test("a member who holds a write role in the owning organization renders the editor list", () => {
  render(listUnder(rosterWriting(["org-1"]), oneSegment()));

  expect(offersEdits()).toBe(true);
});

test("a personal itinerary is edited by its author and read by anyone else", () => {
  const personal = (createdById: string) => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary({
      ...makeItinerary([persistedSegment("seg-a", "The Climb", "#e8590c")]),
      created_by: { id: createdById },
      organization_id: null,
    });

    return ui;
  };

  const view = render(listUnder(rosterWriting([]), personal("user-1")));
  expect(offersEdits()).toBe(true);

  view.unmount();
  render(listUnder(rosterWriting(["org-1"]), personal("user-2")));
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
});

test("a role that changes shows or hides the edits at the next render", () => {
  const ui = oneSegment();
  const view = render(listUnder(rosterWriting([]), ui));
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();

  // Promoted to contributor: the host reads the memberships again and states a new roster.
  view.rerender(listUnder(rosterWriting(["org-1"]), ui));
  expect(offersEdits()).toBe(true);

  // Demoted to viewer: the edits go as the role does.
  view.rerender(listUnder(rosterWriting([]), ui));
  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
});

test("a read-only segment row is inert: its name is not a button and a click dispatches nothing", () => {
  renderWith(seed({ segments: [persistedSegment("seg-a", "The Climb", "#e8590c")] }), readOnlyCtx);
  dispatch.mockClear();

  // The name is plain display content, not a focusable button, so there is no
  // begin-edit and no rename to reach.
  const name = screen.getByText("The Climb");
  expect(name.closest("button")).toBeNull();

  fireEvent.click(name);

  expect(dispatch).not.toHaveBeenCalled();
});

test("hovering a read-only segment row still emphasizes it on the map (a granted view verb)", () => {
  renderWith(seed({ segments: [persistedSegment("seg-a", "The Climb", "#e8590c")] }), readOnlyCtx);
  dispatch.mockClear();

  // emphasis.set is a VIEW verb the read-only surface DOES grant, so the row keeps the
  // editor's hover seam: hovering focuses just this segment on the map...
  const row = screen.getByText("The Climb").closest("div[data-readonly]");
  expect(row).toBeTruthy();

  fireEvent.mouseEnter(row as HTMLElement);
  expect(dispatch).toHaveBeenCalledWith(readOnlyCtx, "studio.itinerary.emphasis.set", {
    id: "seg-a",
    mode: "segment",
  });

  // ...and leaving returns emphasis to the parent itinerary.
  fireEvent.mouseLeave(row as HTMLElement);
  expect(dispatch).toHaveBeenCalledWith(readOnlyCtx, "studio.itinerary.emphasis.set", {
    id: ITINERARY_ID,
    mode: "itinerary",
  });
});

/** segmentGroup builds a persisted group the read-only list collapses a run into. */
const segmentGroup = (id: string, name: string, color: string): ItinerarySegmentGroup => ({
  color,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  id,
  itinerary_id: ITINERARY_ID,
  name,
  revision: 1,
  speed: null,
});

test("the read-only list renders a group as ONE row, summing its members' distance", () => {
  const first = { ...persistedSegment("seg-a", "The Climb", "#e8590c"), group_id: "grp-1" };
  const second = { ...persistedSegment("seg-b", "The Descent", "#2f9e44"), group_id: "grp-1" };

  renderWith(
    seed({
      groups: [segmentGroup("grp-1", "Day 1", "#1971c2")],
      segments: [
        first as ItinerarySegment,
        second as ItinerarySegment,
        persistedSegment("seg-c", "The Return", "#1971c2"),
      ],
    }),
    readOnlyCtx,
  );

  // A visitor has nothing to disambiguate, so the run reads as the single leg it is
  // meant to be (the group's own name over its members' summed 4.2 km + 4.2 km),
  // matching the elevation profile and the published map exactly.
  expect(screen.getByText("Day 1")).toBeTruthy();
  expect(screen.queryByText("The Climb")).toBeNull();
  expect(screen.queryByText("The Descent")).toBeNull();
  expect(screen.getByText(/^8\.4\s*km$/)).toBeTruthy();

  // An ungrouped segment is left exactly as it was, by name and by metrics.
  expect(screen.getByText("The Return")).toBeTruthy();
  expect(screen.getByText(/^4\.2\s*km$/)).toBeTruthy();

  // Two rows where the chain carries three segments, and the header counts what is
  // shown rather than what the chain holds.
  expect(screen.getByText("2")).toBeTruthy();
});

test("hovering a read-only group row emphasizes every member on the map", () => {
  const first = { ...persistedSegment("seg-a", "The Climb", "#e8590c"), group_id: "grp-1" };
  const second = { ...persistedSegment("seg-b", "The Descent", "#2f9e44"), group_id: "grp-1" };

  renderWith(
    seed({
      groups: [segmentGroup("grp-1", "Day 1", "#1971c2")],
      segments: [first as ItinerarySegment, second as ItinerarySegment],
    }),
    readOnlyCtx,
  );
  dispatch.mockClear();

  // The row's own id is the group's synthetic one, which matches no feature on the
  // map: sending it would dim the whole itinerary. The members' real ids are what
  // the hover asks for, so the map's vocabulary stays segment ids.
  const row = screen.getByText("Day 1").closest("div[data-readonly]");
  fireEvent.mouseEnter(row as HTMLElement);

  expect(dispatch).toHaveBeenCalledWith(readOnlyCtx, "studio.itinerary.emphasis.set", {
    ids: ["seg-a", "seg-b"],
    mode: "segments",
  });
});

test("an itinerary of any length shows a bare count and an enabled add control", () => {
  // An itinerary carries no segment ceiling, so the header names no "/Y" ceiling and the add
  // control never disables on the segment count.

  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // The header shows the plain count with no cap, and the add control stays enabled and
  // free of the cap tooltip.
  expect(screen.getByText("2")).toBeTruthy();
  expect(screen.queryByText("2/2")).toBeNull();

  const add = screen.getByRole("button", { name: /add segment/i });
  expect(add.hasAttribute("disabled")).toBe(false);
  expect(tooltipSpy).not.toHaveBeenCalledWith(
    expect.objectContaining({ label: "Up to 2 segments per itinerary." }),
  );
});

/**
 * seamControls returns the gutter control containers in chain order (one per
 * gutter), so a test counts gutters and reads each one's pills without depending on
 * the CSS module's hashed class name beyond its stable stem.
 */
const seamControls = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>(".mtya-segment-seam-controls"));

/**
 * seamMergePill / seamInsertPill reach a gutter's two controls by WHAT they are rather
 * than by where they sit: the merge verb hangs inside the `data-merge` surface the
 * section's stylesheet lights the two operand rows off. Only the one test that asserts
 * the gutter's order encodes position.
 */
const seamMergePill = (seam: HTMLElement | undefined) => seam?.querySelector("[data-merge] button");

const seamInsertPill = (seam: HTMLElement | undefined) =>
  Array.from(seam?.querySelectorAll("button") ?? []).find(
    (button) => button.closest("[data-merge]") === null,
  );

test("a gutter sits above every row, and the gap below the last row belongs to the add control", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
        persistedSegment("seg-c", "The Return", "#1971c2"),
      ],
    }),
  );

  // Three rows, three gutters: one above each. The trailing gap is the add control's,
  // which carries the engine picker and the ceiling's gate a bare gutter cannot.
  expect(seamControls(container)).toHaveLength(3);
  expect(screen.getByRole("button", { name: /add segment/i })).toBeTruthy();
});

test("a gutter always offers insert, and offers merge wherever a row sits above it", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const [head, between] = seamControls(container);
  // The head gutter has no row above it, so there is nothing to merge: only the
  // insert-before-the-first pill.
  expect(head?.querySelectorAll("button")).toHaveLength(1);
  // The gutter between two same-engine, unlocked rows offers both.
  expect(between?.querySelectorAll("button")).toHaveLength(2);
  expect(tooltipSpy).toHaveBeenCalledWith(
    expect.objectContaining({ label: "Insert a segment here" }),
  );
  expect(tooltipSpy).toHaveBeenCalledWith(
    expect.objectContaining({ label: "Merge these two segments" }),
  );
});

test("a gutter keeps its merge pill across two engines, disabled with the engine reason", () => {
  const freehand = { ...persistedSegment("seg-b", "The Descent", "#2f9e44"), mode: "linestring" };
  const { container } = renderWith(
    seed({
      segments: [persistedSegment("seg-a", "The Climb", "#e8590c"), freehand as ItinerarySegment],
    }),
  );

  // The backend refuses a mixed-engine merge. Dropping the pill would read as a
  // missing feature, so it stays and names the rule where the user reaches for it.
  expect(seamMergePill(seamControls(container)[1])?.hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      label: "Only neighboring segments using the same engine can be merged.",
    }),
  );
});

test("a gutter keeps its merge pill across a group boundary, disabled with the group reason", () => {
  const grouped = { ...persistedSegment("seg-a", "The Climb", "#e8590c"), group_id: "grp-1" };
  const { container } = renderWith(
    seed({
      segments: [grouped as ItinerarySegment, persistedSegment("seg-b", "The Descent", "#2f9e44")],
    }),
  );

  // A group is a display run over a contiguous stretch, so fusing across its edge
  // would silently move ground in or out of it: the server refuses the pair, and
  // the gutter says so rather than round-tripping to a raw error.
  expect(seamMergePill(seamControls(container)[1])?.hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      label:
        "Only neighboring segments in the same group can be merged. Remove one from its group first.",
    }),
  );
});

test("a gutter keeps its merge pill when a peer holds either row, disabled with the lock reason", () => {
  const ui = seed({
    segments: [
      persistedSegment("seg-a", "The Climb", "#e8590c"),
      persistedSegment("seg-b", "The Descent", "#2f9e44"),
    ],
  });
  ui.getState().collabSetLock(
    { id: ITINERARY_ID, kind: "itineraries" },
    "segment",
    "seg-b",
    "peer-1",
  );

  const { container } = renderWith(ui);

  expect(seamMergePill(seamControls(container)[1])?.hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith(
    expect.objectContaining({ label: "Someone else is editing one of these two segments." }),
  );
});

test("the gutter controls are a pointer accelerator, out of the a11y tree and out of the tab order", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // Every verb the gutter offers is already in the row's kebab, and each row already
  // contributes three tab stops, so the gutter adds none.
  for (const controls of seamControls(container)) {
    expect(controls.closest("[aria-hidden]")).not.toBeNull();
    for (const button of controls.querySelectorAll("button")) {
      expect(button.getAttribute("tabindex")).toBe("-1");
    }
  }
});

test("the lock is read once per ROW, and never per gutter", () => {
  const store = seed({
    segments: [
      persistedSegment("seg-a", "The Climb", "#e8590c"),
      persistedSegment("seg-b", "The Descent", "#2f9e44"),
      persistedSegment("seg-c", "The Return", "#1971c2"),
    ],
  });
  store
    .getState()
    .collabSetLock({ id: ITINERARY_ID, kind: "itineraries" }, "segment", "seg-b", "u2");
  renderWith(store);

  // Three rows, three reads, and none for the three gutters between them. The list folds the
  // itinerary's whole lock map into the merge model in ONE subscription, so a long chain does
  // not pay two per entry and re-run all of them on every peer-lock frame. The row's own read is
  // what decides whether IT is inert, which is the one question the fold does not answer for it.
  expect(peerLockHolderSpy).toHaveBeenCalledTimes(3);

  // The honesty half: a count with no effect would pass while every row stayed interactive. The
  // held row is inert, which is what proves the read reached it.
  expect(screen.getByRole("button", { name: /^Segment actions \(/ }).hasAttribute("disabled")).toBe(
    true,
  );
});

test("a gutter's insert anchors on the row above it, and the head gutter anchors at the start", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const [head, between] = seamControls(container);
  fireEvent.click(seamInsertPill(head) as HTMLElement);
  expect(dispatch).toHaveBeenLastCalledWith(
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: null, itineraryId: ITINERARY_ID }),
  );

  fireEvent.click(seamInsertPill(between) as HTMLElement);
  expect(dispatch).toHaveBeenLastCalledWith(
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: "seg-a" }),
  );
});

test("a gutter's merge folds the row ABOVE it into the row below", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  fireEvent.click(seamMergePill(seamControls(container)[1]) as HTMLElement);

  // Merge is always with the NEXT segment, so the gutter between rows i and i+1
  // dispatches it on segment i.
  expect(dispatch).toHaveBeenLastCalledWith("studio.itinerary.segment.merge", {
    itineraryId: ITINERARY_ID,
    segmentId: "seg-a",
  });
});

test("a gutter leads with merge and follows with insert", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // Merge acts on the two rows already either side of the gutter, so it reads first,
  // closest to the chain it rewrites; the additive verb takes the outer edge.
  const [first, second] = Array.from(seamControls(container)[1]?.querySelectorAll("button") ?? []);
  expect(first?.closest("[data-merge]")).not.toBeNull();
  expect(second?.closest("[data-merge]")).toBeNull();
});

test("reaching for a gutter's merge lights BOTH its segments on the map", () => {
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // The two rows highlight from the section's stylesheet; the two LINES need the
  // emphasis verb, which is imperative on the map client, so previewing re-renders
  // neither the list nor any memoized row.
  const surface = seamControls(container)[1]?.querySelector("[data-merge]") as HTMLElement;
  fireEvent.mouseEnter(surface);
  expect(dispatch).toHaveBeenLastCalledWith("studio.itinerary.emphasis.set", {
    ids: ["seg-a", "seg-b"],
    mode: "segments",
  });

  // Leaving returns the map to the whole itinerary, exactly where a row's own
  // mouseleave puts it.
  fireEvent.mouseLeave(surface);
  expect(dispatch).toHaveBeenLastCalledWith("studio.itinerary.emphasis.set", {
    id: ITINERARY_ID,
    mode: "itinerary",
  });
});

/**
 * rowInsertBefore returns the "Insert segment before" item of an already-open row
 * menu. Adding a segment beside this one is a first-class row verb, so it sits at the
 * top level rather than behind a submenu.
 */
const rowInsertBefore = async (): Promise<HTMLElement> =>
  screen.findByText("Insert segment before");

test("a mid-chain row's insert-before anchors on the row above it, not on the head", async () => {
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  // Inserting before row N IS inserting after row N-1, so every row offers both
  // directions and the second row's "before" lands in the gap under the first,
  // not at the head of the chain, which is only the first row's "before".
  const menus = screen.getAllByRole("button", { name: "Segment actions" });
  fireEvent.click(menus[1] as HTMLElement);
  fireEvent.click(await rowInsertBefore());

  expect(dispatch).toHaveBeenLastCalledWith(
    expect.anything(),
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: "seg-a", itineraryId: ITINERARY_ID }),
  );
});

test("the head row's insert-before still anchors at the start of the chain", async () => {
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const menus = screen.getAllByRole("button", { name: "Segment actions" });
  fireEvent.click(menus[0] as HTMLElement);
  fireEvent.click(await rowInsertBefore());

  expect(dispatch).toHaveBeenLastCalledWith(
    expect.anything(),
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: null }),
  );
});

test("a row's insert opens in the engine the activity offers, whatever the segment was drawn in", async () => {
  // The activity is routed only, and the row's segment is a line kept from an import: a draw
  // opened in the segment's own engine is one the activity does not offer.
  catalog.value = directionsOnlyCatalog;
  renderWith(
    seed({
      segments: [
        { ...persistedSegment("seg-a", "The Climb", "#e8590c"), mode: "linestring" },
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const menus = screen.getAllByRole("button", { name: "Segment actions" });
  fireEvent.click(menus[0] as HTMLElement);
  fireEvent.click(await screen.findByText("Insert segment after"));

  expect(dispatch).toHaveBeenLastCalledWith(
    expect.anything(),
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: "seg-a", mode: "directions" }),
  );
});

test("an activity no engine serves offers no insert in a row's menu", async () => {
  // Nothing can be drawn for the activity, so a row offers neither gap: the gutter and the add
  // control stand down on the same answer.
  catalog.value = noEngineCatalog;
  renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const menus = screen.getAllByRole("button", { name: "Segment actions" });
  fireEvent.click(menus[0] as HTMLElement);
  expect(await screen.findByText("Delete segment")).not.toBeNull();
  expect(screen.queryByText("Insert segment after")).toBeNull();
  expect(screen.queryByText("Insert segment before")).toBeNull();
});

test("a row's insert keeps the segment's own engine where the activity offers both", async () => {
  catalog.value = bothEngineCatalog;
  renderWith(
    seed({
      segments: [
        { ...persistedSegment("seg-a", "The Climb", "#e8590c"), mode: "linestring" },
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const menus = screen.getAllByRole("button", { name: "Segment actions" });
  fireEvent.click(menus[0] as HTMLElement);
  fireEvent.click(await screen.findByText("Insert segment after"));

  expect(dispatch).toHaveBeenLastCalledWith(
    expect.anything(),
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: "seg-a", mode: "linestring" }),
  );
});

test("the gutters stand down while a geometry session owns the map", () => {
  const { container } = renderWith(
    seed({
      liveSegment: persistedSegment("seg-a", "The Climb", "#e8590c"),
      segments: [persistedSegment("seg-a", "The Climb", "#e8590c")],
    }),
  );

  // A gutter is an entry point into a NEW edit, so it disappears for the duration of
  // an open one: the same posture the add control takes.
  expect(seamControls(container)).toHaveLength(0);
});

test("an activity no engine serves offers no add control and no insert", () => {
  // The catalog gives the activity neither engine, so nothing can be drawn for it: the foot
  // holds no add control and a gutter keeps its merge and drops its insert.
  catalog.value = noEngineCatalog;
  const { container } = renderWith(
    seed({
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  expect(screen.queryByRole("button", { name: /add segment/i })).toBeNull();

  const [head, between] = seamControls(container);
  expect(head?.querySelectorAll("button")).toHaveLength(0);
  expect(seamMergePill(between)).toBeTruthy();
  expect(seamInsertPill(between)).toBeUndefined();
  expect(tooltipSpy).not.toHaveBeenCalledWith(
    expect.objectContaining({ label: "Insert a segment here" }),
  );
});

test("an empty itinerary of an activity no engine serves says nothing can be drawn for it", () => {
  // The neutral explainer invites a draw the list offers no control for, so the empty state
  // states the reason in its place.
  catalog.value = noEngineCatalog;
  renderWith(seed());

  expect(screen.getByText("No segments yet")).toBeTruthy();
  expect(screen.getByText("No segment can be drawn for this activity.")).toBeTruthy();
  expect(screen.queryByText(/A segment is a routed or drawn portion/)).toBeNull();
  expect(screen.queryByRole("button", { name: /add segment/i })).toBeNull();
});

test("the sentence for an activity no engine serves is the bundle's in French", () => {
  catalog.value = noEngineCatalog;
  studio.value = { ctx };
  render(
    <StudioProvider
      data={{ bus: bus, context: ctx, store: seed() }}
      i18n={{ language: "fr", studioTranslations }}
    >
      <MantineProvider env="test">
        <ItinerarySegmentList />
      </MantineProvider>
    </StudioProvider>,
  );

  expect(screen.getByText("Aucun segment ne peut être tracé pour cette activité.")).toBeTruthy();
});

test("an activity the catalog has not resolved keeps the neutral explainer", () => {
  // No catalog entry is no answer yet, and never an activity nothing can be drawn for.
  catalog.value = [];
  renderWith(seed());

  expect(screen.getByText(/A segment is a routed or drawn portion/)).toBeTruthy();
  expect(screen.queryByText("No segment can be drawn for this activity.")).toBeNull();
});

test("a refused group verb raises the shared alert under the group's own sentence", async () => {
  // The list hears a group verb's refusal as it hears a chain verb's, and words it from the
  // group's section of the bundle. The chip of a run opens its group's form.
  const first = { ...persistedSegment("seg-a", "The Climb", "#e8590c"), group_id: "grp-1" };
  const second = { ...persistedSegment("seg-b", "The Descent", "#2f9e44"), group_id: "grp-1" };
  // The group verb arrives through the studio's own dispatch, recorded as `(name, input)`.
  dispatch.mockImplementation(async (...call: unknown[]) =>
    call[0] === "studio.itinerary.group.modal.open"
      ? ({ code: "draft-open", error: "a draft is open", ok: false } as never)
      : { ok: true as const, summary: "" },
  );
  renderWith(
    seed({
      groups: [segmentGroup("grp-1", "Day 1", "#1971c2")],
      segments: [first as ItinerarySegment, second as ItinerarySegment],
    }),
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Day 1" }));
  });

  // The reporter's own dispatch is the hook's, which this suite stands in for by name and input.
  expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
    level: "error",
    message: "This group could not be opened. Save or discard the proposal you're reviewing first.",
  });
  dispatch.mockReset();
  dispatch.mockResolvedValue({ ok: true as const, summary: "" });
});

test("the sentence a refused group verb is reported under is the bundle's in French", async () => {
  const first = { ...persistedSegment("seg-a", "The Climb", "#e8590c"), group_id: "grp-1" };
  const second = { ...persistedSegment("seg-b", "The Descent", "#2f9e44"), group_id: "grp-1" };
  // The group verb arrives through the studio's own dispatch, recorded as `(name, input)`.
  dispatch.mockImplementation(async (...call: unknown[]) =>
    call[0] === "studio.itinerary.group.modal.open"
      ? ({ code: "draft-open", error: "a draft is open", ok: false } as never)
      : { ok: true as const, summary: "" },
  );
  studio.value = { ctx };
  const ui = seed({
    groups: [segmentGroup("grp-1", "Day 1", "#1971c2")],
    segments: [first as ItinerarySegment, second as ItinerarySegment],
  });
  render(
    <StudioProvider
      data={{ bus: bus, context: ctx, store: ui }}
      i18n={{ language: "fr", studioTranslations }}
    >
      <MantineProvider env="test">
        <ItinerarySegmentList />
      </MantineProvider>
    </StudioProvider>,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Day 1" }));
  });

  // The group's own sentence, then the refusal's, both from the French bundle.
  expect(dispatch).toHaveBeenCalledWith("studio.alert.show", {
    level: "error",
    message:
      "Ce groupe n'a pas pu être ouvert. Enregistrez ou abandonnez d'abord la proposition en cours.",
  });
  dispatch.mockReset();
  dispatch.mockResolvedValue({ ok: true as const, summary: "" });
});

test("a draft anchored on the tail renders as the append it is", async () => {
  // The add control opens an append as an insert after the tail, so the session carries the
  // tail as its anchor. The list reads it as the from-scratch draw it is: the draft is the last
  // row, the real tail keeps its Delete, and no gutter offers a merge across the draft.
  const { container } = renderWith(
    seed({
      insertAfterSegmentId: "seg-b",
      liveSegment: persistedSegment("seg-live", "Segment #3", "#e8590c"),
      segments: [
        persistedSegment("seg-a", "The Climb", "#e8590c"),
        persistedSegment("seg-b", "The Descent", "#2f9e44"),
      ],
    }),
  );

  const names = Array.from(container.querySelectorAll("[data-seam] + *")).map(
    (row) => row.textContent ?? "",
  );
  expect(names).toHaveLength(3);
  expect(names[0]).toContain("The Climb");
  expect(names[1]).toContain("The Descent");
  expect(names[2]).toContain("Segment #3");

  const triggers = screen.getAllByRole("button", { name: /Segment actions/ });
  expect(triggers[2]?.hasAttribute("disabled")).toBe(true);
  fireEvent.click(triggers[1] as HTMLElement);
  const items = await screen.findAllByRole("menuitem");
  const remove = items.find((item) => itemNamed(item, "Delete segment"));
  expect((remove as HTMLButtonElement).disabled).toBe(false);

  // The session owns the add control's place for as long as it is open.
  expect(screen.queryByRole("button", { name: /add segment/i })).toBeNull();
});

/** A viewer holding `publish`, a member of an organization whose agreement has Map Publishing. */
const publishingCtx = fakeStudioToolContext({
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  viewer: createStaticViewer({ hasEntitlement: (entitlement) => entitlement === "publish" }),
});

test("a viewer holding publish is offered a segment's download, opened scoped to that segment", async () => {
  renderWith(seed({ segments: [persistedSegment("seg-a", "Approach", "#1971c2")] }), publishingCtx);

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Download segment" }));

  // The export dialog the itinerary menu opens, pre-scoped to the segment.
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.export.open", {
    itineraryId: ITINERARY_ID,
    segmentId: "seg-a",
  });
});

test("a viewer without publish is offered no segment download", async () => {
  // Downloading is a Map Publishing act: an organization whose agreement does not include it
  // keeps every other verb of the row.
  renderWith(seed({ segments: [persistedSegment("seg-a", "Approach", "#1971c2")] }));

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  expect(labels).not.toContain("Download segment");
  expect(labels).toContain("Rename segment");
});

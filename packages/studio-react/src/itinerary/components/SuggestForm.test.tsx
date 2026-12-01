// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Itinerary } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore, type ItineraryDraft, type UiStoreApi } from "@mountaya/studio";

import { makeItinerary } from "../../testing/itinerary.js";
import { viewerWith, WithViewer } from "../../testing/viewer.js";

// The listing hook is the data family's, so the override sits on the package that owns it;
// anywhere else it would name nothing, and the real hook would run.
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    // The itinerary-limit gate (via useItineraryUsage) reads the itinerary listing; the
    // mutable holder defaults empty so the surface stays under the cap until a test
    // pushes it to one.
    useItineraries: () => ({
      data: listedItineraries,
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
    }),
  };
});

// ONE override per specifier. Two `vi.mock` calls on the same module keep only the LAST,
// so a suite that grows a second silently loses whatever the first was standing in for.
//
// PARTIAL: each mock spreads the real module and replaces one hook, since the surfaces here
// read the module's other exports too and a full replacement would leave them undefined.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/organizations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/organizations.js")>()),
  // A PARTIAL override: the module's other exports stay real, and a full replacement would
  // leave them undefined. Only the roster is stood in, and it is the WHOLE roster rather than
  // its writable half, because that is the shape the seam answers.
  useStudioOrganizations: () => ({
    isPersonalScope: (id: string | null | undefined) => id == null,
    readable: { isPending: false, options: [] },
    writable: {
      defaultOrganizationId: "org-root",
      options: [
        { id: "org-root", label: "Personal", role: null },
        { id: "org-team", label: "Team Alpine", role: "owner" as const },
      ],
      writableOrgIds: new Set<string>(["org-root", "org-team"]),
    },
  }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => [
    {
      children: [
        {
          capabilities: {
            analysis: true,
            default_speed: 5,
            directions: true,
            linestring: true,
          },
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
  ],
}));

// The itinerary-limit gate (via useItineraryUsage → useItineraries) reads a mutable
// holder so a test can push the reader to the limit and assert the Suggest button gates.
let listedItineraries: Itinerary[] = [];

/**
 * The itinerary limit these suites render against. Stated rather than implied by an agreement,
 * because the viewer fixture defaults to no ceiling: a gate that turns on a number has to
 * name the number it turns on.
 */
const ITINERARY_CAP = 2;

/** itinerariesOf builds `count` minimal itineraries, as the listing the limit gate counts holds them. */
const itinerariesOf = (count: number): Itinerary[] =>
  Array.from({ length: count }, (_unused, index) =>
    makeItinerary({ id: `it-${index}`, name: `Itinerary ${index}` }),
  );

const { SuggestForm } = await import("./SuggestForm.js");

// The studio's own dispatch as the form calls it: the verb, then its input.
const dispatch = vi.fn(async (_name: string, _input?: unknown) => ({
  ok: true as const,
  summary: "",
}));

/**
 * seed builds a UI store with an open suggest session, applying the provided
 * overrides through the store's own suggest setters so the session shape matches
 * the production seed. The activity defaults to the catalog activity so the
 * seed-once effect does not fight the test's intent unless an override clears it.
 */
const seed = (
  options: {
    activityId?: string | null;
    distanceMeters?: number;
    routeType?: "loop" | "point_to_point";
    start?: [number, number] | null;
    end?: [number, number] | null;
  } = {},
): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().openSuggest();
  ui.getState().setSuggestActivity(
    options.activityId === undefined ? "activity-hike" : options.activityId,
  );

  if (options.routeType) {
    ui.getState().setSuggestRouteType(options.routeType);
  }

  if (options.distanceMeters !== undefined) {
    ui.getState().setSuggestDistance(options.distanceMeters);
  }

  if (options.start !== undefined) {
    ui.getState().setSuggestStart(options.start);
  }

  if (options.end !== undefined) {
    ui.getState().setSuggestEnd(options.end);
  }

  return ui;
};

/**
 * draftSegment builds one draft directions segment carrying both candidates, so the
 * DraftEntityList row renders. Cast through the draft segment shape the editor reads.
 */
const draftSegment = (id: string, name: string): ItineraryDraft["segments"][number] => ({
  color: "#1c7ed6",
  directions: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: 12000,
    duration: 5400,
    elevation: null,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45, 1000],
            [6.1, 45.1, 1100],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "directions",
  },
  id,
  linestring: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: 12000,
    duration: 5400,
    elevation: null,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45, 1000],
            [6.1, 45.1, 1100],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "linestring",
  },
  mode: "directions",
  name,
  recommendationReason: null,
  snapLocked: false,
  speed: null,
});

/**
 * seedWithDraft opens a suggest session and seeds a started-from draft + name on it
 * through the store's own suggest setters: the unified panel's staging step takes the
 * draft over, so a test can assert SuggestForm stays generation-only even with a draft
 * present.
 */
const seedWithDraft = (): UiStoreApi => {
  const ui = seed({ start: [6, 45] });
  ui.getState().setSuggestDraft({
    activityId: "activity-hike",
    segments: [draftSegment("0", "First Leg")],
    waypoints: [],
  });
  ui.getState().setSuggestName("Wild Trail");

  return ui;
};

/**
 * candidateFixtures builds n unkept candidates for the seeds 1..n, the minimum the
 * results list + the footer affordances read.
 */
const candidateFixtures = (count: number) =>
  Array.from({ length: count }, (_unused, index) => index + 1).map((seedValue) => ({
    analysis: {
      slopeInfo: [],
      speedInfo: [],
      surfaceInfo: [],
      trailDifficultyInfo: [],
      wayTypeInfo: [],
    },
    ascentMeters: 100,
    color: "#fa5252",
    descentMeters: 100,
    distanceMeters: 10000,
    durationSeconds: 7200,
    elevation: {
      altitudeMax: 0,
      altitudeMin: 0,
      ascent: 100,
      descent: 100,
      gradientMax: 0,
      gradientMin: 0,
    },
    geometry: { coordinates: [], type: "MultiLineString" as const },
    kept: false,
    seed: seedValue,
    summary: "",
  }));

/**
 * landCandidates lands two candidates on an open session through the store's own
 * suggest setter, so the results list renders its rows + the Start-from affordances.
 */
const landCandidates = (ui: UiStoreApi): void => {
  ui.getState().setSuggestionCandidates(candidateFixtures(2), [1, 2]);
};

/**
 * landExhausted lands a partial batch (fewer than the target count) marked exhausted
 * (the data API came back short, so there are no more distinct routes for the
 * current constraints), so the form surfaces its no-more-suggestions nudge.
 */
const landExhausted = (ui: UiStoreApi): void => {
  ui.getState().setSuggestionCandidates(candidateFixtures(2), [1, 2], true);
};

/** One viewer for every tree of a case, so rendering the form again keeps its seams. */
const cappedViewer = viewerWith({ limits: { itineraries: ITINERARY_CAP } });

const formTree = (ui: UiStoreApi) => (
  <WithViewer store={ui} viewer={cappedViewer}>
    <MantineProvider>
      <MountayaElementsProvider>
        <SuggestForm />
      </MountayaElementsProvider>
    </MantineProvider>
  </WithViewer>
);

const renderWith = (ui: UiStoreApi) => {
  return render(formTree(ui));
};

beforeEach(() => {
  dispatch.mockClear();
  listedItineraries = [];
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
  cleanup();
  vi.unstubAllGlobals();
});

test("renders nothing when no suggest session is open", () => {
  const ui = createUiStore();
  const { container } = render(
    <WithViewer store={ui} viewer={viewerWith({ limits: { itineraries: ITINERARY_CAP } })}>
      <MantineProvider>
        <MountayaElementsProvider>
          <SuggestForm />
        </MountayaElementsProvider>
      </MantineProvider>
    </WithViewer>,
  );

  expect(container.querySelector("button")).toBeNull();
});

test("Generate is disabled until a start point is set", () => {
  // A fresh session seeds an activity + a default distance, so the only missing
  // gate input on a loop is the start point, and Generate stays disabled without it.
  renderWith(seed({ start: null }));

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test("Generate enables once the activity, distance, and start are set for a loop", () => {
  renderWith(seed({ distanceMeters: 12000, start: [6, 45] }));

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test("a point-to-point route keeps Generate disabled until the end point is also set", () => {
  // The start + distance are set but the route is point-to-point with no end: the
  // gate still fails, so Generate stays disabled.
  const { rerender } = renderWith(
    seed({ distanceMeters: 12000, end: null, routeType: "point_to_point", start: [6, 45] }),
  );

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(true);

  // Setting the end point satisfies the gate.
  const ready = seed({
    distanceMeters: 12000,
    end: [6.5, 45.5],
    routeType: "point_to_point",
    start: [6, 45],
  });
  rerender(
    <WithViewer store={ready} viewer={viewerWith({ limits: { itineraries: ITINERARY_CAP } })}>
      <MantineProvider>
        <MountayaElementsProvider>
          <SuggestForm />
        </MountayaElementsProvider>
      </MantineProvider>
    </WithViewer>,
  );

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test("the end point field shows only for a point-to-point route", () => {
  // A loop has no distinct end, so only the start field renders.
  const { rerender } = renderWith(seed({ routeType: "loop" }));
  expect(screen.queryByText("End point")).toBeNull();
  expect(screen.getByText("Start point")).toBeTruthy();

  // Switching to point-to-point reveals the end field.
  const p2p = seed({ routeType: "point_to_point" });
  rerender(
    <WithViewer store={p2p} viewer={viewerWith({ limits: { itineraries: ITINERARY_CAP } })}>
      <MantineProvider>
        <MountayaElementsProvider>
          <SuggestForm />
        </MountayaElementsProvider>
      </MantineProvider>
    </WithViewer>,
  );

  expect(screen.getByText("End point")).toBeTruthy();
});

test("clicking Generate dispatches the generate tool", () => {
  renderWith(seed({ distanceMeters: 12000, start: [6, 45] }));

  fireEvent.click(screen.getByRole("button", { name: "Suggest itineraries" }));
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.suggest.generate", {});
});

test("switching the route type dispatches setRouteType", () => {
  renderWith(seed({ routeType: "loop" }));

  // The SegmentedControl renders both options; clicking point-to-point dispatches
  // the route-type setter with the parsed enum value.
  fireEvent.click(screen.getByText("Point to point"));
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.suggest.setRouteType", {
    routeType: "point_to_point",
  });
});

/** The activities the form asked the session to take, in order. */
const seededActivities = (): unknown[] =>
  dispatch.mock.calls
    .filter((call) => call[0] === "studio.itinerary.suggest.setActivity")
    .map((call) => call[1]);

test("a session with no activity is seeded once with the catalog's first", () => {
  const ui = seed({ activityId: null });
  const view = renderWith(ui);

  // The spy stands in for the bus, so the session still reads no activity at the next render:
  // the seed is the form's to make once, and a clear back to none is the reader's.
  view.rerender(formTree(ui));

  expect(seededActivities()).toEqual([{ activityId: "activity-hike" }]);
});

test("a second session met by the mounted form is seeded in its turn", () => {
  const ui = seed({ activityId: null });
  renderWith(ui);

  // The form stays mounted with no session, and the suggest surface opened again seeds another.
  act(() => {
    ui.getState().closeSuggest();
  });
  act(() => {
    ui.getState().openSuggest();
  });

  expect(seededActivities()).toEqual([
    { activityId: "activity-hike" },
    { activityId: "activity-hike" },
  ]);
});

test("a start point still to be picked reads as positioning, and its button is held", () => {
  renderWith(seed({ start: null }));

  // The session opens with the start pick armed, which the store's open decides and its own
  // suite holds. What the form owes that state is the field: it reads "Positioning…" and is
  // disabled while the map waits for the click that sets the start.
  const startButton = screen.getByRole("button", { name: "Positioning…" }) as HTMLButtonElement;
  expect(startButton.disabled).toBe(true);
});

test("the back affordance discards the whole suggest session", () => {
  renderWith(seed());

  fireEvent.click(screen.getByRole("button", { name: "Back to itineraries" }));
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.suggest.discard", {});
});

test("the route-type control sits after the speed input and before the start point", () => {
  renderWith(seed({ start: [6, 45] }));

  // The field order: Activity → Distance → Ascent → Speed → Route shape → Start. The
  // shape control reads as the thing that reveals the end point, so it belongs
  // beside the points. Assert the DOM order of the field labels.
  const speed = screen.getByText("Speed");
  const routeShape = screen.getByText("Route shape");
  const start = screen.getByText("Start point");

  // Route shape comes AFTER speed and BEFORE the start point in document order.
  expect(speed.compareDocumentPosition(routeShape) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(routeShape.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the suggest button reads the plain verb when nothing is kept", () => {
  // A fresh session with no candidates kept: the button carries the plain
  // "Suggest itineraries" verb (no keep/fresh math until a candidate is kept).
  renderWith(seed({ start: [6, 45] }));

  expect(screen.getByRole("button", { name: "Suggest itineraries" })).toBeTruthy();
});

test("the suggest button spells out kept + fresh once candidates are kept", () => {
  const ui = seed({ start: [6, 45] });
  // Land five candidates, then keep one: the button label switches to the keep/fresh
  // math: one kept, four freshly drawn to refill the batch of five.
  ui.getState().setSuggestionCandidates(
    [1, 2, 3, 4, 5].map((seedValue) => ({
      analysis: {
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      ascentMeters: 100,
      color: "#fa5252",
      descentMeters: 100,
      distanceMeters: 10000,
      durationSeconds: 7200,
      elevation: {
        altitudeMax: 0,
        altitudeMin: 0,
        ascent: 100,
        descent: 100,
        gradientMax: 0,
        gradientMin: 0,
      },
      geometry: { coordinates: [], type: "MultiLineString" },
      kept: false,
      seed: seedValue,
      summary: "",
    })),
    [1, 2, 3, 4, 5],
  );
  ui.getState().toggleSuggestionKeep(1);

  renderWith(ui);

  // The button label IS the pin/fresh math once a candidate is pinned: one pinned,
  // four freshly drawn to refill the batch of five.
  expect(screen.getByRole("button", { name: "Suggest 4 more · 1 pinned" })).toBeTruthy();
});

test("an empty results set renders the no-itineraries empty state", () => {
  const ui = seed({ start: [6, 45] });
  // A generation that resolved with nothing: status ready, the candidate list empty,
  // so the results slot shows the empty state rather than a blank gap.
  ui.getState().setSuggestionStatus({ kind: "ready" });

  renderWith(ui);

  expect(screen.getByText("No itineraries found")).toBeTruthy();
});

test("the no-more-suggestions nudge renders when a partial batch is exhausted", () => {
  const ui = seed({ start: [6, 45] });
  // A short batch marked exhausted: the data API has no more distinct routes for the
  // current constraints, so the form nudges the user to widen the distance/ascent.
  landExhausted(ui);

  renderWith(ui);

  expect(screen.getByText("No more suggestions")).toBeTruthy();
});

test("the nudge stays hidden when the batch came back at full count", () => {
  const ui = seed({ start: [6, 45] });
  // A full (not exhausted) batch: the pool may still hold more, so no nudge.
  landCandidates(ui);

  renderWith(ui);

  expect(screen.queryByText("No more suggestions")).toBeNull();
});

test("the nudge stays hidden on a zero-result generation (the empty state covers it)", () => {
  const ui = seed({ start: [6, 45] });
  // Zero candidates: the empty state inside the results box nudges the inputs, so the
  // separate exhausted nudge does not also render (it needs a partial batch to show).
  ui.getState().setSuggestionStatus({ kind: "ready" });

  renderWith(ui);

  expect(screen.getByText("No itineraries found")).toBeTruthy();
  expect(screen.queryByText("No more suggestions")).toBeNull();
});

test("the Suggest button is disabled while a partial batch is exhausted", () => {
  const ui = seed({ distanceMeters: 12000, start: [6, 45] });
  // The inputs otherwise allow a generation, but a regenerate under spent
  // constraints is futile, so exhausted disables the Suggest button.
  landExhausted(ui);

  renderWith(ui);

  expect(
    (screen.getByRole("button", { name: "Suggest more itineraries" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

test("the results list labels the candidates and keeps the pin hint out of the row chrome", () => {
  const ui = seed({ start: [6, 45] });
  landCandidates(ui);

  renderWith(ui);

  // The field-style label heads the results; the pin hint lives in the info tooltip
  // (opened on hover), so it is not rendered inline in the row chrome.
  expect(screen.getByText("Suggested itineraries")).toBeTruthy();
  expect(screen.queryByText(/Pin up to three/)).toBeNull();
});

test("the Start-from CTA appears only when a candidate is selected and dispatches start-from", () => {
  const ui = seed({ start: [6, 45] });
  landCandidates(ui);

  const { rerender } = renderWith(ui);

  // With candidates but nothing previewed, the commit CTA is absent.
  expect(screen.queryByRole("button", { name: "Start from this itinerary" })).toBeNull();

  // Previewing a candidate surfaces the CTA below the results box.
  ui.getState().selectSuggestionCandidate(2);
  rerender(
    <WithViewer store={ui} viewer={viewerWith({ limits: { itineraries: ITINERARY_CAP } })}>
      <MantineProvider>
        <MountayaElementsProvider>
          <SuggestForm />
        </MountayaElementsProvider>
      </MantineProvider>
    </WithViewer>,
  );

  const cta = screen.getByRole("button", { name: "Start from this itinerary" });
  fireEvent.click(cta);
  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.suggest.startFrom",
    expect.objectContaining({
      itineraryName: expect.any(String),
      segmentName: expect.any(String),
    }),
  );
});

test("the footer Suggest button demotes to a secondary variant while a candidate is selected", () => {
  const ui = seed({ start: [6, 45] });
  landCandidates(ui);
  // Preview a candidate so the results list owns the single filled primary (the
  // Start-from CTA) and the footer button steps down to the default variant.
  ui.getState().selectSuggestionCandidate(1);

  renderWith(ui);

  // The filled Start-from CTA is the only filled primary; the footer Suggest button
  // carries the Mantine default (outline) variant data attribute.
  expect(screen.getByRole("button", { name: "Start from this itinerary" })).toBeTruthy();

  const suggestButton = screen.getByRole("button", { name: "Suggest more itineraries" });
  expect(suggestButton.getAttribute("data-variant")).toBe("default");
});

test("the footer Suggest button stays filled while no candidate is selected", () => {
  const ui = seed({ start: [6, 45] });
  landCandidates(ui);

  renderWith(ui);

  // Nothing previewed: the footer Suggest button keeps the theme's filled variant
  // (no explicit variant data attribute, so it is not the demoted default).
  const suggestButton = screen.getByRole("button", { name: "Suggest more itineraries" });
  expect(suggestButton.getAttribute("data-variant")).not.toBe("default");
});

test("the generation phase renders no visibility, organization, or collections controls", () => {
  // While generating, the form carries only the route-generation inputs; the
  // visibility, owner, and collections live in the unified panel's staging form, which
  // appears only once a route is started from. So none of them render or dispatch here.
  renderWith(seed({ start: [6, 45] }));

  expect(screen.queryByText("Visibility")).toBeNull();
  expect(screen.queryByText("Organization")).toBeNull();
  expect(screen.queryByRole("button", { name: "collections" })).toBeNull();

  const touched = dispatch.mock.calls.some((call) =>
    [
      "studio.itinerary.suggest.setOrganization",
      "studio.itinerary.suggest.setPrivate",
      "studio.itinerary.suggest.setCollections",
    ].includes(call[1] as string),
  );
  expect(touched).toBe(false);
});

test("a seeded draft never turns the suggest surface into a metadata editor", () => {
  // SuggestForm is generation-only: starting from a candidate seeds the draft and
  // hands off to the unified panel's staging step (rendered by the host's sidenav),
  // so even with a draft seeded this surface shows no name/org/visibility/collections
  // controls: those live in the staging form, not here.
  renderWith(seedWithDraft());

  expect(screen.queryByDisplayValue("Wild Trail")).toBeNull();
  expect(screen.queryByText("Organization")).toBeNull();
  expect(screen.queryByText("Visibility")).toBeNull();
  expect(screen.queryByRole("button", { name: "collections" })).toBeNull();
});

test("the Suggest button is disabled at the itinerary cap", () => {
  // A viewer over the ceiling the harness states: SuggestForm passes atLimit to the footer,
  // which disables the Suggest button even with the generation inputs set.
  listedItineraries = itinerariesOf(3);

  renderWith(seed({ distanceMeters: 12000, start: [6, 45] }));

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

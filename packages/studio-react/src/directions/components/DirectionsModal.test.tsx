// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Geometry } from "geojson";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createIconProvider, type IconProvider } from "@mountaya/elements/icons";
import type { DirectionsTarget, ManeuverType } from "@mountaya/studio";
import type { StudioSaveFile } from "@mountaya/studio/seams";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { DirectionsModal } from "./DirectionsModal.js";
import type { DirectionsPdfContent } from "./directionsPdf.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

/** TestStep is the slice of a stored directions step the dialog reads for a maneuver row. */
interface TestStep {
  distance: number;
  exit_number: number | null;
  name: string;
  type: ManeuverType;
}

/** TestSegment is the slice of a segment the dialog reads to decide routability and build the sheet. */
interface TestSegment {
  ascent?: number | null;
  descent?: number | null;
  distance: number;
  duration?: number | null;
  geojson: Geometry;
  id: string;
  mode: "directions" | "linestring";
  name: string;
  speed: number | null;
  steps?: TestStep[];
}

/** TestWaypoint is the slice of a waypoint the dialog projects onto a segment's route. */
interface TestWaypoint {
  geojson: Geometry;
  icon: string | null;
  id: string;
  name: string;
}

/**
 * TestItinerary is one of the dialog's two reads. `status` and `has_unpublished_changes` are the
 * fields the publication state is folded from, and the dialog branches on that state before it
 * renders anything, so a fixture that omits them reads as never published.
 */
interface TestItinerary {
  activity_id: string;
  has_unpublished_changes?: boolean;
  id: string;
  name: string;
  organization_id?: string;
  segments: TestSegment[];
  status?: "draft" | "published";
  waypoints?: TestWaypoint[];
}

/** TestItineraryQuery is what the mocked itinerary read answers. */
interface TestItineraryQuery {
  data: TestItinerary | undefined;
  isError: boolean;
  isLoading: boolean;
}

/** TestUiState is the slice of the UI store the dialog selects from. */
interface TestUiState {
  directionsTarget: DirectionsTarget | null;
}

const dispatch = vi.hoisted(() =>
  vi.fn<(name: string, input: object) => Promise<{ ok: boolean }>>(async () => ({ ok: true })),
);
const uiState = vi.hoisted(() => ({
  current: { directionsTarget: null } as TestUiState,
}));

// The dialog makes TWO reads: the draft, the only copy that can report how far the editor has
// moved past the publication, and the publication itself, which is what the sheet is printed
// from.
const itineraryQuery = vi.hoisted(() => ({
  current: { data: undefined, isError: false, isLoading: false } as TestItineraryQuery,
}));
const publishedQuery = vi.hoisted(() => ({
  current: { data: undefined, isError: false, isLoading: false } as TestItineraryQuery,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (_id: string | undefined, options?: { readonly surface?: string | undefined }) =>
    options?.surface === "published" ? publishedQuery.current : itineraryQuery.current,
}));

// The publish act the publication surfaces offer is the `publish` entitlement's, which this
// harness's context carries no viewer to answer: a member who holds it is the case here.
vi.mock("../../headless/hooks/useStudioEntitlement.js", () => ({
  useStudioEntitlement: (entitlement: string) => entitlement === "publish",
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: TestUiState) => unknown) => selector(uiState.current),
}));

// The dialog loads the PDF renderer on generate; the builder is stubbed so a case reads the
// sheet it is handed without rendering a PDF. `directionsPdf.test.tsx` renders one for real.
const buildDirectionsPdf = vi.hoisted(() =>
  vi.fn(
    async (
      _content: DirectionsPdfContent,
      _icons: { markers: IconProvider; ui: IconProvider },
    ): Promise<ArrayBuffer> => new TextEncoder().encode("%PDF").buffer,
  ),
);
vi.mock("./directionsPdf.js", () => ({ buildDirectionsPdf }));

/** saveFile is the host's seam the sheet is handed to, recording what it was handed. */
const saveFile = vi.fn<StudioSaveFile>();

// A directions segment stores its vias as a MultiPoint leaf of a GeometryCollection, which
// `extractVias` reads back; two vias make it routable.
const directionsGeojson = (points: [number, number][]): Geometry => ({
  geometries: [
    { coordinates: points, type: "LineString" },
    { coordinates: points, type: "MultiPoint" },
  ],
  type: "GeometryCollection",
});

const directionsSegment = (id: string, name: string): TestSegment => ({
  distance: 1000,
  geojson: directionsGeojson([
    [6, 46],
    [6.1, 46.1],
  ]),
  id,
  mode: "directions",
  name,
  speed: null,
});

/** The host's roster: a reader who may write the organizations it names, and no other. */
const rosterOf = (writableOrgIds: readonly string[]) =>
  ({
    isPersonalScope: (id: string | null | undefined) => id === null || id === undefined,
    readable: { isPending: false, options: [] },
    writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
  }) as StudioOrganizations;

/** RenderOptions are what a case states about the tree the dialog is mounted in. */
interface RenderOptions {
  readonly language?: "en" | "fr";
  readonly markerIcons?: IconProvider;
  readonly writableOrgIds?: readonly string[];
}

/**
 * renderModal mounts the dialog under the providers a studio mounts it in: the query client the
 * publication read runs under, the elements provider its icon sets and units resolve through, and
 * the studio provider whose `saveFile` the sheet is handed to.
 */
const renderModal = (options: RenderOptions = {}) => {
  const modal: ReactNode =
    options.writableOrgIds === undefined ? (
      <DirectionsModal />
    ) : (
      <StudioOrganizationsProvider organizations={rosterOf(options.writableOrgIds)}>
        <DirectionsModal />
      </StudioOrganizationsProvider>
    );

  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MantineProvider>
        <MountayaElementsProvider markerIcons={options.markerIcons}>
          <StudioProvider
            behavior={{ seams: { saveFile } }}
            i18n={{ language: options.language ?? "en", studioTranslations }}
          >
            {modal}
          </StudioProvider>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
};

/**
 * seed puts the same itinerary behind both reads: published, current, and identical on either
 * side. That is the ordinary case, and it keeps a case about maneuver words or the scope chooser
 * from restating the publication story. A case that IS about the publication seeds the two
 * holders itself.
 */
const seed = (itinerary: TestItinerary) => {
  const published: TestItinerary = {
    ...itinerary,
    has_unpublished_changes: false,
    status: "published",
  };

  itineraryQuery.current = { data: published, isError: false, isLoading: false };
  publishedQuery.current = { data: published, isError: false, isLoading: false };
};

/** open points the store's directions slot at an itinerary, scoped to a segment or not. */
const open = (segmentId: string | null = null) => {
  uiState.current = { directionsTarget: { itineraryId: "itin-1", segmentId } };
};

/** The entries of the first section of the sheet the builder was handed. */
const builtEntries = () => buildDirectionsPdf.mock.calls[0]?.[0].sections[0]?.entries ?? [];

const { directions } = studioCopy.en;

afterEach(() => {
  uiState.current = { directionsTarget: null };
  itineraryQuery.current = { data: undefined, isError: false, isLoading: false };
  publishedQuery.current = { data: undefined, isError: false, isLoading: false };
  buildDirectionsPdf.mockClear();
  dispatch.mockClear();
  saveFile.mockClear();
});

test("renders nothing when no directions target is open", () => {
  renderModal();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("shows an empty state and disables Generate when no segment carries directions", () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    // A freehand line has no vias, so it is not routable and the itinerary offers no
    // turn-by-turn to generate.
    segments: [
      {
        distance: 500,
        geojson: {
          coordinates: [
            [6, 46],
            [6.1, 46.1],
          ],
          type: "LineString",
        },
        id: "seg-1",
        mode: "linestring",
        name: "Freehand",
        speed: null,
      },
    ],
  });

  renderModal();

  expect(screen.getByText(directions.empty)).not.toBeNull();
  expect(screen.getByRole("button", { name: directions.generate }).hasAttribute("disabled")).toBe(
    true,
  );
});

test("shows the segment chooser when more than one segment carries directions", () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [directionsSegment("seg-1", "Day 1"), directionsSegment("seg-2", "Day 2")],
  });

  renderModal();

  expect(screen.getByText(directions.scope.label)).not.toBeNull();
  expect(screen.queryByText(directions.empty)).toBeNull();
});

test("a segment scope titles the dialog for the segment and hides the chooser", () => {
  open("seg-2");
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [directionsSegment("seg-1", "Day 1"), directionsSegment("seg-2", "Day 2")],
  });

  renderModal();

  expect(screen.getByText(directions.titleSegment)).not.toBeNull();
  expect(screen.queryByText(directions.scope.label)).toBeNull();
});

test("speaks the language the studio is in", () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [directionsSegment("seg-1", "Day 1")],
  });

  renderModal({ language: "fr" });

  expect(screen.getByText(studioCopy.fr.directions.body)).not.toBeNull();
  expect(screen.getByRole("button", { name: studioCopy.fr.directions.generate })).not.toBeNull();
});

test("shows a loading state, not the empty state, while the itinerary is being read", () => {
  open();
  itineraryQuery.current = { data: undefined, isError: false, isLoading: true };

  renderModal();

  // The misleading empty state must not flash while the read is pending.
  expect(screen.queryByText(directions.empty)).toBeNull();
  expect(screen.getByRole("button", { name: directions.generate }).hasAttribute("disabled")).toBe(
    true,
  );
});

test("shows an error, not the empty state, when the itinerary fails to load", () => {
  open();
  // The publication state resolved, so the dialog knows there is something to print; the
  // publication itself did not arrive, which is a failure rather than an itinerary with no
  // routed segment.
  itineraryQuery.current = {
    data: { activity_id: "act-1", id: "itin-1", name: "Trip", segments: [], status: "published" },
    isError: false,
    isLoading: false,
  };
  publishedQuery.current = { data: undefined, isError: true, isLoading: false };

  renderModal();

  expect(screen.getByText(directions.loadError)).not.toBeNull();
  expect(screen.queryByText(directions.empty)).toBeNull();
});

/** seedDirty puts an organization's itinerary edited since its last publish behind both reads. */
const seedDirty = () => {
  open();
  const itinerary: TestItinerary = {
    activity_id: "act-1",
    id: "itin-1",
    name: "Alpine Loop",
    organization_id: "org-1",
    segments: [directionsSegment("seg-1", "Day 1")],
    waypoints: [],
  };
  itineraryQuery.current = {
    data: { ...itinerary, has_unpublished_changes: true, status: "published" },
    isError: false,
    isLoading: false,
  };
  publishedQuery.current = {
    data: { ...itinerary, status: "published" },
    isError: false,
    isLoading: false,
  };
};

test("an itinerary edited since its last publish warns, and still generates", () => {
  seedDirty();

  renderModal();

  // What prints is the published route, which is not what the editor is looking at. A caveat,
  // not a refusal: the sheet is real, it is the published one.
  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).not.toBeNull();
  expect(screen.getByRole("button", { name: directions.generate }).hasAttribute("disabled")).toBe(
    false,
  );
});

test("an edited itinerary offers its changes for publishing to a member who may edit it", () => {
  seedDirty();

  renderModal({ writableOrgIds: ["org-1"] });

  expect(screen.getByRole("button", { name: "Publish changes" })).not.toBeNull();
});

test("an edited itinerary offers no publishing to a reader who holds publish but may not edit it", () => {
  // The viewer holds Map Publishing, and the server refuses a publish by somebody who may not
  // edit the itinerary: the caveat stays, the act does not.
  seedDirty();

  renderModal({ writableOrgIds: ["org-2"] });

  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish changes" })).toBeNull();
});

test("an itinerary that has never been published has no sheet to print, and says so", () => {
  open();
  itineraryQuery.current = {
    data: {
      activity_id: "act-1",
      id: "itin-1",
      name: "Alpine Loop",
      segments: [directionsSegment("seg-1", "Day 1")],
      status: "draft",
    },
    isError: false,
    isLoading: false,
  };

  renderModal();

  // The whole document is drawn from the published route, and there is none. There is nothing
  // to generate and so nothing to cancel, which means no action row at all.
  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(screen.queryByRole("button", { name: directions.generate })).toBeNull();
  // Both halves: no button shows "Close" as text, and the corner cross that carries it as its
  // name is still there.
  expect(screen.queryByText("Close")).toBeNull();
  expect(screen.getByRole("button", { name: "Close" })).not.toBeNull();
});

test("builds the sheet from the segment's stored steps without routing it again", async () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [
      {
        ...directionsSegment("seg-1", "Day 1"),
        ascent: 120,
        descent: 80,
        duration: 600,
        // The wire's lowercase-kebab maneuver types, as the itinerary's detail stores them.
        steps: [
          { distance: 300, exit_number: null, name: "Rue du Dr Paccard", type: "turn-left" },
          { distance: 700, exit_number: null, name: "", type: "goal" },
        ],
      },
    ],
    waypoints: [],
  });

  renderModal();

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  await waitFor(() => expect(buildDirectionsPdf).toHaveBeenCalled());

  // The rows are built from `segment.steps`: the turn is worded from its type and way name.
  const stepTexts = builtEntries()
    .filter((entry) => entry.kind === "step")
    .map((entry) => (entry.kind === "step" ? entry.text : ""));
  expect(stepTexts).toContain("Turn left onto Rue du Dr Paccard");
  expect(buildDirectionsPdf.mock.calls[0]?.[0].subtitle).toBe(directions.subtitle);
  expect(buildDirectionsPdf.mock.calls[0]?.[0].title).toBe("Trip");

  // The generation succeeded, so the dialog closes through the tool and never shows its error.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.directions.close", {}),
  );
  expect(screen.queryByText(directions.errorTitle)).toBeNull();
});

test("generates when a directions segment has no stored steps", async () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    // A routed segment whose steps are not stored yet still contributes its block, from its own
    // metrics, rather than throwing or showing the error.
    segments: [directionsSegment("seg-1", "Day 1")],
    waypoints: [],
  });

  renderModal();

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  await waitFor(() => expect(buildDirectionsPdf).toHaveBeenCalled());

  expect(builtEntries().filter((entry) => entry.kind === "step")).toHaveLength(0);
  expect(screen.queryByText(directions.errorTitle)).toBeNull();
});

test("hands the sheet to the host's saveFile, named from the itinerary and the scoped segment", async () => {
  // Opening scoped to one segment fixes the scope to it, so the file is named
  // "<itinerary> - <segment>.pdf", as the export names a single segment's file.
  open("seg-2");
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Alpine Loop",
    segments: [directionsSegment("seg-1", "Day 1"), directionsSegment("seg-2", "Day 2")],
    waypoints: [],
  });

  renderModal();

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));

  const [file, filename] = saveFile.mock.calls[0] ?? [];
  expect(filename).toBe("Alpine Loop - Day 2.pdf");
  expect(file?.contentType).toBe("application/pdf");
  expect(new TextDecoder().decode(file?.bytes)).toBe("%PDF");
});

test("a sheet that fails to render keeps the dialog open and says so", async () => {
  buildDirectionsPdf.mockRejectedValueOnce(new Error("render failed"));
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [directionsSegment("seg-1", "Day 1")],
    waypoints: [],
  });

  renderModal();

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  expect(await screen.findByText(directions.error)).not.toBeNull();
  expect(saveFile).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.directions.close", {});
});

test("cleans up a segment's multi-leg router steps: drops the via's arrival and folds its depart", async () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [
      {
        ...directionsSegment("seg-1", "Day 1"),
        ascent: 120,
        descent: 80,
        duration: 600,
        // One segment routed through a via, so the router answers two legs: each opens with a
        // depart and closes with a goal. The middle goal is a spurious arrival at the via, and
        // the second leg's depart is a continue through the via rather than the route's start.
        // Distinct leg distances make the fold into the preceding turn observable.
        steps: [
          { distance: 100, exit_number: null, name: "", type: "depart" },
          { distance: 200, exit_number: null, name: "Grande Rue", type: "turn-left" },
          { distance: 0, exit_number: null, name: "", type: "goal" },
          { distance: 300, exit_number: null, name: "", type: "depart" },
          { distance: 400, exit_number: null, name: "Route des Cols", type: "turn-right" },
          { distance: 0, exit_number: null, name: "", type: "goal" },
        ],
      },
    ],
    waypoints: [],
  });

  renderModal();

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  await waitFor(() => expect(buildDirectionsPdf).toHaveBeenCalled());

  const steps = builtEntries().flatMap((entry) => (entry.kind === "step" ? [entry] : []));

  // The six raw maneuvers collapse to four rows in travel order: one start, one arrival, and
  // no continue row.
  expect(steps.map((step) => step.type)).toEqual(["depart", "turn-left", "turn-right", "goal"]);

  // The via depart's 300 m folds into the preceding turn's leg (200 + 300), so the sheet reads
  // one continuous leg to the next turn instead of restarting at the via.
  expect(steps.find((step) => step.type === "turn-left")?.leg).toBe(directions.legTo("500 m"));
});

test("states each maneuver's travel time at the segment's chosen speed, which is in km/h", async () => {
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [
      {
        ...directionsSegment("seg-1", "Day 1"),
        // A chosen 36 km/h is 10 m/s, where the stored 3 km over 600 s would be 5 m/s: the
        // chosen speed wins, so the turn 1.2 km in is 2 minutes out and the arrival 5.
        distance: 3000,
        duration: 600,
        speed: 36,
        steps: [
          { distance: 1200, exit_number: null, name: "", type: "depart" },
          { distance: 1800, exit_number: null, name: "Grande Rue", type: "turn-left" },
          { distance: 0, exit_number: null, name: "", type: "goal" },
        ],
      },
    ],
    waypoints: [],
  });

  renderModal();

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  await waitFor(() => expect(buildDirectionsPdf).toHaveBeenCalled());

  const steps = builtEntries().flatMap((entry) => (entry.kind === "step" ? [entry] : []));

  // The start states no time, as a zero duration formats to nothing.
  expect(steps.map((step) => [step.type, step.cumulativeTime])).toEqual([
    ["depart", ""],
    ["turn-left", "2m"],
    ["goal", "5m"],
  ]);
});

test("draws a passed waypoint with the host's marker glyph, and the pin where the set has none", async () => {
  // A licensed set that carries the pin and nothing else: the water point's own glyph is not in
  // it, so its row is drawn with the pin, the mark the map gives the same place.
  const pinOnly = createIconProvider({
    markup: { "map-pin": '<circle cx="12" cy="10" r="3"/>' },
    name: "pin-only",
    paint: "fill",
  });
  open();
  seed({
    activity_id: "act-1",
    id: "itin-1",
    name: "Trip",
    segments: [directionsSegment("seg-1", "Day 1")],
    waypoints: [
      {
        geojson: { coordinates: [6.05, 46.05], type: "Point" },
        icon: "droplet",
        id: "wp-1",
        name: "Water source",
      },
    ],
  });

  renderModal({ markerIcons: pinOnly });

  fireEvent.click(screen.getByRole("button", { name: directions.generate }));

  await waitFor(() => expect(buildDirectionsPdf).toHaveBeenCalled());

  const waypoints = builtEntries().flatMap((entry) => (entry.kind === "waypoint" ? [entry] : []));
  expect(
    waypoints.map((waypoint) => [waypoint.name, waypoint.glyph, waypoint.coordinates]),
  ).toEqual([["Water source", "map-pin", "46.0500°N 6.0500°E"]]);
  // The sheet draws from the sets the host installed, the same ones the studio draws with.
  expect(buildDirectionsPdf.mock.calls[0]?.[1].markers).toBe(pinOnly);
});

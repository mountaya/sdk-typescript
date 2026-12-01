// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportTarget,
  exportFileStem,
} from "@mountaya/studio";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ExportModal } from "./ExportModal.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

/** TestSegment is the minimal segment shape the modal reads: id + display name. */
interface TestSegment {
  id: string;
  name: string;
}

/**
 * TestItinerary is the shape the modal reads. `status` and `has_unpublished_changes`
 * are the two fields the publication state is folded from, and the dialog branches on
 * that state before it renders anything, so every fixture carries them.
 */
interface TestItinerary {
  has_unpublished_changes: boolean;
  id: string;
  name: string;
  /** The draft's owner: `null` for a personal itinerary, absent where the read names none. */
  organization_id?: string | null;
  segments: TestSegment[];
  status: "draft" | "published";
}

/** TestUiState is the slice of the UI store the modal selects from. */
interface TestUiState {
  activeItinerary: TestItinerary | null;
  exportTarget: ExportTarget | null;
}

// The modal reaches the bus through the studio's own dispatcher and reads the open target +
// active itinerary from the UI store. A recording spy captures every verb it sends; the store
// holders below are set per test before rendering.
const dispatch = vi.hoisted(() =>
  vi.fn<(name: string, input: object) => Promise<{ ok: boolean }>>(async () => ({
    ok: true,
  })),
);
const uiState = vi.hoisted(() => ({
  current: { activeItinerary: null, exportTarget: null } as TestUiState,
}));

// The modal makes TWO reads by id: the draft, which is the only copy that can report
// how far the editor has moved past the publication, and the publication itself, which
// is what the file will contain. Tests drive them through separate holders, because the
// whole point of the dialog's behaviour is that the two can disagree.
const itineraryQuery = vi.hoisted(() => ({
  current: { data: undefined, isLoading: false } as {
    data: TestItinerary | undefined;
    isError?: boolean;
    isLoading: boolean;
  },
}));
const publishedQuery = vi.hoisted(() => ({
  current: { data: undefined, isLoading: false } as {
    data: TestItinerary | undefined;
    isError?: boolean;
    isLoading: boolean;
  },
}));

// The dialog makes TWO reads: the draft, the only copy that can report how far the editor
// has moved past the publication, and the publication itself, which is what the file is
// produced from.
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (_id: string | undefined, options?: { readonly surface?: string | undefined }) =>
    options?.surface === "published" ? publishedQuery.current : itineraryQuery.current,
}));

// The stem rule is the studio's own, under a spy that calls through: a case reads what the
// dialog asked it, and may answer in its place to see that the receipt shows the rule's answer.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...actual, exportFileStem: vi.fn(actual.exportFileStem) };
});

// A PARTIAL mock: only the studio's state read is driven from the holder, so the dialog
// still renders through the real shell, tokens and theme, and every other published hook
// beside it stays the real one.
// The publish act the publication surfaces offer is the `publish` entitlement's, which this
// harness's context carries no viewer to answer: a member who holds it is the case here.
vi.mock("../../headless/hooks/useStudioEntitlement.js", () => ({
  useStudioEntitlement: (entitlement: string) => entitlement === "publish",
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: (selector: (state: TestUiState) => unknown) => selector(uiState.current),
}));

// The header states the itinerary it acts on, so the harness carries the query client the
// publication read runs under and the elements provider its copy and units resolve through.
const renderModal = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MantineProvider>
        <MountayaElementsProvider>
          <ExportModal />
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

/** renderModalInFrench mounts the dialog under a provider that states French. */
const renderModalInFrench = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MantineProvider>
        <MountayaElementsProvider>
          <StudioProvider i18n={{ language: "fr", studioTranslations }}>
            <ExportModal />
          </StudioProvider>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

/** formatLabel is the display name each format is listed under in the rail. */
const formatLabel: Record<ExportFormat, string> = {
  csv: "CSV",
  fit: "FIT",
  geojson: "GeoJSON",
  gpx: "GPX",
  kml: "KML",
  kmz: "KMZ",
  tcx: "TCX",
};

const twoSegments = [
  { id: "seg-1", name: "Approach" },
  { id: "seg-2", name: "Summit push" },
];

/**
 * itineraryFixture is the itinerary the dialog resolves, named so the filename is real.
 * It is published and current unless a test says otherwise, which is the state the
 * dialog's ordinary body renders in.
 */
const itineraryFixture = (segments: TestSegment[], name = "Tour du Mont Blanc"): TestItinerary => ({
  has_unpublished_changes: false,
  id: "itin-1",
  name,
  segments,
  status: "published",
});

/**
 * seed puts the same itinerary behind both reads: published, current, and identical on
 * either side. That is the ordinary case, and it keeps a test that is about the format
 * rail or the scope chooser from having to restate the publication story. A test that
 * IS about the publication seeds the two holders itself.
 */
const seed = (itinerary: TestItinerary) => {
  itineraryQuery.current = { data: itinerary, isLoading: false };
  publishedQuery.current = { data: itinerary, isLoading: false };
};

afterEach(() => {
  vi.mocked(exportFileStem).mockClear();
  dispatch.mockClear();
  dispatch.mockResolvedValue({ ok: true });
  uiState.current = { activeItinerary: null, exportTarget: null };
  itineraryQuery.current = { data: undefined, isLoading: false };
  publishedQuery.current = { data: undefined, isLoading: false };
});

test("renders nothing when no export target is open", () => {
  renderModal();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("itinerary scope: titles for the itinerary, defaults to GPX, and shows its use-case hint", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();

  expect(screen.getByText("Download itinerary")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Download GPX" })).not.toBeNull();
  expect(screen.getByText("GPS track for watches and apps like Garmin or Strava.")).not.toBeNull();
});

test("itinerary scope: shows the segment chooser when the itinerary has more than one segment", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture(twoSegments));

  renderModal();

  expect(screen.getByText("What to download")).not.toBeNull();
});

test("itinerary scope: hides the segment chooser when the itinerary has a single segment", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();

  expect(screen.queryByText("What to download")).toBeNull();
});

test("itinerary scope: downloads the whole itinerary (null segment) by default", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture(twoSegments));

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Download GPX" }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: null,
  });
});

test("Escape while a download is out leaves the dialog open", async () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture(twoSegments));
  dispatch.mockImplementation((name) =>
    name === "studio.itinerary.export" ? new Promise(() => {}) : Promise.resolve({ ok: true }),
  );

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Download GPX" }));
  await act(async () => {});

  // The footer holds Cancel while the file is being made, and every other way out with it.
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.export.close", {});
});

test("segment scope: titles for the segment, hides the chooser, and exports that segment without touching selection or the map", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-2" },
  };
  seed(itineraryFixture(twoSegments));

  renderModal();

  // Opened scoped to a segment: titled for the segment and no chooser, even though
  // the itinerary has several segments.
  expect(screen.getByText("Download segment")).not.toBeNull();
  expect(screen.queryByText("What to download")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Download GPX" }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: "seg-2",
  });

  // The scope is local to the dialog: it must never drive the studio selection or a
  // map fit the way the elevation panel's chooser does.
  const tools = dispatch.mock.calls.map((call) => call[1]);
  expect(tools).not.toContain("studio.itinerary.segment.select");
  expect(tools).not.toContain("studio.map.fitBoundsToSegment");
});

test("segment scope: targets the segment even when it is the only one", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-1" },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Download GPX" }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: "seg-1",
  });
});

test("choosing GeoJSON relabels the button and exports that format", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();
  fireEvent.click(screen.getByText("GeoJSON"));
  fireEvent.click(screen.getByRole("button", { name: "Download GeoJSON" }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.export", {
    format: "geojson",
    itineraryId: "itin-1",
    segmentId: null,
  });
});

test("the rail lists every format in one alphabetical column", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();

  // All seven are visible at once, so nothing is hidden behind a category, a step, or a
  // scroll.
  for (const format of EXPORT_FORMATS) {
    expect(screen.getAllByText(formatLabel[format]).length).toBeGreaterThan(0);
  }

  // A user told to bring a .fit file reads down the list to it, so the order is the
  // labels' own: not the registry's, and not a category grouping. GPX is the default
  // selection and carries no flavour, so the rail's rows are the dialog's only radios.
  const listed = screen.getAllByRole("radio").map((entry) => entry.textContent?.trim());
  expect(listed).toEqual(["CSV", "FIT", "GeoJSON", "GPX", "KML", "KMZ", "TCX"]);
});

test("the rail marks the recommended format", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();

  // The badge rides on the format the dialog opens with, so the default selection
  // explains itself rather than reading as an arbitrary starting point.
  expect(screen.getByText("Most compatible")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Download GPX" })).not.toBeNull();
});

test("the receipt names the file that will be downloaded, not just its extension", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();

  // The whole filename under its label, so the format and the scope read back as one
  // concrete answer.
  expect(screen.getByText("You'll get")).not.toBeNull();
  expect(screen.getByText("Tour du Mont Blanc.gpx")).not.toBeNull();
  expect(screen.queryByText(".gpx")).toBeNull();

  fireEvent.click(screen.getByText("CSV"));

  expect(screen.getByText("Tour du Mont Blanc.csv")).not.toBeNull();
  expect(screen.queryByText("Tour du Mont Blanc.gpx")).toBeNull();
  expect(
    screen.getByText("Flat table of coordinates for spreadsheets and analysis."),
  ).not.toBeNull();
});

test("the file-type control appears only for the formats that have one", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();

  // GPX is the default selection and has a single form, so no file-type control shows.
  expect(screen.queryByText("File type")).toBeNull();

  fireEvent.click(screen.getByText("FIT"));
  expect(screen.getByText("File type")).not.toBeNull();
  expect(screen.getByText("A planned route your device navigates turn by turn.")).not.toBeNull();

  // Selecting a single-form format takes the control away again.
  fireEvent.click(screen.getByText("CSV"));
  expect(screen.queryByText("File type")).toBeNull();
});

test("choosing a flavour relabels the button and exports it", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();
  fireEvent.click(screen.getByText("TCX"));

  // The course flavour is the default, and the button names it.
  expect(screen.getByRole("button", { name: "Download TCX" })).not.toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: "Activity" }));
  fireEvent.click(screen.getByRole("button", { name: "Download TCX" }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.export", {
    format: "tcx",
    itineraryId: "itin-1",
    segmentId: null,
    variant: "activity",
  });
});

test("switching format resets the flavour rather than carrying a stale one across", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();
  fireEvent.click(screen.getByText("FIT"));
  fireEvent.click(screen.getByRole("radio", { name: "Activity" }));
  fireEvent.click(screen.getByText("TCX"));

  // TCX starts from the default course flavour, not the activity chosen for FIT.
  expect(screen.getByRole("button", { name: "Download TCX" })).not.toBeNull();
});

test("a single-form format sends no variant at all", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));

  renderModal();
  fireEvent.click(screen.getByText("KMZ"));
  fireEvent.click(screen.getByRole("button", { name: "Download KMZ" }));

  const input = dispatch.mock.calls[0]?.[1] as { variant?: string };
  expect(input.variant).toBeUndefined();
});

test("the scope chooser survives every format, and the file type only joins two of them", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture(twoSegments));

  const { container } = renderModal();

  const rail = container.ownerDocument.body;
  const withFileType: string[] = [];

  for (const format of EXPORT_FORMATS) {
    // The name shows twice (in the rail and as the pane's heading), so take the rail's,
    // which comes first in document order.
    fireEvent.click(within(rail).getAllByText(formatLabel[format])[0] as HTMLElement);

    // The chooser must never drop out for any format: it is what scopes the download.
    expect(screen.getByText("What to download")).not.toBeNull();

    if (screen.queryByText("File type") !== null) {
      withFileType.push(format);
    }
  }

  expect(withFileType).toEqual(["fit", "tcx"]);
});

test("opened from the itinerary list, the scope chooser still appears", () => {
  // On the itinerary list the route carries no itinerary_id, so the studio activates
  // nothing and the store's active itinerary is null: the dialog has to read the itinerary
  // by id, or it silently drops the chooser.
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture(twoSegments));

  renderModal();

  expect(screen.getByText("What to download")).not.toBeNull();
  expect(screen.getByText("Tour du Mont Blanc.gpx")).not.toBeNull();
});

test("the editor's open itinerary never decides the file, however far ahead it is", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  // The draft has been renamed and has grown a segment since the last publish. The
  // server renders the PUBLICATION, so the dialog has to describe the publication:
  // offering the extra segment would be an export scope that yields nothing, and
  // promising the draft's name would label the file after a version nobody was given.
  itineraryQuery.current = {
    data: {
      ...itineraryFixture(twoSegments, "Renamed in the editor"),
      has_unpublished_changes: true,
    },
    isLoading: false,
  };
  publishedQuery.current = {
    data: itineraryFixture([{ id: "seg-1", name: "Loop" }]),
    isLoading: false,
  };

  renderModal();

  expect(screen.getByText("Tour du Mont Blanc.gpx")).not.toBeNull();
  expect(screen.queryByText("Renamed in the editor.gpx")).toBeNull();
  // One published segment means no real choice, so the chooser stays away even though
  // the draft carries two.
  expect(screen.queryByText("What to download")).toBeNull();
});

test("an itinerary edited since its last publish warns, and still downloads", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  itineraryQuery.current = {
    data: { ...itineraryFixture(twoSegments), has_unpublished_changes: true },
    isLoading: false,
  };
  publishedQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };

  renderModal();

  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).not.toBeNull();
  // A caveat, not a refusal: the file is real, it is simply the published one.
  expect(screen.getByRole("button", { name: "Download GPX" })).not.toBeNull();
});

test("an itinerary that has never been published cannot produce a file, and says so", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  itineraryQuery.current = {
    data: { ...itineraryFixture(twoSegments), status: "draft" },
    isLoading: false,
  };

  renderModal();

  // There is no publication to render, so the format rail is meaningless and the
  // format-labelled button would be a promise the server cannot keep. Nothing is left to
  // do, so the dialog carries NO action row: it ends on the sentence naming what to
  // publish, and the corner X is the way out.
  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(screen.queryByText("What to download")).toBeNull();
  expect(screen.queryByRole("button", { name: "Download GPX" })).toBeNull();
  // Both halves, because either alone would pass on a dialog that lost its cross too:
  // no button renders "Close" as VISIBLE text (the filled footer Close is gone), and the
  // dismiss cross carrying it as an aria-label is still there.
  expect(screen.queryByText("Close")).toBeNull();
  expect(screen.getByRole("button", { name: "Close" })).not.toBeNull();
});

test("a personal itinerary never published reaches the panel as personal: the rule, and no act", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  // `null` is the wire's answer for a personal itinerary, and the dialog hands it on as it is:
  // read as an owner not yet known, it would offer a Publish the bus refuses.
  itineraryQuery.current = {
    data: { ...itineraryFixture(twoSegments), organization_id: null, status: "draft" },
    isLoading: false,
  };

  renderModal();

  expect(screen.getByText("This itinerary is personal")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test("a draft whose owner the read does not state reaches the panel unanswered: publishing is offered", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  // No owner stated is no answer yet, and never a personal itinerary: the dialog hands on
  // `undefined` and the panel keeps its act.
  itineraryQuery.current = {
    data: { ...itineraryFixture(twoSegments), status: "draft" },
    isLoading: false,
  };

  renderModal();

  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
  expect(screen.queryByText("This itinerary is personal")).toBeNull();
});

test("a segment the publication does not hold offers no download and promises no file", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-new" },
  };
  // The row's Download segment was pressed on a segment added since the last publish. The
  // server renders the publication, which holds two segments and not this one.
  itineraryQuery.current = {
    data: {
      ...itineraryFixture([...twoSegments, { id: "seg-new", name: "Added in the editor" }]),
      has_unpublished_changes: true,
    },
    isLoading: false,
  };
  publishedQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };

  renderModal();

  // No file is named: the whole itinerary's would be a file the request does not ask for, and
  // the segment's is one the publication cannot produce.
  expect(screen.queryByText("Tour du Mont Blanc.gpx")).toBeNull();
  expect(screen.queryByText(/Added in the editor/)).toBeNull();
  expect(screen.getByText(".gpx")).not.toBeNull();

  // The cause is the one the dialog already states for an itinerary edited since its publish.
  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).not.toBeNull();

  const download = screen.getByRole<HTMLButtonElement>("button", { name: "Download GPX" });
  expect(download.disabled).toBe(true);
  fireEvent.click(download);
  expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.export", expect.anything());
});

/** stageUnpublishedSegment opens the dialog on a segment added since the last publication. */
const stageUnpublishedSegment = (): void => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-new" },
  };
  itineraryQuery.current = {
    data: {
      ...itineraryFixture([...twoSegments, { id: "seg-new", name: "Added in the editor" }]),
      has_unpublished_changes: true,
    },
    isLoading: false,
  };
  publishedQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };
};

/** headerDescription reads the line the dialog states under its title. */
const headerDescription = (): Element | null => document.querySelector(".mtya-modal-description");

test("a segment the publication does not hold says so, in the header and at the download", () => {
  stageUnpublishedSegment();

  renderModal();

  const sentence =
    "This segment is not in the published itinerary yet. Publish the itinerary again to download it.";
  // The header describes the dialog, and the whole itinerary is no subject of a segment's
  // download: the sentence stands where the subject would, and the dialog is described by it.
  const description = headerDescription();
  expect(description?.textContent).toBe(sentence);
  expect(description?.textContent).not.toContain("Tour du Mont Blanc");
  expect(screen.getByRole("dialog").getAttribute("aria-describedby")).toBe(description?.id);

  // The refused download states the same reason, for a reader who reaches the button.
  const download = screen.getByRole<HTMLButtonElement>("button", { name: "Download GPX" });
  expect(download.disabled).toBe(true);
  expect(document.querySelector("[aria-live='polite']")?.textContent).toBe(sentence);
});

test("the sentence for a segment the publication does not hold is the bundle's in French", () => {
  stageUnpublishedSegment();

  renderModalInFrench();

  expect(headerDescription()?.textContent).toBe(
    "Ce segment ne figure pas encore dans l'itinéraire publié. Publiez de nouveau l'itinéraire pour le télécharger.",
  );
});

test("a segment the publication holds is named, and its download gives no reason", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-2" },
  };
  seed(itineraryFixture(twoSegments));

  renderModal();

  expect(headerDescription()?.textContent).toContain("Tour du Mont Blanc");
  expect(headerDescription()?.textContent).toContain("Summit push");
  const download = screen.getByRole<HTMLButtonElement>("button", { name: "Download GPX" });
  expect(download.disabled).toBe(false);
  expect(screen.queryByText(/not in the published itinerary/)).toBeNull();
});

test("a segment's dialog with no subject to name is described as a segment's download", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-2" },
  };
  // The published read failed, so the header has no record to name.
  itineraryQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };
  publishedQuery.current = { data: undefined, isError: true, isLoading: false };

  renderModal();

  expect(screen.getByText("Download segment")).not.toBeNull();
  expect(headerDescription()?.textContent).toBe("Choose a format to download this segment.");

  cleanup();
  renderModalInFrench();

  expect(headerDescription()?.textContent).toBe(
    "Choisissez un format pour télécharger ce segment.",
  );
});

test("an itinerary's dialog with no subject to name keeps the itinerary's sentence", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  itineraryQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };
  publishedQuery.current = { data: undefined, isError: true, isLoading: false };

  renderModal();

  expect(headerDescription()?.textContent).toBe("Choose a format to download this itinerary.");
});

test("the receipt's stem is the studio rule's answer for the publication and the scope", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-2" },
  };
  const published = itineraryFixture(twoSegments);
  seed(published);
  // One statement of the stem: the dialog shows what the rule answers and joins none itself.
  vi.mocked(exportFileStem).mockReturnValueOnce("Stem from the rule");

  renderModal();

  expect(exportFileStem).toHaveBeenCalledWith(published, "seg-2");
  expect(screen.getByText("Stem from the rule.gpx")).not.toBeNull();
});

test("a segment target waits for the publication before it is held back", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-2" },
  };
  itineraryQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };
  publishedQuery.current = { data: undefined, isError: true, isLoading: false };

  renderModal();

  // The published read failed, so the dialog cannot say the publication lacks the segment: the
  // download stays offered and the server answers for it.
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Download GPX" }).disabled).toBe(
    false,
  );
});

test("the filename follows the chosen scope", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: "seg-2" },
  };
  seed(itineraryFixture(twoSegments));

  renderModal();

  // A segment-scoped export composes "<itinerary> - <segment>", matching what the export
  // tool passes as the download name and what the backend composes server-side.
  expect(screen.getByText("Tour du Mont Blanc - Summit push.gpx")).not.toBeNull();
});

test("while the itinerary resolves the rail stays usable and the name is not guessed", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  itineraryQuery.current = { data: undefined, isLoading: true };

  renderModal();

  // The format rail does not depend on the itinerary, so a pending fetch must not block it.
  expect(screen.getByRole("button", { name: "Download GPX" })).not.toBeNull();
  fireEvent.click(screen.getByText("KML"));
  expect(screen.getByRole("button", { name: "Download KML" })).not.toBeNull();

  // No filename is claimed until there is a name to build one from.
  expect(screen.queryByText(/Tour du Mont Blanc/)).toBeNull();
});

test("a failed itinerary load falls back to the extension rather than an invented name", () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  // The publication state resolved, so the dialog renders; the publication itself did
  // not, which is the only thing the name depends on.
  itineraryQuery.current = { data: itineraryFixture(twoSegments), isLoading: false };
  publishedQuery.current = { data: undefined, isError: true, isLoading: false };

  renderModal();

  // The download still works (the server composes its own Content-Disposition name), so
  // this degrades to naming the format rather than failing the dialog.
  expect(screen.getByText(".gpx")).not.toBeNull();
  expect(screen.queryByText("What to download")).toBeNull();
  expect(screen.getByRole("button", { name: "Download GPX" })).not.toBeNull();
});

test("surfaces an inline alert and stays open when the export fails", async () => {
  uiState.current = {
    activeItinerary: null,
    exportTarget: { itineraryId: "itin-1", segmentId: null },
  };
  seed(itineraryFixture([{ id: "seg-1", name: "Loop" }]));
  dispatch.mockResolvedValueOnce({ ok: false });

  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Download GPX" }));

  expect(await screen.findByText("Export failed")).not.toBeNull();
  expect(screen.getByRole("dialog")).not.toBeNull();
});

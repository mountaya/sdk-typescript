// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Itinerary } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  detectFileProvider,
  IMPORT_FILE_FORMATS,
  importDropzoneAccept,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";

import { makeItinerary } from "../../testing/itinerary.js";
import { viewerWith, WithViewer } from "../../testing/viewer.js";

// The shell pulls the bus + tool context from useStudio; a hoisted holder backs
// the mock so it renders without a full StudioProvider. The map client is unused
// in the sidenav render path.
const studio = vi.hoisted(() => ({
  value: undefined as
    | { bus: ToolBus<StudioToolContext>; client: null; ctx: StudioToolContext }
    | undefined,
}));

// The catalog hook is published by `@mountaya/client-react`, so the override stands on the
// package that owns it: on any other module it would name nothing, and the real hook would run.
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

// The itinerary-limit gate (via useItineraryUsage → useItineraries) reads a mutable
// holder so a test can push the viewer to the limit and assert the dropzone disables.
let listedItineraries: Itinerary[] = [];

/**
 * The itinerary ceiling these suites render against. Stated rather than implied by an agreement,
 * because the viewer fixture defaults to no ceiling: a gate that turns on a number has to
 * name the number it turns on.
 */
const ITINERARY_CAP = 2;

/** itinerariesOf builds `count` minimal itineraries, as the listing the limit gate counts holds them. */
const itinerariesOf = (count: number): Itinerary[] =>
  Array.from({ length: count }, (_unused, index) =>
    makeItinerary({ id: `it-${index}`, name: `Itinerary ${index}` }),
  );

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context; on the data package it would name nothing.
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

// The shell is INPUT-ONLY (header + activity + dropzone): the name, organization,
// visibility, collections, granularity, the editable rows, and the Import action all
// live in the unified panel's staging step (ItineraryNavDetail), not here. So this
// suite only stubs the catalog the activity chooser reads; the metadata controls
// never render in this surface.
const importContentModule = await import("./ImportItineraryContent.js");
const { ImportItineraryContent } = importContentModule;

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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

const dispatch = vi.fn(async (_ctx: StudioToolContext, _name: string, _input: unknown) => ({
  ok: true as const,
  summary: "",
}));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx = {} as StudioToolContext;

/**
 * seed builds a UI store with an open import session, applying the activity override
 * through the store's own import setters so the session shape matches the production
 * seed. No draft is seeded: the staging step (and the draft it shows) is the unified
 * panel's concern, covered by ItineraryNavDetail's tests.
 */
const seed = (options: { activityId?: string | null } = {}): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().openImport("gpx");

  if (options.activityId !== undefined) {
    ui.getState().setImportActivity(options.activityId);
  }

  return ui;
};

const renderWith = (ui: UiStoreApi) => {
  studio.value = { bus, client: null, ctx };

  return render(
    <WithViewer store={ui} viewer={viewerWith({ limits: { itineraries: ITINERARY_CAP } })}>
      <MantineProvider>
        <MountayaElementsProvider>
          <ImportItineraryContent />
        </MountayaElementsProvider>
      </MantineProvider>
    </WithViewer>,
  );
};

beforeEach(() => {
  dispatch.mockClear();
  listedItineraries = [];
});

test("renders nothing when no import session is open", () => {
  // useStudio always returns a value in production; mirror that so the component
  // reaches its session guard rather than throwing on the destructure.
  studio.value = { bus, client: null, ctx };
  const ui = createUiStore();
  const { container } = render(
    <WithViewer store={ui} viewer={viewerWith({ limits: { itineraries: ITINERARY_CAP } })}>
      <MantineProvider>
        <MountayaElementsProvider>
          <ImportItineraryContent />
        </MountayaElementsProvider>
      </MantineProvider>
    </WithViewer>,
  );

  expect(container.querySelector("button")).toBeNull();
});

test("the panel shows the file dropzone with no source selector once an activity is chosen", () => {
  renderWith(seed({ activityId: "activity-hike" }));

  // The dropzone is always shown (the format is auto-detected from the dropped
  // file), so there is no "Source" chooser and no external-id branch: just the
  // dropzone prompt.
  expect(screen.getByText("Drop a track or click to browse")).toBeTruthy();
  expect(screen.queryByText("Source")).toBeNull();
  expect(screen.queryByText("Fetch route")).toBeNull();
});

test("the primer sits between the activity and the dropzone, where it bridges them", () => {
  renderWith(seed({ activityId: "activity-hike" }));

  // The activity is the profile the matching runs under and the primer is what the
  // matching does with it, so the primer belongs between the two. Below the drop
  // target they would be read during the wait, when the answer is already computing.
  const activityLabel = screen.getByText("What happens next");
  const dropzone = screen.getByText("Drop a track or click to browse");
  const chooser = screen.getByLabelText(/^Activity/);

  expect(
    chooser.compareDocumentPosition(activityLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    activityLabel.compareDocumentPosition(dropzone) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("the primer says what the reader gets, not only what we run", () => {
  renderWith(seed({ activityId: "activity-hike" }));

  // Each line is one of the guide's arguments at a glance: the input, the matching,
  // and what comes out of it. The middle one is the import's whole value, and until a
  // preview resolves nothing else on this surface mentions it.
  expect(screen.getByText("We read your track and the elevation along it")).toBeTruthy();
  expect(
    screen.getByText(
      "We match it to the real trail network, so a drifting line lands back on the path",
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      "Distance and climb come off the mapped trail, and every segment stays editable",
    ),
  ).toBeTruthy();
});

/**
 * dropzoneRoot resolves the root of Mantine's Dropzone (class mantine-Dropzone-root), which exists
 * once the drop target's chunk has loaded and the target has replaced its stand-in. Mantine sets
 * data-disabled on that root when the dropzone is disabled, and reading the root rather than the
 * document keeps a disabled action Button from matching.
 */
const dropzoneRoot = (container: HTMLElement): Promise<Element> =>
  waitFor(() => {
    const root = container.querySelector(".mantine-Dropzone-root");
    if (root === null) {
      throw new Error("the drop target has not mounted");
    }

    return root;
  });

test("the dropzone is disabled until an activity is chosen", async () => {
  const { container } = renderWith(seed({ activityId: null }));

  expect((await dropzoneRoot(container)).hasAttribute("data-disabled")).toBe(true);
});

test("the dropzone is enabled once an activity is chosen", async () => {
  const { container } = renderWith(seed({ activityId: "activity-hike" }));

  // Read off the mounted root: an absent root has no data-disabled either, and that is the
  // stand-in shown while the chunk loads.
  expect((await dropzoneRoot(container)).hasAttribute("data-disabled")).toBe(false);
});

test("the input shell shows none of the metadata or Import controls, which belong to the staging step", () => {
  // The shell is input-only: the name, organization, visibility, collections,
  // granularity, and the Import action all live in the unified panel's staging step
  // (ItineraryNavDetail), so none of them render here.
  renderWith(seed({ activityId: "activity-hike" }));

  expect(screen.queryByText("Organization")).toBeNull();
  expect(screen.queryByText("Visibility")).toBeNull();
  expect(screen.queryByRole("button", { name: "collections" })).toBeNull();
  expect(screen.queryByText("Auto-split")).toBeNull();
  expect(screen.queryByText("Single segment")).toBeNull();
  expect(screen.queryByRole("button", { name: "Import itinerary" })).toBeNull();
});

test("the back affordance discards the import behind the shared discard-confirm prompt", () => {
  renderWith(seed({ activityId: "activity-hike" }));

  fireEvent.click(screen.getByRole("button", { name: "Back to itineraries" }));
  // The discard tool itself raises the shared unsaved-changes confirm when an edit
  // is open, so the affordance dispatches the bare action.
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.import.discard", {});
});

test("a fresh import seeds the activity to the first in the catalog through setActivity", () => {
  // The shell opens with no activity; an effect seeds the first catalog activity so
  // the dropzone un-gates, matching the create + suggest flows. The name seeds run in
  // the staging form, which owns the draft the name field reflects.
  renderWith(seed({ activityId: null }));

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.import.setActivity", {
    activityId: "activity-hike",
  });
});

test("the dropzone is disabled at the itinerary cap even with an activity chosen", async () => {
  // A viewer over the ceiling the harness states: the shell disables the dropzone so import
  // is gated up front, even though an activity is chosen.
  listedItineraries = itinerariesOf(3);

  const { container } = renderWith(seed({ activityId: "activity-hike" }));

  expect((await dropzoneRoot(container)).hasAttribute("data-disabled")).toBe(true);
});

test("the module publishes its own names and none of the studio's", () => {
  // The file rules are the studio's and are read from the studio. Published again from here,
  // each is a second path to one name, and a build that follows it keeps an import nothing uses.
  expect(Object.keys(importContentModule)).toEqual(["ImportItineraryContent"]);
});

test("the body holds its parts and no blank text between them", () => {
  renderWith(seed({ activityId: "activity-hike" }));

  // The body is the stack the primer sits in, between the activity and the drop target.
  const body = screen.getByText("What happens next").closest(".mantine-Stack-root")?.parentElement;
  const texts = Array.from(body?.childNodes ?? []).filter(
    (node) => node.nodeType === Node.TEXT_NODE,
  );

  expect(body?.classList.contains("mantine-Stack-root")).toBe(true);
  expect(texts).toEqual([]);
});

test("every extension the dropzone accepts routes to a file format", () => {
  // The format is read off the dropped file's name, so the always-mounted dropzone never
  // accepts an extension it cannot route.
  const fileProviders = new Set<string>(IMPORT_FILE_FORMATS.map((format) => format.provider));
  for (const extension of new Set(Object.values(importDropzoneAccept).flat())) {
    expect(fileProviders.has(detectFileProvider(`name${extension}`) ?? "")).toBe(true);
  }
});

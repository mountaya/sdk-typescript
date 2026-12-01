// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Itinerary } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import type { MirroredSearch, StudioUrlSeam } from "@mountaya/studio";
import {
  type Activity,
  type ActivityCapabilities,
  type CategoryActivities,
  createUiStore,
  type StudioToolOutputs,
  type ToolResult,
  type ToolResultOf,
  type UiStoreApi,
} from "@mountaya/studio";

import {
  StudioBillingGateProvider,
  type StudioBillingGateSeam,
} from "../../headless/providers/billingGate.js";
import { makeItinerary } from "../../testing/itinerary.js";
import { unsettledViewer, viewerWith } from "../../testing/viewer.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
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

/**
 * catalogWith builds a one-category, one-activity grouped catalog with the given
 * engine capabilities, so a test drives the post-create arm off an activity that
 * offers both engines (which arms directions, the engine it leads with) or a single
 * one (which arms that one engine).
 */
const catalogWith = (activity: {
  capabilities: ActivityCapabilities;
  id: string;
  name: string;
  slug: Activity["slug"];
}): readonly CategoryActivities[] => [
  {
    children: [
      {
        capabilities: activity.capabilities,
        id: activity.id,
        locales: {
          de: null,
          en: { name: activity.name },
          es: null,
          fr: null,
          it: null,
          ja: null,
          zh: null,
        },
        slug: activity.slug,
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

// The both-engine default: an activity that can be routed AND drawn freehand. A create
// under it arms the first segment in directions, the engine it leads with; the freehand
// alternative stays one click away on the AddSegmentButton menu.
const bothEngineCatalog = catalogWith({
  capabilities: { analysis: true, default_speed: 5, directions: true, linestring: true },
  id: "activity-hike",
  name: "Hiking",
  slug: "hiking-and-trail",
});
// A directions-only activity: one unambiguous engine, so a create auto-arms the first
// segment in directions.
const directionsOnlyCatalog = catalogWith({
  capabilities: { analysis: true, default_speed: 18, directions: true, linestring: false },
  id: "activity-road",
  name: "Road cycling",
  slug: "road-cycling",
});
// A freehand-only activity: equally unambiguous, so a create auto-arms the first segment
// in the linestring engine.
const freehandOnlyCatalog = catalogWith({
  capabilities: { analysis: true, default_speed: 3, directions: false, linestring: true },
  id: "activity-ski",
  name: "Ski touring",
  slug: "ski-touring",
});

// The catalog the studio's own seam serves; defaults to the both-engine hike and a test
// swaps it to a single-engine activity to exercise each engine the post-create arm resolves
// to.
let categories: readonly CategoryActivities[] = bothEngineCatalog;

// The create/staging surfaces read useItineraries (via useItineraryUsage) through a mutable
// holder so a test drives the itinerary-limit gate.
let listedItineraries: Itinerary[] = [];

/**
 * The node the host offers where the reader's agreement sets the limit.
 *
 * Written out here rather than asserted as a string this package ships, because it does not
 * belong to the studio: the agreement, its limits and what the host offers about them are the
 * host's, and a suite spelling it would be asserting an application's copy from inside the studio.
 */
const LIMIT_PROMPT = "the host's limit prompt";

/** The refusals the host took off the form's hands, in order. */
const refusals: { result: ToolResult; retry: () => void }[] = [];

/** The organization of each question the form put to the billing seam, in order. */
const gateOrganizations: (string | null)[] = [];

/**
 * The host's own billing binding, as the studio reads it: one seam, answering per organization.
 *
 * `handleRefusal` ANSWERS rather than records: returning true is the host saying it has opened
 * its own resolution and will replay the submit, which is what withholds the inline error the
 * form would otherwise show. A stand-in returning false would leave the create reporting the
 * refusal itself, and the case below would pass for the wrong reason.
 */
const billingGate: StudioBillingGateSeam = (organizationId) => {
  gateOrganizations.push(organizationId);

  return gateFor();
};

const gateFor = (): ReturnType<StudioBillingGateSeam> => ({
  handleRefusal: (result, retry) => {
    if (result.ok || result.code !== "limit-reached") {
      return false;
    }
    refusals.push({ result, retry });

    return true;
  },
  limitPrompt: <span>{LIMIT_PROMPT}</span>,
});

/** itinerariesOf builds `count` minimal itineraries, as the listing the limit gate counts holds them. */
const itinerariesOf = (count: number): Itinerary[] =>
  Array.from({ length: count }, (_unused, index) =>
    makeItinerary({ id: `it-${index}`, name: `Itinerary ${index}` }),
  );

// The host resolves its client, its cache and its activity catalog through the data family;
// none of them is what this suite is about, so the package is stubbed at its own specifier. The
// writable-organization options come off the studio context, which defaults to none, and with
// no organization the create omits the id and renders no picker, which these flows allow.
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useActivities: () => ({ data: [] }),
    // The create/staging surfaces read useItineraries (via useItineraryUsage) for the
    // itinerary-limit gate; the mutable holder defaults empty so the create form stays
    // under the limit and a test can push it to the cap.
    useItineraries: () => ({
      data: listedItineraries,
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
    }),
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
  };
});

/**
 * The URL slice the form writes through, recorded as an ordered list.
 *
 * Asserting on the SEAM rather than on a router mock is what makes these cases describe the
 * form: it states which keys it owns and the host decides what a write means, so a suite that
 * spied on `navigate` would be asserting an application's binding from inside a component
 * that has none.
 */
const urlWrites: MirroredSearch[] = [];
// A spy rather than a plain closure, because one case orders the write against the dispatches
// around it: `invocationCallOrder` is a monotonic counter shared across mocks, which is the
// only thing that can compare calls on two different stand-ins.
const urlWrite = vi.fn((patch: MirroredSearch) => {
  urlWrites.push(patch);
});
// One object, since a reader compares two reads of the mirrored slice by identity.
const emptySearch: MirroredSearch = {};
const urlSeam: StudioUrlSeam = {
  read: () => emptySearch,
  readOnce: () => emptySearch,
  subscribe: () => () => {},
  write: urlWrite,
};

// Stub the collections picker: this suite tests the form (its mount position +
// the create dispatch), not the picker internals, which carry their own tests and
// run TanStack queries of their own. The stub records its mode + entity so the order/wiring
// assertions read off a marker.
// The module the form itself reaches, not the package entry point: every import inside this
// package is relative, so a stub hung on the barrel is never the one the form resolves. PARTIAL
// as well, so a name the picker's module gains tomorrow meets the real thing rather than
// undefined.
vi.mock("../../collections/components/CollectionMultiSelect.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../collections/components/CollectionMultiSelect.js")
  >()),
  CollectionMultiSelect: ({ disabled, mode }: { disabled?: boolean; mode?: string }) => (
    <div data-collections-held={disabled === true} data-collections-mode={mode ?? "live"} />
  ),
}));
// The organization chooser draws nothing for a viewer with no writable organization, which is
// the viewer of this suite. Its stand-in states whether the form holds it.
vi.mock("../../primitives/components/OrganizationSelect.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../primitives/components/OrganizationSelect.js")>()),
  OrganizationSelect: ({ disabled }: { disabled?: boolean }) => (
    <div data-organization-held={disabled === true} />
  ),
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

/** What `studio.itinerary.create` answers, as its contract states it. */
type Created = ToolResultOf<StudioToolOutputs, "studio.itinerary.create">;

/** The id the create answers with where a case states no other. */
const CREATED_ID = "it-1";

/**
 * created is the answer of a create that landed and took the editor: the new itinerary's id,
 * and the collections it could not be attached to. Typed by the verb's own output, since the
 * form reads both members.
 */
const created = (itineraryId: string, failedCollectionIds: string[] = []): Created => ({
  data: { failedCollectionIds, itineraryId },
  ok: true,
  summary: "",
});

/** answers is the spy's default: the create's stated answer, and a plain `ok` for the rest. */
const answers = async (tool: string): Promise<ToolResult> =>
  tool === "studio.itinerary.create" ? created(CREATED_ID) : { ok: true, summary: "" };

// The form dispatches through the studio's own hook, overridden below onto this spy so a case
// reads the verb and its payload.
const dispatch = vi.fn<(tool: string, input: unknown) => Promise<ToolResult>>(answers);

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { ItineraryForm } = await import("./ItineraryForm.js");

const editItinerary = {
  activity_id: "activity-hike",
  created_by: { id: "user-1" },
  id: "it-1",
  name: "Test itinerary",
  segments: [],
  waypoints: [],
} as unknown as ItineraryWithDetails;

/** The client every tree of a case shares, so rendering the form again keeps its queries. */
const queryClient = new QueryClient();

const formTree = (
  itinerary: ItineraryWithDetails | null,
  props: Partial<Parameters<typeof ItineraryForm>[0]> = {},
) => (
  <QueryClientProvider client={queryClient}>
    <MantineProvider>
      <MountayaElementsProvider>
        {/* A settled viewer with no organization: the create omits the organization id
              (the server defaults to the auth organization) and no writable-org picker renders,
              which these flows allow. SETTLED, because the itinerary cap is read off the
              viewer seam, which answers "no ceiling" until a session lands, so an unsettled
              viewer exercises the unlimited path rather than the gate. The form also reads the
              shared agentDriving flag off the host's UI store to freeze its inputs while the
              co-pilot drives; a fresh store leaves them live. */}
        <MountayaStudioHost
          behavior={{ url: urlSeam }}
          data={{ viewer: viewerWith({ limits: { itineraries: 3 } }) }}
        >
          <StudioBillingGateProvider seam={billingGate}>
            <ItineraryForm itinerary={itinerary} {...props} />
          </StudioBillingGateProvider>
        </MountayaStudioHost>
      </MountayaElementsProvider>
    </MantineProvider>
  </QueryClientProvider>
);

const renderForm = (
  itinerary: ItineraryWithDetails | null,
  props: Partial<Parameters<typeof ItineraryForm>[0]> = {},
) => render(formTree(itinerary, props));

/**
 * renderStaging mounts the staging form over a seeded import session. `strict` wraps it
 * in StrictMode, whose double-invoked mount effects are the condition a name seed has to
 * hold under: both passes run against the same render closure, so a seed guarding on the
 * store value alone reads an empty name twice and fires twice.
 */
const renderStaging = (uiStore: UiStoreApi, strict = false) => {
  const tree = (
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost data={{ store: uiStore, viewer: unsettledViewer() }}>
            <StudioBillingGateProvider seam={billingGate}>
              <ItineraryForm draftFlow="import" itinerary={null} />
            </StudioBillingGateProvider>
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>
  );

  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
};

/**
 * stagingStore builds a UI store holding an open import session with a resolved draft,
 * so the staging form mounts against the shape the studio hands it. `sourceName` is the
 * name the preview parsed out of the dropped file; passing "" models a file that
 * carried none, which is what sends the seed to the friendly generator.
 */
const stagingStore = (sourceName: string): UiStoreApi => {
  const store = createUiStore();
  store.getState().openImport("gpx");
  // A staged draft answers for the form while its surface shows.
  store.getState().setOpenContent("import");
  store.getState().setImportPreview({
    activity_id: "activity-hike",
    name: sourceName,
    segments: [],
    warnings: [],
    waypoints: [],
  });
  store.getState().setImportDraft({ activityId: "activity-hike", segments: [], waypoints: [] });
  store.getState().setImportStatus({ kind: "ready" });

  return store;
};

/**
 * seededNames lists, in order, every name the form asked to set. The dispatcher is a
 * spy, so the store never echoes the write back: exactly the condition the seed has
 * to be correct under, and it makes the ORDER of the writes readable, where the
 * field's final value would only show the last one.
 */
const seededNames = (): string[] =>
  dispatch.mock.calls
    .filter(([tool]) => tool === "studio.itinerary.import.setName")
    .map(([, input]) => (input as { name: string }).name);

beforeEach(() => {
  // Reset BOTH the recorded calls and the implementation: the error/warning tests
  // install a per-test mockImplementation, which mockClear alone would leak into
  // later tests, so the default ok result is restored here.
  dispatch.mockReset();
  dispatch.mockImplementation(answers);
  urlWrite.mockClear();
  urlWrites.length = 0;
  categories = bothEngineCatalog;
  listedItineraries = [];
  refusals.length = 0;
  gateOrganizations.length = 0;
});

// The catalog is a context read rather than a query, so the override belongs to the module
// that owns the context: on the data package it would name nothing.
vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  useStudioActivities: () => categories,
}));

// The studio's own dispatch, which is what every surface here reaches for: the published
// hook over the provider's bus, so the spy records `(name, input)` (the verb and its
// payload) rather than a context nothing asserts on.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

test("staging names the itinerary after the file, not after a generated default", async () => {
  renderStaging(stagingStore("TRAIL RUN 102K"));

  // The reader dropped a file that names itself. Throwing that away and inventing
  // two random words makes them re-type something they already supplied.
  await waitFor(() => expect(seededNames().length).toBeGreaterThan(0));
  expect(seededNames().at(-1)).toBe("TRAIL RUN 102K");
});

test("staging keeps the file's name through React's double-invoked mount", async () => {
  renderStaging(stagingStore("TRAIL RUN 102K"), true);

  // Both mount passes read the same empty name off the store, because the write is
  // async and nothing has re-rendered yet. A seed that generates under that guard
  // fires twice and its second write lands after the source name, so the file's own
  // name has to be what EVERY pass settles on, not merely the last one.
  await waitFor(() => expect(seededNames().length).toBeGreaterThan(0));
  expect(new Set(seededNames())).toEqual(new Set(["TRAIL RUN 102K"]));
});

test("staging falls back to ONE generated name when the file carries none", async () => {
  renderStaging(stagingStore(""), true);

  // A nameless file still gets a non-blank field. The point is that a re-run reuses
  // the name it already generated rather than rolling a different pair of words
  // under the reader.
  await waitFor(() => expect(seededNames().length).toBeGreaterThan(0));
  const names = seededNames();
  expect(new Set(names).size).toBe(1);
  expect(names[0]).not.toBe("");
});

test("staging never replaces a name the reader typed", () => {
  const store = stagingStore("TRAIL RUN 102K");
  // The reader got here, typed their own name, and a re-preview then resolved.
  store.getState().setImportName("Sella Ronda recce");

  renderStaging(store);

  // Nothing is seeded over it: the field is the reader's once it no longer matches what
  // the seed wrote. Asserted synchronously: render flushes effects inside act() and the
  // seed dispatches from the effect body, so a seed that would run has run by here.
  expect(seededNames()).toEqual([]);
});

test("create mode pre-fills a non-empty name and enables the activity chooser", () => {
  renderForm(null);

  const name = screen.getByLabelText(/Name/) as HTMLInputElement;
  expect(name.value.length).toBeGreaterThan(0);

  // The activity select is editable while creating; its placeholder is the
  // unambiguous handle (the Select's label text is duplicated in the markup).
  const activity = screen.getByPlaceholderText("Pick an activity") as HTMLInputElement;
  expect(activity.disabled).toBe(false);
});

test("create mode submit dispatches studio.itinerary.create and opens the new itinerary", async () => {
  renderForm(null);

  // Pick the activity, then submit.
  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.create",
      expect.objectContaining({ activityId: "activity-hike" }),
    ),
  );
  await waitFor(() => expect(urlWrites.length).toBeGreaterThan(0));
});

test("create mode always submits a private-by-default itinerary and renders no visibility control", async () => {
  renderForm(null);

  // Visibility is authored later in the embed wizard, not in this form, so the
  // create surface shows no visibility control and always sends the
  // private-by-default literal.
  expect(screen.queryByText("Visibility")).toBeNull();
  expect(screen.queryByText("Public")).toBeNull();

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.create",
      expect.objectContaining({ isPrivate: true }),
    ),
  );
});

test("create mode mounts the controlled collections picker below the name field with no visibility control", () => {
  const { container } = renderForm(null);

  // The create branch renders the picker in controlled mode, below the
  // identity fields, so the order reads fields -> Organization -> Collections with
  // no visibility control sitting between them.
  const collections = container.querySelector("[data-collections-mode]");
  expect(collections?.getAttribute("data-collections-mode")).toBe("controlled");

  // The create form renders no visibility control: visibility is authored later in the
  // embed wizard.
  expect(screen.queryByText("Visibility")).toBeNull();

  // The name field precedes the collections marker in document order.
  const name = screen.getByLabelText(/Name/);
  expect(
    collections && name.compareDocumentPosition(collections) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("create mode threads the chosen collections through studio.itinerary.create", async () => {
  renderForm(null);

  // Pick the activity, then submit. The picker is stubbed so the form holds an
  // empty collections list; an empty list is omitted from the create input.
  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.create",
      expect.objectContaining({ collectionIds: undefined }),
    ),
  );
});

test("create mode surfaces an HTTP failure in the shared inline error above the footer", async () => {
  renderForm(null);
  // The create rejects: the form surfaces it in the shared inline error rather than
  // failing silently, and leaves the form intact to retry. The result carries no machine code,
  // so the SERVER's own sentence stands, never the `error` beside it, which is written for a
  // model and a log and is English whatever language the reader chose.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create"
      ? { detail: "The server is unavailable.", error: "create itinerary: 503", ok: false }
      : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  expect(await screen.findByText("The server is unavailable.")).toBeTruthy();
  expect(screen.queryByText("create itinerary: 503")).toBeNull();
  // The create did not open a segment edit or mirror anything (the failure stopped short).
  expect(urlWrites).toEqual([]);
});

test("create mode surfaces an upgrade-required refusal in the shared inline error", async () => {
  renderForm(null);
  // A refusal the billing gate does not take surfaces the shared inline error like any
  // other, leaving the form intact to retry. The `upgrade-required` code reads as its
  // formError sentence, which states the fact only.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create"
      ? { code: "upgrade-required", error: "create itinerary: 402", ok: false }
      : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  expect(await screen.findByText("This action is not part of your agreement.")).toBeTruthy();
  expect(urlWrites).toEqual([]);
});

/** The sentence the itinerary conflict copy ships with: a create or rename's 409 is a taken name. */
const NAME_TAKEN = "Another itinerary already has this name. Choose a different one.";

test("create mode reads a refused name as taken, not as a request to reload", async () => {
  renderForm(null);
  // The 409 a create answers is a name another itinerary already carries, so the one thing
  // that helps is a different name, which is what the alert asks for.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create"
      ? { code: "conflict", error: "create itinerary: 409", ok: false }
      : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  expect(await screen.findByText(NAME_TAKEN)).toBeTruthy();
  expect(screen.queryByText(/Reload and try again/)).toBeNull();
  expect(urlWrites).toEqual([]);
});

test("create mode hands a refusal the host takes to the host, not to an inline error", async () => {
  renderForm(null);
  // A create refused for a reason the host can resolve is the host's (it opens its own surface
  // and replays this submit) instead of surfacing the refusal's sentence, and leaves the form
  // intact. Which refusals it takes is the host's to say, through `handleRefusal`.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create"
      ? { code: "limit-reached", error: "create itinerary: 429", ok: false }
      : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() => expect(refusals.length).toBe(1));
  expect(refusals[0]?.retry).toBeTypeOf("function");
  // No inline refusal, and the create mirrored nothing (the host owns the next step: it
  // replays the create once it is resolved).
  expect(screen.queryByText("This action is not part of your agreement.")).toBeNull();
  expect(urlWrites).toEqual([]);
});

test("create mode raises a non-blocking warning when some collection attaches fail", async () => {
  renderForm(null);
  // The create succeeds but reports a failed attach: the itinerary was created, so
  // the form raises a map warning rather than an error and proceeds to open the edit.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create" ? created(CREATED_ID, ["col-x"]) : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.alert.show",
      expect.objectContaining({ level: "warning" }),
    ),
  );
});

test("a create saved that nothing names opens nothing, and says the collections were left out", async () => {
  // The API made the create and could not answer it again, with nothing naming the itinerary:
  // the tool closed the surface and reads the listings again. No id to route to, and no segment
  // to arm on an itinerary nobody can name.
  renderForm(null);
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create" ? created("", ["col-x"]) : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.alert.show",
      expect.objectContaining({ level: "warning" }),
    ),
  );
  expect(urlWrites).toEqual([]);
  expect(dispatch).not.toHaveBeenCalledWith(
    "studio.itinerary.segment.editBegin",
    expect.anything(),
  );
  expect(dispatch.mock.calls.filter(([tool]) => tool === "studio.itinerary.create")).toHaveLength(
    1,
  );
});

test("edit mode mounts no collections picker", () => {
  const { container } = renderForm(editItinerary);

  // Editing an existing itinerary offers no membership picker: membership is managed
  // through the dedicated Manage collections modal, so the edit surface renders only
  // the identity fields (and the segment lists the detail panel adds beneath).
  const collections = container.querySelector("[data-collections-mode]");
  expect(collections).toBeNull();
});

test("edit mode renders no visibility control", () => {
  renderForm(editItinerary);

  // Visibility is authored in the embed wizard, not the edit form, so the edit
  // surface shows no live visibility control.
  expect(screen.queryByText("Visibility")).toBeNull();
  expect(screen.queryByText("Public")).toBeNull();
});

test("a both-engine create arms the first segment in directions mode", async () => {
  // The default catalog's activity offers both engines (routed AND freehand). The create
  // does not stop to ask which: it opens segment #1 in directions (the richer engine, and
  // the one defaultEngineForActivity leads with), so the editor lands ready to draw. The
  // Add segment menu still offers Freehand for the segments that follow.
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() => expect(urlWrites.length).toBeGreaterThan(0));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.segment.editBegin",
      expect.objectContaining({
        activitySlug: "hiking-and-trail",
        mode: "directions",
        name: "Segment #1",
      }),
    ),
  );
});

test("a directions-only create arms the first segment in directions mode", async () => {
  // A directions-only activity has one unambiguous engine, so the create keeps the
  // convenience auto-arm: it opens the first segment for editing in directions and seeds
  // the positional "Segment #1" label from defaultSegmentName(0), matching the import +
  // add-segment flows.
  categories = directionsOnlyCatalog;
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Road cycling"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() => expect(urlWrites.length).toBeGreaterThan(0));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.segment.editBegin",
      expect.objectContaining({
        activitySlug: "road-cycling",
        mode: "directions",
        name: "Segment #1",
      }),
    ),
  );
});

test("a freehand-only create arms the first segment in linestring mode", async () => {
  // A freehand-only activity is equally unambiguous, so the create auto-arms the first
  // segment in the linestring engine.
  categories = freehandOnlyCatalog;
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Ski touring"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() => expect(urlWrites.length).toBeGreaterThan(0));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.segment.editBegin",
      expect.objectContaining({
        activitySlug: "ski-touring",
        mode: "linestring",
        name: "Segment #1",
      }),
    ),
  );
});

test("a create navigates to the new itinerary BEFORE arming the first segment", async () => {
  // Every create arms, so the default both-engine catalog exercises the order on the most
  // common path.
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  // The editBegin arm fires only after the new id is mirrored to the URL.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.segment.editBegin", expect.anything()),
  );

  // The create→editor navigation must complete with NO edit armed, or the
  // UnsavedEditsGuard blocks the navigation and a false "unsaved changes" prompt
  // opens. So the order is: create the shell, mirror the new id, THEN arm the first
  // segment. invocationCallOrder is a global monotonic counter across all mocks, so
  // it orders calls on the (separate) dispatch + url spies against each other.
  const dispatchOrderOf = (tool: string): number => {
    const index = dispatch.mock.calls.findIndex(([name]) => name === tool);
    expect(index).toBeGreaterThanOrEqual(0);

    return dispatch.mock.invocationCallOrder[index] ?? Number.POSITIVE_INFINITY;
  };

  const createOrder = dispatchOrderOf("studio.itinerary.create");
  const navigateOrder = urlWrite.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
  const editBeginOrder = dispatchOrderOf("studio.itinerary.segment.editBegin");

  expect(createOrder).toBeLessThan(navigateOrder);
  expect(navigateOrder).toBeLessThan(editBeginOrder);
});

test("edit mode locks the activity and renames on blur", () => {
  const { container } = renderForm(editItinerary);

  // The activity chooser is disabled once the itinerary exists. It is the first
  // input in the form (the Select precedes the name field).
  const activity = container.querySelector("input") as HTMLInputElement;
  expect(activity.disabled).toBe(true);

  // Editing the name and blurring dispatches a rename with the trimmed value.
  const name = screen.getByLabelText(/Name/);
  fireEvent.change(name, { target: { value: "Renamed route" } });
  fireEvent.blur(name);

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.rename", {
    itineraryId: "it-1",
    name: "Renamed route",
  });
});

test("edit mode says a refused rename's name is taken, instead of dropping the refusal", async () => {
  // The field keeps the typed name either way, so a refusal nobody reports reads as a name that
  // was saved. The 409 a rename answers is a name another itinerary already carries, and the
  // itinerary's own conflict copy wins over the server's sentence, as it does on create.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.rename"
      ? {
          code: "conflict",
          detail: "The name is already in use.",
          error: "rename itinerary: 409",
          ok: false,
        }
      : { ok: true, summary: "" },
  );
  renderForm(editItinerary);

  const name = screen.getByLabelText(/Name/);
  fireEvent.change(name, { target: { value: "Taken route" } });
  fireEvent.blur(name);

  expect(await screen.findByText(NAME_TAKEN)).toBeTruthy();
  expect(screen.queryByText("rename itinerary: 409")).toBeNull();
});

test("edit mode clears a refused rename's message once the name is back to the saved one", async () => {
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.rename"
      ? { code: "conflict", error: "rename itinerary: 409", ok: false }
      : { ok: true, summary: "" },
  );
  renderForm(editItinerary);

  const name = screen.getByLabelText(/Name/);
  fireEvent.change(name, { target: { value: "Taken route" } });
  fireEvent.blur(name);
  expect(await screen.findByText(NAME_TAKEN)).toBeTruthy();

  // Back to the name the itinerary already carries: nothing is renamed and nothing is
  // refused any more, so the message goes with the attempt it described.
  fireEvent.change(name, { target: { value: "Test itinerary" } });
  fireEvent.blur(name);

  await waitFor(() => expect(screen.queryByText(NAME_TAKEN)).toBeNull());
  expect(dispatch.mock.calls.filter(([tool]) => tool === "studio.itinerary.rename")).toHaveLength(
    1,
  );
});

test("edit mode shows the activity lock affordance", () => {
  renderForm(editItinerary);

  // The lock tooltip's label is rendered as the lock icon's accessible name.
  expect(
    screen.getByLabelText(
      "The activity drives smart routing and recommendations and can't be changed after creation.",
    ),
  ).toBeTruthy();
});

test("create mode at the itinerary limit shows the host's limit prompt and disables Create", async () => {
  // A viewer whose agreement allows 3 itineraries, with 3 already on file: the host's
  // prompt appears and Create is disabled with the limit's reason before the form is even
  // filled.
  listedItineraries = itinerariesOf(3);
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));

  expect(screen.getByText(LIMIT_PROMPT)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: /^Create and draw on map/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test("create mode below the itinerary limit shows no prompt and enables Create", async () => {
  // Under the limit: no prompt, and once an activity is chosen Create is enabled (the
  // itinerary limit does not gate it).
  listedItineraries = itinerariesOf(1);
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));

  expect(screen.queryByText(LIMIT_PROMPT)).toBeNull();
  expect(
    (screen.getByRole("button", { name: /^Create and draw on map/ }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test("a create opens the itinerary its answer names, whatever the store holds", async () => {
  renderForm(null);
  // The answer states the new itinerary's id. The store is not asked: it holds whatever was
  // activated last, which is another itinerary where a second activation overtook the create's.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.create" ? created("itin-new") : { ok: true, summary: "" },
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(urlWrites).toEqual([{ creating: undefined, itinerary_id: "itin-new" }]),
  );
});

test("edit mode follows a rename made elsewhere, and a blur that changed nothing sends nothing", async () => {
  const view = renderForm(editItinerary);
  const name = () => screen.getByLabelText(/Name/) as HTMLInputElement;
  expect(name().value).toBe("Test itinerary");

  // The header title, the actions menu, the co-pilot and a collaborator all rename the same
  // itinerary, and a rename does not change the id the host keys the form on.
  view.rerender(formTree({ ...editItinerary, name: "Renamed elsewhere" }));

  await waitFor(() => expect(name().value).toBe("Renamed elsewhere"));

  fireEvent.focus(name());
  fireEvent.blur(name());

  expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.rename", expect.anything());
});

test("edit mode keeps a name the reader is typing when a rename lands from elsewhere", async () => {
  const view = renderForm(editItinerary);
  const name = () => screen.getByLabelText(/Name/) as HTMLInputElement;

  fireEvent.change(name(), { target: { value: "Being typed" } });
  view.rerender(formTree({ ...editItinerary, name: "Renamed elsewhere" }));

  expect(name().value).toBe("Being typed");
});

test("create mode at the itinerary limit creates nothing on Enter in the name field", async () => {
  listedItineraries = itinerariesOf(3);
  renderForm(null);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.keyDown(screen.getByLabelText(/Name/), { key: "Enter" });

  // The button is held with the limit's reason, and Enter is the same submit.
  await Promise.resolve();
  expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.create", expect.anything());
});

/** The sentence a control the one-edit rule holds wears, as the studio's copy states it. */
const ONE_EDIT_REASON = "Finish or cancel your current edit first.";

/** renderCreateOver mounts the create form over the UI store handed, with a settled viewer. */
const renderCreateOver = (store: UiStoreApi) =>
  render(
    <QueryClientProvider client={queryClient}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost
            behavior={{ url: urlSeam }}
            data={{ store, viewer: viewerWith({ limits: { itineraries: 3 } }) }}
          >
            <StudioBillingGateProvider seam={billingGate}>
              <ItineraryForm itinerary={null} />
            </StudioBillingGateProvider>
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

test.each([
  [
    "a split pick",
    (store: UiStoreApi) =>
      store.getState().setSegmentSplitPick({ itineraryId: "it-0", segmentId: "seg-a" }),
  ],
  [
    "another create's request",
    (store: UiStoreApi) => store.getState().reserveEditor({ kind: "create" }),
  ],
])(
  "create mode holds Create with the one-edit reason while %s holds the editor",
  async (_what, take) => {
    const store = createUiStore();
    take(store);
    renderCreateOver(store);

    fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
    fireEvent.click(await screen.findByText("Hiking"));

    const create = screen.getByRole("button", {
      name: /^Create and draw on map/,
    }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.mouseEnter(create.parentElement as HTMLElement);
    expect(await screen.findByText(ONE_EDIT_REASON)).toBeTruthy();

    // Enter in the name field is the same submit, and is held by the same rule.
    fireEvent.keyDown(screen.getByLabelText(/Name/), { key: "Enter" });
    await Promise.resolve();
    expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.create", expect.anything());
  },
);

test("create mode shows its own create's request as loading, not as the one-edit rule", async () => {
  // The form's own create holds the editor while its request is out, as the handler does.
  const store = createUiStore();
  dispatch.mockImplementation((tool) => {
    if (tool !== "studio.itinerary.create") {
      return answers(tool);
    }
    store.getState().reserveEditor({ kind: "create" });
    return new Promise<ToolResult>(() => {});
  });
  renderCreateOver(store);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.create", expect.anything()),
  );
  expect(store.getState().editorReservation).not.toBeNull();
  // The reason rides the button's name when it holds the button.
  expect(document.body.textContent).not.toContain(ONE_EDIT_REASON);
});

test("create mode frees Create once the editor is free again", async () => {
  const store = createUiStore();
  store.getState().setSegmentSplitPick({ itineraryId: "it-0", segmentId: "seg-a" });
  renderCreateOver(store);

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  act(() => store.getState().setSegmentSplitPick(null));

  expect(
    (screen.getByRole("button", { name: /^Create and draw on map/ }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test("create mode asks the billing gate about no organization as null", () => {
  // The viewer of this harness has no writable organization, so the create names none.
  renderForm(null);

  expect(gateOrganizations.length).toBeGreaterThan(0);
  expect(gateOrganizations.every((organizationId) => organizationId === null)).toBe(true);
});

test("staging places nothing of the host's billing gate beside its fields", () => {
  // The limit prompt and the refusal ride the Create footer, which this form does not render, so
  // the form puts no question to the seam for any organization its picker holds.
  const store = stagingStore("TRAIL RUN 102K");
  store.getState().setImportName("Sella Ronda");
  renderStaging(store);

  expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Sella Ronda");
  expect(gateOrganizations).toEqual([]);
});

test("staging holds its fields while the draft's commit is out", () => {
  const store = stagingStore("TRAIL RUN 102K");
  store.getState().setImportName("Sella Ronda");
  renderStaging(store);

  // The commit holds the session: a setter sent meanwhile is refused with `conflict`.
  act(() => store.getState().reserveEditor({ kind: "create", session: "import" }));

  expect((screen.getByLabelText(/Name/) as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByPlaceholderText("Pick an activity").hasAttribute("disabled")).toBe(true);
  expect(
    document.querySelector("[data-organization-held]")?.getAttribute("data-organization-held"),
  ).toBe("true");
  expect(
    document.querySelector("[data-collections-held]")?.getAttribute("data-collections-held"),
  ).toBe("true");
});

test("staging leaves its fields live while another flow's create is out", () => {
  const store = stagingStore("TRAIL RUN 102K");
  store.getState().setImportName("Sella Ronda");
  renderStaging(store);

  act(() => store.getState().reserveEditor({ kind: "create" }));

  expect((screen.getByLabelText(/Name/) as HTMLInputElement).disabled).toBe(false);
});

test.each(["settling", "previewing"] as const)(
  "staging leaves the activity chooser live while a changed option is %s, and says a preview is pending",
  (kind) => {
    const store = stagingStore("TRAIL RUN 102K");
    store.getState().setImportName("Sella Ronda");
    renderStaging(store);

    act(() => store.getState().setImportStatus({ kind }));

    // A second change joins the one settling, or stops the preview it sent and settles again, so
    // nothing the reader needs is held while they wait.
    expect(screen.getByPlaceholderText("Pick an activity").hasAttribute("disabled")).toBe(false);
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Updating the segments for your changes…");

    act(() => store.getState().setImportStatus({ kind: "ready" }));

    expect(screen.queryByRole("status")).toBeNull();
  },
);

test("staging shows the activity a pending preview was asked for, not the draft's it replaces", () => {
  // Two activities, so the chooser can show one the draft does not carry yet.
  const [foot] = bothEngineCatalog;
  const [road] = directionsOnlyCatalog;
  if (foot === undefined || road === undefined) {
    throw new Error("the catalogs hold no category");
  }
  categories = [{ ...foot, children: [...foot.children, ...road.children] }];
  const store = stagingStore("TRAIL RUN 102K");
  store.getState().setImportName("Sella Ronda");
  renderStaging(store);
  const chooser = screen.getByPlaceholderText("Pick an activity") as HTMLInputElement;
  expect(chooser.value).toBe("Hiking");

  // The reader picks road cycling: the session holds it and its preview is settling.
  act(() => {
    store.getState().setImportActivity("activity-road");
    store.getState().setImportStatus({ kind: "settling" });
  });

  expect(chooser.value).toBe("Road cycling");

  // The preview is refused: the draft on screen is still the hike one, and the chooser says so.
  act(() => store.getState().setImportStatus({ kind: "error", message: "Rate limit exceeded." }));

  expect(chooser.value).toBe("Hiking");
});

test("staging leaves a name field the reader emptied empty", async () => {
  const store = stagingStore("TRAIL RUN 102K");
  renderStaging(store);

  await waitFor(() => expect(seededNames()).toEqual(["TRAIL RUN 102K"]));

  // The bus writes the seed, and the reader then selects the name and deletes it, meaning to
  // type another. The spy stands in for the bus, so both writes are made on the store.
  act(() => {
    store.getState().setImportName("TRAIL RUN 102K");
  });
  act(() => {
    store.getState().setImportName("");
  });

  expect(seededNames()).toEqual(["TRAIL RUN 102K"]);
});

/** stageImport opens another import on a store and stages the draft its file previews to. */
const stageImport = (store: UiStoreApi, sourceName: string): void => {
  store.getState().openImport("gpx");
  store.getState().setOpenContent("import");
  store.getState().setImportPreview({
    activity_id: "activity-hike",
    name: sourceName,
    segments: [],
    warnings: [],
    waypoints: [],
  });
  store.getState().setImportDraft({ activityId: "activity-hike", segments: [], waypoints: [] });
  store.getState().setImportStatus({ kind: "ready" });
};

test("a second import met by the mounted staging form is named after its own file", async () => {
  const store = stagingStore("FIRST FILE");
  renderStaging(store);

  await waitFor(() => expect(seededNames()).toEqual(["FIRST FILE"]));

  // The spy stands in for the bus, so the first seed is written on the store.
  act(() => {
    store.getState().setImportName("FIRST FILE");
  });

  // A host that keeps the form mounted across two imports hands it a second session, whose
  // name nobody has seeded: the seed written for the first says nothing about it.
  act(() => {
    stageImport(store, "SECOND FILE");
  });

  await waitFor(() => expect(seededNames()).toEqual(["FIRST FILE", "SECOND FILE"]));
});

test("another file previewed in the same import replaces the name seeded for the first", async () => {
  const store = stagingStore("FIRST FILE");
  renderStaging(store);

  await waitFor(() => expect(seededNames()).toEqual(["FIRST FILE"]));
  act(() => {
    store.getState().setImportName("FIRST FILE");
  });

  // A step back to the file step drops the draft and keeps the session with its name. The
  // name is still the form's own seed, so the next file's name takes its place.
  act(() => {
    store.getState().setImportPreview(null);
    store.getState().setImportDraft(null);
    store.getState().setImportStatus({ kind: "idle" });
  });
  act(() => {
    store.getState().setImportPreview({
      activity_id: "activity-hike",
      name: "SECOND FILE",
      segments: [],
      warnings: [],
      waypoints: [],
    });
    store.getState().setImportDraft({ activityId: "activity-hike", segments: [], waypoints: [] });
    store.getState().setImportStatus({ kind: "ready" });
  });

  await waitFor(() => expect(seededNames()).toEqual(["FIRST FILE", "SECOND FILE"]));
});

test("edit mode starts again for another itinerary, with no text or refusal of the first", async () => {
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.itinerary.rename"
      ? { code: "conflict", error: "rename itinerary: 409", ok: false }
      : { ok: true, summary: "" },
  );
  const view = renderForm(editItinerary);
  const name = () => screen.getByLabelText(/Name/) as HTMLInputElement;

  fireEvent.change(name(), { target: { value: "Typed for the first" } });
  fireEvent.blur(name());
  expect(await screen.findByText(NAME_TAKEN)).toBeTruthy();
  dispatch.mockClear();

  // The host hands the mounted form another itinerary, with no `key` of its own to start it
  // again. What was typed for the first, and what the first was told, are the first's.
  view.rerender(formTree({ ...editItinerary, id: "it-2", name: "Second itinerary" }));

  expect(name().value).toBe("Second itinerary");
  expect(screen.queryByText(NAME_TAKEN)).toBeNull();

  fireEvent.focus(name());
  fireEvent.blur(name());
  await Promise.resolve();

  expect(dispatch).not.toHaveBeenCalledWith("studio.itinerary.rename", expect.anything());
});

test("a create arms its first segment under an id from the host's ids seam", async () => {
  // A host that pins ids for a replay gets its own from every handler. The first segment's id is
  // minted by this surface, and one drawn from the browser would be the one id of the run the
  // host did not state.
  render(
    <QueryClientProvider client={queryClient}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost
            behavior={{ seams: { ids: { next: () => "pinned-segment-id" } }, url: urlSeam }}
            data={{ viewer: viewerWith({ limits: { itineraries: 3 } }) }}
          >
            <StudioBillingGateProvider seam={billingGate}>
              <ItineraryForm itinerary={null} />
            </StudioBillingGateProvider>
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));
  fireEvent.click(await screen.findByText("Hiking"));
  fireEvent.click(screen.getByRole("button", { name: /^Create and draw on map/ }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.segment.editBegin",
      expect.objectContaining({ segmentId: "pinned-segment-id" }),
    ),
  );
});

/** formReports is what the form told the studio it holds unsaved, in order. */
const formReports = (): boolean[] =>
  dispatch.mock.calls
    .filter(([tool]) => tool === "studio.edit.formUnsaved.set")
    .map(([, input]) => (input as { unsaved: boolean }).unsaved);

test("an untouched create reports nothing unsaved, whatever it chose by itself as it opened", async () => {
  renderForm(null);
  // The activity and the organization the form chooses by itself land after the mount.
  await waitFor(() => {
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).not.toBe("");
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(formReports()).toEqual([]);
});

test("a create whose name the reader typed reports it unsaved, and stops once it unmounts", async () => {
  const { unmount } = renderForm(null);
  const name = screen.getByLabelText(/Name/);

  fireEvent.change(name, { target: { value: "My own name" } });
  await waitFor(() => {
    expect(formReports()).toEqual([true]);
  });

  unmount();
  expect(formReports()).toEqual([true, false]);
});

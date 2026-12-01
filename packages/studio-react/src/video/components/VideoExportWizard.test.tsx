// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";
import { MountayaProvider } from "@mountaya/client-react";
import type { MountayaMapOptions } from "@mountaya/elements";
import { cameraPlanGenerators, type RouteGeometry } from "@mountaya/elements/camera";
import type { TileRequestTransform } from "@mountaya/elements/editor";
import {
  createUiStore,
  type StudioToolContext,
  type StudioViewer,
  type ToolBus,
  type ToolResult,
  type UiStoreApi,
  type VideoExport,
} from "@mountaya/studio";
import type { RecoveryAddendum } from "@mountaya/studio/agent";
import { studioStrings } from "@mountaya/studio/strings";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioHostRegistryProvider } from "../../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";
import { viewerWith } from "../../testing/viewer.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal/Menu read matchMedia; happy-dom omits it.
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

// A spy bus captures the tools the wizard dispatches; every wizard surface reads
// it through useStudio, so stub the provider hook to hand back the spy bus + a
// bare ctx and the no-op video-map register/unregister the preview calls.
// Typed as any answer a verb gives, so a case can hand the record a refusal.
const dispatch = vi.fn(async (): Promise<ToolResult> => ({ ok: true, summary: "" }));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx = { capabilities: new Set() } as unknown as StudioToolContext;

// The wizard's map registers itself into the host registry rather than into a module the
// harness can stub, so the harness mounts one, with the spy bus on it, since the video verbs
// this suite asserts on ride the same seam a surface reaches for.
const registry = fakeStudioHostRegistry({ bus });

// The preview surface mounts the MapLibre MapView, which cannot run under
// happy-dom; stub it to a plain element that never reports a client (so the wizard
// map stays null and the preview's seeding + start effects no-op) and increments a
// hoisted counter on mount, so a test can assert the map mounts exactly once across
// every step: the persistent-stage invariant.
const mapMounts = vi.hoisted(() => {
  const state = { count: 0 };

  return {
    record: () => {
      state.count += 1;
    },
    state,
  };
});

vi.mock("@mountaya/elements-react/editor", async (importOriginal) => ({
  // Only the canvas is replaced. The rest of the entry is the studio's store-to-map bindings,
  // and a stub that named them would have to grow an entry every time one is adopted, while
  // silently reporting the studio as working with none of them wired.
  ...(await importOriginal<typeof import("@mountaya/elements-react/editor")>()),
  ViewerMapView: () => {
    // record is a stable hoisted reference, so empty deps fire it once per map
    // mount: the persistent-stage invariant the tests assert.
    // oxlint-disable-next-line react/exhaustive-deps -- the hoisted function depends on nothing.
    useEffect(mapMounts.record, []);

    return <div data-testid="preview-map" />;
  },
}));

// The preview's seeding hook reads the layers catalogue off the map; the
// route-sync + itinerary-name hooks read the exported itinerary's detail through
// useItinerary. A mutable holder lets a test feed a loaded detail (for the header
// name) while the default leaves the detail absent (so the seed early-returns while
// the wizard map is null and the route sync never dispatches a null route on open).
// A loaded detail carries empty segments/waypoints so the route-sync hook (sharing
// this mock) can flatten it without crashing on a missing segments array.
const itineraryData = vi.hoisted(
  () =>
    ({ value: undefined }) as {
      value:
        | {
            has_unpublished_changes?: boolean;
            name: string;
            organization_id?: string | null;
            segments: unknown[];
            status?: string;
            waypoints: unknown[];
          }
        | undefined;
    },
);

/**
 * loadedDetail is a settled itinerary detail with a live publication. The wizard
 * previews and records the PUBLISHED itinerary, so a detail with no publication puts
 * the shell on the publish-panel branch (no map, Record disabled), which is correct behaviour
 * but not what these tests are about; the publication branches have their own tests.
 */
const loadedDetail = (overrides?: {
  hasUnpublishedChanges?: boolean;
  name?: string;
  organizationId?: string | null;
}) => ({
  has_unpublished_changes: overrides?.hasUnpublishedChanges ?? false,
  name: overrides?.name ?? "Tour",
  organization_id: overrides?.organizationId,
  segments: [],
  status: "published",
  waypoints: [],
});

// The organization wizard's director slot gates on the same availability read the
// co-pilot panel uses; resolve it settled + writable + configured so the slot
// mounts the live chat (the gating branches are covered by the availability
// hook's own tests and the co-pilot panel suite).
// ONE override on this specifier, carrying both seams. Two `vi.mock` calls on one module keep
// only the LAST, so a second block adding a name silently discards the first. It is
// partial rather than whole for the usual reason: a total mock lists everything the entry
// exports TODAY, so a name added later is simply absent.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

/**
 * copilot is what the host answers about the co-pilot in the itinerary's organization, as a
 * case states it: settled, writable and configured unless a case says otherwise.
 */
const copilot = vi.hoisted(() => ({
  availability: {
    canConfigure: true,
    configured: true,
    loading: false,
    notConfigured: false,
    writable: true,
  },
}));

vi.mock("../../headless/providers/copilot.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/copilot.js")>()),
  useCopilotAvailability: () => copilot.availability,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: () => ({ data: itineraryData.value }),
}));

/**
 * routeReady is whether the flight has a route to fly, as a case states it. The details above
 * carry no geometry, so the hook's own answer is "loading" or "empty", and a case about the
 * wizard with a flight to fly states "ready". Null reads the hook's own answer.
 */
const routeReady = vi.hoisted(() => ({
  stated: "ready" as "empty" | "error" | "loading" | "ready" | null,
}));

vi.mock("../hooks/useVideoRouteReady.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../hooks/useVideoRouteReady.js")>();

  return {
    ...original,
    useVideoRouteReady: () => {
      // Called either way, as a hook is.
      const own = original.useVideoRouteReady();

      return routeReady.stated ?? own;
    },
  };
});
/**
 * directorEngines counts the director engines built, so a case can say whether the wizard ran a
 * director session at all: the session builds one as it mounts, and only then.
 */
const directorEngines = vi.hoisted(() => ({
  built: 0,
  // The host's recovery addendum each engine was built with, in build order.
  recoveryAddenda: [] as unknown[],
}));

vi.mock("@mountaya/studio/agent", async (importOriginal) => {
  const original = await importOriginal<typeof import("@mountaya/studio/agent")>();

  class CountedDirectorChatEngine extends original.DirectorChatEngine {
    constructor(...options: ConstructorParameters<typeof original.DirectorChatEngine>) {
      super(...options);
      directorEngines.built += 1;
      directorEngines.recoveryAddenda.push(options[0].recoveryAddendum);
    }
  }

  return { ...original, DirectorChatEngine: CountedDirectorChatEngine };
});

/**
 * director is whether the director drives the camera, as a case states it. Null reads the
 * session's own answer, which is that it does not until a run starts.
 */
const director = vi.hoisted(() => ({ directing: null as boolean | null }));

vi.mock("../providers/DirectorChatProvider.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../providers/DirectorChatProvider.js")>();

  return {
    ...original,
    useDirectorChatSurface: () => {
      // Called either way, as a hook is. A wizard with no session has none to state over.
      const own = original.useDirectorChatSurface();

      return own === null || director.directing === null
        ? own
        : { ...own, directing: director.directing };
    },
  };
});

const { VideoExportWizard } = await import("./VideoExportWizard.js");

// The organization wizard mounts the director composer, whose autosize Textarea
// subscribes to FontFaceSet "loadingdone" on mount; happy-dom omits
// document.fonts, so provide an EventTarget covering add/remove.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

// A short two-point route so the Smart generator yields a real plan to seed the
// wizard with: the same generator the open tool uses.
const route: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

/** seededVideo builds the open-wizard slice the store starts from, on the given step. */
const seededVideo = (step: VideoExport["step"]): VideoExport => ({
  itineraryId: "itin-1",
  plan: cameraPlanGenerators.smart(route, { targetDurationMs: 20_000 }),
  route,
  segmentId: null,
  status: { kind: "idle" },
  step,
});

/** orgViewer holds the organization membership the AI Director card is gated on. */
const orgViewer = (): StudioViewer => viewerWith({ entitlements: ["video-organization-modes"] });

/** The two host answers the wizard threads to its preview map. */
const hostTransform: TileRequestTransform = (url) => ({ url });
const hostClient = {} as MountayaMapOptions["client"];

/** The client the director's conversation opens its run on, one for the suite. */
const restClient = new Mountaya({
  baseUrls: { rest: "http://test.local" },
  credential: { cookie: true },
});

/** The query client the suite's reads share, with no retry to wait on. */
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** wizardTree is the wizard under the providers it reads, for `viewer`, in `language`. */
const wizardTree = (
  uiStore: UiStoreApi,
  viewer: StudioViewer,
  language: "en" | "fr" = "en",
  recoveryAddendum?: RecoveryAddendum,
) => (
  <QueryClientProvider client={queryClient}>
    {/* The director's conversation opens its run on the nearest client provider's
        credential, so the harness supplies one rather than stubbing the read. */}
    <MountayaProvider client={restClient}>
      <StudioProvider
        data={{ bus: bus, context: { ...ctx, viewer }, store: uiStore }}
        i18n={{ language, studioTranslations }}
      >
        <StudioHostRegistryProvider registry={registry}>
          <MantineProvider>
            <VideoExportWizard
              itineraryId={uiStore.getState().videoExport?.itineraryId ?? "itin-1"}
              mapClient={hostClient}
              recoveryAddendum={recoveryAddendum}
              transformRequest={hostTransform}
            />
          </MantineProvider>
        </StudioHostRegistryProvider>
      </StudioProvider>
    </MountayaProvider>
  </QueryClientProvider>
);

const renderWizard = (
  step: VideoExport["step"] = "format",
  viewer: StudioViewer = viewerWith(),
  language: "en" | "fr" = "en",
  recoveryAddendum?: RecoveryAddendum,
): UiStoreApi => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(seededVideo(step));

  render(wizardTree(uiStore, viewer, language, recoveryAddendum));

  return uiStore;
};

beforeEach(() => {
  dispatch.mockClear();
  mapMounts.state.count = 0;
  directorEngines.built = 0;
  directorEngines.recoveryAddenda = [];
  director.directing = null;
  itineraryData.value = undefined;
  routeReady.stated = "ready";
  copilot.availability = {
    canConfigure: true,
    configured: true,
    loading: false,
    notConfigured: false,
    writable: true,
  };
});

/** The row of a step in the wizard's list, by the name a reader finds it under. */
const stepRow = (name: string): HTMLButtonElement => screen.getByRole("tab", { name });

test("renders the wizard title and closing it dispatches studio.video.close", () => {
  renderWizard();

  expect(screen.getAllByText("Export as video").length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.close", {});
});

test("Next advances the step through studio.video.step.set", () => {
  renderWizard("format");

  // The order is Format → Camera → Overlay (profile) → Review, so Next from Format
  // steps onto the camera step: the creative core comes right after the frame.
  fireEvent.click(screen.getByRole("button", { name: "Next" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "camera" });
});

test("the profile step renders the overlay enable control", () => {
  renderWizard("profile");

  // The profile step is the second step in the rail; on it the overlay enable switch
  // is the first control the user reaches.
  expect(screen.getByLabelText("Show the data overlay")).toBeTruthy();
});

test("the steps are one list down the rail, in the order the wizard walks them", () => {
  renderWizard("camera");

  // The layout of the account and organization pages: the steps listed down one side, as the
  // tabs of one list named for what they are steps of.
  const list = screen.getByRole("tablist", { name: "Video export steps" });

  expect(list.getAttribute("aria-orientation")).toBe("vertical");
  expect(
    within(list)
      .getAllByRole("tab")
      .map((tab) => tab.textContent),
  ).toEqual(["Format", "Camera", "Overlay", "Review"]);
  expect(list.closest(".mtya-wizard-rail")).not.toBeNull();
  // The heading over them says what the rows are, where the list stands in a column.
  expect(screen.getByText("Steps")).toBeTruthy();
});

test.each([
  ["format", "Format"],
  ["camera", "Camera"],
  ["profile", "Overlay"],
  ["review", "Review"],
] as const)("on the %s step, its row is the selected one and the others are not", (step, name) => {
  renderWizard(step);

  expect(
    screen
      .getAllByRole("tab")
      .filter((tab) => tab.getAttribute("aria-selected") === "true")
      .map((tab) => tab.textContent),
  ).toEqual([name]);
});

test("a row of the list opens a step behind the open one", () => {
  // The exact role targets the list's row, not the review summary's "Edit Format" affordance.
  renderWizard("review");

  fireEvent.click(stepRow("Format"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "format" });
});

test("a row of the list opens a step ahead of the open one: every step is one press away", () => {
  // Every step holds a working default, so nothing a later step needs waits on an earlier one:
  // a reader who came to change the frame goes straight from Format to Review.
  renderWizard("format");

  for (const name of ["Camera", "Overlay", "Review"]) {
    expect(stepRow(name).disabled).toBe(false);
  }

  fireEvent.click(stepRow("Review"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "review" });
});

test("the store's step is the open one: the shell holds no step of its own", () => {
  const store = renderWizard("format");

  // A press dispatches and changes nothing by itself: the spy bus writes no store.
  fireEvent.click(stepRow("Camera"));
  expect(stepRow("Format").getAttribute("aria-selected")).toBe("true");

  // The step the verb writes is the one the list and the panel follow.
  act(() => {
    store.getState().setVideoExportStep("camera");
  });

  expect(stepRow("Camera").getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel", { name: "Camera" })).toBeTruthy();
});

test("Back walks to the step before, and is held on the first", () => {
  const store = renderWizard("format");

  expect(screen.getByRole("button", { name: "Back" })).toHaveProperty("disabled", true);

  act(() => {
    store.getState().setVideoExportStep("profile");
  });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.step.set", { step: "camera" });
});

test.each([
  ["en", "format"],
  ["en", "camera"],
  ["en", "profile"],
  ["en", "review"],
  ["fr", "format"],
  ["fr", "camera"],
  ["fr", "profile"],
  ["fr", "review"],
] as const)("in %s, the %s step opens on its name and one sentence", (language, step) => {
  renderWizard(step, viewerWith(), language);

  const words = studioCopy[language].video.steps[step];
  // The open step's panel, named by the row that opens it.
  const panel = screen.getByRole("tabpanel", { name: words.label });

  expect(within(panel).getByRole("heading", { level: 3, name: words.label })).toBeTruthy();
  expect(within(panel).getByText(words.description)).toBeTruthy();
});

test("the list and its heading are worded in the reader's language", () => {
  renderWizard("format", viewerWith(), "fr");

  const words = studioCopy.fr.video;
  const list = screen.getByRole("tablist", { name: words.stepsLabel });

  expect(
    within(list)
      .getAllByRole("tab")
      .map((tab) => tab.textContent),
  ).toEqual([
    words.steps.format.label,
    words.steps.camera.label,
    words.steps.profile.label,
    words.steps.review.label,
  ]);
  expect(screen.getByText(words.stepsHeading)).toBeTruthy();
  expect(screen.getByRole("region", { name: words.preview.label })).toBeTruthy();
});

test("every step stays mounted, and only the open one is shown", () => {
  const { container } = (() => {
    const uiStore = createUiStore();
    uiStore.getState().setVideoExport(seededVideo("camera"));

    return render(wizardTree(uiStore, viewerWith()));
  })();

  // Hidden rather than unmounted, so a step keeps its own state across a look at another.
  const panels = [...container.ownerDocument.querySelectorAll<HTMLElement>('[role="tabpanel"]')];

  expect(panels).toHaveLength(4);
  expect(panels.filter((panel) => panel.style.display === "none")).toHaveLength(3);
  expect(
    screen.getAllByRole("tabpanel").map((panel) => panel.getAttribute("aria-labelledby")),
  ).toEqual([stepRow("Camera").id]);
});

test("the preview is a landmark beside the steps, whichever step is open", () => {
  const store = renderWizard("format");

  const stage = screen.getByRole("region", { name: "Preview" });

  expect(stage.classList.contains("mtya-wizard-stage")).toBe(true);
  expect(within(stage).getByTestId("preview-map")).toBeTruthy();

  act(() => {
    store.getState().setVideoExportStep("review");
  });

  // The same element: the stage is no part of a step.
  expect(screen.getByRole("region", { name: "Preview" })).toBe(stage);
});

test("no step is a page of its own: the preview stands beside every one", () => {
  const store = renderWizard("format");
  const layout = document.querySelector(".mtya-wizard-layout");

  for (const step of ["format", "camera", "profile", "review"] as const) {
    act(() => {
      store.getState().setVideoExportStep(step);
    });

    expect(layout?.hasAttribute("data-page")).toBe(false);
  }
});

test("while a recording runs the list holds every step but the open one, and the step is inert", () => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport({
    ...seededVideo("review"),
    status: { fraction: 0.4, kind: "recording", phase: "recording" },
  });
  render(wizardTree(uiStore, viewerWith()));

  // A move then would walk away from the capture's progress. The open row stays the list's
  // one stop.
  expect(stepRow("Review").disabled).toBe(false);
  expect(stepRow("Review").getAttribute("aria-selected")).toBe("true");
  for (const name of ["Format", "Camera", "Overlay"]) {
    expect(stepRow(name).disabled).toBe(true);
  }

  fireEvent.click(stepRow("Format"));
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.step.set", expect.anything());

  // A mid-capture edit would desync the file being encoded from the wizard, so the open
  // step's own controls are blocked for the capture's duration.
  const panel = screen.getByRole("tabpanel", { name: "Review" });
  expect(panel.querySelector("[inert]")).not.toBeNull();
});

test("a recording that ends frees the list again", () => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport({
    ...seededVideo("review"),
    status: { fraction: 0.4, kind: "recording", phase: "recording" },
  });
  render(wizardTree(uiStore, viewerWith()));
  expect(stepRow("Format").disabled).toBe(true);

  act(() => {
    uiStore.getState().setVideoExportStatus({ kind: "idle" });
  });

  expect(stepRow("Format").disabled).toBe(false);
  expect(screen.getByRole("tabpanel", { name: "Review" }).querySelector("[inert]")).toBeNull();
});

test("while the director drives the camera the list holds every step but the open one", () => {
  // A move then would fight the director for the step it is working on.
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  director.directing = true;
  renderWizard("camera", orgViewer());

  expect(stepRow("Camera").disabled).toBe(false);
  for (const name of ["Format", "Overlay", "Review"]) {
    expect(stepRow(name).disabled).toBe(true);
  }
});

test("a director at rest holds no step", () => {
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  director.directing = false;
  renderWizard("camera", orgViewer());

  for (const name of ["Format", "Camera", "Overlay", "Review"]) {
    expect(stepRow(name).disabled).toBe(false);
  }
});

test("the arrow keys move through the steps, on either axis", () => {
  renderWizard("format");

  // Up and down where the list is a column, left and right where it lies across a narrow
  // studio: the row answers both.
  // The spy bus writes no store, so the open step stays Format and each press is read from it.
  const pressed = (key: string): unknown[][] => {
    dispatch.mockClear();
    stepRow("Format").focus();
    fireEvent.keyDown(stepRow("Format"), { key });

    return dispatch.mock.calls;
  };

  expect(pressed("ArrowRight")).toEqual([["studio.video.step.set", { step: "camera" }]]);
  expect(pressed("ArrowDown")).toEqual([["studio.video.step.set", { step: "camera" }]]);
  // From the first step the arrows that go back wrap to the last.
  expect(pressed("ArrowLeft")).toEqual([["studio.video.step.set", { step: "review" }]]);
  expect(pressed("ArrowUp")).toEqual([["studio.video.step.set", { step: "review" }]]);
});

test("picking a camera mode dispatches studio.video.mode.set", () => {
  renderWizard("camera");

  // The Cinematic mode card is a radio card; clicking it selects the mode through
  // the group, which dispatches the mode change.
  fireEvent.click(screen.getByText("Cinematic"));

  expect(dispatch).toHaveBeenCalledWith("studio.video.mode.set", { mode: "cinematic" });
});

test("the AI Director card and chat are hidden for a non-organization user", () => {
  renderWizard("camera");

  // The preset cards render (Cinematic is unique to the mode chooser), but the
  // AI Director card, which needs `video-organization-modes`, is absent for this viewer, and the
  // director chat is never mounted, so its composer is absent too (no director
  // session is instantiated for a viewer without the organization modes).
  expect(screen.getByText("Cinematic")).toBeTruthy();
  expect(screen.queryByText("AI Director")).toBeNull();
  expect(screen.queryByPlaceholderText(/Describe the camera moves/)).toBeNull();
});

test("the AI Director mounts for an organization user with a loaded itinerary", () => {
  // The entitlement and a loaded itinerary detail is the state that mounts the live chat. A UI
  // kill switch hard-coded to `false` in front of it renders the
  // plain shell for everyone and never builds the director session: the entitlement below
  // does nothing, and nothing says so.
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  renderWizard("camera", orgViewer());

  expect(screen.getByText("Cinematic")).toBeTruthy();
  expect(screen.getByText("AI Director")).toBeTruthy();
});

test.each([["en"], ["fr"]] as const)(
  "a personal itinerary opens the wizard on no step: it says why and offers nothing to act on, in %s",
  (language) => {
    // A personal itinerary states `organization_id: null`: it has loaded, and no organization
    // owns it. A video belongs to an organization, so the wizard reached over one (a host
    // mounting it, an open that landed before the record) states the fact and nothing else.
    itineraryData.value = loadedDetail({ organizationId: null });
    renderWizard("camera", orgViewer(), language);

    const words = studioCopy[language];
    expect(screen.getByText(words.itineraryActions.exportAsVideoPersonalHint)).toBeTruthy();
    expect(screen.getAllByText(words.video.title).length).toBeGreaterThan(0);
    // No step, no preview, no director, no transport: the one control is the way out.
    expect(screen.queryByText(words.video.steps.camera.label)).toBeNull();
    expect(screen.queryByTestId("preview-map")).toBeNull();
    expect(document.getElementById("video-director-slot")).toBeNull();
    expect(screen.queryByPlaceholderText(/Describe the camera moves|Décrivez/)).toBeNull();
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      words.actions.close,
    ]);

    fireEvent.click(buttons[0] as HTMLElement);
    expect(dispatch).toHaveBeenCalledWith("studio.video.close", {});
  },
);

test("the host's recovery addendum reaches the director's engine", () => {
  const recoveryAddendum: RecoveryAddendum = () => "Offer an organization.";
  itineraryData.value = loadedDetail({ organizationId: "org-1" });

  renderWizard("camera", orgViewer(), "en", recoveryAddendum);

  expect(directorEngines.recoveryAddenda.length).toBeGreaterThan(0);
  expect(directorEngines.recoveryAddenda.every((stated) => stated === recoveryAddendum)).toBe(true);
});

test("a personal itinerary runs no director session for a viewer granted the director", () => {
  // The same viewer over an itinerary an organization owns builds one, so the count below is
  // about the itinerary and not about a harness that never builds any.
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  renderWizard("camera", orgViewer());
  expect(directorEngines.built).toBeGreaterThan(0);
  cleanup();
  directorEngines.built = 0;

  itineraryData.value = loadedDetail({ organizationId: null });
  renderWizard("camera", orgViewer());

  expect(directorEngines.built).toBe(0);
});

test("a wizard whose itinerary turns out personal leaves its steps for the sentence", () => {
  // The open lets an itinerary through while its owner is unknown, so the record can land
  // under an open wizard.
  itineraryData.value = undefined;
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(seededVideo("format"));
  const { rerender } = render(wizardTree(uiStore, viewerWith()));
  expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();

  itineraryData.value = loadedDetail({ organizationId: null });
  rerender(wizardTree(uiStore, viewerWith()));

  expect(
    screen.getByText(studioStrings.en.itineraryActions.exportAsVideoPersonalHint),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
});

test("the director's slot holds its loader until the exported itinerary has loaded", () => {
  // No detail yet: nothing says who owns the itinerary, a personal one included.
  itineraryData.value = undefined;
  renderWizard("camera", orgViewer());

  const slot = document.getElementById("video-director-slot");
  expect(slot?.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(slot?.textContent).not.toContain(studioStrings.en.copilot.personalResource.headline);
});

test("the assistant under the camera styles is headed by its name", () => {
  // The hint under the styles sends the reader to "the assistant below", and what stands below
  // is found by its heading, as the styles are by theirs.
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  renderWizard("camera", orgViewer());

  const slot = document.getElementById("video-director-slot");
  expect(within(slot as HTMLElement).getByText(studioStrings.en.director.heading)).toBeTruthy();
  expect(
    within(slot as HTMLElement).getByPlaceholderText(studioStrings.en.director.placeholder),
  ).toBeTruthy();
});

test("an organization with no AI provider is told so in a notice, under the assistant's heading", () => {
  // A notice, as every part of a wizard's section says a thing is withheld in. The co-pilot
  // panel's centred card opens on a glyph in a tile, and under a list of choices that tile was
  // the one thing in view: a control-sized mark with nothing beside it saying what it was.
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  copilot.availability = { ...copilot.availability, configured: false, notConfigured: true };
  renderWizard("camera", orgViewer());

  const slot = document.getElementById("video-director-slot") as HTMLElement;
  expect(within(slot).getByText(studioStrings.en.director.heading)).toBeTruthy();
  const notice = within(slot).getByRole("alert");
  expect(within(notice).getByText(studioStrings.en.copilot.setup.headline)).toBeTruthy();
  expect(within(notice).getByText(studioStrings.en.copilot.setup.body)).toBeTruthy();
  // No host control in this harness: the notice asks for an administrator, as the card does.
  expect(within(notice).getByText(studioStrings.en.copilot.setup.askAdmin)).toBeTruthy();
  expect(slot.querySelector(".mantine-ThemeIcon-root")).toBeNull();
  expect(slot.querySelector("h4")).toBeNull();
  // And no composer: there is nothing to send a message to.
  expect(within(slot).queryByPlaceholderText(studioStrings.en.director.placeholder)).toBeNull();
});

test("a reader who may not write in the organization is told so in a notice too", () => {
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  copilot.availability = { ...copilot.availability, writable: false };
  renderWizard("camera", orgViewer());

  const slot = document.getElementById("video-director-slot") as HTMLElement;
  const notice = within(slot).getByRole("alert");
  expect(within(notice).getByText(studioStrings.en.copilot.noAccess.headline)).toBeTruthy();
  expect(within(notice).getByText(studioStrings.en.copilot.noAccess.body)).toBeTruthy();
  expect(slot.querySelector(".mantine-ThemeIcon-root")).toBeNull();
});

test("typing a length in the NumberInput dispatches studio.video.duration.set", () => {
  renderWizard("format");

  // The length is a NumberInput seeded at the plan's 20 s; typing a new in-range value
  // commits the duration (in ms) through the bus.
  const input = screen.getByLabelText("Length");
  fireEvent.change(input, { target: { value: "60" } });

  expect(dispatch).toHaveBeenCalledWith("studio.video.duration.set", {
    targetDurationMs: 60_000,
  });
});

test("the footer Record action dispatches studio.video.record on the review step", () => {
  renderWizard("review");

  // The Record action lives in the footer; on the review step the primary
  // footer button is Record, and pressing it dispatches the record through the bus.
  fireEvent.click(screen.getByRole("button", { name: "Record" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.record", {});
});

test("the footer primary is Next off the review step and Record on it", () => {
  const store = renderWizard("camera");

  // Off the last step the footer primary advances; there is no Record affordance.
  expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Record" })).toBeNull();

  // Stepping to review flips the footer primary to Record, dropping Next.
  act(() => {
    store.getState().setVideoExportStep("review");
  });

  expect(screen.getByRole("button", { name: "Record" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
});

test("the preview map mounts exactly once across every step", () => {
  const store = renderWizard("format");

  // The preview stage is rendered unconditionally (no key, no step conditional), so
  // walking every step must never tear it down and remount it, the one regression
  // the editor layout guards against.
  act(() => {
    store.getState().setVideoExportStep("format");
    store.getState().setVideoExportStep("profile");
    store.getState().setVideoExportStep("camera");
    store.getState().setVideoExportStep("review");
  });

  expect(mapMounts.state.count).toBe(1);
  expect(screen.getByTestId("preview-map")).toBeTruthy();
});

test("a viewer who gains or loses the organization modes keeps the preview map they are looking at", () => {
  // A membership that changes while the wizard is open. The director comes and goes with it,
  // and the map under the reader's flight is no part of the director.
  itineraryData.value = loadedDetail({ organizationId: "org-1" });
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(seededVideo("camera"));
  const { rerender } = render(wizardTree(uiStore, viewerWith()));
  expect(mapMounts.state.count).toBe(1);
  expect(screen.queryByText("AI Director")).toBeNull();

  rerender(wizardTree(uiStore, orgViewer()));
  expect(screen.getByText("AI Director")).toBeTruthy();
  expect(mapMounts.state.count).toBe(1);

  rerender(wizardTree(uiStore, viewerWith()));
  expect(screen.queryByText("AI Director")).toBeNull();
  expect(mapMounts.state.count).toBe(1);
});

test("the preview transport is visible on the format step", () => {
  renderWizard("format");

  // The transport is on the persistent stage, so it is reachable from the very first
  // step; the play control proves it.
  expect(screen.getByLabelText("Play preview")).toBeTruthy();
});

test("the header shows the exported itinerary name once its detail loads", () => {
  itineraryData.value = loadedDetail({ name: "Mont Blanc Tour" });
  renderWizard("format");

  // The header states the itinerary on the shared subject line, after the bar's own dot
  // separator, so the name is its own element rather than a concatenated string.
  expect(screen.getByText("·")).toBeTruthy();
  expect(screen.getAllByText("Mont Blanc Tour").length).toBeGreaterThan(0);
});

test("the preview frame aspect-ratio follows the plan output aspect", () => {
  const store = renderWizard("format");

  const frame = screen.getByTestId("preview-frame");
  const seeded = store.getState().videoExport as VideoExport;

  // The seeded plan frames the social-first 9:16 default; the numeric ratio 0.5625
  // serializes to the canonical `<ratio> / 1` CSS aspect-ratio form.
  expect(frame.style.aspectRatio).toBe("0.5625 / 1");

  // Switching the plan's output aspect to square reframes the stage live (no
  // remount): the frame's aspect-ratio flips to 1 (`1 / 1`).
  act(() => {
    store.getState().setVideoExportPlan({
      ...seeded.plan,
      output: { ...seeded.plan.output, aspect: "1:1" },
    });
  });

  expect(frame.style.aspectRatio).toBe("1 / 1");
});

test("Space toggles the preview and the arrows nudge the seek", () => {
  const uiStore = renderWizard("camera");
  // The shortcut handler reads the live status off ctx.ui at press time.
  (ctx as { ui?: UiStoreApi }).ui = uiStore;

  // Idle → Space plays.
  fireEvent.keyDown(window, { code: "Space" });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.play", {});

  // Previewing → Space pauses.
  act(() => {
    uiStore.getState().setVideoExportStatus({ fraction: 0.25, kind: "previewing" });
  });
  fireEvent.keyDown(window, { code: "Space" });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.pause", {});

  // ArrowRight nudges the seek forward off the live fraction; ArrowLeft back.
  // The spy's calls are typed off its zero-arg factory, so the seek payloads are
  // read through the bus call shape.
  type DispatchCall = [string, { fraction: number }];
  const seekFraction = (): number | undefined => {
    const calls = dispatch.mock.calls as unknown as DispatchCall[];

    return calls.find((call) => call[0] === "studio.video.preview.seek")?.[1]?.fraction;
  };

  dispatch.mockClear();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(seekFraction()).toBeCloseTo(0.3, 9);

  dispatch.mockClear();
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(seekFraction()).toBeCloseTo(0.2, 9);

  delete (ctx as { ui?: UiStoreApi }).ui;
});

test("over a preview a scrub parked, Space plays on and the arrows nudge from the parked frame", () => {
  const uiStore = renderWizard("camera");
  (ctx as { ui?: UiStoreApi }).ui = uiStore;
  // What a seek writes: the camera at rest on a frame of the flight, with nothing flying.
  act(() => {
    uiStore.getState().setVideoExportStatus({ fraction: 0.6, kind: "parked" });
  });
  dispatch.mockClear();

  // Nothing flies, so Space asks for no pause: the play it asks for flies on from the frame.
  fireEvent.keyDown(window, { code: "Space" });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.play", {});
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.pause", {});

  dispatch.mockClear();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.seek", {
    fraction: expect.closeTo(0.65, 9),
  });

  dispatch.mockClear();
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.seek", {
    fraction: expect.closeTo(0.55, 9),
  });

  delete (ctx as { ui?: UiStoreApi }).ui;
});

test("the shortcuts stay inert while an interactive control holds focus", () => {
  const uiStore = renderWizard("format");
  (ctx as { ui?: UiStoreApi }).ui = uiStore;
  dispatch.mockClear();

  // A focused slider keeps its own arrow keys (nudging the slider) and a focused
  // control keeps Space: the shortcuts fire only from non-interactive focus.
  const slider = screen.getAllByRole("slider")[0];
  expect(slider).toBeDefined();
  if (slider) {
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyDown(slider, { code: "Space" });
  }

  // The scrubber's own arrow is its own step, a thousandth of the flight. The shortcut's is a
  // twentieth, and that one is what a focused control keeps to itself.
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.seek", { fraction: 0.05 });
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.play", {});

  delete (ctx as { ui?: UiStoreApi }).ui;
});

test("a control focused inside a shadow root keeps its keys", () => {
  const uiStore = renderWizard("format");
  (ctx as { ui?: UiStoreApi }).ui = uiStore;
  dispatch.mockClear();

  // A studio drawn in a shadow root: the window reads a key pressed in it with its target
  // retargeted to the root's host, so only the composed path names the node that holds focus.
  // happy-dom does not retarget, so the press is made as a browser hands it to the window.
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  const field = document.createElement("textarea");
  const label = document.createElement("span");
  root.append(field, label);
  const pressFrom = (node: Element, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, composed: true, ...init });
    Object.defineProperty(event, "composedPath", {
      value: () => [node, root, host, document.body, document.documentElement, document, window],
    });
    host.dispatchEvent(event);
  };

  pressFrom(field, { code: "Space", key: " " });
  pressFrom(field, { key: "ArrowRight" });

  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.play", {});
  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.seek", { fraction: 0.05 });

  // The control: a key pressed on a node of the same root that is no control reaches them.
  pressFrom(label, { code: "Space", key: " " });
  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.play", {});

  host.remove();
  delete (ctx as { ui?: UiStoreApi }).ui;
});

test("a recording the reader or the director cancelled is no failure", async () => {
  renderWizard("review");
  dispatch.mockImplementationOnce(async () => ({
    code: "canceled",
    error: "recording cancelled",
    ok: false,
  }));

  fireEvent.click(screen.getByRole("button", { name: "Record" }));
  await act(async () => {});

  expect(screen.queryByText(studioStrings.en.video.record.errorTitle)).toBeNull();
  expect(screen.queryByText(studioStrings.en.video.record.error)).toBeNull();
});

test("a recording the map cannot make says why, and offers no retry that cannot succeed", async () => {
  renderWizard("review");
  dispatch.mockImplementationOnce(async () => ({
    code: "no-map",
    detail: "This browser cannot capture the map.",
    error: "recording unavailable",
    ok: false,
  }));

  fireEvent.click(screen.getByRole("button", { name: "Record" }));

  // The action's own sentence, then the reason the verb answered: no fixed request to retry.
  expect(
    await screen.findByText(
      `${studioStrings.en.video.record.error} This browser cannot capture the map.`,
    ),
  ).toBeTruthy();
  expect(screen.getByText(studioStrings.en.video.record.errorTitle)).toBeTruthy();
});

test("a plan change resets a finished recording so a stale download never shows", async () => {
  const uiStore = renderWizard("review");

  // Record resolves ok (the spy bus approves everything), landing the done alert
  // with its Download affordance.
  fireEvent.click(screen.getByRole("button", { name: "Record" }));
  expect(await screen.findByText("Recording complete")).toBeTruthy();

  // Any plan change invalidates the encoding: the shell drops the terminal outcome
  // (and the tool layer clears the blob), so the alert leaves with it.
  act(() => {
    const plan = uiStore.getState().videoExport?.plan;
    if (plan) {
      uiStore.getState().setVideoExportPlan({ ...plan });
    }
  });

  expect(screen.queryByText("Recording complete")).toBeNull();
});

test("the preview stage covers the frame while the flight loads and when there is nothing to fly", async () => {
  // The hook's own answer, off the detail each half of the case states.
  routeReady.stated = null;
  // No itinerary detail yet: the loading cover floats over the (still-mounted)
  // frame and the transport disables, so a bare dark map never reads as broken.
  renderWizard("format");
  expect(screen.getByText("Preparing the flight…")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Play preview" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  cleanup();

  // A loaded detail that flattens to no usable route: the empty message replaces
  // the loader, and the transport stays disabled: there is nothing to fly.
  itineraryData.value = loadedDetail();
  renderWizard("format");
  expect(await screen.findByText("This itinerary has no route to fly.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Play preview" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("a never-published itinerary shows the publish panel instead of the preview map, with Record disabled", () => {
  // An organization's draft: a loaded draft always states its owner, and one that states none
  // is personal, which is another panel.
  itineraryData.value = {
    name: "Tour",
    organization_id: "org-1",
    segments: [],
    status: "draft",
    waypoints: [],
  };
  // A member of an organization holding Map Publishing, who is offered the act that fixes it.
  renderWizard("review", viewerWith({ entitlements: ["publish"] }));

  // A video is a published artifact and the wizard records the published snapshot, so
  // there is nothing to fly and nothing to encode. The panel takes the stage, and the
  // preview map is never mounted, so no WebGL context is spent painting an empty
  // surface behind a message saying it is empty.
  expect(screen.getByText("Nothing published yet")).toBeTruthy();
  expect(screen.queryByTestId("preview-map")).toBeNull();
  expect(screen.queryByTestId("preview-frame")).toBeNull();

  // Record refuses rather than producing the empty file.
  expect((screen.getByRole("button", { name: "Record" }) as HTMLButtonElement).disabled).toBe(true);

  // The panel's action is the fix, dispatched through the bus like every other mutation.
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.publish", {
    itineraryId: "itin-1",
  });
});

test("a draft ahead of the publication records the publication and says so on the preview", () => {
  itineraryData.value = loadedDetail({ hasUnpublishedChanges: true });
  renderWizard("review");

  // There IS a publication, so the stage and the capture both stay live: the notice
  // is the only thing that says the file will not match the editor.
  expect(screen.getByTestId("preview-map")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Record" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).toBeTruthy();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test("the publication notice rides the preview, so it is there from the FIRST step", () => {
  // Held on the Review step it would warn only once the camera was already composed. The
  // preview is stale on every step, so the caveat belongs where the preview is.
  itineraryData.value = loadedDetail({ hasUnpublishedChanges: true });
  renderWizard("format");

  expect(
    screen.getByText("This is the published itinerary. Your changes since then are not live yet."),
  ).toBeTruthy();
});

test("a published, current itinerary records with no publication warning at all", () => {
  itineraryData.value = loadedDetail();
  renderWizard("review");

  expect(screen.getByTestId("preview-map")).toBeTruthy();
  expect(screen.queryByText("Preview is behind your edits")).toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test.each([["empty"], ["loading"], ["error"]] as const)(
  "with no route to fly (%s) Record and the keyboard stand down with the transport",
  (state) => {
    // The transport is disabled while there is no flight to fly. Record and the shortcuts are
    // the same flight by another control: Record would encode nothing, and Space would ask for
    // a preview the stage has just said it cannot show.
    itineraryData.value = loadedDetail();
    routeReady.stated = state;
    const uiStore = renderWizard("review");
    (ctx as { ui?: UiStoreApi }).ui = uiStore;
    dispatch.mockClear();

    expect((screen.getByRole("button", { name: "Record" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.keyDown(window, { code: "Space" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });

    expect(dispatch).not.toHaveBeenCalled();

    delete (ctx as { ui?: UiStoreApi }).ui;
  },
);

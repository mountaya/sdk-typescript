// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolOutputs,
  type ToolResultOf,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers, overrideStudioHandler } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { studioTranslations } from "../../../test/studioLanguages.js";
import {
  StudioBillingGateProvider,
  type StudioBillingGateSeam,
} from "../../headless/providers/billingGate.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { StagingCreateFooter } from "./StagingCreateFooter.js";

// The footer reads the listing for the itinerary limit, and the viewer of this suite states no
// ceiling, so the read is switched off and answers nothing.
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useItineraries: () => ({
      data: undefined,
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
    }),
  };
});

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
  cleanup();
  vi.unstubAllGlobals();
});

/** What the import's confirm answers. */
type Confirmed = ToolResultOf<StudioToolOutputs, "studio.itinerary.import.confirm">;

/** A store whose import surface shows a staged, named draft. */
const stagedImport = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().openImport("gpx");
  store.getState().setOpenContent("import");
  store.getState().setImportDraft({ activityId: "activity-hike", segments: [], waypoints: [] });
  store.getState().setImportName("Sella Ronda");
  store.getState().setImportStatus({ kind: "ready" });

  return store;
};

/**
 * mount renders the footer over the checking bus, with the import's confirm stood in (the real
 * one creates through a client), and a billing seam that records who it is asked about. The
 * stand-in is handed the store, so a case states what the reader did while the create was out.
 * The seam takes every refusal unless `takesRefusals` is false, as a host's gate does not take a
 * refusal it has nothing to resolve for.
 */
const mount = (
  confirm: (store: UiStoreApi) => Confirmed,
  language: "en" | "fr" = "en",
  takesRefusals = true,
) => {
  const bus = emptyStudioToolBus();
  const store = stagedImport();
  registerStudioTools(
    bus,
    overrideStudioHandler(
      createStudioHandlers(),
      "studio.itinerary.import.confirm",
      () => () => confirm(store),
    ),
  );
  const context: StudioToolContext = fakeStudioToolContext({
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    ui: store,
  });
  const dispatch = vi.spyOn(bus, "dispatch");
  const asked: (string | null)[] = [];
  const refused: Confirmed[] = [];
  const seam: StudioBillingGateSeam = (organizationId) => {
    asked.push(organizationId);

    return {
      handleRefusal: (result) => {
        if (!result.ok) {
          refused.push(result);
        }

        return takesRefusals;
      },
    };
  };

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
        <StudioBillingGateProvider seam={seam}>
          <StagingCreateFooter draftFlow="import" />
        </StudioBillingGateProvider>
      </StudioProvider>
    </MantineProvider>,
  );

  return { asked, dispatch, refused, store };
};

test("the footer asks the billing gate about no organization as null", () => {
  // The draft names no organization and the viewer has no writable one, so the create lands in
  // the reader's own: the seam's word for that is null, as every other caller's is.
  const { asked } = mount(() => ({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created.",
  }));

  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((organizationId) => organizationId === null)).toBe(true);
});

test("the Create press commits the draft, and a refusal is handed to the billing gate", async () => {
  const { dispatch, refused } = mount(() => ({
    code: "limit-reached",
    error: "confirm import: 402",
    ok: false,
  }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button"));
  });

  expect(dispatch.mock.calls.map(([, name]) => name)).toEqual(["studio.itinerary.import.confirm"]);
  expect(refused).toHaveLength(1);
});

test("a commit that lands raises no alert", async () => {
  const { store } = mount(() => ({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created.",
  }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button"));
  });

  expect(store.getState().mapAlert).toBeNull();
});

test("a refusal no gate takes and no request wrote raises the map alert, in the refusal's words", async () => {
  // A host's handler refusing before any request is sent: nothing is written on the session, so
  // without the alert the press would do nothing anyone can see.
  const { store } = mount(
    () => ({
      code: "invalid-input",
      detail: "Courses are routed on the trail network.",
      error: "import confirm: a segment is freehand",
      ok: false,
    }),
    "en",
    false,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button"));
  });

  expect(store.getState().mapAlert?.message).toBe(
    "This itinerary could not be created. Courses are routed on the trail network.",
  );
});

test("a failed request, which the form says from the session, raises no alert", async () => {
  const { store } = mount(
    (staged) => {
      staged.getState().setImportStatus({ kind: "error", message: "That name is taken." });

      return { code: "conflict", error: "confirm import: 409", ok: false };
    },
    "en",
    false,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button"));
  });

  expect(store.getState().mapAlert).toBeNull();
});

test("another create's request holds Create with the one-edit reason", async () => {
  const { dispatch, store } = mount(() => ({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created.",
  }));
  // The create form's own create is out: the commit would be refused with `edit-in-progress`.
  act(() => store.getState().reserveEditor({ kind: "create" }));

  const create = screen.getByRole("button") as HTMLButtonElement;
  expect(create.disabled).toBe(true);
  fireEvent.mouseEnter(create.parentElement as HTMLElement);
  expect(await screen.findByText("Finish or cancel your current edit first.")).toBeTruthy();

  fireEvent.click(create);
  expect(dispatch).not.toHaveBeenCalled();
});

test.each(["settling", "previewing"] as const)(
  "Create is held with the pending preview as its reason while a changed option is %s, and freed once the preview lands",
  async (kind) => {
    const { dispatch, store } = mount(() => ({
      data: { failedCollectionIds: [], itineraryId: "itin-new" },
      ok: true,
      summary: "Created.",
    }));
    // The reader changed the activity: the draft on screen is the one its preview replaces, and
    // the commit would be refused with `conflict`.
    act(() => store.getState().setImportStatus({ kind }));

    const create = screen.getByRole("button") as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.mouseEnter(create.parentElement as HTMLElement);
    expect(await screen.findByText("Updating the segments for your changes…")).toBeTruthy();
    fireEvent.click(create);
    expect(dispatch).not.toHaveBeenCalled();

    act(() => store.getState().setImportStatus({ kind: "ready" }));

    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button").textContent).not.toContain("Updating the segments");
  },
);

test("a failed preview frees Create over the draft that stands", () => {
  const { store } = mount(() => ({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created.",
  }));
  act(() => store.getState().setImportStatus({ kind: "settling" }));
  // The preview was refused: the draft on screen is still the one the reader reviews, and the
  // failure is said where the form says it.
  act(() => store.getState().setImportStatus({ kind: "error", message: "Rate limit exceeded." }));

  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
});

test("the draft's own commit holds no reason on the button", () => {
  const { store } = mount(() => ({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created.",
  }));
  act(() => store.getState().reserveEditor({ kind: "create", session: "import" }));

  // The reason rides the button's name when it holds the button.
  expect(document.body.textContent).not.toContain("Finish or cancel your current edit first.");
});

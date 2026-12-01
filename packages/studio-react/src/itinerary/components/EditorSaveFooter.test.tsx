// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { createMapClientStub } from "@mountaya/elements/testing";
import {
  createUiStore,
  nextWaypointDefaultName,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolOutputs,
  type ToolResultOf,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers, overrideStudioHandler } from "@mountaya/studio/handlers";
import { studioStrings } from "@mountaya/studio/strings";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { routedDraft } from "../../../test/drafts.js";
import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture, makePoiWaypoint } from "../../testing/itinerary.js";
import { EditorSaveFooter } from "./EditorSaveFooter.js";

afterEach(cleanup);

/** What the segment's `editCommit` answers. */
type SegmentCommit = ToolResultOf<StudioToolOutputs, "studio.itinerary.segment.editCommit">;

/** What the suggestion's `commit` answers. */
type SuggestCommit = ToolResultOf<StudioToolOutputs, "studio.itinerary.suggest.commit">;

/** What the waypoint's `editCommit` answers. */
type WaypointCommit = ToolResultOf<StudioToolOutputs, "studio.itinerary.waypoint.editCommit">;

/** The two handles a routed draft is seeded with. */
const SEED_VIAS: [number, number][] = [
  [6, 45],
  [7, 46],
];

/** A staged suggestion: one routed segment between the two seed handles. */
const stagedDraft = () =>
  routedDraft({
    activityId: "activity-hike",
    analysis: null,
    color: "#ff0000",
    distanceMeters: 1200,
    durationSeconds: 900,
    elevation: null,
    name: "Loop",
    routedGeometry: { coordinates: SEED_VIAS, type: "LineString" },
    vias: SEED_VIAS,
  });

/** A promise with its resolver, so a case decides when a dispatch answers. */
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
};

interface Harness {
  /** Every verb dispatched through the bus, in order. */
  readonly names: () => string[];
  readonly ui: UiStoreApi;
}

/**
 * mount renders the footer over the checking bus with every studio tool registered, so each
 * answer is held to its tool's stated output. The segment's commit and the suggestion's commit
 * are stood in by the case, since the real ones route and create through a client.
 */
const mount = (
  options: {
    readonly language?: "en" | "fr" | undefined;
    readonly segmentCommit?: (() => Promise<SegmentCommit> | SegmentCommit) | undefined;
    readonly suggestCommit?: (() => Promise<SuggestCommit> | SuggestCommit) | undefined;
    readonly ui?: UiStoreApi | undefined;
    readonly waypointCommit?: (() => WaypointCommit) | undefined;
  } = {},
): Harness => {
  const bus = emptyStudioToolBus();
  const segmentCommit =
    options.segmentCommit ??
    ((): SegmentCommit => ({ data: { closed: true }, ok: true, summary: "Saved." }));
  const suggestCommit =
    options.suggestCommit ??
    ((): SuggestCommit => ({
      data: { failedCollectionIds: [], itineraryId: "itin-new" },
      ok: true,
      summary: "Created.",
    }));

  const handlers = overrideStudioHandler(
    overrideStudioHandler(
      createStudioHandlers(),
      "studio.itinerary.segment.editCommit",
      () => () => segmentCommit(),
    ),
    "studio.itinerary.suggest.commit",
    () => () => suggestCommit(),
  );
  const { waypointCommit } = options;
  registerStudioTools(
    bus,
    waypointCommit === undefined
      ? handlers
      : overrideStudioHandler(
          handlers,
          "studio.itinerary.waypoint.editCommit",
          () => () => waypointCommit(),
        ),
  );

  const ui = options.ui ?? createUiStore();
  const context: StudioToolContext = fakeStudioToolContext({
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    ui,
  });
  const dispatch = vi.spyOn(bus, "dispatch");
  // The handles live on the canvas, so a Save reads them off the map client at the press.
  const client = createMapClientStub({ getSegmentDraft: () => SEED_VIAS });

  render(
    <MantineProvider env="test">
      <StudioProvider
        data={{ bus, context, store: ui }}
        i18n={{ language: options.language, studioTranslations }}
      >
        <EditorSaveFooter client={client} itineraryId="" />
      </StudioProvider>
    </MantineProvider>,
  );

  return { names: () => dispatch.mock.calls.map((call) => String(call[1])), ui };
};

/** A store whose suggest surface shows a staged draft with its one segment's edit armed. */
const armedSuggestion = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().openSuggest();
  ui.getState().stageSuggestDraft(stagedDraft());
  ui.getState().setOpenContent("suggest");
  ui.getState().beginSegmentEdit({ mode: "directions", seedVias: SEED_VIAS, segmentId: "0" });

  return ui;
};

const createButton = () => screen.getByRole("button", { name: /^Create itinerary/ });

const press = async (button: HTMLElement) => {
  await act(async () => {
    fireEvent.click(button);
  });
};

test("a suggestion staged on the showing surface offers the one-press create", () => {
  mount({ ui: armedSuggestion() });

  expect(screen.getByRole("button", { name: "Create itinerary" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Save segment" })).toBeNull();
});

test("one press commits the segment, then creates the itinerary", async () => {
  const { names } = mount({ ui: armedSuggestion() });

  await press(createButton());

  expect(names()).toEqual([
    "studio.itinerary.segment.editCommit",
    "studio.itinerary.suggest.commit",
  ]);
});

test("a commit that leaves its edit open creates nothing", async () => {
  // `closed: false` says the draft changed while the write was out, so the staged draft does not
  // hold what the reader sees and a create from it would leave the change out.
  const { names } = mount({
    segmentCommit: () => ({ data: { closed: false }, ok: true, summary: "Saved." }),
    ui: armedSuggestion(),
  });

  await press(createButton());

  expect(names()).not.toContain("studio.itinerary.suggest.commit");
});

test.each(["en", "fr"] as const)(
  "a commit that leaves its edit open says why nothing was created, in %s",
  async (language) => {
    // The press created no itinerary and the edit is still open. The reader is told the draft
    // changed while it was saving, and that one more press keeps the change.
    const { names, ui } = mount({
      language,
      segmentCommit: () => ({ data: { closed: false }, ok: true, summary: "Saved." }),
      ui: armedSuggestion(),
    });

    await press(
      screen.getByRole("button", {
        name: studioCopy[language].itineraryForm.createFromSuggestion,
      }),
    );

    expect(names()).toEqual(["studio.itinerary.segment.editCommit", "studio.alert.show"]);
    expect(ui.getState().mapAlert).toMatchObject({
      level: "warning",
      message: studioCopy[language].editing.changedWhileSaving,
    });
  },
);

test("a create that lands raises no alert", async () => {
  const ui = armedSuggestion();
  const { names } = mount({
    segmentCommit: () => {
      ui.getState().cancelSegmentEdit();

      return { data: { closed: true }, ok: true, summary: "Saved." };
    },
    ui,
  });

  await press(createButton());

  expect(names()).toEqual([
    "studio.itinerary.segment.editCommit",
    "studio.itinerary.suggest.commit",
  ]);
  expect(ui.getState().mapAlert).toBeNull();
});

test("a second press while the segment commit is out runs nothing again", async () => {
  const commit = deferred<SegmentCommit>();
  const { names } = mount({
    segmentCommit: () => commit.promise,
    ui: armedSuggestion(),
  });

  await press(createButton());

  expect(createButton().hasAttribute("data-loading")).toBe(true);

  await press(createButton());
  await act(async () => {
    commit.resolve({ data: { closed: true }, ok: true, summary: "Saved." });
    await commit.promise;
  });

  expect(names()).toEqual([
    "studio.itinerary.segment.editCommit",
    "studio.itinerary.suggest.commit",
  ]);
});

test("the control is released once the create has settled", async () => {
  const { names } = mount({
    suggestCommit: () => ({ code: "no-api", error: "No client.", ok: false }),
    ui: armedSuggestion(),
  });

  await press(createButton());

  expect(createButton().hasAttribute("data-loading")).toBe(false);
  expect(names()).toContain("studio.itinerary.suggest.commit");
});

test("a refused segment commit raises the failure alert and creates nothing", async () => {
  const { names, ui } = mount({
    segmentCommit: () => ({ code: "no-api", error: "No client.", ok: false }),
    ui: armedSuggestion(),
  });

  await press(createButton());

  expect(names()).toEqual(["studio.itinerary.segment.editCommit", "studio.alert.show"]);
  expect(ui.getState().mapAlert?.message).toContain(studioStrings.en.segmentEditor.saveFailed);
});

test("a refused waypoint save raises the waypoint's own failure sentence", async () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(makeItineraryFixture());
  ui.getState().beginWaypointEdit({
    initialColor: "#3388ff",
    initialIcon: "map-pin",
    initialLngLat: [6.3, 45.3],
    initialName: "Spring",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  mount({
    ui,
    waypointCommit: () => ({ code: "no-api", error: "No client.", ok: false }),
  });

  await press(screen.getByRole("button", { name: "Save waypoint" }));

  const message = ui.getState().mapAlert?.message ?? "";
  expect(message).toContain(studioStrings.en.waypointEditor.saveFailed);
  expect(message).not.toContain(studioStrings.en.segmentEditor.saveFailed);
});

test("a blank waypoint create is named by the studio's default-name rule before it is saved", async () => {
  // A saved waypoint with no icon draws the default pin and numbers with every waypoint that
  // states it, so a blank create with the default pin is the second of its kind.
  const ui = createUiStore();
  const saved = [
    makePoiWaypoint({
      color: "#3388ff",
      coordinate: [6.1, 45.1],
      icon: null,
      id: "wp-a",
      name: "Spring",
      position: 0,
    }),
    makePoiWaypoint({
      color: "#3388ff",
      coordinate: [6.2, 45.2],
      icon: "bed",
      id: "wp-b",
      name: "Hut",
      position: 1,
    }),
  ];
  ui.getState().setActiveItinerary({ ...makeItineraryFixture(), waypoints: saved });
  ui.getState().beginWaypointEdit({
    initialColor: "#3388ff",
    initialIcon: "map-pin",
    initialLngLat: [6.3, 45.3],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  const { names } = mount({ ui });

  await press(screen.getByRole("button", { name: "Save waypoint" }));

  const expected = nextWaypointDefaultName(
    saved,
    "map-pin",
    studioStrings.en.waypointEditor.iconName,
  );
  expect(names()[0]).toBe("studio.itinerary.waypoint.editSetName");
  expect(expected).toBe("Point #2");
  expect(ui.getState().waypointEditSession?.draft.name ?? null).toBe(expected);
});

test("another create's request holds the one-press create with the one-edit reason", async () => {
  const ui = armedSuggestion();
  const { names } = mount({ ui });
  // The create form's own create is out: the suggestion's commit would be refused meanwhile.
  act(() => ui.getState().reserveEditor({ kind: "create" }));

  const button = createButton() as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.mouseEnter(button.parentElement as HTMLElement);
  expect(await screen.findByText(studioCopy.en.failure["edit-in-progress"])).toBeTruthy();

  await press(button);
  expect(names()).toEqual([]);
});

test("the suggestion's own commit holds no one-edit reason on the one-press create", () => {
  const ui = armedSuggestion();
  mount({ ui });
  act(() => ui.getState().reserveEditor({ kind: "create", session: "suggest" }));

  expect((createButton() as HTMLButtonElement).disabled).toBe(false);
  expect(document.body.textContent).not.toContain(studioCopy.en.failure["edit-in-progress"]);
});

test("a blank waypoint added to a staged draft is named after the draft's own waypoints", async () => {
  // Over a staged draft the editor shows the draft's waypoints, and the itinerary behind the
  // surface, if any, is not what the reader counts.
  const ui = createUiStore();
  ui.getState().openImport("gpx");
  ui.getState().setOpenContent("import");
  ui.getState().setImportDraft({
    activityId: "activity-hike",
    segments: [],
    waypoints: [
      {
        geojson: { coordinates: [6.1, 45.1], type: "Point" },
        icon: "bed",
        id: "draft-wp-a",
        mode: "poi",
        name: "",
      },
    ],
  });
  ui.getState().setImportStatus({ kind: "ready" });
  ui.getState().beginWaypointEdit({
    initialColor: "#3388ff",
    initialIcon: "bed",
    initialLngLat: [6.3, 45.3],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  const { names } = mount({ ui });

  await press(screen.getByRole("button", { name: "Save waypoint" }));

  expect(names()[0]).toBe("studio.itinerary.waypoint.editSetName");
  expect(ui.getState().waypointEditSession?.draft.name ?? null).toBe("Accommodation #2");
});

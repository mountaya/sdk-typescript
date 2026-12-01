// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  selectActiveDraft,
  selectActiveEditEngine,
  type UiStoreApi,
} from "@mountaya/studio";
import type { StudioNavigationBlocker } from "@mountaya/studio/seams";
import { studioStrings } from "@mountaya/studio/strings";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { StudioNavigationBlockerProvider } from "../../headless/providers/navigationBlocker.js";
import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * The guard over an open edit, held to what it asks the host's router and what it does with the
 * answer. What leaving IS belongs to the studio (`isStudioOwnNavigation`, whose own suite holds
 * its cases): these cases hold that the guard asks it, and asks nothing while no edit is armed.
 */

/**
 * The rule a case plants in place of the studio's `isStudioOwnNavigation`, or `null` for the
 * studio's own. Asked through the module the guard imports, so a copy of the rule kept in this
 * package would not hear it.
 */
const ownNavigation = vi.hoisted(() => ({
  planted: null as
    | ((attempt: { next: { search: Readonly<Record<string, unknown>> } }) => boolean)
    | null,
}));

vi.mock("@mountaya/studio/seams", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio/seams")>();
  const isStudioOwnNavigation: typeof actual.isStudioOwnNavigation = (attempt) =>
    ownNavigation.planted === null
      ? actual.isStudioOwnNavigation(attempt)
      : ownNavigation.planted(attempt);

  return { ...actual, isStudioOwnNavigation };
});

const { UnsavedEditsGuard } = await import("./UnsavedEditsGuard.js");

const unsavedEditsCopy = studioStrings.en.editor.unsavedEdits;

/** The host's router binding, as a case sets it: whether a navigation stands blocked. */
const routerHold = { blocked: false, proceed: vi.fn(), reset: vi.fn() };

/** The predicate the guard handed the host's router, which a case asks as the router would. */
const askedOfRouter: { shouldBlock: Parameters<StudioNavigationBlocker>[0] | null } = {
  shouldBlock: null,
};

const routerBlocker: StudioNavigationBlocker = (shouldBlock) => {
  askedOfRouter.shouldBlock = shouldBlock;

  return routerHold;
};

// The checking bus with every studio tool registered: the discard is the handler's own, so the
// session it ends is ended by the verb the guard names and by nothing this suite wrote.
const guardBus = studioToolBus();
// The runner takes every spy off before each test, so the spy on the bus is set per test.
let guardDispatch = vi.spyOn(guardBus, "dispatch");

beforeEach(() => {
  askedOfRouter.shouldBlock = null;
  guardDispatch = vi.spyOn(guardBus, "dispatch");
  routerHold.blocked = false;
  routerHold.proceed = vi.fn();
  routerHold.reset = vi.fn();
  ownNavigation.planted = null;
  // Mantine's Modal reads matchMedia; happy-dom omits it.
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

/** HostConfirm is the host's confirm gate, as a tool context carries it. */
type HostConfirm = NonNullable<StudioToolContext["confirm"]>;

/**
 * editorContext is the guard's tool context over `store`: a signed-in editor's grants, and the
 * host's confirm gate, `confirm`, which answers the prompt a verb puts to the reader.
 */
const editorContext = (store: UiStoreApi, confirm: StudioToolContext["confirm"]) =>
  fakeStudioToolContext({
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    confirm,
    ui: store,
  });

/**
 * mountGuard renders the guard over `store`, under the providers it reads. `confirm` answers the
 * prompt a verb asks through the host's gate, and refuses by default; `null` mounts a tool context
 * with no confirm gate at all, as a headless `StudioProvider` may.
 */
const mountGuard = (store: UiStoreApi, confirm: HostConfirm | null = vi.fn(async () => false)) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider env="test">
        <StudioProvider
          data={{ bus: guardBus, context: editorContext(store, confirm ?? undefined), store }}
        >
          <StudioNavigationBlockerProvider blocker={routerBlocker}>
            <UnsavedEditsGuard />
          </StudioNavigationBlockerProvider>
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

/**
 * changeTheSegment moves the armed segment's handles, as a reader's drag would: an edit holds work
 * the guard asks about only once something in it changed.
 */
const changeTheSegment = (store: UiStoreApi): void => {
  store.getState().pushSegmentDraft({
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.01, 45.01],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });
};

/**
 * A store with a segment edit armed and changed, which is what the guard holds a departure over.
 */
const storeWithEditArmed = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  changeTheSegment(store);

  return store;
};

test("an edit armed and left untouched holds neither a departure nor a tab close", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  mountGuard(store);

  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(false);
  const close = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(close);
  expect(close.defaultPrevented).toBe(false);
});

test("an edit undone back to its start releases both, and a form holding typed words holds both", () => {
  const store = storeWithEditArmed();
  mountGuard(store);
  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(true);

  store.getState().undoSegmentDraft();
  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(false);

  store.getState().setFormUnsaved("itinerary", true);
  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(true);
  const close = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(close);
  expect(close.defaultPrevented).toBe(true);
});

/** onRoute is a location on the open itinerary's route with `search` as its search record. */
const onRoute = (search: Readonly<Record<string, unknown>>) => ({
  pathname: "/studio/itin-1",
  search,
});

/** A navigation to the studio's list, which leaves the open itinerary's route. */
const toTheList = { current: onRoute({}), next: { pathname: "/studio", search: {} } };

/** verbsDispatched are the verbs the guard sent, by name. */
const verbsDispatched = () => guardDispatch.mock.calls.map(([, name]) => name);

test("with no edit armed, no navigation is held", () => {
  mountGuard(createUiStore());

  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(false);
});

test("with an edit armed, a departure is held and the studio's own write to the URL is not", () => {
  mountGuard(storeWithEditArmed());
  const shouldBlock = askedOfRouter.shouldBlock;
  expect(shouldBlock).not.toBeNull();

  expect(shouldBlock?.(toTheList)).toBe(true);
  expect(shouldBlock?.({ current: onRoute({}), next: onRoute({ itinerary_id: "itin-2" }) })).toBe(
    true,
  );
  // The map's live-written state and the co-pilot panel refine the view the reader is on.
  expect(shouldBlock?.({ current: onRoute({}), next: onRoute({ overlay: "steepness" }) })).toBe(
    false,
  );
  expect(
    shouldBlock?.({ current: onRoute({ threads: "a" }), next: onRoute({ threads: "a:run-1" }) }),
  ).toBe(false);
});

test("what leaving is, is the studio's rule: a navigation it calls the studio's own is not held", () => {
  // A rule planted in the studio moves the guard with it, which a copy of the rule kept beside
  // the guard would not: the planted one reads a marker and nothing else, so it lets a changed
  // route through and holds a same-route write of the map's state.
  ownNavigation.planted = (attempt) => attempt.next.search.marker === "own";
  mountGuard(storeWithEditArmed());
  const shouldBlock = askedOfRouter.shouldBlock;

  expect(
    shouldBlock?.({
      current: onRoute({}),
      next: { pathname: "/elsewhere", search: { marker: "own" } },
    }),
  ).toBe(false);
  expect(shouldBlock?.({ current: onRoute({}), next: onRoute({ overlay: "steepness" }) })).toBe(
    true,
  );
});

test("the gate reads the store when it is asked, so an edit armed after the mount is held", () => {
  const store = createUiStore();
  mountGuard(store);

  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(false);

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  changeTheSegment(store);

  expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(true);
});

test("a held navigation raises the confirm, and Discard ends the edit through the bus before it proceeds", async () => {
  routerHold.blocked = true;
  const store = storeWithEditArmed();
  mountGuard(store);

  expect(await screen.findByRole("dialog", { name: unsavedEditsCopy.title })).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: unsavedEditsCopy.discard }));

  await waitFor(() => expect(routerHold.proceed).toHaveBeenCalledOnce());
  expect(verbsDispatched()).toEqual(["studio.edit.discardActive"]);
  expect(selectActiveEditEngine(store.getState())).toBeNull();
  expect(routerHold.reset).not.toHaveBeenCalled();
});

test("Continue editing resets the hold, dispatches nothing and leaves the edit armed", async () => {
  routerHold.blocked = true;
  const store = storeWithEditArmed();
  mountGuard(store);

  fireEvent.click(await screen.findByRole("button", { name: unsavedEditsCopy.continue }));

  expect(routerHold.reset).toHaveBeenCalledOnce();
  expect(routerHold.proceed).not.toHaveBeenCalled();
  expect(verbsDispatched()).toEqual([]);
  expect(selectActiveEditEngine(store.getState())).not.toBeNull();
});

test("closing the tab is held while an edit is armed, and only then", () => {
  const store = createUiStore();
  mountGuard(store);

  const idle = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(idle);
  expect(idle.defaultPrevented).toBe(false);

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  changeTheSegment(store);

  const armed = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(armed);
  expect(armed.defaultPrevented).toBe(true);
});

/** A draft-staging surface, and how a case stages a draft on it over a fresh store. */
const stagedSurfaces = [
  {
    discard: "studio.itinerary.import.discard",
    stage: (store: UiStoreApi) => {
      store.getState().openImport("gpx");
      store.getState().setOpenContent("import");
      store.getState().setImportDraft({ activityId: "act-1", segments: [], waypoints: [] });
    },
    surface: "import",
  },
  {
    discard: "studio.itinerary.suggest.discard",
    stage: (store: UiStoreApi) => {
      store.getState().openSuggest();
      store.getState().setOpenContent("suggest");
      store.getState().setSuggestDraft({ activityId: "act-1", segments: [], waypoints: [] });
    },
    surface: "suggest",
  },
] as const;

/** storeWithDraftStaged is a fresh store that `stage` gives a staged draft, with no edit armed. */
const storeWithDraftStaged = (stage: (store: UiStoreApi) => void): UiStoreApi => {
  const store = createUiStore();
  stage(store);
  expect(selectActiveDraft(store.getState())).not.toBeNull();
  expect(selectActiveEditEngine(store.getState())).toBeNull();

  return store;
};

test.each(stagedSurfaces)(
  "a staged $surface draft holds a departure and a tab close",
  ({ stage }) => {
    mountGuard(storeWithDraftStaged(stage));

    expect(askedOfRouter.shouldBlock?.(toTheList)).toBe(true);
    // The studio's own write to the URL is no departure, over a draft as over an edit.
    expect(
      askedOfRouter.shouldBlock?.({
        current: onRoute({}),
        next: onRoute({ overlay: "steepness" }),
      }),
    ).toBe(false);

    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
  },
);

test.each(stagedSurfaces)(
  "a departure held over a staged $surface draft asks once, and Discard ends the session before it proceeds",
  async ({ discard, stage }) => {
    routerHold.blocked = true;
    const store = storeWithDraftStaged(stage);
    const confirm = vi.fn<HostConfirm>(async () => true);
    mountGuard(store, confirm);

    await waitFor(() => expect(routerHold.proceed).toHaveBeenCalledOnce());
    // The surface's own discard asks the shared prompt, through the host's gate, and the guard
    // raises no second dialog of its own.
    expect(verbsDispatched()).toEqual([discard]);
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({ titleLabel: "editor.unsavedEdits.title" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(selectActiveDraft(store.getState())).toBeNull();
    expect(store.getState().importSession).toBeNull();
    expect(store.getState().suggestSession).toBeNull();
    expect(routerHold.reset).not.toHaveBeenCalled();
  },
);

test.each(stagedSurfaces)(
  "keeping a staged $surface draft resets the hold and leaves the session standing",
  async ({ stage }) => {
    routerHold.blocked = true;
    const store = storeWithDraftStaged(stage);
    mountGuard(
      store,
      vi.fn(async () => false),
    );

    await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
    expect(routerHold.proceed).not.toHaveBeenCalled();
    expect(selectActiveDraft(store.getState())).not.toBeNull();
  },
);

test("a bus that rejects the discard resets the hold and says so, as a refusal", async () => {
  routerHold.blocked = true;
  const store = storeWithDraftStaged(stagedSurfaces[0].stage);
  guardDispatch.mockRejectedValueOnce(new Error("the host's bus is down"));
  mountGuard(
    store,
    vi.fn(async () => true),
  );

  await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
  expect(routerHold.proceed).not.toHaveBeenCalled();
  await waitFor(() => expect(alertsRaised()).toHaveLength(1));
  expect(alertsRaised()[0]).toMatchObject({
    level: "error",
    message: expect.stringContaining(`${unsavedEditsCopy.leaveRefused} `),
  });
});

test.each(stagedSurfaces)(
  "with no confirm gate, a departure held over a staged $surface draft asks through the guard's own dialog",
  async ({ discard, stage }) => {
    routerHold.blocked = true;
    const store = storeWithDraftStaged(stage);
    mountGuard(store, null);

    // The surface's discard asks nobody without a gate, so the guard asks first and sends it only
    // on the reader's answer.
    fireEvent.click(await screen.findByRole("button", { name: unsavedEditsCopy.discard }));

    await waitFor(() => expect(routerHold.proceed).toHaveBeenCalledOnce());
    expect(verbsDispatched()).toEqual([discard]);
    expect(selectActiveDraft(store.getState())).toBeNull();
    expect(routerHold.reset).not.toHaveBeenCalled();
  },
);

test.each(stagedSurfaces)(
  "with no confirm gate, Continue editing keeps a staged $surface draft and resets the hold",
  async ({ stage }) => {
    routerHold.blocked = true;
    const store = storeWithDraftStaged(stage);
    mountGuard(store, null);

    fireEvent.click(await screen.findByRole("button", { name: unsavedEditsCopy.continue }));

    expect(routerHold.reset).toHaveBeenCalledOnce();
    expect(routerHold.proceed).not.toHaveBeenCalled();
    expect(verbsDispatched()).toEqual([]);
    expect(selectActiveDraft(store.getState())).not.toBeNull();
  },
);

/** alertsRaised are the alerts the guard raised through the shared alert verb, in order. */
const alertsRaised = () =>
  guardDispatch.mock.calls
    .filter(([, name]) => name === "studio.alert.show")
    .map(([, , input]) => input);

test.each(stagedSurfaces)(
  "a departure held over a staged $surface draft whose commit is out stays, and the shared alert says why",
  async ({ discard, stage, surface }) => {
    routerHold.blocked = true;
    const store = storeWithDraftStaged(stage);
    store.getState().reserveEditor({ kind: "create", session: surface });
    mountGuard(
      store,
      vi.fn(async () => true),
    );

    await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
    expect(routerHold.proceed).not.toHaveBeenCalled();
    expect(verbsDispatched()[0]).toBe(discard);
    expect(selectActiveDraft(store.getState())).not.toBeNull();
    // The refusal is the held session's `conflict`, which the shared alert reads as the create
    // being out: nothing is for the reader to finish, cancel or reload.
    await waitFor(() =>
      expect(alertsRaised()).toEqual([
        { level: "info", message: studioStrings.en.failure.createInProgress },
      ]),
    );
  },
);

test("any other refusal of the discard leads the shared alert with the guard's own sentence", async () => {
  routerHold.blocked = true;
  const store = storeWithDraftStaged(stagedSurfaces[0].stage);
  guardDispatch.mockResolvedValueOnce({ code: "unavailable", error: "no session", ok: false });
  mountGuard(
    store,
    vi.fn(async () => true),
  );

  await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
  await waitFor(() => expect(alertsRaised()).toHaveLength(1));
  // The sentence is the copy's own, so a key the bundle lacks fails here rather than leading the
  // alert with "undefined".
  expect(unsavedEditsCopy.leaveRefused).toEqual(expect.any(String));
  expect(alertsRaised()[0]).toMatchObject({
    level: "error",
    message: expect.stringContaining(`${unsavedEditsCopy.leaveRefused} `),
  });
});

test("a reader who keeps the draft is told nothing: the refusal is their own answer", async () => {
  routerHold.blocked = true;
  mountGuard(
    storeWithDraftStaged(stagedSurfaces[0].stage),
    vi.fn(async () => false),
  );

  await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
  expect(alertsRaised()).toEqual([]);
});

test("a refused discard of an armed edit keeps the reader where they are, and the shared alert says why", async () => {
  routerHold.blocked = true;
  const store = storeWithEditArmed();
  guardDispatch.mockResolvedValueOnce({ code: "unavailable", error: "no session", ok: false });
  mountGuard(store);

  fireEvent.click(await screen.findByRole("button", { name: unsavedEditsCopy.discard }));

  await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
  expect(routerHold.proceed).not.toHaveBeenCalled();
  expect(verbsDispatched()[0]).toBe("studio.edit.discardActive");
  await waitFor(() => expect(alertsRaised()).toHaveLength(1));
  expect(alertsRaised()[0]).toMatchObject({
    level: "error",
    message: expect.stringContaining(`${unsavedEditsCopy.leaveRefused} `),
  });
});

test("a bus that rejects the discard of an armed edit resets the hold and says so, as a refusal", async () => {
  routerHold.blocked = true;
  guardDispatch.mockRejectedValueOnce(new Error("the host's bus is down"));
  mountGuard(storeWithEditArmed());

  fireEvent.click(await screen.findByRole("button", { name: unsavedEditsCopy.discard }));

  await waitFor(() => expect(routerHold.reset).toHaveBeenCalledOnce());
  expect(routerHold.proceed).not.toHaveBeenCalled();
  await waitFor(() => expect(alertsRaised()).toHaveLength(1));
});

test.each([
  { name: "an armed edit", store: storeWithEditArmed },
  { name: "a staged draft", store: () => storeWithDraftStaged(stagedSurfaces[0].stage) },
])(
  "over $name, Discard is held while its discard is out, so a second press sends nothing",
  async ({ store }) => {
    routerHold.blocked = true;
    let settle: (result: { readonly ok: true; readonly summary: string }) => void = () => {};
    guardDispatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    mountGuard(store(), null);

    const discard = await screen.findByRole("button", { name: unsavedEditsCopy.discard });
    fireEvent.click(discard);
    fireEvent.click(discard);
    await waitFor(() => expect(discard.hasAttribute("disabled")).toBe(true));
    fireEvent.click(discard);

    settle({ ok: true, summary: "Discarded." });

    await waitFor(() => expect(routerHold.proceed).toHaveBeenCalledOnce());
    expect(verbsDispatched()).toHaveLength(1);
    expect(routerHold.reset).not.toHaveBeenCalled();
  },
);

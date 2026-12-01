// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ResourceRef } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import { emailLocalPart, type PeerNameResolver } from "@mountaya/elements/collab";
import type { ItinerarySegment } from "@mountaya/elements/data";
import {
  type CategoryActivities,
  type CollabResource,
  createUiStore,
  type ItineraryDraftSegment,
  type StudioCache,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";
import { type SegmentSplitDisabledReason, studioStrings } from "@mountaya/studio/strings";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import type { SegmentRowVerb } from "../../headless/hooks/useSegmentRowActions.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioStringsScope } from "../../headless/providers/studioStrings.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";
import {
  DraftSegmentRow,
  PersistedSegmentRow,
  reportVerbFailure,
  verbFailureSentence,
} from "./EditorSegmentRow.js";

/**
 * itemNamed matches a menu item by the verb it offers, ignoring the reason a disabled
 * one appends. A disabled item carries its explanation inside itself so a screen reader
 * meets the two together (see DisabledReason), which puts the sentence in textContent,
 * so an exact-string lookup would find the live item and miss the disabled one.
 */
const itemNamed = (item: Element, label: string): boolean =>
  item.textContent === label || item.textContent?.startsWith(`${label} (`) === true;
// The snap/exact control's option meaning lives in a Mantine Tooltip wrapping each
// icon. happy-dom runs no floating-ui, so the real Tooltip never mounts its label on
// hover; this stub renders the label inline beside its target so a test can assert
// the icon-only options still expose "Snap to trails" / "Keep exact track". The rest
// of @mantine/core stays the real implementation.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => (
      <>
        {children}
        <span>{label}</span>
      </>
    ),
  };
});

// The row's metadata line and every string joined like one go through `joinMetadata`. A spy that
// calls through records what was joined, so a case can hold a string to the shared rule.
const joinedParts = vi.hoisted(() => vi.fn<(parts: readonly string[]) => void>());

vi.mock("../../rows/components/RowMetadata.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../rows/components/RowMetadata.js")>();

  return {
    ...actual,
    joinMetadata: (parts: readonly string[]) => {
      joinedParts(parts);

      return actual.joinMetadata(parts);
    },
  };
});

/**
 * The directory a host supplies through the peer-name seam, so a peer-locked row resolves
 * its holder's name.
 *
 * It folds the display name over the email local part because that is the rule a host's own
 * binding applies: a member who has never set a name is still somebody the badge can name.
 * Written out here rather than stubbed onto a member read, so what is under test is the ROW
 * rather than a stand-in for the lookup.
 */
const members = { value: [] as { email: string; id: string; name?: string }[] };

const resolvePeerName = (): PeerNameResolver => (userId) => {
  const found = members.value.find((entry) => entry.id === userId);

  return found ? (found.name ?? emailLocalPart(found.email)) : null;
};

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Popover/Menu read matchMedia; happy-dom omits it.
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

const dispatch = vi.fn(async () => ({ ok: true as const, summary: "" }));

// Both doors answer to one spy. The row's verbs come from `@mountaya/studio-react/headless`,
// which reaches `dispatchUnsafe` (the name-untyped door a package cannot avoid, since the
// registry augmentation that types tool names lives in this tree), while the row's own
// dispatches call `dispatch`. Implementing one and not the other reports half the row's
// mutations as never having happened.
const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx = {} as StudioToolContext;

/**
 * ACTIVITY_ID is the itinerary's activity, and activityCatalog is the one-entry
 * catalog the begin-edit assembler resolves its routing slug from. Only the id + slug
 * are read, so the entries are cast rather than fully populated.
 */
const ACTIVITY_ID = "act-hike";

const activityCatalog = [
  { children: [{ id: ACTIVITY_ID, slug: "hiking-and-trail" }] },
] as unknown as CategoryActivities[];

/**
 * catalogCache stands in for the studio's server-state cache: the begin-edit assembler reads
 * the activity catalog off it synchronously at dispatch time, which is the only resource this
 * row ever asks for.
 *
 * The published `StudioCache` in full, three verbs and no more, answering that one resource.
 */
const catalogCache: StudioCache = {
  get: <T,>(key: ResourceRef): T | undefined =>
    key.kind === "activities" ? (activityCatalog as unknown as T) : undefined,
  invalidate: () => Promise.resolve(),
  set: () => {},
};

/**
 * pointContextAt aims the shared tool context at the store the row is mounted under, so
 * a dispatch reads the same state the row renders from. The context is mutated in place
 * rather than replaced: every dispatch assertion compares against this same object.
 */
const pointContextAt = (store: UiStoreApi): UiStoreApi => {
  Object.assign(ctx, { api: { cache: catalogCache }, ui: store });

  return store;
};

/**
 * seedPersistedContext builds a store holding the given chain and points the tool
 * context at it, so a persisted row's begin-edit resolves the segment, its place in the
 * chain, and the itinerary's activity the way it does in the studio.
 */
const seedPersistedContext = (segments: ItinerarySegment[]): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveItinerary({
    ...makeItineraryFixture(),
    activity_id: ACTIVITY_ID,
    segments,
  });

  return pointContextAt(store);
};

/**
 * predecessor is a segment the chain carries ahead of the one under test, so a row
 * rendered with isFirst=false has a real predecessor to sit behind: that is what
 * decides whether the begin-edit pins the start.
 */
const predecessor = makeItineraryFixture().segments[0] as ItinerarySegment;

// A persisted directions segment stores its vias as a MultiPoint leaf; the row
// seeds the edit from it so a click shows its saved points + route.
const persistedSegment = {
  ascent: 600,
  color: "#fa5252",
  distance: 9000,
  geojson: {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.5, 45.5],
          [7, 46],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  },
  id: "seg-1",
  mode: "directions",
  name: "Day 1",
  speed: null,
} as ItinerarySegment;

// A draft segment carrying BOTH candidates: the directions candidate is the
// canonical GeometryCollection of the routed LineString plus the waypoint
// MultiPoint (the vias the snapped edit seeds from), the linestring candidate is
// the freehand line the exact edit seeds from.
const draftSegment: ItineraryDraftSegment = {
  color: "#1971c2",
  directions: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: 1000,
    duration: 300,
    elevation: null,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [6.5, 45.5],
          ],
          type: "LineString",
        },
        {
          coordinates: [
            [6, 45],
            [6.5, 45.5],
          ],
          type: "MultiPoint",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "directions",
  },
  id: "seg-0",
  linestring: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: 1100,
    duration: null,
    elevation: null,
    geojson: {
      coordinates: [
        [10, 10],
        [10.5, 10.5],
        [11, 11],
      ],
      type: "LineString",
    },
    mode: "linestring",
  },
  mode: "directions",
  name: "Climb",
  recommendationReason: null,
  snapLocked: false,
  speed: 5.5,
};

const renderPersisted = (
  isLast = true,
  isFirst = false,
  splitDisabledReason: SegmentSplitDisabledReason | null = null,
  // The download the list hands a viewer holding `publish`; null for one who holds none.
  onExport: ((segmentId: string) => void) | null = () => {},
) =>
  render(
    /* env="test" disables Mantine transitions so the segment actions Menu
    dropdown mounts synchronously: happy-dom cannot drive the portal
    transition, so without it findAllByRole("menuitem") races the mount. */
    <MantineProvider env="test">
      <MountayaElementsProvider>
        {/* The persisted row mounts the peer-awareness indicator, which reads the
              collab slice; the seeded store carries the chain but no live peers, so it
              stays silent. */}
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{
            bus: bus,
            context: ctx,
            store: seedPersistedContext(
              isFirst ? [persistedSegment] : [predecessor, persistedSegment],
            ),
          }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted
            isFirst={isFirst}
            isLast={isLast}
            itineraryId="itin-1"
            mergeNextDisabledReason="engine"
            mergePreviousDisabledReason={null}
            onExport={onExport ?? undefined}
            previousSegmentId={isFirst ? null : predecessor.id}
            segment={persistedSegment}
            splitDisabledReason={splitDisabledReason}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

/**
 * renderUnsaved mounts the persisted row for a segment the committed chain does NOT
 * carry: the from-scratch draw the live-aware chain appends before its first commit.
 * The store is seeded with the predecessor alone, so the row's own id is genuinely
 * absent from the chain exactly as it is in the studio, and every prop is otherwise
 * the one the list hands a real row: the point is that isCommitted={false} alone
 * withholds the whole persisted surface.
 */
const renderUnsaved = () =>
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: seedPersistedContext([predecessor]) }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted={false}
            isFirst={false}
            isLast={false}
            itineraryId="itin-1"
            mergeNextDisabledReason="tail"
            mergePreviousDisabledReason="head"
            previousSegmentId={predecessor.id}
            segment={persistedSegment}
            splitDisabledReason={null}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

/**
 * renderPersistedSegment mounts the persisted row for a given segment, so a test can
 * exercise the freehand (linestring) seed derivation the default directions render
 * helper does not reach: the edit's engine follows the segment's own stored mode. The
 * segment sits behind a predecessor in the chain, the case that pins the start.
 */
const renderPersistedSegment = (segment: ItinerarySegment) =>
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: seedPersistedContext([predecessor, segment]) }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted
            isFirst={false}
            isLast
            itineraryId="itin-1"
            mergeNextDisabledReason="engine"
            mergePreviousDisabledReason={null}
            previousSegmentId={predecessor.id}
            segment={segment}
            splitDisabledReason={null}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

const renderDraft = (
  segment: ItineraryDraftSegment = draftSegment,
  isLast = true,
  liveSegment: ItinerarySegment | null = null,
  isOnly = false,
  previousEnd: [number, number] | null = null,
  isFirst = false,
) =>
  render(
    /* env="test" disables Mantine transitions so the segment actions Menu
    dropdown mounts synchronously: happy-dom cannot drive the portal
    transition, so without it findAllByRole("menuitem") races the mount. */
    <MantineProvider env="test">
      <MountayaElementsProvider>
        {/* The row reads the collab slice (peer-lock awareness) for every variant,
              so a draft row mounts under the store provider just as it does in the
              studio; a fresh empty store leaves it unlocked. */}
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: createUiStore() }}
        >
          <DraftSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isFirst={isFirst}
            isLast={isLast}
            isOnly={isOnly}
            liveSegment={liveSegment}
            previousEnd={previousEnd}
            segment={segment}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

beforeEach(() => {
  // Reset, not clear: a test that swaps in a failing dispatch must not leak that
  // implementation into the next one.
  dispatch.mockReset();
  dispatch.mockResolvedValue({ ok: true as const, summary: "" });
  vi.useRealTimers();
  members.value = [{ email: "ben@example.com", id: "u2", name: "Ben Carter" }];
});

/**
 * renderPersistedWithStore mounts the persisted (unlocked) row against a caller-owned
 * store, so a test can drive a peer lock into the store AFTER the row has mounted: the
 * mid-rename race the lock-cancel effect guards.
 */
const renderPersistedWithStore = (store: UiStoreApi) =>
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: pointContextAt(store) }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted
            isFirst={false}
            isLast
            itineraryId="itin-1"
            mergeNextDisabledReason="engine"
            mergePreviousDisabledReason={null}
            previousSegmentId={predecessor.id}
            segment={persistedSegment}
            splitDisabledReason={null}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

// The persisted rows mount under itinerary "itin-1", so a peer lock is seeded into that
// itinerary resource's slice slot: the same resource the row reads its lock from.
// renderPersistedLocked, below, mounts the persisted row with a PEER holding the segment's
// soft-lock, so the row renders inert. The store is seeded with the lock before render
// (the collab session's writes are a test precondition, not a user action here).
const itineraryResource: CollabResource = { id: "itin-1", kind: "itineraries" };

const renderPersistedLocked = (holderId = "u2") => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  store.getState().collabSetLock(itineraryResource, "segment", "seg-1", holderId);

  return render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: pointContextAt(store) }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted
            isFirst={false}
            isLast
            itineraryId="itin-1"
            mergeNextDisabledReason="engine"
            mergePreviousDisabledReason={null}
            previousSegmentId={predecessor.id}
            segment={persistedSegment}
            splitDisabledReason={null}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );
};

test("persisted: renders the segment name and its distance/ascent metadata", () => {
  renderPersisted();

  expect(screen.getByText("Day 1")).toBeTruthy();
  // Metric defaults: 9000 m → 9 km distance, 600 m ascent, each rendered as its
  // own inline metadata part beside the interpunct.
  expect(screen.getByText(/9 km/)).toBeTruthy();
  expect(screen.getByText(/600 m/)).toBeTruthy();
});

test("persisted: the segment name renders at the xs font matching the itinerary list", () => {
  renderPersisted();

  // The name reads at the same xs size as an itinerary-list row entry; Mantine
  // stamps the size as data-size on the Text element.
  expect(screen.getByText("Day 1").getAttribute("data-size")).toBe("xs");
});

test("persisted: the menu items read at the xs font", async () => {
  renderPersisted();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  // fz="xs" on each Menu.Item surfaces as an inline font-size var; assert the
  // shared Edit item carries it.
  const edit = (await screen.findByText("Edit")).closest("button");
  expect(edit?.getAttribute("style")).toContain("--mantine-font-size-xs");
});

test("persisted: double-click rename uses the shared RenameInput (validates the name range)", async () => {
  renderPersisted();

  fireEvent.doubleClick(screen.getByText("Day 1"));

  const input = await screen.findByRole("textbox");
  // RenameInput validates the shared nameSchema (2–30): a too-short name shows the
  // rename error in place of the metadata, the same feedback the itinerary row gives.
  fireEvent.change(input, { target: { value: "a" } });
  expect(screen.getByText("Name must be between 2 and 30 characters.")).toBeTruthy();
});

test("persisted: the menu keeps the segment's own attributes flat and folds the chain below", async () => {
  renderPersisted();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  // The Mantine Menu closes on the next async query in happy-dom, so read every item
  // in one findAllByRole and assert the canonical order. What the row is opened FOR
  // stays at the top level (rename, geometry, speed, engine), as do the two gaps
  // beside it; the three verbs that move where the segment starts and stops collapse
  // into one Split & merge row, then the persisted-only download, then the destructive
  // delete last below its divider (a separator the menuitem query skips).
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  expect(labels).toEqual([
    "Rename",
    "Edit",
    "Set speed",
    "Change engine",
    "Insert segment before",
    "Insert segment after",
    "Split & merge",
    "Download",
    "Delete",
  ]);
});

test("the menu trigger rests hidden (opacity 0) and opening the menu holds the row's data-menu-open", async () => {
  renderPersisted();

  const trigger = screen.getByRole("button", { name: "Segment actions" });

  // At rest the `…` trigger is faded out (opacity 0); CSS :hover/:focus-within
  // (not observable in happy-dom) reveals it on the real DOM, so here we cover the
  // JS path: the trigger stays mounted + focusable but transparent until used.
  expect(trigger.getAttribute("style")).toContain("opacity: 0");

  // The row root holds data-menu-open only while the menu is open, so the list
  // section's CSS keeps the row's hover highlight under the open dropdown.
  expect(trigger.closest("[data-menu-open]")).toBeNull();

  fireEvent.click(trigger);
  await screen.findByText("Edit");

  expect(screen.getByText("Day 1").closest("[data-menu-open]")).not.toBeNull();
});

test("persisted: Delete is present-but-disabled on a non-last segment, enabled on the tail", async () => {
  renderPersisted(false);

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  // The item is shown (parity with the tail) but disabled off-tail: Mantine's
  // Menu.Item renders data-disabled when disabled.
  const offTail = (await screen.findByText("Delete")).closest("button");
  expect(offTail?.hasAttribute("data-disabled")).toBe(true);

  cleanup();
  renderPersisted(true);
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const tail = (await screen.findByText("Delete")).closest("button");
  expect(tail?.hasAttribute("data-disabled")).toBe(false);
});

test("persisted: clicking the body begins a geometry edit seeded from the segment's saved vias", () => {
  vi.useFakeTimers();
  renderPersisted();

  // The single click is deferred so a double-click can cancel it; advancing past
  // the delay fires the begin with the segment color, mode, activity slug, and the
  // vias seeded from the segment's saved MultiPoint (start pinned to the head).
  fireEvent.click(screen.getByText("Day 1"));
  vi.advanceTimersByTime(300);

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#fa5252",
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ],
    segmentId: "seg-1",
  });
});

test("persisted: a first segment leaves its start unpinned so it can be freely edited", () => {
  vi.useFakeTimers();
  renderPersisted(true, true);

  // The first segment of the chain has no predecessor to anchor to, so its begin-edit
  // omits pinnedStart: vertex 0 is left freely draggable rather than locked.
  fireEvent.click(screen.getByText("Day 1"));
  vi.advanceTimersByTime(300);

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#fa5252",
    mode: "directions",
    pinnedStart: undefined,
    seedVias: [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ],
    segmentId: "seg-1",
  });
});

// A persisted freehand segment stores its sparse drawn vias as a MultiPoint beside
// the dense profile LineString (the same MultiPoint-plus-LineString shape a
// directions segment carries). The stored coordinates are 3D (the DEM elevations
// zipped into the geometry), so the seed narrows them back to [lng, lat].
const freehandSegmentWithVias = {
  ascent: 800,
  color: "#e8590c",
  distance: 4200,
  geojson: {
    geometries: [
      {
        coordinates: [
          [6, 45, 1200],
          [6.001, 45.0005, 1205],
          [6.002, 45.001, 1210],
          [6.003, 45.0015, 1215],
        ],
        type: "LineString",
      },
      {
        coordinates: [
          [6, 45, 1200],
          [6.003, 45.0015, 1215],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  },
  id: "seg-line",
  mode: "linestring",
  name: "Ski line",
  speed: null,
} as ItinerarySegment;

// An older freehand segment (or a dense import) stores only the LineString, with no
// drawn-vias MultiPoint, so the seed falls back to the line's own vertices.
const freehandSegmentLineOnly = {
  ascent: 800,
  color: "#e8590c",
  distance: 4200,
  geojson: {
    coordinates: [
      [6, 45, 1200],
      [6.5, 45.5, 1400],
      [7, 46, 1600],
    ],
    type: "LineString",
  },
  id: "seg-old",
  mode: "linestring",
  name: "Old line",
  speed: null,
} as ItinerarySegment;

test("persisted (linestring): Edit seeds from the drawn-vias MultiPoint, not the densified profile line", () => {
  vi.useFakeTimers();
  renderPersistedSegment(freehandSegmentWithVias);

  fireEvent.click(screen.getByText("Ski line"));
  vi.advanceTimersByTime(300);

  // The reshape seeds from the sparse drawn vias (the MultiPoint), flattened to 2D,
  // so the handles are the few points the user drew, not the hundreds of densified
  // profile samples the LineString carries. The head pins the chain's continuity.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#e8590c",
    mode: "linestring",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.003, 45.0015],
    ],
    segmentId: "seg-line",
  });
});

test("persisted (linestring): Edit falls back to the LineString coords when no drawn-vias MultiPoint is stored", () => {
  vi.useFakeTimers();
  renderPersistedSegment(freehandSegmentLineOnly);

  fireEvent.click(screen.getByText("Old line"));
  vi.advanceTimersByTime(300);

  // With no MultiPoint of drawn vias, the seed falls back to the LineString's own
  // vertices, narrowed to 2D: the older-segment path.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#e8590c",
    mode: "linestring",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ],
    segmentId: "seg-old",
  });
});

test("persisted: a freehand segment's Edit opens in its own linestring mode", () => {
  vi.useFakeTimers();
  // A freehand segment (segment.mode: linestring) inside a directions-capable
  // activity: the persisted edit derives its engine from the segment's own stored
  // mode, so the reshape opens as freehand, not as a routed line.
  renderPersistedSegment(freehandSegmentWithVias);

  fireEvent.click(screen.getByText("Ski line"));
  vi.advanceTimersByTime(300);

  expect(dispatch).toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.segment.editBegin",
    expect.objectContaining({ mode: "linestring", segmentId: "seg-line" }),
  );
});

test("persisted: a directions segment's Edit opens in its own directions mode", () => {
  vi.useFakeTimers();
  // The mirror case: a routed segment (segment.mode: directions) opens its edit in
  // the segment's own directions mode, seeding from its saved vias.
  renderPersistedSegment(persistedSegment);

  fireEvent.click(screen.getByText("Day 1"));
  vi.advanceTimersByTime(300);

  expect(dispatch).toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.segment.editBegin",
    expect.objectContaining({ mode: "directions", segmentId: "seg-1" }),
  );
});

test("persisted: double-click renames and Enter dispatches studio.itinerary.segment.rename", async () => {
  renderPersisted();

  fireEvent.doubleClick(screen.getByText("Day 1"));

  const input = await screen.findByRole("textbox");
  fireEvent.change(input, { target: { value: "Approach" } });
  fireEvent.keyDown(input, { key: "Enter" });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Approach",
    segmentId: "seg-1",
  });
});

test("persisted: Download calls the download it was handed with this segment's id", async () => {
  const onExport = vi.fn((_segmentId: string) => {});
  renderPersisted(true, false, null, onExport);

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  fireEvent.click(await screen.findByText("Download"));

  // The list that holds the viewer opens the shared export dialog with it, pre-scoped to this
  // segment id. The draft row omits the item, so this entry point is persisted-only.
  expect(onExport).toHaveBeenCalledExactlyOnceWith("seg-1");
});

test("persisted: a row handed no download offers none", async () => {
  // A viewer without `publish`: downloading is Map Publishing's, and the row cannot read the
  // viewer, so the list leaves the download out and the row says nothing of it.
  renderPersisted(true, false, null, null);

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  expect(labels).not.toContain("Download");
  expect(labels).toContain("Delete");
});

test("draft: the menu carries Rename / Edit / Set speed / Delete and omits Download", async () => {
  renderDraft();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  // The draft variant omits the persisted-only Download item (a draft has no
  // persisted geometry to export); the four remaining items read in the canonical
  // order in one findAllByRole, the divider a separator the menuitem query skips.
  const items = await screen.findAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual(["Rename", "Edit", "Set speed", "Delete"]);

  // Delete is last-only in both variants; the tail draft segment enables it.
  const del = items.find((item) => itemNamed(item, "Delete"));
  expect(del?.hasAttribute("data-disabled")).toBe(false);
});

test("draft: Delete is present-but-disabled on a non-last segment, enabled on the tail", async () => {
  renderDraft(draftSegment, false);

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  // The draft chain is kept continuous for the confirm snap, so delete is last-only
  // (shown-but-disabled off-tail), the same rule the persisted chain enforces.
  const offTail = (await screen.findByText("Delete")).closest("button");
  expect(offTail?.hasAttribute("data-disabled")).toBe(true);

  cleanup();
  renderDraft(draftSegment, true);
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const tail = (await screen.findByText("Delete")).closest("button");
  expect(tail?.hasAttribute("data-disabled")).toBe(false);
});

test("draft: Delete is disabled for the sole draft segment even though it is the tail, so the draft can never be emptied", async () => {
  // A single-segment draft (e.g. a started-from suggestion): the segment is the tail,
  // but deleting it would empty the draft, so Delete is shown-but-disabled.
  renderDraft(draftSegment, true, null, true);

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  const del = (await screen.findByText("Delete")).closest("button");
  expect(del?.hasAttribute("data-disabled")).toBe(true);
});

test("draft (directions): Edit dispatches editBegin seeded from the directions candidate's vias", () => {
  vi.useFakeTimers();
  renderDraft();

  fireEvent.click(screen.getByText("Climb"));
  vi.advanceTimersByTime(300);

  // A snapped draft segment seeds the edit from the directions candidate's
  // MultiPoint (the vias), not from its routed line, with the draft activity's slug
  // so the directions engine's routeFn can route the live edit (the DraftSink
  // re-resolves it at commit), and no itinerary scope.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.5, 45.5],
    ],
    segmentId: "seg-0",
  });
});

test("draft (directions): a first segment leaves its start unpinned", () => {
  vi.useFakeTimers();
  // The first draft segment has no previous end to pin to, so its begin-edit omits
  // pinnedStart and the start vertex is freely editable.
  renderDraft(draftSegment, true, null, false, null, true);

  fireEvent.click(screen.getByText("Climb"));
  vi.advanceTimersByTime(300);

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    pinnedStart: undefined,
    seedVias: [
      [6, 45],
      [6.5, 45.5],
    ],
    segmentId: "seg-0",
  });
});

test("draft (linestring): Edit dispatches editBegin seeded from the linestring candidate's coords", () => {
  vi.useFakeTimers();
  renderDraft({ ...draftSegment, mode: "linestring" });

  fireEvent.click(screen.getByText("Climb"));
  vi.advanceTimersByTime(300);

  // An exact draft segment seeds the edit from the freehand line's own vertices;
  // the activity slug rides along uniformly (a linestring edit never routes, so the
  // engine ignores it, but editBegin is called the same way for both modes).
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "linestring",
    pinnedStart: [10, 10],
    seedVias: [
      [10, 10],
      [10.5, 10.5],
      [11, 11],
    ],
    segmentId: "seg-0",
  });
});

test("draft (linestring): Edit clamps the previous-segment end so the pin equals the clamped head", () => {
  vi.useFakeTimers();

  // The draft segment's own head IS the previous segment's tail (a continuous chain),
  // and both carry the same float64 round-trip artifact (>9 decimal places). The seed
  // vias flow through seedFromCoordinates (clamped), but previousEnd is read straight
  // off stored geometry. It must clamp identically, or the freehand head-lock guard,
  // which compares the pin against the first via exactly, rejects the seed.
  const head: [number, number] = [6.170024872 + 1e-12, 45.899215833 + 1e-12];
  const exactSegment: ItineraryDraftSegment = {
    ...draftSegment,
    linestring: {
      analysis: null,
      ascent: null,
      descent: null,
      distance: 1100,
      duration: null,
      elevation: null,
      geojson: {
        coordinates: [head, [6.18, 45.91]],
        type: "LineString",
      },
      mode: "linestring",
    },
    mode: "linestring",
  };
  renderDraft(exactSegment, true, null, false, head);

  fireEvent.click(screen.getByText("Climb"));
  vi.advanceTimersByTime(300);

  // The pinned start (from previousEnd) and the first seed via (the segment's own
  // head) both clamp to nine places, so they land byte-equal and the guard passes.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "linestring",
    pinnedStart: [6.170024872, 45.899215833],
    seedVias: [
      [6.170024872, 45.899215833],
      [6.18, 45.91],
    ],
    segmentId: "seg-0",
  });
});

test("draft: rename routes the editor tool with an empty scope (DraftSink keys on the client id)", async () => {
  renderDraft();

  fireEvent.doubleClick(screen.getByText("Climb"));
  const input = await screen.findByRole("textbox");
  fireEvent.change(input, { target: { value: "Ascent" } });
  fireEvent.keyDown(input, { key: "Enter" });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "",
    name: "Ascent",
    segmentId: "seg-0",
  });
});

test("draft: Delete routes the shared segment.remove tool with an empty scope", async () => {
  renderDraft();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  fireEvent.click(await screen.findByText("Delete"));

  // The draft variant routes the SAME segment.remove tool (with an empty scope, the
  // DraftSink keys on the client id), so the confirm modal is shared with persisted.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "",
    segmentId: "seg-0",
  });
});

test("draft: Set speed routes the shared segment.setSpeed tool with an empty scope", async () => {
  renderDraft();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  fireEvent.click(await screen.findByText("Set speed"));

  // Clearing to the activity default reports null through the speed control, routed
  // through the shared segment.setSpeed tool (empty scope → DraftSink).
  fireEvent.click(await screen.findByText("Use activity default speed"));

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "",
    segmentId: "seg-0",
    speed: null,
  });
});

test("draft: each icon-only engine option carries its name for a reader who never hovers", () => {
  renderDraft({ ...draftSegment, mode: "linestring" });

  // The tooltip opens on hover alone; a visually hidden copy of its sentence names each radio.
  const control = screen.getByDisplayValue("directions").closest(".mantine-SegmentedControl-root");
  const names = Array.from(control?.querySelectorAll(".mantine-VisuallyHidden-root") ?? []).map(
    (node) => node.textContent ?? "",
  );
  expect(names).toHaveLength(2);
  expect(names[0]).toMatch(/^Snap to trails/);
  expect(names[1]).toMatch(/^Keep exact track/);
});

test("draft: a both-candidate segment shows a compact icon-only snap/exact control to the LEFT of the menu", () => {
  renderDraft({ ...draftSegment, mode: "linestring" });

  // The control is the row's SegmentedControl: two radio options carrying the snap
  // (directions) and exact (linestring) values, with no visible text label. Each
  // option is just an icon, so the rendered option labels are glyph-only (the Nucleo
  // icons render as <svg>).
  const snapInput = screen.getByDisplayValue("directions");
  const exactInput = screen.getByDisplayValue("linestring");
  const control = snapInput.closest(".mantine-SegmentedControl-root");
  expect(control).not.toBeNull();
  expect(exactInput.closest(".mantine-SegmentedControl-root")).toBe(control);

  // Icon-only: each option label carries an <svg> glyph and no text label of its
  // own (the meaning lives in the tooltip, asserted below).
  const labels = control?.querySelectorAll("label.mantine-SegmentedControl-label");
  expect(labels?.length).toBe(2);
  for (const label of labels ?? []) {
    expect(label.querySelector("svg")).not.toBeNull();
  }

  // The control sits to the LEFT of the `…` menu in document order (placed in the
  // outer row Group, before the menu wrapper), so it reads as compact row chrome
  // beside the menu rather than stacked under the name. A node DOCUMENT_POSITION_
  // FOLLOWING its reference comes after it in the tree, so the menu following the
  // control proves the control is to its left.
  const menu = screen.getByRole("button", { name: "Segment actions" });
  const relation = control?.compareDocumentPosition(menu) ?? 0;
  expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);

  // The tooltip on each icon exposes the option's meaning (the Tooltip stub renders its
  // label), so an option with no inline text label loses nothing, and each names the
  // distance THAT option would produce (1000 m routed, 1100 m
  // recorded), so the swap's cost is visible before it is made.
  expect(screen.getAllByText("Snap to trails · 1 km").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Keep exact track · 1.1 km").length).toBeGreaterThan(0);
});

test("draft: toggling the snap/exact control dispatches studio.itinerary.import.toggleMode", () => {
  // The segment sits exact; choosing the snap (directions) option fires the toggle
  // tool (the one mutation surface), keyed on the segment's client id.
  renderDraft({ ...draftSegment, mode: "linestring" });

  fireEvent.click(screen.getByDisplayValue("directions"));

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.import.toggleMode", {
    segmentId: "seg-0",
  });
});

test("persisted: renders no snap/exact control (it authors in one mode)", () => {
  renderPersisted();

  // The persisted variant has no candidate to flip between, so it shows neither the
  // SegmentedControl nor the snap/exact tooltips.
  expect(screen.queryByDisplayValue("directions")).toBeNull();
  expect(screen.queryByDisplayValue("linestring")).toBeNull();
  expect(screen.queryByText("Snap to trails")).toBeNull();
});

test("draft: a snap-locked segment hides the snap/exact control even when it carries both candidates", () => {
  // A suggestion is always trail-snapped, so routedSegmentToDraft marks the segment
  // snapLocked. Even though it carries both candidates, the snap/exact control is
  // hidden: there is no choosing the freehand line for a suggested route.
  renderDraft({ ...draftSegment, mode: "linestring", snapLocked: true });

  expect(screen.queryByDisplayValue("directions")).toBeNull();
  expect(screen.queryByText("Snap to trails")).toBeNull();
  expect(screen.queryByText("Keep exact track")).toBeNull();
});

test("draft: an actionable reason reads the recommendation in the name column", () => {
  renderDraft({
    ...draftSegment,
    mode: "linestring",
    // The server demoted this segment because the activity cannot route; while it
    // sits exact the reason reads as a dimmed helper in the name column (the control,
    // off to the right, still toggles).
    recommendationReason: "directions-unsupported",
  });

  // The control is present AND the per-segment reason reads in the name column,
  // beside the name and metadata, not out by the control.
  expect(screen.getByDisplayValue("directions")).toBeTruthy();
  expect(screen.queryByText("Recommended")).toBeNull();
  const reason = screen.getByText("This activity isn't routable.");
  expect(reason).toBeTruthy();
  // The reason shares the name column with the segment name (both inside the same
  // name Stack), not the right-hand control.
  expect(reason.closest("div")?.querySelector(".mantine-SegmentedControl-root")).toBeNull();
});

test("draft: the off-trail reason names what the router did, not a failure", () => {
  renderDraft({
    ...draftSegment,
    mode: "linestring",
    recommendationReason: "off-trail",
  });

  // The common fallback: the router left the recording over this stretch, so it was
  // cut out and kept as recorded. The segment still carries both candidates, so the
  // snap/exact control stays available beside the explanation.
  expect(screen.getByDisplayValue("directions")).toBeTruthy();
  expect(screen.getByText("Routing left your track here.")).toBeTruthy();
});

test("draft: the route-deviates reason is stated rather than swallowed", () => {
  renderDraft({
    ...draftSegment,
    mode: "linestring",
    recommendationReason: "route-deviates",
  });

  // The excursion split makes this reason rare: it stands only where a whole piece drifted
  // with nothing worth cutting at, so stating it is information rather than noise, and it
  // reads its own sentence.
  expect(screen.getByText("Routing differs from your track here.")).toBeTruthy();
});

test("draft: a freehand segment the server recommended routing for carries no reason", () => {
  // The reason says why the recorded line was recommended; a segment the server wanted
  // routed carries none (null), so flipping it to the recorded line is a choice the row
  // does not explain.
  renderDraft({
    ...draftSegment,
    mode: "linestring",
    recommendationReason: null,
  });

  expect(screen.queryByText("Routing differs from your track here.")).toBeNull();
  expect(screen.queryByText("Routing left your track here.")).toBeNull();
  expect(screen.queryByText("Couldn't be routed for this activity.")).toBeNull();
  expect(screen.queryByText("This activity isn't routable.")).toBeNull();
});

test("draft: a directions-less segment shows no snap/exact control and surfaces its reason", () => {
  const offTrail: ItineraryDraftSegment = {
    ...draftSegment,
    directions: null,
    mode: "linestring",
    recommendationReason: "route-failed",
  };
  renderDraft(offTrail);

  // No directions candidate → nothing to toggle to, so the control is hidden and
  // the server's reason explains why the track stayed freehand. It does NOT tell the
  // reader to try another activity: the activity locks at the input step, so by the
  // time this row is on screen that is not a move they can make here.
  expect(screen.queryByText("Snap to trails")).toBeNull();
  expect(screen.getByText("Couldn't be routed for this activity.")).toBeTruthy();
  expect(screen.queryByText(/try a different/i)).toBeNull();
});

// A live segment carrying a distinct distance + ascent, the in-flight projection a
// draft row reads while its geometry is being edited (the id matches "seg-0").
const liveSegment = {
  ascent: 333,
  color: "#1971c2",
  distance: 5000,
  geojson: null,
  id: "seg-0",
  name: "Climb",
  speed: null,
} as ItinerarySegment;

test("draft: shows the chosen candidate's ascent at rest", () => {
  // A suggest candidate carries an elevation summary; its ascent reads on the row's
  // at-rest metadata line beside the candidate distance.
  const withElevation: ItineraryDraftSegment = {
    ...draftSegment,
    directions: {
      analysis: null,
      ascent: null,
      descent: null,
      distance: 1000,
      duration: 300,
      elevation: {
        altitudeMax: 1200,
        altitudeMin: 1000,
        ascent: 250,
        descent: 0,
        gradientMax: 10,
        gradientMin: 0,
      },
      geojson: { coordinates: [], type: "LineString" },
      mode: "directions",
    },
  };
  renderDraft(withElevation);

  // 1000 m candidate distance → 1 km, 250 m candidate ascent → 250 m. Read the
  // distance off the at-rest metric line specifically: the mode tooltips carry
  // distances too, so a loose match would not be about this row's summary.
  expect(screen.getByText("1 km")).toBeTruthy();
  expect(screen.getByText(/250 m/)).toBeTruthy();
});

test("draft: a live segment overrides the candidate's distance + ascent while editing", () => {
  // While THIS segment's geometry is being edited the row tracks the live route's
  // metrics, not the static candidate's (1000 m / no elevation).
  renderDraft(draftSegment, true, liveSegment);

  // The live 5000 m / 333 m win over the candidate's 1000 m / null. The candidate
  // distance is gone from the SUMMARY; the mode tooltips still name what each
  // option would produce, which is what they are for.
  expect(screen.getByText(/5 km/)).toBeTruthy();
  expect(screen.getByText(/333 m/)).toBeTruthy();
  expect(screen.queryByText("1 km")).toBeNull();
});

test("draft: an import candidate's measured ascent reads at rest, with no elevation block", () => {
  // An import candidate is measured by the preview and carries its gain as the
  // scalar `ascent`, while `elevation` stays null until a directions commit
  // recomputes it. Reading only the block would leave every imported row stating a
  // distance where the persisted and read-only rows state a distance AND a climb.
  const imported: ItineraryDraftSegment = {
    ...draftSegment,
    directions: {
      ...(draftSegment.directions as NonNullable<ItineraryDraftSegment["directions"]>),
      ascent: 745,
      elevation: null,
    },
  };
  renderDraft(imported);

  expect(screen.getByText("1 km")).toBeTruthy();
  expect(screen.getByText(/745 m/)).toBeTruthy();
});

test("draft: a candidate with no measured gain shows the distance alone", () => {
  // The base fixture's directions candidate carries neither an elevation block nor a
  // scalar ascent, so the at-rest row renders the distance with no ascent caption:
  // a row states what was measured and never invents a flat route.
  renderDraft();

  expect(screen.getByText("1 km")).toBeTruthy();
  // No ascent value is rendered (the candidate carries none and no edit is live).
  // The mode tooltips carry distances, never an ascent, so a bare meters match
  // would have nothing to hit but a stray one.
  expect(screen.queryByText(/^\d+ m$/)).toBeNull();
});

test("persisted + peer-locked: the body dispatches no edit on click or Enter/Space", () => {
  renderPersistedLocked();

  const body = screen.getByText("Day 1").closest("button");
  // The body stays a focusable button but is marked inert for assistive tech.
  expect(body?.getAttribute("aria-disabled")).toBe("true");

  // Clicking or key-activating the inert body dispatches nothing: the begin-edit
  // handler is unwired while a peer holds the lock (the tool guard is the real
  // security boundary; this is the affordance).
  if (body) {
    fireEvent.click(body);
    fireEvent.keyDown(body, { key: "Enter" });
    fireEvent.keyDown(body, { key: " " });
  }

  expect(dispatch).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.itinerary.segment.editBegin",
    expect.anything(),
  );
});

test("persisted + peer-locked: the actions menu trigger is disabled", () => {
  renderPersistedLocked();

  // The kebab stays legible (present + named) but disabled, so it can never open. Its
  // accessible name also carries the holder, so match it by the action substring.
  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
});

test("persisted + peer-locked: the row names the holder and keeps the lock badge", () => {
  const { container } = renderPersistedLocked();

  // The lock tooltip (over the body and the disabled kebab) names the holder with the
  // shared collab.lockedBy copy.
  expect(
    screen.getAllByText("Ben Carter is editing this. Try again when they're done.").length,
  ).toBeGreaterThan(0);
  // The whole row is aria-disabled (inert, still in the a11y tree).
  expect(container.querySelector(".mantine-Group-root")?.getAttribute("aria-disabled")).toBe(
    "true",
  );
  // The peer-awareness pencil badge still renders alongside the inert chrome, named
  // after its holder so a screen reader hears who holds the row.
  expect(
    screen.getByRole("img", { name: "Ben Carter is editing this. Try again when they're done." }),
  ).toBeTruthy();
});

test("persisted + UNLOCKED: the row stays fully interactive (menu enabled, body not inert)", () => {
  renderPersisted();

  // A row no peer holds behaves as any other: the kebab is enabled and the body is a live
  // begin-edit affordance rather than an aria-disabled one.
  expect(screen.getByRole("button", { name: "Segment actions" }).hasAttribute("disabled")).toBe(
    false,
  );
  expect(screen.getByText("Day 1").closest("button")?.getAttribute("aria-disabled")).toBeNull();
});

/**
 * renderPersistedDriving mounts the persisted row while the co-pilot drives (agentDriving),
 * optionally with THIS segment additionally locked as the entity the run is editing (the Bot
 * badge). The store is seeded before render, the same precondition the peer-lock helper uses.
 */
const renderPersistedDriving = (lockThisSegment = false) => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  store.getState().setAgentDriving(true);
  if (lockThisSegment) {
    store.getState().agentLockEntity("segment", "seg-1");
  }

  return render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: pointContextAt(store) }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted
            isFirst={false}
            isLast
            itineraryId="itin-1"
            mergeNextDisabledReason="engine"
            mergePreviousDisabledReason={null}
            previousSegmentId={predecessor.id}
            segment={persistedSegment}
            splitDisabledReason={null}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );
};

test("persisted + co-pilot driving: the row is inert and the actions trigger is the disabled kebab", () => {
  renderPersistedDriving();

  // The body turns inert (aria-disabled) with no holder to name: the same shape as a peer
  // lock but driven by the run.
  expect(screen.getByText("Day 1").closest("button")?.getAttribute("aria-disabled")).toBe("true");
  // The live speed/menu cluster gives way to the shared disabled kebab, tooltip-tagged with
  // the static "working on this" reason (matched by the action substring on its name).
  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  // BOTH inert surfaces name the reason: the body and the kebab. An inert body with
  // no tooltip is a row that just looks broken, so the sentence rides the posture and
  // lands on each of them.
  expect(screen.getAllByText("The co-pilot is working on this itinerary.")).toHaveLength(2);
});

test("persisted + co-pilot driving: the body dispatches no edit on click", () => {
  renderPersistedDriving();

  const body = screen.getByText("Day 1").closest("button");
  if (body) {
    fireEvent.click(body);
  }

  // The begin-edit handler is unwired while the run drives, so the inert body dispatches
  // nothing (the tool guard is the real boundary; this is the affordance).
  expect(dispatch).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.itinerary.segment.editBegin",
    expect.anything(),
  );
});

test("persisted + co-pilot editing THIS segment: the Bot badge renders beside the inert row", () => {
  renderPersistedDriving(true);

  // The touched entity carries the co-pilot's editing badge (a Bot glyph in a named
  // wrapper) alongside the inert chrome, with the "co-pilot is editing" tooltip.
  const badge = screen.getByRole("img", {
    name: "The co-pilot is editing this. Try again when they're done.",
  });
  expect(badge.querySelector("svg")).toBeTruthy();
  expect(
    screen.getByText("The co-pilot is editing this. Try again when they're done."),
  ).toBeTruthy();
});

test("persisted + co-pilot driving but NOT editing this segment: no Bot badge", () => {
  renderPersistedDriving(false);

  // Every row locks while driving, but only the entity the run touches carries the badge.
  expect(
    screen.queryByRole("img", {
      name: "The co-pilot is editing this. Try again when they're done.",
    }),
  ).toBeNull();
});

test("persisted: a peer lock landing mid-rename discards the open rename without dispatching", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  renderPersistedWithStore(store);

  // Open the inline rename and type a new name.
  fireEvent.doubleClick(screen.getByText("Day 1"));
  const input = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Renamed" } });

  // A peer's lock lands on THIS segment while the rename is still open.
  act(() => {
    store.getState().collabSetLock(itineraryResource, "segment", "seg-1", "u2");
  });

  // The rename is discarded (never committed): the field is gone and no rename tool
  // fired, because the peer now holds the segment.
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(dispatch).not.toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.segment.rename",
    expect.anything(),
  );
  // The row is now inert, confirming the discard fired on the lock transition.
  expect(screen.getByText("Day 1").closest("button")?.getAttribute("aria-disabled")).toBe("true");
});

test("persisted: a lock on a DIFFERENT segment leaves this row's open rename intact", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  renderPersistedWithStore(store);

  fireEvent.doubleClick(screen.getByText("Day 1"));
  expect(screen.getByRole("textbox")).toBeTruthy();

  // The cancel effect is keyed on THIS row's lock holder, so a peer locking a different
  // segment does not disturb the open rename.
  act(() => {
    store.getState().collabSetLock(itineraryResource, "segment", "other-seg", "u2");
  });

  expect(screen.getByRole("textbox")).toBeTruthy();
});

/**
 * openSplitMergeSub expands the Split & merge submenu of an already-open row menu and
 * returns every item on screen. Splitting and merging move where the segment starts
 * and stops, so they sit one level down, reachable by pointer and by keyboard alike,
 * which is why they are nested rather than left to the gutter's aria-hidden
 * accelerator.
 */
const openSplitMergeSub = async () => {
  const target = (await screen.findAllByRole("menuitem")).find((item) =>
    itemNamed(item, "Split & merge"),
  );
  fireEvent.mouseEnter(target as HTMLElement);
  fireEvent.click(target as HTMLElement);

  return screen.findAllByRole("menuitem");
};

test("persisted: the menu's chain verbs dispatch merge and the split pick", async () => {
  renderPersisted();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const items = await openSplitMergeSub();

  // Splitting starts as a map gesture: the menu arms the pick, and the click on the
  // route is what becomes a fraction.
  fireEvent.click(items.find((item) => itemNamed(item, "Split")) as HTMLElement);
  expect(dispatch).toHaveBeenLastCalledWith(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-1",
  });
});

test("persisted: merging with the previous segment folds the row ABOVE into this one", async () => {
  renderPersisted();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const items = await openSplitMergeSub();

  // The server verb is directional (a segment is always folded into its successor),
  // so "merge with previous" names the predecessor, not this row.
  fireEvent.click(
    items.find((item) => itemNamed(item, "Merge with previous segment")) as HTMLElement,
  );
  expect(dispatch).toHaveBeenLastCalledWith(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: predecessor.id,
  });
});

test("persisted: merge is shown but disabled with its reason when the two rows cannot be fused", async () => {
  // renderPersisted passes the engine mismatch, so the item is present and inert
  // rather than absent, and it quotes the same sentence the gutter's disabled pill
  // carries for that reason.
  renderPersisted();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const items = await openSplitMergeSub();
  const merge = items.find((item) => itemNamed(item, "Merge with next segment"));

  expect(merge?.hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByText("Only neighboring segments using the same engine can be merged."),
  ).toBeTruthy();
});

test("persisted: split is shown but disabled with its reason while an edit owns the map", async () => {
  // Splitting arms a map gesture of its own, so the tool refuses it while any
  // authoring engine is armed. The verb stays where the user expects it and carries
  // the reason, rather than looking live and failing on click.
  renderPersisted(true, false, "editing");

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const items = await openSplitMergeSub();
  const split = items.find((item) => itemNamed(item, "Split"));

  expect(split?.hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("Finish or cancel your current edit first.")).toBeTruthy();

  fireEvent.click(split as HTMLElement);
  expect(dispatch).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.itinerary.segment.splitPickBegin",
    expect.anything(),
  );
});

test("persisted: an uncommitted row offers no menu at all, only its reason", async () => {
  // The live-aware chain renders the segment being drawn in the place it will land.
  // Its id is client-minted, so rename/delete/engine/export/split/merge would each
  // 404: the whole cluster stands down and the trigger explains why.
  renderUnsaved();

  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByRole("button", {
      name: "Segment actions (This segment isn't saved yet. Finish or cancel the edit first.)",
    }),
  ).toBe(trigger);

  fireEvent.click(trigger);
  expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
});

test("persisted: an uncommitted row's body neither renames nor begins an edit", () => {
  vi.useFakeTimers();
  renderUnsaved();

  const body = screen.getByText("Day 1").closest("button") as HTMLElement;
  expect(body.getAttribute("aria-disabled")).toBe("true");

  fireEvent.click(body);
  fireEvent.doubleClick(body);
  vi.advanceTimersByTime(300);

  expect(dispatch).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.itinerary.segment.editBegin",
    expect.anything(),
  );
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("persisted: an uncommitted row keeps its color circle live", () => {
  // The color is the one attribute the open edit session itself owns (recolorSegment
  // writes it onto the live session rather than to the server), so it is deliberately
  // NOT withheld with the rest.
  renderUnsaved();

  const swatch = screen.getByRole("button", { name: "Change segment color" });
  expect(swatch.getAttribute("aria-disabled")).toBeNull();
});

test("persisted: a refused engine change raises the shared alert with the reason", async () => {
  dispatch.mockImplementation((async (_ctx: StudioToolContext, name: string) =>
    name === "studio.itinerary.segment.setMode"
      ? { code: "invalid-input" as const, error: "no route", ok: false as const }
      : { ok: true as const, summary: "" }) as unknown as typeof dispatch);

  renderPersisted();

  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const items = await screen.findAllByRole("menuitem");
  fireEvent.click(items.find((item) => itemNamed(item, "Change engine")) as HTMLElement);

  // The engine control is a two-option choice showing the current engine; picking the
  // OTHER one is the change.
  const freehand = await screen.findByRole("radio", { name: /freehand/i });
  await act(async () => {
    fireEvent.click(freehand);
  });

  // Switching a drawn line to routed geometry can simply have no path to follow, and
  // the menu has closed by then, so the failure surfaces through the shared alert
  // carrying the classified reason.
  expect(dispatch).toHaveBeenCalledWith(
    ctx,
    "studio.alert.show",
    expect.objectContaining({
      level: "error",
      message: expect.stringContaining("This segment could not be routed along the line you drew."),
    }),
  );
});

test("persisted: a refused begin raises the shared alert under the edit sentence", async () => {
  // A routed begin asked before the activity's slug is known is refused by the studio, and a
  // click that did nothing would read as the studio having missed it.
  dispatch.mockImplementation((async (_ctx: StudioToolContext, name: string) =>
    name === "studio.itinerary.segment.editBegin"
      ? { code: "invalid-input" as const, error: "no activity to route for", ok: false as const }
      : { ok: true as const, summary: "" }) as unknown as typeof dispatch);
  vi.useFakeTimers();
  renderPersisted();

  fireEvent.click(screen.getByText("Day 1"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });

  expect(dispatch).toHaveBeenCalledWith(
    ctx,
    "studio.alert.show",
    expect.objectContaining({
      level: "error",
      message: expect.stringContaining("This segment's shape could not be edited."),
    }),
  );
});

/** refuseRemoveWith makes the bus answer a segment's delete with `refusal`. */
const refuseRemoveWith = (refusal: { code: string; detail?: string; error: string }): void => {
  dispatch.mockImplementation((async (_ctx: StudioToolContext, name: string) =>
    name === "studio.itinerary.segment.remove"
      ? { ...refusal, ok: false as const }
      : { ok: true as const, summary: "" }) as unknown as typeof dispatch);
};

/** pressDeleteSegment opens the row's menu and presses its delete. */
const pressDeleteSegment = async (): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));
  const item = await screen.findByText("Delete");
  await act(async () => {
    fireEvent.click(item);
  });
};

/** alertMessages lists the message of every alert the row raised, in order. */
const alertMessages = (): string[] =>
  (dispatch.mock.calls as unknown as [unknown, string, { message: string }][])
    .filter(([, name]) => name === "studio.alert.show")
    .map(([, , input]) => input.message);

test("persisted: a delete the chain's shape refuses with no sentence reads the bundle's rule", async () => {
  // A persistence seam that states no sentence leaves the code alone, and the code's own line
  // speaks of an itinerary changed under the edit rather than of the rule.
  refuseRemoveWith({ code: "conflict", error: "remove segment: not an end of the chain" });
  renderPersisted();

  await pressDeleteSegment();

  expect(alertMessages()).toEqual([
    "This segment could not be deleted. Only the first or the last segment can be deleted, so the route stays continuous. Delete from one end, or merge this segment with a neighbor.",
  ]);
});

test("draft: a delete the draft's chain refuses reads the bundle's rule", async () => {
  refuseRemoveWith({
    code: "conflict",
    error: "remove segment: only the first or the last draft segment may be deleted",
  });
  renderDraft();

  await pressDeleteSegment();

  expect(alertMessages()).toEqual([
    "This segment could not be deleted. Only the first or the last segment can be deleted, so the route stays continuous. Delete from one end, or merge this segment with a neighbor.",
  ]);
});

test("persisted: the rule a refused delete reads is the bundle's in French", async () => {
  refuseRemoveWith({ code: "conflict", error: "remove segment: not an end of the chain" });
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{
            bus: bus,
            context: ctx,
            store: seedPersistedContext([predecessor, persistedSegment]),
          }}
          i18n={{ language: "fr", studioTranslations }}
        >
          <PersistedSegmentRow
            activityDefaultSpeed={null}
            activitySlug="hiking-and-trail"
            isCommitted
            isFirst={false}
            isLast
            itineraryId="itin-1"
            mergeNextDisabledReason="engine"
            mergePreviousDisabledReason={null}
            previousSegmentId={predecessor.id}
            segment={persistedSegment}
            splitDisabledReason={null}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Actions du segment" }));
  const item = await screen.findByText("Supprimer");
  await act(async () => {
    fireEvent.click(item);
  });

  expect(alertMessages()).toEqual([
    "Ce segment n'a pas pu être supprimé. Seul le premier ou le dernier segment peut être supprimé, afin que le tracé reste continu. Supprimez depuis une extrémité, ou fusionnez ce segment avec un voisin.",
  ]);
});

test("persisted: a refused delete that states its own sentence keeps it", async () => {
  // The API's sentence names the actual refusal, so it wins over the bundle's.
  refuseRemoveWith({
    code: "conflict",
    detail: "Only the first or last segment can be removed.",
    error: "remove segment: 409",
  });
  renderPersisted();

  await pressDeleteSegment();

  expect(alertMessages()).toEqual([
    "This segment could not be deleted. Only the first or last segment can be removed.",
  ]);
});

test("persisted: a delete refused for another reason reads that reason's own line", async () => {
  refuseRemoveWith({ code: "collab-locked", error: "remove segment: locked" });
  renderPersisted();

  await pressDeleteSegment();

  expect(alertMessages()).toEqual([
    "This segment could not be deleted. Someone else is editing this right now.",
  ]);
});

test("the chain's rule stands for a delete alone: another verb's conflict keeps its line", () => {
  // The chain's shape forbids the delete, a conflict: with no sentence of its own, the rule is
  // the one the bundle states.
  const words = studioStrings.en;
  const refusal = { code: "conflict" as const, error: "chain changed", ok: false as const };
  const report = vi.fn();

  reportVerbFailure(report, words, { result: refusal, verb: "setMode" });
  reportVerbFailure(report, words, { result: refusal, verb: "remove" });

  expect(report.mock.calls).toEqual([
    [refusal, words.segmentEditor.setModeFailed],
    [{ ...refusal, detail: words.segmentEditor.deleteNotEdge }, words.segmentEditor.deleteFailed],
  ]);
  expect(report.mock.calls[0]?.[0]).toBe(refusal);
});

test("every verb a list raises has a sentence, the group's three included", () => {
  const words = studioStrings.en;
  const sentences = {
    editBegin: "This segment's shape could not be edited.",
    groupDelete: "This group could not be dissolved.",
    groupOpen: "This group could not be opened.",
    groupSetRange: "The segments in this group could not be changed, so nothing was saved.",
    insert: words.segmentEditor.insertFailed,
    merge: words.segmentEditor.mergeFailed,
    recolor: "This segment could not be saved.",
    remove: "This segment could not be deleted.",
    rename: "This segment could not be saved.",
    setMode: "This segment could not be routed along the line you drew.",
    setSpeed: "This segment could not be saved.",
    splitPick: words.segmentEditor.splitFailed,
  } satisfies Record<SegmentRowVerb, string>;

  for (const [verb, sentence] of Object.entries(sentences)) {
    expect(verbFailureSentence(words, verb as SegmentRowVerb), verb).toBe(sentence);
  }
});

test("the sentences of the group's verbs are the bundle's in French", () => {
  const words = studioCopy.fr;
  const sentences = {
    groupDelete: "Ce groupe n'a pas pu être dissous.",
    groupOpen: "Ce groupe n'a pas pu être ouvert.",
    groupSetRange:
      "Les segments de ce groupe n'ont pas pu être modifiés, aucune modification n'a été enregistrée.",
  } satisfies Partial<Record<SegmentRowVerb, string>>;

  for (const [verb, sentence] of Object.entries(sentences)) {
    expect(verbFailureSentence(words, verb as SegmentRowVerb), verb).toBe(sentence);
  }
});

test("draft: an override from the scope its list provides reaches the sentence a refusal is reported under", async () => {
  refuseRemoveWith({ code: "collab-locked", error: "remove segment: locked" });
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider
          behavior={{ resolvePeerName: resolvePeerName }}
          data={{ bus: bus, context: ctx, store: createUiStore() }}
        >
          {/* The row takes no words of its own: the list that places it scopes an override. */}
          <StudioStringsScope
            sections={["segmentEditor"]}
            strings={{ segmentEditor: { deleteFailed: "This leg stays." } }}
          >
            <DraftSegmentRow
              activityDefaultSpeed={null}
              activitySlug="hiking-and-trail"
              isFirst={false}
              isLast
              isOnly={false}
              previousEnd={null}
              segment={draftSegment}
            />
          </StudioStringsScope>
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  await pressDeleteSegment();

  expect(alertMessages()).toEqual(["This leg stays. Someone else is editing this right now."]);
});

test("draft: hovering a row reveals its menu and sends the map no emphasis", () => {
  // A draft's segment is no feature of the map's tiles, so an emphasis on its id lights nothing
  // and dims every itinerary, and the row names no itinerary a leave could restore.
  renderDraft();
  const row = screen.getByText("Climb").closest(".mantine-Group-root") as HTMLElement;
  const trigger = screen.getByRole("button", { name: "Segment actions" });
  expect(trigger.getAttribute("style")).toContain("opacity: 0");

  fireEvent.mouseOver(row);
  expect(trigger.getAttribute("style") ?? "").not.toContain("opacity: 0");

  fireEvent.mouseOut(row);
  expect(trigger.getAttribute("style")).toContain("opacity: 0");
  expect(dispatch).not.toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.emphasis.set",
    expect.anything(),
  );
});

test("draft: each mode tooltip is its verb and its distance, joined as a metadata line", () => {
  // One separator for every metadata line: the tooltip states its parts and the shared rule
  // joins them, so a change of the mark reaches this string with the rows'.
  joinedParts.mockClear();
  renderDraft({ ...draftSegment, mode: "linestring" });

  expect(joinedParts).toHaveBeenCalledWith(["Snap to trails", "1 km"]);
  expect(joinedParts).toHaveBeenCalledWith(["Keep exact track", "1.1 km"]);
  expect(screen.getAllByText("Snap to trails · 1 km").length).toBeGreaterThan(0);
});

test("draft: a candidate with no measured distance reads as its verb alone", () => {
  renderDraft({
    ...draftSegment,
    linestring: { ...draftSegment.linestring, distance: null },
    mode: "linestring",
  });

  expect(screen.getAllByText("Keep exact track").length).toBeGreaterThan(0);
});

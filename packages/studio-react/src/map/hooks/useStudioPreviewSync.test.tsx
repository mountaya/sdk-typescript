// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryPreviewRender, MapClient } from "@mountaya/elements/editor";
import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";
import { ITINERARY_ENDPOINT_ICONS } from "@mountaya/elements/layers";
import { createMapClientSpy } from "@mountaya/elements/testing";
import type { PreviewGlyphs, ToolBusContext, ToolBusDispatch } from "@mountaya/studio";
import {
  createUiStore,
  type ItineraryDraft,
  type SuggestionCandidate,
  type UiStoreApi,
} from "@mountaya/studio";

import { suggestionCandidate } from "../../../test/drafts.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";

// The hook is the SOLE writer of the map's setItineraryPreview overlay: it folds
// the active import/suggest draft AND the open suggest session's candidate + pins
// into one effect with a clear priority. It paints through a direct client call and
// frames a fresh draft through the studio.map.fitBounds bus tool. A recording bus
// captures each dispatch so a test asserts the framing routes through the one bus
// path; the store reads come from a real store the wrapper provides.
const dispatch = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true })));
// The published provider types its context as ToolBusContext, so the stub names the
// one member the bus itself reads. Nothing here exercises the gate.
const ctx = vi.hoisted(() => ({ capabilities: new Set<string>() }));

// The provider types its bus generically over every registered tool name, so the spy is
// wrapped rather than passed raw: these two forward to it and answer ok, which is the whole
// of what these tests read off the bus.
const stubBus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
  dispatchUnsafe: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
};

const { useStudioPreviewSync } = await import("./useStudioPreviewSync.js");

/**
 * Recorder captures the preview DTOs the hook paints so a test asserts the
 * solid/dashed mapping, the pins, and the clear (a null payload).
 */
interface Recorder {
  previews: Array<ItineraryPreviewRender | null>;
}

/**
 * fakeClient is a MapClient recording the previews applied to it; framing goes
 * through the (mocked) bus, not the client, so the rest of the surface is cast
 * through unknown the way the map impl tests fake a map.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    setItineraryPreview: (payload: ItineraryPreviewRender | null) => {
      recorder.previews.push(payload);
    },
  }) as unknown as MapClient;

const newRecorder = (): Recorder => ({ previews: [] });

// wrap renders the hook under a StudioProvider bound to the given store, so the
// hook reads (and the test mutates) one UI store instance.
const wrap = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: stubBus, context: ctx, store: store }}>{children}</StudioProvider>
  );
};

/**
 * lineGeometry wraps a coordinate list in the single-level GeometryCollection a
 * candidate geometry rides on the wire (a routed line; a directions candidate
 * would also carry a MultiPoint of vias, which the preview drops).
 */
const lineGeometry = (coordinates: number[][]) => ({
  geometries: [{ coordinates, type: "LineString" as const }],
  type: "GeometryCollection" as const,
});

/** pointGeometry wraps a coordinate in the single-level GeometryCollection a waypoint rides on. */
const pointGeometry = (coordinate: [number, number]) => ({
  geometries: [{ coordinates: coordinate, type: "Point" as const }],
  type: "GeometryCollection" as const,
});

/**
 * draftWith assembles an ItineraryDraft from the given segments + waypoints. Cast
 * through unknown because the test seeds only the fields the preview reads (the
 * candidate geometry, mode, color, icon), not the full metric-bearing shape.
 */
const draftWith = (segments: unknown[], waypoints: unknown[] = []): ItineraryDraft =>
  ({ activityId: "hiking", segments, waypoints }) as unknown as ItineraryDraft;

/** seedDraft opens the import shell and seeds the given draft on the store. */
const seedDraft = (store: UiStoreApi, draft: ItineraryDraft): void => {
  store.getState().openImport("gpx");
  // A staged draft answers for the preview while its surface shows.
  store.getState().setOpenContent("import");
  store.getState().setImportDraft(draft);
};

/** seedSuggestDraft opens the suggest shell and seeds the given draft on the store. */
const seedSuggestDraft = (store: UiStoreApi, draft: ItineraryDraft): void => {
  store.getState().openSuggest();
  store.getState().setOpenContent("suggest");
  store.getState().setSuggestDraft(draft);
};

const lineSegment = (color: string, coordinates: number[][]) => ({
  color,
  directions: null,
  id: "0",
  linestring: {
    distance: null,
    duration: null,
    geojson: lineGeometry(coordinates),
    mode: "linestring",
  },
  mode: "linestring",
  name: "Leg 1",
  recommendationReason: null,
});

/**
 * The colour the suggest session's endpoint pins are painted in, one for every candidate, as
 * the studio states it.
 */
const SUGGESTION_PIN_COLOR = "#228be6";

/** The glyph of a suggest session's start pin: the first of the itinerary's endpoint icons. */
const SUGGESTION_START_GLYPH = ITINERARY_ENDPOINT_ICONS[0];

/** candidate builds a session SuggestionCandidate from a seed and a line. */
const candidate = (seed: number, coordinates: [number, number][]): SuggestionCandidate =>
  suggestionCandidate(seed, coordinates);

/** seedSuggestSelection opens a suggest session with a start, a candidate list, and a selection. */
const seedSuggestSelection = (
  store: UiStoreApi,
  start: [number, number],
  candidates: SuggestionCandidate[],
  selectedSeed: number,
): void => {
  store.getState().openSuggest();
  store.getState().setSuggestStart(start);
  store.getState().setSuggestionCandidates(
    candidates,
    candidates.map((entry) => entry.seed),
  );
  store.getState().selectSuggestionCandidate(selectedSeed);
};

beforeEach(() => {
  dispatch.mockClear();
});

// --- Draft branch (priority 1) ------------------------------------------------

// A host's half of the glyph seam, and it has to be a stand-in rather than the bundled set.
// The activity silhouettes are licensed artwork that no published package may carry, so the
// bundled provider answers none of them, which is the whole reason `PreviewGlyphs` is a seam.
// WHICH glyph a slug resolves to is therefore tested where the artwork is; what is tested here
// is that the hook asks the seam, draws what it answers, and falls back when it answers null.
const drawnActivities = new Set(["hiking", "road-cycling", "ski-touring"]);

const glyphs: PreviewGlyphs = {
  // A set with a GAP in it, deliberately: an activity the host has artwork for and one it does
  // not are the two answers this hook has to handle differently, and a resolver that answered
  // every slug would leave the fallback path untested while looking thorough.
  activityMarkerIcon: (activity) =>
    activity !== null && activity !== undefined && drawnActivities.has(activity)
      ? `activity-${activity}`
      : null,
  WAYPOINT_FALLBACK_ICON: DEFAULT_WAYPOINT_ICON,
};

test("a directions-mode segment with both candidates paints the chosen route solid and the freehand line dashed", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      {
        color: "#aa0000",
        directions: {
          distance: null,
          duration: null,
          geojson: lineGeometry([
            [6, 45],
            [6.1, 45.1],
          ]),
          mode: "directions",
        },
        id: "0",
        linestring: {
          distance: null,
          duration: null,
          geojson: lineGeometry([
            [6, 45],
            [6.2, 45.2],
          ]),
          mode: "linestring",
        },
        mode: "directions",
        name: "Leg 1",
        recommendationReason: null,
      },
    ]),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // The latest paint carries two lines: the chosen directions route solid, the
  // non-chosen freehand line dashed, both in the segment color.
  const last = recorder.previews.at(-1);
  expect(last?.lines).toEqual([
    {
      color: "#aa0000",
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      dashed: false,
    },
    {
      color: "#aa0000",
      coordinates: [
        [6, 45],
        [6.2, 45.2],
      ],
      dashed: true,
    },
  ]);
});

test("a linestring-mode segment with no directions candidate paints a single solid line with no dashed twin", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      {
        color: "#00aa00",
        directions: null,
        id: "0",
        linestring: {
          distance: null,
          duration: null,
          geojson: lineGeometry([
            [7, 46],
            [7.1, 46.1],
          ]),
          mode: "linestring",
        },
        mode: "linestring",
        name: "Leg 1",
        recommendationReason: null,
      },
    ]),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  const last = recorder.previews.at(-1);
  expect(last?.lines).toEqual([
    {
      color: "#00aa00",
      coordinates: [
        [7, 46],
        [7.1, 46.1],
      ],
      dashed: false,
    },
  ]);
});

test("a waypoint paints at its point with its icon and the default tint", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith(
      [],
      [
        {
          geojson: pointGeometry([6.88, 45.85]),
          icon: "camping",
          id: "0",
          mode: "point",
          name: "Camp",
        },
      ],
    ),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  const last = recorder.previews.at(-1);
  // The draft carries no per-waypoint color, so the marker falls back to the
  // activity-tint default; the icon carries through.
  // The tint is the seam's fallback rather than a literal: a waypoint with no colour of its
  // own takes whatever the host supplied, and pinning the number here would assert the host's
  // palette instead of the rule that the fallback is used at all.
  expect(last?.waypoints).toEqual([
    { color: DEFAULT_WAYPOINT_COLOR, icon: "camping", lngLat: [6.88, 45.85] },
  ]);
});

test("a waypoint with a null icon falls back to the generic pin glyph", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith(
      [],
      [{ geojson: pointGeometry([6, 45]), icon: null, id: "0", mode: "point", name: "Stop" }],
    ),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: DEFAULT_WAYPOINT_COLOR, icon: DEFAULT_WAYPOINT_ICON, lngLat: [6, 45] },
  ]);
});

test("a draft paints start and finish flags at the ends of its segment chain", () => {
  // A staged draft has no tiles yet, so nothing else derives the endpoints the tiles carry
  // once it is created. Without these a route under review reads as a bare line with no
  // beginning or end, then grows flags the moment it is saved.
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      {
        ...lineSegment("#aa0000", [
          [6, 45],
          [6.1, 45.1],
        ]),
        id: "first",
      },
      {
        ...lineSegment("#00aa00", [
          [6.1, 45.1],
          [6.2, 45.2],
        ]),
        id: "last",
      },
    ]),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // Head of the FIRST segment and tail of the LAST, each in its own segment's color:
  // the ranking and the coloring the endpoint rows take in the tiles.
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: "#aa0000", icon: "flag-start", lngLat: [6, 45] },
    { color: "#00aa00", icon: "flag-end", lngLat: [6.2, 45.2] },
  ]);
});

test("the endpoint flags sit after the author's own pins so neither is buried", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith(
      [lineSegment("#aa0000", [[6, 45]])],
      [
        {
          geojson: pointGeometry([6, 45]),
          icon: "camping",
          id: "0",
          mode: "point",
          name: "Camp",
        },
      ],
    ),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // A one-coordinate chain starts and finishes at the same point, so all three pins
  // land together, which is exactly when their order decides what the reader sees.
  expect(recorder.previews.at(-1)?.waypoints.map((waypoint) => waypoint.icon)).toEqual([
    "camping",
    "flag-start",
    "flag-end",
  ]);
});

test("a segment under a live geometry edit paints no endpoint flag of its own", () => {
  // The engine handles own the edited segment's geometry; a flag pinned to the line
  // being replaced would contradict what the reader is dragging. The far end, which
  // belongs to a segment not under edit, keeps its flag.
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      { ...lineSegment("#aa0000", [[6, 45]]), id: "edited" },
      { ...lineSegment("#00aa00", [[7, 46]]), id: "kept" },
    ]),
  );
  const recorder = newRecorder();

  const { rerender } = renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), {
    wrapper: wrap(store),
  });

  act(() => {
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "edited" });
  });
  rerender();

  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: "#00aa00", icon: "flag-end", lngLat: [7, 46] },
  ]);
});

test("a draft with no segments paints no endpoint flags", () => {
  // Nothing to mark the ends of. A waypoints-only draft still paints its own pins, and no flag
  // beside them.
  const store = createUiStore();
  seedDraft(
    store,
    draftWith(
      [],
      [{ geojson: pointGeometry([6, 45]), icon: null, id: "0", mode: "point", name: "Stop" }],
    ),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: DEFAULT_WAYPOINT_COLOR, icon: DEFAULT_WAYPOINT_ICON, lngLat: [6, 45] },
  ]);
});

test("a draft that holds no segment and no waypoint owns no overlay", () => {
  const store = createUiStore();
  seedDraft(store, draftWith([]));
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  expect(recorder.previews.at(-1) ?? null).toBeNull();
});

test("a fresh draft is framed once through the studio.map.fitBounds bus tool", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      lineSegment("#aa0000", [
        [6, 45],
        [6.2, 45.3],
      ]),
    ]),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // Framing is a camera move, so it goes through the bus tool, not a direct
  // client call. The bounds cover the chosen geometry's extent.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.map.fitBounds", {
    bounds: [6, 45, 6.2, 45.3],
  });
});

/** The `studio.map.fitBounds` dispatches so far. */
const framings = (): unknown[][] =>
  dispatch.mock.calls.filter(([, name]) => name === "studio.map.fitBounds");

test("a repaint of the draft already framed frames nothing more", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      { ...lineSegment("#aa0000", [[6, 45]]), id: "edited" },
      { ...lineSegment("#00aa00", [[7, 46]]), id: "kept" },
    ]),
  );
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioPreviewSync(client, glyphs), { wrapper: wrap(store) });
  expect(framings().length).toBe(1);
  const painted = recorder.previews.length;

  // An edit arming on one of its segments paints the draft again, the same draft.
  act(() => {
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "edited" });
  });

  expect(recorder.previews.length).toBeGreaterThan(painted);
  expect(framings().length).toBe(1);
});

test("an edit of the standing draft repaints it and leaves the camera where the reader put it", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      { ...lineSegment("#aa0000", [[6, 45]]), id: "first" },
      { ...lineSegment("#00aa00", [[7, 46]]), id: "second" },
    ]),
  );
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioPreviewSync(client, glyphs), { wrapper: wrap(store) });
  expect(framings().length).toBe(1);

  // Each write puts a new object in the session and keeps the working copy it names.
  act(() => {
    store.getState().setImportDraftSegmentSpeed("first", 4);
  });
  act(() => {
    store.getState().removeActiveDraftSegment("second");
  });

  expect(recorder.previews.at(-1)?.lines).toEqual([
    { color: "#aa0000", coordinates: [[6, 45]], dashed: false },
  ]);
  expect(framings().length).toBe(1);
});

test("a draft staged in place of the standing one is another working copy and is framed", () => {
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      lineSegment("#aa0000", [
        [6, 45],
        [6.1, 45.1],
      ]),
    ]),
  );
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioPreviewSync(client, glyphs), { wrapper: wrap(store) });
  expect(framings().length).toBe(1);

  act(() => {
    store.getState().stageImportDraft(
      draftWith([
        lineSegment("#0000aa", [
          [8, 47],
          [8.1, 47.1],
        ]),
      ]),
    );
  });

  expect(framings().length).toBe(2);
  expect(dispatch).toHaveBeenLastCalledWith(ctx, "studio.map.fitBounds", {
    bounds: [8, 47, 8.1, 47.1],
  });
});

test("the active SUGGEST draft renders identically to an import draft", () => {
  // The hook reads the active draft session generically, so a suggest draft paints
  // and frames the same way an import draft does: both flows reach the map through
  // one path.
  const store = createUiStore();
  seedSuggestDraft(
    store,
    draftWith([
      lineSegment("#1c7ed6", [
        [6, 45],
        [6.3, 45.4],
      ]),
    ]),
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  expect(recorder.previews.at(-1)?.lines).toEqual([
    {
      color: "#1c7ed6",
      coordinates: [
        [6, 45],
        [6.3, 45.4],
      ],
      dashed: false,
    },
  ]);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.map.fitBounds", {
    bounds: [6, 45, 6.3, 45.4],
  });
});

test("the segment under a live geometry edit is excluded from the draft paint", () => {
  // The edited segment is drawn by the engine handles, so the overlay must skip it
  // to avoid double-rendering it under the handles. The other segment paints.
  const store = createUiStore();
  seedDraft(
    store,
    draftWith([
      { ...lineSegment("#aa0000", [[6, 45]]), id: "edited" },
      { ...lineSegment("#00aa00", [[7, 46]]), id: "kept" },
    ]),
  );
  const recorder = newRecorder();

  const { rerender } = renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), {
    wrapper: wrap(store),
  });

  // Arm a segment edit on the first segment: the store carries its id, and the
  // hook re-paints with that segment suppressed.
  act(() => {
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "edited" });
  });
  rerender();

  // Only the kept segment paints; the edited one is left to the engine handles.
  expect(recorder.previews.at(-1)?.lines).toEqual([
    { color: "#00aa00", coordinates: [[7, 46]], dashed: false },
  ]);
});

test("clearing the draft clears the overlay through the client", () => {
  const store = createUiStore();
  seedDraft(store, draftWith([lineSegment("#aa0000", [[6, 45]])]));
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  act(() => {
    store.getState().closeImport();
  });

  // Closing the shell drops the session (and its draft), so the overlay clears
  // with a null payload.
  expect(recorder.previews.at(-1)).toBeNull();
});

// --- Suggestion branch (priority 2) -------------------------------------------

test("a selected candidate with no draft paints its line and the start pin", () => {
  const store = createUiStore();
  seedSuggestSelection(
    store,
    [6, 45],
    [
      candidate(1, [
        [6, 45],
        [6.1, 45.1],
      ]),
    ],
    1,
  );
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  const last = recorder.previews.at(-1);
  // The previewed line takes the candidate's own color (the fixture's "#fa5252"),
  // matching the hue its results-row swatch shows; the start pin stays the neutral
  // suggestion color shared across candidates.
  expect(last?.lines).toEqual([
    {
      color: "#fa5252",
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      dashed: false,
    },
  ]);
  expect(last?.waypoints).toEqual([
    { color: SUGGESTION_PIN_COLOR, icon: SUGGESTION_START_GLYPH, lngLat: [6, 45] },
  ]);
  // A suggested candidate is already in view, so the camera is never framed.
  expect(dispatch).not.toHaveBeenCalled();
});

test("picking the start from null paints a marker, and moving it repaints the moved marker", () => {
  // The two "Set on map" actions: a first pick paints a non-null preview with the start pin;
  // a second pick repaints with the moved pin.
  const store = createUiStore();
  store.getState().openSuggest();
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // First pick: a start where none existed paints the start pin.
  act(() => {
    store.getState().setSuggestStart([6, 45]);
  });
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: SUGGESTION_PIN_COLOR, icon: SUGGESTION_START_GLYPH, lngLat: [6, 45] },
  ]);

  // Second pick / move: the start moves and the overlay repaints at the new coord.
  act(() => {
    store.getState().setSuggestStart([6.5, 45.5]);
  });
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: SUGGESTION_PIN_COLOR, icon: SUGGESTION_START_GLYPH, lngLat: [6.5, 45.5] },
  ]);
});

test("closing the suggest session clears the overlay through the client", () => {
  const store = createUiStore();
  store.getState().openSuggest();
  store.getState().setSuggestStart([6, 45]);
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  act(() => {
    // The create hand-off closes the suggest session; the overlay must clear
    // reactively so the directions SDK gets a clean map.
    store.getState().closeSuggest();
  });

  expect(recorder.previews.at(-1)).toBeNull();
});

// --- Empty branch (priority 3) ------------------------------------------------

test("no draft and no suggest session paints nothing but clears the overlay", () => {
  const store = createUiStore();
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // With neither a draft nor a session the overlay is cleared and the camera is
  // never framed.
  expect(recorder.previews).toEqual([null]);
  expect(dispatch).not.toHaveBeenCalled();
});

test("no client paints nothing and dispatches no framing", () => {
  const store = createUiStore();
  seedDraft(store, draftWith([lineSegment("#aa0000", [[6, 45]])]));
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(null, glyphs), { wrapper: wrap(store) });

  expect(recorder.previews).toEqual([]);
  expect(dispatch).not.toHaveBeenCalled();
});

test("unmounting clears the overlay so no source or layers dangle", () => {
  const store = createUiStore();
  seedDraft(store, draftWith([lineSegment("#aa0000", [[6, 45]])]));
  const recorder = newRecorder();

  const { unmount } = renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), {
    wrapper: wrap(store),
  });

  unmount();

  // The effect cleanup clears the overlay on teardown.
  expect(recorder.previews.at(-1)).toBeNull();
});

// --- One writer for the overlay ---------------------------------------------------

test("a draft-input change does NOT wipe the suggestion pins (single-writer regression)", () => {
  // The single-writer property: with the suggest session painting the start/end pins, a
  // re-render driven ONLY by a draft-hook-style input (the segment-edit-session id, the one
  // a second writer would null-clear on) must NOT clear the pins. One writer recomputes the
  // final overlay, so the pins survive.
  const store = createUiStore();
  seedSuggestSelection(
    store,
    [6, 45],
    [
      candidate(7, [
        [6, 45],
        [6.4, 45.5],
      ]),
    ],
    7,
  );
  const recorder = newRecorder();

  const { rerender } = renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), {
    wrapper: wrap(store),
  });

  // The pins are painted before the disruption.
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: SUGGESTION_PIN_COLOR, icon: SUGGESTION_START_GLYPH, lngLat: [6, 45] },
  ]);

  // Drive a change to a draft-only input WITHOUT touching the suggest session: arm
  // (then disarm) a segment edit. A draft writer of its own would clear the preview here
  // with no suggestion writer to paint it again, wiping the pins. The one writer
  // recomputes, and the pins hold.
  act(() => {
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "phantom" });
  });
  rerender();
  act(() => {
    store.getState().cancelSegmentEdit();
  });
  rerender();

  // No draft exists, so the segment-edit churn never enters the draft branch; the
  // suggestion pins are still on the overlay (the final paint is non-null with the
  // start pin), never a stray null clear.
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: SUGGESTION_PIN_COLOR, icon: SUGGESTION_START_GLYPH, lngLat: [6, 45] },
  ]);
  expect(recorder.previews.at(-1)).not.toBeNull();
});

test("a draft present wins over a suggest session and the suggestion pins are not double-painted", () => {
  // A suggest session that also holds a draft (a started-from route): priority 1
  // makes the draft win, so the overlay is the draft render, and the suggestion's start
  // pin is NOT painted alongside it.
  const store = createUiStore();
  seedSuggestDraft(
    store,
    draftWith([
      lineSegment("#1c7ed6", [
        [6, 45],
        [6.3, 45.4],
      ]),
    ]),
  );
  // Also place a suggest start: it competes with the draft for the overlay, and the draft
  // branch wins, so the pin never paints.
  act(() => {
    store.getState().setSuggestStart([9, 48]);
  });
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  const last = recorder.previews.at(-1);
  // The draft line is painted; no suggestion start pin rides alongside it.
  expect(last?.lines).toEqual([
    {
      color: "#1c7ed6",
      coordinates: [
        [6, 45],
        [6.3, 45.4],
      ],
      dashed: false,
    },
  ]);
  // The only pins are the draft's OWN start and finish, derived from its segment
  // chain. The suggestion's start at [9, 48] is nowhere in the paint, which is the
  // thing this test is about; a bare "no pins at all" would not say it.
  expect(last?.waypoints).toEqual([
    { color: "#1c7ed6", icon: "flag-start", lngLat: [6, 45] },
    { color: "#1c7ed6", icon: "flag-end", lngLat: [6.3, 45.4] },
  ]);
});

/**
 * bandPolygon is one reachability contour: a closed square ring, the shape the
 * isochrones upstream returns and the preview paints as an outline.
 */
const bandPolygon = (offset: number) => ({
  coordinates: [
    [
      [6 + offset, 45],
      [6 + offset, 45.1],
      [6.1 + offset, 45.1],
      [6 + offset, 45],
    ],
  ],
  type: "Polygon" as const,
});

test("a reachability preview paints its origin with the activity it was computed for", () => {
  const store = createUiStore();
  act(() => {
    store.getState().setZonePreview({
      activity: "road-cycling",
      bands: [{ geometry: bandPolygon(0), value: 1800 }],
      level: "warning",
      origin: [6, 45],
      queryKey: "key",
    });
  });
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // The same budget on foot and on a road bike cover unlike ground, and the marker is
  // the one place a reader sees which of the two is on screen. The disc keeps the
  // severity colour so the origin still reads as part of its own band set.
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: "#f59f00", icon: "activity-road-cycling", lngLat: [6, 45] },
  ]);
});

test("a reachability preview for an activity with no silhouette keeps the generic pin", () => {
  const store = createUiStore();
  act(() => {
    store.getState().setZonePreview({
      activity: "paragliding",
      bands: [{ geometry: bandPolygon(0), value: 1800 }],
      level: "info",
      origin: [6, 45],
      queryKey: "key",
    });
  });
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  // An activity the host's set has no artwork for still needs its origin drawn: the
  // fallback is the generic pin, never a name the sprite table cannot answer (which
  // would register no image and leave the point invisible).
  expect(recorder.previews.at(-1)?.waypoints).toEqual([
    { color: "#1c7ed6", icon: DEFAULT_WAYPOINT_ICON, lngLat: [6, 45] },
  ]);
});

test("a reachability preview with no origin yet paints its bands alone", () => {
  const store = createUiStore();
  act(() => {
    store.getState().setZonePreview({
      activity: "hiking-and-trail",
      bands: [{ geometry: bandPolygon(0), value: 1800 }],
      level: "danger",
      origin: null,
      queryKey: "key",
    });
  });
  const recorder = newRecorder();

  renderHook(() => useStudioPreviewSync(fakeClient(recorder), glyphs), { wrapper: wrap(store) });

  const last = recorder.previews.at(-1);
  expect(last?.waypoints).toEqual([]);
  expect(last?.lines).toHaveLength(1);
});

// --- The open itinerary of a studio whose writes reach no tile server ----------

/** One write the hook makes on the map, in the order it makes it. */
type PaintCall =
  | { exclusions: { segmentIds: string[]; waypointIds: string[] } }
  | { preview: ItineraryPreviewRender | null };

/** orderedClient records the exclusions and the previews applied to it as one ordered list. */
const orderedClient = (calls: PaintCall[]): MapClient =>
  createMapClientSpy(vi.fn, {
    setItineraryExclusions: (exclusions) => {
      calls.push({ exclusions });
    },
    setItineraryPreview: (preview) => {
      calls.push({ preview });
    },
  });

/**
 * wrapUntiled renders the hook under a tool context whose persistence seam says its writes
 * reach no tile server, which is the one fact the hook reads off it.
 */
const wrapUntiled = (store: UiStoreApi) => {
  const context = { api: { persistence: { tiled: false } }, capabilities: new Set<string>() };

  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: stubBus, context, store: store }}>{children}</StudioProvider>
  );
};

test("an untiled studio paints its open itinerary from the store, its tile copy suppressed first", () => {
  const store = createUiStore();
  const itinerary = makeItineraryFixture();
  store.getState().setActiveItinerary(itinerary);
  const calls: PaintCall[] = [];

  renderHook(() => useStudioPreviewSync(orderedClient(calls), glyphs), {
    wrapper: wrapUntiled(store),
  });

  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual({
    exclusions: { segmentIds: ["seg-a", "seg-b", "seg-c"], waypointIds: ["wp-a"] },
  });
  // One solid line per segment, since a persisted segment has one geometry.
  const painted = calls[1];
  expect(painted && "preview" in painted ? painted.preview?.lines : undefined).toHaveLength(3);
  // The camera stays where the reader left it: only a draft is framed.
  expect(dispatch).not.toHaveBeenCalled();
});

test("an untiled studio releases the tile copy and clears the overlay when it unmounts", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  const calls: PaintCall[] = [];

  const { unmount } = renderHook(() => useStudioPreviewSync(orderedClient(calls), glyphs), {
    wrapper: wrapUntiled(store),
  });
  calls.length = 0;
  unmount();

  expect(calls).toEqual([{ exclusions: { segmentIds: [], waypointIds: [] } }, { preview: null }]);
});

test("a draft takes the overlay from an untiled itinerary, and the tile copy is released", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  const calls: PaintCall[] = [];
  const client = orderedClient(calls);

  renderHook(() => useStudioPreviewSync(client, glyphs), { wrapper: wrapUntiled(store) });
  calls.length = 0;

  act(() => {
    seedDraft(
      store,
      draftWith([
        lineSegment("#aa0000", [
          [6, 45],
          [6.1, 45.1],
        ]),
      ]),
    );
  });

  // The itinerary's paint is torn down whole, then the draft is painted with no exclusions of
  // its own: a draft has no tile copy to suppress.
  expect(calls.slice(0, 2)).toEqual([
    { exclusions: { segmentIds: [], waypointIds: [] } },
    { preview: null },
  ]);
  expect(calls.filter((call) => "exclusions" in call)).toHaveLength(1);
  const last = calls.at(-1);
  expect(last && "preview" in last ? last.preview?.lines : undefined).toHaveLength(1);
});

test("a tiled studio leaves its open itinerary to the tiles", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  const calls: PaintCall[] = [];

  renderHook(() => useStudioPreviewSync(orderedClient(calls), glyphs), { wrapper: wrap(store) });

  expect(calls).toEqual([{ preview: null }]);
});

import { createStore, type StateCreator } from "zustand/vanilla";

import type { CameraPlan, RouteGeometry } from "@mountaya/elements/camera";

import {
  type CollabSliceActions,
  type CollabSliceState,
  collabInitialState,
  createCollabSlice,
} from "../../collab/stores/collab.js";
import {
  type CollectionsSliceActions,
  type CollectionsSliceState,
  collectionsInitialState,
  createCollectionsSlice,
} from "../../collections/stores/collections.js";
import {
  createEditorReservationSlice,
  type EditorReservationSliceActions,
  type EditorReservationSliceState,
  editorReservationInitialState,
} from "../../edit/stores/editorReservation.js";
import {
  createFormsUnsavedSlice,
  type FormsUnsavedSliceActions,
  type FormsUnsavedSliceState,
  formsUnsavedInitialState,
} from "../../edit/stores/formsUnsaved.js";
import {
  createEmbedSlice,
  type EmbedSliceActions,
  type EmbedSliceState,
  embedInitialState,
} from "../../embed/stores/embed.js";
import {
  createEmbedContentSlice,
  type EmbedContentSliceActions,
  type EmbedContentSliceState,
  embedContentInitialState,
} from "../../embed/stores/embedContent.js";
import { showingDraft, showingDraftSession } from "../../itinerary/rules/draftSurface.js";
import type { ImportSession, ItineraryDraft } from "../../itinerary/rules/import.js";
import {
  type SuggestionCandidate,
  type SuggestionSession,
  selectedCandidate,
} from "../../itinerary/rules/suggest.js";
import {
  createImportSessionSlice,
  type ImportSessionSliceActions,
  type ImportSessionSliceState,
  importSessionInitialState,
} from "../../itinerary/stores/importSession.js";
import {
  createItinerarySlice,
  type ItinerarySliceActions,
  type ItinerarySliceState,
  itineraryInitialState,
} from "../../itinerary/stores/itinerary.js";
import {
  createItineraryDuplicateSlice,
  type ItineraryDuplicateSliceActions,
  type ItineraryDuplicateSliceState,
  itineraryDuplicateInitialState,
} from "../../itinerary/stores/itineraryDuplicate.js";
import {
  createSuggestSessionSlice,
  type SuggestSessionSliceActions,
  type SuggestSessionSliceState,
  suggestSessionInitialState,
} from "../../itinerary/stores/suggestSession.js";
import {
  createLayersSlice,
  type LayersSliceActions,
  type LayersSliceState,
  layersInitialState,
} from "../../layers/stores/layers.js";
import { resolveWrite, type StoreWrite } from "../../rules/storeWrite.js";
import {
  createSearchSlice,
  type SearchSliceActions,
  type SearchSliceState,
  searchInitialState,
} from "../../search/stores/search.js";
import {
  createDirectionsSlice,
  type DirectionsSliceActions,
  type DirectionsSliceState,
  directionsInitialState,
} from "../../segments/stores/directions.js";
import {
  createRoadAccessDialogSlice,
  type RoadAccessDialogSliceActions,
  type RoadAccessDialogSliceState,
  roadAccessDialogInitialState,
} from "../../segments/stores/roadAccessDialog.js";
import {
  createSegmentEditSlice,
  type SegmentEditSliceActions,
  type SegmentEditSliceState,
  type SegmentViaPrompt,
  segmentEditInitialState,
} from "../../segments/stores/segmentEdit.js";
import {
  createSegmentGroupEditSlice,
  type SegmentGroupEditSliceActions,
  type SegmentGroupEditSliceState,
  segmentGroupEditInitialState,
} from "../../segments/stores/segmentGroupEdit.js";
import {
  createSegmentSplitSlice,
  type SegmentSplitSliceActions,
  type SegmentSplitSliceState,
  segmentSplitInitialState,
} from "../../segments/stores/segmentSplit.js";
import {
  createShareSlice,
  type ShareSliceActions,
  type ShareSliceState,
  shareInitialState,
} from "../../share/stores/share.js";
import {
  createVideoExportSlice,
  type VideoExport,
  type VideoExportSliceActions,
  type VideoExportSliceState,
  type VideoExportStatus,
  videoExportInitialState,
} from "../../video/stores/videoExport.js";
import {
  createWaypointDetailsSlice,
  type WaypointDetailsSliceActions,
  type WaypointDetailsSliceState,
  waypointDetailsInitialState,
} from "../../waypoints/stores/waypointDetails.js";
import {
  createWaypointEditSlice,
  type WaypointEditSliceActions,
  type WaypointEditSliceState,
  waypointEditInitialState,
} from "../../waypoints/stores/waypointEdit.js";
import { isZoneGeometryDirty } from "../../zones/rules/zoneForm.js";
import {
  createZoneEditSlice,
  type ZoneEditSliceActions,
  type ZoneEditSliceState,
  zoneEditInitialState,
} from "../../zones/stores/zoneEdit.js";
import { agentHandoffTarget, selectActiveEditEngine } from "../rules/agentSelectors.js";
import { type ActiveDraftSliceActions, createActiveDraftSlice } from "./activeDraftSession.js";
import {
  type ChromeSliceActions,
  type ChromeSliceState,
  chromeInitialState,
  createChromeSlice,
  type ProfileSheetSnap,
} from "./chrome.js";

/**
 * UiState is the studio's client state: every slice the UI store composes, each declared and
 * documented in its own topic's `stores/` module (the chrome, the itinerary and its sessions,
 * the edit sessions, the layers, the collaborators, the video export and the rest named below).
 * Server state never lives here: it stays in the query cache.
 *
 * The segment, waypoint and zone edit slots are mutually exclusive by the tool layer's policy
 * (an `editBegin` refuses while another is armed); the store itself stays synchronous and
 * trustful, so {@link selectActiveEditEngine} is the one "an edit engine is running" predicate.
 */
export interface UiState
  extends
    ChromeSliceState,
    CollabSliceState,
    CollectionsSliceState,
    DirectionsSliceState,
    EditorReservationSliceState,
    FormsUnsavedSliceState,
    EmbedContentSliceState,
    EmbedSliceState,
    ImportSessionSliceState,
    ItineraryDuplicateSliceState,
    ItinerarySliceState,
    LayersSliceState,
    RoadAccessDialogSliceState,
    SearchSliceState,
    SegmentEditSliceState,
    SegmentGroupEditSliceState,
    SegmentSplitSliceState,
    ShareSliceState,
    SuggestSessionSliceState,
    VideoExportSliceState,
    WaypointDetailsSliceState,
    WaypointEditSliceState,
    ZoneEditSliceState {}

// The reads an agent run makes of this state are declared in `../rules/agentSelectors.ts`,
// which loads no slice. A module that reads one imports it from there.

/**
 * UiActions are reached by app components only through the tool bus, never by
 * importing this store directly (the one-mutation-surface invariant).
 */
export interface UiActions
  extends
    ActiveDraftSliceActions,
    ChromeSliceActions,
    CollabSliceActions,
    CollectionsSliceActions,
    DirectionsSliceActions,
    EditorReservationSliceActions,
    FormsUnsavedSliceActions,
    EmbedContentSliceActions,
    EmbedSliceActions,
    ImportSessionSliceActions,
    ItineraryDuplicateSliceActions,
    ItinerarySliceActions,
    LayersSliceActions,
    RoadAccessDialogSliceActions,
    SearchSliceActions,
    SegmentEditSliceActions,
    SegmentGroupEditSliceActions,
    SegmentSplitSliceActions,
    ShareSliceActions,
    SuggestSessionSliceActions,
    VideoExportSliceActions,
    WaypointDetailsSliceActions,
    WaypointEditSliceActions,
    ZoneEditSliceActions {}

/**
 * UiStore is the value the UI store holds: every slice's state ({@link UiState}) with the
 * actions that write it ({@link UiActions}).
 */
export type UiStore = UiActions & UiState;

const initialState: UiState = {
  ...chromeInitialState,
  ...collabInitialState,
  ...collectionsInitialState,
  ...directionsInitialState,
  ...editorReservationInitialState,
  ...formsUnsavedInitialState,
  ...embedContentInitialState,
  ...embedInitialState,
  ...importSessionInitialState,
  ...itineraryDuplicateInitialState,
  ...itineraryInitialState,
  ...layersInitialState,
  ...roadAccessDialogInitialState,
  ...searchInitialState,
  ...segmentEditInitialState,
  ...segmentGroupEditInitialState,
  ...segmentSplitInitialState,
  ...shareInitialState,
  ...suggestSessionInitialState,
  ...videoExportInitialState,
  ...waypointDetailsInitialState,
  ...waypointEditInitialState,
  ...zoneEditInitialState,
};

/**
 * embedUiBaseline is the initial-state override a read-only studio (an embed or a share link)
 * builds its store with: no enrichment overlays and no POI groups.
 *
 * The default state seeds the POIs source so the editing studio paints its default-on groups on
 * the first frame. That seed is wrong for a read-only studio: the POI control mounts only in the
 * editing studio, the layers panel withholds the POIs switch, and both POI tools declare the
 * `authenticated` capability a read-only viewer does not hold, so a visitor would get a tile
 * source with no way to see or steer it. Seeding both fields empty keeps the store's
 * `"pois" ∈ activeEnrichments ⇔ activePoiGroups.length > 0` invariant intact while the source is
 * never requested.
 */
export const embedUiBaseline: Partial<UiState> = {
  activeEnrichments: [],
  activePoiGroups: [],
};

/**
 * createUiStore builds the vanilla studio UI store. Slices are composed into a
 * single store (selector granularity, not store count, governs re-renders).
 *
 * `overrides` patches the initial state at construction: the seam the embed
 * family uses to start from {@link embedUiBaseline} rather than the in-app
 * defaults. It is applied before the slices so an override can never shadow an
 * action, and it is a CONSTRUCTION input, not a mutation: every write after this
 * point still crosses the tool bus.
 *
 * A write that changes no member tells no subscriber: a merge whose every member is the value
 * the state already holds (`Object.is`) leaves the state as it stands. A pointer that sweeps
 * the same feature, a close of a panel already closed and an idle clear of the agent's locks
 * therefore run no selector. A write that replaces the whole state is handed on as it came.
 *
 * @param overrides - Members of the initial state to start from instead of the defaults.
 * @returns The store, read through `getState` and `subscribe`; a tool context carries it as `ui`.
 *
 * @example
 * ```ts
 * const store = createUiStore(embedUiBaseline);
 * const unsubscribe = store.subscribe((state) => console.log(state.openPanel));
 * ```
 */
export const createUiStore = (overrides?: Partial<UiState>) =>
  createStore<UiStore>(
    withUnchangedWritesDropped((set, get, store) => ({
      ...initialState,
      ...overrides,
      ...createActiveDraftSlice(set, get, store),
      ...createChromeSlice(set, get, store),
      ...createCollabSlice(set, get, store),
      ...createCollectionsSlice(set, get, store),
      ...createDirectionsSlice(set, get, store),
      ...createEditorReservationSlice(set, get, store),
      ...createFormsUnsavedSlice(set, get, store),
      ...createEmbedContentSlice(set, get, store),
      ...createEmbedSlice(set, get, store),
      ...createImportSessionSlice(set, get, store),
      ...createItineraryDuplicateSlice(set, get, store),
      ...createItinerarySlice(set, get, store),
      ...createLayersSlice(set, get, store),
      ...createRoadAccessDialogSlice(set, get, store),
      ...createSearchSlice(set, get, store),
      ...createSegmentEditSlice(set, get, store),
      ...createSegmentGroupEditSlice(set, get, store),
      ...createSegmentSplitSlice(set, get, store),
      ...createShareSlice(set, get, store),
      ...createSuggestSessionSlice(set, get, store),
      ...createVideoExportSlice(set, get, store),
      ...createWaypointDetailsSlice(set, get, store),
      ...createWaypointEditSlice(set, get, store),
      ...createZoneEditSlice(set, get, store),
    })),
  );

/**
 * withUnchangedWritesDropped wraps a store's creator so that a merge that changes no member
 * answers the state that stands, which zustand reads as no write and tells no listener of.
 *
 * The slices' own guards answer `{}` or a patch of the values they hold; without the wrapper
 * each of those builds a new state and tells every subscriber. Both doors are wrapped: the `set`
 * each slice is handed, and the store's `setState`.
 */
const withUnchangedWritesDropped =
  <State extends object>(creator: StateCreator<State>): StateCreator<State> =>
  (set, get, store) => {
    const dropping = (...write: StoreWrite<State>): void => {
      if (write[1] === true) {
        set(write[0], true);

        return;
      }

      const [handed] = write;
      set((state) => {
        const patch = resolveWrite(handed, state);

        return changesNothing(patch, state) ? state : patch;
      });
    };

    store.setState = dropping;

    return creator(dropping, get, store);
  };

/**
 * changesNothing tells whether every member a patch states is the value the state holds.
 */
const changesNothing = <State extends object>(patch: Partial<State>, state: State): boolean => {
  for (const key in patch) {
    if (Object.hasOwn(patch, key) && !Object.is(patch[key], state[key])) {
      return false;
    }
  }

  return true;
};

/**
 * UiStoreApi is the store {@link createUiStore} builds: `getState`, `setState` and `subscribe`
 * over a {@link UiStore}. A tool context carries it as `ui`.
 */
export type UiStoreApi = ReturnType<typeof createUiStore>;

/**
 * selectProfilePaceKmh is the reader's OWN travel rate for this itinerary, in km/h
 * on level ground, or null when they are reading the author's figures.
 *
 * It takes the itinerary it is asked about, and that is the whole reset mechanism:
 * an override entered against one itinerary is invisible to the next, so opening a
 * second route shows the author's pace without anything having to clear the slot.
 * Narrow by design: a number, so the profile re-reads only when the rate settles,
 * never on a hover inside the chart.
 */
export const selectProfilePaceKmh =
  (itineraryId: string | null | undefined) =>
  (state: UiState): number | null => {
    const override = state.profilePace;
    if (!override || !itineraryId || override.itineraryId !== itineraryId) {
      return null;
    }

    return override.speedKmh;
  };

/**
 * selectProfileSheetSnap is how far the compact elevation sheet is opened. Narrow
 * by design so the sheet and the camera-fit padding re-read only on a snap change,
 * never on a draft push or a hover inside the profile.
 */
export const selectProfileSheetSnap = (state: UiState): ProfileSheetSnap => state.profileSheetSnap;

/**
 * selectSegmentViaPrompt is the open ask-the-user prompt for a clicked handle of
 * the segment being edited, or null when none is open. Narrow by design so the
 * popup re-renders on the prompt opening, moving, or clearing, never on a draft
 * push inside the same edit. The slot holds a fresh object per open, so a consumer
 * subscribes through useShallow to settle on an unchanged index + anchor.
 */
export const selectSegmentViaPrompt = (state: UiState): SegmentViaPrompt | null =>
  state.segmentViaPrompt;

/**
 * selectActiveDraftSession is the session whose staged draft answers for the editor, or null
 * when none does: the import's while the import surface shows, the suggestion's while the
 * suggest surface shows.
 *
 * A draft answers only while its surface shows, by {@link showingDraftSession}'s rule, which this
 * selector names for a reader of the store. It is what the draft mutation sink and the
 * persisted-only guard read, so an edit reaches the draft the reader is looking at and never the
 * itinerary behind its surface.
 */
export const selectActiveDraftSession = (
  state: UiState,
): ImportSession | SuggestionSession | null => showingDraftSession(state);

/**
 * selectActiveDraft is the staged draft that answers for the editor, by
 * {@link selectActiveDraftSession}'s rule, or null when none does. It is the one predicate that
 * says whether an edit is a draft's or a persisted itinerary's.
 */
export const selectActiveDraft = (state: UiState): ItineraryDraft | null => showingDraft(state);

/**
 * selectBaseMapLocked derives whether the base map is locked from the active
 * authoring engine: any session (segment, waypoint, OR zone) locks the base-map
 * controls (terrain switch, and map pan via the edit-lock the map adapter
 * applies) until the session commits or cancels. Narrow selector so the
 * layers panel re-renders only when the locked-ness flips, not on every draft
 * push or session progression. Equivalent to
 * `selectActiveEditEngine(state) !== null`; kept as a named export because the
 * call site reads as a boolean predicate.
 */
export const selectBaseMapLocked = (state: UiState): boolean =>
  selectActiveEditEngine(state) !== null;

/**
 * selectZoneEditDirty reports whether the active zone edit has unsaved geometry
 * changes: the predicate the panel's Save button reads to enable/disable itself.
 * It is false when no zone session is armed. For a session WITH a saved baseline
 * (an edit of a saved zone, or a create after its first save advanced the
 * baseline) it is true when the live draft diverges from that baseline by a
 * structural geometry compare, so dragging a vertex and dragging it back lands
 * back at not-dirty. For a fresh create with NO baseline yet (null saved
 * geometry) the dirty signal is simply "a shape has been drawn": the first draw
 * is the change a Save persists. Narrow by design so the Save button re-renders
 * only on the dirty flip, not on every intermediate draft push.
 */
export const selectZoneEditDirty = (state: UiState): boolean =>
  isZoneGeometryDirty(state.zoneEditSession);

/**
 * selectZoneCreateSetup reports whether the zone surface is showing the create
 * setup: the step where the user is choosing an organization, a method, and
 * (for a reachability zone) an origin, an activity and a budget. It is true only
 * when the zone surface is open with no zone bound and no draw session armed, so
 * it flips false the moment a create arms its draw engine or a zone binds.
 *
 * It is a NAMED selector rather than an inline predicate because two surfaces
 * must agree on it: the panel branches on it, and the co-pilot derives itself
 * closed from it so the map is unobstructed while a zone is being placed. An
 * inline copy in either place would let the two drift, and the failure would be
 * a co-pilot that stays open over the map the user is trying to click.
 */
export const selectZoneCreateSetup = (state: UiState): boolean =>
  state.openContent === "zone" && state.activeZone === null && state.zoneEditSession === null;

/**
 * selectEditDirtyTick is the monotonic counter the elevation panel subscribes to
 * so the model recomputes on every edit-cycle mutation, including the
 * rapid-undo/redo and throttled live-segment writes that may not flip the
 * segments array identity. Narrow by design: consumers add it to a useMemo's
 * deps and the bump alone forces the fresh compute.
 */
export const selectEditDirtyTick = (state: UiState): number => state.editDirtyTick;

/**
 * selectVideoExport is the open video export wizard state, or null when the
 * wizard is closed. The mount-guard selector a wizard surface reads to decide
 * whether to render at all, narrow so the guard re-renders only on the
 * open/close flip.
 */
export const selectVideoExport = (state: UiState): VideoExport | null => state.videoExport;

/**
 * selectVideoExportPlan is the Camera Plan on the open wizard, or null when the
 * wizard is closed. Narrow by design so the preview surface and the controls
 * re-render when the plan changes (a preset swap, a camera edit) without
 * subscribing to the wizard's progress or step.
 */
export const selectVideoExportPlan = (state: UiState): CameraPlan | null =>
  state.videoExport?.plan ?? null;

/**
 * selectVideoExportRoute is the flattened itinerary the open wizard's Camera Plan
 * resolves against, or null when the wizard is closed or its itinerary detail
 * has not loaded yet. Narrow by design so the preview's framing re-runs when the
 * itinerary lands without subscribing to the plan, step, or progress.
 */
export const selectVideoExportRoute = (state: UiState): RouteGeometry | null =>
  state.videoExport?.route ?? null;

/**
 * selectVideoExportStatus is the preview/recording progress on the open wizard,
 * or null when the wizard is closed. Narrow so the progress UI re-renders on a
 * progress tick without pulling the whole wizard state.
 */
export const selectVideoExportStatus = (state: UiState): VideoExportStatus | null =>
  state.videoExport?.status ?? null;

/**
 * selectImportSession is the open import shell state, or null when the shell is
 * closed. The mount-guard selector an import surface reads to decide whether to
 * render at all, narrow so the guard re-renders only on the open/close flip,
 * mirroring selectVideoExport.
 */
export const selectImportSession = (state: UiState): ImportSession | null => state.importSession;

/**
 * selectSelectedSuggestionCandidate is the suggest candidate the previewed
 * selection names, or null. It is the source the docked elevation panel reads to
 * show a selected candidate's profile BEFORE the user starts from it. It returns
 * null when a draft is open (a started-from draft is the active draft and wins
 * the view fallback through selectActiveDraft, so the candidate preview steps
 * aside once a draft exists) and null when no suggest session is open or no
 * candidate is selected. Narrow + derived so the panel re-renders only on a
 * selection change while the suggest surface is open, not on every store
 * mutation.
 */
export const selectSelectedSuggestionCandidate = (state: UiState): SuggestionCandidate | null => {
  const session = state.suggestSession;
  if (!session || session.draft) {
    return null;
  }

  return selectedCandidate(session);
};

/**
 * selectAgentHandoffArmed reports whether the entity a run handed over is the one currently
 * armed, which is what lets a human take over a draft the agent left open.
 *
 * Deliberately the CONJUNCTION rather than the handoff slot alone: the slot names what was
 * handed over, the armed engine names what the user is actually looking at, and requiring both
 * means a slot left stale by a path that never cleared it still cannot unlock a control.
 */
export const selectAgentHandoffArmed = (state: UiState): boolean => {
  const handoff = state.agentHandoff;
  if (!handoff) {
    return false;
  }

  const armed = agentHandoffTarget(state);

  return armed !== null && armed.kind === handoff.kind && armed.id === handoff.id;
};

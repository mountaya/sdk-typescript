import type { Polygon } from "geojson";
import { expect, test, vi } from "vite-plus/test";

import type { WaypointEditBegin } from "../../waypoints/stores/waypointEdit.js";
import { isZoneGeometryDirty } from "../../zones/rules/zoneForm.js";
import { agentHandoffTarget, selectActiveEditEngine } from "../rules/agentSelectors.js";
import {
  createUiStore,
  embedUiBaseline,
  selectActiveDraft,
  selectActiveDraftSession,
  selectAgentHandoffArmed,
  selectBaseMapLocked,
  selectProfilePaceKmh,
  selectZoneCreateSetup,
  selectZoneEditDirty,
  type UiState,
} from "./uiStore.js";

/**
 * The store's selectors that answer with a rule declared elsewhere. Each is one body: the store
 * names the read, and the rule is the module that decides.
 */

vi.mock("../../zones/rules/zoneForm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../zones/rules/zoneForm.js")>();

  return { ...actual, isZoneGeometryDirty: vi.fn(actual.isZoneGeometryDirty) };
});

test("selectZoneEditDirty answers with the zone form's rule, given the session the state holds", () => {
  const rule = vi.mocked(isZoneGeometryDirty);
  const store = createUiStore();
  store
    .getState()
    .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });
  const state = store.getState();
  rule.mockClear();

  // An answer the selector's own reading of this session could not give: a session with a
  // saved shape and no draft change is clean.
  rule.mockReturnValueOnce(true);

  expect(selectZoneEditDirty(state)).toBe(true);
  expect(rule).toHaveBeenCalledTimes(1);
  expect(rule).toHaveBeenCalledWith(state.zoneEditSession);
});

test("selectZoneEditDirty is false with no session, by the same rule", () => {
  const rule = vi.mocked(isZoneGeometryDirty);
  const state = createUiStore().getState();
  rule.mockClear();

  expect(selectZoneEditDirty(state)).toBe(false);
  expect(rule).toHaveBeenCalledWith(null);
});

test("selectBaseMapLocked follows the armed engine", () => {
  const store = createUiStore();
  expect(selectBaseMapLocked(store.getState())).toBe(false);

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  expect(selectBaseMapLocked(store.getState())).toBe(true);

  store.getState().commitSegmentEdit();
  expect(selectBaseMapLocked(store.getState())).toBe(false);
});

test("the active draft is a staged draft whose surface shows, and no draft behind a closed one", () => {
  // A draft answers only while its surface shows: a slot written to show no surface leaves the
  // session's draft answering for nothing, so the itinerary shown next is read as itself.
  const store = createUiStore();
  const draft = { activityId: null, segments: [], waypoints: [] };
  store.getState().openImport("gpx");
  store.getState().setImportDraft(draft);

  expect(selectActiveDraftSession(store.getState())).toBeNull();
  expect(selectActiveDraft(store.getState())).toBeNull();

  store.getState().setOpenContent("import");
  expect(selectActiveDraftSession(store.getState())).toBe(store.getState().importSession);
  expect(selectActiveDraft(store.getState())).toBe(draft);

  store.getState().setOpenContent(null);
  expect(selectActiveDraft(store.getState())).toBeNull();
  expect(store.getState().importSession?.draft).toBe(draft);
});

test("with an import kept behind a showing suggestion, the suggestion's draft is the active one", () => {
  const store = createUiStore();
  const imported = { activityId: "activity-import", segments: [], waypoints: [] };
  const suggested = { activityId: "activity-suggest", segments: [], waypoints: [] };
  store.getState().openImport("gpx");
  store.getState().setImportDraft(imported);
  store.getState().openSuggest();
  store.getState().setSuggestDraft(suggested);
  store.getState().setOpenContent("suggest");

  expect(selectActiveDraftSession(store.getState())).toBe(store.getState().suggestSession);
  expect(selectActiveDraft(store.getState())).toBe(suggested);

  store.getState().setOpenContent("import");
  expect(selectActiveDraft(store.getState())).toBe(imported);
});

/**
 * writtenOut is a state as a snapshot of it would be written: its values in the order the store
 * holds them, and none of its actions.
 */
const writtenOut = (state: UiState): string => JSON.stringify(state);

const triangle: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

const pointWaypoint = (waypointId: string): WaypointEditBegin => ({
  initialColor: "#fa5252",
  initialIcon: "flag",
  initialLngLat: null,
  initialName: "",
  intent: "create",
  mode: "point",
  waypointId,
});

test("embedUiBaseline starts a read-only viewer with no enrichment and no POI group, and nothing else differs", () => {
  const editor = createUiStore().getState();
  const viewer = createUiStore(embedUiBaseline).getState();

  // The editor's own start is what the baseline takes back: the POI source and its groups.
  expect(editor.activeEnrichments).toContain("pois");
  expect(editor.activePoiGroups.length).toBeGreaterThan(0);

  expect(viewer.activeEnrichments).toEqual([]);
  expect(viewer.activePoiGroups).toEqual([]);
  expect(writtenOut(viewer)).toBe(
    writtenOut({ ...editor, activeEnrichments: [], activePoiGroups: [] }),
  );
});

test("embedUiBaseline names the fields the POI source is read from, and no other", () => {
  expect(Object.keys(embedUiBaseline).sort()).toEqual(["activeEnrichments", "activePoiGroups"]);
});

test("two stores built from embedUiBaseline share no list a write could reach", () => {
  const first = createUiStore(embedUiBaseline);
  const second = createUiStore(embedUiBaseline);

  first.getState().setEnrichment("webcams", true);

  expect(first.getState().activeEnrichments).toEqual(["webcams"]);
  expect(second.getState().activeEnrichments).toEqual([]);
  expect(embedUiBaseline.activeEnrichments).toEqual([]);
});

test("an override is applied under the slices, so one that names an action shadows nothing", () => {
  const shadow = vi.fn();
  // A host written with no type checker can hand anything over. The parameter's type refuses an
  // action, so the override is typed wider than what the store asks for.
  const overrides: Partial<UiState> & { readonly setOpenPanel: () => void } = {
    openPanel: "layers",
    setOpenPanel: shadow,
  };
  const store = createUiStore(overrides);

  expect(store.getState().openPanel).toBe("layers");

  store.getState().setOpenPanel("preferences");

  expect(shadow).not.toHaveBeenCalled();
  expect(store.getState().openPanel).toBe("preferences");
});

test("a write that changes no member tells no subscriber, and the field stands", () => {
  // The contract leaves an equal write to the store (`studio.stores.observable`). This store
  // drops one: a subscriber is told of a write that moves a member, and of no other.
  const store = createUiStore();
  store.getState().setOpenPanel("layers");
  store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  const told = vi.fn();
  store.subscribe(told);

  store.getState().setOpenPanel("layers");
  store.getState().agentClearEditLocks();
  store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  store.setState({});

  expect(told).not.toHaveBeenCalled();
  expect(store.getState().openPanel).toBe("layers");
});

test("a write that changes a member tells each subscriber once", () => {
  const store = createUiStore();
  store.getState().setOpenPanel("layers");
  const told: [string | null, string | null][] = [];
  store.subscribe((state, previous) => {
    told.push([state.openPanel, previous.openPanel]);
  });

  store.getState().setOpenPanel(null);
  store.getState().setOpenPanel(null);

  expect(told).toEqual([[null, "layers"]]);
});

test("a write that replaces the state tells each subscriber, whatever it holds", () => {
  const store = createUiStore();
  const told = vi.fn();
  store.subscribe(told);

  store.setState(store.getState(), true);
  store.setState({ ...store.getState() }, true);

  expect(told).toHaveBeenCalledTimes(1);
});

test("a repeat that a setter absorbs keeps the slot's reference, which is what a selector compares", () => {
  const store = createUiStore();
  store.getState().agentLockEntity("segment", "seg-a");
  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
  const { agentEditLocks, agentHandoff } = store.getState();

  store.getState().agentLockEntity("segment", "seg-a");
  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

  expect(store.getState().agentEditLocks).toBe(agentEditLocks);
  expect(store.getState().agentHandoff).toBe(agentHandoff);
});

test("selectActiveEditEngine reads a segment session before a waypoint's, and a waypoint's before a zone's", () => {
  // The store keeps one slot per family and the bus arms one at a time. A state that holds
  // several, as a host writing its own store can leave, is read in this order.
  const segments = createUiStore();
  segments.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const waypoints = createUiStore();
  waypoints.getState().beginWaypointEdit(pointWaypoint("wp-a"));
  const store = createUiStore();
  store
    .getState()
    .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });

  expect(selectActiveEditEngine(store.getState())).toEqual({ kind: "zone", zoneId: "zone-a" });

  store.setState({ waypointEditSession: waypoints.getState().waypointEditSession });

  expect(selectActiveEditEngine(store.getState())).toEqual({ kind: "point", waypointId: "wp-a" });

  store.setState({ segmentEditSession: segments.getState().segmentEditSession });

  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "directions",
    segmentId: "seg-a",
  });
});

test("selectActiveEditEngine names the engine by the session's mode: a line, a route, a point, a POI pick", () => {
  const store = createUiStore();

  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "linestring",
    segmentId: "seg-a",
  });
  store.getState().commitSegmentEdit();

  store.getState().beginWaypointEdit({ ...pointWaypoint("wp-a"), mode: "poi-pick" });
  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "poi-pick",
    waypointId: "wp-a",
  });
  store.getState().commitWaypointEdit();

  expect(selectActiveEditEngine(store.getState())).toBeNull();
});

test("selectProfilePaceKmh answers the reader's pace for the itinerary it was set on, and null for any other", () => {
  const store = createUiStore();

  expect(selectProfilePaceKmh("itin-1")(store.getState())).toBeNull();

  store.getState().setProfilePace({ itineraryId: "itin-1", speedKmh: 4.5 });

  expect(selectProfilePaceKmh("itin-1")(store.getState())).toBe(4.5);
  expect(selectProfilePaceKmh("itin-2")(store.getState())).toBeNull();
  expect(selectProfilePaceKmh(null)(store.getState())).toBeNull();
  expect(selectProfilePaceKmh(undefined)(store.getState())).toBeNull();
  expect(selectProfilePaceKmh("")(store.getState())).toBeNull();
});

test("selectZoneEditDirty reads a create as unsaved once a shape is drawn, and a saved zone once its draft differs", () => {
  const created = createUiStore();
  created
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "polygon", zoneId: "draft-1" });

  expect(selectZoneEditDirty(created.getState())).toBe(false);

  created.getState().setZoneEditDraft(triangle);

  expect(selectZoneEditDirty(created.getState())).toBe(true);

  const saved = createUiStore();
  saved.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: triangle,
    zoneId: "zone-a",
  });

  expect(selectZoneEditDirty(saved.getState())).toBe(false);

  saved.getState().setZoneEditDraft({
    ...triangle,
    coordinates: [
      [
        [6, 45],
        [6.2, 45],
        [6.1, 45.1],
        [6, 45],
      ],
    ],
  });

  expect(selectZoneEditDirty(saved.getState())).toBe(true);

  // A vertex dragged out and back is the saved shape again, by structure.
  saved
    .getState()
    .setZoneEditDraft({ ...triangle, coordinates: [[...(triangle.coordinates[0] ?? [])]] });

  expect(selectZoneEditDirty(saved.getState())).toBe(false);
});

test("selectZoneCreateSetup holds while the zone surface shows with no zone bound and no session armed", () => {
  const store = createUiStore();

  expect(selectZoneCreateSetup(store.getState())).toBe(false);

  store.getState().setOpenContent("zone");

  expect(selectZoneCreateSetup(store.getState())).toBe(true);

  store
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "polygon", zoneId: "draft-1" });

  expect(selectZoneCreateSetup(store.getState())).toBe(false);

  store.getState().cancelZoneEdit();
  store.getState().setOpenContent("import");

  expect(selectZoneCreateSetup(store.getState())).toBe(false);
});

test("agentHandoffTarget names a segment or a waypoint under edit, and nothing for a zone", () => {
  const store = createUiStore();

  expect(agentHandoffTarget(store.getState())).toBeNull();

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  expect(agentHandoffTarget(store.getState())).toEqual({ id: "seg-a", kind: "segment" });
  store.getState().commitSegmentEdit();

  store.getState().beginWaypointEdit(pointWaypoint("wp-a"));
  expect(agentHandoffTarget(store.getState())).toEqual({ id: "wp-a", kind: "waypoint" });
  store.getState().commitWaypointEdit();

  store
    .getState()
    .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });
  expect(agentHandoffTarget(store.getState())).toBeNull();
});

test("selectAgentHandoffArmed holds only while a handoff is pending and the armed engine is on its entity", () => {
  const store = createUiStore();

  // An engine with no handoff, and a handoff with no engine.
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  expect(selectAgentHandoffArmed(store.getState())).toBe(false);
  store.getState().commitSegmentEdit();
  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
  expect(selectAgentHandoffArmed(store.getState())).toBe(false);

  // Both, on one entity.
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  expect(selectAgentHandoffArmed(store.getState())).toBe(true);

  // Another id of the same kind, then the same id under another kind.
  store.getState().commitSegmentEdit();
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
  expect(selectAgentHandoffArmed(store.getState())).toBe(false);
  store.getState().commitSegmentEdit();
  store.getState().beginWaypointEdit(pointWaypoint("seg-a"));
  expect(selectAgentHandoffArmed(store.getState())).toBe(false);
});

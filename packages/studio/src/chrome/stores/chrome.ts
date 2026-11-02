import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import type { ContextMenuZone } from "@mountaya/elements/map-client";

import { type CollabLockKind, collabLockKey } from "../../collab/stores/collab.js";
import { overlayFeatureSchema } from "../../map/rules/mapEvents.js";
import { MAP_ALERT_MESSAGE_MAX } from "../rules/mapAlert.js";

/**
 * studioPanelSchema names the floating studio panels that can be open: the
 * layers picker and the preferences picker. Zod-first because the open-panel
 * value is shared with the panel-toggle tool input; only one panel is open at a
 * time (the open-panel state is this value or null).
 */
export const studioPanelSchema = z.enum(["layers", "preferences"]);

/**
 * profileSheetSnapSchema names how far the docked elevation profile is opened on a
 * compact viewport, where it renders as a drag-to-resize bottom sheet rather than a
 * fixed dock: `peek` shows the characteristics strip alone, `half` adds the
 * elevation chart, `full` adds the surface + way-type analysis bars.
 *
 * It exists because the desktop profile reveals its analysis on HOVER, which a
 * touch device has none of: the snap is the touch-reachable replacement for that
 * reveal, and it is the user's to choose rather than something a height heuristic
 * takes away. Zod-first because the value is shared with the sheet tool's input.
 */
export const profileSheetSnapSchema = z.enum(["peek", "half", "full"]);

/**
 * ProfileSheetSnap is how far the compact elevation sheet is opened, derived from
 * profileSheetSnapSchema.
 */
export type ProfileSheetSnap = z.infer<typeof profileSheetSnapSchema>;

/**
 * ProfilePaceOverride is one reader's own travel rate for one itinerary: the
 * itinerary it was entered against, and the flat pace in km/h on level ground.
 *
 * It is keyed to the itinerary on purpose, which is what makes "the override
 * resets when the itinerary changes" true by construction rather than by a reset
 * somebody has to remember to call: a selector reading it for a different
 * itinerary is answered null, and the next itinerary opens at the author's pace.
 *
 * km/h regardless of what the reader is shown. The units they read it in are a
 * display preference; the wire and this slot both carry one unit.
 */
export interface ProfilePaceOverride {
  itineraryId: string;
  speedKmh: number;
}

/**
 * studioAlertCodeSchema is the closed vocabulary of alerts the STUDIO itself raises.
 *
 * A code rather than a sentence, for the reason every other code in this package is one: this
 * package renders nothing and translates nothing, so an alert it raises with an English string
 * would be an English string on a French map. The surface resolves the code through
 * `StudioStrings.alerts`, which ships every language the studio does.
 *
 * It is deliberately NOT the tool's vocabulary. An agent, or a host raising its own alert, hands
 * over a `message` it has already localized: there is no code it could name for "you left the
 * itinerary", and inventing one would put the host's product vocabulary in this enum.
 */
export const studioAlertCodeSchema = z.enum([
  "geolocate_denied",
  "geolocate_unavailable",
  "geolocate_unsupported",
]);

/** StudioAlertCode is one alert the studio raises for itself, derived from its schema. */
export type StudioAlertCode = z.infer<typeof studioAlertCodeSchema>;

/**
 * mapAlertSchema is one map-level alert: a severity level (info, warning, error) and what to
 * say: either a {@link StudioAlertCode} the surface resolves, or a message whoever raised it has
 * already localized, of at most 280 characters ({@link MAP_ALERT_MESSAGE_MAX}). Zod-first because
 * the value is shared with the alert-show tool input and validated when an agent or a client
 * surface raises an alert. Only one alert is shown at a time (a new one replaces whichever was
 * visible), so the alert slot holds this or null (no alert visible).
 *
 * Both halves are optional HERE and the tool's own input requires the message, which is the
 * split the two raisers need: the studio's handlers classify (they have codes and no language),
 * and an agent writes prose (it has language and no codes). An alert carrying neither renders
 * nothing.
 */
export const mapAlertSchema = z.object({
  code: studioAlertCodeSchema.optional(),
  level: z.enum(["info", "warning", "error"]),
  message: z.string().min(1).max(MAP_ALERT_MESSAGE_MAX).optional(),
});

/**
 * MapAlert is the visible map alert, derived from mapAlertSchema. The alert
 * slot holds this or null (the map has no alert visible).
 */
export type MapAlert = z.infer<typeof mapAlertSchema>;

/**
 * StudioPanel names a floating studio panel, derived from studioPanelSchema.
 */
export type StudioPanel = z.infer<typeof studioPanelSchema>;

/**
 * streetviewPositionSchema is the [lng, lat] map coordinate a Street View
 * panorama opens at. Zod-first because it is shared with the street-view-open
 * and street-view-move tool inputs and validated when an agent supplies a drop
 * point or as the Maps SDK reports the walker's new position. lat is bounded
 * to [-90, 90] and lng to [-180, 180] (the WGS84 envelope), so an out-of-range
 * input is rejected at the boundary rather than landing in the store.
 */
export const streetviewPositionSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/**
 * StreetviewPosition is the coordinate a Street View panorama opens at, derived
 * from streetviewPositionSchema.
 */
export type StreetviewPosition = z.infer<typeof streetviewPositionSchema>;

/**
 * contextMenuPoiSchema is one point of interest the right-click context menu
 * shows under the cursor: a display `name` (null when the tile carries none), a
 * `category`, and the `id` the tile gives the feature (null when it gives none).
 * It mirrors the map's `PoiInfo`: the map produces the value and the
 * context-menu tool sets it here. It is re-declared rather than imported, and
 * a consumer suite parses each value through both schemas so the two shapes
 * cannot drift.
 */
const contextMenuPoiSchema = z.object({
  category: z.string(),
  id: z.string().nullable(),
  name: z.string().nullable(),
});

/**
 * contextMenuZoneSchema is the zone the right-click context menu shows when the click lands
 * inside one: the subset of the zone tile's feature properties the menu displays, its name
 * first.
 *
 * The `level` is a plain string rather than {@link zoneEditLevelSchema}, deliberately: an
 * unknown backend level should still render its zone rather than fail the parse and drop the
 * whole menu section. `startAt`/`endAt` are the active-window bounds as EPOCH SECONDS (the
 * zone tile emits the window as epoch seconds, not as an ISO string), and are null when a
 * bound is unset. `organizationId` rides through for an "owned by" line, and is null for a
 * personal zone, which belongs to no organization.
 *
 * It is Zod-first because the value crosses a producer/consumer boundary: a map reads the raw
 * tile feature under the cursor, this schema validates the cleaned shape, and the
 * context-menu tool stores it. Both ends read THIS object: a second declaration on the
 * producer's side would be two shapes that agree until one is edited.
 */
export const contextMenuZoneSchema = z.object({
  description: z.string(),
  endAt: z.number().nullable(),
  id: z.string(),
  level: z.string(),
  name: z.string(),
  organizationId: z.string().nullable(),
  startAt: z.number().nullable(),
}) satisfies z.ZodType<ContextMenuZone>;

/**
 * contextMenuSchema is the right-click context-menu state: the [lng, lat] under
 * the cursor (always shown as coordinates), the container pixel the popup
 * anchors at, the points-of-interest resolved there (empty when none: the
 * coordinate-only floor), the active overlay's vector features under the cursor
 * (empty when no vector overlay is active), and the zone under the cursor (null
 * when the click did not land inside a zone). Zod-first because the value is
 * shared with the context-menu-open tool input and validated when the tool
 * (driven by a human right-click or an agent) opens the menu; a null slot (menu
 * closed) lives outside the schema as the absence of a value.
 */
export const contextMenuSchema = z.object({
  lngLat: z.tuple([z.number(), z.number()]),
  overlayFeatures: z.array(overlayFeatureSchema),
  point: z.tuple([z.number(), z.number()]),
  pois: z.array(contextMenuPoiSchema),
  // null = the right-click did not land inside a zone; the popup then omits its
  // zone section entirely (no empty header). Optional so an existing caller that
  // sets the slot without a zone (a test, a render-free open) defaults to no zone.
  zone: contextMenuZoneSchema.nullable().optional(),
});

/**
 * ContextMenu is the open right-click context-menu state, derived from
 * contextMenuSchema. The context-menu slot holds this or null (the menu is
 * closed).
 */
export type ContextMenu = z.infer<typeof contextMenuSchema>;

/**
 * studioContentSchema names the studio sidenav body slots that may be open at
 * any moment: the create surface, the import surface, the suggest surface, and
 * the zone surface. Only one is open at a time: a setter that opens one clears
 * the others, so the layout reads a single mutually exclusive flag. Modal slots
 * live on a separate axis (see studioModalSchema) so opening a modal does not
 * collapse the sidenav body. Zod-first because the value is shared with the
 * openContent setter, with `null` (the absence of a value) meaning every body
 * flag is off.
 */
export const studioContentSchema = z.enum(["create", "import", "suggest", "zone"]);

/**
 * StudioContent names one of the mutually exclusive studio sidenav body slots,
 * derived from studioContentSchema. The studio body slot holds this or null
 * (no body content is open). Modal slots live on StudioModal.
 */
export type StudioContent = z.infer<typeof studioContentSchema>;

/**
 * studioModalSchema names the studio root-level modal slots that may be open at
 * any moment: the new-collection modal. It is an enum so another root-level dialog
 * joins it without touching the sidenav body slot. Only one modal is open at a time
 * (the same mutual-exclusion rule openContent uses), and a null slot (modal closed)
 * lives outside the schema as the absence of a value.
 */
export const studioModalSchema = z.enum(["newCollection"]);

/**
 * StudioModal names one of the mutually exclusive studio modal slots, derived
 * from studioModalSchema. The modal slot holds this or null (no modal is open).
 */
export type StudioModal = z.infer<typeof studioModalSchema>;

/**
 * AgentHandoff names the ONE itinerary entity an agent run has proposed and handed
 * back: the live draft its editPropose opened and deliberately left armed for the
 * user to adjust and save. It is the narrow counterpart to the accumulating
 * {@link ChromeSliceState.agentEditLocks}: that set says "the run touched this", which
 * is the wrong question for a control that must stay usable, because the run touches
 * an entity both when it hands it over AND when it is midway through editing it
 * itself. Only the hand-off verbs raise this slot, so it answers the question the run
 * lock actually asks ("is this draft mine to save?"), and at most one authoring
 * engine can be armed at a time, so at most one entity is ever handed over.
 */
export interface AgentHandoff {
  id: string;
  kind: CollabLockKind;
}

/**
 * ChromeSliceState is the studio chrome: the floating panels, the sidenav body
 * and modal slots, the prompt panel state, the map alert, the right-click
 * context menu, the geolocation prompt + locating flags, the open Street View,
 * the mirrored agent-driving lock, and the parked cross-entity edit switch.
 */
export interface ChromeSliceState {
  /**
   * agentDriving is true while an agent run drives the workspace, mirrored here
   * from the agent-threads store so surfaces OUTSIDE that provider (a host's
   * sidenav, a routed studio region) can read one lock flag and go `inert`. It is
   * transient workspace-lock state, parallel to the base-map lock the editor
   * sessions raise (selectBaseMapLocked): owned by the agent shell, written through
   * the bus-free setAgentDriving setter, and reset to false when the shell unmounts.
   * The agent-threads store stays the source of truth (selectAgentDriving); this is
   * the readable mirror for the regions that cannot reach it.
   */
  agentDriving: boolean;
  /**
   * agentEditLocks marks the itinerary entities the ACTIVE agent run has touched,
   * keyed by {@link collabLockKey}(kind, id) → true, so a row can show the run is
   * editing it: the co-pilot analogue of a peer's soft-lock, held by the agent
   * shell rather than a remote collaborator. Locks ACCUMULATE across the run: a
   * touched segment/waypoint stays locked until the run yields the workspace, even
   * after the agent moves on, so the UI reads stable (the agent may return to an
   * entity, and a lock flickering off mid-run would jitter the row). The provider
   * sweeps the set when {@link agentDriving} flips false (the one place a run's
   * touched-entity picture resets), sparing only an entity the run left in an OPEN
   * edit session, whose draft genuinely outlives the run that opened it (see
   * {@link ChromeSliceActions.agentClearEditLocks}). Seeded empty (no entity touched).
   */
  agentEditLocks: Record<string, true>;
  /**
   * agentHandoff is the entity an editPropose left armed for the user to finish, or
   * null (nothing is handed over). It is what the run lock's third carve-out keys on:
   * while it is set, Save and the editing keymap stay live for THAT entity alone,
   * because a draft opened for the user and then locked away is a dead end (no save,
   * no cancel, no Escape). Every other surface stays inert. Raised by the two editPropose
   * hand-off verbs REGARDLESS of who dispatched them, since a human suggestion pick runs
   * the same chain and then starts the very run that would freeze its draft. It cannot
   * leak into an unrelated run because the carve-out is the conjunction of this slot and
   * the armed engine ({@link selectAgentHandoffArmed}), and every leave site lowers it.
   * Lowered when the run takes the entity back or the session ends. Seeded null.
   */
  agentHandoff: AgentHandoff | null;
  contextMenu: ContextMenu | null;
  geolocatePromptOpen: boolean;
  locating: boolean;
  mapAlert: MapAlert | null;
  /**
   * openContent is the studio sidenav body slot the layout shows, or null (the
   * itinerary listing). The values are mutually exclusive: opening one (the create
   * surface, the import surface, the suggest surface, the zone surface) clears
   * any prior. A single flag (rather than a boolean per surface) is the encoded
   * invariant: the layout reads one value and renders the matching body, so
   * two flags can never be true at once. Modal slots live on openModal so a
   * modal can open without collapsing the sidenav chrome.
   */
  openContent: StudioContent | null;
  /**
   * openModal is the studio root-level modal slot the layout shows, or null
   * (no modal is open). Modal slots are mutually exclusive among themselves
   * the same way openContent values are, and they are decoupled from
   * openContent so a modal opens without collapsing the sidenav body or
   * chrome.
   */
  openModal: StudioModal | null;
  openPanel: StudioPanel | null;
  /**
   * profilePace is the reader's OWN travel rate for the open itinerary, or null
   * when they are reading the author's. It is transient and per session: nothing
   * persists it, the itinerary's committed speeds are untouched, and every other
   * reader of the same embed sees the author's figures.
   *
   * It lives here rather than on ViewerPreferences because it is neither a display
   * form nor a property of a person: an anonymous iframe visitor's pace is a
   * question they asked of one route, and the host persists preferences to an
   * identity this reader does not have.
   */
  profilePace: ProfilePaceOverride | null;
  /**
   * profileSheetSnap is how far the docked elevation profile is opened on a compact
   * viewport, where it is a drag-to-resize bottom sheet. It is inert on a desktop
   * layout, which renders the fixed dock and reveals the analysis on hover. Defaults
   * to `half`: the chart is the profile's headline, and a viewer who wants the
   * analysis or the map back is one drag away in either direction.
   */
  profileSheetSnap: ProfileSheetSnap;
  streetview: StreetviewPosition | null;
}

/**
 * ChromeSliceActions are the whole-slot setters that drive the studio chrome,
 * reached only through the tool bus (except setAgentDriving, as its note states).
 */
export interface ChromeSliceActions {
  /**
   * agentClearEditLocks drops every agent edit-lock in one sweep, called by the
   * agent shell when a run yields the workspace (agentDriving flips false) so a
   * touched-entity picture never outlives its run. A no-op when nothing is locked,
   * preserving the map reference so an idle clear does not churn a subscriber's
   * equality check.
   *
   * `retain` spares ONE entity from the sweep: the segment or waypoint the run left
   * in an OPEN edit session, handed to the user to adjust and save. That draft
   * outlives the run that opened it, so clearing its badge on the flip would drop the
   * co-pilot marker off the very row the user was just handed, the one row where it
   * is still true. At most one authoring engine can be armed at a time, so at most
   * one entity is ever spared. Pass nothing to sweep everything (the unmount path,
   * where the session is being torn down anyway).
   */
  agentClearEditLocks: (retain?: { id: string; kind: CollabLockKind } | null) => void;
  /**
   * agentLockEntity records that the active agent run is editing one itinerary
   * entity (a segment or waypoint), so its row shows the co-pilot's editing badge
   * and turns inert. A no-op when the entity is already locked: the equality guard
   * keeps a repeated tool call on the same entity from churning row subscribers.
   * Written only by the agent shell (through ctx.ui, not the tool bus), the sole
   * writer, the same posture as {@link setAgentDriving}.
   */
  agentLockEntity: (kind: CollabLockKind, id: string) => void;
  /**
   * setAgentDriving mirrors the agent-threads run state into the shared UI
   * store so a host's shell can lock. Unlike every other UiAction, it is NOT
   * reached through the tool bus: it carries presentation-lock state owned by
   * the agent shell (which lives above the bus, like the threads store
   * itself), not a workspace mutation a human or the agent dispatches. The
   * agent-threads provider is the sole writer.
   */
  setAgentDriving: (driving: boolean) => void;
  /**
   * setAgentHandoff records the entity a run has handed back for the user to adjust
   * and save, or clears the slot with null. Raised by the editPropose hand-off verbs
   * once the draft is armed, and lowered whenever the run takes the entity back (any
   * other agent editor call) or the edit session ends. A no-op when the slot already
   * names the same entity, so a repeated propose on one segment does not churn the
   * subscribers reading the carve-out.
   */
  setAgentHandoff: (target: AgentHandoff | null) => void;
  setContextMenu: (contextMenu: ContextMenu | null) => void;
  setGeolocatePromptOpen: (open: boolean) => void;
  setLocating: (locating: boolean) => void;
  setMapAlert: (alert: MapAlert | null) => void;
  /**
   * setOpenContent opens one studio sidenav body slot and clears any prior;
   * passing null closes whichever was open. The mutual-exclusion is
   * encapsulated here so the tool handlers stay one-liners.
   */
  setOpenContent: (content: StudioContent | null) => void;
  /**
   * setOpenModal opens one studio modal slot and clears any prior; passing
   * null closes whichever was open. The mutual-exclusion is encapsulated here
   * so the tool handlers stay one-liners, and the sidenav body is left
   * untouched so the chrome stays visible when a modal opens.
   */
  setOpenModal: (modal: StudioModal | null) => void;
  setOpenPanel: (panel: StudioPanel | null) => void;
  /**
   * setProfilePace sets, or clears, the reader's own travel rate for one itinerary.
   * A null pace is the way back to the author's figures, and it is what emptying
   * the field and the "use the author's pace" action both do.
   */
  setProfilePace: (override: ProfilePaceOverride | null) => void;
  /**
   * setProfileSheetSnap opens the compact elevation sheet to a snap point. Driven by
   * the sheet's drag handle (release snaps to the nearest) and its tap-to-cycle.
   */
  setProfileSheetSnap: (snap: ProfileSheetSnap) => void;
  setStreetview: (position: StreetviewPosition | null) => void;
}

/**
 * emptyAgentEditLocks is the shared frozen empty lock map a run with no touched
 * entity reads as, so the initial state and a wholesale clear resolve to one
 * reference-stable default a subscriber's equality check never churns on. The
 * lock action never mutates it: it spreads the current map into a fresh object.
 */
const emptyAgentEditLocks: Record<string, true> = Object.freeze({});

/**
 * chromeInitialState seeds every chrome slot closed/off.
 */
export const chromeInitialState: ChromeSliceState = {
  agentDriving: false,
  agentEditLocks: emptyAgentEditLocks,
  agentHandoff: null,
  contextMenu: null,
  geolocatePromptOpen: false,
  locating: false,
  mapAlert: null,
  openContent: null,
  openModal: null,
  openPanel: null,
  profilePace: null,
  profileSheetSnap: "half",
  streetview: null,
};

/**
 * createChromeSlice builds the studio-chrome whole-slot setters. The
 * mutual-exclusion for the panel/content/modal axes lives in their setters so
 * the tool handlers stay one-liners.
 */
export const createChromeSlice: StateCreator<
  ChromeSliceState & ChromeSliceActions,
  [],
  [],
  ChromeSliceActions
> = (set) => ({
  agentClearEditLocks: (retain) =>
    set((state) => {
      const keys = Object.keys(state.agentEditLocks);
      if (keys.length === 0) {
        return {};
      }

      const spared = retain ? collabLockKey(retain.kind, retain.id) : null;
      if (spared === null || !state.agentEditLocks[spared]) {
        return { agentEditLocks: emptyAgentEditLocks };
      }

      // The spared entity is the only lock left, so the map is already what a sweep
      // would produce: return the same reference rather than an equal copy, so a
      // subscriber's equality check does not churn on a no-op sweep.
      if (keys.length === 1) {
        return {};
      }

      return { agentEditLocks: { [spared]: true } };
    }),
  agentLockEntity: (kind, id) =>
    set((state) => {
      const key = collabLockKey(kind, id);
      if (state.agentEditLocks[key]) {
        return {};
      }

      return { agentEditLocks: { ...state.agentEditLocks, [key]: true } };
    }),
  setAgentDriving: (agentDriving) => set({ agentDriving }),
  setAgentHandoff: (agentHandoff) =>
    set((state) => {
      const current = state.agentHandoff;
      if (current === agentHandoff) {
        return {};
      }

      if (
        current &&
        agentHandoff &&
        current.id === agentHandoff.id &&
        current.kind === agentHandoff.kind
      ) {
        return {};
      }

      return { agentHandoff };
    }),
  setContextMenu: (contextMenu) => set({ contextMenu }),
  setGeolocatePromptOpen: (geolocatePromptOpen) => set({ geolocatePromptOpen }),
  setLocating: (locating) => set({ locating }),
  setMapAlert: (mapAlert) => set({ mapAlert }),
  setOpenContent: (openContent) => set({ openContent }),
  setOpenModal: (openModal) => set({ openModal }),
  setOpenPanel: (openPanel) => set({ openPanel }),
  setProfilePace: (profilePace) => set({ profilePace }),
  setProfileSheetSnap: (profileSheetSnap) => set({ profileSheetSnap }),
  setStreetview: (streetview) => set({ streetview }),
});

/**
 * selectAgentEntityLocked reports whether the active agent run holds an edit-lock
 * on one itinerary entity (a segment or waypoint), so a row renders the co-pilot's
 * editing badge and turns inert. Narrow by design: it keys on THIS entity's slot,
 * so a lock landing on a different entity never re-renders the row, and it mirrors
 * {@link selectCollabLockHolder}'s factory shape so a row reads the agent lock the
 * same way it reads a peer lock. Takes {@link CollabLockKind} for parity with the
 * collab lock key even though only segment/waypoint rows read it.
 */
export const selectAgentEntityLocked =
  (kind: CollabLockKind, id: string) =>
  (state: ChromeSliceState): boolean =>
    state.agentEditLocks[collabLockKey(kind, id)] === true;

/**
 * The reads an agent run makes of the UI state: which authoring engine is armed, which entity a
 * finishing run leaves open, and the open suggest session.
 *
 * A module of its own that loads nothing at runtime, so `@mountaya/studio/agent` reads the UI
 * state without the store that assembles every slice. Every import here is a type.
 */

import type { SuggestionSession } from "../../itinerary/rules/suggest.js";
import type { UiState } from "../stores/uiStore.js";

/**
 * ActiveEditEngine is the readout of which authoring engine is armed, discriminated on `kind`.
 *
 * The kind names the engine the map adapter has built: `directions` or `linestring` for a
 * segment, `point` or `poi-pick` for a waypoint, `zone` for a zone. The id beside it is the
 * session's target. {@link selectActiveEditEngine} derives it from the edit-session
 * slots, so every caller (the navigation guard, the base-map lock, the mutual-exclusion check
 * in the editBegin tools) reads one answer.
 *
 * Every member is read-only. The readout a selector answers is one frozen object that every
 * reader of that engine shares, so a write to it throws, and the type refuses the write first.
 * A caller that names an engine of its own, as an editBegin tool does, passes a plain object.
 */
export type ActiveEditEngine =
  | { readonly kind: "directions"; readonly segmentId: string }
  | { readonly kind: "linestring"; readonly segmentId: string }
  | { readonly kind: "point"; readonly waypointId: string }
  | { readonly kind: "poi-pick"; readonly waypointId: string }
  | { readonly kind: "zone"; readonly zoneId: string };

/**
 * ARMED_ENGINES_MAX is how many readouts {@link armedEngines} keeps. Past it the oldest leaves,
 * so a page that edits for a day holds no more than a page that edited once.
 */
const ARMED_ENGINES_MAX = 64;

/**
 * armedEngines holds the one readout each armed engine reads as, keyed by its kind and the id
 * of its target.
 *
 * `selectActiveEditEngine` answers from here, never with an object built for the call. A store
 * subscription compares what a selector answers by identity, and the session a readout is
 * derived from is replaced on every gesture, so an object built per call is a new answer for a
 * state that did not change, which React reads as a store that never settles. The table is
 * keyed by value, so every studio in the realm that arms the same engine on the same target
 * reads the same frozen object.
 */
const armedEngines = new Map<string, ActiveEditEngine>();

/**
 * engineOf builds the readout of one engine kind armed on one target. Every kind is a case and
 * there is no `default`, so a kind the union gains fails to compile here.
 */
const engineOf = (kind: ActiveEditEngine["kind"], id: string): ActiveEditEngine => {
  switch (kind) {
    case "directions":
    case "linestring":
      return { kind, segmentId: id };
    case "point":
    case "poi-pick":
      return { kind, waypointId: id };
    case "zone":
      return { kind, zoneId: id };
  }
};

/**
 * armedEngine answers the readout {@link armedEngines} holds for one engine kind and target,
 * building and freezing it on the first read.
 */
const armedEngine = (kind: ActiveEditEngine["kind"], id: string): ActiveEditEngine => {
  const key = `${kind}/${id}`;
  const known = armedEngines.get(key);
  if (known !== undefined) {
    return known;
  }

  if (armedEngines.size >= ARMED_ENGINES_MAX) {
    // A Map iterates in insertion order, so its first key is the readout kept longest. Should
    // that engine still be armed somewhere, its next read builds an equal readout.
    for (const oldest of armedEngines.keys()) {
      armedEngines.delete(oldest);
      break;
    }
  }

  const readout = Object.freeze(engineOf(kind, id));
  armedEngines.set(key, readout);

  return readout;
};

/**
 * selectActiveEditEngine reads which authoring engine is armed, or null when none is: the one
 * "an edit is in progress" predicate the one-edit-at-a-time rule and the map's lock ask. Whether
 * leaving would lose work is another question, answered by `selectUnsavedWork`: an edit can be
 * armed and hold no change.
 *
 * The answer names the engine kind and the id its session is keyed on, so a caller branches on
 * the engine without reading the session behind it. The slots are read in a fixed order
 * (segment, then waypoint, then zone), so one session takes precedence should more than one
 * ever be armed at once, which the editBegin tools refuse.
 *
 * The answer is one frozen object for as long as one engine kind is armed on one target: a
 * gesture inside a session replaces the session and never the answer. A subscription that
 * compares by identity is therefore told of the engine arming, changing and ending, and of
 * nothing else.
 */
export const selectActiveEditEngine = (state: UiState): ActiveEditEngine | null => {
  const segment = state.segmentEditSession;
  if (segment) {
    return armedEngine(
      segment.mode === "directions" ? "directions" : "linestring",
      segment.segmentId,
    );
  }

  const waypoint = state.waypointEditSession;
  if (waypoint) {
    return armedEngine(waypoint.mode === "point" ? "point" : "poi-pick", waypoint.waypointId);
  }

  const zone = state.zoneEditSession;
  if (zone) {
    return armedEngine("zone", zone.zoneId);
  }

  return null;
};

/**
 * selectSuggestionSession reads the open suggest session, or null when the suggest surface is
 * closed.
 *
 * It answers the slot itself, so the reference changes when the session does and never
 * between two writes that leave it alone. A suggest surface reads it to decide whether to
 * render at all, as an import surface reads `selectImportSession`.
 */
export const selectSuggestionSession = (state: UiState): SuggestionSession | null =>
  state.suggestSession;

/**
 * AgentHandoffTarget names the itinerary entity an agent run leaves open for a human to
 * finish: a segment or a waypoint, by id.
 *
 * Both members are read-only: the target {@link agentHandoffTarget} answers is one frozen object
 * its readers share, so a write to it throws, and the type refuses the write first.
 */
export interface AgentHandoffTarget {
  readonly id: string;
  readonly kind: "segment" | "waypoint";
}

/**
 * handoffTargets holds the one target each armed engine hands over, keyed by the engine's own
 * readout.
 *
 * {@link selectActiveEditEngine} answers one frozen readout for as long as one engine is armed
 * on one target, so a target kept under that readout is one object for as long too, and it
 * leaves with the readout: the table is weak, and holds nothing {@link armedEngines} let go.
 */
const handoffTargets = new WeakMap<ActiveEditEngine, AgentHandoffTarget>();

/**
 * handoffOf builds the target one armed engine hands over, or null for a zone: a zone is not an
 * itinerary row and carries no agent badge. Every kind is a case and there is no `default`, so a
 * kind the union gains fails to compile here and never reads as "nothing handed over".
 */
const handoffOf = (engine: ActiveEditEngine): AgentHandoffTarget | null => {
  switch (engine.kind) {
    case "directions":
    case "linestring":
      return { id: engine.segmentId, kind: "segment" };
    case "point":
    case "poi-pick":
      return { id: engine.waypointId, kind: "waypoint" };
    case "zone":
      return null;
  }
};

/**
 * agentHandoffTarget names the entity a finishing run leaves open, or null when no engine is
 * armed or the armed one is a zone's, which a human is not handed.
 *
 * Pure: it reads state and touches nothing. The answer is one frozen object for as long as one
 * engine is armed on one target, as {@link selectActiveEditEngine}'s is, so a subscription that
 * compares by identity is told of a handoff starting, moving and ending, and of nothing else.
 */
export const agentHandoffTarget = (state: UiState): AgentHandoffTarget | null => {
  const engine = selectActiveEditEngine(state);
  if (!engine) {
    return null;
  }

  const known = handoffTargets.get(engine);
  if (known !== undefined) {
    return known;
  }

  const target = handoffOf(engine);
  if (target === null) {
    return null;
  }

  handoffTargets.set(engine, Object.freeze(target));

  return target;
};

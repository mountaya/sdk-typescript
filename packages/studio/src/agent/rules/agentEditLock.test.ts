import { describe, expect, test } from "vite-plus/test";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { agentHandoffTarget } from "../../chrome/rules/agentSelectors.js";
import { createUiStore, selectAgentHandoffArmed } from "../../chrome/stores/uiStore.js";
import {
  agentEditLockTarget,
  agentHandoffTools,
  agentTakesEntityBack,
  handoffToolsOutsideRowVocabulary,
} from "./agentEditLock.js";

describe("agentEditLockTarget", () => {
  test("an editor tool naming a segment resolves a segment target", () => {
    // segmentEditBegin is capability `editor` and carries a segmentId; the rich
    // input reduces to the single id the lock keys on.
    expect(
      agentEditLockTarget("studio.itinerary.segment.editBegin", {
        color: "#fa5252",
        mode: "directions",
        seedVias: [],
        segmentId: "seg-a",
      }),
    ).toEqual({ id: "seg-a", kind: "segment" });
  });

  test("an editor tool naming a waypoint resolves a waypoint target", () => {
    expect(
      agentEditLockTarget("studio.itinerary.waypoint.editBegin", {
        intent: "create",
        mode: "point",
        waypointId: "wp-a",
      }),
    ).toEqual({ id: "wp-a", kind: "waypoint" });
  });

  test("a view-capability tool carrying a segmentId locks nothing", () => {
    // fitBoundsToSegment carries a segmentId but is capability `embedding`, not
    // `editor`: a camera verb never locks a row, so the registry gate returns null
    // before the id is even read.
    expect(agentEditLockTarget("studio.map.fitBoundsToSegment", { segmentId: "seg-a" })).toBeNull();
  });

  test("an unknown tool name locks nothing", () => {
    expect(agentEditLockTarget("studio.not.a.real.tool", { segmentId: "seg-a" })).toBeNull();
  });

  test("an editor tool whose input names no entity locks nothing", () => {
    // A recolor input with neither a segmentId nor a waypointId (a malformed or
    // entity-less call) resolves no target rather than throwing.
    expect(
      agentEditLockTarget("studio.itinerary.segment.editBegin", { color: "#fa5252" }),
    ).toBeNull();
    expect(agentEditLockTarget("studio.itinerary.segment.editBegin", null)).toBeNull();
    expect(agentEditLockTarget("studio.itinerary.segment.editBegin", 42)).toBeNull();
  });
});

describe("agentHandoffTarget", () => {
  test("no armed engine hands nothing over", () => {
    expect(agentHandoffTarget(createUiStore().getState())).toBeNull();
  });

  test("an armed directions session hands over its segment", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

    expect(agentHandoffTarget(store.getState())).toEqual({ id: "seg-a", kind: "segment" });
  });

  test("an armed linestring session hands over its segment too", () => {
    // Both segment modes are the same row and the same badge; the engine kind is a
    // map-adapter concern the lock vocabulary does not care about.
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

    expect(agentHandoffTarget(store.getState())).toEqual({ id: "seg-b", kind: "segment" });
  });

  test("an armed point session hands over its waypoint", () => {
    const store = createUiStore();
    store.getState().beginWaypointEdit({
      initialColor: "#fa5252",
      initialIcon: "flag",
      initialLngLat: [6, 45],
      initialName: "Col",
      intent: "update",
      mode: "point",
      waypointId: "wp-a",
    });

    expect(agentHandoffTarget(store.getState())).toEqual({ id: "wp-a", kind: "waypoint" });
  });

  test("an armed zone session hands nothing over", () => {
    // A zone is not an itinerary row and carries no agent badge, so it is outside
    // the lock vocabulary, the same narrowing agentEditLockTarget makes.
    const store = createUiStore();
    store
      .getState()
      .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });

    expect(agentHandoffTarget(store.getState())).toBeNull();
  });
});

describe("agentHandoffTools", () => {
  test("every named hand-off verb resolves in the published contracts", () => {
    // The set is spelled out by name, so this is what catches a rename: a stale entry
    // would silently empty the take-back sweep and leave a stale carve-out unlocked.
    const registry: Record<string, unknown> = studioToolContracts;

    for (const name of agentHandoffTools) {
      expect(registry[name], name).toBeDefined();
    }
  });

  test("every contracted hand-off verb is admitted or excluded with a reason", () => {
    // Derived from the contracts rather than from the literal set, so a NEW hand-off verb
    // fails here until someone decides whether the run-lock carve-out covers it. Exactly
    // one of the two, so a name cannot be quietly in both or in neither.
    const undecided = Object.keys(studioToolContracts)
      .filter((name) => name.endsWith(".editPropose"))
      .filter((name) => agentHandoffTools.has(name) === handoffToolsOutsideRowVocabulary.has(name));

    expect(undecided).toEqual([]);
  });

  test("every recorded exclusion carries a reason and is a real tool", () => {
    const registry: Record<string, unknown> = studioToolContracts;

    for (const [name, reason] of handoffToolsOutsideRowVocabulary) {
      expect(registry[name], name).toBeDefined();
      expect(reason.length, name).toBeGreaterThan(40);
    }
  });
});

describe("agentTakesEntityBack", () => {
  test("a hand-off verb is not a take-back", () => {
    // The hand-off raises the slot; treating it as a take-back would clear the very
    // carve-out its handler is about to set.
    expect(
      agentTakesEntityBack("studio.itinerary.segment.editPropose", { segmentId: "seg-a" }),
    ).toBe(false);
  });

  test("another editor verb on an entity IS a take-back", () => {
    // The run resuming control: from this call on the draft is the agent's again, so
    // the user's Save goes back to being inert.
    expect(agentTakesEntityBack("studio.itinerary.segment.editBegin", { segmentId: "seg-a" })).toBe(
      true,
    );
  });

  test("a view verb naming a segment is not a take-back", () => {
    // Same registry gate agentEditLockTarget applies: a camera verb touches no draft, so
    // it must not disturb a hand-off the user is midway through adjusting.
    expect(agentTakesEntityBack("studio.map.fitBoundsToSegment", { segmentId: "seg-a" })).toBe(
      false,
    );
  });

  test("an editor verb naming no entity is not a take-back", () => {
    // An undo/redo/cancel leaves whatever the run already handed over in place, matching
    // agentEditLockTarget's "names neither id" branch.
    expect(agentTakesEntityBack("studio.itinerary.segment.editUndo", {})).toBe(false);
  });
});

describe("selectAgentHandoffArmed", () => {
  test("nothing handed over is not armed", () => {
    expect(selectAgentHandoffArmed(createUiStore().getState())).toBe(false);
  });

  test("the handed-over entity armed in a session reads true", () => {
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

    expect(selectAgentHandoffArmed(store.getState())).toBe(true);
  });

  test("a hand-off slot naming a DIFFERENT entity than the armed one reads false", () => {
    // The conjunction is what makes a stale slot harmless: it cannot unlock the controls
    // of a session it does not refer to.
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    store.getState().setAgentHandoff({ id: "seg-b", kind: "segment" });

    expect(selectAgentHandoffArmed(store.getState())).toBe(false);
  });

  test("a hand-off slot with no armed session reads false", () => {
    // The session ended (a commit, a cancel, a navigate-away) but the slot was not
    // cleared: the carve-out still refuses, so no control is left wrongly live.
    const store = createUiStore();
    store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

    expect(selectAgentHandoffArmed(store.getState())).toBe(false);
  });

  test("an agent edit-lock alone does NOT arm the carve-out", () => {
    // The distinction the whole slot exists for: agentEditLocks accumulates every entity
    // the run touched, including one it is midway through editing itself. Keying the
    // carve-out on it would let a human press commit the agent's in-flight draft.
    const store = createUiStore();
    store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    store.getState().agentLockEntity("segment", "seg-a");

    expect(selectAgentHandoffArmed(store.getState())).toBe(false);
  });
});

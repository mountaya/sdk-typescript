import { describe, expect, test } from "vite-plus/test";

import { MAP_ALERT_MESSAGE_MAX } from "../rules/mapAlert.js";
import {
  chromeInitialState,
  mapAlertSchema,
  selectAgentEntityLocked,
  streetviewPositionSchema,
} from "./chrome.js";
import { createUiStore } from "./uiStore.js";

/**
 * The chrome slice: the agent's edit locks and its handoff, whose setters absorb a repeat so a
 * row's equality check does not churn, and the schemas the slice declares its slots with.
 */

describe("agentClearEditLocks", () => {
  test("with nothing locked, keeps the lock map it held", () => {
    const store = createUiStore();
    const before = store.getState().agentEditLocks;

    store.getState().agentClearEditLocks();
    store.getState().agentClearEditLocks({ id: "seg-a", kind: "segment" });

    expect(store.getState().agentEditLocks).toBe(before);
    expect(store.getState().agentEditLocks).toEqual({});
  });

  test("with nothing spared, clears every lock to the one empty map a store starts from", () => {
    const store = createUiStore();
    store.getState().agentLockEntity("segment", "seg-a");
    store.getState().agentLockEntity("waypoint", "wp-a");

    store.getState().agentClearEditLocks();

    expect(store.getState().agentEditLocks).toBe(chromeInitialState.agentEditLocks);
    expect(Object.isFrozen(store.getState().agentEditLocks)).toBe(true);

    store.getState().agentLockEntity("segment", "seg-a");
    store.getState().agentClearEditLocks(null);

    expect(store.getState().agentEditLocks).toBe(chromeInitialState.agentEditLocks);
  });

  test("sparing an entity that holds no lock clears every lock", () => {
    const store = createUiStore();
    store.getState().agentLockEntity("segment", "seg-a");

    store.getState().agentClearEditLocks({ id: "seg-b", kind: "segment" });

    expect(store.getState().agentEditLocks).toBe(chromeInitialState.agentEditLocks);
  });

  test("an id locked under another kind is not the spared entity", () => {
    const store = createUiStore();
    store.getState().agentLockEntity("segment", "shared-id");

    store.getState().agentClearEditLocks({ id: "shared-id", kind: "waypoint" });

    expect(store.getState().agentEditLocks).toEqual({});
  });

  test("with the spared entity the only one locked, keeps the lock map it held", () => {
    const store = createUiStore();
    store.getState().agentLockEntity("waypoint", "wp-a");
    const before = store.getState().agentEditLocks;

    store.getState().agentClearEditLocks({ id: "wp-a", kind: "waypoint" });

    expect(store.getState().agentEditLocks).toBe(before);
    expect(selectAgentEntityLocked("waypoint", "wp-a")(store.getState())).toBe(true);
  });

  test("with the spared entity among others, keeps its lock alone", () => {
    const store = createUiStore();
    store.getState().agentLockEntity("segment", "seg-a");
    store.getState().agentLockEntity("segment", "seg-b");
    store.getState().agentLockEntity("waypoint", "wp-a");

    store.getState().agentClearEditLocks({ id: "seg-b", kind: "segment" });

    expect(store.getState().agentEditLocks).toEqual({ "segment/seg-b": true });
    expect(selectAgentEntityLocked("segment", "seg-a")(store.getState())).toBe(false);
    expect(selectAgentEntityLocked("segment", "seg-b")(store.getState())).toBe(true);
    expect(selectAgentEntityLocked("waypoint", "wp-a")(store.getState())).toBe(false);
  });
});

describe("agentLockEntity", () => {
  test("locks an entity under its kind and its id, beside the locks already held", () => {
    const store = createUiStore();

    store.getState().agentLockEntity("segment", "seg-a");
    store.getState().agentLockEntity("waypoint", "seg-a");

    expect(store.getState().agentEditLocks).toEqual({
      "segment/seg-a": true,
      "waypoint/seg-a": true,
    });
    expect(selectAgentEntityLocked("segment", "seg-a")(store.getState())).toBe(true);
    expect(selectAgentEntityLocked("segment", "seg-b")(store.getState())).toBe(false);
  });

  test("a lock of an entity already locked keeps the lock map it held", () => {
    const store = createUiStore();
    store.getState().agentLockEntity("segment", "seg-a");
    const before = store.getState().agentEditLocks;

    store.getState().agentLockEntity("segment", "seg-a");

    expect(store.getState().agentEditLocks).toBe(before);
  });

  test("a first lock leaves the empty map every store starts from as it was", () => {
    const store = createUiStore();

    store.getState().agentLockEntity("segment", "seg-a");

    expect(chromeInitialState.agentEditLocks).toEqual({});
    expect(createUiStore().getState().agentEditLocks).toEqual({});
  });
});

describe("setAgentHandoff", () => {
  test("a handoff equal by kind and id keeps the object the slot held", () => {
    const store = createUiStore();
    const first = { id: "seg-a", kind: "segment" } as const;
    store.getState().setAgentHandoff(first);

    store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
    store.getState().setAgentHandoff(first);

    expect(store.getState().agentHandoff).toBe(first);
  });

  test("another id, another kind and a clear each replace the slot", () => {
    const store = createUiStore();
    store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

    store.getState().setAgentHandoff({ id: "seg-b", kind: "segment" });
    expect(store.getState().agentHandoff).toEqual({ id: "seg-b", kind: "segment" });

    store.getState().setAgentHandoff({ id: "seg-b", kind: "waypoint" });
    expect(store.getState().agentHandoff).toEqual({ id: "seg-b", kind: "waypoint" });

    store.getState().setAgentHandoff(null);
    expect(store.getState().agentHandoff).toBeNull();

    // A clear of an empty slot stands, and a handoff after it lands.
    store.getState().setAgentHandoff(null);
    store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
    expect(store.getState().agentHandoff).toEqual({ id: "seg-a", kind: "segment" });
  });
});

describe("streetviewPositionSchema", () => {
  test("takes every point of the globe, its edges included", () => {
    for (const position of [
      { lat: 0, lng: 0 },
      { lat: 90, lng: 180 },
      { lat: -90, lng: -180 },
      { lat: 45.85, lng: 6.88 },
    ]) {
      expect(streetviewPositionSchema.safeParse(position).success).toBe(true);
    }
  });

  test("refuses a latitude past a pole, a longitude past the antimeridian, and a number that is none", () => {
    for (const position of [
      { lat: 90.0001, lng: 0 },
      { lat: -90.0001, lng: 0 },
      { lat: 0, lng: 180.0001 },
      { lat: 0, lng: -180.0001 },
      { lat: Number.NaN, lng: 0 },
      { lat: 0, lng: Number.POSITIVE_INFINITY },
      { lat: 0 },
      { lng: 0 },
    ]) {
      expect(streetviewPositionSchema.safeParse(position).success).toBe(false);
    }
  });

  test("a transposed pair is refused where its latitude leaves the range", () => {
    // [lng, lat] read as [lat, lng]: a longitude over 90 is no latitude.
    expect(streetviewPositionSchema.safeParse({ lat: 139.69, lng: 35.68 }).success).toBe(false);
  });
});

describe("mapAlertSchema", () => {
  test("takes a level alone, with a code, with a message, and with both", () => {
    expect(mapAlertSchema.safeParse({ level: "info" }).success).toBe(true);
    expect(mapAlertSchema.safeParse({ code: "geolocate_denied", level: "warning" }).success).toBe(
      true,
    );
    expect(mapAlertSchema.safeParse({ level: "error", message: "The route left." }).success).toBe(
      true,
    );
  });

  test("refuses a level, a code and a message outside what it names", () => {
    expect(mapAlertSchema.safeParse({ level: "fatal" }).success).toBe(false);
    expect(mapAlertSchema.safeParse({ code: "not-found", level: "error" }).success).toBe(false);
    expect(mapAlertSchema.safeParse({ level: "error", message: "" }).success).toBe(false);
    expect(mapAlertSchema.safeParse({ message: "No level." }).success).toBe(false);
  });

  test("takes a message as long as the strip carries, and refuses one character more", () => {
    const longest = "x".repeat(MAP_ALERT_MESSAGE_MAX);

    expect(mapAlertSchema.safeParse({ level: "info", message: longest }).success).toBe(true);
    expect(mapAlertSchema.safeParse({ level: "info", message: `${longest}x` }).success).toBe(false);
  });
});

describe("the chrome slice's whole-slot setters", () => {
  test("a store starts with every surface closed, the profile sheet half open and no lock", () => {
    const state = createUiStore().getState();

    expect({
      agentDriving: state.agentDriving,
      agentHandoff: state.agentHandoff,
      contextMenu: state.contextMenu,
      mapAlert: state.mapAlert,
      openContent: state.openContent,
      openModal: state.openModal,
      openPanel: state.openPanel,
      profilePace: state.profilePace,
      profileSheetSnap: state.profileSheetSnap,
      streetview: state.streetview,
    }).toEqual({
      agentDriving: false,
      agentHandoff: null,
      contextMenu: null,
      mapAlert: null,
      openContent: null,
      openModal: null,
      openPanel: null,
      profilePace: null,
      profileSheetSnap: "half",
      streetview: null,
    });
  });

  test("each setter writes its own slot and no other", () => {
    const store = createUiStore();
    const before = store.getState();

    store.getState().setOpenPanel("layers");
    store.getState().setOpenContent("zone");
    store.getState().setOpenModal("newCollection");
    store.getState().setProfileSheetSnap("full");
    store.getState().setStreetview({ lat: 45.85, lng: 6.88 });
    store.getState().setMapAlert({ level: "info", message: "Saved." });
    store.getState().setAgentDriving(true);

    const after = store.getState();
    expect(after.openPanel).toBe("layers");
    expect(after.openContent).toBe("zone");
    expect(after.openModal).toBe("newCollection");
    expect(after.profileSheetSnap).toBe("full");
    expect(after.streetview).toEqual({ lat: 45.85, lng: 6.88 });
    expect(after.mapAlert).toEqual({ level: "info", message: "Saved." });
    expect(after.agentDriving).toBe(true);
    expect(after.agentEditLocks).toBe(before.agentEditLocks);
    expect(after.contextMenu).toBe(before.contextMenu);
    expect(after.profilePace).toBe(before.profilePace);
  });
});

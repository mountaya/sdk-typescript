import { expect, expectTypeOf, test, vi } from "vite-plus/test";

import type { StudioEntitlement as RestStudioEntitlement } from "@mountaya/client";

import type { ViewerPreferences } from "../../bus/rules/types.js";
import {
  createMemoryViewer,
  createStaticViewer,
  entitlementWithheld,
  type StudioEntitlement,
  type StudioViewer,
  studioEntitlementSchema,
} from "./viewer.js";

test("the static viewer answers every question in the safe direction", () => {
  // The viewer's defined ABSENCE. A consumer who mounts the studio without wiring an identity
  // gets a working read-only map rather than a crash, and every gate refuses, which is the
  // direction it is safe to be wrong in, because a gate exists to withhold.
  const viewer = createStaticViewer();

  expect(viewer.getUserId()).toBeNull();
  expect(viewer.getPreferences()).toBeNull();
  expect(viewer.hasEntitlement("copilot")).toBe(false);
  expect(viewer.hasEntitlement("video-export")).toBe(false);
});

test("the itinerary ceiling is null rather than a number in every scope, and that is not the same refusal", () => {
  // A cap is PROACTIVE where an entitlement is protective, so answering `0` would refuse work
  // an unconfigured host never meant to restrict. `null` says "no ceiling is known", which a
  // create surface reads as "do not pre-empt the platform's own limit".
  const viewer = createStaticViewer();

  expect(viewer.getItineraryLimit()).toBeNull();
  expect(viewer.getItineraryLimit(null)).toBeNull();
  expect(viewer.getItineraryLimit("org-1")).toBeNull();
});

test("withholding the points of interest says what is withheld, apart from the overlays", () => {
  expect(entitlementWithheld("map-pois")).toEqual({
    code: "upgrade-required",
    error:
      "the viewer does not hold the map-pois entitlement: the points of interest are not drawn for this viewer",
    ok: false,
  });
  expect(entitlementWithheld("map-overlays").error).toBe(
    "the viewer does not hold the map-overlays entitlement: the overlays are not drawn for this viewer in the scope in view",
  );
  expect(entitlementWithheld("copilot").error).toBe(
    "the viewer does not hold the copilot entitlement in the scope in view",
  );
});

test("subscribing to a viewer that never changes is a no-op, not a throw", () => {
  const viewer = createStaticViewer();
  const unsubscribe = viewer.subscribe(() => {
    throw new Error("a static viewer must never notify");
  });

  viewer.setPreferences({ length: "metric" });

  expect(() => unsubscribe()).not.toThrow();
});

test("an override replaces one answer and leaves the rest static", () => {
  // The shape a host reaches for when it has ONE of the answers: an embed that knows the
  // viewer's units but not who they are.
  const viewer: StudioViewer = createStaticViewer({
    getPreferences: () => ({ length: "imperial" }),
  });

  expect(viewer.getPreferences()).toEqual({ length: "imperial" });
  expect(viewer.getUserId()).toBeNull();
});

test("the entitlement vocabulary names features, never tiers", () => {
  // Closed, and pinned by value, because every name in it is a feature Mountaya answers per
  // scope from the terms of an organization's agreement. An agreement is quoted to its scope,
  // feature by feature, so a tier word here (`pro`, `organization`) would ask a question no
  // agreement answers.
  expect([...studioEntitlementSchema.options].sort()).toEqual([
    "context-menu-insights",
    "copilot",
    "embed",
    "map-overlays",
    "map-pois",
    "profile-insights",
    "publish",
    "video-export",
    "video-organization-modes",
    "white-label",
  ]);
});

test("the entitlement vocabulary is the contract's, member for member", () => {
  // The platform answers these names and the studio gates on them, so a name only one side
  // spells is a gate that never opens. The schema is built from a record the contract's enum
  // keys, which fails `tsc` at its declaration; this holds the published type to the same.
  expectTypeOf<StudioEntitlement>().toEqualTypeOf<RestStudioEntitlement>();
});

test("no entitlement names a tier", () => {
  // The rule behind the list above, stated so a name added later is held to it too. A gate
  // that asked for a tier would ask the host for something its agreement does not state.
  const tiers = ["basic", "enterprise", "free", "organization", "premium", "pro", "team"];

  for (const option of studioEntitlementSchema.options) {
    expect(tiers).not.toContain(option);
  }
});

test("a withheld entitlement is refused by its name, stating the fact only", () => {
  // One sentence for every gate: the refusal names what the viewer seam answered false for, so
  // a developer reading it knows which entitlement to look up, and it carries no call to action
  // because an agent relays it to the host's end user.
  expect(entitlementWithheld("embed")).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the embed entitlement in the scope in view",
    ok: false,
  });
});

test("a withheld entitlement names no agreement, since the seam cannot tell why it is withheld", () => {
  // A read refused for a key that does not reach the studio, a read that failed, a role that
  // withholds the feature, a key the organization's safety rules narrow and an agreement that
  // does not cover it all answer false here. A sentence naming an agreement would be false for
  // all but the last, and an agent relays it.
  for (const entitlement of studioEntitlementSchema.options) {
    expect(entitlementWithheld(entitlement).error, entitlement).not.toMatch(/agreement/i);
    expect(entitlementWithheld(entitlement).error, entitlement).toContain(entitlement);
  }
});

test("a withheld overlay entitlement says the overlays are not drawn, and not why", () => {
  // Under a publishable key the answer lists `map-overlays` only where the organization's overlay
  // allowlist admits an overlay beyond the points of interest, so a licensee whose agreement
  // includes Map Studio can still be refused here. The seam answers a boolean, so the refusal
  // names the entitlement and what is withheld, and asserts nothing of the agreement, the
  // allowlist or the membership: a member whose lookup has not landed, a key whose allowlist
  // admits no overlay, and an embed's viewer its host did not grant are refused the same way.
  expect(entitlementWithheld("map-overlays")).toEqual({
    code: "upgrade-required",
    error:
      "the viewer does not hold the map-overlays entitlement: the overlays are not drawn for this viewer in the scope in view",
    ok: false,
  });
});

test("an entitlement answers the PERSON, never the resource", () => {
  // The seam takes a name and nothing else (no id, no organization), so it cannot express a
  // per-RESOURCE fact even if a gate wanted one. That is deliberate and it is load-bearing:
  // `copilot`, `context-menu-insights`, `profile-insights` and `video-organization-modes` all
  // mean "this reader may reach this surface", and a gate that quietly started answering
  // "...for this itinerary" would change what all four mean at once.
  //
  // It is stated here because a scope rule elsewhere LOOKS like an entitlement (a personal
  // itinerary produces no published output), and folding it in here is the tempting
  // simplification. It does not belong: that rule is about the RESOURCE, and the
  // surfaces read it through `ctx.scope`, which takes the organization the question is about.
  const viewer: StudioViewer = {
    ...createStaticViewer(),
    hasEntitlement: (entitlement) => entitlement === "video-export",
  };

  expect(viewer.hasEntitlement("video-export")).toBe(true);
  // The signature is (name) => boolean. There is no second argument to carry a resource, which
  // is the whole of the assertion: the type is what stops the meaning from drifting.
  expect(viewer.hasEntitlement.length).toBe(1);
});

test("the memory viewer reads back what a surface wrote", () => {
  // The whole point of it. The static viewer drops the write and the panel silently does
  // nothing; this one holds it, so the radio moves and the profile re-renders in miles.
  const viewer = createMemoryViewer();

  viewer.setPreferences({ length: "imperial" });

  expect(viewer.getPreferences()).toEqual({ length: "imperial" });
});

test("a partial write folds onto what is already held", () => {
  // The seam's contract: a surface changing the length system says only that. A replace
  // would clear the other four every time somebody touched one control.
  const viewer = createMemoryViewer({ language: "fr", length: "metric" });

  viewer.setPreferences({ slope: "percentage" });

  expect(viewer.getPreferences()).toEqual({
    language: "fr",
    length: "metric",
    slope: "percentage",
  });
});

test("the memory viewer starts from what it was seeded with", () => {
  // Where a host puts the language it already resolved for the rest of its page, so the
  // studio does not render in English beside a French chrome for one frame.
  expect(createMemoryViewer({ language: "fr" }).getPreferences()).toEqual({ language: "fr" });
});

test("a write notifies every subscriber, and unsubscribing actually stops it", () => {
  // `subscribe` is useSyncExternalStore's signature, so a component gating on preferences
  // re-renders off this. A no-op unsubscribe would leak a listener per mount.
  const viewer = createMemoryViewer();
  let notified = 0;
  const unsubscribe = viewer.subscribe(() => {
    notified += 1;
  });

  viewer.setPreferences({ length: "imperial" });
  expect(notified).toBe(1);

  unsubscribe();
  viewer.setPreferences({ length: "metric" });
  expect(notified).toBe(1);
});

test("remembering a preference does not widen a single entitlement", () => {
  // "I can remember your units" is not "you may reach the gated surfaces". A convenience
  // default that granted both is the wrong thing to reach for by accident, which is why
  // this viewer refuses exactly as the static one does.
  const viewer = createMemoryViewer({ length: "imperial" });

  expect(viewer.hasEntitlement("copilot")).toBe(false);
  expect(viewer.hasEntitlement("video-export")).toBe(false);
  expect(viewer.getUserId()).toBeNull();
  expect(viewer.getItineraryLimit()).toBeNull();
});

test("an override still wins over the remembered state", () => {
  // The shape a demo reaches for: preferences that work, plus the one grant it means to make.
  const viewer: StudioViewer = createMemoryViewer(
    { length: "imperial" },
    { hasEntitlement: (entitlement) => entitlement === "white-label" },
  );

  expect(viewer.hasEntitlement("white-label")).toBe(true);
  expect(viewer.hasEntitlement("copilot")).toBe(false);
  expect(viewer.getPreferences()).toEqual({ length: "imperial" });
});

test("the static viewer is untouched: it is still the documented null object", () => {
  // `bus/rules/types.ts` names "a viewer built by createStaticViewer drops it" as the
  // contract for setPreferences. The memory viewer beside it must not quietly make the
  // one that does not remember start remembering.
  const viewer = createStaticViewer();

  viewer.setPreferences({ length: "imperial" });

  expect(viewer.getPreferences()).toBeNull();
});

test("a preference stated as undefined is a preference not stated, and the held one stays", () => {
  // A surface forwards the values it may not have. A key present with no value says nothing,
  // so it clears nothing the viewer already chose.
  const viewer = createMemoryViewer({ language: "fr", length: "imperial" });

  viewer.setPreferences({ length: undefined, slope: "percentage" });

  expect(viewer.getPreferences()).toEqual({
    language: "fr",
    length: "imperial",
    slope: "percentage",
  });
  expect(viewer.getPreferences()?.length).toBe("imperial");
});

test("a write that changes nothing tells nobody, and the preferences are the same object", () => {
  // A subscriber compares by identity, as a store hook does: an equal object handed over as a
  // new one is a change it renders for.
  const viewer = createMemoryViewer({ length: "imperial" });
  const held = viewer.getPreferences();
  const listener = vi.fn();
  viewer.subscribe(listener);

  viewer.setPreferences({});
  viewer.setPreferences({ length: "imperial" });
  viewer.setPreferences({ language: undefined, length: undefined });

  expect(listener).not.toHaveBeenCalled();
  expect(viewer.getPreferences()).toBe(held);

  viewer.setPreferences({ length: "metric" });

  expect(listener).toHaveBeenCalledTimes(1);
  expect(viewer.getPreferences()).toEqual({ length: "metric" });
  expect(viewer.getPreferences()).not.toBe(held);
});

test("a subscriber that throws stops neither the write nor the subscribers after it", () => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  try {
    const fault = new Error("the listener broke");
    const viewer = createMemoryViewer();
    const after = vi.fn();
    viewer.subscribe(() => {
      throw fault;
    });
    viewer.subscribe(after);

    expect(() => viewer.setPreferences({ length: "imperial" })).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(viewer.getPreferences()).toEqual({ length: "imperial" });
    // The fault reaches the program apart, as an uncaught error on a microtask.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("the memory viewer holds every preference the seam declares", () => {
  // Every member, stated: a member the seam gains fails this literal to compile, and then
  // fails the read until the fold carries it.
  const every: Required<ViewerPreferences> = {
    language: "fr",
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
    temperature: "fahrenheit",
  };
  const viewer = createMemoryViewer();

  viewer.setPreferences(every);

  expect(viewer.getPreferences()).toEqual(every);
});

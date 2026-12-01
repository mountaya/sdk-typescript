import { describe, expect, expectTypeOf, test, vi } from "vite-plus/test";

import type { Membership } from "@mountaya/client/admin";

import {
  createPlatformViewer,
  type PlatformAnswerReader,
  type PlatformMembership,
  type PlatformScopeAnswer,
} from "./platformViewer.js";
import { createMemoryViewer, type StudioEntitlement } from "./viewer.js";

/**
 * The viewer built from what Mountaya answers: a feature is held exactly where the answer for the
 * scope in view lists it, a ceiling is exactly the number the answer states, and nothing is read
 * from anything else.
 */

/** A reader whose answer a case moves, telling its listeners at each write. */
interface HeldAnswer<T> extends PlatformAnswerReader<T> {
  /** How many listeners are registered now. */
  readonly listeners: () => number;
  /** Replaces the answer and tells every listener. */
  readonly write: (next: T) => void;
}

const held = <T>(initial: T): HeldAnswer<T> => {
  let current = initial;
  const listeners = new Set<() => void>();

  return {
    listeners: () => listeners.size,
    read: () => current,
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => {
        listeners.delete(onChange);
      };
    },
    write: (next) => {
      current = next;
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
};

/** The organizations the cases are members of, and the shared root a host spells as personal. */
const STUDIO_ORG = "8f14e45f-ceea-467a-9575-3f1b1a2d9c47";
const PLAIN_ORG = "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b";
const PENDING_ORG = "3b1f9c02-6d4e-4a87-b5c1-70e2af3d8916";
const ROOT_ORG = "00000000-0000-0000-0000-00000000aaaa";

/** What Mountaya answers a contributor of an organization whose agreement includes Map Studio. */
const studioMember: PlatformMembership = {
  itinerary_limit: null,
  organization_id: STUDIO_ORG,
  studio_entitlements: [
    "context-menu-insights",
    "copilot",
    "embed",
    "map-overlays",
    "map-pois",
    "profile-insights",
    "video-export",
    "video-organization-modes",
  ],
};

/** What Mountaya answers a member of an organization without Map Studio. */
const plainMember: PlatformMembership = {
  itinerary_limit: null,
  organization_id: PLAIN_ORG,
  studio_entitlements: ["map-pois"],
};

/**
 * What Mountaya answers for an invitation not answered yet: nothing, whatever the organization
 * holds. The membership is listed and the viewer reads it like any other.
 */
const pendingMember: PlatformMembership = {
  itinerary_limit: null,
  organization_id: PENDING_ORG,
  studio_entitlements: [],
};

/** What Mountaya answers for the reader's own space. */
const personal: PlatformScopeAnswer = {
  itinerary_limit: 3,
  studio_entitlements: ["map-pois", "profile-insights"],
};

/** Every answer a case moves, and the viewer built over them. */
const setup = ({
  isPersonalScope,
  memberships,
  personalSpace,
  scope = STUDIO_ORG,
}: {
  readonly isPersonalScope?: ((organizationId: string | null | undefined) => boolean) | undefined;
  readonly memberships?: readonly PlatformMembership[] | undefined;
  readonly personalSpace?: PlatformScopeAnswer | "not stated" | undefined;
  readonly scope?: string | null | undefined;
} = {}) => {
  const answers = {
    memberships: held<readonly PlatformMembership[] | undefined>(memberships),
    personalSpace: held<PlatformScopeAnswer | undefined>(
      personalSpace === "not stated" ? undefined : personalSpace,
    ),
    scope: held<string | null | undefined>(scope),
  };
  const host = createMemoryViewer({ length: "metric" }, { getUserId: () => "user-1" });
  const viewer = createPlatformViewer({
    isPersonalScope,
    memberships: answers.memberships,
    personalSpace: personalSpace === "not stated" ? undefined : answers.personalSpace,
    scope: answers.scope,
    viewer: host,
  });

  return { answers, host, viewer };
};

/** Every entitlement the viewer answers true for, in the vocabulary's order. */
const heldBy = (viewer: { hasEntitlement: (entitlement: StudioEntitlement) => boolean }) =>
  (
    [
      "context-menu-insights",
      "copilot",
      "embed",
      "map-overlays",
      "map-pois",
      "profile-insights",
      "video-export",
      "video-organization-modes",
      "white-label",
    ] as const
  ).filter((entitlement) => viewer.hasEntitlement(entitlement));

describe("createPlatformViewer", () => {
  test("holds nothing and states no ceiling while the memberships have not landed", () => {
    // Unsettled is refused, which is the safe direction for a gate, and states no ceiling, which
    // is the safe direction for a cap: the platform's own refusal still stands behind both.
    const { viewer } = setup({ memberships: undefined });

    expect(heldBy(viewer)).toEqual([]);
    expect(viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();
  });

  test("holds exactly what the answer for the scope in view lists once it lands", () => {
    const { answers, viewer } = setup({ memberships: undefined });

    answers.memberships.write([studioMember, plainMember]);

    expect(heldBy(viewer)).toEqual(studioMember.studio_entitlements);
    // `white-label` is not in the answer, so it is not held: the viewer adds nothing.
    expect(viewer.hasEntitlement("white-label")).toBe(false);
  });

  test("follows the scope in view, and reads nothing of another scope's answer", () => {
    const { answers, viewer } = setup({ memberships: [studioMember, plainMember] });

    answers.scope.write(PLAIN_ORG);

    expect(heldBy(viewer)).toEqual(["map-pois"]);
    expect(viewer.hasEntitlement("map-overlays")).toBe(false);
  });

  test("holds nothing in an organization the memberships do not list", () => {
    const { viewer } = setup({
      memberships: [studioMember],
      scope: "11111111-2222-3333-4444-555555555555",
    });

    expect(heldBy(viewer)).toEqual([]);
    expect(viewer.getItineraryLimit("11111111-2222-3333-4444-555555555555")).toBeNull();
  });

  test("holds nothing in an organization whose invitation is pending", () => {
    // Mountaya answers a pending membership with no feature, and the viewer reads it as it is
    // answered: there is no status rule here to keep in step with the server's.
    const { viewer } = setup({ memberships: [studioMember, pendingMember], scope: PENDING_ORG });

    expect(heldBy(viewer)).toEqual([]);
  });

  test("reads the personal space from the answer a host injects", () => {
    const { viewer } = setup({ memberships: [studioMember], personalSpace: personal, scope: null });

    expect(heldBy(viewer)).toEqual(["map-pois", "profile-insights"]);
    expect(viewer.getItineraryLimit(null)).toBe(3);
  });

  test("holds nothing in the personal space when the host injects no answer for it", () => {
    // A publishable key never reaches the personal space, so a licensee states no reader and
    // the personal space withholds everything, its points of interest included.
    const { viewer } = setup({
      memberships: [studioMember],
      personalSpace: "not stated",
      scope: null,
    });

    expect(heldBy(viewer)).toEqual([]);
    expect(viewer.getItineraryLimit(null)).toBeNull();
    expect(viewer.getItineraryLimit()).toBeNull();
  });

  test("holds nothing in the personal space while its injected answer has not landed", () => {
    const { answers, viewer } = setup({ memberships: [studioMember], scope: null });

    expect(heldBy(viewer)).toEqual([]);

    answers.personalSpace.write(personal);

    expect(viewer.hasEntitlement("map-pois")).toBe(true);
  });

  test("reads every spelling of the personal space through the host's predicate", () => {
    const { viewer } = setup({
      isPersonalScope: (organizationId) =>
        organizationId === null || organizationId === undefined || organizationId === ROOT_ORG,
      memberships: [studioMember],
      personalSpace: personal,
      scope: ROOT_ORG,
    });

    expect(heldBy(viewer)).toEqual(["map-pois", "profile-insights"]);
    expect(viewer.getItineraryLimit(ROOT_ORG)).toBe(3);
    expect(viewer.getItineraryLimit(undefined)).toBe(3);
    // The empty string is a record whose owner is still in flight, read as the personal space.
    expect(viewer.getItineraryLimit("")).toBe(3);
  });

  test("states the ceiling of the scope it is asked about: a number, or null for none", () => {
    const capped: PlatformMembership = { ...plainMember, itinerary_limit: 25 };
    const { viewer } = setup({ memberships: [studioMember, capped], personalSpace: personal });

    expect(viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();
    expect(viewer.getItineraryLimit(PLAIN_ORG)).toBe(25);
    expect(viewer.getItineraryLimit(null)).toBe(3);
    // A ceiling of zero is a number, and a gate refuses over it.
    const { viewer: none } = setup({ memberships: [{ ...plainMember, itinerary_limit: 0 }] });
    expect(none.getItineraryLimit(PLAIN_ORG)).toBe(0);
  });

  test("answers who the person is and their preferences from the host's viewer", () => {
    const { host, viewer } = setup();

    expect(viewer.getUserId()).toBe("user-1");
    expect(viewer.getPreferences()).toEqual({ length: "metric" });

    viewer.setPreferences({ length: "imperial" });

    expect(host.getPreferences()).toEqual({ length: "imperial" });
    expect(viewer.getPreferences()).toEqual({ length: "imperial" });
  });

  test("tells a subscriber when the memberships, the personal space or the host's viewer change", () => {
    const { answers, viewer } = setup({ memberships: undefined });
    const onChange = vi.fn();
    viewer.subscribe(onChange);

    answers.memberships.write([studioMember]);
    expect(onChange).toHaveBeenCalledTimes(1);

    answers.personalSpace.write(personal);
    expect(onChange).toHaveBeenCalledTimes(2);

    viewer.setPreferences({ pace: "per-distance" });
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  test("tells a subscriber when the scope in view moves, and only then", () => {
    const { answers, viewer } = setup({ memberships: [studioMember, plainMember] });
    const onChange = vi.fn(() => viewer.hasEntitlement("map-overlays"));
    viewer.subscribe(onChange);

    // A scope reader that fires with the same scope, as a URL does at every camera move.
    answers.scope.write(STUDIO_ORG);
    expect(onChange).not.toHaveBeenCalled();

    answers.scope.write(PLAIN_ORG);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveLastReturnedWith(false);

    answers.scope.write(STUDIO_ORG);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveLastReturnedWith(true);
  });

  test("reads two spellings of the personal space as one scope, so moving between them tells nobody", () => {
    const { answers, viewer } = setup({
      isPersonalScope: (organizationId) =>
        organizationId === null || organizationId === undefined || organizationId === ROOT_ORG,
      memberships: [studioMember],
      personalSpace: personal,
      scope: null,
    });
    const onChange = vi.fn();
    viewer.subscribe(onChange);

    answers.scope.write(ROOT_ORG);
    answers.scope.write(undefined);
    answers.scope.write("");
    expect(onChange).not.toHaveBeenCalled();

    answers.scope.write(STUDIO_ORG);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test("releases every subscription it made", () => {
    const { answers, viewer } = setup({ memberships: [studioMember] });
    const onChange = vi.fn();

    const release = viewer.subscribe(onChange);
    expect(answers.memberships.listeners()).toBe(1);
    expect(answers.personalSpace.listeners()).toBe(1);
    expect(answers.scope.listeners()).toBe(1);

    release();
    expect(answers.memberships.listeners()).toBe(0);
    expect(answers.personalSpace.listeners()).toBe(0);
    expect(answers.scope.listeners()).toBe(0);

    answers.memberships.write([plainMember]);
    answers.scope.write(PLAIN_ORG);
    viewer.setPreferences({ length: "imperial" });
    expect(onChange).not.toHaveBeenCalled();
  });

  test("subscribes to no personal space when the host states none", () => {
    const { answers, viewer } = setup({ personalSpace: "not stated" });

    viewer.subscribe(() => {});

    expect(answers.personalSpace.listeners()).toBe(0);
  });

  test("reads a membership exactly as the client returns it", () => {
    // The wire's `Membership` is a `PlatformMembership` as received, so a host hands the client's
    // answer over with nothing mapped. A field the contract renames fails here.
    expectTypeOf<Membership>().toExtend<PlatformMembership>();
    expectTypeOf<Membership["organization_id"]>().toEqualTypeOf<
      PlatformMembership["organization_id"]
    >();
    expectTypeOf<Membership["studio_entitlements"][number]>().toEqualTypeOf<
      PlatformScopeAnswer["studio_entitlements"][number]
    >();

    const received: Membership = {
      joined_at: new Date("2026-01-14T09:20:11Z"),
      organization_capabilities: ["studio-online"],
      organization_id: STUDIO_ORG,
      organization_name: "Compagnie des Guides",
      role: "contributor",
      studio_entitlements: ["map-overlays", "map-pois"],
      user_id: "9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d",
    };
    const { viewer } = setup({ memberships: [received] });

    expect(heldBy(viewer)).toEqual(["map-overlays", "map-pois"]);
    // A membership states no ceiling: an organization's is the platform's refusal to meet.
    expect(viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();
  });
});

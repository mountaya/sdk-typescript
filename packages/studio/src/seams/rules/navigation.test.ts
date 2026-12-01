import { describe, expect, test } from "vite-plus/test";

import { AGENT_PANEL_SEARCH_KEYS, MAP_STATE_SEARCH_KEYS } from "../../search/rules/params.js";
import {
  inertNavigationBlocker,
  inertNavigationHold,
  isStudioOwnNavigation,
  type StudioNavigationAttempt,
  type StudioNavigationTarget,
} from "./navigation.js";

/**
 * The navigation blocker a host with no router gets: nothing is ever held, so a studio mounted
 * in a page that cannot intercept a navigation behaves as one that was asked nothing.
 */

test("inertNavigationBlocker never asks whether to block, and answers the one inert hold", () => {
  const asked: StudioNavigationAttempt[] = [];
  const shouldBlock = (attempt: StudioNavigationAttempt): boolean => {
    asked.push(attempt);

    return true;
  };

  const hold = inertNavigationBlocker(shouldBlock);

  expect(hold).toBe(inertNavigationHold);
  expect(inertNavigationBlocker(() => false)).toBe(inertNavigationHold);
  expect(asked).toEqual([]);
});

test("inertNavigationHold holds nothing, and its proceed and its reset change nothing", () => {
  expect(inertNavigationHold.blocked).toBe(false);

  expect(inertNavigationHold.proceed()).toBeUndefined();
  expect(inertNavigationHold.reset()).toBeUndefined();
  inertNavigationHold.reset();
  inertNavigationHold.proceed();

  expect(inertNavigationHold.blocked).toBe(false);
});

/** onRoute is a location on one route with `search` as its search record. */
const onRoute = (
  search: Readonly<Record<string, unknown>>,
  pathname = "/studio/itin-1",
): StudioNavigationTarget => ({ pathname, search });

describe("isStudioOwnNavigation", () => {
  test.each([...MAP_STATE_SEARCH_KEYS, ...AGENT_PANEL_SEARCH_KEYS])(
    "reads a same-route change of %s alone as the studio's own write",
    (key) => {
      expect(
        isStudioOwnNavigation({ current: onRoute({}), next: onRoute({ [key]: "value" }) }),
      ).toBe(true);
      expect(
        isStudioOwnNavigation({ current: onRoute({ [key]: "value" }), next: onRoute({}) }),
      ).toBe(true);
      expect(
        isStudioOwnNavigation({ current: onRoute({ [key]: "a" }), next: onRoute({ [key]: "b" }) }),
      ).toBe(true);
    },
  );

  test("reads a navigation that changes nothing as no departure", () => {
    expect(
      isStudioOwnNavigation({
        current: onRoute({ itinerary_id: "a" }),
        next: onRoute({ itinerary_id: "a" }),
      }),
    ).toBe(true);
    expect(isStudioOwnNavigation({ current: onRoute({}), next: onRoute({}) })).toBe(true);
  });

  test("reads a changed content key as a departure, with a mirrored key beside it or not", () => {
    expect(
      isStudioOwnNavigation({ current: onRoute({}), next: onRoute({ itinerary_id: "a" }) }),
    ).toBe(false);
    expect(
      isStudioOwnNavigation({
        current: onRoute({ itinerary_id: "a", threads: "t" }),
        next: onRoute({ itinerary_id: "b", threads: "t:run" }),
      }),
    ).toBe(false);
    expect(isStudioOwnNavigation({ current: onRoute({ filter: "x" }), next: onRoute({}) })).toBe(
      false,
    );
  });

  test("reads a changed pathname as a departure whatever the search holds", () => {
    expect(isStudioOwnNavigation({ current: onRoute({}), next: onRoute({}, "/studio") })).toBe(
      false,
    );
    expect(
      isStudioOwnNavigation({
        current: onRoute({ threads: "t" }),
        next: onRoute({ threads: "t" }, "/studio/itin-2"),
      }),
    ).toBe(false);
  });

  test("reads a content key that holds the same list or the same record as unchanged", () => {
    // A router that parses the search on every navigation answers a new array for a repeated
    // key and a new object for a nested one, equal to the last and never identical to it.
    expect(
      isStudioOwnNavigation({
        current: onRoute({ collections: ["a", "b"], overlay: "snow" }),
        next: onRoute({ collections: ["a", "b"], overlay: "wind" }),
      }),
    ).toBe(true);
    expect(
      isStudioOwnNavigation({
        current: onRoute({ filter: { activity: "hiking", tags: ["alpine"] } }),
        next: onRoute({ filter: { activity: "hiking", tags: ["alpine"] }, terrain: "topo" }),
      }),
    ).toBe(true);
  });

  test("reads a content key whose list or record differs as a departure", () => {
    const leaves = (current: unknown, next: unknown): boolean =>
      !isStudioOwnNavigation({
        current: onRoute({ filter: current }),
        next: onRoute({ filter: next }),
      });

    expect(leaves(["a", "b"], ["a", "c"])).toBe(true);
    expect(leaves(["a", "b"], ["a"])).toBe(true);
    expect(leaves(["a", "b"], ["b", "a"])).toBe(true);
    expect(leaves({ activity: "hiking" }, { activity: "cycling" })).toBe(true);
    expect(leaves({ activity: "hiking" }, { activity: "hiking", tags: [] })).toBe(true);
    expect(leaves({ activity: "hiking" }, { sport: "hiking" })).toBe(true);
    // A list is no record with the same members, and a value is no list of itself.
    expect(leaves(["a"], { 0: "a" })).toBe(true);
    expect(leaves("a", ["a"])).toBe(true);
    expect(leaves(null, {})).toBe(true);
  });

  test("reads an instance of a class by identity, so two that differ are a departure", () => {
    // A router that validates its search may hand a `Date` or a `Set`. Neither keeps what it
    // holds in members a walk of its own keys sees, so two of them walk as two empty records.
    const leaves = (current: unknown, next: unknown): boolean =>
      !isStudioOwnNavigation({
        current: onRoute({ filter: current }),
        next: onRoute({ filter: next }),
      });
    const instant = new Date(0);

    expect(leaves(new Date(0), new Date(86_400_000))).toBe(true);
    expect(leaves(new Set(["a"]), new Set(["b"]))).toBe(true);
    expect(leaves({ since: new Date(0) }, { since: new Date(86_400_000) })).toBe(true);
    expect(leaves([new Map([["a", 1]])], [new Map([["a", 2]])])).toBe(true);
    // One object on both sides is one value, inside a list or a record as at the top.
    expect(leaves(instant, instant)).toBe(false);
    expect(leaves({ since: instant }, { since: instant })).toBe(false);
  });

  test("reads a member the way it reads a key: by Object.is, and an undefined one as absent", () => {
    const leaves = (current: unknown, next: unknown): boolean =>
      !isStudioOwnNavigation({
        current: onRoute({ filter: current }),
        next: onRoute({ filter: next }),
      });

    expect(leaves(Number.NaN, Number.NaN)).toBe(false);
    expect(leaves({ distance: Number.NaN }, { distance: Number.NaN })).toBe(false);
    // The top level reads a key stated as undefined and a key left out as one statement, and so
    // does a record one level down.
    expect(
      isStudioOwnNavigation({ current: onRoute({ filter: undefined }), next: onRoute({}) }),
    ).toBe(true);
    expect(leaves({ activity: "hiking", tags: undefined }, { activity: "hiking" })).toBe(false);
    expect(leaves({ activity: "hiking" }, { activity: "hiking", tags: undefined })).toBe(false);
    // A list states its length, so a slot left undefined is a member like any other.
    expect(leaves(["a", undefined], ["a"])).toBe(true);
  });

  test("reads an inherited name as a key like any other", () => {
    // `constructor` is no mirrored key, and a record that spells it changed is a departure.
    expect(
      isStudioOwnNavigation({ current: onRoute({}), next: onRoute({ constructor: "x" }) }),
    ).toBe(false);
  });
});

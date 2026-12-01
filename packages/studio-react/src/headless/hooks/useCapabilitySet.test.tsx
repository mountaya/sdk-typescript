// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import type { ToolCapability } from "@mountaya/studio";

import { useCapabilitySet } from "./useCapabilitySet.js";

afterEach(cleanup);

/** The members of a set in sorted order, which is how a case compares what a studio grants. */
const membersOf = (grants: ReadonlySet<ToolCapability>): string[] => [...grants].sort();

test("a studio that states no capabilities grants none", () => {
  const { result } = renderHook(() => useCapabilitySet(undefined));

  expect(membersOf(result.current)).toEqual([]);
});

test("a fresh array with the same members hands back the same set", () => {
  // What a host that derives its grants per render hands over: another array, the same members
  // in any order. A new set each time would re-render every action hook over nothing.
  const { rerender, result } = renderHook(
    ({ stated }: { stated: readonly ToolCapability[] }) => useCapabilitySet(stated),
    { initialProps: { stated: ["share", "editor"] } },
  );
  const first = result.current;
  expect(membersOf(first)).toEqual(["editor", "share"]);

  rerender({ stated: ["editor", "share"] });
  expect(result.current).toBe(first);

  rerender({ stated: ["editor"] });
  expect(result.current).not.toBe(first);
  expect(membersOf(result.current)).toEqual(["editor"]);
});

test("a collection mutated in place is followed from the next render", () => {
  const stated = new Set<ToolCapability>(["share"]);
  const { rerender, result } = renderHook(() => useCapabilitySet(stated));
  expect(membersOf(result.current)).toEqual(["share"]);

  stated.add("editor");
  rerender();
  expect(membersOf(result.current)).toEqual(["editor", "share"]);
});

test("an iterator is read once, and its members are held while the same object is handed", () => {
  // An iterator yields its members once: a second spread of it finds none, and a studio that
  // read it again on its second render would grant nothing from then on.
  const once = new Set<ToolCapability>(["share", "editor"]).values();
  const { rerender, result } = renderHook(() => useCapabilitySet(once));
  const first = result.current;
  expect(membersOf(first)).toEqual(["editor", "share"]);

  rerender();
  expect(result.current).toBe(first);
  expect([...once]).toEqual([]);
});

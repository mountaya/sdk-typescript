// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { useShallowSelector } from "./useShallowSelector.js";

/**
 * The selector wrapper that lets a selector allocate: it answers the previous result while the
 * new one holds the same members, so a store read through it re-renders on a change alone.
 *
 * `useUiStoreShallow.test.tsx` holds it under the studio's store. These cases hold the wrapper
 * itself: each shape a selector answers, and the selector it is handed changing between renders.
 */

afterEach(cleanup);

/** The wrapped selector for a selector over a plain state, as one render hands it back. */
const wrapped = <TState, TSlice>(selector: (state: TState) => TSlice) =>
  renderHook((current: (state: TState) => TSlice) => useShallowSelector(current), {
    initialProps: selector,
  });

describe("useShallowSelector", () => {
  it("answers the first result as the selector built it", () => {
    const hook = wrapped((state: { a: number }) => ({ doubled: state.a * 2 }));

    expect(hook.result.current({ a: 2 })).toEqual({ doubled: 4 });
  });

  it("keeps the identity of an object whose members are the same", () => {
    const hook = wrapped((state: { a: number; b: number }) => ({ a: state.a }));
    const first = hook.result.current({ a: 1, b: 1 });

    expect(hook.result.current({ a: 1, b: 2 })).toBe(first);
    expect(hook.result.current({ a: 2, b: 2 })).toEqual({ a: 2 });
    expect(hook.result.current({ a: 2, b: 2 })).not.toBe(first);
  });

  it("keeps the identity of an array of equal members, and answers a new one when a member moves", () => {
    const hook = wrapped((state: { ids: string[] }) => state.ids.map((id) => id));
    const first = hook.result.current({ ids: ["a", "b"] });

    expect(hook.result.current({ ids: ["a", "b"] })).toBe(first);
    expect(hook.result.current({ ids: ["b", "a"] })).toEqual(["b", "a"]);
    expect(hook.result.current({ ids: ["b", "a"] })).not.toBe(first);
    expect(hook.result.current({ ids: ["a"] })).toEqual(["a"]);
  });

  it("tells an array from an object with the same keys", () => {
    const hook = wrapped((state: { asArray: boolean }): unknown =>
      state.asArray ? ["x"] : { 0: "x" },
    );
    const array = hook.result.current({ asArray: true });

    expect(hook.result.current({ asArray: false })).not.toBe(array);
    expect(hook.result.current({ asArray: false })).toEqual({ 0: "x" });
  });

  it("keeps a Map of equal entries and a Set of equal members, by their contents", () => {
    const maps = wrapped((state: { pairs: [string, number][] }) => new Map(state.pairs));
    const firstMap = maps.result.current({ pairs: [["a", 1]] });
    expect(maps.result.current({ pairs: [["a", 1]] })).toBe(firstMap);
    expect(maps.result.current({ pairs: [["a", 2]] })).not.toBe(firstMap);
    expect(maps.result.current({ pairs: [["b", 2]] }).get("b")).toBe(2);

    const sets = wrapped((state: { members: string[] }) => new Set(state.members));
    const firstSet = sets.result.current({ members: ["a", "b"] });
    expect(sets.result.current({ members: ["b", "a"] })).toBe(firstSet);
    // As many members and another one among them.
    expect(sets.result.current({ members: ["a", "c"] })).not.toBe(firstSet);
    expect(sets.result.current({ members: ["a"] })).toEqual(new Set(["a"]));
  });

  it("never reads a Map as equal to a Set or to a plain object of the same size", () => {
    const hook = wrapped((state: { kind: "map" | "object" | "set" }): unknown => {
      if (state.kind === "map") {
        return new Map();
      }

      return state.kind === "set" ? new Set() : {};
    });
    const map = hook.result.current({ kind: "map" });
    const set = hook.result.current({ kind: "set" });
    const object = hook.result.current({ kind: "object" });

    expect(set).toBeInstanceOf(Set);
    expect(object).not.toBe(set);
    expect(object).not.toBe(map);
    expect(object).toEqual({});
  });

  it("keeps a Date of the same instant, and answers a new one for another", () => {
    const hook = wrapped((state: { at: number }) => new Date(state.at));
    const first = hook.result.current({ at: 1_000 });

    expect(hook.result.current({ at: 1_000 })).toBe(first);
    expect(hook.result.current({ at: 2_000 }).getTime()).toBe(2_000);
  });

  it("compares an instance of a class by identity alone", () => {
    // What a class holds is its own to compare: two instances with equal fields are two answers.
    class Held {
      constructor(readonly value: number) {}
    }
    const hook = wrapped((state: { value: number }) => new Held(state.value));
    const first = hook.result.current({ value: 1 });

    expect(hook.result.current({ value: 1 })).not.toBe(first);
  });

  it("passes a primitive and a null through", () => {
    const hook = wrapped((state: { value: number | null }) => state.value);

    expect(hook.result.current({ value: 3 })).toBe(3);
    expect(hook.result.current({ value: null })).toBeNull();
    expect(hook.result.current({ value: Number.NaN })).toBeNaN();
  });

  it("answers one function while the selector stands, and another once it changes", () => {
    const selector = (state: { a: number }) => ({ a: state.a });
    const hook = wrapped(selector);
    const first = hook.result.current;

    hook.rerender(selector);
    expect(hook.result.current).toBe(first);

    hook.rerender((state: { a: number }) => ({ a: state.a }));
    expect(hook.result.current).not.toBe(first);
  });

  it("carries the last result over a selector whose closure changed, where the members agree", () => {
    // An inline selector is a new function every render. What it answered last is still the
    // previous result, so a render that changes nothing it reads hands back the same object.
    const hook = wrapped((state: { a: number }) => ({ a: state.a, offset: 0 }));
    const first = hook.result.current({ a: 1 });

    hook.rerender((state: { a: number }) => ({ a: state.a, offset: 0 }));
    expect(hook.result.current({ a: 1 })).toBe(first);

    hook.rerender((state: { a: number }) => ({ a: state.a, offset: 5 }));
    expect(hook.result.current({ a: 1 })).toEqual({ a: 1, offset: 5 });
  });
});

// @vitest-environment happy-dom
// `act` from Testing Library rather than from React: it declares the act environment for the
// span of each call, and React's own, called outside one, warns on `console.error`.
import { act, renderHook } from "@testing-library/react";
import { type ReactNode, useRef } from "react";
import { expect, it, vi } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";
import { createUiStore, type UiStore } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useUiStoreShallow } from "./useUiStoreShallow.js";

/**
 * What a surface reading SEVERAL slots at once is entitled to assume.
 *
 * Every assertion here is a render COUNT, because that is the only thing this hook adds over
 * `useUiStore`: the selector may allocate, and the component must still sit still. The counts
 * come from a ref the hook body bumps, since `renderHook`'s own history counts commits rather
 * than render passes.
 */

const wrap = (store: ReturnType<typeof createUiStore>) => {
  const Wrapper = ({ children }: { readonly children: ReactNode }) => (
    <StudioProvider data={{ store: store }}>{children}</StudioProvider>
  );

  return Wrapper;
};

const countingRender = <T,>(
  selector: (state: UiStore) => T,
  store: ReturnType<typeof createUiStore>,
) =>
  renderHook(
    () => {
      const renders = useRef(0);
      renders.current += 1;

      return { renders, value: useUiStoreShallow(selector) };
    },
    { wrapper: wrap(store) },
  );

it("accepts a selector that allocates, which is the whole reason it exists", () => {
  // The same selector through `useUiStore` does not merely re-render often: React refuses it,
  // because the snapshot never settles. Pinned here from the other side: this is the wrapper
  // that makes the obvious multi-field read legal.
  const store = createUiStore();
  const { result } = countingRender(
    (state) => ({ driving: state.agentDriving, locating: state.locating }),
    store,
  );

  expect(result.current.value).toEqual({ driving: false, locating: false });
});

it("does not re-render on a write to a slot the selector never reads", () => {
  const store = createUiStore();
  const { result } = countingRender(
    (state) => ({ driving: state.agentDriving, locating: state.locating }),
    store,
  );
  const before = result.current.renders.current;

  act(() => store.setState({ openPanel: "layers" }));

  expect(result.current.renders.current).toBe(before);
});

it("does not re-render when a member is rewritten to the value it already had", () => {
  const store = createUiStore();
  const { result } = countingRender(
    (state) => ({ driving: state.agentDriving, locating: state.locating }),
    store,
  );
  const before = result.current.renders.current;

  act(() => store.setState({ locating: false }));

  expect(result.current.renders.current).toBe(before);
});

it("re-renders once when one member changes, and reports the new value", () => {
  const store = createUiStore();
  const { result } = countingRender(
    (state) => ({ driving: state.agentDriving, locating: state.locating }),
    store,
  );
  const before = result.current.renders.current;

  act(() => store.setState({ locating: true }));

  expect(result.current.renders.current).toBe(before + 1);
  expect(result.current.value).toEqual({ driving: false, locating: true });
});

it("compares one level deep, so a NESTED allocation is refused just as it is without this hook", () => {
  // The boundary, and the one that decides how a selector is written. Members are compared by
  // identity, so the store's own array (the same reference until a write replaces it) settles
  // immediately, while a selector that BUILDS a nested value never does. React then refuses the
  // snapshot outright rather than merely re-rendering often, which is the same refusal
  // `useUiStore` makes for a selector that allocates at the top level.
  //
  // Worth pinning because this hook reads like it makes allocation safe. It makes ONE level of
  // it safe.
  const store = createUiStore();
  const complaints: unknown[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((first: unknown) => {
    complaints.push(first);
  });

  try {
    countingRender((state) => ({ ids: state.activeEnrichments.map((slug) => slug) }), store);
    act(() => store.setState({ openPanel: "layers" }));
  } catch {
    // The runaway update IS the assertion; swallowing it keeps the rest of the file running.
  } finally {
    spy.mockRestore();
  }

  expect(
    complaints.some((line) =>
      /getSnapshot should be cached|Maximum update depth/.test(String(line)),
    ),
  ).toBe(true);
});

it("re-renders when a member appears or disappears rather than only when one changes", () => {
  // Two objects can agree on every key one of them has. Comparing key COUNT is what stops a
  // selector whose shape varies with the state from settling on a stale result.
  const store = createUiStore();
  const { result } = countingRender(
    (state) =>
      state.locating
        ? { driving: state.agentDriving, locating: true }
        : { driving: state.agentDriving },
    store,
  );
  const before = result.current.renders.current;

  act(() => store.setState({ locating: true }));

  expect(result.current.renders.current).toBe(before + 1);
  expect(result.current.value).toEqual({ driving: false, locating: true });
});

it("names the missing seam rather than reading an empty studio", () => {
  // The same refusal `useUiStore` makes, for the same reason: a multi-slot read against no
  // store is not an empty studio, it is a confident claim about one.
  const Reader = () => {
    useUiStoreShallow((state) => ({ driving: state.agentDriving }));

    return null;
  };

  expect(() => renderHook(() => Reader())).toThrow(MountayaElementsError);
});

it("answers a new Set, Map or Date when its members move, and the last one while they stand", () => {
  // A collection holds its members in no enumerable key, so a walk over own keys calls any two
  // of them equal and the first answer stands for the life of the hook.
  const store = createUiStore();
  const panels = countingRender((state) => new Set([state.openPanel]), store);
  const flags = countingRender((state) => new Map([["locating", state.locating]]), store);
  const stamps = countingRender((state) => new Date(state.locating ? 1_000 : 0), store);

  const firstPanels = panels.result.current.value;
  const firstFlags = flags.result.current.value;

  act(() => store.setState({ agentDriving: true }));

  // A write neither selector reads: the same collection, and no render.
  expect(panels.result.current.value).toBe(firstPanels);
  expect(flags.result.current.value).toBe(firstFlags);

  act(() => store.setState({ locating: true, openPanel: "layers" }));

  expect([...panels.result.current.value]).toEqual(["layers"]);
  expect([...flags.result.current.value]).toEqual([["locating", true]]);
  expect(stamps.result.current.value.getTime()).toBe(1_000);
});

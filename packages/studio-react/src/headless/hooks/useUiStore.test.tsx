// @vitest-environment happy-dom
import { act, render, renderHook, screen } from "@testing-library/react";
import { type ReactNode, useRef } from "react";
import { expect, it, vi } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";
import { createUiStore, type UiStore } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useUiStore, useUiStoreApi } from "./useUiStore.js";

/**
 * What a surface reading the studio's state is entitled to assume.
 *
 * The subscription itself is React's (`useSyncExternalStore`), so these assertions are not
 * about whether a notification arrives. They are about the two things a consumer builds on and
 * that no type can state: WHEN a read renders again, and what happens when the seam is absent.
 *
 * The selector is the whole performance contract of the studio's UI, and its rules are not
 * discoverable from the signature: a slot read is free, a shallow-memoised multi-field read is
 * cheap, and an allocating one does not merely cost frames: React refuses it outright. All
 * three are pinned below, because a consumer writing their own list against these hooks meets
 * exactly this and has nothing else to read.
 */

const wrap = (store: ReturnType<typeof createUiStore>) => {
  const Wrapper = ({ children }: { readonly children: ReactNode }) => (
    <StudioProvider data={{ store: store }}>{children}</StudioProvider>
  );

  return Wrapper;
};

/**
 * renders counts how many times the hook's component was rendered, which is the quantity every
 * assertion here is really about. `renderHook`'s own result history counts commits rather than
 * render passes, so the count lives in a ref the hook body bumps.
 */
const countingRender = <T,>(
  selector: (state: UiStore) => T,
  store: ReturnType<typeof createUiStore>,
) =>
  renderHook(
    () => {
      const renders = useRef(0);
      renders.current += 1;

      return { renders, value: useUiStore(selector) };
    },
    { wrapper: wrap(store) },
  );

it("re-renders on a write to the selected slot and not on a write elsewhere", () => {
  const store = createUiStore();
  const { result } = countingRender((state) => state.agentDriving, store);

  const before = result.current.renders.current;
  expect(result.current.value).toBe(false);

  act(() => store.setState({ locating: true }));
  expect(result.current.renders.current).toBe(before);

  act(() => store.setState({ agentDriving: true }));
  expect(result.current.renders.current).toBe(before + 1);
  expect(result.current.value).toBe(true);
});

it("does not re-render when a write leaves the selected slot at the same value", () => {
  // Equality is `Object.is` on the SLICE, not a diff of the state object: a store that
  // replaces its state wholesale on every write still leaves an unchanged slot alone.
  const store = createUiStore();
  const { result } = countingRender((state) => state.agentDriving, store);

  const before = result.current.renders.current;

  act(() => store.setState({ agentDriving: false }));

  expect(result.current.renders.current).toBe(before);
});

it("refuses a selector that allocates its result rather than re-rendering forever", () => {
  // A multi-field selector written the obvious way returns a fresh object per call, so
  // `useSyncExternalStore` sees a snapshot that never settles and rejects it: React's
  // documented "the result of getSnapshot should be cached" rule, which is the one thing this
  // hook does not and cannot paper over.
  //
  // Worth pinning because the failure is the OPPOSITE of what the cost suggests: a consumer
  // reasoning "this just re-renders a lot" would ship it. It does not run slowly; it does not
  // run. Every multi-field read needs the memoised wrapper the next test describes.
  const store = createUiStore();
  const complaints: unknown[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((first: unknown) => {
    complaints.push(first);
  });

  try {
    countingRender((state) => ({ driving: state.agentDriving, locating: state.locating }), store);
    act(() => store.setState({ openPanel: "layers" }));
  } catch {
    // The runaway update IS the assertion. Swallowing it here keeps the file's other tests
    // running; the console record below is what says the refusal was the expected one rather
    // than some unrelated crash.
  } finally {
    spy.mockRestore();
  }

  expect(complaints.some((line) => String(line).includes("getSnapshot should be cached"))).toBe(
    true,
  );
});

it("re-renders only on a member change when the selector memoises shallowly", () => {
  // `useUiStoreShallow` is this wrapper, published; it is restated here because the behaviour
  // a consumer depends on is the MEMOISATION, not the helper: hold the last result, return it
  // unchanged while the members match. Any wrapper with that property works, including a
  // consumer's own, which is what this spells out and the published hook cannot.
  const store = createUiStore();
  const previous = { current: null as { driving: boolean; locating: boolean } | null };
  const shallow = (state: UiStore) => {
    const next = { driving: state.agentDriving, locating: state.locating };
    const same =
      previous.current !== null &&
      previous.current.driving === next.driving &&
      previous.current.locating === next.locating;

    if (same && previous.current !== null) {
      return previous.current;
    }

    previous.current = next;

    return next;
  };

  const { result } = countingRender(shallow, store);
  const before = result.current.renders.current;

  act(() => store.setState({ openPanel: "layers" }));
  expect(result.current.renders.current).toBe(before);

  act(() => store.setState({ locating: true }));
  expect(result.current.renders.current).toBe(before + 1);
  expect(result.current.value).toEqual({ driving: false, locating: true });
});

it("follows the provider to a different store instance", () => {
  // A studio that swaps stores (an embed remounting with its own baseline) must not leave a
  // surface subscribed to the one it does not read.
  const first = createUiStore();
  const second = createUiStore();
  second.setState({ agentDriving: true });

  const Reader = () => (
    <span data-testid="driving">{String(useUiStore((s) => s.agentDriving))}</span>
  );

  const { rerender } = render(
    <StudioProvider data={{ store: first }}>
      <Reader />
    </StudioProvider>,
  );

  expect(screen.getByTestId("driving").textContent).toBe("false");

  rerender(
    <StudioProvider data={{ store: second }}>
      <Reader />
    </StudioProvider>,
  );

  expect(screen.getByTestId("driving").textContent).toBe("true");

  // And the old store does not reach it: a subscription left behind is the failure this test
  // exists for, and a stale value is indistinguishable from a correct one without it.
  act(() => first.setState({ agentDriving: false }));
  act(() => second.setState({ agentDriving: false }));

  expect(screen.getByTestId("driving").textContent).toBe("false");
});

it("hands back the same store instance the provider was given", () => {
  // The imperative read seam is only useful if it is the SAME object the bus mutates. A handle
  // that were a copy would let an overlay follow a store nothing writes to.
  const store = createUiStore();
  const { result } = renderHook(() => useUiStoreApi(), { wrapper: wrap(store) });

  expect(result.current).toBe(store);
});

it("names the missing seam rather than reading an empty studio", () => {
  // A read of state throws outside a provider. Permission has an empty answer, so the
  // permission hooks are inert there; state has none, and a surface that renders an empty
  // itinerary because nobody mounted a store has reported something false.
  const Reader = () => {
    useUiStore((state) => state.agentDriving);

    return null;
  };

  expect(() => render(<Reader />)).toThrow(MountayaElementsError);
  expect(() => render(<Reader />)).toThrow(
    "useUiStore needs the studio's store. Mount <MountayaStudioHost>, which creates one, or " +
      "<StudioProvider> carrying `data.store`; useStudioStore(store, selector, fallback) reads " +
      "a store you hold yourself.",
  );

  const Handle = () => {
    useUiStoreApi();

    return null;
  };

  expect(() => render(<Handle />)).toThrow(/useUiStoreApi needs the studio's store/);
});

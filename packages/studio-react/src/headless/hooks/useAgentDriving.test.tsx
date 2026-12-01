import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useAgentDriving } from "./useAgentDriving.js";

afterEach(cleanup);

const wrap = (store: UiStoreApi) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <StudioProvider data={{ store: store }}>{children}</StudioProvider>;
  };

test("reports the run lock, and follows it in both directions", () => {
  const store = createUiStore();
  const { result } = renderHook(() => useAgentDriving(), { wrapper: wrap(store) });

  expect(result.current).toBe(false);

  act(() => store.setState({ agentDriving: true }));
  expect(result.current).toBe(true);

  // The release matters as much as the lock: a control left inert after a run finished is
  // the same bug as one left live during it, and only the second one gets reported.
  act(() => store.setState({ agentDriving: false }));
  expect(result.current).toBe(false);
});

test("a control does not re-render on studio writes that are not the lock", () => {
  // Every gated control in a studio subscribes through this hook, so its selector has to be
  // the slot and nothing wider. A hook that read the chrome slice would re-render the whole
  // control stack each time a panel opened.
  const store = createUiStore();
  let renders = 0;

  renderHook(
    () => {
      renders += 1;

      return useAgentDriving();
    },
    { wrapper: wrap(store) },
  );

  const baseline = renders;

  act(() => store.setState({ openPanel: "layers" }));
  expect(renders).toBe(baseline);

  act(() => store.setState({ agentDriving: true }));
  expect(renders).toBeGreaterThan(baseline);
});

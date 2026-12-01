// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { StudioNotify } from "@mountaya/studio/seams";

import { StudioNotifyProvider, useStudioNotify } from "./notify.js";

test("a studio with no host binding is SILENT rather than drawing its own chrome", () => {
  const { result } = renderHook(() => useStudioNotify());

  // The right defined absence: a toast reports something that already happened, so dropping
  // one loses information and never loses an action. A built-in surface would instead draw
  // chrome in whatever corner this package guessed at, over a host whose own notifications
  // live somewhere else.
  expect(() => {
    result.current.error("a");
    result.current.success("b");
    result.current.warning("c");
  }).not.toThrow();
});

test("the host's own surface receives the three tones", () => {
  const notify: StudioNotify = { error: vi.fn(), success: vi.fn(), warning: vi.fn() };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioNotifyProvider notify={notify}>{children}</StudioNotifyProvider>
  );

  const { result } = renderHook(() => useStudioNotify(), { wrapper });
  result.current.error("the link could not be rotated");
  result.current.success("collection created");
  result.current.warning("an agent is driving");

  // Resolved sentences rather than keys: the studio holds its own copy bundle, so it has the
  // words before it calls. What it does not have is the host's chrome or its timing.
  expect(notify.error).toHaveBeenCalledWith("the link could not be rotated");
  expect(notify.success).toHaveBeenCalledWith("collection created");
  expect(notify.warning).toHaveBeenCalledWith("an agent is driving");
});

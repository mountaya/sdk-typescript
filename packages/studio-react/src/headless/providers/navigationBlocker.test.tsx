// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  StudioNavigationAttempt,
  StudioNavigationBlocker,
  StudioNavigationHold,
} from "@mountaya/studio/seams";

import { StudioNavigationBlockerProvider, useStudioNavigationBlock } from "./navigationBlocker.js";

/**
 * The navigation hold of a studio guard: the page's unload is the hook's own to stop, and a
 * navigation inside the application is the host's router's, through the blocker seam.
 */

afterEach(cleanup);

/** Dispatches the browser's unload on the window and answers whether it was stopped. */
const unloadStopped = (): boolean => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);

  return event.defaultPrevented;
};

const neverBlocks = (): boolean => false;

describe("the page's unload", () => {
  it("is stopped exactly while blockUnload answers true", () => {
    let dirty = false;
    renderHook(() =>
      useStudioNavigationBlock({ blockUnload: () => dirty, shouldBlock: neverBlocks }),
    );

    expect(unloadStopped()).toBe(false);
    dirty = true;
    expect(unloadStopped()).toBe(true);
    dirty = false;
    expect(unloadStopped()).toBe(false);
  });

  it("reads the blockUnload of the latest render, under the one listener it added at mount", () => {
    const added = vi.spyOn(window, "addEventListener");
    const hook = renderHook(
      (blocks: boolean) =>
        useStudioNavigationBlock({ blockUnload: () => blocks, shouldBlock: neverBlocks }),
      { initialProps: false },
    );

    hook.rerender(true);
    expect(unloadStopped()).toBe(true);
    hook.rerender(false);
    expect(unloadStopped()).toBe(false);

    expect(added.mock.calls.filter(([type]) => type === "beforeunload")).toHaveLength(1);
  });

  it("is let through once the guard unmounts", () => {
    const hook = renderHook(() =>
      useStudioNavigationBlock({ blockUnload: () => true, shouldBlock: neverBlocks }),
    );
    expect(unloadStopped()).toBe(true);

    hook.unmount();

    expect(unloadStopped()).toBe(false);
  });
});

describe("a navigation inside the application", () => {
  it("with no provider the hold is the inert one: nothing is blocked, and its two verbs do nothing", () => {
    const hold = renderHook(() =>
      useStudioNavigationBlock({ blockUnload: neverBlocks, shouldBlock: () => true }),
    ).result.current;

    expect(hold.blocked).toBe(false);
    expect(() => {
      hold.proceed();
      hold.reset();
    }).not.toThrow();
  });

  it("hands the host's blocker the guard's shouldBlock, and answers the blocker's own hold", () => {
    const held: StudioNavigationHold = { blocked: true, proceed: vi.fn(), reset: vi.fn() };
    const blocker = vi.fn<StudioNavigationBlocker>(() => held);
    const shouldBlock = (attempt: StudioNavigationAttempt): boolean =>
      attempt.next.pathname !== attempt.current.pathname;

    const hook = renderHook(
      () => useStudioNavigationBlock({ blockUnload: neverBlocks, shouldBlock }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <StudioNavigationBlockerProvider blocker={blocker}>
            {children}
          </StudioNavigationBlockerProvider>
        ),
      },
    );

    expect(blocker).toHaveBeenCalledWith(shouldBlock);
    expect(hook.result.current).toBe(held);
  });
});

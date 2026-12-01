// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { StudioHostSurfaceProvider, useStudioHostSurface } from "./hostSurface.js";

/**
 * The product a host renders as a surface reads it: the nearest provider's, and the Embedded
 * Studio, the strict rule, where there is none.
 */

afterEach(cleanup);

test("with no host above, a surface reads the Embedded Studio", () => {
  expect(renderHook(() => useStudioHostSurface()).result.current).toBe("studio-embedded");
});

test("answers the product the nearest provider states", () => {
  const hook = renderHook(() => useStudioHostSurface(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioHostSurfaceProvider surface="embedding">{children}</StudioHostSurfaceProvider>
    ),
  });

  expect(hook.result.current).toBe("embedding");
});

test("a provider nested in one stating the hosted embed answers its own product", () => {
  // A host mounts its provider whatever it states, so the nearest one decides: the hosted embed is
  // never inherited by a host that states the Embedded Studio.
  const hook = renderHook(() => useStudioHostSurface(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioHostSurfaceProvider surface="embedding">
        <StudioHostSurfaceProvider surface="studio-embedded">{children}</StudioHostSurfaceProvider>
      </StudioHostSurfaceProvider>
    ),
  });

  expect(hook.result.current).toBe("studio-embedded");
});

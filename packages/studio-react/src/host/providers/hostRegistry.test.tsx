// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";
import {
  type StudioHostRegistry,
  StudioHostRegistryProvider,
  useStudioHostRegistry,
} from "./hostRegistry.js";

/**
 * The host's registry as a surface reads it: the nearest provider's, and an error that names
 * the host where there is none.
 */

afterEach(cleanup);

test("with no host above, the hook throws the error that names the host to mount", () => {
  expect(() => renderHook(() => useStudioHostRegistry())).toThrow(MountayaElementsError);
  expect(() => renderHook(() => useStudioHostRegistry())).toThrow(
    "useStudioHostRegistry was called outside <MountayaStudioHost>. Mount one above it.",
  );
});

test("answers the provider's registry, by identity", () => {
  const registry = fakeStudioHostRegistry();

  const hook = renderHook(() => useStudioHostRegistry(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioHostRegistryProvider registry={registry}>{children}</StudioHostRegistryProvider>
    ),
  });

  expect(hook.result.current).toBe(registry);
});

test("a provider mounted inside a host's replaces the registry for its subtree, and for it alone", () => {
  const host = fakeStudioHostRegistry();
  const inner = fakeStudioHostRegistry();
  const outside: StudioHostRegistry[] = [];
  const ReadsOutside = () => {
    outside.push(useStudioHostRegistry());

    return null;
  };

  const hook = renderHook(() => useStudioHostRegistry(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioHostRegistryProvider registry={host}>
        <ReadsOutside />
        <StudioHostRegistryProvider registry={inner}>{children}</StudioHostRegistryProvider>
      </StudioHostRegistryProvider>
    ),
  });

  expect(hook.result.current).toBe(inner);
  expect(hook.result.current.bus).toBe(inner.bus);
  expect(outside).toEqual([host]);
});

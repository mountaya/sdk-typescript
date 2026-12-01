// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";
import type { StudioPluginEngine } from "@mountaya/studio/plugins";

import {
  type StudioPluginsBinding,
  StudioPluginsProvider,
  useStudioPlugins,
  useStudioPluginsBinding,
} from "./plugins.js";

/**
 * The plugins binding a host hands its surfaces: the engine and the error reporter, read through
 * context, replaced whole by a provider mounted further in.
 */

afterEach(cleanup);

/**
 * A binding whose engine is told apart by identity alone. The provider and the two hooks read no
 * member of an engine, so an object stands for one: a real engine's type is a class with a
 * registry behind it.
 */
const bindingNamed = (name: string): StudioPluginsBinding => ({
  engine: { name } as unknown as StudioPluginEngine<ReactNode>,
  onError: () => {},
});

const under =
  (...bindings: StudioPluginsBinding[]) =>
  ({ children }: { children: ReactNode }) =>
    bindings.reduceRight<ReactNode>(
      (inner, plugins) => <StudioPluginsProvider plugins={plugins}>{inner}</StudioPluginsProvider>,
      children,
    );

test("with no provider the binding is null, and the engine hook names both providers", () => {
  expect(renderHook(() => useStudioPluginsBinding()).result.current).toBeNull();

  expect(() => renderHook(() => useStudioPlugins())).toThrow(MountayaElementsError);
  expect(() => renderHook(() => useStudioPlugins())).toThrow(
    "useStudioPlugins was called outside a studio. Mount <MountayaStudioHost> above it, or " +
      "<StudioPluginsProvider> carrying `plugins`.",
  );
});

test("under a provider the two hooks answer the binding and its engine, by identity", () => {
  const binding = bindingNamed("host");
  const wrapper = under(binding);

  expect(renderHook(() => useStudioPluginsBinding(), { wrapper }).result.current).toBe(binding);
  expect(renderHook(() => useStudioPlugins(), { wrapper }).result.current).toBe(binding.engine);
});

test("a provider mounted inside another replaces its binding whole, engine and reporter", () => {
  const outer = bindingNamed("outer");
  const inner = bindingNamed("inner");
  const wrapper = under(outer, inner);

  const read = renderHook(() => useStudioPluginsBinding(), { wrapper }).result.current;

  expect(read).toBe(inner);
  expect(read?.onError).toBe(inner.onError);
  expect(renderHook(() => useStudioPlugins(), { wrapper }).result.current).toBe(inner.engine);
});

test("a reader outside the inner provider still reads the outer binding", () => {
  const outer = bindingNamed("outer");
  const inner = bindingNamed("inner");
  const seen: (StudioPluginsBinding | null)[] = [];
  const Reads = () => {
    seen.push(useStudioPluginsBinding());

    return null;
  };

  renderHook(() => null, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioPluginsProvider plugins={outer}>
        <Reads />
        <StudioPluginsProvider plugins={inner}>{children}</StudioPluginsProvider>
      </StudioPluginsProvider>
    ),
  });

  expect(seen).toEqual([outer]);
});

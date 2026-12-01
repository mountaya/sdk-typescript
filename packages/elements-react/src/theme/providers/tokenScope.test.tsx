// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import type { ElementTokens } from "../rules/tokens.js";
import { ElementTokenScope, useMountayaTokenStyle } from "./tokenScope.js";

afterEach(cleanup);

/** A tree under a provider that sets `tokens`, with or without a token scope around the reader. */
const under =
  (tokens: Partial<ElementTokens> | undefined, scoped = false) =>
  ({ children }: { readonly children: ReactNode }) => (
    <MountayaElementsProvider map={null} tokens={tokens}>
      {scoped ? <ElementTokenScope>{children}</ElementTokenScope> : children}
    </MountayaElementsProvider>
  );

describe("useMountayaTokenStyle", () => {
  const accent = { "--mtya-accent": "#e9501e" } as const;

  test("merges the provider's tokens under the caller's style for an element with none above it", () => {
    const style: ElementStyle = { "--mtya-panel-radius": "4px", color: "red" };
    const { result } = renderHook(() => useMountayaTokenStyle(style), { wrapper: under(accent) });

    expect(result.current).toEqual({
      "--mtya-accent": "#e9501e",
      "--mtya-panel-radius": "4px",
      color: "red",
    });
  });

  test("lets the caller's style outrank a token the provider set", () => {
    const style: ElementStyle = { "--mtya-accent": "#1c7ed6" };
    const { result } = renderHook(() => useMountayaTokenStyle(style), { wrapper: under(accent) });

    expect(result.current).toEqual({ "--mtya-accent": "#1c7ed6" });
  });

  test("answers the tokens alone for an element given no style", () => {
    const { result } = renderHook(() => useMountayaTokenStyle(undefined), {
      wrapper: under(accent),
    });

    expect(result.current).toEqual({ "--mtya-accent": "#e9501e" });
  });

  test("answers the caller's style itself where the provider set no token", () => {
    const style: ElementStyle = { color: "red" };
    const none = renderHook(() => useMountayaTokenStyle(style), { wrapper: under(undefined) });
    const bare = renderHook(() => useMountayaTokenStyle(undefined), { wrapper: under(undefined) });
    const orphan = renderHook(() => useMountayaTokenStyle(style));

    expect(none.result.current).toBe(style);
    expect(bare.result.current).toBeUndefined();
    // With no provider at all there is no token to merge either.
    expect(orphan.result.current).toBe(style);
  });

  test("answers the caller's style itself under an element that already carries the tokens", () => {
    const style: ElementStyle = { color: "red" };
    const { result } = renderHook(() => useMountayaTokenStyle(style), {
      wrapper: under(accent, true),
    });
    const bare = renderHook(() => useMountayaTokenStyle(undefined), {
      wrapper: under(accent, true),
    });

    expect(result.current).toBe(style);
    expect(bare.result.current).toBeUndefined();
  });

  test("keeps one merged object across renders that change neither the tokens nor the style", () => {
    const style: ElementStyle = { color: "red" };
    const { rerender, result } = renderHook(() => useMountayaTokenStyle(style), {
      wrapper: under(accent),
    });
    const first = result.current;

    rerender();
    rerender();

    expect(result.current).toBe(first);
  });

  test("merges again when the caller's style changes", () => {
    const { rerender, result } = renderHook((style: ElementStyle) => useMountayaTokenStyle(style), {
      initialProps: { color: "red" },
      wrapper: under(accent),
    });
    const first = result.current;

    rerender({ color: "blue" });

    expect(result.current).not.toBe(first);
    expect(result.current).toEqual({ "--mtya-accent": "#e9501e", color: "blue" });
  });
});

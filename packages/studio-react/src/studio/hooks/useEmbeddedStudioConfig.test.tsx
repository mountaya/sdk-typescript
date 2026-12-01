// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { defaultStudioConfig, type EmbedSafetyRules } from "@mountaya/studio";

/**
 * What the hook reads, each stood in so a case states it: whether the client carries a key, the
 * scope the studio is in, and the organization read's answer. The read records what it was
 * asked, so a case proves nothing is read outside an Embedded Studio.
 */
const reads = vi.hoisted(() => ({
  asked: [] as { readonly args: unknown; readonly enabled: boolean }[],
  embedded: true,
  isError: false,
  rules: undefined as EmbedSafetyRules | undefined,
  scope: "org-1" as string | undefined,
}));

vi.mock("../../host/hooks/useEmbeddedStudio.js", () => ({
  useEmbeddedStudio: () => reads.embedded,
}));

vi.mock("../../headless/hooks/useCollectionScope.js", () => ({
  useCollectionScope: () => reads.scope,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useMountayaQuery: (
    _surface: string,
    _operation: string,
    args: unknown,
    options: { readonly enabled: boolean },
  ) => {
    reads.asked.push({ args, enabled: options.enabled });

    return { data: options.enabled ? reads.rules : undefined, isError: reads.isError };
  },
}));

const { useEmbeddedStudioConfig } = await import("./useEmbeddedStudioConfig.js");

afterEach(cleanup);

beforeEach(() => {
  reads.asked = [];
  reads.embedded = true;
  reads.isError = false;
  reads.rules = undefined;
  reads.scope = "org-1";
});

test("holds an Embedded Studio to its organization's allowlist and time control", () => {
  reads.rules = { with_overlays: ["pois", "hillshade"], with_overlays_control: false };

  const { result } = renderHook(() => useEmbeddedStudioConfig(defaultStudioConfig));

  expect(result.current).toMatchObject({
    withLayersControl: true,
    withOverlays: ["pois", "hillshade"],
    withOverlaysControl: false,
  });
  expect(reads.asked.at(-1)).toEqual({ args: { organization_id: "org-1" }, enabled: true });
});

test("keeps the time slider where the time control allows it", () => {
  reads.rules = { with_overlays: ["*"], with_overlays_control: true };

  const { result } = renderHook(() => useEmbeddedStudioConfig(defaultStudioConfig));

  expect(result.current).toBe(defaultStudioConfig);
});

test("offers no time slider while the rules are on their way, or when they could not be read", () => {
  const pending = renderHook(() => useEmbeddedStudioConfig(defaultStudioConfig));
  expect(pending.result.current.withOverlaysControl).toBe(false);
  expect(pending.result.current.withLayersControl).toBe(true);
  cleanup();

  reads.rules = { with_overlays: ["*"], with_overlays_control: true };
  reads.isError = true;
  const failed = renderHook(() => useEmbeddedStudioConfig(defaultStudioConfig));
  expect(failed.result.current.withOverlaysControl).toBe(false);
});

test("reads nothing and changes nothing outside an Embedded Studio, or in the personal scope", () => {
  reads.rules = { with_overlays: [], with_overlays_control: false };
  reads.embedded = false;

  const keyless = renderHook(() => useEmbeddedStudioConfig(defaultStudioConfig));
  expect(keyless.result.current).toBe(defaultStudioConfig);
  cleanup();

  reads.embedded = true;
  reads.scope = undefined;
  const personal = renderHook(() => useEmbeddedStudioConfig(defaultStudioConfig));
  expect(personal.result.current).toBe(defaultStudioConfig);

  expect(reads.asked.every(({ enabled }) => !enabled)).toBe(true);
});

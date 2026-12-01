// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { STUDIO_COPILOT_PANEL_WIDTH } from "../../rules/sizing.js";

// Whether the panel is open is `useCopilotOpen`'s derivation, held by its own suite. This one
// holds what the inset makes of it.
const panel = vi.hoisted(() => ({ open: false }));
vi.mock("../../agent/hooks/useCopilotOpen.js", () => ({
  useCopilotOpen: () => panel.open,
}));

const { useStudioCopilotInset } = await import("./useStudioCopilotInset.js");

afterEach(() => {
  panel.open = false;
});

test("an open panel covers its own width of the left edge", () => {
  panel.open = true;

  expect(renderHook(() => useStudioCopilotInset()).result.current).toBe(STUDIO_COPILOT_PANEL_WIDTH);
  expect(STUDIO_COPILOT_PANEL_WIDTH).toBeGreaterThan(0);
});

test("a shut panel covers nothing", () => {
  expect(renderHook(() => useStudioCopilotInset()).result.current).toBe(0);
});

test("the inset follows the panel as it opens and shuts", () => {
  const { rerender, result } = renderHook(() => useStudioCopilotInset());
  expect(result.current).toBe(0);

  panel.open = true;
  rerender();
  expect(result.current).toBe(STUDIO_COPILOT_PANEL_WIDTH);

  panel.open = false;
  rerender();
  expect(result.current).toBe(0);
});

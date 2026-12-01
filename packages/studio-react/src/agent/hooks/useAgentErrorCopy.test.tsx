// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import { agentErrorCopy } from "@mountaya/studio/agent";
import { resolveStudioStrings } from "@mountaya/studio/strings";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useAgentErrorCopy } from "./useAgentErrorCopy.js";

// The studio's rule, wrapped in a spy that answers as the rule does: the hook hands it the words
// and returns its answer, and a case asserts what it was asked.
vi.mock("@mountaya/studio/agent", async (importOriginal) => {
  const agent = await importOriginal<typeof import("@mountaya/studio/agent")>();

  return { ...agent, agentErrorCopy: vi.fn(agent.agentErrorCopy) };
});

const inFrench = ({ children }: { children: ReactNode }) => (
  <StudioProvider i18n={{ language: "fr", studioTranslations }}>{children}</StudioProvider>
);

test("the copy is the studio rule's answer for the words in scope", () => {
  vi.mocked(agentErrorCopy).mockClear();

  const { result } = renderHook(() => useAgentErrorCopy(), { wrapper: inFrench });

  // One mapping, the studio's: the hook restates no member of it.
  expect(agentErrorCopy).toHaveBeenCalledTimes(1);
  expect(result.current).toBe(vi.mocked(agentErrorCopy).mock.results[0]?.value);

  const french = resolveStudioStrings("fr", undefined, studioTranslations);
  expect(result.current).toEqual({
    accessRevoked: french.prompt.errorAccessRevoked,
    budget: {
      cost: french.prompt.budgetCost,
      generic: french.prompt.budgetGeneric,
      turns: french.prompt.budgetTurns,
    },
    generic: french.prompt.errorGeneric,
    looping: french.prompt.errorLooping,
    notConfigured: french.copilot.errorNotConfigured,
    rateLimited: french.prompt.errorRateLimited,
  });
});

test("the copy keeps its identity across renders, so an engine is handed one object", () => {
  vi.mocked(agentErrorCopy).mockClear();

  const { rerender, result } = renderHook(() => useAgentErrorCopy(), { wrapper: inFrench });
  const first = result.current;
  rerender();

  expect(result.current).toBe(first);
  expect(agentErrorCopy).toHaveBeenCalledTimes(1);
});

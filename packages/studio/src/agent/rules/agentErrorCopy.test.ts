import { describe, expect, it } from "vite-plus/test";

import { type AgentErrorCopy, resolveAgentError } from "@mountaya/elements/agent";

import { holds } from "../../../test/typeProbes.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { agentErrorCopy as published } from "../index.js";
import { agentErrorCopy } from "./agentErrorCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * The one mapping from the studio's words to the copy a run error resolves with.
 *
 * `AgentThreadsEngine` and `DirectorChatEngine` both take the copy as `errorCopy`, and a host
 * driving either from its own surface builds it here, from the bundle it already resolved, so the
 * co-pilot and the director phrase a budget ceiling or a rate limit in the same words whoever
 * mounted them.
 */

describe("agentErrorCopy", () => {
  it("maps the studio's strings onto the copy a terminal run error resolves with", () => {
    const { copilot, prompt } = studioStrings.en;

    expect(agentErrorCopy(studioStrings.en)).toEqual({
      accessRevoked: prompt.errorAccessRevoked,
      budget: {
        cost: prompt.budgetCost,
        generic: prompt.budgetGeneric,
        turns: prompt.budgetTurns,
      },
      generic: prompt.errorGeneric,
      looping: prompt.errorLooping,
      notConfigured: copilot.errorNotConfigured,
      rateLimited: prompt.errorRateLimited,
    } satisfies AgentErrorCopy);
  });

  it.each(TRANSLATED)("resolves every run error code to its own line in %s", (language) => {
    const strings = translated[language];
    const copy = agentErrorCopy(strings);

    expect(resolveAgentError("", "rate-limited", copy)).toBe(strings.prompt.errorRateLimited);
    expect(resolveAgentError("", "looping", copy)).toBe(strings.prompt.errorLooping);
    expect(resolveAgentError("", "access-revoked", copy)).toBe(strings.prompt.errorAccessRevoked);
    expect(resolveAgentError("", "ai-provider-not-configured", copy)).toBe(
      strings.copilot.errorNotConfigured,
    );
    expect(resolveAgentError("turns", "budget-exhausted", copy)).toBe(strings.prompt.budgetTurns);
    expect(resolveAgentError("cost", "budget-exhausted", copy)).toBe(strings.prompt.budgetCost);
    expect(resolveAgentError("tokens", "budget-exhausted", copy)).toBe(
      strings.prompt.budgetGeneric,
    );
    expect(resolveAgentError("", undefined, copy)).toBe(strings.prompt.errorGeneric);
  });

  it("reads the words of the bundle it is given, never a language of its own", () => {
    expect(agentErrorCopy(frStudioStrings).generic).toBe(frStudioStrings.prompt.errorGeneric);
    expect(agentErrorCopy(frStudioStrings).generic).not.toBe(
      agentErrorCopy(studioStrings.en).generic,
    );
  });

  it("takes the two sections it reads, so a host need not resolve the whole bundle", () => {
    type Taken = Parameters<typeof agentErrorCopy>[0];

    expect(
      holds<Pick<StudioStrings, "copilot" | "prompt"> extends Taken ? true : false>(true),
    ).toBe(true);
    // Its answer is the copy both engines take as `errorCopy`.
    expect(
      holds<ReturnType<typeof agentErrorCopy> extends AgentErrorCopy ? true : false>(true),
    ).toBe(true);
  });

  it("is published from the agent entry", () => {
    expect(published).toBe(agentErrorCopy);
  });
});

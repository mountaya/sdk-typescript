import type { AgentErrorCopy } from "@mountaya/elements/agent";

import type { StudioStrings } from "../../strings/rules/en.js";

/**
 * agentErrorCopy builds the localized copy a terminal run error resolves onto, from the studio's
 * strings.
 *
 * Its answer is the `errorCopy` both {@link AgentThreadsEngine} and {@link DirectorChatEngine}
 * take, and what `resolveAgentError` of `@mountaya/elements/agent` chooses between: a budget
 * ceiling by the dimension it exhausted, a rate limit, a run that stopped itself for repeating one
 * action, a run stopped because its member may not run it there any more (no write role in its
 * organization, or an agreement that does not include Map Studio), an organization with no AI
 * provider configured, and the generic line for everything else. Every AI surface builds its copy
 * here, so the co-pilot and the video director phrase one failure in the same words whoever mounted
 * them: the failure is the gateway's, never the surface's.
 *
 * `strings` is the two sections it reads, in the language already resolved. Pass the bundle
 * `resolveStudioStrings` answers, or the two sections alone. Pure: it holds nothing and reads no
 * language of its own, so a locale change is a second call with the new bundle. A binding that
 * hands the answer to an engine on every render memoizes the call on the bundle.
 *
 * @example
 * ```ts
 * declare const strings: StudioStrings;
 * declare const options: Omit<AgentThreadsEngineOptions, "errorCopy">;
 *
 * const threads = new AgentThreadsEngine({ ...options, errorCopy: agentErrorCopy(strings) });
 * ```
 */
export const agentErrorCopy = (
  strings: Pick<StudioStrings, "copilot" | "prompt">,
): AgentErrorCopy => ({
  accessRevoked: strings.prompt.errorAccessRevoked,
  budget: {
    cost: strings.prompt.budgetCost,
    generic: strings.prompt.budgetGeneric,
    turns: strings.prompt.budgetTurns,
  },
  generic: strings.prompt.errorGeneric,
  looping: strings.prompt.errorLooping,
  notConfigured: strings.copilot.errorNotConfigured,
  rateLimited: strings.prompt.errorRateLimited,
});

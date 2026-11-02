import { useMemo } from "react";

import type { AgentErrorCopy } from "@mountaya/elements/agent";
import { agentErrorCopy } from "@mountaya/studio/agent";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["copilot", "prompt"] as const;

/**
 * useAgentErrorCopy answers the localized copy `resolveAgentError` maps a terminal run error
 * onto: {@link agentErrorCopy} of `@mountaya/studio/agent`, built from the words in scope.
 *
 * The mapping is the studio's, so the co-pilot, the video director and a headless host that
 * builds its own engine phrase a budget ceiling, a rate limit, a run that stopped itself and a
 * missing provider in the same words. This hook adds the binding's half alone: the words of the
 * language in scope, and an answer that keeps its identity until those words change, so an engine
 * handed the copy on every render is handed one object.
 *
 * @returns The copy for the language in scope, the same object until that language changes.
 */
export const useAgentErrorCopy = (): AgentErrorCopy => {
  const words = useStudioScopedStrings(SECTIONS);

  return useMemo(() => agentErrorCopy(words), [words]);
};

import type { StateDelta } from "@mountaya/elements/agent";

import {
  captureStudioState,
  diffStudioState,
  type StudioStateFingerprint,
} from "../../chrome/handlers/stateDelta.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
// oxlint-disable-next-line no-unused-vars -- named by a {@link} below, which an editor follows.
import type { AgentThreadsEngine } from "../engines/agentThreads.js";

/**
 * studioStateDelta is what the co-pilot's sessions hand the agent loop, so the result of each
 * tool call carries what it moved in the studio's store.
 *
 * The loop asks "capture before, capture after, tell me what changed" and never looks inside the
 * answer. That seam is why `@mountaya/elements/agent` can drive a studio without naming one: what
 * moved is a question only a host can answer, and a host with no state to report omits it and the
 * run reports none. {@link AgentThreadsEngine} builds every session with it, so a host that mounts
 * the co-pilot passes nothing.
 *
 * A value rather than a pair of arguments, because the two halves have to agree about the
 * snapshot: a `capture` from one implementation and a `diff` from another is a delta computed
 * over a shape neither produced, and it fails as a run that quietly reports nothing.
 */
export const studioStateDelta: StateDelta<StudioToolContext, StudioStateFingerprint> = {
  capture: captureStudioState,
  diff: diffStudioState,
};

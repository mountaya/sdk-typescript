/**
 * `@mountaya/studio/agent`: which tools an assistant may reach for, when, and the machines that
 * run the studio's conversations over them.
 *
 * The agent LOOP is `@mountaya/elements/agent`: a run lifecycle, a confirmation gate, a
 * transcript and the wire shapes, none of which knows what a studio is. This entry is the half
 * that does: the surfaces a turn can be routed to, the tools each one unlocks, the playbook of
 * recoveries a failed call suggests, and the two engines that drive the loop over a studio. `AgentThreadsEngine` runs the
 * co-pilot's concurrent conversations and `DirectorChatEngine` the video wizard's director.
 * `@mountaya/studio-react` binds both, and a host with a surface of its own binds them the same
 * way.
 *
 * They are two entries in two packages because they fail differently. A change to the loop is a
 * change to a protocol; a change to these tables is a change to a product's behaviour, made far
 * more often, by regenerating `surfaces.gen.ts` and `playbook.gen.ts` from the tool registry.
 * The loop takes them as seams (a `ToolDispatcher`, a `RecoveryLookup`), so neither has to
 * import the other, which is what lets this package depend on the elements rather than the
 * reverse.
 *
 * The engines are here rather than on `@mountaya/studio/engines` because they drive the tables
 * beside them, and a consumer who runs a conversation takes this entry already.
 *
 * **Opt-in.** A consumer driving the studio from their own UI never resolves a routing table.
 */

export {
  type AgentThreadsConfig,
  AgentThreadsEngine,
  type AgentThreadsEngineOptions,
  type AgentThreadsTabsSeam,
} from "./engines/agentThreads.js";
export {
  type DirectorChatConfig,
  DirectorChatEngine,
  type DirectorChatEngineOptions,
} from "./engines/directorChat.js";
export { agentErrorCopy } from "./rules/agentErrorCopy.js";
export { copilotOrganizationId } from "./rules/copilotOrganization.js";
export type { GeneratedPlaybookEntry, GeneratedRecovery } from "./rules/playbook.gen.js";
export { PLAYBOOK } from "./rules/playbook.gen.js";
export type { RouterDecision, RouterState } from "./rules/router.js";
export {
  type RecoveryAddendum,
  recoveryFor,
  selectSurfaces,
  surfaceTools,
} from "./rules/studioRouter.js";
export type { GeneratedSurface } from "./rules/surfaces.gen.js";
export { SURFACES } from "./rules/surfaces.gen.js";
export type { AgentThreadMirror, AgentThreadsUrlSeam } from "./rules/threadsUrl.js";
// The co-pilot's conversation state: one thread per tab, the transcript rules applied.
//
// A store rather than a rendering concern, which is why it is here and not in the React
// package: `zustand/vanilla` over `@mountaya/elements/agent`'s transcript reducers, with no
// React in it at all. A host driving the co-pilot from their own chrome subscribes to the same
// object Mountaya's panel does.
export {
  type AgentThreadsActions,
  type AgentThreadsState,
  type AgentThreadsStore,
  type AgentThreadsStoreApi,
  createAgentThreadsStore,
  SEARCH_TAB_ID,
  selectAgentDriving,
  type ThreadState,
  WITHHELD_TAB_ID,
} from "./stores/agentThreads.js";

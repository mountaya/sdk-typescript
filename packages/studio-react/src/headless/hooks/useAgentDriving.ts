import { useUiStore } from "./useUiStore.js";

/**
 * useAgentDriving reports whether an agent run drives the studio, so a control can render inert
 * for the duration.
 *
 * It is the one reading surface for that flag: every gated control calls this rather than
 * selecting the chrome slot itself, so its import list IS the inventory of what the lock covers.
 *
 * The flag is the shared-UI mirror of a run's state, written by whatever owns the run. That
 * indirection is the point: a surface outside the agent's own tree (a sidenav, a routed region,
 * a consumer's own chrome) reads the same lock the panel does without knowing where the run
 * lives.
 *
 * These stay live while it is true, because the lock is unusable otherwise: the run's own stop
 * control, the composer, and the entity the run handed back for the user to adjust and save.
 * Gate everything else.
 *
 * @returns `true` while an agent run drives the studio, `false` otherwise.
 */
export const useAgentDriving = (): boolean => useUiStore((state) => state.agentDriving);

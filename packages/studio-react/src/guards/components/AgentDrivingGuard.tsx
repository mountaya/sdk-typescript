import { useEffect } from "react";

import { selectAgentDriving } from "@mountaya/studio/agent";
import { isStudioOwnNavigation } from "@mountaya/studio/seams";

import { useAgentThreadsStore } from "../../agent/providers/AgentThreadsProvider.js";
import { useStudioNavigationBlock } from "../../headless/providers/navigationBlocker.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * AgentDrivingGuard refuses every navigation away from the studio while a chat's
 * run drives the workspace. It mirrors UnsavedEditsGuard's wiring (the same
 * useStudioNavigationBlock, so the in-app navigation and the close-tab prompt read
 * one predicate), but it offers no "discard" choice: the agent holds a workspace snapshot for
 * the whole turn, so leaving mid-run would race its tool calls. So when the
 * router blocks, the guard surfaces a brief toast and immediately reset()s the
 * blocker, hard-refusing the navigation rather than prompting. It renders no UI;
 * the granular locks (the inert itinerary rows with the co-pilot badge, the disabled
 * editor controls and back button, the locked layers panel) already show the run's
 * hold on the workspace, and the co-pilot panel's Stop is how the user ends the run
 * and leaves. Mounted alongside UnsavedEditsGuard inside the agent-threads provider
 * so it can read the run state.
 *
 * The studio's own writes to the URL are no departure: a conversation reads `running` from the
 * moment its message is sent, and the run id it is given is mirrored into the search while the
 * guard holds. So a navigation that keeps the pathname and changes only the map-state keys
 * (`MAP_STATE_SEARCH_KEYS`) or the co-pilot panel keys (`AGENT_PANEL_SEARCH_KEYS`) is let
 * through, as UnsavedEditsGuard lets it through, and any other navigation is refused.
 */
export const AgentDrivingGuard = (): null => {
  const notify = useStudioNotify();
  const words = useStudioScopedStrings(SECTIONS);
  const isDriving = useAgentThreadsStore(selectAgentDriving);

  // Both predicates are read at fire time by the hook, so closing over the rendered flag is
  // enough: neither gate can see a run that has already ended.
  const { blocked, reset } = useStudioNavigationBlock({
    blockUnload: () => isDriving,
    shouldBlock: (attempt) => isDriving && !isStudioOwnNavigation(attempt),
  });

  // A blocked in-app navigation is hard-refused: surface the wait-for-the-agent
  // toast and reset the blocker so the navigation aborts. Keyed on `blocked` so
  // it fires once per block, not on every render while the run continues.
  useEffect(() => {
    if (!blocked) {
      return;
    }

    notify.warning(words.agentLock.blockedNav);
    reset();
  }, [blocked, words, notify, reset]);

  return null;
};

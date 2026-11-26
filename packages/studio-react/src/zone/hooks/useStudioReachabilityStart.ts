import { useCallback } from "react";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useStudioWritableOrganizations } from "../../headless/providers/organizations.js";
import { useCapability } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioZonesBrowsed } from "./useStudioZonesBrowsed.js";

/** The sections these words come from: this module's own. */
const SECTIONS = ["contextmenu"] as const;

/**
 * StudioReachabilityStart is what {@link useStudioReachabilityStart} answers: where a
 * reachability zone may be started from, and the start itself.
 */
interface StudioReachabilityStart {
  /**
   * Whether a reachability zone may be started with its organization left to the zone form:
   * some scope the reader writes in keeps zones.
   */
  readonly anywhere: boolean;
  /**
   * Whether a reachability zone may be started in `organizationId`: an organization that keeps
   * zones and where the reader may create one. Never for `null`, which names no organization to
   * keep the zone in.
   */
  readonly keptIn: (organizationId: string | null) => boolean;
  /**
   * start opens the zone editor on a reachability create measured from `origin`, through
   * `studio.zone.createBegin`, and tells a refusal on the map alert. The editor asks the reader
   * first where leaving the work they hold would lose some, and a reader who keeps it is told
   * nothing more.
   */
  readonly start: (origin: [number, number]) => Promise<void>;
}

/**
 * useStudioReachabilityStart is the one gate and the one start of every "Reachability from here"
 * a surface offers: the map's right-click and a waypoint's menu.
 *
 * A reachability zone is an edit, so it is offered to a surface that holds the editor capability
 * and while no co-pilot run holds the workspace. A zone is kept in an organization whose agreement
 * includes it, so it is offered where such an organization takes the reader's write. And it is
 * offered nowhere while the space browsed holds no zone ({@link useStudioZonesBrowsed}).
 *
 * The start reports a refusal rather than dropping it: a menu closes on the press and has nowhere
 * to hold a message, so a silent refusal would read as a dead item.
 */
export const useStudioReachabilityStart = (): StudioReachabilityStart => {
  const canEdit = useCapability("editor");
  const agentDriving = useAgentDriving();
  const zonesBrowsed = useStudioZonesBrowsed();
  const zoneTargets = useStudioWritableOrganizations("zone");
  const { dispatch } = useStudioDispatch();
  const reportFailure = useStudioFailureAlert();
  const words = useStudioScopedStrings(SECTIONS);

  const offered = canEdit && !agentDriving && zonesBrowsed;

  const keptIn = useCallback(
    (organizationId: string | null): boolean =>
      offered &&
      organizationId !== null &&
      zoneTargets.options.some((option) => option.id === organizationId),
    [offered, zoneTargets.options],
  );

  const start = useCallback(
    async (origin: [number, number]): Promise<void> => {
      const begun = await dispatch("studio.zone.createBegin", { method: "reachability", origin });
      reportFailure(begun, words.contextmenu.reachabilityFailed);
    },
    [dispatch, reportFailure, words],
  );

  return { anywhere: offered && zoneTargets.available, keptIn, start };
};

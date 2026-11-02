import { useEffect, useRef } from "react";

import type { StudioToolName } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioWritableOrganizations } from "../../headless/providers/organizations.js";

/**
 * SeedDraftOrganizationOptions are what {@link useSeedDraftOrganization} reads about the draft
 * session it seeds.
 */
interface SeedDraftOrganizationOptions {
  /**
   * Whether the seed may fire now. The studio's staging form passes whether a draft exists, for
   * the import and the suggest flow alike.
   */
  active: boolean;
  /** The session's current owner, or null before the default lands. */
  organizationId: string | null;
  /** The per-flow setter tool the resolved default is dispatched through. */
  setOrganization: Extract<
    StudioToolName,
    "studio.itinerary.import.setOrganization" | "studio.itinerary.suggest.setOrganization"
  >;
}

/**
 * useSeedDraftOrganization seeds a draft session's owning organization to the viewer's default
 * one, once, so a fresh import or suggest draft opens with its owner chosen, as the create form
 * does.
 *
 * The import and suggest flows share it: a caller passes its gate and the flow's own setter tool,
 * and the hook owns the seed-once flag, the default (the organizations roster's
 * `writable.defaultOrganizationId`, the same source the organization picker reads) and the
 * dispatch.
 *
 * It seeds at most once per draft session and only while the owner is unset, so a deliberate
 * pick, and an owner the reader cleared, is never overwritten on a later render. The session is
 * the flow's own in the studio's store, the one `setOrganization` writes to: a second import or
 * suggestion met by the same mounted surface is another session and is seeded in its turn, and so
 * is a draft that comes back after `active` went false. A null default (a viewer with no
 * organization, for whom the picker renders nothing) seeds nothing, and the commit then omits the
 * id. The session owns the value; this hook only proposes the default through the bus.
 */
export const useSeedDraftOrganization = ({
  active,
  organizationId,
  setOrganization,
}: SeedDraftOrganizationOptions): void => {
  const { dispatch } = useStudioDispatch();
  const { defaultOrganizationId } = useStudioWritableOrganizations("itinerary");

  // The open of the flow's shell the setter writes to, or null while the store holds none. A
  // session keeps its `sessionId` through every write and a second open mints another.
  const sessionId = useUiStore((state) =>
    setOrganization === "studio.itinerary.import.setOrganization"
      ? (state.importSession?.sessionId ?? null)
      : (state.suggestSession?.sessionId ?? null),
  );

  // The session the default was last proposed to, or null where none has been since the draft
  // last went. A ref, because it has to survive re-renders without causing one.
  const seededRef = useRef<{ readonly sessionId: number | null } | null>(null);

  useEffect(() => {
    // A draft that went takes its seed with it: the next one is seeded in its turn.
    if (!active) {
      seededRef.current = null;

      return;
    }

    if (organizationId !== null || defaultOrganizationId === null) {
      return;
    }

    if (seededRef.current !== null && seededRef.current.sessionId === sessionId) {
      return;
    }

    seededRef.current = { sessionId };
    void dispatch(setOrganization, { organizationId: defaultOrganizationId });
  }, [active, dispatch, defaultOrganizationId, organizationId, sessionId, setOrganization]);
};
